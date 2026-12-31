import { handle, jsonHeaders } from "./client";

export type CommunicationTargetDto = {
  id: number;
  name: string;
  tg_id: string;
  enable: boolean;
  has_chat: boolean;
  allow_broadcasts?: boolean;
  bot_blocked?: boolean;
};

export async function listCommunicationTargets(): Promise<{ users: CommunicationTargetDto[] }> {
  const res = await fetch("/api/communications/targets", { credentials: "include" });
  return handle(res);
}

export type SendCommunicationPayload = {
  mode: "global" | "single" | "selected" | "segment";
  text: string;
  title?: string;
  user_id?: number;
  user_ids?: number[];
  segment_id?: string;
  mark_enabled?: boolean;
  mark_text?: string;
  photo_base64?: string;
  photo_mime?: string;
  photo_name?: string;
  buttons?: Array<"pay" | "ref" | "sub" | "buygb" | "webapp" | "whitelist" | "problem">;
  send_at?: string;
};

export type SendCommunicationResult = {
  ok: boolean;
  sent: number;
  attempted: number;
  failed: number;
  excluded_count?: number;
  failures: Array<{ user_id: number; user_name: string; error: string }>;
  scheduled?: boolean;
  id?: string;
  send_at?: string;
};

export async function sendCommunication(payload: SendCommunicationPayload): Promise<SendCommunicationResult> {
  const res = await fetch("/api/communications/send", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export type ScheduledMailingDto = {
  id: string;
  send_at: string;
  created_at: string;
  status: "pending" | "sent" | "cancelled" | "failed";
  error?: string;
  title: string;
  mode: "global" | "single" | "selected" | "segment";
  segment_id?: string;
  text_preview: string;
  has_photo: boolean;
  mark_enabled: boolean;
};

export async function listScheduledMailings(): Promise<{ items: ScheduledMailingDto[] }> {
  const res = await fetch("/api/communications/scheduled", { credentials: "include" });
  return handle(res);
}

export async function cancelScheduledMailing(id: string): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`/api/communications/scheduled/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function improveCommunicationText(text: string): Promise<{ improved: string }> {
  const res = await fetch("/api/communications/improve-text", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || res.statusText;
    try {
      const j = JSON.parse(raw) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<{ improved: string }>;
}

export type CommunicationImagePromptDto = {
  ok: boolean;
  prompt: string;
  aspectRatio?: string;
  tip?: string;
};

export async function generateCommunicationImagePrompt(payload: {
  text: string;
  title?: string;
  markText?: string;
}): Promise<CommunicationImagePromptDto> {
  const res = await fetch("/api/communications/image-prompt", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || res.statusText;
    try {
      const j = JSON.parse(raw) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<CommunicationImagePromptDto>;
}

export async function improveSupportAppealText(text: string): Promise<{ improved: string }> {
  const res = await fetch("/api/support-appeals/improve-text", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || res.statusText;
    try {
      const j = JSON.parse(raw) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<{ improved: string }>;
}

export type CommunicationSegmentDto = {
  id: string;
  name: string;
  user_ids: number[];
  days_mode: "any" | "exact" | "range";
  days_exact?: number;
  days_from?: number;
  days_to?: number;
  gb_mode: "any" | "exact" | "range";
  gb_exact?: number;
  gb_from?: number;
  gb_to?: number;
  preset_enabled: boolean;
  preset_text: string;
  system_key?: string;
  created_at: string;
  updated_at: string;
};

export async function listCommunicationSegments(): Promise<{ segments: CommunicationSegmentDto[] }> {
  const res = await fetch("/api/communications/segments", { credentials: "include" });
  return handle(res);
}

export async function createCommunicationSegment(payload: Omit<CommunicationSegmentDto, "id" | "created_at" | "updated_at">): Promise<CommunicationSegmentDto> {
  const res = await fetch("/api/communications/segments", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function patchCommunicationSegment(
  id: string,
  payload: Omit<CommunicationSegmentDto, "id" | "created_at" | "updated_at">,
): Promise<CommunicationSegmentDto> {
  const res = await fetch(`/api/communications/segments/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function deleteCommunicationSegment(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/communications/segments/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function refreshTestSubscriptionSegment(id: string): Promise<CommunicationSegmentDto> {
  const res = await fetch(`/api/communications/segments/${encodeURIComponent(id)}/refresh-test-subscriptions`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export type CommunicationMessageLogDto = {
  id: string;
  sent_at: string;
  automatic: boolean;
  source_label: string;
  mode?: "global" | "single" | "selected" | "segment";
  segment_id?: string;
  segment_name?: string;
  text: string;
  body_text?: string;
  title?: string;
  mark_enabled?: boolean;
  mark_text?: string;
  buttons?: Array<"pay" | "ref" | "sub" | "buygb" | "webapp" | "whitelist" | "problem" | string>;
  user_ids?: number[];
  has_photo: boolean;
  photo_path?: string;
  photo_mime?: string;
  photo_name?: string;
  recipients: Array<{ user_id: number; user_name: string }>;
  sent: number;
  attempted: number;
  failed: number;
};

export async function listCommunicationHistory(opts?: {
  limit?: number;
  from?: string;
  to?: string;
  manualOnly?: boolean;
}): Promise<{ items: CommunicationMessageLogDto[] }> {
  const q = new URLSearchParams();
  q.set("limit", String(opts?.limit ?? 200));
  if (opts?.from) q.set("from", opts.from);
  if (opts?.to) q.set("to", opts.to);
  if (opts?.manualOnly) q.set("manual", "1");
  const res = await fetch(`/api/communications/history?${q}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function getCommunicationHistoryItem(id: string): Promise<CommunicationMessageLogDto> {
  const res = await fetch(`/api/communications/history/${encodeURIComponent(id)}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function fetchCommunicationHistoryPhoto(id: string): Promise<File | null> {
  const res = await fetch(`/api/communications/history/${encodeURIComponent(id)}/photo`, {
    credentials: "include",
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const mime = blob.type || "image/jpeg";
  const disposition = res.headers.get("Content-Disposition") || "";
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disposition);
  const rawName = decodeURIComponent((m?.[1] || m?.[2] || "photo.jpg").trim());
  const name = rawName || "photo.jpg";
  return new File([blob], name, { type: mime });
}

export async function deleteCommunicationHistory(id: string): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`/api/communications/history/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export type AutoTrafficNotifyConfigDto = {
  enabled: boolean;
  low_gb_threshold: number;
  interval_minutes: number;
  skip_test_subscriptions: boolean;
  low_message: string;
  empty_message: string;
  source_label_low: string;
  source_label_empty: string;
};

export type AutoExpiryNotifyConfigDto = {
  enabled: boolean;
  days_before: number;
  interval_minutes: number;
  notify_hour: number;
  notify_minute: number;
  skip_test_subscriptions: boolean;
  warn_same_day_message: string;
  warn_3_days_message: string;
  warn_2_days_message: string;
  warn_1_day_message: string;
  warn_days_message: string;
  expired_message: string;
  source_label_warn: string;
  source_label_expired: string;
};

export type AutoCommunicationsConfigDto = {
  traffic: AutoTrafficNotifyConfigDto;
  expiry: AutoExpiryNotifyConfigDto;
  updated_at: string;
};

export async function loadAutoCommunicationsConfig(): Promise<AutoCommunicationsConfigDto> {
  const res = await fetch("/api/communications/auto-broadcasts", { credentials: "include" });
  return handle(res);
}

export async function saveAutoCommunicationsConfig(
  body: AutoCommunicationsConfigDto,
): Promise<AutoCommunicationsConfigDto> {
  const res = await fetch("/api/communications/auto-broadcasts", {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function runExpiryAutoBroadcastsNow(): Promise<{ ok: boolean }> {
  const res = await fetch("/api/communications/auto-broadcasts/run-expiry", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export type TriggerButtonDto = {
  text: string;
  kind: "callback" | "url";
  callback?: string;
  url?: string;
};

export type TriggerMessageStepDto = {
  id: string;
  name: string;
  enabled: boolean;
  schedule_kind: "immediate" | "delay_minutes" | "days_before_expiry" | "days_after_expiry" | "days_inactive";
  schedule_value: number;
  text_html: string;
  image_data_url?: string;
  buttons: TriggerButtonDto[];
};

export type TriggerCampaignDto = {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  priority: number;
  steps: TriggerMessageStepDto[];
  manual_audience?: TriggerAudience;
};

export type TriggerAudience = "all" | "active" | "expired" | "new" | "paid" | "unpaid";

export type TriggerStepStatsDto = {
  triggered: number;
  sent: number;
  delivered: number;
  clicks: number;
  payments: number;
  revenue_rub: number;
  payment_delay_ms_sum: number;
  payment_delay_count: number;
};

export type TriggerMailingsConfigDto = {
  globally_enabled: boolean;
  campaigns: TriggerCampaignDto[];
  updated_at: string;
};

export type TriggerMailingsStateDto = {
  config: TriggerMailingsConfigDto;
  stats: Record<string, Record<string, TriggerStepStatsDto>>;
};

export async function loadTriggerMailings(): Promise<TriggerMailingsStateDto> {
  const res = await fetch("/api/communications/trigger-mailings", { credentials: "include" });
  return handle(res);
}

export async function saveTriggerMailings(config: TriggerMailingsConfigDto): Promise<TriggerMailingsStateDto> {
  const res = await fetch("/api/communications/trigger-mailings", {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config }),
  });
  return handle(res);
}

export async function sendTriggerMailingTest(body: {
  campaign_id: string;
  step_id: string;
  user_id?: number;
  tg_chat_id?: number;
  variant_id?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/communications/trigger-mailings/test", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handle(res);
}

export type TriggerQueueItemDto = {
  id: string;
  campaign_id: string;
  campaign_title: string;
  step_id: string;
  step_name: string;
  scheduled_at: string;
  eta_ms: number;
  eta_human: string;
  user_id?: number;
  user_name: string;
  tg_chat_id: number;
  tg_username?: string;
  text_preview: string;
  has_image: boolean;
  priority: number;
};

export type TriggerQueueResponseDto = {
  queue: TriggerQueueItemDto[];
  total_queued: number;
  active_users_count: number;
};

export async function loadTriggerQueue(): Promise<TriggerQueueResponseDto> {
  const res = await fetch("/api/communications/trigger-mailings/queue", { credentials: "include" });
  return handle(res);
}

export async function cancelTriggerQueueItem(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/communications/trigger-mailings/queue/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function sendTriggerManualCampaign(
  campaign_id: string,
  audience?: TriggerAudience,
): Promise<{ sent: number; errors: string[] }> {
  const res = await fetch("/api/communications/trigger-mailings/send-manual", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ campaign_id, audience }),
  });
  return handle(res);
}

export type TriggerMailingHistoryEntryDto = {
  id: string;
  sent_at: string;
  campaign_id: string;
  campaign_title: string;
  step_id: string;
  step_name: string;
  variant_id?: string;
  text_preview: string;
  has_image: boolean;
  tg_chat_id: number;
  tg_user_id: number;
  user_id?: number;
  user_name: string;
  delivered: boolean;
  is_test: boolean;
};

export async function listTriggerMailingsHistory(opts?: {
  limit?: number;
  from?: string;
  to?: string;
  campaign_id?: string;
}): Promise<{ items: TriggerMailingHistoryEntryDto[] }> {
  const q = new URLSearchParams();
  q.set("limit", String(opts?.limit ?? 200));
  if (opts?.from) q.set("from", opts.from);
  if (opts?.to) q.set("to", opts.to);
  if (opts?.campaign_id) q.set("campaign_id", opts.campaign_id);
  const res = await fetch(`/api/communications/trigger-mailings/history?${q}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function listCommunicationSegmentUsers(id: string): Promise<{ users: Array<{ id: number; name: string; tg_id: string }> }> {
  const res = await fetch(`/api/communications/segments/${encodeURIComponent(id)}/users`, { credentials: "include" });
  return handle(res);
}

export type SurveyMode = "global" | "single" | "selected" | "segment";

export type SurveyDto = {
  id: number;
  title: string;
  message_text: string;
  photo_path: string | null;
  allow_feedback: boolean;
  created_at: number;
  created_by: string;
  sent_at: number | null;
  status: "draft" | "sending" | "sent" | "failed" | "partially_failed" | "completed" | "archived";
  recipient_mode: SurveyMode;
  recipient_user_id?: number | null;
  recipient_user_ids?: number[];
  recipient_segment_id?: string | null;
  recipients_count: number;
  delivered_count: number;
  answered_count: number;
  send_ok?: number;
  send_failed?: number;
  stats?: {
    answered_count: number;
    average_rating: number | null;
    distribution: Record<number, number>;
  };
};

export type SurveyReportDto = {
  stats: NonNullable<SurveyDto["stats"]>;
  total_recipients: number;
  send_ok: number;
  send_failed: number;
  answered: number;
  response_rate: number;
  max_dist: number;
};

export type SurveyRecipientDto = {
  id: number;
  survey_id: number;
  user_id: number;
  telegram_chat_id: number;
  status: string;
  sent_at: number | null;
  error_message: string | null;
  user_name: string;
  telegram_username: string | null;
  phone: string | null;
  rating: number | null;
  feedback_text: string | null;
  rating_answered_at: number | null;
  feedback_answered_at: number | null;
};

export type SaveSurveyPayload = {
  id?: number;
  title: string;
  message_text: string;
  allow_feedback: boolean;
  mode: SurveyMode;
  user_id?: number;
  user_ids?: number[];
  segment_id?: string;
  photo_base64?: string;
  photo_mime?: string;
  photo_name?: string;
  clear_photo?: boolean;
  send?: boolean;
};

export async function listSurveys(): Promise<{ surveys: SurveyDto[] }> {
  const res = await fetch("/api/communications/surveys", { credentials: "include" });
  return handle(res);
}

export async function getSurveyDetail(id: number): Promise<{
  survey: SurveyDto;
  stats: SurveyDto["stats"];
  report: SurveyReportDto;
  recipients: SurveyRecipientDto[];
}> {
  const res = await fetch(`/api/communications/surveys/${id}`, { credentials: "include" });
  return handle(res);
}

export async function saveSurvey(payload: SaveSurveyPayload): Promise<{ survey: SurveyDto }> {
  const res = await fetch("/api/communications/surveys", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function sendSurvey(id: number): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/communications/surveys/${id}/send`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function deleteSurveyDraft(id: number): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/communications/surveys/${id}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function archiveSurvey(id: number): Promise<{ ok: boolean; survey: SurveyDto }> {
  const res = await fetch(`/api/communications/surveys/${id}/archive`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export function surveyExportUrl(id: number): string {
  return `/api/communications/surveys/${id}/export.csv`;
}

