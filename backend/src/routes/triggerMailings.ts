import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { getUser, listUsers, type UserRow } from "../db.js";
import { patchTriggerCampaign, updateQueueItem } from "../triggerMailingsStore.js";
import { getEffectiveTelegramAdminIds } from "../panelSettings.js";
import {
  getTriggerMailingsStore,
  sendManualTriggerCampaign,
  sendTriggerTest,
  setTriggerMailingsConfig,
} from "../triggerMailingsService.js";
import {
  normalizeTriggerMailingsConfig,
  type TriggerAudience,
  type TriggerCampaign,
  type TriggerCampaignId,
} from "../triggerMailingsTypes.js";
import { listTriggerHistory } from "../triggerMailingsHistoryStore.js";

const router = Router();
router.use(requireAuth);

function formatEta(diffMs: number): string {
  if (diffMs <= 0) return "Сейчас (в очереди)";
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `через ${mins} мин`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `через ${hours} ч ${remMins} мин` : `через ${hours} ч`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `через ${days} дн ${remHours} ч` : `через ${days} дн`;
}

router.get("/", (_req, res) => {
  const store = getTriggerMailingsStore();
  res.json({ config: store.config, stats: store.stats });
});

router.put("/", (req, res) => {
  const cfg = setTriggerMailingsConfig(normalizeTriggerMailingsConfig(req.body?.config ?? req.body));
  res.json({ config: cfg, stats: getTriggerMailingsStore().stats });
});

router.patch("/campaigns/:id", (req, res) => {
  const id = String(req.params.id ?? "") as TriggerCampaignId;
  const updated = patchTriggerCampaign(id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ campaign: updated, stats: getTriggerMailingsStore().stats[id] ?? {} });
});

router.post("/test", async (req, res) => {
  const campaign_id = String(req.body?.campaign_id ?? "") as TriggerCampaignId;
  const step_id = String(req.body?.step_id ?? "");
  let chatId = Number(req.body?.tg_chat_id);
  const userId = Number(req.body?.user_id);

  if (!chatId && userId > 0) {
    const u = getUser(userId);
    if (u?.tg_id) {
      chatId = Number(u.tg_id);
    } else if (userId > 1000) {
      chatId = userId; // User entered Telegram chat ID directly into the input
    }
  }

  // If still no chatId, fallback to admin Telegram ID
  if (!chatId) {
    const adminIds = getEffectiveTelegramAdminIds();
    if (adminIds.length > 0) {
      chatId = adminIds[0]!;
    }
  }

  if (!chatId) {
    res.status(400).json({
      ok: false,
      error: "Укажите Telegram Chat ID получателя или настройте Admin ID в разделе «Настройки панели → Telegram».",
    });
    return;
  }

  if (!campaign_id || !step_id) {
    res.status(400).json({ ok: false, error: "Не выбран сценарий или шаг рассылки." });
    return;
  }

  const r = await sendTriggerTest({
    campaign_id,
    step_id,
    tg_chat_id: chatId,
    variant_id: req.body?.variant_id ? String(req.body.variant_id) : undefined,
  });
  res.json(r);
});

router.post("/send-manual", async (req, res) => {
  const campaign_id = String(req.body?.campaign_id ?? "") as TriggerCampaignId;
  const audience = req.body?.audience ? (String(req.body.audience) as TriggerAudience) : undefined;
  if (!campaign_id) {
    res.status(400).json({ error: "bad_request" });
    return;
  }
  const r = await sendManualTriggerCampaign(campaign_id, audience);
  res.json(r);
});

router.get("/queue", (_req, res) => {
  const store = getTriggerMailingsStore();
  const users = listUsers();
  const userMap = new Map<number, UserRow>();
  const tgUserMap = new Map<number, UserRow>();
  for (const u of users) {
    userMap.set(u.id, u);
    if (u.tg_id) tgUserMap.set(Number(u.tg_id), u);
  }
  const config = store.config;
  const campaignMap = new Map<string, TriggerCampaign>();
  for (const c of config.campaigns) {
    campaignMap.set(c.id, c);
  }
  const now = Date.now();

  const pendingItems = store.queue
    .filter((q) => !q.sent_at && !q.cancelled_at)
    .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at))
    .map((q) => {
      const u = (q.user_id ? userMap.get(q.user_id) : undefined) ?? tgUserMap.get(q.tg_chat_id);
      const camp = campaignMap.get(q.campaign_id);
      const step = camp?.steps.find((s) => s.id === q.step_id);
      const scheduledTime = Date.parse(q.scheduled_at);
      const diffMs = Number.isFinite(scheduledTime) ? scheduledTime - now : 0;
      const meta = store.user_meta[String(q.tg_chat_id)];

      return {
        id: q.id,
        campaign_id: q.campaign_id,
        campaign_title: camp?.title ?? q.campaign_id,
        step_id: q.step_id,
        step_name: step?.name ?? q.step_id,
        scheduled_at: q.scheduled_at,
        eta_ms: diffMs,
        eta_human: formatEta(diffMs),
        user_id: u?.id,
        user_name: u?.name || (meta?.tg_username ? `@${meta.tg_username}` : `Пользователь ${q.tg_chat_id}`),
        tg_chat_id: q.tg_chat_id,
        tg_username: meta?.tg_username ?? (u?.tg_id ? String(u.tg_id) : undefined),
        text_preview: step?.text_html?.replace(/<[^>]*>/g, "").slice(0, 160) ?? "",
        has_image: Boolean(step?.image_data_url),
        priority: q.priority,
      };
    });

  res.json({
    queue: pendingItems,
    total_queued: pendingItems.length,
    active_users_count: Object.keys(store.user_meta).length,
  });
});

router.delete("/queue/:id", (req, res) => {
  const id = String(req.params.id);
  updateQueueItem(id, { cancelled_at: new Date().toISOString(), cancel_reason: "admin_cancelled" });
  res.json({ ok: true });
});

router.get("/history", (req, res) => {
  const campaign_id = req.query.campaign_id ? (String(req.query.campaign_id) as TriggerCampaignId) : undefined;
  const from = req.query.from ? String(req.query.from) : undefined;
  const to = req.query.to ? String(req.query.to) : undefined;
  const limit = Number(req.query.limit);
  const items = listTriggerHistory({
    campaign_id,
    from,
    to,
    limit: Number.isFinite(limit) ? limit : 200,
  });
  res.json({ items });
});

export default router;
