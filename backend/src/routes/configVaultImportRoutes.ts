import type { Router } from "express";
import {
  configVaultGroupForApi,
  createConfigVaultGroup,
  importConfigVaultUrisAsPanel,
  listConfigVaultKeys,
} from "../configVaultDb.js";
import { parseProxyUri, proxyConfigSignature } from "../configVaultUri.js";
import {
  assertUsableSubscriptionUris,
  buildSubscriptionPreviewItems,
  extractSubscriptionUserInfoFromBody,
  extractUrisFromSubscriptionBody,
  fetchSubscriptionUrlWithMeta,
  handleVaultGroupTrafficExhausted,
  isSubscriptionTrafficExhausted,
  parseSubscriptionUrlMeta,
} from "../configVaultSubscriptionImport.js";
import { createKazanProbeTunnel, probeVlessEndpointViaSocks } from "../configVaultViaConfig.js";

export interface ConfigVaultImportRouteHelpers {
  mapKeys: (keys: ReturnType<typeof listConfigVaultKeys>) => unknown[];
  mapGroups: (keys: ReturnType<typeof listConfigVaultKeys>) => unknown[];
  vaultPayload: () => Record<string, unknown>;
}

function registerUriNameVariants(map: Record<string, string>, k: string, v: string): void {
  const key = k.trim();
  const val = v.trim();
  if (!key || !val) return;
  map[key] = val;
  const noHash = key.includes("#") ? key.slice(0, key.indexOf("#")).trim() : key;
  if (noHash) map[noHash] = val;
  try {
    const dec = decodeURIComponent(key);
    if (dec) map[dec] = val;
    const decNoHash = decodeURIComponent(noHash);
    if (decNoHash) map[decNoHash] = val;
  } catch {}
  const p = parseProxyUri(key);
  if (p) {
    const fullSig = proxyConfigSignature(p);
    map[fullSig] = val;
    const sig = `${p.address}:${p.port}:${p.uuid || ""}`.toLowerCase();
    map[sig] = val;
    const protoSig = `${(p.protocol || "").toLowerCase()}:${sig}`;
    map[protoSig] = val;
  }
}

export function registerConfigVaultImportRoutes(
  router: Router,
  helpers: ConfigVaultImportRouteHelpers,
): void {
  const { mapKeys, mapGroups, vaultPayload } = helpers;

  /** Скачивает subscription URL (или принимает готовое тело) и возвращает разобранные конфиги без записи в БД. */
  router.post("/preview-from-url", async (req, res) => {
    try {
      const b = (req.body ?? {}) as { url?: unknown; text?: unknown };
      const textRaw = String(b.text ?? "").trim();
      const url = String(b.url ?? "").trim();
      let body: string;
      let userInfo: unknown = null;
      if (textRaw) {
        body = textRaw;
        userInfo = extractSubscriptionUserInfoFromBody(body) || parseSubscriptionUrlMeta(textRaw);
      } else if (url) {
        const fetched = await fetchSubscriptionUrlWithMeta(url);
        body = fetched.body;
        userInfo = fetched.userInfo;
      } else {
        res.status(400).json({ error: "Вставьте ссылку на подписку или содержимое ответа" });
        return;
      }
      const uris = assertUsableSubscriptionUris(extractUrisFromSubscriptionBody(body));
      res.json({
        items: buildSubscriptionPreviewItems(uris),
        count: uris.length,
        user_info: userInfo,
      });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  /** Сохраняет выбранные URI из превью; при create_group создает группу с сохранением ссылки */
  router.post("/import-from-url/confirm", async (req, res) => {
    try {
      const b = (req.body ?? {}) as {
        uris?: unknown;
        names?: unknown;
        original_names?: unknown;
        items?: unknown;
        active?: unknown;
        notify_on_fail?: unknown;
        create_group?: unknown;
        group_name?: unknown;
        source_url?: unknown;
      };
      const namesMap: Record<string, string> = {};
      if (b.names && typeof b.names === "object" && !Array.isArray(b.names)) {
        for (const [k, v] of Object.entries(b.names as Record<string, unknown>)) {
          if (typeof v === "string") registerUriNameVariants(namesMap, k, v);
        }
      }
      if (Array.isArray(b.items)) {
        for (const it of b.items) {
          if (it && typeof it === "object") {
            const u = String((it as { uri?: unknown }).uri ?? "").trim();
            const n = String(
              (it as { name?: unknown; display_name?: unknown }).name ??
                (it as { display_name?: unknown }).display_name ??
                "",
            ).trim();
            if (u && n) registerUriNameVariants(namesMap, u, n);
          }
        }
      }

      const originalNamesMap: Record<string, string> = {};
      const registerOriginalName = (rawUri: string, originalName: string) => {
        const u = rawUri.trim();
        const n = originalName.trim().slice(0, 120);
        if (!u || !n) return;
        originalNamesMap[u] = n;
        const noHash = u.includes("#") ? u.slice(0, u.indexOf("#")) : u;
        originalNamesMap[noHash] = n;
        try {
          originalNamesMap[decodeURIComponent(u)] = n;
          originalNamesMap[decodeURIComponent(noHash)] = n;
        } catch {}
      };

      if (b.original_names && typeof b.original_names === "object" && !Array.isArray(b.original_names)) {
        for (const [k, v] of Object.entries(b.original_names as Record<string, unknown>)) {
          if (typeof v === "string") registerOriginalName(k, v);
        }
      }
      if (Array.isArray(b.items)) {
        for (const it of b.items) {
          if (it && typeof it === "object") {
            const u = String((it as { uri?: unknown }).uri ?? "").trim();
            const orig = String((it as { original_name?: unknown }).original_name ?? "").trim();
            if (u && orig) registerOriginalName(u, orig);
          }
        }
      }

      let uris = Array.isArray(b.uris)
        ? b.uris.map((x) => String(x ?? "").trim()).filter(Boolean)
        : [];
      if (uris.length === 0 && Array.isArray(b.items)) {
        uris = b.items
          .map((it) => (it && typeof it === "object" ? String((it as { uri?: unknown }).uri ?? "").trim() : ""))
          .filter(Boolean);
      }
      if (uris.length === 0) {
        res.status(400).json({ error: "Не выбрано ни одного конфига" });
        return;
      }

      const shouldCreateGroup =
        b.create_group === true || b.create_group === 1 || b.create_group === "1";
      const sourceUrl =
        shouldCreateGroup && typeof b.source_url === "string" && b.source_url.trim()
          ? b.source_url.trim()
          : null;
      const notifyOnExpiry = Boolean(
        (b as Record<string, unknown>).notify_on_expiry === true ||
        (b as Record<string, unknown>).notify_on_expiry === 1 ||
        (b as Record<string, unknown>).notify_on_expiry === "1" ||
        (b as Record<string, unknown>).notifyOnExpiry === true ||
        (b as Record<string, unknown>).notifyOnExpiry === 1 ||
        (b as Record<string, unknown>).notifyOnExpiry === "1",
      );
      const rawDate =
        typeof (b as Record<string, unknown>).expiry_notify_date === "string"
          ? ((b as Record<string, unknown>).expiry_notify_date as string)
          : typeof (b as Record<string, unknown>).expiryNotifyDate === "string"
            ? ((b as Record<string, unknown>).expiryNotifyDate as string)
            : "";
      const expiryNotifyDate = notifyOnExpiry && rawDate.trim() ? rawDate.trim() : null;

      const subUploadBytes =
        (b as Record<string, unknown>).sub_upload_bytes != null &&
        Number.isFinite(Number((b as Record<string, unknown>).sub_upload_bytes))
          ? Math.floor(Number((b as Record<string, unknown>).sub_upload_bytes))
          : null;
      const subDownloadBytes =
        (b as Record<string, unknown>).sub_download_bytes != null &&
        Number.isFinite(Number((b as Record<string, unknown>).sub_download_bytes))
          ? Math.floor(Number((b as Record<string, unknown>).sub_download_bytes))
          : null;
      const subTotalBytes =
        (b as Record<string, unknown>).sub_total_bytes != null &&
        Number.isFinite(Number((b as Record<string, unknown>).sub_total_bytes))
          ? Math.floor(Number((b as Record<string, unknown>).sub_total_bytes))
          : null;
      const subExpireAt =
        (b as Record<string, unknown>).sub_expire_at != null &&
        Number.isFinite(Number((b as Record<string, unknown>).sub_expire_at))
          ? Math.floor(Number((b as Record<string, unknown>).sub_expire_at))
          : null;

      let groupId: number | null = null;
      let group: ReturnType<typeof createConfigVaultGroup> | null = null;

      if (shouldCreateGroup) {
        let gName = typeof b.group_name === "string" ? b.group_name.trim().slice(0, 120) : "";
        if (!gName && sourceUrl) {
          try {
            const u = new URL(sourceUrl);
            gName = `Подписка (${u.hostname})`;
          } catch {
            gName = "Группа подписки";
          }
        }
        if (!gName) gName = "Новая группа";
        group = createConfigVaultGroup(
          gName,
          [],
          sourceUrl,
          true,
          notifyOnExpiry,
          expiryNotifyDate,
          subUploadBytes,
          subDownloadBytes,
          subTotalBytes,
          subExpireAt,
        );
        groupId = group.id;
      }

      const wlFlag = (b as Record<string, unknown>).whitelist_only;
      const result = importConfigVaultUrisAsPanel(uris, {
        active: !(b.active === false || b.active === 0 || b.active === "0"),
        notify_on_fail: !(b.notify_on_fail === false || b.notify_on_fail === 0 || b.notify_on_fail === "0"),
        group_id: groupId,
        names: namesMap,
        original_names: originalNamesMap,
        notify_on_expiry: notifyOnExpiry,
        expiry_notify_date: expiryNotifyDate,
        whitelist_only: wlFlag === true || wlFlag === 1 || wlFlag === "1",
      });

      if (result.added === 0 && result.errors.length > 0) {
        res.status(400).json({ error: result.errors[0], ...result, keys: mapKeys(listConfigVaultKeys()) });
        return;
      }

      if (group && isSubscriptionTrafficExhausted(group)) {
        const usedBytes = (group.sub_upload_bytes ?? 0) + (group.sub_download_bytes ?? 0);
        await handleVaultGroupTrafficExhausted({
          vault: "config",
          groupId: group.id,
          groupName: group.name,
          sourceUrl: group.source_url,
          usedBytes,
          totalBytes: group.sub_total_bytes!,
        });
        res.json({
          ...result,
          group: null,
          group_deleted: true,
          reason: "traffic_exhausted",
          ...vaultPayload(),
        });
        return;
      }

      const keys = listConfigVaultKeys();
      res.json({
        ...result,
        group: group ? configVaultGroupForApi(group, keys) : null,
        keys: mapKeys(keys),
        groups: mapGroups(keys),
      });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  /** Проверка доступности списка спарсенных конфигов через казанский зонд до сохранения */
  router.post("/check-preview-keys", async (req, res) => {
    try {
      const b = (req.body ?? {}) as { uris?: unknown };
      const uris = Array.isArray(b.uris)
        ? b.uris.map((x) => String(x ?? "").trim()).filter(Boolean)
        : [];
      if (uris.length === 0) {
        res.json({ results: {} });
        return;
      }
      const tunnel = createKazanProbeTunnel();
      const results: Record<string, { status: string; latency_ms: number | null; error?: string | null }> = {};

      const limit = 5;
      for (let i = 0; i < uris.length; i += limit) {
        const chunk = uris.slice(i, i + limit);
        await Promise.all(
          chunk.map(async (uri) => {
            try {
              const probe = await probeVlessEndpointViaSocks(
                uri,
                tunnel.socksHost,
                tunnel.socksPort,
                2,
                5,
                tunnel.auth,
                {
                  emulateClient: "happ",
                  strictRu: true,
                },
              );
              results[uri] = {
                status: probe.status,
                latency_ms: probe.avg_latency_ms,
                error: probe.last_error,
              };
            } catch (e) {
              results[uri] = {
                status: "unavailable",
                latency_ms: null,
                error: e instanceof Error ? e.message : String(e),
              };
            }
          }),
        );
      }

      res.json({ results });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}
