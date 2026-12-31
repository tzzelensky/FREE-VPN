import { Router } from "express";
import {
bulkAssignConfigVaultKeys,
bulkDeleteConfigVaultKeys,
bulkRenameConfigVaultKeys,
bulkSetConfigVaultWhitelistOnly,
assignKeysToConfigVaultGroup,
cascadeConfigForApi,
configVaultGroupForApi,
createConfigVaultGroup,
createConfigVaultKey,
deleteConfigVaultGroupWithKeys,
deleteConfigVaultKey,
dissolveConfigVaultGroup,
getConfigVaultGroup,
getConfigVaultKey,
getConfigVaultSettings,
getEffectiveSubscriptionVaultKeys,
importConfigVaultKeys,isKeyInSubscriptions,
listConfigVaultChecks,
listConfigVaultGroups,
listConfigVaultKeys,
purgeConfigVaultChecksOlderThanDays,
saveConfigVaultSettings,
setConfigVaultGroupInSubscriptions,
setConfigVaultKeyInSubscriptions,
setConfigVaultSubscriptionTargets,
updateConfigVaultGroup,
updateConfigVaultKey,
upsertConfigVaultKeyFromJsonImport,
vaultKeyForApi,
viaConfigForApi,
startConfigVaultGeminiSync,
type CascadeConfigPatch
} from "../configVaultDb.js";
import {
getCascadeStatusSummary,
resolveCascadeBridgeTarget,
selectCascadeTrialKeys,
syncCascadeToBridgeServer,
} from "../configVaultCascade.js";
import {
getConfigVaultOverview,
runConfigVaultCheckForKey,
runConfigVaultCheckUnchecked,
startConfigVaultCheckAllBackground,
startConfigVaultCheckAllViaConfigBackground,
startAutoSpeedRuProbeBackground,
} from "../configVaultService.js";
import { parseProxyUri,validateConfigVaultKeyInput,parseConfigVaultJsonImport } from "../configVaultUri.js";
import {
handleVaultGroupTrafficExhausted,
isSubscriptionTrafficExhausted,syncConfigVaultGroupFromUrl
} from "../configVaultSubscriptionImport.js";
import {
isWhitelistVaultEnabled
} from "../whitelistVaultDb.js";

import { shareLinkToHappProfile } from "../happSubscriptionJson.js";
import { getPanelSettings } from "../panelSettings.js";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  checkAndTriggerLowTrafficTrialHunt,
  maybeTriggerOutageAutoHuntAfterSync,
} from "../configVaultSyncLoop.js";
import {
  isTrialVaultGroup,
  resetBelowLimitAutoHuntCooldown,
  triggerBelowLimitAutoHuntIfNeeded,
} from "../botHunterService.js";
import { registerConfigVaultImportRoutes } from "./configVaultImportRoutes.js";

const router = Router();
router.use(requireAuth);

function includeRaw(): boolean {
  return !getPanelSettings().security.maskSecrets;
}

function parseBoolFlag(v: unknown): boolean {
  return v === true || v === 1 || v === "1";
}

function triggerCascadeResyncIfConfigured(): void {
  if (process.env.VITEST) return;
  const cfg = getConfigVaultSettings();
  if (cfg.cascade?.enabled && resolveCascadeBridgeTarget(cfg.cascade)) {
    void syncCascadeToBridgeServer({ force: true }).catch(() => {});
  }
}

function mapKeys(
  keys: ReturnType<typeof listConfigVaultKeys>,
  groups?: ReturnType<typeof listConfigVaultGroups>,
  cfg = getConfigVaultSettings(),
) {
  const groupsById = new Map((groups ?? listConfigVaultGroups()).map((g) => [g.id, g]));
  const effectiveSubs = new Set(getEffectiveSubscriptionVaultKeys(cfg).map((k) => k.id));
  const cascadeKeyIds = cfg.cascade?.enabled
    ? new Set(selectCascadeTrialKeys(keys, cfg).allSelectedIds)
    : undefined;
  // Список хранилища: никогда не отдаём raw_uri целиком (открой ключ отдельно при необходимости).
  return keys.map((k) => vaultKeyForApi(k, false, groupsById, cfg, effectiveSubs, cascadeKeyIds));
}

function mapGroups(
  keys: ReturnType<typeof listConfigVaultKeys>,
  groups?: ReturnType<typeof listConfigVaultGroups>,
) {
  const counts = new Map<number, number>();
  for (const k of keys) {
    if (k.group_id != null) {
      counts.set(k.group_id, (counts.get(k.group_id) ?? 0) + 1);
    }
  }
  return (groups ?? listConfigVaultGroups()).map((g) => ({
    ...g,
    cascade_only: Boolean(g.cascade_only),
    keys_count: counts.get(g.id) ?? 0,
  }));
}

function vaultPayload() {
  const keys = listConfigVaultKeys();
  const groups = listConfigVaultGroups();
  const cfg = getConfigVaultSettings();
  return {
    ...getConfigVaultOverview(keys, cfg),
    whitelist_enabled: isWhitelistVaultEnabled(),
    keys: mapKeys(keys, groups, cfg),
    groups: mapGroups(keys, groups),
  };
}

router.get("/", (_req, res) => {
  res.json(vaultPayload());
});

router.get("/settings", (_req, res) => {
  res.json({
    ...getConfigVaultOverview(),
    whitelist_enabled: isWhitelistVaultEnabled(),
  });
});

router.patch("/settings", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const viaIn = b.via_config;
    let viaPatch:
      | {
          raw?: string;
          check_only_via?: boolean;
          try_refresh_subscription?: boolean;
          subscription_refresh_tg_id?: number | null;
          check_servers?: boolean;
        }
      | undefined;
    if (viaIn && typeof viaIn === "object") {
      const v = viaIn as Record<string, unknown>;
      viaPatch = {};
      if (v.raw !== undefined) viaPatch.raw = String(v.raw);
      if (v.check_only_via !== undefined) viaPatch.check_only_via = Boolean(v.check_only_via);
      if (v.try_refresh_subscription !== undefined) {
        viaPatch.try_refresh_subscription = Boolean(v.try_refresh_subscription);
      }
      if (v.subscription_refresh_tg_id !== undefined) {
        viaPatch.subscription_refresh_tg_id =
          v.subscription_refresh_tg_id === null || v.subscription_refresh_tg_id === ""
            ? null
            : Math.floor(Number(v.subscription_refresh_tg_id));
      }
      if (v.check_servers !== undefined) viaPatch.check_servers = Boolean(v.check_servers);
    }
    const cascadeIn = b.cascade;
    let cascadePatch: CascadeConfigPatch | undefined;
    const ensureCascadePatch = () => {
      if (!cascadePatch) cascadePatch = {};
      return cascadePatch;
    };
    if (cascadeIn && typeof cascadeIn === "object") {
      const c = cascadeIn as Record<string, unknown>;
      const cp = ensureCascadePatch();
      if (c.enabled !== undefined) cp.enabled = Boolean(c.enabled);
      if (c.server_id !== undefined) {
        cp.server_id = c.server_id === null || c.server_id === "" ? null : Number(c.server_id);
      }
      if (c.host !== undefined) cp.host = String(c.host);
      if (c.ssh_port !== undefined && Number.isFinite(Number(c.ssh_port))) cp.ssh_port = Number(c.ssh_port);
      if (c.ssh_user !== undefined) cp.ssh_user = String(c.ssh_user);
      if (typeof c.ssh_password === "string") cp.ssh_password = c.ssh_password;
      if (c.clear_ssh_password !== undefined) cp.clear_ssh_password = Boolean(c.clear_ssh_password);
      if (c.ssh_host_key_sha256 !== undefined) cp.ssh_host_key_sha256 = String(c.ssh_host_key_sha256);
      if (c.auto_port !== undefined && Number.isFinite(Number(c.auto_port))) cp.auto_port = Number(c.auto_port);
      if (c.main_port !== undefined && Number.isFinite(Number(c.main_port))) cp.main_port = Number(c.main_port);
      if (c.ai_port !== undefined && Number.isFinite(Number(c.ai_port))) cp.ai_port = Number(c.ai_port);
      if (c.api_port !== undefined && Number.isFinite(Number(c.api_port))) cp.api_port = Number(c.api_port);
      if (c.sni !== undefined) cp.sni = String(c.sni);
      if (c.reality_private_key !== undefined) cp.reality_private_key = String(c.reality_private_key);
      if (c.reality_public_key !== undefined) cp.reality_public_key = String(c.reality_public_key);
      if (c.reality_short_id !== undefined) cp.reality_short_id = String(c.reality_short_id);
      if (c.fingerprint !== undefined) cp.fingerprint = String(c.fingerprint);
      if (c.max_trials !== undefined && Number.isFinite(Number(c.max_trials))) cp.max_trials = Number(c.max_trials);
      if (c.key_ids !== undefined && Array.isArray(c.key_ids)) {
        cp.key_ids = c.key_ids.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0);
      }
      if (c.auto_entry_enabled !== undefined) cp.auto_entry_enabled = Boolean(c.auto_entry_enabled);
      if (c.ai_entry_enabled !== undefined) cp.ai_entry_enabled = Boolean(c.ai_entry_enabled);
      if (c.hide_direct_vault_keys !== undefined) cp.hide_direct_vault_keys = Boolean(c.hide_direct_vault_keys);
      if (c.cascade_panel_servers !== undefined) cp.cascade_panel_servers = Boolean(c.cascade_panel_servers);
      if (c.memory_limit_mb !== undefined && Number.isFinite(Number(c.memory_limit_mb))) {
        cp.memory_limit_mb = Number(c.memory_limit_mb);
      }
      if (c.auto_label !== undefined) cp.auto_label = String(c.auto_label);
      if (c.main_label !== undefined) cp.main_label = String(c.main_label);
      if (c.ai_label !== undefined) cp.ai_label = String(c.ai_label);
    }
    if (b.cascade_enabled !== undefined) ensureCascadePatch().enabled = Boolean(b.cascade_enabled);
    if (b.cascade_max_trials !== undefined && Number.isFinite(Number(b.cascade_max_trials))) {
      ensureCascadePatch().max_trials = Number(b.cascade_max_trials);
    }
    if (Array.isArray(b.cascade_key_ids)) {
      ensureCascadePatch().key_ids = b.cascade_key_ids
        .map((x) => Math.floor(Number(x)))
        .filter((n) => Number.isFinite(n) && n > 0);
    }
    const settingsPatch: Parameters<typeof saveConfigVaultSettings>[0] = {};
    if (b.auto_check_enabled !== undefined) {
      settingsPatch.auto_check_enabled = Boolean(b.auto_check_enabled);
    }
    if (b.interval_minutes !== undefined && Number.isFinite(Number(b.interval_minutes))) {
      settingsPatch.interval_minutes = Number(b.interval_minutes);
    }
    if (b.sync_interval_minutes !== undefined && Number.isFinite(Number(b.sync_interval_minutes))) {
      settingsPatch.sync_interval_minutes = Number(b.sync_interval_minutes);
    }
    if (b.attempts_per_check !== undefined && Number.isFinite(Number(b.attempts_per_check))) {
      settingsPatch.attempts_per_check = Number(b.attempts_per_check);
    }
    if (b.attempt_timeout_sec !== undefined && Number.isFinite(Number(b.attempt_timeout_sec))) {
      settingsPatch.attempt_timeout_sec = Number(b.attempt_timeout_sec);
    }
    if (b.test_url != null) {
      settingsPatch.test_url = String(b.test_url);
    }
    if (b.notify_on_unavailable !== undefined) {
      settingsPatch.notify_on_unavailable = Boolean(b.notify_on_unavailable);
    }
    if (b.notify_on_recovery !== undefined) {
      settingsPatch.notify_on_recovery = Boolean(b.notify_on_recovery);
    }
    if (b.notify_cooldown_minutes !== undefined && Number.isFinite(Number(b.notify_cooldown_minutes))) {
      settingsPatch.notify_cooldown_minutes = Number(b.notify_cooldown_minutes);
    }
    if (b.check_via_ru_server !== undefined) {
      settingsPatch.check_via_ru_server = Boolean(b.check_via_ru_server);
    }
    if (b.ru_server_auto_manage_subs !== undefined) {
      settingsPatch.ru_server_auto_manage_subs = Boolean(b.ru_server_auto_manage_subs);
    }
    if (b.ru_server_client_emulation !== undefined) {
      settingsPatch.ru_server_client_emulation =
        String(b.ru_server_client_emulation).trim().toLowerCase() === "incy" ? "incy" : "happ";
    }
    if (b.fastest_mode_enabled !== undefined) {
      settingsPatch.fastest_mode_enabled = Boolean(b.fastest_mode_enabled);
    }
    if (b.auto_fastest_enabled !== undefined) {
      settingsPatch.auto_fastest_enabled = Boolean(b.auto_fastest_enabled);
    }
    if (b.fastest_limit !== undefined && Number.isFinite(Number(b.fastest_limit))) {
      settingsPatch.fastest_limit = Number(b.fastest_limit);
    }
    if (b.auto_hunt_below_fastest_limit !== undefined) {
      settingsPatch.auto_hunt_below_fastest_limit = Boolean(b.auto_hunt_below_fastest_limit);
    }
    if (b.exclude_unavailable_keys !== undefined) {
      settingsPatch.exclude_unavailable_keys = Boolean(b.exclude_unavailable_keys);
    }
    if (b.max_latency_filter_ms !== undefined) {
      if (b.max_latency_filter_ms === null || Number(b.max_latency_filter_ms) === 0) {
        settingsPatch.max_latency_filter_ms = null;
      } else if (Number.isFinite(Number(b.max_latency_filter_ms))) {
        settingsPatch.max_latency_filter_ms = Number(b.max_latency_filter_ms);
      }
    }
    if (viaPatch !== undefined) settingsPatch.via_config = viaPatch;
    if (cascadePatch !== undefined) settingsPatch.cascade = cascadePatch;
    const prevSettings = getConfigVaultSettings();
    const settings = saveConfigVaultSettings(settingsPatch);
    if (!prevSettings.auto_fastest_enabled && settings.auto_fastest_enabled && !process.env.VITEST) {
      startAutoSpeedRuProbeBackground();
    }
    if (!process.env.VITEST && settings.auto_hunt_below_fastest_limit && settings.fastest_limit > 0) {
      if (!prevSettings.auto_hunt_below_fastest_limit || settings.fastest_limit > prevSettings.fastest_limit) {
        resetBelowLimitAutoHuntCooldown();
      }
      triggerBelowLimitAutoHuntIfNeeded();
    }
    const overview = getConfigVaultOverview();
    res.json({
      ...overview,
      settings: {
        ...(() => {
          const { via_config, cascade, ...rest } = settings;
          return {
            ...rest,
            via_config: viaConfigForApi(via_config, false),
            cascade: cascadeConfigForApi(cascade),
          };
        })(),
      },
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/cascade/status", (_req, res) => {
  const settings = getConfigVaultSettings();
  res.json({
    cascade: cascadeConfigForApi(settings.cascade),
    status: getCascadeStatusSummary(settings),
  });
});

router.post("/cascade/sync", async (_req, res) => {
  try {
    const syncResult = await syncCascadeToBridgeServer({ force: true });
    const settings = getConfigVaultSettings();
    res.status(syncResult.ok ? 200 : 400).json({
      ...syncResult,
      cascade: cascadeConfigForApi(settings.cascade),
      status: getCascadeStatusSummary(settings),
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/auto-speed/probe", (_req, res) => {
  try {
    const { started, already_running } = startAutoSpeedRuProbeBackground();
    res.json({
      ok: true,
      started,
      already_running,
      ...vaultPayload(),
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/via-config", (_req, res) => {
  const via = getConfigVaultSettings().via_config;
  res.json({ via_config: viaConfigForApi(via, true) });
});

router.post("/check-all-via-config", async (_req, res) => {
  try {
    const { total, already_running, subscription_refresh, servers_targets } =
      await startConfigVaultCheckAllViaConfigBackground();
    res.json({
      started: true,
      already_running,
      total,
      checked: 0,
      servers_targets,
      subscription_refresh,
      ...getConfigVaultOverview(),
      keys: mapKeys(listConfigVaultKeys()),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/", (req, res) => {
  try {
    const b = (req.body ?? {}) as {
      name?: unknown;
      raw_uri?: unknown;
      active?: unknown;
      notify_on_fail?: unknown;
      subscription_mode?: unknown;
      subscription_user_ids?: unknown;
      whitelist_only?: unknown;
    };
    const name = String(b.name ?? "").trim();
    const raw_uri = String(b.raw_uri ?? "").trim();
    const err = validateConfigVaultKeyInput(
      name,
      raw_uri,
      listConfigVaultKeys().map((k) => k.raw_uri),
    );
    if (err) {
      res.status(400).json({ error: err });
      return;
    }
    const subscription_mode =
      String(b.subscription_mode ?? "all").trim().toLowerCase() === "selected" ? "selected" : "all";
    const whitelist_only =
      b.whitelist_only === true || b.whitelist_only === 1 || b.whitelist_only === "1";
    const notify_on_expiry = Boolean(
      (b as Record<string, unknown>).notify_on_expiry === true ||
      (b as Record<string, unknown>).notify_on_expiry === 1 ||
      (b as Record<string, unknown>).notify_on_expiry === "1",
    );
    const rawDate =
      typeof (b as Record<string, unknown>).expiry_notify_date === "string"
        ? ((b as Record<string, unknown>).expiry_notify_date as string)
        : "";
    const expiry_notify_date = notify_on_expiry && rawDate.trim() ? rawDate.trim() : null;
    const created = createConfigVaultKey({
      name,
      raw_uri,
      active: !(b.active === false || b.active === 0 || b.active === "0"),
      notify_on_fail: !(b.notify_on_fail === false || b.notify_on_fail === 0 || b.notify_on_fail === "0"),
      subscription_mode,
      subscription_user_ids: Array.isArray(b.subscription_user_ids)
        ? b.subscription_user_ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
        : [],
      notify_on_expiry,
      expiry_notify_date,
      whitelist_only,
    });
    res.status(201).json({ key: vaultKeyForApi(created, includeRaw()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/import", (req, res) => {
  try {
    const b = (req.body ?? {}) as {
      text?: unknown;
      name_prefix?: unknown;
      active?: unknown;
      notify_on_fail?: unknown;
      whitelist_only?: unknown;
    };
    const text = String(b.text ?? "");
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const result = importConfigVaultKeys(lines, {
      name_prefix: String(b.name_prefix ?? "").trim(),
      active: !(b.active === false || b.active === 0 || b.active === "0"),
      notify_on_fail: !(b.notify_on_fail === false || b.notify_on_fail === 0 || b.notify_on_fail === "0"),
      whitelist_only: b.whitelist_only === true || b.whitelist_only === 1 || b.whitelist_only === "1",
    });
    res.json({ ...result, keys: mapKeys(listConfigVaultKeys()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

registerConfigVaultImportRoutes(router, { mapKeys, mapGroups, vaultPayload });

router.post("/import-json", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const jsonText = String(b.json ?? b.text ?? "").trim();
    if (!jsonText) {
      res.status(400).json({ error: "Вставьте JSON-конфиг" });
      return;
    }
    const parsed = parseConfigVaultJsonImport(jsonText);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const customName = String(b.name ?? "").trim();
    const importAll = b.import_all !== false && b.import_all !== 0 && b.import_all !== "0";
    const items = parsed.items.length > 1 && importAll ? parsed.items : [parsed.items[0]!];
    const activeDefault = !(b.active === false || b.active === 0 || b.active === "0");
    const notifyDefault = !(b.notify_on_fail === false || b.notify_on_fail === 0 || b.notify_on_fail === "0");
    const whitelistOnly = b.whitelist_only === true || b.whitelist_only === 1 || b.whitelist_only === "1";
    const created: ReturnType<typeof createConfigVaultKey>[] = [];
    const updated: ReturnType<typeof createConfigVaultKey>[] = [];
    const errors: string[] = [];
    let skipped_duplicates = 0;
    for (const item of items) {
      const name =
        customName && items.length > 1
          ? `${customName} · ${item.name}`.slice(0, 120)
          : customName || item.name;
      try {
        const r = upsertConfigVaultKeyFromJsonImport({
          name,
          raw_uri: item.uri,
          active: item.active !== undefined ? item.active : activeDefault,
          notify_on_fail: notifyDefault,
          client_json: item.client_json ?? null,
          whitelist_only: whitelistOnly,
        });
        if (r.created) created.push(r.key);
        else if (item.client_json) updated.push(r.key);
        else skipped_duplicates += 1;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("уже есть")) skipped_duplicates += 1;
        else errors.push(msg);
      }
    }
    if (created.length === 0 && updated.length === 0) {
      res.status(400).json({
        error: errors[0] ?? (skipped_duplicates > 0 ? "Все ключи уже есть в хранилище" : "Не удалось импортировать ключи"),
      });
      return;
    }
    res.status(201).json({
      added: created.length,
      updated: updated.length,
      skipped_duplicates,
      errors,
      keys: mapKeys(listConfigVaultKeys()),
      parsed_uris: items.map((x) => x.uri),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/bulk/rename", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(b.ids) ? b.ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0) : [];
    const remark = String(b.remark ?? b.name ?? "").trim();
    const result = bulkRenameConfigVaultKeys(ids, remark);
    res.json({ ...result, keys: mapKeys(listConfigVaultKeys()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/bulk/assignment", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(b.ids) ? b.ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0) : [];
    const modeRaw = String(b.subscription_mode ?? "selected").trim().toLowerCase();
    if (modeRaw !== "all" && modeRaw !== "selected") {
      res.status(400).json({ error: "Некорректный режим назначения" });
      return;
    }
    const userIds = Array.isArray(b.subscription_user_ids)
      ? b.subscription_user_ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
      : [];
    const result = bulkAssignConfigVaultKeys(ids, modeRaw, userIds);
    res.json({ ...result, keys: mapKeys(listConfigVaultKeys()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/bulk/delete", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(b.ids) ? b.ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0) : [];
    const result = bulkDeleteConfigVaultKeys(ids);
    res.json({ ...result, keys: mapKeys(listConfigVaultKeys()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/bulk/whitelist", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(b.ids) ? b.ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0) : [];
    const whitelistOnly = b.whitelist_only === true || b.whitelist_only === 1 || b.whitelist_only === "1";
    const result = bulkSetConfigVaultWhitelistOnly(ids, whitelistOnly);
    res.json({ ...result, keys: mapKeys(listConfigVaultKeys()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/export", (req, res) => {
  const mode = String(req.query.mode ?? "all").trim().toLowerCase();
  let keys = listConfigVaultKeys();
  if (mode === "active") keys = keys.filter((k) => k.active);
  else if (mode === "subscriptions") keys = keys.filter((k) => isKeyInSubscriptions(k));
  else if (mode === "available") keys = keys.filter((k) => k.last_check_status === "available");
  const body = keys.map((k) => k.raw_uri).join("\n");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="vless-keys-${mode}.txt"`);
  res.send(body);
});

router.post("/check-all", (_req, res) => {
  try {
    const { total, already_running } = startConfigVaultCheckAllBackground("manual");
    res.json({
      started: true,
      already_running,
      total,
      checked: 0,
      ...vaultPayload(),
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/sync-gemini", (_req, res) => {
  try {
    const result = startConfigVaultGeminiSync();
    res.json({ ok: true, started: result.started, already_running: result.already_running, total: result.total, ...vaultPayload() });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/groups", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = String(b.name ?? "").trim();
    const keyIds = Array.isArray(b.key_ids)
      ? b.key_ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
      : Array.isArray(b.ids)
        ? b.ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
        : [];
    const cascadeOnly = parseBoolFlag(b.cascade_only);
    const group = createConfigVaultGroup(
      name,
      keyIds,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      cascadeOnly,
    );
    if (isTrialVaultGroup(group.id, group.name)) {
      checkAndTriggerLowTrafficTrialHunt();
    }
    if (cascadeOnly && keyIds.length > 0) {
      triggerCascadeResyncIfConfigured();
    }

    const keys = listConfigVaultKeys();
    res.status(201).json({
      group: configVaultGroupForApi(group, keys),
      ...vaultPayload(),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.patch("/groups/:groupId", async (req, res) => {
  try {
    const id = Math.floor(Number(req.params.groupId));
    const groupBefore = getConfigVaultGroup(id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const group = updateConfigVaultGroup(id, {
      name: b.name != null ? String(b.name) : undefined,
      source_url:
        b.source_url !== undefined
          ? typeof b.source_url === "string" && b.source_url.trim()
            ? b.source_url.trim()
            : null
          : undefined,
      notify_on_expiry:
        b.notify_on_expiry !== undefined ? Boolean(b.notify_on_expiry) : undefined,
      cascade_only:
        b.cascade_only !== undefined ? parseBoolFlag(b.cascade_only) : undefined,
      expiry_notify_date:
        b.expiry_notify_date !== undefined
          ? typeof b.expiry_notify_date === "string" && b.expiry_notify_date.trim()
            ? b.expiry_notify_date.trim()
            : null
          : undefined,
      expiry_notified_at:
        b.expiry_notified_at !== undefined
          ? typeof b.expiry_notified_at === "string" && b.expiry_notified_at.trim()
            ? b.expiry_notified_at.trim()
            : null
          : undefined,
      sub_upload_bytes:
        b.sub_upload_bytes !== undefined
          ? b.sub_upload_bytes != null && Number.isFinite(Number(b.sub_upload_bytes))
            ? Math.floor(Number(b.sub_upload_bytes))
            : null
          : undefined,
      sub_download_bytes:
        b.sub_download_bytes !== undefined
          ? b.sub_download_bytes != null && Number.isFinite(Number(b.sub_download_bytes))
            ? Math.floor(Number(b.sub_download_bytes))
            : null
          : undefined,
      sub_total_bytes:
        b.sub_total_bytes !== undefined
          ? b.sub_total_bytes != null && Number.isFinite(Number(b.sub_total_bytes))
            ? Math.floor(Number(b.sub_total_bytes))
            : null
          : undefined,
      sub_expire_at:
        b.sub_expire_at !== undefined
          ? b.sub_expire_at != null && Number.isFinite(Number(b.sub_expire_at))
            ? Math.floor(Number(b.sub_expire_at))
            : null
          : undefined,
    });

    if (isSubscriptionTrafficExhausted(group)) {
      const usedBytes = (group.sub_upload_bytes ?? 0) + (group.sub_download_bytes ?? 0);
      await handleVaultGroupTrafficExhausted({
        vault: "config",
        groupId: group.id,
        groupName: group.name,
        sourceUrl: group.source_url,
        usedBytes,
        totalBytes: group.sub_total_bytes!,
      });
      if (isTrialVaultGroup(group.id, group.name)) {
        checkAndTriggerLowTrafficTrialHunt({
          exhaustedTrialGroup: { id: group.id, name: group.name },
        });
      }
      if (groupBefore?.cascade_only) {
        triggerCascadeResyncIfConfigured();
      }
      res.json({
        ok: true,
        group: null,
        group_deleted: true,
        reason: "traffic_exhausted",
        ...vaultPayload(),
      });
      return;
    }

    if (isTrialVaultGroup(group.id, group.name)) {
      checkAndTriggerLowTrafficTrialHunt();
    }

    if (Boolean(groupBefore?.cascade_only) !== Boolean(group.cascade_only)) {
      triggerCascadeResyncIfConfigured();
    }

    const keys = listConfigVaultKeys();
    res.json({
      group: configVaultGroupForApi(group, keys),
      ...vaultPayload(),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete("/groups/:groupId", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.groupId));
    dissolveConfigVaultGroup(id);
    res.json({ ok: true, ...vaultPayload() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/groups/:groupId/delete-with-keys", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.groupId));
    const groupBefore = getConfigVaultGroup(id);
    const result = deleteConfigVaultGroupWithKeys(id);
    if (groupBefore?.cascade_only && result.deleted_keys > 0) {
      triggerCascadeResyncIfConfigured();
    }
    if (!process.env.VITEST && result.deleted_keys > 0) {
      triggerBelowLimitAutoHuntIfNeeded();
    }
    res.json({ ok: true, ...result, ...vaultPayload() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/groups/:groupId/keys", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.groupId));
    const b = (req.body ?? {}) as Record<string, unknown>;
    const keyIds = Array.isArray(b.key_ids)
      ? b.key_ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
      : Array.isArray(b.ids)
        ? b.ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
        : [];
    const group = assignKeysToConfigVaultGroup(id, keyIds);
    if (isTrialVaultGroup(group.id, group.name)) {
      checkAndTriggerLowTrafficTrialHunt();
    }
    if (group.cascade_only && keyIds.length > 0) {
      triggerCascadeResyncIfConfigured();
    }

    const keys = listConfigVaultKeys();
    res.json({
      group: configVaultGroupForApi(group, keys),
      ...vaultPayload(),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/groups/:groupId/subscriptions", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.groupId));
    const added = (req.body as { added?: unknown })?.added !== false;
    const result = setConfigVaultGroupInSubscriptions(id, added);
    res.json({ ok: true, ...result, ...vaultPayload() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/groups/:groupId/sync", async (req, res) => {
  try {
    const id = Math.floor(Number(req.params.groupId));
    const groupBefore = getConfigVaultGroup(id);
    const result = await syncConfigVaultGroupFromUrl(id);
    if (result.group_deleted && result.reason === "traffic_exhausted") {
      maybeTriggerOutageAutoHuntAfterSync({ groupExhausted: true });
      if (groupBefore && isTrialVaultGroup(groupBefore.id, groupBefore.name)) {
        checkAndTriggerLowTrafficTrialHunt({
          exhaustedTrialGroup: { id: groupBefore.id, name: groupBefore.name },
        });
      }
      if (groupBefore?.cascade_only) {
        triggerCascadeResyncIfConfigured();
      }
    } else {
      if (groupBefore && isTrialVaultGroup(groupBefore.id, groupBefore.name)) {
        checkAndTriggerLowTrafficTrialHunt();
      }
      if (groupBefore?.cascade_only && (result.added > 0 || result.updated > 0 || result.deleted > 0)) {
        triggerCascadeResyncIfConfigured();
      }
      if ((result.added > 0 || result.updated > 0) && !process.env.VITEST) {
        void runConfigVaultCheckUnchecked("auto").catch((err) => {
          console.error("[config-vault] post-manual-sync check failed:", err instanceof Error ? err.message : err);
        });
      }
    }
    res.json({ ok: true, result, ...vaultPayload() });
  } catch (e) {
    maybeTriggerOutageAutoHuntAfterSync({ syncFailed: true });
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:id", (req, res) => {
  const id = Math.floor(Number(req.params.id));
  const k = getConfigVaultKey(id);
  if (!k) {
    res.status(404).json({ error: "Ключ не найден" });
    return;
  }
  let profile_json: Record<string, unknown> | null = null;
  if (typeof k.client_json === "string" && k.client_json.trim()) {
    try {
      const parsed = JSON.parse(k.client_json) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        profile_json = parsed as Record<string, unknown>;
      }
    } catch {
      /* fall through */
    }
  }
  if (!profile_json) profile_json = shareLinkToHappProfile(k.raw_uri);
  // Полный URI только для авторизованного просмотра/редактирования одного ключа.
  res.json({
    key: vaultKeyForApi(k, true),
    parsed: parseProxyUri(k.raw_uri),
    profile_json,
  });
});

router.patch("/:id", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.id));
    const cur = getConfigVaultKey(id);
    if (!cur) {
      res.status(404).json({ error: "Ключ не найден" });
      return;
    }
    const b = (req.body ?? {}) as {
      name?: unknown;
      raw_uri?: unknown;
      active?: unknown;
      notify_on_fail?: unknown;
      subscription_mode?: unknown;
      subscription_user_ids?: unknown;
      whitelist_only?: unknown;
      added_to_subscriptions?: unknown;
    };
    if (b.raw_uri != null) {
      const err = validateConfigVaultKeyInput(
        String(b.name ?? cur.name),
        String(b.raw_uri),
        listConfigVaultKeys().filter((k) => k.id !== id).map((k) => k.raw_uri),
      );
      if (err) {
        res.status(400).json({ error: err });
        return;
      }
    }
    const updated = updateConfigVaultKey(id, {
      name: b.name != null ? String(b.name) : undefined,
      raw_uri: b.raw_uri != null ? String(b.raw_uri) : undefined,
      active: b.active !== undefined ? !(b.active === false || b.active === 0 || b.active === "0") : undefined,
      notify_on_fail:
        b.notify_on_fail !== undefined ? !(b.notify_on_fail === false || b.notify_on_fail === 0 || b.notify_on_fail === "0") : undefined,
      whitelist_only:
        b.whitelist_only !== undefined
          ? (b.whitelist_only === true || b.whitelist_only === 1 || b.whitelist_only === "1")
          : undefined,
      added_to_subscriptions:
        b.added_to_subscriptions !== undefined
          ? !(b.added_to_subscriptions === false || b.added_to_subscriptions === 0 || b.added_to_subscriptions === "0")
          : undefined,
      subscription_mode:
        b.subscription_mode != null
          ? String(b.subscription_mode).trim().toLowerCase() === "selected"
            ? "selected"
            : "all"
          : undefined,
      subscription_user_ids: Array.isArray(b.subscription_user_ids)
        ? b.subscription_user_ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
        : undefined,
      notify_on_expiry:
        (b as Record<string, unknown>).notify_on_expiry !== undefined
          ? Boolean((b as Record<string, unknown>).notify_on_expiry)
          : undefined,
      expiry_notify_date:
        (b as Record<string, unknown>).expiry_notify_date !== undefined
          ? typeof (b as Record<string, unknown>).expiry_notify_date === "string" &&
            ((b as Record<string, unknown>).expiry_notify_date as string).trim()
            ? ((b as Record<string, unknown>).expiry_notify_date as string).trim()
            : null
          : undefined,
      expiry_notified_at:
        (b as Record<string, unknown>).expiry_notified_at !== undefined
          ? typeof (b as Record<string, unknown>).expiry_notified_at === "string" &&
            ((b as Record<string, unknown>).expiry_notified_at as string).trim()
            ? ((b as Record<string, unknown>).expiry_notified_at as string).trim()
            : null
          : undefined,
    });
    res.json({ key: vaultKeyForApi(updated, includeRaw()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete("/:id", (req, res) => {
  const id = Math.floor(Number(req.params.id));
  if (!getConfigVaultKey(id)) {
    res.status(404).json({ error: "Ключ не найден" });
    return;
  }
  deleteConfigVaultKey(id);
  if (!process.env.VITEST) {
    triggerBelowLimitAutoHuntIfNeeded();
  }
  res.json({ ok: true });
});

router.post("/:id/subscriptions", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.id));
    const added = (req.body as { added?: unknown })?.added !== false;
    const key = setConfigVaultKeyInSubscriptions(id, added);
    if (!process.env.VITEST && !added) {
      triggerBelowLimitAutoHuntIfNeeded();
    }
    res.json({ key: vaultKeyForApi(key, includeRaw()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/:id/subscription-targets", (req, res) => {
  try {
    const id = Math.floor(Number(req.params.id));
    const b = (req.body ?? {}) as Record<string, unknown>;
    const modeRaw = String(b.subscription_mode ?? "all").trim().toLowerCase();
    if (modeRaw !== "all" && modeRaw !== "selected") {
      res.status(400).json({ error: "Некорректный режим подписок" });
      return;
    }
    const userIds = Array.isArray(b.subscription_user_ids)
      ? b.subscription_user_ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0)
      : [];
    const key = setConfigVaultSubscriptionTargets(id, modeRaw, userIds);
    res.json({ key: vaultKeyForApi(key, includeRaw()) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/:id/check", async (req, res) => {
  try {
    const id = Math.floor(Number(req.params.id));
    const result = await runConfigVaultCheckForKey(id, "manual");
    if (!process.env.VITEST) {
      const st = String((result.key as { last_check_status?: string })?.last_check_status ?? "");
      const err = String((result.key as { last_error?: string })?.last_error ?? "").toLowerCase();
      const isRuDown = err.includes("ру-сервер недоступен") || err.includes("ру-зонд недоступен");
      if (st !== "available" && !isRuDown) {
        triggerBelowLimitAutoHuntIfNeeded();
      }
    }
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:id/checks", (req, res) => {
  const id = Math.floor(Number(req.params.id));
  const status = String(req.query.status ?? "").trim().toLowerCase();
  const triggered = String(req.query.triggered_by ?? "").trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
  let checks = listConfigVaultChecks(id, limit);
  if (status === "available" || status === "unavailable" || status === "unstable") {
    checks = checks.filter((c) => c.status === status);
  }
  if (triggered === "manual" || triggered === "auto") {
    checks = checks.filter((c) => c.triggered_by === triggered);
  }
  res.json({ checks });
});

router.delete("/:id/checks", (req, res) => {
  const days = Math.max(1, Math.floor(Number(req.query.older_than_days) || 30));
  const removed = purgeConfigVaultChecksOlderThanDays(days);
  res.json({ removed });
});

export default router;
