import { projectTimezone } from "./projectTime.js";
import { assertPublicHttpUrl, runSafeCurl, safeFetchText } from "./net/safeFetch.js";
import {
  defaultNameFromUri,
  parseProxyUri,
  setProxyUriRemark,
  brandedVpnNameFromOriginal,
  proxyConfigSignature,
  areProxyConfigsEquivalent,
  stripProxyUriHash,
  withBrandedVpnRemark,
} from "./configVaultUri.js";
export { withBrandedVpnRemark };
import {
  assignKeysToConfigVaultGroup,
  deleteConfigVaultGroupWithKeys,
  deleteConfigVaultKey,
  getConfigVaultGroup,
  getConfigVaultKey,
  importConfigVaultUrisAsPanel,
  listConfigVaultGroups,
  listConfigVaultKeys,
  resetConfigVaultKeyCheckState,
  setConfigVaultSubscriptionTargets,
  updateConfigVaultGroup,
  updateConfigVaultKey,
} from "./configVaultDb.js";
import { runConfigVaultBatchAsync } from "./vault/configVaultStore.js";
import { runWhitelistVaultBatchAsync } from "./vault/whitelistVaultStore.js";
import {
  assignKeysToWhitelistVaultGroup,
  deleteWhitelistVaultGroup,
  getWhitelistVaultGroup,
  getWhitelistVaultKey,
  importWhitelistVaultUris,
  listWhitelistVaultGroups,
  listWhitelistVaultKeys,
  resetWhitelistVaultKeyCheckState,
  updateWhitelistVaultGroup,
  updateWhitelistVaultKey,
} from "./whitelistVaultDb.js";
import { localHmInTz, localYmdInTz } from "./projectTime.js";
import {
  createKazanProbeTunnel,
  resolveHostIp,
} from "./configVaultViaConfig.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";
import { escHtml } from "./telegram/format.js";

/** Жёсткий потолок на весь импорт — UI не должен крутиться минутами. */
const OVERALL_BUDGET_MS = 45_000;

type SyncStatus = "ok" | "fail" | "no_change" | null | undefined;

function formatProjectDatetime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ru-RU", { timeZone: projectTimezone() });
  } catch {
    return iso;
  }
}

async function notifyAdminsHtml(body: string): Promise<boolean> {
  if (!getTelegramBotToken()) {
    console.warn("[vault-sync] Telegram bot token не настроен");
    return false;
  }
  const ids = getTelegramAdminIds();
  if (ids.length === 0) {
    console.warn("[vault-sync] Telegram admin IDs не настроены");
    return false;
  }
  let ok = false;
  for (const chatId of ids) {
    try {
      await sendTelegramHtml(chatId, body);
      ok = true;
    } catch (e) {
      console.error(
        "[vault-sync] telegram notify failed:",
        e instanceof Error ? e.message : e,
        "chatId=",
        chatId,
      );
    }
  }
  return ok;
}

/** Алерт только при смене статуса: fail ← не-fail, recovery ← fail. */
async function notifySyncStatusTransition(opts: {
  vaultLabel: string;
  groupName: string;
  sourceUrl: string;
  prevStatus: SyncStatus;
  nextStatus: "ok" | "fail" | "no_change";
  errorMsg?: string | null;
}): Promise<void> {
  const { vaultLabel, groupName, sourceUrl, prevStatus, nextStatus, errorMsg } = opts;
  const now = new Date().toISOString();
  const name = escHtml(groupName || "—");
  const url = escHtml(sourceUrl || "—");
  const when = formatProjectDatetime(now);

  if (nextStatus === "fail" && prevStatus !== "fail") {
    const err = escHtml(errorMsg || "—");
    const body =
      `⚠️ <b>Подписка перестала обновляться</b>\n\n` +
      `Хранилище: <b>${escHtml(vaultLabel)}</b>\n` +
      `Группа: <b>${name}</b>\n` +
      `Ссылка: <code>${url}</code>\n` +
      `Ошибка: ${err}\n` +
      `Время: ${when}\n\n` +
      `Проверьте ссылку / лимит устройств у провайдера.`;
    await notifyAdminsHtml(body);
    return;
  }

  if ((nextStatus === "ok" || nextStatus === "no_change") && prevStatus === "fail") {
    const body =
      `✅ <b>Подписка снова обновляется</b>\n\n` +
      `Хранилище: <b>${escHtml(vaultLabel)}</b>\n` +
      `Группа: <b>${name}</b>\n` +
      `Ссылка: <code>${url}</code>\n` +
      `Время: ${when}`;
    await notifyAdminsHtml(body);
  }
}

/**
 * Форматирование байт для уведомлений (Б, КБ, МБ, ГБ, ТБ)
 */
export function formatVaultTrafficBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  const formatted = val >= 10 || idx === 0 ? Math.round(val).toString() : val.toFixed(1).replace(/\.0$/, "");
  return `${formatted} ${units[idx]}`;
}

/**
 * Проверяет, исчерпан ли лимит трафика подписки:
 * sub_total_bytes > 0 и (sub_upload_bytes + sub_download_bytes) >= sub_total_bytes
 */
export function isSubscriptionTrafficExhausted(group: {
  sub_total_bytes?: number | null;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
}): boolean {
  const total = group.sub_total_bytes;
  if (total == null || !Number.isFinite(total) || total <= 0) return false;
  const up = Number.isFinite(group.sub_upload_bytes) ? Math.max(0, group.sub_upload_bytes!) : 0;
  const down = Number.isFinite(group.sub_download_bytes) ? Math.max(0, group.sub_download_bytes!) : 0;
  return (up + down) >= total;
}

/**
 * Мгновенное push-уведомление администратору о том, что трафик закончился
 * и подписка вместе с ключами была удалена из хранилища.
 */
export async function notifyAdminsSubscriptionTrafficExhausted(opts: {
  vaultLabel: string;
  groupName: string;
  sourceUrl?: string | null;
  usedBytes: number;
  totalBytes: number;
}): Promise<boolean> {
  const name = escHtml(opts.groupName || "—");
  const url = escHtml(opts.sourceUrl || "—");
  const used = formatVaultTrafficBytes(opts.usedBytes);
  const total = formatVaultTrafficBytes(opts.totalBytes);
  const body =
    `🚫 <b>Трафик подписки закончился!</b>\n\n` +
    `Хранилище: <b>${escHtml(opts.vaultLabel)}</b>\n` +
    `Подписка: <b>${name}</b>\n` +
    `Ссылка на источник: <code>${url}</code>\n` +
    `Трафик: <b>${used} / ${total}</b> (лимит исчерпан)\n\n` +
    `Подписка и все её ключи были автоматически удалены из хранилища.`;
  return await notifyAdminsHtml(body);
}

/**
 * Удаляет подписку и все её ключи из хранилища при исчерпании лимита трафика,
 * логирует событие и отправляет push-уведомление администраторам.
 */
export async function handleVaultGroupTrafficExhausted(opts: {
  vault: "config" | "whitelist";
  groupId: number;
  groupName: string;
  sourceUrl?: string | null;
  usedBytes: number;
  totalBytes: number;
}): Promise<{ deletedKeys: number; deleted: boolean }> {
  let deletedKeys = 0;
  let deleted = false;
  if (opts.vault === "config") {
    try {
      const res = deleteConfigVaultGroupWithKeys(opts.groupId);
      deletedKeys = res.deleted_keys;
      deleted = true;
    } catch (e) {
      console.warn(`[config-vault] error deleting group #${opts.groupId}:`, e);
    }
  } else {
    try {
      const res = deleteWhitelistVaultGroup(opts.groupId, true);
      deletedKeys = res.deleted_keys;
      deleted = true;
    } catch (e) {
      console.warn(`[whitelist-vault] error deleting group #${opts.groupId}:`, e);
    }
  }

  const vaultLabel = opts.vault === "config" ? "Config Vault" : "Whitelist Vault";
  console.warn(
    `[${opts.vault}-vault] group #${opts.groupId} ("${opts.groupName}") deleted due to exhausted traffic (${opts.usedBytes}/${opts.totalBytes} bytes, ${deletedKeys} keys removed)`,
  );

  if (deleted) {
    try {
      await notifyAdminsSubscriptionTrafficExhausted({
        vaultLabel,
        groupName: opts.groupName,
        sourceUrl: opts.sourceUrl,
        usedBytes: opts.usedBytes,
        totalBytes: opts.totalBytes,
      });
    } catch (err) {
      console.error(`[${opts.vault}-vault] error sending traffic exhaustion notification:`, err);
    }
  }

  return { deletedKeys, deleted };
}
import {
  assertUsableSubscriptionUris,
  bodyLooksLikeDeviceLimitStub,
  buildSubscriptionPreviewItems,
  decodeSubscriptionBody,
  DIRECT_TIMEOUT_MS,
  ensureBudget,
  extractSubscriptionUserInfo,
  extractSubscriptionUserInfoFromBody,
  extractSubscriptionUserInfoFromHeadersText,
  extractUrisFromSubscriptionBody,
  FALLBACK_UA,
  isRetryableFetchError,
  mapNetworkError,
  parseSubscriptionLines,
  parseSubscriptionUrlMeta,
  parseSubscriptionUserInfo,
  PRIMARY_UA,
  remainingMs,
  splitCurlHeaderAndBody,
  subscriptionFetchHeaders,
  subscriptionUrlCandidates,
  VIA_FETCH_TIMEOUT_SEC,
  type FetchSubscriptionResult,
  type SubscriptionPreviewItem,
  type SubscriptionUserInfo,
} from "./vault/subscriptionParsing.js";

export {
  assertUsableSubscriptionUris,
  buildSubscriptionPreviewItems,
  decodeSubscriptionBody,
  extractSubscriptionUserInfo,
  extractSubscriptionUserInfoFromBody,
  extractSubscriptionUserInfoFromHeadersText,
  extractUrisFromSubscriptionBody,
  isRetryableFetchError,
  parseSubscriptionLines,
  parseSubscriptionUrlMeta,
  parseSubscriptionUserInfo,
  splitCurlHeaderAndBody,
  subscriptionFetchHeaders,
  subscriptionUrlCandidates,
  type FetchSubscriptionResult,
  type SubscriptionPreviewItem,
  type SubscriptionUserInfo,
};

async function fetchDirectOnce(url: string, userAgent: string, timeoutMs: number): Promise<FetchSubscriptionResult> {
  if (timeoutMs < 500) throw new Error("Таймаут загрузки ссылки (превышен лимит ожидания)");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let dispatcher: import("undici").ProxyAgent | undefined;
  try {
    const proxy = String(process.env.CONFIG_VAULT_HTTPS_PROXY || process.env.HTTPS_PROXY || "").trim();
    dispatcher = proxy ? new (await import("undici")).ProxyAgent(proxy) : undefined;
    const { res, body: text, finalUrl } = await safeFetchText(url, {
      headers: subscriptionFetchHeaders(userAgent),
      maxBytes: CURL_MAX_RESPONSE_BYTES,
      signal: ctrl.signal,
      dispatcher,
    });
    if (!String(text ?? "").trim()) throw new Error("Пустой ответ по ссылке");
    if (bodyLooksLikeDeviceLimitStub(text)) {
      throw new Error("Подписка вернула заглушку (лимит устройств / App not supported)");
    }
    const headerVal = typeof res.headers?.get === "function" ? res.headers.get("subscription-userinfo") : null;
    const userInfo = extractSubscriptionUserInfo({
      headerValue: headerVal,
      body: text,
      url: finalUrl,
    });
    return { body: text, userInfo };
  } finally {
    clearTimeout(timer);
    if (dispatcher) {
      void dispatcher.close().catch(() => undefined);
    }
  }
}

const CURL_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

async function curlGet(
  url: string,
  userAgent: string,
  extraArgs: string[] = [],
  timeoutSec = 22,
  proxyAuth?: { user: string; pass: string },
): Promise<FetchSubscriptionResult> {
  const { status, raw, safeUrl } = await runSafeCurl({
    url,
    headers: subscriptionFetchHeaders(userAgent),
    extraArgs,
    timeoutSec,
    maxBytes: CURL_MAX_RESPONSE_BYTES,
    proxyAuth,
  });
  const { headers: headersText, body } = splitCurlHeaderAndBody(raw);
  const userInfo = extractSubscriptionUserInfo({
    rawHeaders: headersText,
    body,
    url: safeUrl,
  });
  if (
    userInfo &&
    isSubscriptionTrafficExhausted({
      sub_total_bytes: userInfo.total,
      sub_upload_bytes: userInfo.upload,
      sub_download_bytes: userInfo.download,
    })
  ) {
    return { body: body || "", userInfo };
  }
  if (!status || status >= 400) {
    throw new Error(`Сервер подписки ответил ${status || "?"}`);
  }
  if (!body.trim()) {
    throw new Error("Пустой ответ по ссылке");
  }
  if (bodyLooksLikeDeviceLimitStub(body)) {
    throw new Error("Подписка вернула заглушку (лимит устройств / App not supported)");
  }
  return { body, userInfo };
}

/** Скачивание подписки через российский проверочный узел (SOCKS5-зонд). */
export async function fetchViaKazanProbe(url: string, timeoutSec: number): Promise<string> {
  const { body } = await fetchViaKazanProbeWithMeta(url, timeoutSec);
  return body;
}

export async function fetchViaKazanProbeWithMeta(
  url: string,
  timeoutSec: number,
): Promise<FetchSubscriptionResult> {
  const safeUrl = (await assertPublicHttpUrl(url)).toString();
  const tunnel = createKazanProbeTunnel();
  const hostPort = `${tunnel.socksHost}:${tunnel.socksPort}`;

  // Попытка 1: удалённый резолв на стороне российского зонда (Happ)
  try {
    return await curlGet(
      safeUrl,
      PRIMARY_UA,
      ["--socks5-hostname", hostPort],
      timeoutSec,
      tunnel.auth ?? undefined,
    );
  } catch (err1) {
    // Попытка 2: удалённый резолв через зонд с FALLBACK_UA (v2rayN, без Happ/x-hwid заголовков)
    try {
      return await curlGet(
        safeUrl,
        FALLBACK_UA,
        ["--socks5-hostname", hostPort],
        timeoutSec,
        tunnel.auth ?? undefined,
      );
    } catch {
      /* continue to local resolve */
    }

    // Попытка 3: локальный резолв IP + --socks5 через зонд
    try {
      const parsed = new URL(safeUrl);
      const ip = await resolveHostIp(parsed.hostname);
      if (ip && ip !== parsed.hostname) {
        const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
        return await curlGet(
          safeUrl,
          PRIMARY_UA,
          ["--socks5", hostPort, "--resolve", `${parsed.hostname}:${port}:${ip}`],
          timeoutSec,
          tunnel.auth ?? undefined,
        );
      }
    } catch {
      /* ignore */
    }

    // Попытка 4: локальный резолв IP + FALLBACK_UA
    try {
      const parsed = new URL(safeUrl);
      const ip = await resolveHostIp(parsed.hostname);
      if (ip && ip !== parsed.hostname) {
        const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
        return await curlGet(
          safeUrl,
          FALLBACK_UA,
          ["--socks5", hostPort, "--resolve", `${parsed.hostname}:${port}:${ip}`],
          timeoutSec,
          tunnel.auth ?? undefined,
        );
      }
    } catch {
      /* ignore and throw err1 */
    }
    throw err1;
  }
}

async function tryFetchOneUrl(target: string, deadline: number): Promise<FetchSubscriptionResult> {
  const errors: string[] = [];

  // 1) Прямо: Happ, при ошибке/блокировке европейского IP — переходим к российскому зонду
  for (const ua of [PRIMARY_UA, FALLBACK_UA]) {
    ensureBudget(deadline);
    const slice = Math.min(DIRECT_TIMEOUT_MS, remainingMs(deadline) - 500);
    try {
      return await fetchDirectOnce(target, ua, slice);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${ua}: ${msg}`);
      // Если прямой запрос завершился таймаутом сети или ошибкой связи, не долбим второй UA с того же хоста
      if (/timeout|таймаут|abort|budget|timed out|fetch failed|econn/i.test(msg)) break;
      // Если вернулся 401/403/429/451/500/502/503/заглушка, хост блокирует европейский IP — сразу переходим к зонду РФ
      if (/401|403|429|451|500|502|503|520|521|522|523|524|заглушк|лимит/i.test(msg)) break;
    }
  }

  // 2) Российский SOCKS5-зонд (через настроенный прокси) — быстрый надежный эгресс из РФ
  // В тестах: CONFIG_VAULT_SKIP_KAZAN_PROBE=1 — без реального curl через SOCKS.
  if (process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE === "1") {
    throw new Error(errors[errors.length - 1] || "fetch failed");
  }
  ensureBudget(deadline);
  const kazanSec = Math.min(VIA_FETCH_TIMEOUT_SEC, Math.max(8, Math.floor(remainingMs(deadline) / 1000) - 2));
  try {
    return await fetchViaKazanProbeWithMeta(target, kazanSec);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    errors.push(`kazan_probe: ${msg}`);
  }

  throw new Error(errors[errors.length - 1] || "fetch failed");
}

export async function fetchSubscriptionUrlWithMeta(urlRaw: string): Promise<FetchSubscriptionResult> {
  const parsed = await assertPublicHttpUrl(urlRaw);

  const deadline = Date.now() + OVERALL_BUDGET_MS;
  const candidates = subscriptionUrlCandidates(parsed.toString());
  const errors: string[] = [];

  for (const target of candidates) {
    if (Date.now() >= deadline) break;
    try {
      return await tryFetchOneUrl(target, deadline);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${new URL(target).hostname}: ${msg}`);
      if (!isRetryableFetchError(e)) throw mapNetworkError(e);
    }
  }

  const joined = errors.join(" · ");
  if (/заглушк|лимит устройств/i.test(joined)) {
    throw new Error(
      "Подписка не отдаёт узлы: лимит устройств Happ/HWID. Освободите слот или вставьте тело из Happ вручную.",
    );
  }
  throw mapNetworkError(new Error(joined || "fetch failed"));
}

export async function fetchSubscriptionUrlBody(urlRaw: string): Promise<string> {
  const { body } = await fetchSubscriptionUrlWithMeta(urlRaw);
  return body;
}

export const fetchSubscriptionUrl = fetchSubscriptionUrlBody;

function findExistingProxyMatch<T extends { id: number; raw_uri: string }>(
  raw: string,
  candidates: T[],
  matchedIds: Set<number>,
): T | undefined {
  const rawParsed = parseProxyUri(raw);
  if (!rawParsed) return undefined;
  const rawNoHash = stripProxyUriHash(raw).toLowerCase();
  const rawFullSig = proxyConfigSignature(rawParsed);

  // 1. Exact URI without remark hash
  for (const cand of candidates) {
    if (matchedIds.has(cand.id)) continue;
    if (stripProxyUriHash(cand.raw_uri).toLowerCase() === rawNoHash) {
      return cand;
    }
  }

  // 2. Full proxy configuration signature match
  for (const cand of candidates) {
    if (matchedIds.has(cand.id)) continue;
    const candParsed = parseProxyUri(cand.raw_uri);
    if (candParsed && proxyConfigSignature(candParsed) === rawFullSig) {
      return cand;
    }
  }

  // 3. Equivalent proxy configs comparison
  for (const cand of candidates) {
    if (matchedIds.has(cand.id)) continue;
    const candParsed = parseProxyUri(cand.raw_uri);
    if (candParsed && areProxyConfigsEquivalent(candParsed, rawParsed)) {
      return cand;
    }
  }

  // 4. Match by (proto, address, port, uuid, security) if connection params like SNI/pbk were rotated
  const secCandidates = candidates.filter((cand) => {
    if (matchedIds.has(cand.id)) return false;
    const cp = parseProxyUri(cand.raw_uri);
    if (!cp) return false;
    return (
      (cp.protocol || "").toLowerCase() === (rawParsed.protocol || "").toLowerCase() &&
      cp.address.toLowerCase() === rawParsed.address.toLowerCase() &&
      cp.port === rawParsed.port &&
      (cp.uuid || "").toLowerCase() === (rawParsed.uuid || "").toLowerCase() &&
      (cp.security || "").toLowerCase() === (rawParsed.security || "").toLowerCase()
    );
  });
  if (secCandidates.length === 1) {
    return secCandidates[0];
  }

  // 5. Loose match by (proto, address, port, uuid) ONLY IF unambiguous (exactly 1 candidate)
  const looseCandidates = candidates.filter((cand) => {
    if (matchedIds.has(cand.id)) return false;
    const cp = parseProxyUri(cand.raw_uri);
    if (!cp) return false;
    return (
      (cp.protocol || "").toLowerCase() === (rawParsed.protocol || "").toLowerCase() &&
      cp.address.toLowerCase() === rawParsed.address.toLowerCase() &&
      cp.port === rawParsed.port &&
      (cp.uuid || "").toLowerCase() === (rawParsed.uuid || "").toLowerCase()
    );
  });
  if (looseCandidates.length === 1) {
    return looseCandidates[0];
  }

  return undefined;
}

export async function syncConfigVaultGroupFromUrl(groupId: number): Promise<{
  added: number;
  updated: number;
  deleted: number;
  total: number;
  changed: boolean;
  group_deleted?: boolean;
  reason?: string;
}> {
  const group = getConfigVaultGroup(groupId);
  if (!group) throw new Error("Группа не найдена");
  const sourceUrl = String(group.source_url ?? "").trim();
  if (!sourceUrl) throw new Error("У группы не задана ссылка для обновления");
  const prevStatus = group.last_sync_status as SyncStatus;

  // Если лимит трафика уже исчерпан в сохраненных данных, удаляем сразу без ожидания сети
  if (isSubscriptionTrafficExhausted(group)) {
    const usedBytes = (group.sub_upload_bytes ?? 0) + (group.sub_download_bytes ?? 0);
    const { deletedKeys } = await handleVaultGroupTrafficExhausted({
      vault: "config",
      groupId,
      groupName: group.name,
      sourceUrl,
      usedBytes,
      totalBytes: group.sub_total_bytes!,
    });
    return {
      added: 0,
      updated: 0,
      deleted: deletedKeys,
      total: 0,
      changed: true,
      group_deleted: true,
      reason: "traffic_exhausted",
    };
  }

  try {
    const { body, userInfo } = await fetchSubscriptionUrlWithMeta(sourceUrl);

    // Проверяем исчерпание лимита трафика до дальнейшей обработки ключей
    const effUpload = userInfo?.upload !== undefined ? userInfo.upload : group.sub_upload_bytes;
    const effDownload = userInfo?.download !== undefined ? userInfo.download : group.sub_download_bytes;
    const effTotal = userInfo?.total !== undefined ? userInfo.total : group.sub_total_bytes;

    if (
      isSubscriptionTrafficExhausted({
        sub_total_bytes: effTotal,
        sub_upload_bytes: effUpload,
        sub_download_bytes: effDownload,
      })
    ) {
      const usedBytes = (effUpload ?? 0) + (effDownload ?? 0);
      const { deletedKeys } = await handleVaultGroupTrafficExhausted({
        vault: "config",
        groupId,
        groupName: group.name,
        sourceUrl,
        usedBytes,
        totalBytes: effTotal!,
      });
      return {
        added: 0,
        updated: 0,
        deleted: deletedKeys,
        total: 0,
        changed: true,
        group_deleted: true,
        reason: "traffic_exhausted",
      };
    }

    const uris = assertUsableSubscriptionUris(extractUrisFromSubscriptionBody(body));
    const allKeys = listConfigVaultKeys();
    const groupKeys = allKeys.filter((k) => k.group_id === groupId);

    const matchedGroupKeyIds = new Set<number>();
    const matchedGlobalKeyIds = new Set<number>();

    let added = 0;
    let updated = 0;
    let deleted = 0;
    let changed = false;
    let nextStatus: "ok" | "no_change" = "no_change";
    const rotatedKeyIds: number[] = [];

    await runConfigVaultBatchAsync(() => {
      for (const raw of uris) {
        const existingInGroup = findExistingProxyMatch(raw, groupKeys, matchedGroupKeyIds);

        if (existingInGroup) {
          matchedGroupKeyIds.add(existingInGroup.id);
          // Название, которое дал пользователь, должно строго сохраняться.
          // Назначать remark из URL разрешено только для новых ключей.
          const preservedName = String(existingInGroup.name ?? "").trim() || defaultNameFromUri(raw);
          const formattedUri = setProxyUriRemark(raw, preservedName) ?? raw;
          const uriBeforeNoHash = stripProxyUriHash(existingInGroup.raw_uri).toLowerCase();

          if (existingInGroup.name !== preservedName || existingInGroup.raw_uri !== formattedUri) {
            try {
              updateConfigVaultKey(existingInGroup.id, {
                name: preservedName,
                raw_uri: formattedUri,
              });
              updated += 1;
            } catch {
              try {
                updateConfigVaultKey(existingInGroup.id, { name: preservedName });
                updated += 1;
              } catch {
                /* ignore duplicate error */
              }
            }
            // Ротация параметров соединения у провайдера (новые pbk/sni/port и т.п.):
            // старый статус «available» больше ничего не значит — сбрасываем в «never»,
            // чтобы ключ не попадал в подписки до свежей проверки.
            const after = getConfigVaultKey(existingInGroup.id);
            const uriAfterNoHash = stripProxyUriHash(after?.raw_uri ?? existingInGroup.raw_uri).toLowerCase();
            if (uriAfterNoHash !== uriBeforeNoHash) {
              resetConfigVaultKeyCheckState(existingInGroup.id);
              rotatedKeyIds.push(existingInGroup.id);
            }
          }
        } else {
          const unassignedGlobal = allKeys.filter((k) => k.group_id == null);
          const existingGlobal = findExistingProxyMatch(raw, unassignedGlobal, matchedGlobalKeyIds);
          if (existingGlobal) {
            matchedGlobalKeyIds.add(existingGlobal.id);
            matchedGroupKeyIds.add(existingGlobal.id);
            assignKeysToConfigVaultGroup(groupId, [existingGlobal.id]);
            setConfigVaultSubscriptionTargets(existingGlobal.id, "all");
            updated += 1;
          } else {
            const parsed = parseProxyUri(raw);
            const forcedName = brandedVpnNameFromOriginal(defaultNameFromUri(raw, ""), parsed?.address);
            const imported = importConfigVaultUrisAsPanel([raw], {
              active: true,
              notify_on_fail: true,
              group_id: groupId,
              names: { [raw]: forcedName },
              added_to_subscriptions: true,
              subscription_mode: "all",
            });
            for (const id of imported.key_ids) matchedGroupKeyIds.add(id);
            added += imported.added;
          }
        }
      }

      // Удалить ключи группы, которых больше нет у провайдера
      for (const k of groupKeys) {
        if (!matchedGroupKeyIds.has(k.id)) {
          deleteConfigVaultKey(k.id);
          deleted += 1;
        }
      }

      changed = added > 0 || updated > 0 || deleted > 0;
      nextStatus = changed ? "ok" : "no_change";
      updateConfigVaultGroup(groupId, {
        last_synced_at: new Date().toISOString(),
        last_sync_status: nextStatus,
        last_sync_error: null,
        sub_upload_bytes: userInfo?.upload !== undefined ? userInfo.upload : group.sub_upload_bytes,
        sub_download_bytes: userInfo?.download !== undefined ? userInfo.download : group.sub_download_bytes,
        sub_total_bytes: userInfo?.total !== undefined ? userInfo.total : group.sub_total_bytes,
        sub_expire_at: userInfo?.expire !== undefined ? userInfo.expire : group.sub_expire_at,
        expiry_notify_date:
          userInfo?.expire && !group.expiry_notify_date
            ? new Date(userInfo.expire).toISOString().slice(0, 10)
            : group.expiry_notify_date,
      });
    });

    if (rotatedKeyIds.length > 0) {
      console.log(
        `[config-vault-sync] group #${groupId} («${group.name}»): ротация параметров у ${rotatedKeyIds.length} ключей → статус проверки сброшен (never)`,
      );
    }

    const updatedGroup = getConfigVaultGroup(groupId);
    if (updatedGroup && isSubscriptionTrafficExhausted(updatedGroup)) {
      const usedBytes = (updatedGroup.sub_upload_bytes ?? 0) + (updatedGroup.sub_download_bytes ?? 0);
      const { deletedKeys } = await handleVaultGroupTrafficExhausted({
        vault: "config",
        groupId,
        groupName: updatedGroup.name,
        sourceUrl,
        usedBytes,
        totalBytes: updatedGroup.sub_total_bytes!,
      });
      return {
        added,
        updated,
        deleted: deleted + deletedKeys,
        total: 0,
        changed: true,
        group_deleted: true,
        reason: "traffic_exhausted",
      };
    }

    await notifySyncStatusTransition({
      vaultLabel: "Config Vault",
      groupName: group.name,
      sourceUrl,
      prevStatus,
      nextStatus,
    });

    const total = listConfigVaultKeys().filter((k) => k.group_id === groupId).length;
    return { added, updated, deleted, total, changed };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    updateConfigVaultGroup(groupId, {
      last_synced_at: new Date().toISOString(),
      last_sync_status: "fail",
      last_sync_error: errorMsg,
    });
    await notifySyncStatusTransition({
      vaultLabel: "Config Vault",
      groupName: group.name,
      sourceUrl,
      prevStatus,
      nextStatus: "fail",
      errorMsg,
    });
    throw err;
  }
}

export async function syncWhitelistVaultGroupFromUrl(groupId: number): Promise<{
  added: number;
  updated: number;
  total: number;
  changed: boolean;
  deleted?: number;
  group_deleted?: boolean;
  reason?: string;
}> {
  const group = getWhitelistVaultGroup(groupId);
  if (!group) throw new Error("Группа не найдена");
  const sourceUrl = String(group.source_url ?? "").trim();
  if (!sourceUrl) throw new Error("У группы не задана ссылка для обновления");
  const prevStatus = group.last_sync_status as SyncStatus;

  // Если лимит трафика уже исчерпан в сохраненных данных, удаляем сразу без ожидания сети
  if (isSubscriptionTrafficExhausted(group)) {
    const usedBytes = (group.sub_upload_bytes ?? 0) + (group.sub_download_bytes ?? 0);
    const { deletedKeys } = await handleVaultGroupTrafficExhausted({
      vault: "whitelist",
      groupId,
      groupName: group.name,
      sourceUrl,
      usedBytes,
      totalBytes: group.sub_total_bytes!,
    });
    return {
      added: 0,
      updated: 0,
      deleted: deletedKeys,
      total: 0,
      changed: true,
      group_deleted: true,
      reason: "traffic_exhausted",
    };
  }

  try {
    const { body, userInfo } = await fetchSubscriptionUrlWithMeta(sourceUrl);

    // Проверяем исчерпание лимита трафика до дальнейшей обработки ключей
    const effUpload = userInfo?.upload !== undefined ? userInfo.upload : group.sub_upload_bytes;
    const effDownload = userInfo?.download !== undefined ? userInfo.download : group.sub_download_bytes;
    const effTotal = userInfo?.total !== undefined ? userInfo.total : group.sub_total_bytes;

    if (
      isSubscriptionTrafficExhausted({
        sub_total_bytes: effTotal,
        sub_upload_bytes: effUpload,
        sub_download_bytes: effDownload,
      })
    ) {
      const usedBytes = (effUpload ?? 0) + (effDownload ?? 0);
      const { deletedKeys } = await handleVaultGroupTrafficExhausted({
        vault: "whitelist",
        groupId,
        groupName: group.name,
        sourceUrl,
        usedBytes,
        totalBytes: effTotal!,
      });
      return {
        added: 0,
        updated: 0,
        deleted: deletedKeys,
        total: 0,
        changed: true,
        group_deleted: true,
        reason: "traffic_exhausted",
      };
    }

    const uris = assertUsableSubscriptionUris(extractUrisFromSubscriptionBody(body));
    const allKeys = listWhitelistVaultKeys();
    const groupKeys = allKeys.filter((k) => k.group_id === groupId);

    const matchedGroupKeyIds = new Set<number>();
    const matchedGlobalKeyIds = new Set<number>();

    let added = 0;
    let updated = 0;
    let changed = false;
    let nextStatus: "ok" | "no_change" = "no_change";
    const rotatedKeyIds: number[] = [];

    await runWhitelistVaultBatchAsync(() => {
      for (const raw of uris) {
        const existingInGroup = findExistingProxyMatch(raw, groupKeys, matchedGroupKeyIds);

        if (existingInGroup) {
          matchedGroupKeyIds.add(existingInGroup.id);
          // Название, которое дал пользователь, должно строго сохраняться.
          // Назначать remark из URL разрешено только для новых ключей.
          const preservedName =
            String(existingInGroup.name ?? "").trim() || defaultNameFromUri(raw, "Белый список");
          const formattedUri = setProxyUriRemark(raw, preservedName) ?? raw;
          const uriBeforeNoHash = stripProxyUriHash(existingInGroup.raw_uri).toLowerCase();

          if (existingInGroup.name !== preservedName || existingInGroup.raw_uri !== formattedUri) {
            try {
              updateWhitelistVaultKey(existingInGroup.id, {
                name: preservedName,
                raw_uri: formattedUri,
              });
              updated += 1;
            } catch {
              try {
                updateWhitelistVaultKey(existingInGroup.id, { name: preservedName });
                updated += 1;
              } catch {
                /* ignore duplicate */
              }
            }
            // Ротация параметров соединения: старый статус проверки недействителен.
            const after = getWhitelistVaultKey(existingInGroup.id);
            const uriAfterNoHash = stripProxyUriHash(after?.raw_uri ?? existingInGroup.raw_uri).toLowerCase();
            if (uriAfterNoHash !== uriBeforeNoHash) {
              resetWhitelistVaultKeyCheckState(existingInGroup.id);
              rotatedKeyIds.push(existingInGroup.id);
            }
          }
        } else {
          const unassignedGlobal = allKeys.filter((k) => k.group_id == null);
          const existingGlobal = findExistingProxyMatch(raw, unassignedGlobal, matchedGlobalKeyIds);
          if (existingGlobal) {
            matchedGlobalKeyIds.add(existingGlobal.id);
            assignKeysToWhitelistVaultGroup(groupId, [existingGlobal.id]);
            updated += 1;
          } else {
            importWhitelistVaultUris([raw], {
              active: true,
              notify_on_fail: true,
              group_id: groupId,
            });
            added += 1;
          }
        }
      }

      changed = added > 0 || updated > 0;
      nextStatus = changed ? "ok" : "no_change";
      updateWhitelistVaultGroup(groupId, {
        last_synced_at: new Date().toISOString(),
        last_sync_status: nextStatus,
        last_sync_error: null,
        sub_upload_bytes: userInfo?.upload !== undefined ? userInfo.upload : group.sub_upload_bytes,
        sub_download_bytes: userInfo?.download !== undefined ? userInfo.download : group.sub_download_bytes,
        sub_total_bytes: userInfo?.total !== undefined ? userInfo.total : group.sub_total_bytes,
        sub_expire_at: userInfo?.expire !== undefined ? userInfo.expire : group.sub_expire_at,
        expiry_notify_date:
          userInfo?.expire && !group.expiry_notify_date
            ? new Date(userInfo.expire).toISOString().slice(0, 10)
            : group.expiry_notify_date,
      });
    });

    if (rotatedKeyIds.length > 0) {
      console.log(
        `[whitelist-sync] group #${groupId} («${group.name}»): ротация параметров у ${rotatedKeyIds.length} ключей → статус проверки сброшен (never)`,
      );
    }

    const updatedGroup = getWhitelistVaultGroup(groupId);
    if (updatedGroup && isSubscriptionTrafficExhausted(updatedGroup)) {
      const usedBytes = (updatedGroup.sub_upload_bytes ?? 0) + (updatedGroup.sub_download_bytes ?? 0);
      const { deletedKeys } = await handleVaultGroupTrafficExhausted({
        vault: "whitelist",
        groupId,
        groupName: updatedGroup.name,
        sourceUrl,
        usedBytes,
        totalBytes: updatedGroup.sub_total_bytes!,
      });
      return {
        added,
        updated,
        deleted: deletedKeys,
        total: 0,
        changed: true,
        group_deleted: true,
        reason: "traffic_exhausted",
      };
    }

    await notifySyncStatusTransition({
      vaultLabel: "Whitelist Vault",
      groupName: group.name,
      sourceUrl,
      prevStatus,
      nextStatus,
    });

    const total = listWhitelistVaultKeys().filter((k) => k.group_id === groupId).length;
    return { added, updated, total, changed };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    updateWhitelistVaultGroup(groupId, {
      last_synced_at: new Date().toISOString(),
      last_sync_status: "fail",
      last_sync_error: errorMsg,
    });
    await notifySyncStatusTransition({
      vaultLabel: "Whitelist Vault",
      groupName: group.name,
      sourceUrl,
      prevStatus,
      nextStatus: "fail",
      errorMsg,
    });
    throw err;
  }
}

export async function notifyAdminsLinkExpiry(opts: {
  name: string;
  url: string;
  date: string;
}): Promise<boolean> {
  const body =
    `⚠️ <b>Ссылка на подписку возможно истекла!</b>\n\n` +
    `Название: <b>${escHtml(opts.name || "—")}</b>\n` +
    `Ссылка: <code>${escHtml(opts.url || "—")}</code>\n` +
    `Дата окончания: <b>${escHtml(opts.date || "—")}</b>\n\n` +
    `Пожалуйста, обновите конфигурацию или ссылку.`;
  return await notifyAdminsHtml(body);
}

export async function checkAndNotifyVaultLinkExpirations(nowTs = Date.now()): Promise<{
  notifiedCount: number;
  items: Array<{ type: "config_group" | "config_key" | "whitelist_group" | "whitelist_key"; id: number; name: string }>;
}> {
  const tz = projectTimezone();
  const today = localYmdInTz(nowTs, tz);
  const { hour } = localHmInTz(nowTs, tz);

  // Requirement: check in 11:00 (i.e. hour >= 11 on the target date)
  if (hour < 11) {
    return { notifiedCount: 0, items: [] };
  }

  const notifiedItems: Array<{ type: "config_group" | "config_key" | "whitelist_group" | "whitelist_key"; id: number; name: string }> = [];
  const nowIso = new Date(nowTs).toISOString();

  // 1. Config Vault Groups
  const configGroups = listConfigVaultGroups();
  const notifiedConfigGroupIds = new Set<number>();
  for (const g of configGroups) {
    if (g.notify_on_expiry && g.expiry_notify_date && !g.expiry_notified_at) {
      if (g.expiry_notify_date <= today) {
        const linkUrl = g.source_url || "—";
        const sent = await notifyAdminsLinkExpiry({
          name: g.name,
          url: linkUrl,
          date: g.expiry_notify_date,
        });
        if (sent) {
          updateConfigVaultGroup(g.id, { expiry_notified_at: nowIso });
          notifiedConfigGroupIds.add(g.id);
          notifiedItems.push({ type: "config_group", id: g.id, name: g.name });
        }
      }
    }
  }

  // 2. Config Vault Keys (keys not in an already notified group)
  const configKeys = listConfigVaultKeys();
  for (const k of configKeys) {
    if (k.notify_on_expiry && k.expiry_notify_date && !k.expiry_notified_at) {
      if (k.group_id && notifiedConfigGroupIds.has(k.group_id)) {
        updateConfigVaultKey(k.id, { expiry_notified_at: nowIso });
        continue;
      }
      if (k.expiry_notify_date <= today) {
        const linkUrl = k.raw_uri || k.masked_uri || "—";
        const sent = await notifyAdminsLinkExpiry({
          name: k.name,
          url: linkUrl,
          date: k.expiry_notify_date,
        });
        if (sent) {
          updateConfigVaultKey(k.id, { expiry_notified_at: nowIso });
          notifiedItems.push({ type: "config_key", id: k.id, name: k.name });
        }
      }
    }
  }

  // 3. Whitelist Vault Groups
  const wlGroups = listWhitelistVaultGroups();
  const notifiedWlGroupIds = new Set<number>();
  for (const g of wlGroups) {
    if (g.notify_on_expiry && g.expiry_notify_date && !g.expiry_notified_at) {
      if (g.expiry_notify_date <= today) {
        const linkUrl = g.source_url || "—";
        const sent = await notifyAdminsLinkExpiry({
          name: g.name,
          url: linkUrl,
          date: g.expiry_notify_date,
        });
        if (sent) {
          updateWhitelistVaultGroup(g.id, { expiry_notified_at: nowIso });
          notifiedWlGroupIds.add(g.id);
          notifiedItems.push({ type: "whitelist_group", id: g.id, name: g.name });
        }
      }
    }
  }

  // 4. Whitelist Vault Keys
  const wlKeys = listWhitelistVaultKeys();
  for (const k of wlKeys) {
    if (k.notify_on_expiry && k.expiry_notify_date && !k.expiry_notified_at) {
      if (k.group_id && notifiedWlGroupIds.has(k.group_id)) {
        updateWhitelistVaultKey(k.id, { expiry_notified_at: nowIso });
        continue;
      }
      if (k.expiry_notify_date <= today) {
        const linkUrl = k.raw_uri || k.masked_uri || "—";
        const sent = await notifyAdminsLinkExpiry({
          name: k.name,
          url: linkUrl,
          date: k.expiry_notify_date,
        });
        if (sent) {
          updateWhitelistVaultKey(k.id, { expiry_notified_at: nowIso });
          notifiedItems.push({ type: "whitelist_key", id: k.id, name: k.name });
        }
      }
    }
  }

  return { notifiedCount: notifiedItems.length, items: notifiedItems };
}

