import { randomBytes } from "node:crypto";
import { parseDataUrl } from "./lib/dataUrl.js";
import { buildSegmentRows, uniqTargets, userDaysLeft, userRemainingGb, type TargetUserLite } from "./communicationTargets.js";
import { sanitizeTelegramHtml } from "./communicationHtml.js";
import { escHtml } from "./telegram/format.js";
import { logCommunicationMessage, stripHtmlPreview } from "./communicationLog.js";
import { isVideoMediaMime, saveCommunicationPhoto } from "./communicationMediaFiles.js";
import {
  excludeBlockedChatsFromSegments,
  getBlockedChatIdsSet,
  getUser,
  listCommunicationSegments,
  listUsers,
} from "./db.js";
import { sendTelegramHtml, sendTelegramPhotoBinary, sendTelegramVideoBinary } from "./telegram/api.js";
import { getTelegramWebAppUrl } from "./telegram/env.js";
import { getUserSettings } from "./userSettingsStore.js";

export function isTelegramBotBlockedError(error: string): boolean {
  return /bot was blocked by the user|user is deactivated|chat not found|user not found|bot can't initiate conversation|group chat was deactivated|chat was deleted|forbidden: bot was blocked|peer_id_invalid|user_is_blocked/i.test(
    error,
  );
}

export type CommunicationSendPayload = {
  mode?: unknown;
  text?: unknown;
  title?: unknown;
  user_id?: unknown;
  user_ids?: unknown;
  segment_id?: unknown;
  mark_enabled?: unknown;
  mark_text?: unknown;
  photo_base64?: unknown;
  photo_mime?: unknown;
  photo_name?: unknown;
  buttons?: unknown;
};

export type CommunicationSendResult = {
  ok: boolean;
  sent: number;
  attempted: number;
  failed: number;
  excluded_count?: number;
  failures: Array<{ user_id: number; user_name: string; error: string }>;
};

export class CommunicationSendError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const MODE_SOURCE_LABELS: Record<string, string> = {
  global: "Рассылка: всем клиентам",
  single: "Рассылка: одному клиенту",
  selected: "Рассылка: выбранным клиентам",
  segment: "Рассылка: по сегменту",
};

type CommInlineBtn =
  | { text: string; callback_data: string; style?: "primary" | "success" | "danger" }
  | { text: string; web_app: { url: string }; style?: "primary" | "success" | "danger" };

function parseButtons(raw: unknown): CommInlineBtn[] {
  const arr = Array.isArray(raw) ? raw : [];
  const ids = [...new Set(arr.map((x) => String(x ?? "").trim()))];
  const out: CommInlineBtn[] = [];
  for (const id of ids) {
    if (id === "pay") out.push({ text: "Оплата подписки", callback_data: "pay" });
    else if (id === "ref") out.push({ text: "Пригласи друга", callback_data: "ref_menu" });
    else if (id === "sub") out.push({ text: "Подписка", callback_data: "sub" });
    else if (id === "buygb") out.push({ text: "Докупить ГБ", callback_data: "buygb" });
    else if (id === "whitelist") {
      out.push({ text: "Белые списки", callback_data: "wlmenu", style: "success" });
    } else if (id === "problem") {
      out.push({ text: "Сообщить о проблеме", callback_data: "appeal_start" });
    } else if (id === "webapp") {
      const url = getTelegramWebAppUrl();
      if (url) out.push({ text: "Открыть приложение", web_app: { url } });
    }
  }
  return out;
}

function normalizeStoredButtons(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .map((x) => String(x ?? "").trim())
        .filter(
          (x) =>
            x === "pay" ||
            x === "ref" ||
            x === "sub" ||
            x === "buygb" ||
            x === "webapp" ||
            x === "whitelist" ||
            x === "problem",
        ),
    ),
  ];
}

function formatDaysBeforeEnd(value: number | null): string {
  if (value == null) return "без срока";
  if (value <= 0) return "сегодня";
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return `${value} день`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${value} дня`;
  return `${value} дней`;
}

function formatGbBeforeEnd(value: number | null): string {
  if (value == null) return "без лимита";
  return `${value.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ГБ`;
}

function renderCommunicationText(template: string, userId: number): string {
  const u = getUser(userId);
  if (!u) return template;
  return template
    .replaceAll("{days_before_end}", formatDaysBeforeEnd(userDaysLeft(u)))
    .replaceAll("{gb_before_end}", formatGbBeforeEnd(userRemainingGb(u)));
}

export function normalizeScheduledPayload(body: CommunicationSendPayload): {
  mode: "global" | "single" | "selected" | "segment";
  text: string;
  title?: string;
  user_id?: number;
  user_ids?: number[];
  segment_id?: string;
  mark_enabled: boolean;
  mark_text: string;
  photo_base64?: string;
  photo_mime?: string;
  photo_name?: string;
  buttons?: string[];
} {
  const mode = String(body.mode ?? "").trim();
  if (mode !== "global" && mode !== "single" && mode !== "selected" && mode !== "segment") {
    throw new CommunicationSendError(400, "invalid_mode");
  }
  const text = String(body.text ?? "").trim();
  if (!text) throw new CommunicationSendError(400, "message_required");
  const buttonsStored = normalizeStoredButtons(body.buttons);
  return {
    mode,
    text,
    ...(String(body.title ?? "").trim() ? { title: String(body.title).trim() } : {}),
    ...(mode === "single" && Number(body.user_id) > 0 ? { user_id: Number(body.user_id) } : {}),
    ...(mode === "selected" && Array.isArray(body.user_ids)
      ? {
          user_ids: [
            ...new Set(body.user_ids.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0)),
          ],
        }
      : {}),
    ...(mode === "segment" && String(body.segment_id ?? "").trim()
      ? { segment_id: String(body.segment_id).trim() }
      : {}),
    mark_enabled: body.mark_enabled === true || body.mark_enabled === 1 || body.mark_enabled === "1",
    mark_text: String(body.mark_text ?? "").trim(),
    ...(body.photo_base64 != null && String(body.photo_base64).trim()
      ? {
          photo_base64: String(body.photo_base64),
          photo_mime: String(body.photo_mime ?? ""),
          photo_name: String(body.photo_name ?? ""),
        }
      : {}),
    ...(buttonsStored.length ? { buttons: buttonsStored } : {}),
  };
}

export async function executeCommunicationSend(body: CommunicationSendPayload): Promise<CommunicationSendResult> {
  const mode = String(body.mode ?? "").trim();
  const text = String(body.text ?? "").trim();
  if (!text) throw new CommunicationSendError(400, "message_required");

  let photo: { mime: string; bytes: Uint8Array; filename: string } | null = null;
  if (body.photo_base64 != null && String(body.photo_base64).trim()) {
    const parsed = parseDataUrl(String(body.photo_base64));
    if (!parsed) throw new CommunicationSendError(400, "invalid_photo");
    photo = {
      mime: String((body.photo_mime ?? parsed.mime) || "image/jpeg"),
      bytes: parsed.bytes,
      filename: String(body.photo_name ?? "photo.jpg").trim() || "photo.jpg",
    };
  }

  let targets: Array<{ chatId: number; userId: number; userName: string }> = [];
  if (mode === "global") {
    const all = listUsers().map((u) => ({ id: u.id, name: u.name, tg_id: u.tg_id, enable: u.enable === 1 }));
    targets = uniqTargets(all);
  } else if (mode === "single") {
    const id = Number(body.user_id);
    if (!Number.isFinite(id) || id <= 0) throw new CommunicationSendError(400, "user_required");
    const user = getUser(id);
    if (!user) throw new CommunicationSendError(404, "not_found");
    const row = { id: user.id, name: user.name, tg_id: user.tg_id, enable: user.enable === 1 };
    targets = uniqTargets([row]);
  } else if (mode === "selected") {
    const idsRaw = Array.isArray(body.user_ids) ? body.user_ids : [];
    const ids = [...new Set(idsRaw.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0))];
    if (ids.length === 0) throw new CommunicationSendError(400, "users_required");
    const rows: TargetUserLite[] = [];
    for (const id of ids) {
      const u = getUser(id);
      if (!u) continue;
      rows.push({ id: u.id, name: u.name, tg_id: u.tg_id, enable: u.enable === 1 });
    }
    targets = uniqTargets(rows);
  } else if (mode === "segment") {
    const segmentId = String(body.segment_id ?? "").trim();
    if (!segmentId) throw new CommunicationSendError(400, "segment_required");
    try {
      const rows = await buildSegmentRows(segmentId);
      targets = uniqTargets(rows);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "segment_not_found") throw new CommunicationSendError(404, msg);
      throw new CommunicationSendError(500, msg);
    }
  } else {
    throw new CommunicationSendError(400, "invalid_mode");
  }

  if (mode !== "single") {
    const blocked = getBlockedChatIdsSet();
    targets = targets.filter((t) => getUserSettings(t.chatId).allow_broadcasts && !blocked.has(t.chatId));
  }

  if (targets.length === 0) throw new CommunicationSendError(400, "no_targets");

  const failures: Array<{ user_id: number; user_name: string; error: string }> = [];
  const blockedChatIds: number[] = [];
  let sent = 0;
  const markEnabled = body.mark_enabled === true || body.mark_enabled === 1 || body.mark_enabled === "1";
  const markText = String(body.mark_text ?? "").trim();
  const safeBodyText = sanitizeTelegramHtml(text);
  const header = markEnabled && markText ? `<b>${escHtml(markText)}</b>\n\n` : "";
  const buttons = parseButtons(body.buttons);
  const replyMarkup = buttons.length > 0 ? { inline_keyboard: buttons.map((b) => [b]) } : undefined;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    if (i > 0 && !process.env.VITEST) {
      await new Promise((r) => setTimeout(r, 35));
    }
    const caption = `${header}${renderCommunicationText(safeBodyText, t.userId)}`;
    try {
      if (photo) {
        if (isVideoMediaMime(photo.mime)) {
          await sendTelegramVideoBinary(t.chatId, photo.bytes, {
            caption,
            filename: photo.filename,
            mimeType: photo.mime,
            parse_mode: "HTML",
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          });
        } else {
          await sendTelegramPhotoBinary(t.chatId, photo.bytes, {
            caption,
            filename: photo.filename,
            mimeType: photo.mime,
            parse_mode: "HTML",
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          });
        }
      } else {
        await sendTelegramHtml(t.chatId, caption, replyMarkup);
      }
      sent++;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      failures.push({
        user_id: t.userId,
        user_name: t.userName,
        error,
      });
      if (isTelegramBotBlockedError(error)) {
        blockedChatIds.push(t.chatId);
      }
    }
  }

  if (blockedChatIds.length > 0) {
    try {
      excludeBlockedChatsFromSegments(blockedChatIds);
    } catch (e) {
      console.error(
        "[communications] exclude blocked from segment:",
        e instanceof Error ? e.message : e,
      );
    }
  }

  const segment =
    mode === "segment" ? listCommunicationSegments().find((s) => s.id === String(body.segment_id ?? "").trim()) : undefined;

  const logId = randomBytes(8).toString("hex");
  let photoMeta: { photo_path: string; photo_mime: string; photo_name: string } | null = null;
  if (photo) {
    try {
      photoMeta = saveCommunicationPhoto(logId, photo.bytes, photo.mime, photo.filename);
    } catch (e) {
      console.error("[communications] save photo:", e instanceof Error ? e.message : e);
    }
  }

  const buttonsStored = normalizeStoredButtons(body.buttons);

  const selectedUserIds = mode === "selected" || mode === "single" ? targets.map((t) => t.userId) : [];

  try {
    logCommunicationMessage({
      id: logId,
      automatic: false,
      source_label: MODE_SOURCE_LABELS[mode] ?? "Рассылка из панели",
      mode: mode as "global" | "single" | "selected" | "segment",
      ...(segment ? { segment_id: segment.id, segment_name: segment.name } : {}),
      text: stripHtmlPreview(`${header}${safeBodyText}`),
      body_text: text,
      ...(String(body.title ?? "").trim() ? { title: String(body.title).trim() } : {}),
      mark_enabled: markEnabled,
      ...(markText ? { mark_text: markText } : {}),
      ...(buttonsStored.length ? { buttons: buttonsStored } : {}),
      ...(selectedUserIds.length ? { user_ids: selectedUserIds } : {}),
      has_photo: Boolean(photo),
      ...(photoMeta
        ? {
            photo_path: photoMeta.photo_path,
            photo_mime: photoMeta.photo_mime,
            photo_name: photoMeta.photo_name,
          }
        : {}),
      recipients: targets.map((t) => ({ user_id: t.userId, user_name: t.userName })),
      sent,
      attempted: targets.length,
      failed: failures.length,
    });
  } catch (e) {
    console.error("[communications] log:", e);
  }

  return {
    ok: failures.length === 0,
    sent,
    attempted: targets.length,
    failed: failures.length,
    excluded_count: blockedChatIds.length,
    failures,
  };
}
