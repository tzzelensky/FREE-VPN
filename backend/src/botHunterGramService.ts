import { getActiveBotHunterAccounts } from "./botHunterStore.js";
import type { BotHunterMtprotoAccount } from "./botHunterTypes.js";
import { callDeepseekChatCompletion,isDeepseekApiKeyConfigured } from "./deepseekAi.js";
import type { TelegramClient } from "telegram";
import {
CARD_OR_CAPTCHA_REGEX,
CHANNEL_JOIN_REGEX,
CHECK_SUBSCRIBE_BUTTON_REGEX,
EXPLICIT_SUB_URL_REGEX,
LANGUAGE_BUTTON_REGEX,
LANGUAGE_PROMPT_REGEX,
PROTOCOL_BUTTON_REGEX,
SKIP_BUTTON_REGEX,
SUB_BUTTON_LABEL_REGEX,
TRIAL_ACTIVATION_BUTTON_REGEX,
TRIAL_BUTTON_REGEX,
cleanExtractedUrl,
collectJoinTargets,
extractAllSubscriptionUrlsFromText,
extractSubscriptionUrlFromText,
extractSubscriptionUrlsFromMessage,
extractTelegramMessageDetails,
isLanguageSelectionPrompt,
isLikelyNonSubscriptionUrl,
parseTrialExpiryFromText,
pickRussianLanguageButton,
type ExtractedTelegramButton,
type ExtractedTelegramMessage,
type JoinTarget,
} from "./botHunterGramParsers.js";
import {
discoverVpnBotUsernames,
ensureAllDialogsMuted,
muteTelegramDialog,
setBotHunterDiscoveryMock,
type BotDiscoveryResult,
} from "./botHunterGramDiscovery.js";

export {
  CHECK_SUBSCRIBE_BUTTON_REGEX,
  LANGUAGE_BUTTON_REGEX,
  LANGUAGE_PROMPT_REGEX,
  SKIP_BUTTON_REGEX,
  SUB_BUTTON_LABEL_REGEX,
  TRIAL_ACTIVATION_BUTTON_REGEX,
  TRIAL_BUTTON_REGEX,
  collectJoinTargets,
  discoverVpnBotUsernames,
  ensureAllDialogsMuted,
  extractAllSubscriptionUrlsFromText,
  extractSubscriptionUrlFromText,
  extractSubscriptionUrlsFromMessage,
  extractTelegramMessageDetails,
  isLanguageSelectionPrompt,
  isLikelyNonSubscriptionUrl,
  muteTelegramDialog,
  parseTrialExpiryFromText,
  pickRussianLanguageButton,
  setBotHunterDiscoveryMock,
  type BotDiscoveryResult,
  type ExtractedTelegramButton,
  type ExtractedTelegramMessage,
  type JoinTarget,
};

export type BotTrialHarvestResult = {
  ok: boolean;
  bot_username: string;
  subscription_url?: string;
  subscription_urls?: string[];
  expiry_date_str?: string | null;
  trial_duration_human?: string;
  traffic_bytes?: number | null;
  raw_message?: string;
  error?: string;
};

/** Проверяет, настроена ли хотя бы одна активная сессия MTProto */
export function isMtProtoConfigured(): boolean {
  return getActiveBotHunterAccounts().length > 0;
}

/** Возвращает количество активных и настроенных MTProto-аккаунтов */
export function getConfiguredMtProtoAccountsCount(): number {
  return getActiveBotHunterAccounts().length;
}

export type AiBotAction = "click_button" | "send_text" | "use_url" | "stop";

export type AiBotAnalysis = {
  isVpn: boolean;
  action: AiBotAction;
  buttonIndex: number | null;
  buttonText: string | null;
  sendText: string | null;
  subscriptionUrls: string[];
  summary: string;
};

const AI_ANALYZE_SYSTEM =
  "Ты — умный автономный агент, который общается с Telegram-ботами VPN-сервисов, чтобы получить БЕСПЛАТНУЮ тестовую подписку (триал) или VPN-ключ.\n" +
  "Тебе дают последние сообщения бота (от старых к новым), список всех доступных кнопок с индексами, типом (callback/reply/url/webapp/copy) и скрытыми URL/copyText, а также список уже нажатых кнопок.\n" +
  "Ты можешь нажимать ЛЮБЫЕ нужные кнопки, переходить по меню, выбирать язык (Русский), соглашаться с правилами, выбирать устройство (Android / Другое / V2Ray / Happ — если бот просит выбрать устройство перед выдачей ключа), нажимать «Пробный период», «Начать подключение», «Получить ключ», «Открыть подписку», «Моя подписка», «Проверить» и т.д., а также отправлять текстовые команды, если бот просит.\n" +
  "Правила:\n" +
  "1. is_vpn: true если бот похож на VPN/прокси-сервис (или пока непонятно на экране выбора языка). false только если это явно НЕ VPN (магазин, игра, криптобиржа без VPN, знакомства и т.п.).\n" +
  "2. Если среди текста, гиперссылок или URL/WebApp/Copy-кнопок УЖЕ есть ссылка на подписку или VPN-ключ (vless://, trojan://, hysteria2://, ss://, либо http(s) ссылка на подписку/мини-апп подписки вроде «📱 Открыть подписку» — НЕ ссылка на сайт/правила/поддержку/t.me) — верни action=\"use_url\" и все найденные ссылки в массиве subscription_urls.\n" +
  "3. Иначе выбери лучший следующий шаг: action=\"click_button\" и укажи button_index (число из списка) и button_text (точный текст кнопки). НЕ нажимай кнопки оплаты/покупки/пополнения/поддержки/правил/партнёрки, и не повторяй уже нажатые кнопки, если бот не просит нажать снова.\n" +
  "4. Если бот просит ввести текст или команду (например /trial, /start, email не вводи), верни action=\"send_text\" и send_text.\n" +
  "5. Если бот явно требует банковскую карту/оплату без триала или триал уже исчерпан и больше нечего нажимать — верни action=\"stop\".\n" +
  "Ответь СТРОГО валидным JSON без markdown-обёрток:\n" +
  '{"is_vpn": true, "action": "click_button"|"send_text"|"use_url"|"stop", "button_index": 0|null, "button_text": "..."|null, "send_text": "..."|null, "subscription_urls": ["..."], "summary": "кратко что ответил бот и что делаем"}';

function looksLikeSubscriptionUrl(url: string): boolean {
  const clean = cleanExtractedUrl(url);
  if (/^(?:vless|trojan|hysteria2?|hy2|ss|vmess):\/\//i.test(clean)) return true;
  if (/^https?:\/\//i.test(clean)) {
    return !isLikelyNonSubscriptionUrl(clean) || EXPLICIT_SUB_URL_REGEX.test(clean);
  }
  return false;
}

/** Спрашивает DeepSeek проанализировать диалог с ботом и выбрать следующее действие */
export async function analyzeBotConversationWithAi(params: {
  messages: ExtractedTelegramMessage[];
  buttons: ExtractedTelegramButton[];
  clickedLabels: string[];
}): Promise<AiBotAnalysis | null> {
  if (!isDeepseekApiKeyConfigured()) return null;
  try {
    const orderedMsgs = [...params.messages].reverse().slice(-6);
    const msgsBlock = orderedMsgs
      .map((m, idx) => {
        const links = m.entityUrls.length ? `\n  [Скрытые ссылки: ${m.entityUrls.join(", ")}]` : "";
        return `#${idx + 1} (msgId=${m.id}):\n${m.text.slice(0, 1200)}${links}`;
      })
      .join("\n\n");

    const btnsBlock = params.buttons.length
      ? params.buttons
          .map((b, idx) => {
            const extra = b.url
              ? ` | url=${b.url}`
              : b.copyText
                ? ` | copyText=${b.copyText}`
                : "";
            return `[${idx}] (${b.kind}) "${b.text}"${extra}`;
          })
          .join("\n")
      : "(кнопок нет)";

    const clickedBlock = params.clickedLabels.length
      ? params.clickedLabels.join(", ")
      : "(ещё ничего не нажимали)";

    const user =
      `Последние сообщения бота:\n${msgsBlock || "(пусто)"}\n\n` +
      `Доступные кнопки:\n${btnsBlock}\n\n` +
      `Уже нажатые ранее кнопки:\n${clickedBlock}`;

    const raw = await callDeepseekChatCompletion({
      system: AI_ANALYZE_SYSTEM,
      user,
      maxTokens: 400,
      temperature: 0.1,
    });
    const jsonMatch = /\{[\s\S]*\}/.exec(raw);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as {
      is_vpn?: unknown;
      action?: unknown;
      button_index?: unknown;
      button_text?: unknown;
      trial_button?: unknown;
      send_text?: unknown;
      subscription_urls?: unknown;
      subscription_url?: unknown;
      summary?: unknown;
    };

    const rawUrls: string[] = [];
    if (Array.isArray(parsed.subscription_urls)) {
      for (const u of parsed.subscription_urls) {
        if (typeof u === "string" && looksLikeSubscriptionUrl(u)) {
          rawUrls.push(cleanExtractedUrl(u));
        }
      }
    }
    if (typeof parsed.subscription_url === "string" && looksLikeSubscriptionUrl(parsed.subscription_url)) {
      const cleaned = cleanExtractedUrl(parsed.subscription_url);
      if (!rawUrls.includes(cleaned)) rawUrls.push(cleaned);
    }

    const rawAction = String(parsed.action ?? "").trim().toLowerCase();
    let action: AiBotAction = "stop";
    if (
      rawAction === "click_button" ||
      rawAction === "send_text" ||
      rawAction === "use_url" ||
      rawAction === "stop"
    ) {
      action = rawAction;
    } else if (rawUrls.length > 0) {
      action = "use_url";
    } else if (parsed.button_text || parsed.trial_button || typeof parsed.button_index === "number") {
      action = "click_button";
    }

    const buttonIndex =
      typeof parsed.button_index === "number" && Number.isInteger(parsed.button_index)
        ? parsed.button_index
        : null;
    const rawBtnText =
      typeof parsed.button_text === "string"
        ? parsed.button_text.trim()
        : typeof parsed.trial_button === "string"
          ? parsed.trial_button.trim()
          : "";

    return {
      isVpn: parsed.is_vpn !== false,
      action,
      buttonIndex,
      buttonText: rawBtnText || null,
      sendText: typeof parsed.send_text === "string" && parsed.send_text.trim() ? parsed.send_text.trim() : null,
      subscriptionUrls: rawUrls,
      summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 200) : "",
    };
  } catch (e) {
    console.warn("[botHunter] DeepSeek conversation analysis failed:", e instanceof Error ? e.message : e);
    return null;
  }
}


/** Вступает в канал/чат по invite-ссылке или публичному username И СРАЗУ ГЛУШИТ УВЕДОМЛЕНИЯ */
export async function joinTelegramTarget(
  client: TelegramClient,
  target: JoinTarget,
): Promise<void> {
  const { Api } = await import("telegram");
  let joinedEntity: unknown = null;
  if (target.kind === "invite") {
    try {
      const res = await client.invoke(new Api.messages.ImportChatInvite({ hash: target.value }));
      const chats = (res as { chats?: unknown[] })?.chats;
      if (Array.isArray(chats) && chats.length > 0) {
        joinedEntity = chats[0];
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.includes("USER_ALREADY_PARTICIPANT") && !msg.includes("INVITE_REQUEST_SENT")) {
        console.warn(`[botHunter] join invite ${target.value} failed:`, msg);
      }
      if (msg.includes("USER_ALREADY_PARTICIPANT")) {
        try {
          const check = await client.invoke(new Api.messages.CheckChatInvite({ hash: target.value }));
          const chat = (check as { chat?: unknown })?.chat;
          if (chat) joinedEntity = chat;
        } catch {
          /* ignore */
        }
      }
    }
  } else {
    try {
      const entity = await client.getEntity(target.value);
      const cls = String((entity as { className?: string })?.className ?? "");
      if (cls === "Channel" || cls === "Chat") {
        try {
          await client.invoke(new Api.channels.JoinChannel({ channel: entity as never }));
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (!msg.includes("USER_ALREADY_PARTICIPANT")) {
            console.warn(`[botHunter] JoinChannel ${target.value} failed:`, msg);
          }
        }
        joinedEntity = entity;
      }
    } catch (e) {
      console.warn(`[botHunter] getEntity for ${target.value} failed:`, e instanceof Error ? e.message : e);
    }
  }

  // ОБЯЗАТЕЛЬНО отключаем уведомления у вступившего канала навсегда (mute)
  if (joinedEntity) {
    await muteTelegramDialog(client, joinedEntity);
  }
}

/** Нажимает inline callback кнопку или отправляет сообщение для обычной ReplyKeyboard */
export async function clickTelegramButton(
  client: TelegramClient,
  entity: unknown,
  msgId: number,
  btn: { text?: string; data?: Buffer | Uint8Array },
): Promise<boolean> {
  const { Api } = await import("telegram");
  if (btn.data) {
    try {
      await client.invoke(
        new Api.messages.GetBotCallbackAnswer({
          peer: entity as never,
          msgId,
          data: Buffer.from(btn.data),
        }),
      );
      return true;
    } catch (e) {
      console.warn("[botHunter] callback button click failed:", e instanceof Error ? e.message : e);
    }
  }
  if (btn.text) {
    try {
      await client.sendMessage(entity as never, { message: btn.text });
      return true;
    } catch (e) {
      console.warn("[botHunter] reply keyboard button click failed:", e instanceof Error ? e.message : e);
    }
  }
  return false;
}

// Hook for test mock overrides
type MockBotResponder = (
  botUsername: string,
  account?: BotHunterMtprotoAccount,
) => Promise<BotTrialHarvestResult> | BotTrialHarvestResult;
let mockResponder: MockBotResponder | null = null;

export function setBotHunterMockResponder(responder: MockBotResponder | null): void {
  mockResponder = responder;
}

/** Пытается раскрыть Telegram Mini App (KeyboardButtonWebView) через messages.RequestWebView, чтобы получить URL с токеном */
export async function resolveTelegramWebViewUrl(
  client: TelegramClient,
  entity: unknown,
  rawUrl: string,
): Promise<string[]> {
  const cleanRaw = cleanExtractedUrl(rawUrl);
  const out: string[] = [];
  const push = (u: string) => {
    const c = cleanExtractedUrl(u);
    if (c && /^https?:\/\//i.test(c) && !out.some((x) => x.toLowerCase() === c.toLowerCase())) {
      out.push(c);
    }
  };

  try {
    const { Api } = await import("telegram");
    const inputPeer =
      typeof (client as any).getInputEntity === "function"
        ? await client.getInputEntity(entity as never)
        : entity;
    const res = (await client.invoke(
      new Api.messages.RequestWebView({
        peer: inputPeer as never,
        bot: inputPeer as never,
        platform: "android",
        url: cleanRaw,
      }),
    )) as { url?: string } | undefined;
    if (res && typeof res.url === "string" && /^https?:\/\//i.test(res.url.trim())) {
      push(res.url.trim());
    }
  } catch {
    // RequestWebView может вернуть BOT_METHOD_INVALID или не поддерживаться для simple webview — используем исходный URL
  }

  push(cleanRaw);
  return out;
}

export type RunBotTrialDialogueOpts = {
  autoJoin?: boolean;
  stepDelayMs?: number;
  analyzeWithAi?: typeof analyzeBotConversationWithAi;
  isAiEnabled?: () => boolean;
  onStage?: (stage: string) => void;
  signal?: AbortSignal;
};

/**
 * Проводит многошаговый диалог с Telegram-ботом: /start → автовступление в каналы →
 * выбор языка → многоходовый DeepSeek AI / эвристики → извлечение ссылок (текст, entities, copyText, URL/WebApp).
 */
export async function runBotTrialDialogue(
  client: TelegramClient,
  entity: unknown,
  cleanUsername: string,
  opts?: RunBotTrialDialogueOpts,
): Promise<BotTrialHarvestResult> {
  const signal = opts?.signal;
  const sleep = async (ms: number) => {
    if (ms <= 0 || signal?.aborted) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  };
  const stepDelay = opts?.stepDelayMs;
  const aiEnabled = opts?.isAiEnabled ?? isDeepseekApiKeyConfigured;
  const runAi = opts?.analyzeWithAi ?? analyzeBotConversationWithAi;
  const reportStage = (stage: string) => {
    try {
      opts?.onStage?.(stage);
    } catch {
      /* ignore */
    }
  };

  if (signal?.aborted) {
    return { ok: false, bot_username: cleanUsername, error: "Остановлено пользователем" };
  }

  // 1. Отправляем /start и запоминаем ID нашего сообщения, чтобы не цеплять старую историю
  reportStage("Отправка /start");
  const startSent = await client.sendMessage(entity as never, { message: "/start" });
  const startMsgId = Number((startSent as { id?: number } | undefined)?.id ?? 0);

  let foundUrls: string[] = [];
  let lastText = "";
  let lastAiSummary = "";
  const seenMsgTexts = new Map<number, string>();
  let languageSelected = false;
  let aiCallsUsed = 0;
  const MAX_AI_CALLS = 6;
  const MAX_STEPS = 10;
  const clickedButtons = new Set<string>();
  const clickedLabels: string[] = [];
  const joinedTargets = new Set<string>();
  let consecutiveIdleSteps = 0;
  let prevFingerprint = "";

  const computeFingerprint = (msgs: ExtractedTelegramMessage[]): string =>
    msgs
      .map(
        (m) =>
          `${m.id}:${m.text.length}:${m.text.slice(0, 64)}:${m.buttons.map((b) => b.text).join(",")}`,
      )
      .join("|");

  const recordFoundUrls = (urls: string[], contextText: string) => {
    for (const u of urls) {
      const clean = cleanExtractedUrl(u);
      if (clean && !foundUrls.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        foundUrls.push(clean);
      }
    }
    if (contextText) lastText = contextText;
  };

  const expandWebAppIfNeeded = async (
    urls: string[],
    msgs: ExtractedTelegramMessage[],
  ): Promise<string[]> => {
    const webAppUrls = new Set<string>();
    for (const m of msgs) {
      for (const b of m.buttons) {
        if (b.kind === "webapp" && b.url) {
          webAppUrls.add(cleanExtractedUrl(b.url).toLowerCase());
        }
      }
    }
    const expanded: string[] = [];
    for (const u of urls) {
      if (webAppUrls.has(cleanExtractedUrl(u).toLowerCase())) {
        const resolved = await resolveTelegramWebViewUrl(client, entity, u);
        expanded.push(...resolved);
      } else {
        expanded.push(u);
      }
    }
    return expanded;
  };

  const fetchIncomingMessages = async (allowPreStartFallback: boolean): Promise<ExtractedTelegramMessage[]> => {
    const raw = await client.getMessages(entity as never, { limit: 8 });
    const parsed = raw.map((m) => extractTelegramMessageDetails(m));
    const afterStart = parsed.filter((m) => !m.out && (startMsgId <= 0 || m.id > startMsgId));
    if (afterStart.length > 0) return afterStart;
    if (!allowPreStartFallback && startMsgId > 0) return [];
    return parsed.filter((m) => !m.out).slice(0, 4);
  };

  for (let step = 0; step < MAX_STEPS; step++) {
    if (signal?.aborted) break;
    let incoming: ExtractedTelegramMessage[];
    if (stepDelay !== undefined) {
      await sleep(stepDelay);
      if (signal?.aborted) break;
      incoming = await fetchIncomingMessages(step >= 2);
    } else {
      await sleep(step === 0 ? 750 : 650);
      if (signal?.aborted) break;
      incoming = await fetchIncomingMessages(step >= 2);
      const fp = computeFingerprint(incoming);
      if (incoming.length === 0 || (prevFingerprint && fp === prevFingerprint)) {
        await sleep(950);
        if (signal?.aborted) break;
        incoming = await fetchIncomingMessages(step >= 2);
      }
    }
    if (signal?.aborted) break;
    prevFingerprint = computeFingerprint(incoming);

    if (incoming.length === 0) {
      consecutiveIdleSteps++;
      if (consecutiveIdleSteps >= 3) break;
      continue;
    }
    consecutiveIdleSteps = 0;

    for (const m of incoming) {
      if (m.text.trim()) seenMsgTexts.set(m.id, m.text);
    }

    // Всегда обновляем lastText самым свежим текстом бота
    const newestWithText = incoming.find((m) => m.text.trim().length > 0);
    if (newestWithText) {
      lastText = newestWithText.text;
    }

    // 1. Сразу ищем явные ссылки на подписку во всех свежих сообщениях бота (текст + entities + copyText + URL/WebApp кнопки)
    for (const msg of incoming) {
      const candidates = extractSubscriptionUrlsFromMessage(msg);
      if (candidates.length > 0) {
        const expanded = await expandWebAppIfNeeded(candidates, [msg]);
        recordFoundUrls(expanded, msg.text || lastText);
      }
    }
    if (foundUrls.length > 0) {
      console.log(
        `[botHunter] @${cleanUsername}: extracted ${foundUrls.length} subscription url(s) on step ${step + 1}: ${foundUrls[0]}`,
      );
      break;
    }

    // Собираем актуальные кнопки (свежие сообщения в приоритете, дедупликация по text+url+kind)
    const availableButtons: ExtractedTelegramButton[] = [];
    const seenBtnKeys = new Set<string>();
    for (const msg of incoming.slice(0, 4)) {
      for (const btn of msg.buttons) {
        const key = `${btn.text}|${btn.url || ""}|${btn.kind}`;
        if (seenBtnKeys.has(key)) continue;
        seenBtnKeys.add(key);
        availableButtons.push(btn);
      }
    }
    const combinedText = incoming
      .slice(0, 3)
      .map((m) => m.text)
      .filter(Boolean)
      .join("\n\n");
    const combinedEntityUrls = incoming.slice(0, 3).flatMap((m) => m.entityUrls);

    // 2. Автовступление в каналы/чаты, которые требует бот (в т.ч. из скрытых гиперссылок MessageEntityTextUrl)
    if (opts?.autoJoin !== false && (combinedText || combinedEntityUrls.length > 0)) {
      const targets = collectJoinTargets(
        combinedText,
        availableButtons,
        cleanUsername,
        combinedEntityUrls,
      );
      let joinedAny = false;
      for (const t of targets) {
        if (joinedTargets.has(t.key)) continue;
        joinedTargets.add(t.key);
        reportStage(`Вступление в ${t.kind === "username" ? `@${t.value}` : "канал"}`);
        try {
          await joinTelegramTarget(client, t);
          joinedAny = true;
        } catch (e) {
          console.warn(`[botHunter] join ${t.kind}:${t.value} failed:`, e instanceof Error ? e.message : e);
        }
      }
      if (joinedAny) {
        await sleep(stepDelay !== undefined ? stepDelay : 850);
        const freshIncoming = await fetchIncomingMessages(step >= 2);
        let checkClicked = false;
        for (const msg of freshIncoming.slice(0, 3)) {
          for (const btn of msg.buttons) {
            if (CHECK_SUBSCRIBE_BUTTON_REGEX.test(btn.text)) {
              reportStage(`Нажимаем «${btn.text.slice(0, 28)}»`);
              checkClicked = await clickTelegramButton(client, entity, btn.msgId, btn);
              if (checkClicked) {
                clickedButtons.add(`btn:${btn.msgId}:${btn.text}`);
                clickedLabels.push(btn.text);
                break;
              }
            }
          }
          if (checkClicked) break;
        }
        const asksStart = /(?:нажмите|отправьте|введите)\s+\/start|\/start/i.test(combinedText);
        const hasTrialBtn = availableButtons.some(
          (b) => TRIAL_BUTTON_REGEX.test(b.text) && !SKIP_BUTTON_REGEX.test(b.text),
        );
        if (asksStart || (!checkClicked && CHANNEL_JOIN_REGEX.test(combinedText) && !hasTrialBtn)) {
          await sleep(stepDelay !== undefined ? stepDelay : 450);
          await client.sendMessage(entity as never, { message: "/start" });
        }
        continue;
      }
    }

    // 3. Распознавание и выбор русского языка (быстрый шаг без лишнего вызова AI)
    if (!languageSelected && availableButtons.length > 0) {
      const ruBtn = pickRussianLanguageButton(availableButtons, lastText);
      if (ruBtn) {
        const langKey = `lang:${ruBtn.text}`;
        if (!clickedButtons.has(langKey)) {
          clickedButtons.add(langKey);
          clickedLabels.push(ruBtn.text);
          reportStage(`Выбор языка: ${ruBtn.text.slice(0, 24)}`);
          const ok = await clickTelegramButton(client, entity, ruBtn.msgId, ruBtn);
          if (ok) {
            languageSelected = true;
            continue;
          }
        }
      }
    }

    // 4. Умный агент на базе DeepSeek AI (если ключ настроен — ведёт многошаговый диалог с ботом)
    let actionTaken = false;
    if (aiEnabled() && aiCallsUsed < MAX_AI_CALLS) {
      aiCallsUsed++;
      reportStage(`Анализ диалога (шаг ${step + 1})`);
      const ai = await runAi({
        messages: incoming,
        buttons: availableButtons,
        clickedLabels,
      });
      if (ai) {
        if (ai.summary) lastAiSummary = ai.summary;
        console.log(
          `[botHunter] @${cleanUsername} AI#${aiCallsUsed} [${ai.action}]: ${ai.summary || (ai.isVpn ? "vpn" : "not vpn")}`,
        );
        if (!ai.isVpn) {
          return {
            ok: false,
            bot_username: cleanUsername,
            error: `Не VPN-сервис${ai.summary ? `: ${ai.summary}` : ""}`,
            raw_message: lastText.slice(0, 300),
          };
        }
        if (ai.subscriptionUrls.length > 0) {
          const expanded = await expandWebAppIfNeeded(ai.subscriptionUrls, incoming);
          recordFoundUrls(expanded, lastText);
          break;
        }
        if (ai.action === "stop") {
          break;
        }
        if (ai.action === "send_text" && ai.sendText) {
          try {
            reportStage(`Отправка «${ai.sendText.slice(0, 24)}»`);
            await client.sendMessage(entity as never, { message: ai.sendText });
            clickedLabels.push(`text:${ai.sendText}`);
            actionTaken = true;
          } catch (e) {
            console.warn("[botHunter] AI send_text failed:", e instanceof Error ? e.message : e);
          }
        } else if (ai.action === "click_button") {
          let target: ExtractedTelegramButton | undefined;
          if (
            ai.buttonIndex !== null &&
            ai.buttonIndex >= 0 &&
            ai.buttonIndex < availableButtons.length
          ) {
            target = availableButtons[ai.buttonIndex];
          }
          if (!target && ai.buttonText) {
            const needle = ai.buttonText.toLowerCase();
            target =
              availableButtons.find((b) => b.text.toLowerCase() === needle) ??
              availableButtons.find((b) => b.text.toLowerCase().includes(needle));
          }

          if (target) {
            if (target.copyText) {
              const fromCopy = extractAllSubscriptionUrlsFromText(target.copyText);
              if (fromCopy.length > 0) {
                recordFoundUrls(fromCopy, lastText);
                break;
              }
            }
            if ((target.kind === "url" || target.kind === "webapp") && target.url) {
              if (/^https?:\/\//i.test(target.url) && !/t\.me\//i.test(target.url)) {
                const resolved =
                  target.kind === "webapp"
                    ? await resolveTelegramWebViewUrl(client, entity, target.url)
                    : [target.url];
                recordFoundUrls(resolved, lastText);
                break;
              }
            }
            const btnKey = `btn:${target.msgId}:${target.text}`;
            if (!clickedButtons.has(btnKey)) {
              clickedButtons.add(btnKey);
              clickedLabels.push(target.text);
              reportStage(`Клик «${target.text.slice(0, 28)}»`);
              actionTaken = await clickTelegramButton(client, entity, target.msgId, target);
            }
          }
        }
        if (actionTaken) continue;
      }
    }

    // 5. Фоллбэк по эвристикам (когда DeepSeek не настроен или не смог выбрать шаг)
    // Проверяем явный блок карты/капчи только если нет доступных триальных кнопок
    const hasSafeTrialBtn = availableButtons.some(
      (b) =>
        (TRIAL_BUTTON_REGEX.test(b.text) || PROTOCOL_BUTTON_REGEX.test(b.text)) &&
        !SKIP_BUTTON_REGEX.test(b.text),
    );
    if (!hasSafeTrialBtn && availableButtons.some((b) => CARD_OR_CAPTCHA_REGEX.test(b.text))) {
      return {
        ok: false,
        bot_username: cleanUsername,
        error: "Бот требует банковскую карту или капчу",
      };
    }

    for (const btn of availableButtons) {
      if (SKIP_BUTTON_REGEX.test(btn.text)) continue;
      if (
        TRIAL_BUTTON_REGEX.test(btn.text) ||
        PROTOCOL_BUTTON_REGEX.test(btn.text) ||
        SUB_BUTTON_LABEL_REGEX.test(btn.text)
      ) {
        if ((btn.kind === "url" || btn.kind === "webapp") && btn.url) {
          if (/^https?:\/\//i.test(btn.url) && !/t\.me\//i.test(btn.url)) {
            const resolved =
              btn.kind === "webapp"
                ? await resolveTelegramWebViewUrl(client, entity, btn.url)
                : [btn.url];
            recordFoundUrls(resolved, lastText);
            actionTaken = true;
            break;
          }
          continue;
        }
        const btnKey = `btn:${btn.msgId}:${btn.text}`;
        if (!clickedButtons.has(btnKey)) {
          clickedButtons.add(btnKey);
          clickedLabels.push(btn.text);
          reportStage(`Клик «${btn.text.slice(0, 28)}»`);
          actionTaken = await clickTelegramButton(client, entity, btn.msgId, btn);
          if (actionTaken) break;
        }
      }
    }

    if (foundUrls.length > 0) break;
    if (!actionTaken && step >= 2) {
      // Если ничего нового не нажалось на 3+ шаге — ещё раз подождём 1 тик и выходим
      consecutiveIdleSteps++;
      if (consecutiveIdleSteps >= 2) break;
    }
  }

  // Финальный проход по последним сообщениям (в т.ч. допускаем generic URLs, если ничего явного не нашли)
  if (foundUrls.length === 0 && !signal?.aborted) {
    const finalIncoming = await fetchIncomingMessages(true);
    for (const msg of finalIncoming) {
      const candidates = extractSubscriptionUrlsFromMessage(msg, { allowGenericUrls: true });
      if (candidates.length > 0) {
        const expanded = await expandWebAppIfNeeded(candidates, [msg]);
        recordFoundUrls(expanded, msg.text || lastText);
      }
    }
  }

  const trialUrl = foundUrls[0] ?? null;

  if (!trialUrl) {
    if (signal?.aborted) {
      return {
        ok: false,
        bot_username: cleanUsername,
        error: "Остановлено пользователем",
        raw_message: lastText.slice(0, 300),
      };
    }
    if (CARD_OR_CAPTCHA_REGEX.test(lastText)) {
      return {
        ok: false,
        bot_username: cleanUsername,
        error: "Бот требует банковскую карту или прохождение капчи",
        raw_message: lastText.slice(0, 300),
      };
    }
    if (lastAiSummary) {
      return {
        ok: false,
        bot_username: cleanUsername,
        error: `Триал не получен: ${lastAiSummary}`,
        raw_message: lastText.slice(0, 300),
      };
    }
    const compactText = lastText.replace(/\s+/g, " ").trim();
    return {
      ok: false,
      bot_username: cleanUsername,
      error: compactText
        ? `Бот не выдал ссылку на триал: «${compactText.slice(0, 110)}${compactText.length > 110 ? "…" : ""}»`
        : "Бот не ответил на /start",
      raw_message: lastText.slice(0, 300),
    };
  }

  const allTextsCombined = [...seenMsgTexts.values()].join("\n\n");
  const primaryExpiry = parseTrialExpiryFromText(lastText);
  const fallbackExpiry = allTextsCombined ? parseTrialExpiryFromText(allTextsCombined) : primaryExpiry;
  const hasExplicitDurationInLast = /(?:до\s+\d{1,2}[./-]\d{1,2}|(?:\d+)\s*(?:день|дня|дней|дн|час|часа|часов|ч))/i.test(lastText);
  const expiryDateStr = hasExplicitDurationInLast ? primaryExpiry.expiryDateStr : fallbackExpiry.expiryDateStr;
  const durationHuman = hasExplicitDurationInLast ? primaryExpiry.durationHuman : fallbackExpiry.durationHuman;
  const trafficBytes = primaryExpiry.trafficBytes ?? fallbackExpiry.trafficBytes ?? null;

  return {
    ok: true,
    bot_username: cleanUsername,
    subscription_url: trialUrl,
    subscription_urls: foundUrls,
    expiry_date_str: expiryDateStr,
    trial_duration_human: durationHuman,
    traffic_bytes: trafficBytes,
    raw_message: lastText.slice(0, 500),
  };
}

export type BotHunterClientPool = {
  getClient: (account?: BotHunterMtprotoAccount) => Promise<TelegramClient | null>;
  invalidateClient: (account?: BotHunterMtprotoAccount) => Promise<void>;
  closeAll: () => Promise<void>;
};

function clientPoolAccountKey(account?: BotHunterMtprotoAccount): string {
  if (!account) return "";
  return account.id || account.tg_phone || account.tg_session_string.slice(0, 16);
}

/**
 * Создаёт пул постоянных MTProto-подключений на время задачи поиска (1 клиент на аккаунт),
 * чтобы один аккаунт мог вести несколько параллельных диалогов с ботами без переподключения.
 */
export function createBotHunterClientPool(timeoutMs = 40_000): BotHunterClientPool {
  const clientPromises = new Map<string, Promise<TelegramClient | null>>();
  const openedClients: TelegramClient[] = [];

  const getClient = async (account?: BotHunterMtprotoAccount): Promise<TelegramClient | null> => {
    if (mockResponder) return null;
    if (!account || !account.tg_api_id || !account.tg_api_hash || !account.tg_session_string) {
      return null;
    }
    const key = clientPoolAccountKey(account);
    const existing = clientPromises.get(key);
    if (existing) {
      const c = await existing;
      if (c && (c as { connected?: boolean }).connected !== false) {
        return c;
      }
      if (clientPromises.get(key) === existing) {
        clientPromises.delete(key);
      }
    }

    const p = (async () => {
      const { TelegramClient } = await import("telegram");
      const { StringSession } = await import("telegram/sessions/index.js");
      const session = new StringSession(account.tg_session_string);
      const client = new TelegramClient(session, account.tg_api_id!, account.tg_api_hash, {
        connectionRetries: 3,
        timeout: Math.floor(timeoutMs / 1000),
      });
      await client.connect();
      openedClients.push(client);
      await Promise.race([
        ensureAllDialogsMuted(client, account.id || "default"),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      return client;
    })();

    clientPromises.set(key, p);
    try {
      return await p;
    } catch (e) {
      if (clientPromises.get(key) === p) {
        clientPromises.delete(key);
      }
      throw e;
    }
  };

  const invalidateClient = async (account?: BotHunterMtprotoAccount): Promise<void> => {
    const key = clientPoolAccountKey(account);
    if (!key) return;
    const existing = clientPromises.get(key);
    if (!existing) return;
    clientPromises.delete(key);
    try {
      const c = await existing;
      if (c) {
        const idx = openedClients.indexOf(c);
        if (idx >= 0) openedClients.splice(idx, 1);
        await c.disconnect().catch(() => {});
      }
    } catch {
      /* ignore */
    }
  };

  const closeAll = async () => {
    clientPromises.clear();
    const list = openedClients.splice(0, openedClients.length);
    await Promise.allSettled(list.map((c) => c.disconnect()));
  };

  return { getClient, invalidateClient, closeAll };
}

function formatMtprotoBotError(cleanUsername: string, msg: string): string {
  if (/USERNAME_NOT_OCCUPIED|No user has|Cannot find any entity/i.test(msg)) {
    return `Бот @${cleanUsername} не найден в Telegram`;
  }
  if (/USERNAME_INVALID/i.test(msg)) {
    return `Некорректный @username бота: @${cleanUsername}`;
  }
  if (/USER_IS_BLOCKED|PEER_ID_INVALID/i.test(msg)) {
    return `Бот @${cleanUsername} недоступен или заблокировал аккаунт`;
  }
  return `Ошибка MTProto: ${msg}`;
}

/**
 * Запрашивает тестовую подписку у Telegram-бота через GramJS MTProto.
 */
export async function harvestTrialFromBot(
  botUsername: string,
  opts?: {
    timeoutMs?: number;
    autoJoin?: boolean;
    account?: BotHunterMtprotoAccount;
    client?: TelegramClient | null;
    onStage?: (stage: string) => void;
    signal?: AbortSignal;
  },
): Promise<BotTrialHarvestResult> {
  const cleanUsername = botUsername.replace(/^@/, "").trim();

  // If a test mock is registered, use it
  if (mockResponder) {
    return await mockResponder(cleanUsername, opts?.account);
  }

  if (opts?.signal?.aborted) {
    return { ok: false, bot_username: cleanUsername, error: "Остановлено пользователем" };
  }

  const account = opts?.account ?? getActiveBotHunterAccounts()[0];
  if (!account || !account.tg_api_id || !account.tg_api_hash || !account.tg_session_string) {
    return {
      ok: false,
      bot_username: cleanUsername,
      error: "MTProto сессия не настроена. Укажите TG_API_ID, TG_API_HASH и сессию в настройках.",
    };
  }

  let ownedClient: TelegramClient | null = null;
  try {
    let client = opts?.client ?? null;
    if (!client) {
      const { TelegramClient } = await import("telegram");
      const { StringSession } = await import("telegram/sessions/index.js");

      const session = new StringSession(account.tg_session_string);
      client = new TelegramClient(session, account.tg_api_id, account.tg_api_hash, {
        connectionRetries: 3,
        timeout: Math.floor((opts?.timeoutMs ?? 40_000) / 1000),
      });
      await client.connect();
      ownedClient = client;
      await Promise.race([
        ensureAllDialogsMuted(client, account.id || "default"),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    }

    opts?.onStage?.("Поиск бота в Telegram");
    const entity = await client.getEntity(cleanUsername);
    if (!entity) {
      return {
        ok: false,
        bot_username: cleanUsername,
        error: `Бот @${cleanUsername} не найден`,
      };
    }

    // Беззвучный режим для этого бота — запускаем параллельно, не тормозя /start
    void muteTelegramDialog(client, entity).catch(() => {});

    return await runBotTrialDialogue(client, entity, cleanUsername, {
      autoJoin: opts?.autoJoin,
      onStage: opts?.onStage,
      signal: opts?.signal,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      bot_username: cleanUsername,
      error: formatMtprotoBotError(cleanUsername, msg),
    };
  } finally {
    if (ownedClient) {
      await ownedClient.disconnect().catch(() => {});
    }
  }
}


