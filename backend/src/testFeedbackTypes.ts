export type TestFeedbackConfig = {
  enabled: boolean;
  survey_text: string;
  /** Оценки 1–5, при которых шлём follow-up сразу после оценки. */
  follow_up_scores: number[];
  /** Через сколько минут после окончания тестовой подписки автоматически слать follow-up (0 = только после оценки). */
  follow_up_delay_minutes: number;
  follow_up_text: string;
  button_buy: boolean;
  button_open_app: boolean;
};

export type TestFeedbackEventRow = {
  id: string;
  user_id: number;
  tg_id: string;
  user_name: string;
  expiry_time: number;
  survey_sent_at: string | null;
  survey_send_ok: boolean;
  rating: number | null;
  rated_at: string | null;
  follow_up_sent_at: string | null;
  follow_up_send_ok: boolean;
};

export type TestFeedbackStoreFile = {
  settings: TestFeedbackConfig;
  events: TestFeedbackEventRow[];
};

export function defaultTestFeedbackConfig(): TestFeedbackConfig {
  return {
    enabled: false,
    survey_text:
      "<b>Оцените работу VPN</b>\n\nДля нас это важно. Поставьте оценку от 1 до 5.",
    follow_up_scores: [4, 5],
    follow_up_delay_minutes: 10,
    follow_up_text:
      "Спасибо за оценку!\n\nЕсли VPN вам подошёл — оформите полную подписку, чтобы продолжить пользоваться без ограничений.",
    button_buy: true,
    button_open_app: true,
  };
}

export function normalizeFollowUpScores(raw: unknown): number[] {
  const arr = Array.isArray(raw) ? raw : [];
  const set = new Set<number>();
  for (const x of arr) {
    const n = Math.floor(Number(x));
    if (n >= 1 && n <= 5) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

export function normalizeTestFeedbackConfig(raw: unknown): TestFeedbackConfig {
  const d = defaultTestFeedbackConfig();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const scores = normalizeFollowUpScores(o.follow_up_scores);
  const delayRaw = o.follow_up_delay_minutes;
  const delayParsed =
    delayRaw != null && delayRaw !== "" ? Math.floor(Number(delayRaw)) : d.follow_up_delay_minutes;
  const follow_up_delay_minutes = Number.isFinite(delayParsed)
    ? Math.max(0, Math.min(10_080, delayParsed))
    : d.follow_up_delay_minutes;
  return {
    enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
    survey_text: o.survey_text != null ? String(o.survey_text).trim() || d.survey_text : d.survey_text,
    follow_up_scores: scores.length > 0 ? scores : d.follow_up_scores,
    follow_up_delay_minutes,
    follow_up_text:
      o.follow_up_text != null ? String(o.follow_up_text).trim() || d.follow_up_text : d.follow_up_text,
    button_buy: o.button_buy !== false && o.button_buy !== 0 && o.button_buy !== "0",
    button_open_app: o.button_open_app !== false && o.button_open_app !== 0 && o.button_open_app !== "0",
  };
}

export function normalizeTestFeedbackEvent(raw: unknown): TestFeedbackEventRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const user_id = Math.floor(Number(o.user_id));
  if (!id || !Number.isFinite(user_id) || user_id < 1) return null;
  const ratingRaw = o.rating != null ? Math.floor(Number(o.rating)) : null;
  const rating = ratingRaw != null && ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : null;
  return {
    id,
    user_id,
    tg_id: String(o.tg_id ?? "").trim(),
    user_name: String(o.user_name ?? "").trim(),
    expiry_time: Math.max(0, Math.floor(Number(o.expiry_time) || 0)),
    survey_sent_at: o.survey_sent_at != null ? String(o.survey_sent_at) : null,
    survey_send_ok: o.survey_send_ok === true,
    rating,
    rated_at: o.rated_at != null ? String(o.rated_at) : null,
    follow_up_sent_at: o.follow_up_sent_at != null ? String(o.follow_up_sent_at) : null,
    follow_up_send_ok: o.follow_up_send_ok === true,
  };
}
