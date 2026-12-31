import type {
  ConfigVaultGroupRow,
  ConfigVaultSettings,
  ConfigVaultSubscriptionMode,
  VlessCheckStatus,
  VlessKeyRow,
} from "../configVaultTypes.js";
import {
  applyUserRemarkToProxyUri,
  defaultNameFromUri,
  detectCountryCodeFromHost,
  detectCountryCodeFromText,
  extractCountryFlag,
  maskProxyUri,
  parseProxyUri,
  resolveCountryFlag,
  setProxyUriRemark,
} from "../configVaultUri.js";
import type { UserRow } from "../db.js";
import { formatSubscriptionNodeName } from "../subscriptionNodeName.js";
import { publicBrandName } from "../publicBrand.js";
import { getCachedCountryCode, isLocationBlockedByGemini } from "../configVaultGeminiChecker.js";
import { normalizeUserIds, usersCountLabel } from "./configVaultNormalizers.js";
import { getVaultRevision, readVault } from "./configVaultStore.js";

export const AUTO_SPEED_DISPLAY_LABEL = process.env.FASTEST_NODE_LABEL?.trim().slice(0, 80) || "🇪🇺 ⚡ AUTO-SPEED";

export function getCascadeOnlyGroupIds(groups?: ConfigVaultGroupRow[]): Set<number> {
  const list = groups ?? readVault().groups;
  const ids = new Set<number>();
  for (const g of list) {
    if (g.cascade_only === true) ids.add(g.id);
  }
  return ids;
}

export function isKeyInCascadeOnlyGroup(
  k: Pick<VlessKeyRow, "group_id">,
  cascadeOnlyGroupIds?: Set<number>,
): boolean {
  if (k.group_id == null) return false;
  const ids = cascadeOnlyGroupIds ?? getCascadeOnlyGroupIds();
  return ids.has(k.group_id);
}

export const isAiKey = (k: VlessKeyRow) => Boolean(k.gemini_available || k.name?.includes("+AI"));

function isRuVaultKey(k: VlessKeyRow): boolean {
  const cc = String(k.country_code ?? "").trim().toUpperCase();
  if (cc === "RU") return true;
  const nm = String(k.name ?? "").trim();
  return nm.startsWith("🇷🇺");
}

export function compareVaultKeysBySpeed(a: VlessKeyRow, b: VlessKeyRow): number {
  // ХАРДКОД: Все сервера +AI отображаются первыми по умолчанию
  const aAi = isAiKey(a);
  const bAi = isAiKey(b);
  if (aAi !== bAi) {
    return aAi ? -1 : 1;
  }

  const rankA = vaultStatusRank(a.last_check_status);
  const rankB = vaultStatusRank(b.last_check_status);
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  const latA = effectiveVaultKeyLatency(a);
  const latB = effectiveVaultKeyLatency(b);
  if (latA !== null && latB !== null) {
    if (latA !== latB) return latA - latB;
  } else if (latA !== null) {
    return -1;
  } else if (latB !== null) {
    return 1;
  }
  return a.id - b.id;
}

/**
 * Возвращает список ключей хранилища, которые фактически попадают в подписки (для режима 'all'):
 * 1. active === true && added_to_subscriptions === true && (exclude_unavailable_keys !== false ? status === "available" : true)
 * 2. Отсортированы по скорости (+AI в самом верху, затем минимальный пинг)
 * 3. Ограничены лимитом fastest_limit (если > 0)
 */
export function getEffectiveSubscriptionVaultKeys(
  settings?: ConfigVaultSettings,
): VlessKeyRow[] {
  const cfg = settings ?? readVault().settings;
  const cascadeOnlyGroupIds = getCascadeOnlyGroupIds();
  const all = [...readVault().keys].sort((a, b) => b.id - a.id);
  const eligible = all.filter((k) => {
    if (!k.active || !k.added_to_subscriptions || k.whitelist_only || isKeyInCascadeOnlyGroup(k, cascadeOnlyGroupIds)) {
      return false;
    }
    if (cfg.exclude_unavailable_keys !== false) {
      if (k.last_check_status !== "available") return false;
    }
    if (
      cfg.fastest_mode_enabled &&
      cfg.max_latency_filter_ms != null &&
      cfg.max_latency_filter_ms > 0
    ) {
      const lat = effectiveVaultKeyLatency(k);
      if (lat != null && lat > cfg.max_latency_filter_ms) {
        return false;
      }
    }
    return Boolean(k.raw_uri.trim());
  });

  if (cfg.fastest_mode_enabled !== false) {
    eligible.sort(compareVaultKeysBySpeed);
    if (cfg.fastest_limit != null && cfg.fastest_limit > 0) {
      return eligible.slice(0, cfg.fastest_limit);
    }
  }
  return eligible;
}

/**
 * Считает число реально доступных конфигов для подписок (ДО обрезки по fastest_limit)
 * и число непроверенных (never / checking) подходящих ключей.
 */
export function countAvailableSubscriptionVaultKeys(
  settings?: ConfigVaultSettings,
): { available: number; unchecked: number; checking: number } {
  const cfg = settings ?? readVault().settings;
  const cascadeOnlyGroupIds = getCascadeOnlyGroupIds();
  let available = 0;
  let unchecked = 0;
  let checking = 0;
  for (const k of readVault().keys) {
    if (
      !k.active ||
      !k.added_to_subscriptions ||
      k.whitelist_only ||
      isKeyInCascadeOnlyGroup(k, cascadeOnlyGroupIds) ||
      !k.raw_uri.trim()
    ) {
      continue;
    }
    if (
      cfg.fastest_mode_enabled &&
      cfg.max_latency_filter_ms != null &&
      cfg.max_latency_filter_ms > 0
    ) {
      const lat = effectiveVaultKeyLatency(k);
      if (lat != null && lat > cfg.max_latency_filter_ms) {
        continue;
      }
    }
    if (k.last_check_status === "available") {
      available += 1;
    } else if (k.last_check_status === "checking") {
      checking += 1;
      unchecked += 1;
    } else if (k.last_check_status === "never") {
      unchecked += 1;
    }
  }
  return { available, unchecked, checking };
}

/**
 * Проверяет, отдаётся ли ключ хранилища фактически в подписки клиентов:
 * Ключ должен быть активен, включен в подписки и (при включенной настройке exclude_unavailable_keys)
 * иметь статус "available". При заданном лимите отдаются только самые быстрые конфиги.
 */
export function isKeyInSubscriptions(
  k: VlessKeyRow,
  settings?: ConfigVaultSettings,
  effectiveSubKeyIds?: Set<number>,
  cascadeOnlyGroupIds?: Set<number>,
): boolean {
  if (!k.active || !k.added_to_subscriptions || k.whitelist_only || isKeyInCascadeOnlyGroup(k, cascadeOnlyGroupIds)) {
    return false;
  }
  const cfg = settings ?? readVault().settings;
  if (cfg.exclude_unavailable_keys !== false) {
    if (k.last_check_status !== "available") return false;
  }
  if (effectiveSubKeyIds) {
    return effectiveSubKeyIds.has(k.id);
  }
  if (cfg.fastest_mode_enabled !== false && cfg.fastest_limit != null && cfg.fastest_limit > 0) {
    const effective = getEffectiveSubscriptionVaultKeys(cfg);
    return effective.some((ek) => ek.id === k.id);
  }
  return true;
}

export function configVaultStats(): {
  total: number;
  in_subscriptions: number;
  whitelist_only: number;
  available: number;
  unavailable: number;
  unstable: number;
  never: number;
  last_auto_run_at: string | null;
} {
  const vault = readVault();
  const keys = vault.keys;
  const cfg = vault.settings;
  const effectiveSubs = getEffectiveSubscriptionVaultKeys(cfg);
  return {
    total: keys.length,
    in_subscriptions: effectiveSubs.length,
    whitelist_only: keys.filter((k) => k.whitelist_only === true).length,
    available: keys.filter((k) => k.last_check_status === "available").length,
    unavailable: keys.filter((k) => k.last_check_status === "unavailable").length,
    unstable: keys.filter((k) => k.last_check_status === "unstable").length,
    never: keys.filter((k) => k.last_check_status === "never").length,
    last_auto_run_at: vault.settings.last_auto_run_at,
  };
}

export function subscriptionUrisFromVault(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const cfg = readVault().settings;
  for (const k of getEffectiveSubscriptionVaultKeys(cfg)) {
    const uri = k.raw_uri.trim();
    const key = uri.toLowerCase();
    if (!uri || seen.has(key)) continue;
    seen.add(key);
    out.push(uri);
  }
  return out;
}

export function userReceivesConfigVaultKey(
  userId: number,
  key: VlessKeyRow,
  settings?: ConfigVaultSettings,
  effectiveSubKeyIds?: Set<number>,
  cascadeOnlyGroupIds?: Set<number>,
): boolean {
  if (!isKeyInSubscriptions(key, settings, effectiveSubKeyIds, cascadeOnlyGroupIds)) return false;
  if (key.subscription_mode === "all") return true;
  return key.subscription_user_ids.includes(userId);
}

export function subscriptionVaultUrisForUser(user: UserRow): string[] {
  return configVaultLinksForUser(user).map((x) => x.uri);
}

export type ConfigVaultSubscriptionLink = {
  vault_key_id: number;
  name: string;
  uri: string;
  masked_uri: string;
  /** Полный Happ/Xray профиль, если ключ импортирован из JSON. */
  client_json: Record<string, unknown> | null;
};

function parseClientJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw || !String(raw).trim()) return null;
  try {
    const parsed = JSON.parse(String(raw)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Убирает macOS-пути логов Happ — на Linux-сервере Xray иначе падает. */
export function sanitizeClientJsonForStorage(jsonText: string): string {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return jsonText;
    const obj = { ...(parsed as Record<string, unknown>) };
    if (obj.log && typeof obj.log === "object" && !Array.isArray(obj.log)) {
      const log = { ...(obj.log as Record<string, unknown>) };
      delete log.access;
      delete log.error;
      if (!log.loglevel) log.loglevel = "warning";
      obj.log = log;
    }
    return JSON.stringify(obj);
  } catch {
    return jsonText;
  }
}

/**
 * Возвращает эффективную задержку узла хранилища (last_check_latency_ms или avg_latency_ms).
 */
export function effectiveVaultKeyLatency(k: {
  last_check_latency_ms?: number | null;
  avg_latency_ms?: number | null;
}): number | null {
  if (
    k.last_check_latency_ms != null &&
    Number.isFinite(Number(k.last_check_latency_ms)) &&
    Number(k.last_check_latency_ms) > 0
  ) {
    return Math.floor(Number(k.last_check_latency_ms));
  }
  if (
    k.avg_latency_ms != null &&
    Number.isFinite(Number(k.avg_latency_ms)) &&
    Number(k.avg_latency_ms) > 0
  ) {
    return Math.floor(Number(k.avg_latency_ms));
  }
  return null;
}

/**
 * Ранжирование статуса проверки узла для сортировки по скорости:
 * 1: available (проверен и доступен)
 * 2: checking (в процессе проверки)
 * 3: unstable (нестабилен)
 * 4: never (новый, ещё не проверялся)
 * 5: unavailable (недоступен)
 */
function vaultStatusRank(status: VlessCheckStatus): number {
  switch (status) {
    case "available":
      return 1;
    case "checking":
      return 2;
    case "unstable":
      return 3;
    case "never":
      return 4;
    case "unavailable":
    default:
      return 5;
  }
}

/**
 * Фильтрация и умная сортировка ключей хранилища для выдачи в подписку пользователю:
 * - Если включен fastest_mode_enabled (по умолчанию):
 *   - Исключаются недоступные (unavailable), если exclude_unavailable_keys !== false
 *   - Исключаются узлы с задержкой выше max_latency_filter_ms (если задан)
 *   - Сортируются от самых быстрых (минимальный пинг) к более медленным
 *   - Ограничиваются по fastest_limit (если > 0)
 */
type PreparedVaultKeyTemplate = {
  baseName: string;
  countryCode: string | null;
  uriNoHash: string | null;
  clientJson: Record<string, unknown> | null;
};

let vaultTemplateCacheRev = -1;
let vaultSortedKeysDescCache: VlessKeyRow[] | null = null;
const vaultKeyTemplateCache = new Map<number, PreparedVaultKeyTemplate>();

function getSortedVaultKeysDesc(): VlessKeyRow[] {
  const rev = getVaultRevision();
  if (vaultTemplateCacheRev === rev && vaultSortedKeysDescCache) {
    return vaultSortedKeysDescCache;
  }
  const sorted = [...readVault().keys].sort((a, b) => b.id - a.id);
  if (vaultTemplateCacheRev !== rev) {
    vaultKeyTemplateCache.clear();
    vaultTemplateCacheRev = rev;
  }
  vaultSortedKeysDescCache = sorted;
  return sorted;
}

function getPreparedVaultKeyTemplate(k: VlessKeyRow): PreparedVaultKeyTemplate {
  const rev = getVaultRevision();
  if (vaultTemplateCacheRev !== rev) {
    vaultKeyTemplateCache.clear();
    vaultSortedKeysDescCache = null;
    vaultTemplateCacheRev = rev;
  }
  const hit = vaultKeyTemplateCache.get(k.id);
  if (hit) return hit;

  const raw = k.raw_uri.trim();
  let baseName = k.name || defaultNameFromUri(raw);
  baseName = baseName.replace(/\s*·\s*[^·]+$/, "").replace(/\s*\([^()]+\)$/, "").trim();

  if (/^[\s?？]+/.test(baseName) || !extractCountryFlag(baseName)) {
    const detectedFlag =
      extractCountryFlag(baseName) ||
      extractCountryFlag(k.original_name ?? "") ||
      resolveCountryFlag(k.original_name ?? "", k.parsed_address ?? "") ||
      resolveCountryFlag(baseName, k.parsed_address ?? "") ||
      "🇪🇺";
    const cleanBody = baseName
      .replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "")
      .replace(/^[\s?？]+/, "")
      .trim();
    baseName = `${detectedFlag} ${cleanBody || publicBrandName("VPN")}`;
  }

  if (isLocationBlockedByGemini(baseName) || isLocationBlockedByGemini(k.original_name ?? "") || !k.gemini_available) {
    baseName = baseName.replace(/\s*\+AI\b/gi, "").trim();
  } else if (k.gemini_available && !baseName.includes("+AI")) {
    baseName = `${baseName} +AI`.slice(0, 120);
  }

  const countryCode =
    k.country_code ??
    detectCountryCodeFromText(baseName) ??
    detectCountryCodeFromText(k.original_name ?? "") ??
    detectCountryCodeFromHost(k.parsed_address ?? "") ??
    getCachedCountryCode(k.parsed_address ?? "") ??
    null;

  let uriNoHash: string | null = null;
  const probeUri = setProxyUriRemark(raw, "probe");
  if (probeUri) {
    let baseProbe = probeUri;
    const parsed = parseProxyUri(baseProbe);
    if (
      parsed &&
      parsed.protocol === "vless" &&
      parsed.security === "reality" &&
      (parsed.network || "tcp").toLowerCase() === "tcp" &&
      !parsed.flow
    ) {
      try {
        const uObj = new URL(baseProbe);
        if (!uObj.searchParams.get("flow")) {
          uObj.searchParams.set("flow", "xtls-rprx-vision");
          if (!uObj.searchParams.get("fp")) {
            uObj.searchParams.set("fp", "chrome");
          }
          baseProbe = uObj.toString();
        }
      } catch {
        /* ignore */
      }
    }
    const cut = baseProbe.indexOf("#");
    uriNoHash = cut >= 0 ? baseProbe.slice(0, cut) : baseProbe;
  }

  const tpl: PreparedVaultKeyTemplate = {
    baseName,
    countryCode,
    uriNoHash,
    clientJson: parseClientJsonObject(k.client_json),
  };
  vaultKeyTemplateCache.set(k.id, tpl);
  return tpl;
}

export function filterAndSortConfigVaultKeysForUser(
  user: UserRow,
  settings?: ConfigVaultSettings,
  keysOverride?: VlessKeyRow[],
): VlessKeyRow[] {
  const cfg = settings ?? readVault().settings;
  const cascadeOnlyGroupIds = getCascadeOnlyGroupIds();
  const all = keysOverride ?? getSortedVaultKeysDesc();
  const effectiveSubKeyIds =
    cfg.fastest_mode_enabled !== false && cfg.fastest_limit != null && cfg.fastest_limit > 0
      ? new Set(getEffectiveSubscriptionVaultKeys(cfg).map((k) => k.id))
      : undefined;
  const eligible = all.filter(
    (k) =>
      !k.whitelist_only &&
      !isKeyInCascadeOnlyGroup(k, cascadeOnlyGroupIds) &&
      userReceivesConfigVaultKey(user.id, k, cfg, effectiveSubKeyIds, cascadeOnlyGroupIds) &&
      Boolean(k.raw_uri.trim()),
  );

  const isAiKey = (k: VlessKeyRow) => Boolean(k.gemini_available || k.name?.includes("+AI"));

  const compareKeys = (a: VlessKeyRow, b: VlessKeyRow) => {
    // ХАРДКОД: Все сервера +AI отображаются первыми по умолчанию
    const aAi = isAiKey(a);
    const bAi = isAiKey(b);
    if (aAi !== bAi) {
      return aAi ? -1 : 1;
    }

    const rankA = vaultStatusRank(a.last_check_status);
    const rankB = vaultStatusRank(b.last_check_status);
    if (rankA !== rankB) {
      return rankA - rankB;
    }
    const latA = effectiveVaultKeyLatency(a);
    const latB = effectiveVaultKeyLatency(b);
    if (latA !== null && latB !== null) {
      if (latA !== latB) return latA - latB;
    } else if (latA !== null) {
      return -1;
    } else if (latB !== null) {
      return 1;
    }
    return a.id - b.id;
  };

  const applyLimit = (list: VlessKeyRow[]) =>
    cfg.fastest_limit != null && cfg.fastest_limit > 0
      ? list.slice(0, cfg.fastest_limit)
      : list;

  // 1. Фильтрация недоступных и непроверенных ключей:
  // Если exclude_unavailable_keys !== false (по умолчанию включено),
  // в клиентскую подписку попадают ТОЛЬКО узлы со статусом "available".
  // Узлы со статусом "unavailable", "unstable", "never", "checking" исключаются.
  const filtered = eligible.filter((k) => {
    if (cfg.exclude_unavailable_keys !== false) {
      if (k.last_check_status !== "available") {
        return false;
      }
    }
    if (
      cfg.fastest_mode_enabled &&
      cfg.max_latency_filter_ms != null &&
      cfg.max_latency_filter_ms > 0
    ) {
      const lat = effectiveVaultKeyLatency(k);
      if (lat != null && lat > cfg.max_latency_filter_ms) {
        return false;
      }
    }
    return true;
  });

  // 2. Умная сортировка по задержке / качеству узла (с приоритетом +AI в самом верху)
  filtered.sort(compareKeys);

  // 3. Лимит количества отдаваемых узлов
  return applyLimit(filtered);
}

export function buildVaultSubscriptionLinkForKey(
  k: VlessKeyRow,
  user: UserRow,
  opts?: { overrideBaseName?: string; countryCodeOverride?: string | null },
): ConfigVaultSubscriptionLink | null {
  const raw = k.raw_uri.trim();
  if (!raw) return null;
  if (!opts?.overrideBaseName) {
    const tpl = getPreparedVaultKeyTemplate(k);
    const countryCode = opts?.countryCodeOverride ?? tpl.countryCode;
    const displayName = formatSubscriptionNodeName(tpl.baseName, user.name, countryCode);
    const trimmedName = displayName.trim().slice(0, 120);
    let uri: string;
    if (tpl.uriNoHash && trimmedName) {
      uri = `${tpl.uriNoHash}#${encodeURIComponent(trimmedName)}`;
    } else {
      uri = setProxyUriRemark(raw, displayName) ?? applyUserRemarkToProxyUri(raw, tpl.baseName, user.name, countryCode);
      const parsed = parseProxyUri(uri);
      if (
        parsed &&
        parsed.protocol === "vless" &&
        parsed.security === "reality" &&
        (parsed.network || "tcp").toLowerCase() === "tcp" &&
        !parsed.flow
      ) {
        try {
          const uObj = new URL(uri);
          if (!uObj.searchParams.get("flow")) {
            uObj.searchParams.set("flow", "xtls-rprx-vision");
            if (!uObj.searchParams.get("fp")) {
              uObj.searchParams.set("fp", "chrome");
            }
            uri = uObj.toString();
          }
        } catch {
          /* ignore */
        }
      }
    }
    const client_json = tpl.clientJson ? { ...tpl.clientJson, remarks: displayName } : null;
    return {
      vault_key_id: k.id,
      name: displayName,
      uri,
      masked_uri: maskProxyUri(uri),
      client_json,
    };
  }

  let baseName: string;
  let countryCode: string | null;
  baseName = opts.overrideBaseName.trim();
  countryCode = opts.countryCodeOverride ?? "EU";

  const displayName = formatSubscriptionNodeName(baseName, user.name, countryCode);
  let uri = setProxyUriRemark(raw, displayName) ?? applyUserRemarkToProxyUri(raw, baseName, user.name, countryCode);
  const parsed = parseProxyUri(uri);
  if (
    parsed &&
    parsed.protocol === "vless" &&
    parsed.security === "reality" &&
    (parsed.network || "tcp").toLowerCase() === "tcp" &&
    !parsed.flow
  ) {
    try {
      const uObj = new URL(uri);
      if (!uObj.searchParams.get("flow")) {
        uObj.searchParams.set("flow", "xtls-rprx-vision");
        if (!uObj.searchParams.get("fp")) {
          uObj.searchParams.set("fp", "chrome");
        }
        uri = uObj.toString();
      }
    } catch {
      /* ignore */
    }
  }
  let client_json = parseClientJsonObject(k.client_json);
  if (client_json) {
    client_json = { ...client_json, remarks: displayName };
  }
  return {
    vault_key_id: k.id,
    name: displayName,
    uri,
    masked_uri: maskProxyUri(uri),
    client_json,
  };
}

/**
 * Выбирает самый быстрый рабочий конфиг хранилища для слота «🇪🇺 ⚡ AUTO-SPEED».
 * Ранжирует строго по минимальной задержке (с приоритетом не-RU узлов), не ставя медленный +AI выше быстрого.
 */
export function selectFastestVaultKeyForAutoSpeed(
  keys: VlessKeyRow[] = readVault().keys,
  settings: ConfigVaultSettings = readVault().settings,
  user?: UserRow,
): VlessKeyRow | null {
  if (settings.auto_fastest_enabled !== true) return null;
  const cascadeOnlyGroupIds = getCascadeOnlyGroupIds();
  const eligible = keys.filter((k) => {
    if (!k.active || !k.added_to_subscriptions || k.whitelist_only || isKeyInCascadeOnlyGroup(k, cascadeOnlyGroupIds)) {
      return false;
    }
    if (user && k.subscription_mode === "selected" && !k.subscription_user_ids.includes(user.id)) {
      return false;
    }
    if (settings.exclude_unavailable_keys !== false) {
      if (k.last_check_status !== "available") return false;
    } else if (k.last_check_status === "unavailable") {
      return false;
    }
    if (
      settings.fastest_mode_enabled &&
      settings.max_latency_filter_ms != null &&
      settings.max_latency_filter_ms > 0
    ) {
      const lat = effectiveVaultKeyLatency(k);
      if (lat != null && lat > settings.max_latency_filter_ms) return false;
    }
    const raw = k.raw_uri?.trim() ?? "";
    return Boolean(raw && parseProxyUri(raw));
  });
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => {
    const rankA = vaultStatusRank(a.last_check_status);
    const rankB = vaultStatusRank(b.last_check_status);
    if (rankA !== rankB) return rankA - rankB;
    const ruA = isRuVaultKey(a);
    const ruB = isRuVaultKey(b);
    if (ruA !== ruB) return ruA ? 1 : -1;
    const latA = effectiveVaultKeyLatency(a);
    const latB = effectiveVaultKeyLatency(b);
    if (latA !== null && latB !== null) {
      if (latA !== latB) return latA - latB;
    } else if (latA !== null) {
      return -1;
    } else if (latB !== null) {
      return 1;
    }
    const aiA = isAiKey(a);
    const aiB = isAiKey(b);
    if (aiA !== aiB) return aiA ? -1 : 1;
    return a.id - b.id;
  });
  return eligible[0] ?? null;
}

export function buildAutoSpeedSubscriptionLinkForUser(
  user: UserRow,
  settings?: ConfigVaultSettings,
  keysOverride?: VlessKeyRow[],
): ConfigVaultSubscriptionLink | null {
  const cfg = settings ?? readVault().settings;
  if (cfg.auto_fastest_enabled !== true) return null;
  const keys = keysOverride ?? readVault().keys;
  const best = selectFastestVaultKeyForAutoSpeed(keys, cfg, user);
  if (!best) return null;
  return buildVaultSubscriptionLinkForKey(best, user, {
    overrideBaseName: AUTO_SPEED_DISPLAY_LABEL,
    countryCodeOverride: "EU",
  });
}

export function configVaultLinksForUser(
  user: UserRow,
  settings?: ConfigVaultSettings,
  keysOverride?: VlessKeyRow[],
): ConfigVaultSubscriptionLink[] {
  const out: ConfigVaultSubscriptionLink[] = [];
  const seen = new Set<string>();
  const keys = filterAndSortConfigVaultKeysForUser(user, settings, keysOverride);
  for (const k of keys) {
    const link = buildVaultSubscriptionLinkForKey(k, user);
    if (!link) continue;
    const key = link.uri.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  return out;
}

/** Счётчик без сборки URI — для списка пользователей. */
export function configVaultLinksCountForUser(
  user: UserRow,
  settings?: ConfigVaultSettings,
  keysOverride?: VlessKeyRow[],
): number {
  return filterAndSortConfigVaultKeysForUser(user, settings, keysOverride).length;
}

export function subscriptionUsersCount(key: VlessKeyRow): number {
  if (!key.added_to_subscriptions) return 0;
  if (key.subscription_mode === "all") return 0;
  return key.subscription_user_ids.length;
}

export function configVaultSubscriptionLabel(
  key: VlessKeyRow,
  settings?: ConfigVaultSettings,
  inSubs?: boolean,
  cascadeOnlyGroupIds?: Set<number>,
): string {
  if (isKeyInCascadeOnlyGroup(key, cascadeOnlyGroupIds)) {
    if (!key.active) return "Отключён (каскад)";
    return "Только каскад";
  }
  if (key.whitelist_only) {
    if (!key.active) return "Отключён (БС)";
    if (!key.added_to_subscriptions || key.auto_removed_from_subs) return "Только для БС (пауза)";
    if (key.subscription_mode === "selected") {
      return `Только БС (${usersCountLabel(key.subscription_user_ids.length)})`;
    }
    return "Только для БС";
  }
  if (!key.added_to_subscriptions) return "—";
  const effectivelyIn = inSubs !== undefined ? inSubs : isKeyInSubscriptions(key, settings);
  if (!effectivelyIn) {
    if (key.last_check_status === "never") return "Ожидает проверки";
    if (key.last_check_status === "unavailable" || key.last_check_status === "unstable") return "Исключён";
    if (!key.active) return "Отключён";
    if (key.last_check_status === "available") return "В резерве (лимит)";
  }
  if (key.subscription_mode === "all") return "Всем подпискам";
  return usersCountLabel(key.subscription_user_ids.length);
}

export function rowFromUri(
  id: number,
  name: string,
  raw_uri: string,
  opts: {
    active?: boolean;
    notify_on_fail?: boolean;
    added_to_subscriptions?: boolean;
    subscription_mode?: ConfigVaultSubscriptionMode;
    subscription_user_ids?: number[];
    client_json?: string | null;
    notify_on_expiry?: boolean;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    original_name?: string | null;
    auto_removed_from_subs?: boolean;
    country_code?: string | null;
    whitelist_only?: boolean;
  },
): VlessKeyRow {
  const parsed = parseProxyUri(raw_uri)!;
  const now = new Date().toISOString();
  const subscription_mode = opts.subscription_mode ?? "all";
  const subscription_user_ids =
    subscription_mode === "selected" ? normalizeUserIds(opts.subscription_user_ids) : [];
  const client_json =
    typeof opts.client_json === "string" && opts.client_json.trim()
      ? sanitizeClientJsonForStorage(opts.client_json.trim())
      : null;
  const country_code =
    opts.country_code ||
    detectCountryCodeFromText(name) ||
    detectCountryCodeFromText(opts.original_name ?? "") ||
    detectCountryCodeFromHost(parsed.address) ||
    getCachedCountryCode(parsed.address) ||
    null;
  return {
    id,
    name: name.trim().slice(0, 120) || defaultNameFromUri(raw_uri),
    original_name: opts.original_name ? String(opts.original_name).trim().slice(0, 120) : null,
    country_code,
    auto_removed_from_subs: Boolean(opts.auto_removed_from_subs),
    whitelist_only: opts.whitelist_only === true,
    raw_uri,
    masked_uri: maskProxyUri(raw_uri),
    active: opts.active !== false,
    added_to_subscriptions: opts.added_to_subscriptions === true,
    subscription_mode,
    subscription_user_ids,
    last_check_at: null,
    last_check_status: "never",
    last_check_latency_ms: null,
    last_error: null,
    unavailable_since: null,
    notify_on_fail: opts.notify_on_fail !== false,
    last_notified_status: null,
    last_notify_at: null,
    group_id: null,
    notify_on_expiry: opts.notify_on_expiry === true,
    expiry_notify_date: opts.expiry_notify_date ? String(opts.expiry_notify_date).trim() : null,
    expiry_notified_at: opts.expiry_notified_at ?? null,
    client_json,
    parsed_address: parsed.address,
    parsed_port: parsed.port,
    parsed_uuid: parsed.uuid,
    parsed_network: parsed.network,
    parsed_security: parsed.security,
    parsed_flow: parsed.flow,
    parsed_sni: parsed.sni,
    parsed_fingerprint: parsed.fingerprint,
    parsed_public_key: parsed.publicKey,
    parsed_short_id: parsed.shortId,
    created_at: now,
    updated_at: now,
  };
}

