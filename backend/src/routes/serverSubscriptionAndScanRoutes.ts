import type { Response, Router } from "express";
import {
  getServer,
  getServerSubscriptionSettings,
  listUsers,
  updateServer,
  type ServerRow,
} from "../db.js";
import { countryFlagEmoji } from "../serverDisplay.js";
import {
  applySubscriptionSettingsToServer,
  generateRemoteVlessAuthPair,
  sshReadRemoteFile,
  withSsh,
  type SshConfig,
} from "../ssh.js";
import { resolveConfigPath } from "../userSync.js";
import {
  defaultSubscriptionSettings,
  generateRealityShortId,
  generateRealitySpiderX,
  normalizeSubscriptionSettings,
  subscriptionSettingsFromLegacyServer,
  subscriptionSettingsFromRemoteConfig,
  subscriptionSettingsToApi,
  syncSubscriptionVlessFields,
  validateSubscriptionSettings,
} from "../serverSubscriptionSettings.js";
import { generateX25519RealityKeyPair } from "../realityKeygen.js";
import type { VlessAuthGenMode } from "../vlessAuthKeygen.js";
import {
  buildServerSubscriptionClientJson,
  buildSubscriptionPreviewSummary,
} from "../serverClientJson.js";
import {
  buildSubscriptionOutcomeLines,
  buildSubscriptionSettingsChecklist,
} from "../serverSubscriptionCheck.js";
import { buildVlessUriFromSubscriptionSettings } from "../vlessLink.js";
import { saveServerSubscriptionSettings } from "../serverSubscriptionSave.js";
import {
  applySni,
  cancelScan,
  RealityScanError,
  refreshScan,
  rollbackSni,
  startScan,
  uploadScanCsv,
  verifyCandidate,
} from "../realityScan.js";

export interface ServerSubScanRouteHelpers {
  sshCfg: (row: ServerRow) => SshConfig;
  serverToJson: (row: ServerRow) => Record<string, unknown>;
}

function sendScanError(res: Response, e: unknown): void {
  if (e instanceof RealityScanError) {
    res.status(e.status).json({ error: e.code, message: e.message, ...e.extra });
    return;
  }
  res.status(500).json({ error: "internal", message: e instanceof Error ? e.message : String(e) });
}

export function registerServerSubscriptionAndScanRoutes(
  router: Router,
  helpers: ServerSubScanRouteHelpers,
): void {
  const { sshCfg, serverToJson } = helpers;

  router.get("/:id(\\d+)/subscription-settings", (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({
      settings: subscriptionSettingsToApi(getServerSubscriptionSettings(row)),
      custom: Boolean(row.subscription_settings_custom),
      server: serverToJson(row),
    });
  });

  router.patch("/:id(\\d+)/subscription-settings", async (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    try {
      const body = (req.body ?? {}) as { settings?: unknown };
      const saved = await saveServerSubscriptionSettings(id, body.settings, (server, opts) =>
        applySubscriptionSettingsToServer(sshCfg(server), opts),
      );
      if (!saved.ok) {
        res.status(400).json({ error: "validation_failed", errors: saved.errors });
        return;
      }
      const next = getServer(id);
      res.json({
        ok: true,
        settings: subscriptionSettingsToApi(getServerSubscriptionSettings(next!)),
        server: next ? serverToJson(next) : null,
        server_apply: saved.server_apply,
      });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.get("/:id(\\d+)/reality-scan", async (req, res) => {
    try {
      res.json(await refreshScan(Number(req.params.id)));
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.post("/:id(\\d+)/reality-scan", async (req, res) => {
    try {
      const b = (req.body ?? {}) as { threads?: unknown; timeout_sec?: unknown };
      res.json(await startScan(Number(req.params.id), b));
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.delete("/:id(\\d+)/reality-scan", async (req, res) => {
    try {
      res.json(await cancelScan(Number(req.params.id)));
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.post("/:id(\\d+)/reality-scan/upload", (req, res) => {
    try {
      res.json(uploadScanCsv(Number(req.params.id), (req.body as { csv?: unknown } | undefined)?.csv));
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.post("/:id(\\d+)/reality-scan/verify", async (req, res) => {
    try {
      const b = (req.body ?? {}) as { ip?: unknown; domain?: unknown };
      res.json(await verifyCandidate(Number(req.params.id), b.ip, b.domain));
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.post("/:id(\\d+)/reality-scan/apply", async (req, res) => {
    try {
      const b = (req.body ?? {}) as { domain?: unknown; ip?: unknown; force?: unknown };
      const out = await applySni(Number(req.params.id), b.domain, { ip: b.ip, force: b.force });
      const next = getServer(Number(req.params.id));
      res.json({ ...out, settings: next ? subscriptionSettingsToApi(getServerSubscriptionSettings(next)) : null });
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.post("/:id(\\d+)/reality-scan/rollback", async (req, res) => {
    try {
      const out = await rollbackSni(Number(req.params.id));
      const next = getServer(Number(req.params.id));
      res.json({ ...out, settings: next ? subscriptionSettingsToApi(getServerSubscriptionSettings(next)) : null });
    } catch (e) {
      sendScanError(res, e);
    }
  });

  router.post("/:id(\\d+)/subscription-settings/reset", (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const settings = row.vless_deployed
      ? subscriptionSettingsFromLegacyServer(row)
      : defaultSubscriptionSettings(row);
    updateServer(id, {
      subscription_settings: settings,
      subscription_settings_custom: 0,
    });
    const next = getServer(id);
    res.json({
      ok: true,
      settings: subscriptionSettingsToApi(getServerSubscriptionSettings(next!)),
      server: next ? serverToJson(next) : null,
    });
  });

  router.post("/:id(\\d+)/subscription-settings/sync-from-server", async (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    try {
      let settings = subscriptionSettingsFromLegacyServer(row);
      if (row.vless_deployed) {
        const configPath = await resolveConfigPath(row);
        const raw = await sshReadRemoteFile(sshCfg(row), configPath);
        const config = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        settings = subscriptionSettingsFromRemoteConfig(row, config, row.vless_port);
      }
      updateServer(id, {
        subscription_settings: settings,
        subscription_settings_custom: 0,
        sub_port: settings.vless_port,
        sub_network: settings.network,
        sub_security: settings.security,
        sub_sni: settings.reality.server_name,
        sub_fp: settings.reality.fingerprint,
        sub_reality_pbk: settings.reality.public_key,
        sub_reality_sid: settings.reality.short_id,
        sub_reality_spx: settings.reality.spider_x,
        sub_allow_insecure: settings.reality.allow_insecure ? 1 : 0,
      });
      const next = getServer(id);
      res.json({
        ok: true,
        settings: subscriptionSettingsToApi(getServerSubscriptionSettings(next!)),
        server: next ? serverToJson(next) : null,
      });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/:id(\\d+)/subscription-settings/preview", (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const b = (req.body ?? {}) as { settings?: unknown; user_id?: unknown; test_label?: unknown };
    const rawSettings = b.settings
      ? normalizeSubscriptionSettings(b.settings, row)
      : getServerSubscriptionSettings(row);
    let settings = syncSubscriptionVlessFields(rawSettings);
    const errors = validateSubscriptionSettings(settings);
    if (errors.length > 0) {
      res.status(400).json({ error: "validation_failed", errors });
      return;
    }
    const userId = Math.floor(Number(b.user_id));
    let user = listUsers().find((u) => u.id === userId);
    if (!user) user = listUsers()[0];
    if (!user) {
      res.status(400).json({ error: "no_users_for_preview" });
      return;
    }
    if (b.test_label === true) {
      const flag = countryFlagEmoji(row.country_code);
      settings = { ...settings, remarks: flag ? `${flag} TEST` : "TEST" };
      user = { ...user, name: "" };
    }
    const json = buildServerSubscriptionClientJson(row, user, settings);
    const summary = buildSubscriptionPreviewSummary(row, user, settings);
    const vless_uri = buildVlessUriFromSubscriptionSettings(row, user, settings);
    const checklist = buildSubscriptionSettingsChecklist(row, settings);
    const outcome = buildSubscriptionOutcomeLines(row, settings, user.name);
    res.json({ summary, json, vless_uri, checklist, outcome });
  });

  router.post("/:id(\\d+)/subscription-settings/check", (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const b = (req.body ?? {}) as { settings?: unknown };
    const rawSettings = b.settings
      ? normalizeSubscriptionSettings(b.settings, row)
      : getServerSubscriptionSettings(row);
    const settings = syncSubscriptionVlessFields(rawSettings);
    const validation_errors = validateSubscriptionSettings(settings);
    const checklist = buildSubscriptionSettingsChecklist(row, settings);
    const outcome = buildSubscriptionOutcomeLines(row, settings);
    res.json({
      ok: validation_errors.length === 0 && !checklist.some((x) => x.level === "err"),
      checklist,
      outcome,
      validation_errors,
    });
  });

  router.post("/:id(\\d+)/subscription-settings/generators/vless-auth", async (req, res) => {
    const id = Number(req.params.id);
    const row = getServer(id);
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const modeRaw = String((req.body as { mode?: unknown })?.mode ?? "x25519").trim().toLowerCase();
    const mode: VlessAuthGenMode = modeRaw === "ml-kem-768" || modeRaw === "mlkem768" ? "ml-kem-768" : "x25519";
    try {
      const pair = await withSsh(sshCfg(row), (conn) => generateRemoteVlessAuthPair(conn, mode));
      res.json(pair);
    } catch (e) {
      res.status(502).json({ error: "vlessenc_failed", message: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/subscription-settings/generators/vless-auth", (_req, res) => {
    res.status(400).json({
      error: "server_id_required",
      message: "Укажите id сервера: POST /api/servers/:id/subscription-settings/generators/vless-auth",
    });
  });

  router.get("/subscription-settings/generators", (_req, res) => {
    const keys = generateX25519RealityKeyPair();
    res.json({
      short_id: generateRealityShortId(),
      spider_x: generateRealitySpiderX(),
      public_key: keys.publicKey,
      private_key: keys.privateKey,
    });
  });
}
