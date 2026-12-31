import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  findUsersByTelegramChatId,
  getUserBySubToken,
  userHasActiveSubscription,
} from "../db.js";
import { verifyTelegramWebAppInitData } from "../telegram/webAppInitData.js";
import {
  listOpenFluxChannels,
  getOpenFluxChannel,
  getRescueChannel,
} from "../openflux/openfluxDb.js";
import {
  deployOpenFluxChannel,
  toggleOpenFluxChannel,
  removeOpenFluxChannel,
  enrichOpenFluxChannelsLiveStatus,
} from "../openflux/openfluxDeployService.js";
import { generateOpenFluxQrSvg } from "../openflux/openfluxLink.js";
import { OPENFLUX_APP_LINKS } from "../openflux/openfluxConstants.js";
import type { OpenFluxDeployRequest } from "../openflux/openfluxTypes.js";

import { getPanelSettings } from "../panelSettings.js";
const router = Router();

/**
 * Authenticated client endpoint: returns active rescue OpenFlux channel configuration,
 * QR code, and official app download links for emergency access.
 * Requires either an admin session or a verified client (`init_data` or `sub_token`)
 * with an active subscription.
 */
router.get("/client-payload", async (req, res) => {
  const isAdminSession = Boolean(req.session?.user?.ok);
  if (!isAdminSession && getPanelSettings().security.panelDisabled === true) {
    res.status(503).json({
      ok: false,
      error: "panel_disabled",
      message: "Сервис временно недоступен. Проводятся технические работы.",
    });
    return;
  }
  if (!isAdminSession) {
    const initData = String(
      req.query.init_data ?? req.headers["x-telegram-init-data"] ?? "",
    ).trim();
    const subToken = String(
      req.query.sub_token ?? req.headers["x-sub-token"] ?? "",
    ).trim();

    if (!initData && !subToken) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    if (initData) {
      const verified = verifyTelegramWebAppInitData(initData);
      if (!verified.ok || !verified.user.id) {
        res.status(401).json({ ok: false, error: "invalid_init_data" });
        return;
      }
      const linked = findUsersByTelegramChatId(verified.user.id);
      if (!linked.some((u) => userHasActiveSubscription(u))) {
        res.status(403).json({
          ok: false,
          error: "active_subscription_required",
        });
        return;
      }
    } else if (subToken) {
      const user = getUserBySubToken(subToken);
      if (!user) {
        res.status(401).json({ ok: false, error: "invalid_sub_token" });
        return;
      }
      if (!userHasActiveSubscription(user)) {
        res.status(403).json({
          ok: false,
          error: "active_subscription_required",
        });
        return;
      }
    }
  }

  const channel = getRescueChannel();
  if (!channel) {
    res.json({
      ok: true,
      available: false,
      message: "Аварийные каналы OpenFlux пока не настроены администратором",
      apps: OPENFLUX_APP_LINKS,
    });
    return;
  }

  let qrSvg = channel.qr_svg;
  if (channel.share_link) {
    try {
      qrSvg = await generateOpenFluxQrSvg(channel.share_link);
    } catch {
      // fallback to stored qr_svg
    }
  }

  res.json({
    ok: true,
    available: true,
    channel: {
      id: channel.id,
      name: channel.channel_name,
      carrier_type: channel.carrier_type,
      mode: channel.mode,
      share_link: channel.share_link,
      qr_svg: qrSvg,
    },
    apps: OPENFLUX_APP_LINKS,
    instructions: {
      title: "Подключение к OpenFlux (Белые списки)",
      steps: [
        "1. Установите приложение OpenFlux для вашей системы (ссылки ниже).",
        "2. Скопируйте ссылку openflux:// или отсканируйте QR-код в приложении.",
        "3. Нажмите «Подключиться». Весь трафик пойдет через доверенные белые сервисы.",
      ],
    },
  });
});

// Admin-only endpoints below
router.use(requireAuth);

/**
 * GET /api/openflux/channels
 * Lists OpenFlux channels, optionally filtered by server_id.
 * Dynamically provides crisp, up-to-date QR SVG with standard quiet zone.
 */
router.get("/channels", async (req, res) => {
  const serverId = req.query.server_id ? Number(req.query.server_id) : undefined;
  const rawChannels = listOpenFluxChannels(serverId);

  const withQr = await Promise.all(
    rawChannels.map(async (c) => {
      if (c.share_link) {
        try {
          const freshQr = await generateOpenFluxQrSvg(c.share_link);
          return { ...c, qr_svg: freshQr };
        } catch {
          return c;
        }
      }
      return c;
    }),
  );

  let channels = withQr;
  try {
    channels = await enrichOpenFluxChannelsLiveStatus(withQr);
  } catch (err) {
    console.warn("[openflux] enrich live status failed:", err);
  }

  res.json({ ok: true, channels });
});

/**
 * POST /api/openflux/deploy
 * Deploys an OpenFlux channel on a target server with real-time log output.
 */
router.post("/deploy", async (req, res) => {
  const body = req.body as Partial<OpenFluxDeployRequest>;
  if (!body || !body.server_id) {
    res.status(400).json({ ok: false, error: "server_id is required" });
    return;
  }

  const logs: string[] = [];
  const isStreaming =
    req.headers.accept?.includes("application/x-ndjson") ||
    req.query.stream === "1" ||
    req.query.stream === "true";

  if (isStreaming) {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Transfer-Encoding", "chunked");
    res.setHeader("Cache-Control", "no-cache");
  }

  const onLog = (line: string) => {
    logs.push(line);
    if (isStreaming && !res.writableEnded) {
      res.write(JSON.stringify({ type: "log", message: line }) + "\n");
    }
  };

  try {
    const channel = await deployOpenFluxChannel(
      {
        server_id: Number(body.server_id),
        channel_name: body.channel_name,
        carrier_type: body.carrier_type || "cupsonline",
        carrier_url: body.carrier_url,
        mode: body.mode || "l3",
        direct_port: body.direct_port ? Number(body.direct_port) : undefined,
        is_rescue: body.is_rescue !== false,
      },
      onLog,
    );

    if (isStreaming) {
      res.write(JSON.stringify({ type: "done", ok: true, channel }) + "\n");
      res.end();
    } else {
      res.json({ ok: true, channel, logs });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isStreaming) {
      res.write(JSON.stringify({ type: "error", ok: false, error: msg }) + "\n");
      res.end();
    } else {
      res.status(500).json({ ok: false, error: msg, logs });
    }
  }
});

/**
 * POST /api/openflux/channels/:id/toggle
 * Toggles a channel active/inactive.
 */
router.post("/channels/:id/toggle", async (req, res) => {
  const id = String(req.params.id);
  const channel = getOpenFluxChannel(id);
  if (!channel) {
    res.status(404).json({ ok: false, error: "channel_not_found" });
    return;
  }

  try {
    const updated = await toggleOpenFluxChannel(id);
    res.json({ ok: true, channel: updated });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

/**
 * DELETE /api/openflux/channels/:id
 * Removes a channel from the server and DB.
 */
router.delete("/channels/:id", async (req, res) => {
  const id = String(req.params.id);
  const channel = getOpenFluxChannel(id);
  if (!channel) {
    res.status(404).json({ ok: false, error: "channel_not_found" });
    return;
  }

  try {
    await removeOpenFluxChannel(id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

/**
 * POST /api/openflux/generate-ai-config
 * Generates an OpenFlux configuration on demand using DeepSeek AI.
 * Accessible strictly from the admin panel (guarded by requireAuth).
 */
router.post("/generate-ai-config", async (req, res) => {
  try {
    const { generateOpenFluxAiConfig } = await import("../openflux/openfluxAiGenerator.js");
    const result = await generateOpenFluxAiConfig(req.body || {});
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "no_server_configured") {
      res.status(400).json({
        ok: false,
        error: "В панели не выбран и не добавлен сервер для генерации OpenFlux-конфигурации",
      });
      return;
    }
    res.status(500).json({
      ok: false,
      error: msg,
    });
  }
});

export default router;
