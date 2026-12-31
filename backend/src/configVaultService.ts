import { projectTimezone } from "./projectTime.js";
import {
  applyConfigVaultCheckResult,
  cascadeConfigForApi,
  configVaultStats,
  effectiveVaultKeyLatency,
  getConfigVaultKey,
  getConfigVaultSettings,
  deleteConfigVaultGroupWithKeys,
  listConfigVaultGroups,
  listConfigVaultKeys,
  saveConfigVaultSettings,
  selectFastestVaultKeyForAutoSpeed,
  setConfigVaultKeyChecking,
  updateConfigVaultKey,
  updateConfigVaultNotifyState,
  vaultKeyForApi,
  viaConfigForApi,
  getGeminiSyncProgress,
} from "./configVaultDb.js";
import {
  getCascadeStatusSummary,
  resolveCascadeBridgeTarget,
  syncCascadeIfEnabled,
  withCascadeSshRetry,
} from "./configVaultCascade.js";
import { probeBridgeCandidatesYouTubeAndTelegram } from "./vault/cascadeBridgeProbes.js";
import { publicBrandName } from "./publicBrand.js";
import {
  extractCountryFlag,
  maskProxyUri,
  parseProxyUri,
  resolveCountryFlag,
  detectCountryCodeFromText,
  detectCountryCodeFromHost,
} from "./configVaultUri.js";
import { getCachedCountryCode, resolveCountryCodeForHost, setCachedCountryCode } from "./configVaultGeminiChecker.js";
import { listServersOrdered, type ServerRow } from "./db.js";
import { getPanelSettings } from "./panelSettings.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";
import { probeVlessEndpoint, type VlessProbeResult } from "./vlessKeyChecker.js";
import {
  CONFIRM_TUNNEL_MIN_TIMEOUT_MS,
  confirmProxyViaTunnel,
  createKazanProbeTunnel,
  isHysteriaShareLink,
  kazanChainSocksTarget,
  probeTcpHostPortViaSocks,
  probeVlessEndpointViaSocks,
  resolveKazanProbeSocks,
  runWithViaConfigTunnel,
  tryRefreshVpnPanelSubscription,
  type ChainSocksTarget,
  type ViaConfigSubscriptionRefreshResult,
  type ViaConfigTunnel,
} from "./configVaultViaConfig.js";
import type { VlessKeyRow } from "./configVaultTypes.js";
import { checkGeminiAccessForKey } from "./configVaultGeminiChecker.js";
import { forgetBotHunterSeen } from "./botHunterStore.js";
import {
  triggerBelowLimitAutoHuntIfNeeded,
  triggerOutageAutoHuntIfEnabled,
} from "./botHunterService.js";

let configVaultCheckAllRunning = false;
let pendingUncheckedRecheck = false;

export type ViaCheckRunProgress = {
  running: boolean;
  total: number;
  done: number;
  success: number;
  failed: number;
  failed_names: string[];
  keys_total: number;
  servers_total: number;
  subscription_refresh: ViaConfigSubscriptionRefreshResult | null;
};

let viaCheckRunProgress: ViaCheckRunProgress | null = null;

export function isConfigVaultCheckAllRunning(): boolean {
  return configVaultCheckAllRunning;
}

export function getViaCheckRunProgress(): ViaCheckRunProgress | null {
  if (!viaCheckRunProgress) return null;
  return {
    ...viaCheckRunProgress,
    failed_names: [...viaCheckRunProgress.failed_names],
    subscription_refresh: viaCheckRunProgress.subscription_refresh
      ? { ...viaCheckRunProgress.subscription_refresh }
      : null,
  };
}

type ServerProbeTarget = {
  label: string;
  host: string;
  port: number;
};

function vlessListenPort(server: ServerRow): number {
  const sub = Math.floor(Number(server.sub_port) || 0);
  if (sub >= 1 && sub <= 65535) return sub;
  const vless = Math.floor(Number(server.vless_port) || 0);
  return vless >= 1 && vless <= 65535 ? vless : 0;
}

/** Цели пинга: VLESS + HY2/Trojan, если развёрнуты. */
export function collectPanelServerProbeTargets(servers: ServerRow[] = listServersOrdered()): ServerProbeTarget[] {
  const out: ServerProbeTarget[] = [];
  for (const s of servers) {
    const host = String(s.host ?? "").trim();
    if (!host) continue;
    const name = String(s.name || host).trim() || host;
    if (s.vless_deployed === 1) {
      const port = vlessListenPort(s);
      if (port) out.push({ label: `${name} · VLESS`, host, port });
    }
    if (s.hysteria2_deployed === 1) {
      const raw = Math.floor(Number(s.hysteria2_port) || 0);
      const port = raw >= 1024 && raw <= 65535 ? raw : 36712;
      out.push({ label: `${name} · HY2`, host, port });
    }
  }
  return out;
}

function bumpViaCheckProgress(label: string, status: VlessProbeResult["status"]) {
  if (!viaCheckRunProgress) return;
  viaCheckRunProgress.done += 1;
  if (status === "available") {
    viaCheckRunProgress.success += 1;
  } else {
    viaCheckRunProgress.failed += 1;
    viaCheckRunProgress.failed_names.push(label);
  }
}

function formatProjectDatetime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ru-RU", { timeZone: projectTimezone() });
  } catch {
    return iso;
  }
}

export function telegramConfiguredForVault(): boolean {
  return Boolean(getTelegramBotToken() && getTelegramAdminIds().length > 0);
}

function notifyCooldownOk(lastNotifyAt: string | null, cooldownMin: number): boolean {
  if (!lastNotifyAt) return true;
  const last = Date.parse(lastNotifyAt);
  if (!Number.isFinite(last)) return true;
  return Date.now() - last >= cooldownMin * 60000;
}

async function notifyAdminsHtml(body: string): Promise<boolean> {
  if (!getTelegramBotToken()) {
    console.warn("[config-vault] Telegram bot token не настроен");
    return false;
  }
  const ids = getTelegramAdminIds();
  if (ids.length === 0) {
    console.warn("[config-vault] Telegram admin IDs не настроены");
    return false;
  }
  let ok = false;
  for (const chatId of ids) {
    try {
      await sendTelegramHtml(chatId, body);
      ok = true;
    } catch (e) {
      console.error(
        "[config-vault] telegram notify failed:",
        e instanceof Error ? e.message : e,
        "chatId=",
        chatId,
      );
    }
  }
  return ok;
}

function shouldUseViaConfig(): boolean {
  const s = getConfigVaultSettings();
  return s.via_config.check_only_via === true && Boolean(String(s.via_config.raw ?? "").trim());
}

function isKazanProbeConfigured(): boolean {
  return Boolean(resolveKazanProbeSocks().host);
}

function shouldUseRuProbeForKeyCheck(settings = getConfigVaultSettings()): boolean {
  return (
    Boolean(settings.check_via_ru_server) ||
    (Boolean(settings.auto_fastest_enabled) && isKazanProbeConfigured())
  );
}

async function applyProbeAndNotify(
  keyBefore: VlessKeyRow,
  probe: VlessProbeResult,
  triggeredBy: "manual" | "auto",
  opts?: { gemini_available?: boolean; country_code?: string | null },
): Promise<{ key: Record<string, unknown>; check: unknown }> {
  const settingsAll = getConfigVaultSettings();
  let notification_sent = false;
  const prev_status = keyBefore.last_check_status;
  const keyId = keyBefore.id;

  const notifyUnavailable =
    settingsAll.notify_on_unavailable &&
    keyBefore.notify_on_fail &&
    probe.status === "unavailable" &&
    prev_status !== "unavailable" &&
    notifyCooldownOk(keyBefore.last_notify_at, settingsAll.notify_cooldown_minutes);

  const notifyRecovery =
    settingsAll.notify_on_recovery &&
    keyBefore.notify_on_fail &&
    probe.status === "available" &&
    prev_status === "unavailable" &&
    notifyCooldownOk(keyBefore.last_notify_at, settingsAll.notify_cooldown_minutes);

  const checkedAt = new Date().toISOString();
  if (notifyUnavailable) {
    const masked = maskProxyUri(keyBefore.raw_uri);
    const body =
      `⚠️ <b>VLESS-ключ стал недоступен</b>\n\n` +
      `Название: <b>${keyBefore.name}</b>\n` +
      `Ключ: <code>${masked}</code>\n` +
      `Проверка: 0/${probe.attempts_total} успешных попыток\n` +
      `Ошибка: ${probe.last_error ?? "—"}\n` +
      `Время: ${formatProjectDatetime(checkedAt)}\n\n` +
      `Проверьте сервер или уберите ключ из подписок.`;
    notification_sent = await notifyAdminsHtml(body);
    updateConfigVaultNotifyState(keyId, {
      last_notified_status: "unavailable",
      last_notify_at: new Date().toISOString(),
    });
  } else if (notifyRecovery) {
    const masked = maskProxyUri(keyBefore.raw_uri);
    const body =
      `✅ <b>VLESS-ключ снова доступен</b>\n\n` +
      `Название: <b>${keyBefore.name}</b>\n` +
      `Ключ: <code>${masked}</code>\n` +
      `Проверка: ${probe.attempts_success}/${probe.attempts_total}\n` +
      `Средняя задержка: ${probe.avg_latency_ms ?? "—"} мс\n` +
      `Время: ${formatProjectDatetime(checkedAt)}`;
    notification_sent = await notifyAdminsHtml(body);
    updateConfigVaultNotifyState(keyId, {
      last_notified_status: "available",
      last_notify_at: new Date().toISOString(),
    });
  }

  const errLower = (probe.last_error || "").toLowerCase();
  const probeSocksCfg = resolveKazanProbeSocks();
  const isProbeServerDown = Boolean(
    (errLower.includes("ру-сервер недоступен") || errLower.includes("ру-зонд недоступен")) &&
    (errLower.includes("econnrefused") ||
      errLower.includes("таймаут ответа socks") ||
      errLower.includes("host unreachable") ||
      (probeSocksCfg.port > 0 && errLower.includes(String(probeSocksCfg.port))))
  );
  const autoManageSubs =
    settingsAll.exclude_unavailable_keys !== false ||
    Boolean(settingsAll.ru_server_auto_manage_subs);

  const { key, check } = applyConfigVaultCheckResult(keyId, {
    status: probe.status,
    status_before_check: keyBefore.last_check_status,
    attempts_total: probe.attempts_total,
    attempts_success: probe.attempts_success,
    attempts_failed: probe.attempts_failed,
    avg_latency_ms: probe.avg_latency_ms,
    min_latency_ms: probe.min_latency_ms,
    max_latency_ms: probe.max_latency_ms,
    error_message: probe.last_error,
    triggered_by: triggeredBy,
    notification_sent,
    auto_manage_subs: autoManageSubs,
    is_probe_down: isProbeServerDown,
    gemini_available: opts?.gemini_available,
    country_code: opts?.country_code,
  });

  if (autoManageSubs) {
    const isUnhealthy = probe.status === "unavailable" || probe.status === "unstable";
    if (isUnhealthy && !isProbeServerDown && keyBefore.added_to_subscriptions) {
      console.log(
        `[config-vault] Key #${keyId} («${keyBefore.name}») ${probe.status} -> removed from subscriptions`,
      );
    } else if (probe.status === "available" && !keyBefore.added_to_subscriptions && keyBefore.auto_removed_from_subs) {
      console.log(
        `[config-vault] Key #${keyId} («${keyBefore.name}») restored -> returned to subscriptions`,
      );
    }
  }

  const maskSecrets = getPanelSettings().security.maskSecrets;
  return {
    key: vaultKeyForApi(key, !maskSecrets),
    check,
  };
}

async function probeKey(
  key: VlessKeyRow,
  tunnel: ViaConfigTunnel | null,
): Promise<VlessProbeResult> {
  const settings = getConfigVaultSettings();
  const emulation = settings.ru_server_client_emulation || "happ";
  if (tunnel) {
    return probeVlessEndpointViaSocks(
      key.raw_uri,
      tunnel.socksHost,
      tunnel.socksPort,
      settings.attempts_per_check,
      settings.attempt_timeout_sec,
      tunnel.auth,
      {
        emulateClient: emulation,
        testUrl: settings.test_url,
        strictRu: Boolean(settings.check_via_ru_server),
      },
    );
  }
  if (shouldUseRuProbeForKeyCheck(settings)) {
    try {
      const t = createKazanProbeTunnel();
      return await probeVlessEndpointViaSocks(
        key.raw_uri,
        t.socksHost,
        t.socksPort,
        settings.attempts_per_check,
        settings.attempt_timeout_sec,
        t.auth,
        {
          emulateClient: emulation,
          testUrl: settings.test_url,
          strictRu: Boolean(settings.check_via_ru_server),
        },
      );
    } catch (e) {
      console.error("[config-vault] RU-SERVER probe unavailable:", e instanceof Error ? e.message : e);
      return {
        attempts_total: settings.attempts_per_check,
        attempts_success: 0,
        attempts_failed: settings.attempts_per_check,
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        last_error: `РУ-сервер недоступен: ${e instanceof Error ? e.message : String(e)}`,
        status: "unavailable",
      };
    }
  }
  return probeVlessEndpoint(
    key.raw_uri,
    settings.attempts_per_check,
    settings.attempt_timeout_sec,
    settings.test_url,
  );
}

export async function runConfigVaultCheckForKey(
  keyId: number,
  triggeredBy: "manual" | "auto",
  opts?: { tunnel?: ViaConfigTunnel | null; forceVia?: boolean },
): Promise<{ key: Record<string, unknown>; check: unknown }> {
  const settings = getConfigVaultSettings();
  const keyBefore = getConfigVaultKey(keyId);
  if (!keyBefore) throw new Error("Ключ не найден");
  if (!keyBefore.active && triggeredBy === "auto") {
    throw new Error("Ключ отключён");
  }

  // Восстановление флага страны в имени ключа, если в нём знаки вопросов "??" или нет флага
  if (/^[\s?？]+/.test(keyBefore.name) || !extractCountryFlag(keyBefore.name)) {
    const parsed = parseProxyUri(keyBefore.raw_uri);
    const hostOrIp = parsed?.address ?? keyBefore.parsed_address ?? "";
    const flag =
      extractCountryFlag(keyBefore.name) ||
      extractCountryFlag(keyBefore.original_name ?? "") ||
      resolveCountryFlag(keyBefore.original_name ?? "", hostOrIp) ||
      resolveCountryFlag(keyBefore.name, hostOrIp) ||
      "🇪🇺";
    const cleanBody = keyBefore.name
      .replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "")
      .replace(/^[\s?？]+/, "")
      .trim();
    const repairedName = `${flag} ${cleanBody || publicBrandName("VPN")}`;
    updateConfigVaultKey(keyBefore.id, { name: repairedName });
    keyBefore.name = repairedName;
  }

  setConfigVaultKeyChecking(keyId);

  const isHy2 = isHysteriaShareLink(keyBefore.raw_uri);
  const useVia = opts?.forceVia === true || (opts?.tunnel != null) || shouldUseViaConfig();
  let probe: VlessProbeResult;

  if (isHy2) {
    const parsedHy2 = parseProxyUri(keyBefore.raw_uri);
    if (!parsedHy2) {
      probe = {
        attempts_total: 1,
        attempts_success: 0,
        attempts_failed: 1,
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        last_error: "Некорректная ссылка (vless://, trojan:// или hysteria2://)",
        status: "unavailable",
      };
    } else {
      // Hysteria2 работает поверх UDP/QUIC — пропускаем TCP/SOCKS5 pre-check
      // и сразу подтверждаем через hysteria-клиент в confirmProxyViaTunnel.
      probe = {
        attempts_total: 1,
        attempts_success: 1,
        attempts_failed: 0,
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        last_error: null,
        status: "available",
      };
    }
  } else if (opts?.tunnel) {
    probe = await probeKey(keyBefore, opts.tunnel);
  } else if (useVia) {
    const raw = String(settings.via_config.raw ?? "").trim();
    if (!raw) throw new Error("Сторонний конфиг не задан");
    probe = await runWithViaConfigTunnel(raw, async (tunnel) => probeKey(keyBefore, tunnel));
  } else {
    probe = await probeKey(keyBefore, null);
  }

  // Reachability (TCP/TLS) недостаточна: Reality отвечает decoy, порт может быть открыт
  // при мёртвом UUID. В подписку — только если Xray реально проксирует test_url.
  // Подтверждение идёт тем же путём, что и проба: через via-туннель или цепочкой через
  // казанский зонд — «доступен» должен значить «работает из РФ», а не «доступен с панели».
  if (probe.status === "available" || probe.status === "unstable") {
    const chainSocks: ChainSocksTarget | undefined = opts?.tunnel
      ? {
          host: opts.tunnel.socksHost,
          port: opts.tunnel.socksPort,
          ...(opts.tunnel.auth ? { user: opts.tunnel.auth.user, pass: opts.tunnel.auth.pass } : {}),
        }
      : shouldUseRuProbeForKeyCheck(settings)
        ? kazanChainSocksTarget()
        : undefined;
    const tunnelConfirm = await confirmProxyViaTunnel(
      keyBefore.raw_uri,
      settings.test_url,
      Math.max(CONFIRM_TUNNEL_MIN_TIMEOUT_MS, (settings.attempt_timeout_sec || 8) * 1000),
      { chainSocks },
    );
    if (tunnelConfirm.skipped && isHy2) {
      probe = {
        attempts_total: Math.max(1, probe.attempts_total),
        attempts_success: 0,
        attempts_failed: Math.max(1, probe.attempts_total),
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        last_error:
          tunnelConfirm.error ||
          "Проверка Hysteria2 недоступна: на сервере панели отсутствует бинарь hysteria",
        status: "unavailable",
      };
    } else if (!tunnelConfirm.skipped) {
      if (!tunnelConfirm.ok) {
        probe = {
          attempts_total: Math.max(1, probe.attempts_total),
          attempts_success: 0,
          attempts_failed: Math.max(1, probe.attempts_total),
          avg_latency_ms: null,
          min_latency_ms: null,
          max_latency_ms: null,
          last_error: tunnelConfirm.error || "Прокси не пропускает трафик (проверка туннеля через Xray)",
          status: "unavailable",
        };
      } else {
        const lat = Math.max(1, Math.floor(tunnelConfirm.latencyMs));
        probe = {
          attempts_total: Math.max(1, probe.attempts_total),
          attempts_success: Math.max(1, probe.attempts_success || 1),
          attempts_failed: 0,
          avg_latency_ms: lat,
          min_latency_ms: lat,
          max_latency_ms: lat,
          last_error: null,
          status: "available",
        };
      }
    }
  }

  let geminiAvailable = false;
  if (probe.status === "available") {
    geminiAvailable = await checkGeminiAccessForKey(keyBefore, { timeoutMs: 5000 });
  }

  let countryCode = keyBefore.country_code;
  const parsedAddr = keyBefore.parsed_address ?? "";
  if (!countryCode) {
    countryCode =
      detectCountryCodeFromText(keyBefore.name) ||
      detectCountryCodeFromText(keyBefore.original_name ?? "") ||
      detectCountryCodeFromHost(parsedAddr) ||
      getCachedCountryCode(parsedAddr) ||
      null;
    if (!countryCode && parsedAddr && !process.env.VITEST) {
      try {
        countryCode = await resolveCountryCodeForHost(parsedAddr);
        if (countryCode) {
          setCachedCountryCode(parsedAddr, countryCode);
        }
      } catch {
        /* ignore */
      }
    }
  }

  return applyProbeAndNotify(keyBefore, probe, triggeredBy, {
    gemini_available: geminiAvailable,
    country_code: countryCode,
  });
}

export function startConfigVaultCheckAllBackground(
  triggeredBy: "manual" | "auto",
  opts?: { forceRu?: boolean },
): { total: number; already_running: boolean } {
  const activeKeys = listConfigVaultKeys().filter((k) => k.active);
  const total = activeKeys.length;
  if (configVaultCheckAllRunning) return { total, already_running: true };
  configVaultCheckAllRunning = true;
  // Не ставим всем ключам «checking» перед стартом: подписки отдают только available,
  // и глобальный checking на время проверки опустошал бы подписки всех пользователей.
  // Статус checking ставится точечно, когда проверка ключа реально началась.
  void runConfigVaultCheckAll(triggeredBy, { lockHeld: true, forceRu: opts?.forceRu }).finally(() => {
    configVaultCheckAllRunning = false;
  });
  return { total, already_running: false };
}


/**
 * Авто-очистка: если у группы, созданной бот-хантером («Тест @bot»),
 * ВСЕ ключи перешли в unavailable — подписка мертва, удаляем её из хранилища.
 */
async function sweepDeadHunterSubscriptions(): Promise<void> {
  try {
    const hunterGroups = listConfigVaultGroups().filter((g) => /^Тест @/i.test(g.name));
    if (hunterGroups.length === 0) return;
    const keys = listConfigVaultKeys();
    for (const g of hunterGroups) {
      const gKeys = keys.filter((k) => k.group_id === g.id);
      if (gKeys.length === 0) continue;
      const allChecked = gKeys.every((k) => Boolean(k.last_check_at));
      if (!allChecked) continue;
      const allDead = gKeys.every((k) => k.last_check_status === "unavailable");
      if (!allDead) continue;
      const res = deleteConfigVaultGroupWithKeys(g.id);
      const botMatch = /^Тест @([A-Za-z0-9_]+)/i.exec(g.name);
      if (botMatch) forgetBotHunterSeen(botMatch[1]!);
      console.log(
        `[config-vault] hunter group #${g.id} «${g.name}» — все ${gKeys.length} ключей мертвы, удалено (${res.deleted_keys} keys)`,
      );
      await notifyAdminsHtml(
        `🗑 <b>Подписка от бота удалена из хранилища</b>\n\n` +
          `Группа: <b>${g.name}</b>\n` +
          `Все ${gKeys.length} сервера перестали работать — группа и ключи удалены автоматически.`,
      );
    }
  } catch (e) {
    console.error("[config-vault] sweepDeadHunterSubscriptions failed:", e);
  }
}

function isRuProbeDownError(err: string | null | undefined): boolean {
  const lower = String(err ?? "").toLowerCase();
  return lower.includes("ру-сервер недоступен") || lower.includes("ру-зонд недоступен");
}

function allCheckedFailedDueToRuProbeDown(checkedKeyIds: number[]): boolean {
  if (checkedKeyIds.length === 0) return false;
  const checkedSet = new Set(checkedKeyIds);
  const checkedRows = listConfigVaultKeys().filter((k) => checkedSet.has(k.id));
  return (
    checkedRows.length > 0 &&
    checkedRows.every((k) => isRuProbeDownError(k.last_error))
  );
}

/**
 * Если после проверки конфигов включена защита минимального лимита и доступных конфигов < fastest_limit,
 * либо не осталось ни одного доступного конфига (и проблема не в падении РФ-зонда),
 * запускает автопоиск триалов с автодобавлением.
 */
function maybeTriggerOutageAutoHuntAfterVaultCheck(
  checkedKeyIds: number[],
  probeDownBeforeSweep: boolean,
): void {
  if (checkedKeyIds.length === 0 || probeDownBeforeSweep) return;
  const belowLimitRes = triggerBelowLimitAutoHuntIfNeeded();
  if (belowLimitRes.triggered || belowLimitRes.reason === "already_running") return;

  const activeKeys = listConfigVaultKeys().filter((k) => k.active);
  const hasAvailable = activeKeys.some((k) => k.last_check_status === "available");
  const hasUnchecked = activeKeys.some(
    (k) => k.last_check_status === "never" || k.last_check_status === "checking",
  );
  if (!hasAvailable && !hasUnchecked) {
    triggerOutageAutoHuntIfEnabled("all_configs_unavailable");
  }
}

async function probeVaultKeysViaCascadeBridge(
  keys: VlessKeyRow[],
  triggeredBy: "manual" | "auto",
): Promise<number[] | null> {
  const settings = getConfigVaultSettings();
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return null;
  const candidates = keys.filter(
    (k) => k.active && !k.whitelist_only && Boolean(k.raw_uri?.trim() && parseProxyUri(k.raw_uri.trim())),
  );
  if (candidates.length === 0) return [];
  try {
    const latenciesByKeyId = new Map<number, number>();
    await withCascadeSshRetry(
      target.sshConfig,
      async (conn) => {
        for (let i = 0; i < candidates.length; i += 32) {
          const chunk = candidates.slice(i, i + 32);
          const res = await probeBridgeCandidatesYouTubeAndTelegram(conn, chunk, chunk.length, (msg) => {
            console.log(`[auto-speed] ${msg}`);
          });
          for (const [kid, lat] of res.latenciesByKeyId.entries()) {
            latenciesByKeyId.set(kid, lat);
          }
        }
      },
      (msg) => console.log(`[auto-speed] ${msg}`),
    );
    const probedIds: number[] = [];
    for (const k of candidates) {
      const lat = latenciesByKeyId.get(k.id);
      const probe: VlessProbeResult =
        lat != null
          ? {
              attempts_total: 1,
              attempts_success: 1,
              attempts_failed: 0,
              avg_latency_ms: lat,
              min_latency_ms: lat,
              max_latency_ms: lat,
              last_error: null,
              status: "available",
            }
          : {
              attempts_total: 1,
              attempts_success: 0,
              attempts_failed: 1,
              avg_latency_ms: null,
              min_latency_ms: null,
              max_latency_ms: null,
              last_error: "РУ-мост: узел не прошёл проверку YouTube + Telegram",
              status: "unavailable",
            };
      const freshKey = getConfigVaultKey(k.id) ?? k;
      await applyProbeAndNotify(freshKey, probe, triggeredBy);
      probedIds.push(k.id);
    }
    return probedIds;
  } catch (e) {
    console.warn(
      "[auto-speed] RU cascade bridge probe unavailable, falling back:",
      e instanceof Error ? e.message : e,
    );
    return null;
  }
}

async function runConfigVaultCheckKeys(
  keys: VlessKeyRow[],
  triggeredBy: "manual" | "auto",
  opts?: { updateLastAutoRun?: boolean; lockHeld?: boolean; forceRu?: boolean },
): Promise<number> {
  if (!opts?.lockHeld) {
    if (configVaultCheckAllRunning) return 0;
    configVaultCheckAllRunning = true;
  }
  try {
    if (keys.length === 0) {
      if (opts?.updateLastAutoRun) {
        saveConfigVaultSettings({ last_auto_run_at: new Date().toISOString() });
      }
      return 0;
    }
    let done = 0;
    const checkedKeyIds: number[] = [];

    const runBatch = async (
      tunnel: ViaConfigTunnel | null,
      targetKeys: VlessKeyRow[] = keys,
    ) => {
      const concurrency = 4;
      const processBatch = async (batch: VlessKeyRow[]) => {
        if (batch.length === 0) return;
        let idx = 0;
        const workers = Array.from({ length: Math.min(concurrency, batch.length) }, async () => {
          while (idx < batch.length) {
            const k = batch[idx++];
            if (!k) break;
            try {
              await runConfigVaultCheckForKey(k.id, triggeredBy, { tunnel });
              done += 1;
              checkedKeyIds.push(k.id);
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              if (msg !== "Ключ не найден") {
                console.error("[config-vault] check key", k.id, msg);
              }
            }
          }
        });
        await Promise.all(workers);
      };

      await processBatch(targetKeys);
      // Если во время проверки сработала синхронизация и появились/ротировались never-ключи —
      // сразу допроверяем их в этом же проходе, не оставляя провала в подписках.
      for (let round = 0; round < 2 && pendingUncheckedRecheck; round++) {
        pendingUncheckedRecheck = false;
        const extraNever = listConfigVaultKeys().filter(
          (k) => k.active && k.last_check_status === "never",
        );
        if (extraNever.length === 0) break;
        await processBatch(extraNever);
      }
    };

    const currentSettings = getConfigVaultSettings();
    const forceRu = opts?.forceRu === true;
    const useKazan = shouldUseRuProbeForKeyCheck(currentSettings) || (forceRu && isKazanProbeConfigured());
    const hasCascadeBridge = Boolean(resolveCascadeBridgeTarget(currentSettings.cascade));
    const useCascadeBridge =
      (Boolean(currentSettings.auto_fastest_enabled) || forceRu) && hasCascadeBridge;

    if (!forceRu && shouldUseViaConfig()) {
      const raw = String(currentSettings.via_config.raw ?? "").trim();
      await runWithViaConfigTunnel(raw, async (tunnel) => runBatch(tunnel));
    } else if (useKazan) {
      try {
        await runBatch(createKazanProbeTunnel());
      } catch (e) {
        console.error(
          "[config-vault] RU-SERVER probe unavailable:",
          e instanceof Error ? e.message : e,
        );
        await runBatch(null);
      }
      // Если казанский SOCKS5 временно недоступен, а check_via_ru_server выключен,
      // но настроен РУ-мост каскада — пробуем замерить с РУ-моста каскада.
      if (!currentSettings.check_via_ru_server && useCascadeBridge && allCheckedFailedDueToRuProbeDown(checkedKeyIds)) {
        const bridgeIds = await probeVaultKeysViaCascadeBridge(keys, triggeredBy);
        if (bridgeIds && bridgeIds.length > 0) {
          done = bridgeIds.length;
          checkedKeyIds.length = 0;
          checkedKeyIds.push(...bridgeIds);
        }
      }
    } else if (useCascadeBridge) {
      const probedIds = await probeVaultKeysViaCascadeBridge(keys, triggeredBy);
      if (probedIds) {
        done = probedIds.length;
        checkedKeyIds.push(...probedIds);
        const probedSet = new Set(probedIds);
        const remaining = keys.filter((k) => !probedSet.has(k.id));
        if (remaining.length > 0) {
          await runBatch(null, remaining);
        }
      } else {
        await runBatch(null);
      }
    } else {
      await runBatch(null);
    }

    if (opts?.updateLastAutoRun) {
      saveConfigVaultSettings({ last_auto_run_at: new Date().toISOString() });
    }
    const probeDownBeforeSweep = allCheckedFailedDueToRuProbeDown(checkedKeyIds);
    if (!probeDownBeforeSweep) {
      await sweepDeadHunterSubscriptions();
    }
    maybeTriggerOutageAutoHuntAfterVaultCheck(checkedKeyIds, probeDownBeforeSweep);
    if (!probeDownBeforeSweep) {
      void syncCascadeIfEnabled();
    }
    return done;
  } finally {
    if (!opts?.lockHeld) {
      configVaultCheckAllRunning = false;
    }
  }
}

export async function runConfigVaultCheckAll(
  triggeredBy: "manual" | "auto",
  opts?: { lockHeld?: boolean; forceRu?: boolean },
): Promise<number> {
  const keys = listConfigVaultKeys().filter((k) => k.active);
  return runConfigVaultCheckKeys(keys, triggeredBy, {
    updateLastAutoRun: triggeredBy === "auto",
    lockHeld: opts?.lockHeld,
    forceRu: opts?.forceRu,
  });
}

/** Точечная допроверка непроверенных (never) активных ключей после синхронизации или ротации. */
export async function runConfigVaultCheckUnchecked(triggeredBy: "manual" | "auto" = "auto"): Promise<number> {
  if (configVaultCheckAllRunning) {
    pendingUncheckedRecheck = true;
    return 0;
  }
  pendingUncheckedRecheck = false;
  const keys = listConfigVaultKeys().filter((k) => k.active && k.last_check_status === "never");
  if (keys.length === 0) return 0;
  return runConfigVaultCheckKeys(keys, triggeredBy, { updateLastAutoRun: false });
}

/**
 * Ручная проверка всех ключей через сторонний конфиг (даже если check_only_via выкл).
 * При check_servers — дополнительно пинг VLESS/HY2/Trojan серверов панели.
 * Обновление подписки (через настроенный tg id) — через SOCKS того же туннеля, до проверки ключей.
 */
export async function startConfigVaultCheckAllViaConfigBackground(): Promise<{
  total: number;
  already_running: boolean;
  subscription_refresh: ViaConfigSubscriptionRefreshResult | null;
  servers_targets: number;
  keys_total: number;
}> {
  const keys = listConfigVaultKeys().filter((k) => k.active);
  const settings = getConfigVaultSettings();
  const raw = String(settings.via_config.raw ?? "").trim();
  if (!raw) throw new Error("Сначала сохраните сторонний конфиг");
  const serverTargets =
    settings.via_config.check_servers === true ? collectPanelServerProbeTargets() : [];
  const total = keys.length + serverTargets.length;
  const doSubRefresh = settings.via_config.try_refresh_subscription === true;
  if (configVaultCheckAllRunning) {
    return {
      total: viaCheckRunProgress?.total ?? total,
      already_running: true,
      subscription_refresh: viaCheckRunProgress?.subscription_refresh ?? null,
      servers_targets: serverTargets.length,
      keys_total: keys.length,
    };
  }

  configVaultCheckAllRunning = true;
  viaCheckRunProgress = {
    running: true,
    total,
    done: 0,
    success: 0,
    failed: 0,
    failed_names: [],
    keys_total: keys.length,
    servers_total: serverTargets.length,
    subscription_refresh: null,
  };

  let swept = false;
  let probeDownBeforeSweep = false;

  void runWithViaConfigTunnel(raw, async (tunnel) => {
    if (doSubRefresh && viaCheckRunProgress) {
      viaCheckRunProgress.subscription_refresh = await tryRefreshVpnPanelSubscription(
        tunnel,
        settings.via_config.subscription_refresh_tg_id,
      );
    }
    const concurrency = 4;
    let kIdx = 0;
    const checkedKeyIds: number[] = [];
    const keyWorkers = Array.from({ length: Math.min(concurrency, keys.length) }, async () => {
      while (kIdx < keys.length) {
        const k = keys[kIdx++];
        if (!k) break;
        try {
          const result = await runConfigVaultCheckForKey(k.id, "manual", { tunnel, forceVia: true });
          checkedKeyIds.push(k.id);
          const status = String((result.key as { last_check_status?: string }).last_check_status ?? "");
          bumpViaCheckProgress(
            k.name,
            status === "available" || status === "unstable" || status === "unavailable"
              ? status
              : "unavailable",
          );
        } catch (e) {
          console.error("[config-vault] via-check key", k.id, e instanceof Error ? e.message : e);
          bumpViaCheckProgress(k.name, "unavailable");
        }
      }
    });
    await Promise.all(keyWorkers);

    probeDownBeforeSweep = allCheckedFailedDueToRuProbeDown(checkedKeyIds);
    if (!probeDownBeforeSweep) {
      await sweepDeadHunterSubscriptions();
      swept = true;
    }
    maybeTriggerOutageAutoHuntAfterVaultCheck(checkedKeyIds, probeDownBeforeSweep);

    let sIdx = 0;
    const serverWorkers = Array.from({ length: Math.min(concurrency, serverTargets.length) }, async () => {
      while (sIdx < serverTargets.length) {
        const t = serverTargets[sIdx++];
        if (!t) break;
        try {
          const probe = await probeTcpHostPortViaSocks(
            t.host,
            t.port,
            tunnel.socksHost,
            tunnel.socksPort,
            settings.attempts_per_check,
            settings.attempt_timeout_sec,
          );
          bumpViaCheckProgress(t.label, probe.status);
          if (probe.status !== "available") {
            console.warn(
              `[config-vault] via-check server ${t.label} ${t.host}:${t.port} → ${probe.status}`,
              probe.last_error ?? "",
            );
          }
        } catch (e) {
          console.error("[config-vault] via-check server", t.label, e instanceof Error ? e.message : e);
          bumpViaCheckProgress(t.label, "unavailable");
        }
      }
    });
    await Promise.all(serverWorkers);
  })
    .catch((e) => {
      console.error("[config-vault] check-all-via-config", e instanceof Error ? e.message : e);
      if (doSubRefresh && viaCheckRunProgress && !viaCheckRunProgress.subscription_refresh) {
        viaCheckRunProgress.subscription_refresh = {
          ok: false,
          status_code: null,
          error: e instanceof Error ? e.message : String(e),
          user_found: false,
          url: null,
          via_tunnel: true,
        };
      }
    })
    .finally(() => {
      if (viaCheckRunProgress) viaCheckRunProgress.running = false;
      configVaultCheckAllRunning = false;
      if (!swept && !probeDownBeforeSweep) {
        void sweepDeadHunterSubscriptions();
      }
    });

  return {
    total,
    already_running: false,
    subscription_refresh: null,
    servers_targets: serverTargets.length,
    keys_total: keys.length,
  };
}

export function getAutoSpeedStatusSummary(
  settings = getConfigVaultSettings(),
  keys = listConfigVaultKeys(),
) {
  const enabled = settings.auto_fastest_enabled === true;
  const fastest = enabled ? selectFastestVaultKeyForAutoSpeed(keys, settings) : null;
  const candidate =
    fastest ??
    selectFastestVaultKeyForAutoSpeed(keys, { ...settings, auto_fastest_enabled: true });
  const probeSource = isKazanProbeConfigured()
    ? "kazan_socks5"
    : resolveCascadeBridgeTarget(settings.cascade)
      ? "cascade_bridge"
      : "direct";
  return {
    enabled,
    key_id: fastest?.id ?? null,
    key_name: fastest?.name ?? null,
    latency_ms: fastest ? effectiveVaultKeyLatency(fastest) : null,
    checked_at: fastest?.last_check_at ?? null,
    candidate_key_id: candidate?.id ?? null,
    candidate_key_name: candidate?.name ?? null,
    candidate_latency_ms: candidate ? effectiveVaultKeyLatency(candidate) : null,
    probe_source: probeSource,
  };
}

export async function runAutoSpeedRuProbe(
  triggeredBy: "manual" | "auto" = "manual",
): Promise<{ checked: number; auto_speed_status: ReturnType<typeof getAutoSpeedStatusSummary> }> {
  const checked = await runConfigVaultCheckAll(triggeredBy, { forceRu: true });
  return {
    checked,
    auto_speed_status: getAutoSpeedStatusSummary(),
  };
}

export function startAutoSpeedRuProbeBackground(): { started: boolean; already_running: boolean } {
  if (configVaultCheckAllRunning) return { started: false, already_running: true };
  startConfigVaultCheckAllBackground("auto", { forceRu: true });
  return { started: true, already_running: false };
}

export function getConfigVaultOverview(
  preloadedKeys?: ReturnType<typeof listConfigVaultKeys>,
  preloadedSettings?: ReturnType<typeof getConfigVaultSettings>,
) {
  const settings = preloadedSettings ?? getConfigVaultSettings();
  const { via_config, cascade, ...rest } = settings;
  const keys = preloadedKeys ?? listConfigVaultKeys();
  return {
    stats: configVaultStats(),
    telegram_configured: telegramConfiguredForVault(),
    settings: {
      ...rest,
      via_config: viaConfigForApi(via_config, false),
      cascade: cascadeConfigForApi(cascade),
    },
    cascade_status: getCascadeStatusSummary(settings, keys),
    auto_speed_status: getAutoSpeedStatusSummary(settings, keys),
    via_check_run: getViaCheckRunProgress(),
    check_all_running: configVaultCheckAllRunning,
    gemini_sync: getGeminiSyncProgress(),
  };
}
