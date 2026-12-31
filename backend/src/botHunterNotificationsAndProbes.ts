import type {
  BotHunterOutageReason,
  TrialBotHarvestedResult,
} from "./botHunterTypes.js";
import { assertPublicHttpUrl, safeFetchText } from "./net/safeFetch.js";
import {
  extractUrisFromSubscriptionBody,
  fetchViaKazanProbeWithMeta,
  formatVaultTrafficBytes,
  parseSubscriptionUserInfo,
  parseSubscriptionUrlMeta,
  type SubscriptionUserInfo,
} from "./configVaultSubscriptionImport.js";
import {
  createKazanProbeTunnel,
  probeVlessEndpointViaSocks,
} from "./configVaultViaConfig.js";
import { probeVlessEndpoint } from "./vlessKeyChecker.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";
import { escHtml } from "./telegram/format.js";

export function outageReasonHuman(reason: BotHunterOutageReason | null | undefined): string {
  if (reason === "all_subscriptions_sync_failed") {
    return "все подписки перестали обновляться";
  }
  if (reason === "trial_low_traffic") {
    return "осталось менее 2 ГБ трафика по добавленному триалу";
  }
  if (reason === "trial_expiring") {
    return "истекает срок добавленного триала (получаем с другого аккаунта)";
  }
  if (reason === "below_fastest_limit") {
    return "доступных конфигов в подписках меньше лимита";
  }
  return "все конфиги перестали быть доступны";
}

export function formatTrialRemainingTraffic(item: {
  sub_total_bytes?: number | null;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
}): string {
  const total = item.sub_total_bytes;
  if (total == null || !Number.isFinite(total)) return "не указан";
  if (total <= 0 || total >= 9_000_000_000_000_000) return "Безлимит";
  const up = Number.isFinite(item.sub_upload_bytes) ? Math.max(0, item.sub_upload_bytes!) : 0;
  const down = Number.isFinite(item.sub_download_bytes) ? Math.max(0, item.sub_download_bytes!) : 0;
  const used = up + down;
  const remaining = Math.max(0, total - used);
  if (used > 0) {
    return `${formatVaultTrafficBytes(remaining)} (из ${formatVaultTrafficBytes(total)})`;
  }
  return formatVaultTrafficBytes(remaining);
}

/** Уведомление админам, что поиск запущен — с кнопкой остановки */
export async function sendHunterStartedNotice(
  _taskId: string,
  opts?: {
    triggeredBy?: "manual" | "auto_outage";
    outageReason?: BotHunterOutageReason | null;
  },
): Promise<void> {
  if (!getTelegramBotToken()) return;
  const adminIds = getTelegramAdminIds();
  const text =
    opts?.triggeredBy === "auto_outage"
      ? `🚨 <b>Запущен аварийный автопоиск триалов</b>\n\n` +
        `Причина: <b>${escHtml(outageReasonHuman(opts.outageReason))}</b>\n` +
        `Агент ищет рабочую тестовую подписку, проверит её доступность и автоматически добавит в подписки.`
      : `🔍 <b>Автопоиск VPN-ботов запущен</b>\n\n` +
        `Агент ищет ботов в Telegram и проверяет триалы. Прогресс — в админ-панели.`;
  for (const chatId of adminIds) {
    try {
      await sendTelegramHtml(chatId, text, {
        inline_keyboard: [[{ text: "⏹ Остановить поиск", callback_data: "bht_stop" }]],
      });
    } catch (e) {
      console.error("[botHunter] failed to send start notice", chatId, e);
    }
  }
}

/** Уведомление админам о результате аварийного автопоиска */
export async function sendOutageAutoHuntResultNotice(params: {
  outageReason?: BotHunterOutageReason | null;
  item: TrialBotHarvestedResult | null;
  groupId?: number;
  addedConfigs?: number;
  belowLimitSummary?: {
    available: number;
    availableAtStart?: number;
    target: number;
    addedConfigsTotal: number;
    addedBots: string[];
  };
}): Promise<void> {
  if (!getTelegramBotToken()) return;
  const adminIds = getTelegramAdminIds();
  if (adminIds.length === 0) return;

  const reasonStr = escHtml(outageReasonHuman(params.outageReason));
  const below = params.belowLimitSummary;
  const availLine = below
    ? typeof below.availableAtStart === "number"
      ? `Было при запуске: <b>${below.availableAtStart} / ${below.target}</b> → Сейчас: <b>${below.available} / ${below.target}</b>`
      : `Доступно в подписках: <b>${below.available} / ${below.target}</b>`
    : "";
  const text =
    params.outageReason === "below_fastest_limit" && below
      ? below.addedBots.length > 0
        ? `${below.available >= below.target ? "✅" : "⚠️"} <b>Автопоиск по лимиту: ${
            below.available >= below.target ? "лимит восполнен" : "добавлены найденные триалы"
          }</b>\n\n` +
          `Причина: <b>${reasonStr}</b>\n` +
          `${availLine}\n` +
          `Добавлено конфигов: <b>${below.addedConfigsTotal}</b>\n` +
          `Боты: <b>${below.addedBots.map((b) => `@${escHtml(b)}`).join(", ")}</b>`
        : `⚠️ <b>Автопоиск по лимиту завершён: новые триалы не найдены</b>\n\n` +
          `Причина: <b>${reasonStr}</b>\n` +
          `${availLine}\n` +
          `Подходящих тестовых подписок с доступными из РФ серверами не найдено.`
      : params.item
        ? `✅ <b>Аварийный автопоиск: рабочая подписка найдена и добавлена</b>\n\n` +
          `Причина запуска: <b>${reasonStr}</b>\n` +
          `Бот: <b>@${escHtml(params.item.bot_username)}</b>\n` +
          `⏳ Срок действия: <b>${escHtml(params.item.trial_duration_human)}</b>\n` +
          `📊 Доступно трафика: <b>${escHtml(formatTrialRemainingTraffic(params.item))}</b>\n` +
          `🌐 Сервера РФ: <b>${params.item.working_configs}/${params.item.total_configs} доступны</b>` +
          (params.item.avg_latency_ms ? ` (пинг ~${params.item.avg_latency_ms}мс)\n` : `\n`) +
          (params.groupId
            ? `📦 Группа в хранилище: <b>#${params.groupId}</b> (добавлено конфигов: <b>${params.addedConfigs ?? params.item.working_configs}</b>)\n`
            : "") +
          `🔗 Ссылка: <code>${escHtml(params.item.subscription_url)}</code>`
        : `⚠️ <b>Аварийный автопоиск завершён: рабочая подписка не найдена</b>\n\n` +
          `Причина запуска: <b>${reasonStr}</b>\n` +
          `Активных тестовых подписок с доступными из РФ серверами не найдено. Проверьте список ботов или настройки Telegram MTProto в панели.`;

  for (const chatId of adminIds) {
    try {
      await sendTelegramHtml(chatId, text);
    } catch (e) {
      console.error("[botHunter] failed to send outage result notice", chatId, e);
    }
  }
}

/** Уведомление админам об остановке поиска */
export async function sendHunterStoppedNotice(reason: "user" | "error"): Promise<void> {
  if (!getTelegramBotToken()) return;
  const adminIds = getTelegramAdminIds();
  const text =
    reason === "user"
      ? `⏹ <b>Автопоиск VPN-ботов остановлен</b>\n\nПоиск был остановлен вручную из панели или бота.`
      : `⏹ <b>Автопоиск VPN-ботов завершён</b>\n\nЗадача остановлена.`;
  for (const chatId of adminIds) {
    try {
      await sendTelegramHtml(chatId, text);
    } catch (e) {
      console.error("[botHunter] failed to send stop notice", chatId, e);
    }
  }
}

/**
 * Извлекает встроенные ссылки на подписку из HTML-страницы веб-кабинета / мини-аппа
 * (Remnawave, Marzban, Happ, v2rayTun, Hiddify, Streisand, Clash и т.п.).
 */
export function extractEmbeddedSubUrlsFromHtml(html: string): string[] {
  const rawSrc = String(html ?? "");
  if (!rawSrc) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    let val = raw.trim().replace(/&amp;/gi, "&").replace(/[&"'<>\\]+$/, "");
    try {
      if (/%[0-9a-f]{2}/i.test(val)) {
        const dec = decodeURIComponent(val);
        if (/^https?:\/\//i.test(dec)) val = dec;
      }
    } catch {
      /* ignore malformed percent encoding */
    }
    if (!/^https?:\/\//i.test(val)) return;
    const key = val.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push(val);
  };

  const variants = rawSrc.includes("\\/") ? [rawSrc, rawSrc.replace(/\\\//g, "/")] : [rawSrc];

  for (const src of variants) {
    const directDeepLinkRegex =
      /(?:happ:\/\/add|v2raytun:\/\/import|hiddify:\/\/import|streisand:\/\/import|v2box:\/\/install-sub)\/((?:https?:\/\/|https?%3A%2F%2F)[^\s"'<>\\]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = directDeepLinkRegex.exec(src)) !== null) {
      add(m[1]!);
    }

    const queryDeepLinkRegex =
      /(?:v2rayng|clash|sing-box|shadowrocket|happ|hiddify|v2raytun):\/\/[^\s"'<>]*?[?&]url=([^\s"'<>&]+)/gi;
    while ((m = queryDeepLinkRegex.exec(src)) !== null) {
      add(m[1]!);
    }

    const explicitHtmlSubRegex =
      /(https?:\/\/[^\s"'<>\\]+\/(?:rem\/sub|sub|subscribe|v2ray|happ)\/[^\s"'<>\\]{4,})/gi;
    while ((m = explicitHtmlSubRegex.exec(src)) !== null) {
      add(m[1]!);
    }
  }

  return found;
}

/** Загружает тело подписки с приоритетом российского SOCKS5-зонда (Казань), затем напрямую, вместе с заголовками трафика */
async function fetchSubscriptionContentWithMeta(
  url: string,
  userAgent = "Happ/3.0.0",
  skipKazan = false,
): Promise<{
  body: string;
  userInfo: SubscriptionUserInfo | null;
}> {
  const timeoutSec = 15;
  if (/^(?:vless|trojan|hysteria2?|hy2|ss|vmess):\/\//i.test(url)) {
    return { body: url, userInfo: null };
  }

  const safeUrl = (await assertPublicHttpUrl(url)).toString();

  if (!skipKazan && process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE !== "1") {
    try {
      return await fetchViaKazanProbeWithMeta(safeUrl, timeoutSec);
    } catch {
      // fallback to direct fetch
    }
  }

  const { res, body } = await safeFetchText(safeUrl, {
    timeoutMs: 12_000,
    maxBytes: 4 * 1024 * 1024,
    headers: {
      "User-Agent": userAgent,
      Accept: "*/*",
    },
  });
  const headerVal = typeof res.headers?.get === "function" ? res.headers.get("subscription-userinfo") : null;
  const userInfo = parseSubscriptionUserInfo(headerVal) || parseSubscriptionUrlMeta(safeUrl);
  return { body, userInfo };
}

export async function fetchSubscriptionUrisWithFallbacksDetailed(candidateUrls: string[]): Promise<
  | {
      ok: true;
      usedUrl: string;
      uris: string[];
      userInfo: SubscriptionUserInfo | null;
    }
  | {
      ok: false;
      errorReason: string;
    }
> {
  const queue = [...new Set(candidateUrls.map((u) => u.trim()).filter(Boolean))];
  const visited = new Set<string>();
  let lastError = "";
  let sawHtmlWithoutSub = false;
  let sawEmptyBody = false;

  for (let i = 0; i < queue.length && i < 8; i++) {
    const url = queue[i]!;
    const key = url.toLowerCase();
    if (visited.has(key)) continue;
    visited.add(key);

    let lastBody = "";
    try {
      const fetched = await fetchSubscriptionContentWithMeta(url, "Happ/3.0.0", false);
      lastBody = fetched.body;
      const uris = extractUrisFromSubscriptionBody(fetched.body);
      if (uris.length > 0) {
        return { ok: true, usedUrl: url, uris, userInfo: fetched.userInfo };
      }
      if (!fetched.body.trim()) sawEmptyBody = true;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }

    if (/^https?:\/\//i.test(url)) {
      try {
        const fetchedAlt = await fetchSubscriptionContentWithMeta(url, "v2rayN/6.45", true);
        if (!lastBody) lastBody = fetchedAlt.body;
        const urisAlt = extractUrisFromSubscriptionBody(fetchedAlt.body);
        if (urisAlt.length > 0) {
          return { ok: true, usedUrl: url, uris: urisAlt, userInfo: fetchedAlt.userInfo };
        }
        if (!fetchedAlt.body.trim()) sawEmptyBody = true;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    }

    if (lastBody && /<(?:!doctype|html|head|body|script|a\s)/i.test(lastBody)) {
      const embedded = extractEmbeddedSubUrlsFromHtml(lastBody);
      if (embedded.length === 0) {
        sawHtmlWithoutSub = true;
      }
      for (const embUrl of embedded) {
        if (!visited.has(embUrl.toLowerCase())) {
          queue.push(embUrl);
        }
      }
    }
  }

  if (sawHtmlWithoutSub) {
    return { ok: false, errorReason: "Web-страница без ссылки на подписку (0 конфигов)" };
  }
  if (lastError) {
    return { ok: false, errorReason: `Ошибка загрузки подписки: ${lastError.slice(0, 120)}` };
  }
  if (sawEmptyBody) {
    return { ok: false, errorReason: "Пустой ответ от сервера подписки (0 конфигов)" };
  }
  return { ok: false, errorReason: "В ответе по ссылке не найдено ни одного VPN-ключа" };
}

/**
 * Пробует скачать и распарсить конфиги по списку кандидатных ссылок (основная + запасные):
 * поддерживает фоллбэк User-Agent (Happ → v2rayN) и извлечение подписки из HTML-страницы WebApp.
 */
export async function fetchSubscriptionUrisWithFallbacks(candidateUrls: string[]): Promise<{
  usedUrl: string;
  uris: string[];
  userInfo: SubscriptionUserInfo | null;
} | null> {
  const res = await fetchSubscriptionUrisWithFallbacksDetailed(candidateUrls);
  return res.ok ? { usedUrl: res.usedUrl, uris: res.uris, userInfo: res.userInfo } : null;
}

/**
 * Проверяет список конфигов через Казанский SOCKS5-зонд (параллельно до 8 узлов одновременно)
 */
export async function probeConfigsViaKazan(
  uris: string[],
  opts?: { signal?: AbortSignal },
): Promise<{
  workingUris: string[];
  totalConfigs: number;
  avgLatencyMs: number | null;
}> {
  if (uris.length === 0 || opts?.signal?.aborted) {
    return { workingUris: [], totalConfigs: uris.length, avgLatencyMs: null };
  }

  if (process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE === "1" || process.env.NODE_ENV === "test") {
    return {
      workingUris: uris,
      totalConfigs: uris.length,
      avgLatencyMs: 45,
    };
  }

  let tunnel: ReturnType<typeof createKazanProbeTunnel> | null = null;
  try {
    tunnel = createKazanProbeTunnel();
  } catch {
    tunnel = null;
  }

  const workingByIdx: Array<string | null> = new Array(uris.length).fill(null);
  const latencies: number[] = [];
  const concurrency = Math.min(8, uris.length);
  let cursor = 0;

  const worker = async () => {
    while (!opts?.signal?.aborted) {
      const idx = cursor++;
      if (idx >= uris.length) return;
      const uri = uris[idx]!;
      try {
        const probe = tunnel
          ? await probeVlessEndpointViaSocks(
              uri,
              tunnel.socksHost,
              tunnel.socksPort,
              2,
              4,
              tunnel.auth,
              {
                emulateClient: "happ",
                strictRu: true,
              },
            )
          : await probeVlessEndpoint(uri, 2, 4);

        if (probe.status === "available") {
          workingByIdx[idx] = uri;
          if (typeof probe.avg_latency_ms === "number") {
            latencies.push(probe.avg_latency_ms);
          }
        } else if (probe.last_error) {
          console.log(
            `[botHunter] probe miss (${tunnel ? `socks://${tunnel.socksHost}:${tunnel.socksPort}` : "direct"}): ${probe.last_error}`,
          );
        }
      } catch (e) {
        console.log(
          `[botHunter] probe error: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const workingUris = workingByIdx.filter((u): u is string => u !== null);
  const avgLatency =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;

  return {
    workingUris,
    totalConfigs: uris.length,
    avgLatencyMs: avgLatency,
  };
}

/**
 * Формирует и отправляет сообщение с результатами администраторам панели в Telegram
 */
export async function sendTrialResultsToTelegramAdmins(
  results: TrialBotHarvestedResult[],
  taskId: string,
): Promise<void> {
  if (!getTelegramBotToken()) return;
  const adminIds = getTelegramAdminIds();
  if (adminIds.length === 0) return;

  if (results.length === 0) {
    const text =
      `🤖 <b>Автопоиск VPN-ботов с триалом завершён</b>\n\n` +
      `К сожалению, активных тестовых подписок с доступными из РФ серверами не найдено.\n` +
      `Проверьте список ботов или настройки Telegram MTProto в панели.`;
    for (const chatId of adminIds) {
      try {
        await sendTelegramHtml(chatId, text);
      } catch (e) {
        console.error("[botHunter] failed to notify admin", chatId, e);
      }
    }
    return;
  }

  let body =
    `🤖 <b>Результаты автопоиска VPN-ботов с триалом</b>\n\n` +
    `Найдено тестовых подписок: <b>${results.length}</b>\n\n`;

  const inlineKeyboard: Array<Array<{ text: string; callback_data: string }>> = [];

  results.forEach((r, idx) => {
    const num = idx + 1;
    const accSuffix = r.account_label ? ` <i>(${escHtml(r.account_label)})</i>` : "";
    body +=
      `<b>${num}. @${escHtml(r.bot_username)}</b>${accSuffix}\n` +
      `⏳ Срок действия: <b>${escHtml(r.trial_duration_human)}</b>\n` +
      `📊 Доступно трафика: <b>${escHtml(formatTrialRemainingTraffic(r))}</b>\n` +
      `🌐 Сервера РФ: <b>${r.working_configs}/${r.total_configs} доступны</b>` +
      (r.avg_latency_ms ? ` (пинг ~${r.avg_latency_ms}мс)\n` : `\n`) +
      `🔗 Ссылка: <code>${escHtml(r.subscription_url)}</code>\n\n`;

    inlineKeyboard.push([
      {
        text: `➕ Добавить #${num} (@${r.bot_username}) в подписки`,
        callback_data: `bht_add:${r.id}`,
      },
    ]);
  });

  if (results.length > 1) {
    inlineKeyboard.push([
      {
        text: `➕ Добавить ВСЕ (${results.length}) в подписки`,
        callback_data: `bht_add_all:${taskId}`,
      },
    ]);
  }

  for (const chatId of adminIds) {
    try {
      await sendTelegramHtml(chatId, body, {
        inline_keyboard: inlineKeyboard,
      });
    } catch (e) {
      console.error("[botHunter] failed to send report to admin", chatId, e);
    }
  }
}
