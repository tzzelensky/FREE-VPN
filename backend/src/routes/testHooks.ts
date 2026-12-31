import { Router } from "express";
import { createServer, initDb, resetStoreForTests, type ServerRow } from "../db.js";
import { listDocuments, removeDocumentForTests, writeDocumentText } from "../documentStorage.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { getPaymentSessionLog, listPaymentSessionLogs } from "../paymentSessionLogStore.js";
import { resetAiLogsCacheForTests } from "../aiLogStore.js";
import { resetAutoCommunicationsCacheForTests } from "../autoCommunicationsStore.js";
import { invalidateDeviceLimitStoreCache } from "../deviceLimitStore.js";
import { resetPanelSettingsCacheForTests } from "../panelSettings.js";
import { resetTriggerMailingsHistoryCacheForTests } from "../triggerMailingsHistoryStore.js";
import { resetTriggerMailingsCacheForTests } from "../triggerMailingsStore.js";
import { resetUserSettingsCacheForTests } from "../userSettingsStore.js";
import { resetConfigVaultCacheForTests } from "../vault/configVaultStore.js";
import { resetWhitelistVaultCacheForTests } from "../vault/whitelistVaultStore.js";
import {
  configureFakeRealityRemote,
  listFakeRealityRemoteCalls,
  resetFakeRealityRemote,
  type FakeRealityRemoteConfig,
} from "../realityScanRemote.js";

/** Документы, которые тесты сбрасывают и наполняют. */
const SEEDABLE_DOCUMENTS = new Set<string>([
  "payment_session_log",
  "communication_message_log",
  "trigger_mailings_store",
  "daily_gift_store",
  "device_limit_store",
  "config_vault",
  "surveys_store",
  "test_feedback_store",
  "scheduled_mailings",
  "panel_settings",
  "auto_communications",
  "trigger_mailings_history",
  "ai_chat_logs",
  "panel_secrets",
  "traffic_fill_store",
  "whitelist_vault",
  "statistics_store",
  "data",
]);

const router = Router();
router.use(requireAuth);

function invalidateDocumentCaches(name?: string): void {
  if (!name || name === "ai_chat_logs") resetAiLogsCacheForTests();
  if (!name || name === "auto_communications") resetAutoCommunicationsCacheForTests();
  if (!name || name === "device_limit_store") invalidateDeviceLimitStoreCache();
  if (!name || name === "panel_settings" || name === "panel_secrets") resetPanelSettingsCacheForTests();
  if (!name || name === "trigger_mailings_history") resetTriggerMailingsHistoryCacheForTests();
  if (!name || name === "trigger_mailings_store") resetTriggerMailingsCacheForTests();
  if (!name || name === "config_vault") resetConfigVaultCacheForTests();
  if (!name || name === "whitelist_vault") resetWhitelistVaultCacheForTests();
  if (!name) resetUserSettingsCacheForTests();
}

router.post("/reset", (_req, res) => {
  for (const doc of listDocuments()) {
    if (SEEDABLE_DOCUMENTS.has(doc.name)) removeDocumentForTests(doc.name, doc.filePath);
  }
  invalidateDocumentCaches();
  resetStoreForTests();
  initDb();
  resetFakeRealityRemote();
  res.json({ ok: true });
});

/** Записать документ. */
router.put("/documents/:name", (req, res) => {
  const name = String(req.params.name ?? "");
  const doc = listDocuments().find((d) => d.name === name);
  if (!doc || !SEEDABLE_DOCUMENTS.has(name)) {
    res.status(404).json({ error: "unknown_document" });
    return;
  }
  writeDocumentText(doc.name, doc.filePath, JSON.stringify(req.body ?? {}, null, 2));
  invalidateDocumentCaches(doc.name);
  res.json({ ok: true });
});

router.post("/servers", (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const id = createServer({
    name: String(b.name ?? "Test server"),
    country_code: String(b.country_code ?? "NL"),
    host: String(b.host ?? "192.0.2.10"),
    ssh_port: 22,
    ssh_user: "root",
    ssh_password_enc: "",
    vless_port: Math.floor(Number(b.vless_port) || 8443),
    vless_uuid: "00000000-0000-4000-8000-000000000001",
    vless_deployed: 1,
    last_ssh_ok: 1,
    ...(b.reality_pbk ? { sub_reality_pbk: String(b.reality_pbk) } : {}),
    ...(b.reality_sid ? { sub_reality_sid: String(b.reality_sid) } : {}),
  } as unknown as Omit<ServerRow, "id" | "updated_at">);
  res.json({ id });
});

router.put("/reality-remote", (req, res) => {
  res.json(configureFakeRealityRemote((req.body ?? {}) as Partial<FakeRealityRemoteConfig>));
});

router.get("/reality-remote/calls", (_req, res) => {
  res.json({ calls: listFakeRealityRemoteCalls() });
});

router.get("/payment-log", (_req, res) => {
  const rows = listPaymentSessionLogs({ limit: 5000 });
  res.json({ count: rows.length, ids: rows.map((r) => r.id) });
});

router.get("/payment-log/:id", (req, res) => {
  const row = getPaymentSessionLog(String(req.params.id ?? ""));
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json(row);
});

export default router;
