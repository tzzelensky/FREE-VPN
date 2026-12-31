import { Router } from "express";
import {
  backfillDeployedServerRealityFromUser,
  getUserBySubToken,
  listUsers,
  touchDeviceLimitForUser,
  userAllowedOnServers,
  type UserRow,
} from "../db.js";
import { getRequestClientIp } from "../deviceLimitSubscription.js";
import { getDeviceLimitSubscriptionPressure } from "../deviceLimitHappPush.js";
import { setRecentSubscriptionDeviceHit } from "../deviceLimitStore.js";
import { parseDeviceFromRequest, isUsefulDeviceName } from "../deviceNameFromUa.js";
import { resolveSubscriptionBase64, resolveSubscriptionLinks } from "../subscriptionResolve.js";
import { prepareUserSubscription } from "../subscriptionLinks.js";
import {
  buildHappJsonSubscriptionBody,
  shouldServeHappJsonSubscription,
} from "../happSubscriptionJson.js";
import { isDeviceLimitActiveForUser } from "../deviceLimitEffective.js";
import { allowedDeviceSlots, resolveDeviceIdFromRequest, resolveSubscriptionDeviceId } from "../userDeviceSlots.js";
import { setSubscriptionUserHeaders } from "../subscriptionMeta.js";
import { getCachedSubscriptionPeek, refreshUserTrafficFromServersIfDue, scheduleSubscriptionPeekRefresh } from "../xrayStatsPull.js";
import { refreshMissingSubscriptionHintsIfDue } from "../subscriptionHintsRefresh.js";
import { isVpnSubscriptionClient } from "../subscriptionClientDetect.js";
import { buildSubscriptionDecoyHtml } from "../subscriptionLanding.js";
import { renderSubscriptionDashboardHtml } from "../subscriptionDashboard.js";

const router = Router();

/** Браузер/probe: всегда один и тот же HTML 200 — без oracle по существованию токена. */
function sendSubscriptionDecoy(res: import("express").Response): void {
  res.status(200);
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  // Не светим subscription-* в CORS expose на витрине.
  res.removeHeader("Access-Control-Expose-Headers");
  res.type("html");
  res.send(buildSubscriptionDecoyHtml());
}

function activeDeviceCount(user: UserRow): number {
  return allowedDeviceSlots(user.device_slots ?? []).length;
}

function deriveUsageForHeader(
  base: UserRow,
  peek: { up: number; down: number },
): { up: number; down: number } {
  const rawUp = Math.max(0, Math.floor(Number(peek.up) || 0));
  const rawDown = Math.max(0, Math.floor(Number(peek.down) || 0));
  const prevRawUp = Number.isFinite(Number(base.stats_raw_up)) ? Math.max(0, Math.floor(Number(base.stats_raw_up))) : -1;
  const prevRawDown = Number.isFinite(Number(base.stats_raw_down))
    ? Math.max(0, Math.floor(Number(base.stats_raw_down)))
    : -1;
  const hasRaw = prevRawUp >= 0 && prevRawDown >= 0;
  if (!hasRaw) {
    return { up: Math.max(0, rawUp), down: Math.max(0, rawDown) };
  }
  const addUp = rawUp >= prevRawUp ? rawUp - prevRawUp : rawUp;
  const addDown = rawDown >= prevRawDown ? rawDown - prevRawDown : rawDown;
  return {
    up: Math.max(0, Math.floor(Number(base.traffic_up) || 0) + Math.max(0, addUp)),
    down: Math.max(0, Math.floor(Number(base.traffic_down) || 0) + Math.max(0, addDown)),
  };
}

function resolveSubscriptionUser(rawToken: string): UserRow | undefined {
  let token = "";
  try {
    token = decodeURIComponent(String(rawToken ?? "").trim());
  } catch {
    return undefined;
  }
  const byToken = token ? getUserBySubToken(token) : undefined;
  if (byToken) return byToken;

  // Opt-in only: wrong token must not resolve to the sole user (token enumeration / ops leak).
  if ((process.env.SUBSCRIPTION_FALLBACK_SINGLE_USER ?? "0") === "1") {
    const rows = listUsers();
    if (rows.length === 1) return rows[0];
  }
  return undefined;
}

const SAFE_HOST_HEADER_RE = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

function resolveSafeSubOrigin(req: import("express").Request): string {
  const configured = (process.env.PUBLIC_API_URL || process.env.FRONTEND_ORIGIN || "").trim();
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === "https:" || u.protocol === "http:") {
        return `${u.protocol}//${u.host}`;
      }
    } catch {
      /* fallback below */
    }
  }
  const rawProto = String(req.headers["x-forwarded-proto"] || req.protocol || "https")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === "http" ? "http" : "https";
  const rawHost = String(req.headers["x-forwarded-host"] || req.get("host") || "localhost")
    .split(",")[0]
    .trim();
  const host = SAFE_HOST_HEADER_RE.test(rawHost) ? rawHost : "localhost";
  return `${proto}://${host}`;
}

import { createRateLimiter } from "../rateLimiter.js";

const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
const subMaxRequests = Number(process.env.RATE_LIMIT_SUB_MAX) || (isTestEnv ? 5000 : 60);

export const subscriptionRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: subMaxRequests,
  message: "Слишком много запросов к подписке. Повторите позже.",
  handler: (_req, res) => {
    sendSubscriptionDecoy(res);
  },
});

router.get("/:token", subscriptionRateLimiter, async (req, res) => {
  try {
    const vpnClient = isVpnSubscriptionClient(req);
    const user = resolveSubscriptionUser(String(req.params.token ?? ""));

    if (!vpnClient) {
      if (user) {
        const origin = resolveSafeSubOrigin(req);
        const token = encodeURIComponent(String(req.params.token ?? "").trim());
        const queryStr = req.originalUrl.includes("?") ? req.originalUrl.substring(req.originalUrl.indexOf("?")) : "";
        const subUrl = `${origin}/goods/${token}${queryStr}`;

        const html = await renderSubscriptionDashboardHtml({
          user,
          subUrl,
        });

        res.status(200);
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
        res.setHeader("Pragma", "no-cache");
        res.removeHeader("Access-Control-Expose-Headers");
        res.type("html");
        res.send(html);
        return;
      }
      sendSubscriptionDecoy(res);
      return;
    }

    // VPN UA + неизвестный токен — тот же decoy (не text/plain «not found»).
    if (!user) {
      sendSubscriptionDecoy(res);
      return;
    }

    const base = user;
    void refreshMissingSubscriptionHintsIfDue().catch((err) => {
      console.error("[subscription] hints refresh:", err instanceof Error ? err.message : err);
    });
    backfillDeployedServerRealityFromUser(base);
    const cachedPeek = getCachedSubscriptionPeek(base);
    scheduleSubscriptionPeekRefresh(base);
    let headerUser: UserRow = base;
    if (cachedPeek) {
      const headerUsage = deriveUsageForHeader(base, cachedPeek);
      headerUser = {
        ...base,
        traffic_up: headerUsage.up,
        traffic_down: headerUsage.down,
        online_devices: Math.max(0, Math.floor(Number(cachedPeek.online) || 0)),
        online_snapshot: Number(cachedPeek.online) > 0 ? 1 : 0,
      };
    }
    const requestIp = getRequestClientIp(req);
    const parsedClient = parseDeviceFromRequest(req);
    const userAgent = String(req.headers?.["user-agent"] ?? "").trim();
    const xClient = String(req.headers?.["x-client"] ?? "").trim();
    const resolvedForHit = resolveDeviceIdFromRequest(req);
    const hitDid =
      resolvedForHit.deviceId ||
      (userAgent ? resolveSubscriptionDeviceId(base, resolvedForHit, userAgent) : "");
    if (userAgent || parsedClient.device_name !== "Устройство") {
      setRecentSubscriptionDeviceHit(
        base.id,
        {
          ip: requestIp,
          ua: userAgent || parsedClient.device_name,
          did: hitDid,
        },
        { deferPersist: true },
      );
    }
    let subUser = headerUser;
    let deviceLimitDenied = false;
    let deviceLimitReason: string | undefined;
    let deviceLimitRegistered = activeDeviceCount(headerUser);
    if (isDeviceLimitActiveForUser(headerUser)) {
      const resolved = resolveDeviceIdFromRequest(req);
      const deviceId = resolveSubscriptionDeviceId(headerUser, resolved, userAgent);
      const access = touchDeviceLimitForUser(headerUser.id, deviceId, {
        requestIp,
        userAgent,
        deviceName: isUsefulDeviceName(parsedClient.device_name) ? parsedClient.device_name : undefined,
        matchedBy: resolved.matchedBy,
        deferPersist: true,
      });
      if (access.user) {
        subUser = {
          ...access.user,
          // Для subscription-userinfo оставляем подсчитанные значения трафика из headerUser.
          traffic_up: headerUser.traffic_up,
          traffic_down: headerUser.traffic_down,
          online_devices: headerUser.online_devices,
          online_snapshot: headerUser.online_snapshot,
          stats_raw_up: headerUser.stats_raw_up,
          stats_raw_down: headerUser.stats_raw_down,
        };
        deviceLimitRegistered = activeDeviceCount(access.user);
      }
      deviceLimitDenied = !access.allowed;
      deviceLimitReason = access.reason;
    }
    const deviceLimitPressure = getDeviceLimitSubscriptionPressure(subUser, {
      denied: deviceLimitDenied,
      reason: deviceLimitReason,
    });
    void refreshUserTrafficFromServersIfDue(user).catch((err) => {
      console.error("[subscription] traffic refresh:", err instanceof Error ? err.message : err);
    });

    setSubscriptionUserHeaders(res, headerUser, { deviceLimitPressure });
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");

    const resolveCtx = {
      apply_device_limit: true as const,
      device_limit_denied: deviceLimitDenied,
      device_limit_registered: deviceLimitRegistered,
      device_limit_reason: deviceLimitReason,
      device_limit_pressure: deviceLimitPressure,
    };

    if (deviceLimitDenied || !userAllowedOnServers(subUser)) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.send(resolveSubscriptionBase64(subUser, { ...resolveCtx, links: [] }));
      return;
    }

    const prepared = prepareUserSubscription(subUser);
    const links = resolveSubscriptionLinks(subUser, { ...resolveCtx, prepared });
    // Happ JSON нельзя отдавать при пустых links: билдер иначе снова соберёт узлы из каталога.
    if (
      links.length > 0 &&
      shouldServeHappJsonSubscription(subUser, userAgent, xClient)
    ) {
      const happ = buildHappJsonSubscriptionBody(subUser, links, prepared);
      if (happ) {
        res.setHeader("Content-Type", happ.contentType);
        res.send(happ.body);
        return;
      }
    }

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.send(resolveSubscriptionBase64(subUser, { ...resolveCtx, prepared, links }));
  } catch (e) {
    console.error("[subscription]", e instanceof Error ? e.message : e);
    res.status(500).type("text").send("error");
  }
});

/** Корень /goods|/sub — витрина, без redirect на реальный sub_token. */
router.get("/", (_req, res) => {
  sendSubscriptionDecoy(res);
});

export default router;
