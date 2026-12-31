import { useCallback, useEffect, useMemo, useState } from "react";
import {
  listServers,
  listUsers,
  loadConfigVault,
  loadWhitelistVault,
  patchUser,
  type ConfigVaultCascadeDto,
  type ConfigVaultCascadeStatusDto,
  type ConfigVaultAutoSpeedStatusDto,
  type ConfigVaultKeyDto,
  type ConfigVaultSettingsDto,
  type ServerDto,
  type UserDto,
  type WhitelistVaultKeyDto,
} from "../api";
import { PANEL_HINTS } from "../panelSettingsHints";
import { SettingHint } from "./SettingHint";
import VpnServerOrderList, { type VpnDisplayItem, type VpnDisplayKind } from "./VpnServerOrderList";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

function makeKey(kind: VpnDisplayKind, id: number | string): string {
  return `${kind}:${id}`;
}

function parseKey(raw: string): { kind: VpnDisplayKind; id: number | string } | null {
  const s = raw.trim();
  if (s === "auto_speed:auto") return { kind: "auto_speed", id: "auto" };
  const cascade = /^cascade:(main|ai|auto|srv-\d+|key-\d+)$/.exec(s);
  if (cascade) return { kind: "cascade", id: cascade[1]! };
  const extra = /^extra:([^\s:]+)$/.exec(s);
  if (extra) return { kind: "extra", id: extra[1]! };
  const m = /^(vless|hy2|vault|whitelist):(\d+)$/.exec(s);
  if (!m) return null;
  return { kind: m[1] as VpnDisplayKind, id: Number(m[2]) };
}

function isPanelServerKind(kind: VpnDisplayKind): boolean {
  return kind === "vless" || kind === "hy2";
}

function isPanelServerKey(key: string): boolean {
  return key.startsWith("vless:") || key.startsWith("hy2:");
}

function compareVaultByLiveSpeed(a: ConfigVaultKeyDto, b: ConfigVaultKeyDto): number {
  const aAi = Boolean(a.gemini_available || a.name?.includes("+AI"));
  const bAi = Boolean(b.gemini_available || b.name?.includes("+AI"));
  if (aAi !== bAi) return aAi ? -1 : 1;
  const latA = a.last_check_latency_ms ?? null;
  const latB = b.last_check_latency_ms ?? null;
  if (latA !== null && latB !== null && latA !== latB) return latA - latB;
  if (latA !== null && latB === null) return -1;
  if (latA === null && latB !== null) return 1;
  return a.id - b.id;
}

function vaultStatusRankDto(status: string | undefined): number {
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

function buildCatalog(opts: {
  servers: ServerDto[];
  vaultKeys: ConfigVaultKeyDto[];
  wlKeys: WhitelistVaultKeyDto[];
  cascade?: ConfigVaultCascadeDto | null;
  cascadeStatus?: ConfigVaultCascadeStatusDto | null;
  vaultSettings?: ConfigVaultSettingsDto | null;
  autoSpeedStatus?: ConfigVaultAutoSpeedStatusDto | null;
  autoSpeedEnabled?: boolean;
  serverIds?: number[] | null;
  vaultIds?: number[] | null;
  wlIds?: number[] | null;
  extras?: { id: string; uri: string; label: string }[] | null;
}): VpnDisplayItem[] {
  const items: VpnDisplayItem[] = [];
  const serverFilter = opts.serverIds ? new Set(opts.serverIds) : null;
  const vaultFilter = opts.vaultIds ? new Set(opts.vaultIds) : null;
  const wlFilter = opts.wlIds ? new Set(opts.wlIds) : null;

  for (const s of opts.servers.filter((x) => x.vless_deployed)) {
    if (serverFilter && !serverFilter.has(s.id)) continue;
    items.push({
      key: makeKey("vless", s.id),
      kind: "vless",
      id: s.id,
      title: s.name || adminT("Сервер #{id}", { id: s.id }),
      subtitle: `${s.host}:${s.vless_port || 443}`,
      badge: "VLESS",
      flag: s.country_flag || undefined,
      pinned: true,
    });
    if (s.hysteria2_deployed && s.hysteria2_in_subscriptions) {
      items.push({
        key: makeKey("hy2", s.id),
        kind: "hy2",
        id: s.id,
        title: s.name || adminT("Сервер #{id}", { id: s.id }),
        subtitle: `${s.host}:${s.hysteria2_port || 36712}`,
        badge: "HY2",
        flag: s.country_flag || undefined,
        pinned: true,
      });
    }
  }

  const cascadeActive = Boolean(opts.cascadeStatus?.ready_for_subscriptions && opts.cascade?.enabled);
  if (cascadeActive && opts.cascade && opts.cascadeStatus) {
    const host = opts.cascadeStatus.bridge_host || opts.cascade.host || adminT("РУ-мост");
    for (const kind of opts.cascadeStatus.active_entries) {
      if (kind.startsWith("key-")) {
        const kid = Math.floor(Number(kind.slice(4)));
        const k = opts.vaultKeys.find((x) => x.id === kid);
        items.push({
          key: makeKey("cascade", kind),
          kind: "cascade",
          id: kind,
          title: k ? `KK-${k.name}` : `KK-${kind}`,
          subtitle: `${host} (${adminT("каскад")} #${kid})`,
          badge: adminT("KK Каскад"),
          metaTag: k?.last_check_latency_ms != null ? `⚡ ${Math.round(k.last_check_latency_ms)} ${adminT("мс")}` : undefined,
        });
        continue;
      }
      const isAuto = kind === "auto";
      const isAi = kind === "ai";
      items.push({
        key: makeKey("cascade", kind),
        kind: "cascade",
        id: kind,
        title: isAuto
          ? opts.cascade.auto_label || "🇪🇺 ⚡ KK-Auto"
          : isAi
            ? opts.cascade.ai_label || "🇷🇺 ✨ KK-VPN +AI"
            : opts.cascade.main_label || "🇷🇺 ⚡ KK-VPN",
        subtitle: `${host}:${isAuto ? (opts.cascade.auto_port ?? 8442) : isAi ? opts.cascade.ai_port : opts.cascade.main_port}`,
        badge: isAuto ? adminT("KK Авто") : isAi ? "KK +AI" : adminT("KK Каскад"),
        metaTag: isAuto
          ? adminT("Самый быстрый (leastPing)")
          : adminT("Пул: {count} триалов", {
              count: isAi ? opts.cascadeStatus.pool_ai_total : opts.cascadeStatus.pool_total,
            }),
      });
    }
  }

  const eligibleVaultKeys = opts.vaultKeys
    .filter((k) => {
      const inSubs =
        k.is_in_subscriptions !== undefined
          ? k.is_in_subscriptions
          : Boolean(k.active && k.added_to_subscriptions && !k.whitelist_only);
      if (!inSubs) return false;
      if (vaultFilter && !vaultFilter.has(k.id)) return false;
      return true;
    })
    .sort(compareVaultByLiveSpeed);

  const excludeUnavailable = opts.vaultSettings?.exclude_unavailable_keys !== false;
  const maxLatencyMs =
    opts.vaultSettings?.fastest_mode_enabled && opts.vaultSettings?.max_latency_filter_ms
      ? Number(opts.vaultSettings.max_latency_filter_ms)
      : 0;
  const autoSpeedCandidates = opts.autoSpeedEnabled
    ? opts.vaultKeys.filter((k) => {
        if (!k.active || !k.added_to_subscriptions || k.whitelist_only) return false;
        if (vaultFilter && !vaultFilter.has(k.id)) return false;
        if (excludeUnavailable) {
          if (k.last_check_status !== "available") return false;
        } else if (k.last_check_status === "unavailable") {
          return false;
        }
        if (maxLatencyMs > 0 && k.last_check_latency_ms != null && k.last_check_latency_ms > maxLatencyMs) {
          return false;
        }
        return true;
      })
    : [];

  const backendPickedKey =
    !vaultFilter && opts.autoSpeedEnabled && opts.autoSpeedStatus?.key_id
      ? autoSpeedCandidates.find((k) => k.id === opts.autoSpeedStatus?.key_id) ?? null
      : null;

  const fastestKey = opts.autoSpeedEnabled
    ? backendPickedKey ??
      (autoSpeedCandidates
        .slice()
        .sort((a, b) => {
          const rankA = vaultStatusRankDto(a.last_check_status);
          const rankB = vaultStatusRankDto(b.last_check_status);
          if (rankA !== rankB) return rankA - rankB;
          const ruA = String(a.country_code ?? "").toUpperCase() === "RU" || a.name.trim().startsWith("🇷🇺");
          const ruB = String(b.country_code ?? "").toUpperCase() === "RU" || b.name.trim().startsWith("🇷🇺");
          if (ruA !== ruB) return ruA ? 1 : -1;
          const la = a.last_check_latency_ms ?? null;
          const lb = b.last_check_latency_ms ?? null;
          if (la !== null && lb !== null && la !== lb) return la - lb;
          if (la !== null && lb === null) return -1;
          if (la === null && lb !== null) return 1;
          const aiA = Boolean(a.gemini_available || a.name?.includes("+AI"));
          const aiB = Boolean(b.gemini_available || b.name?.includes("+AI"));
          if (aiA !== aiB) return aiA ? -1 : 1;
          return a.id - b.id;
        })[0] ?? null)
    : null;

  if (fastestKey) {
    items.push({
      key: "auto_speed:auto",
      kind: "auto_speed",
      id: "auto",
      title: "🇪🇺 ⚡ AUTO-SPEED",
      subtitle: `${fastestKey.name}${fastestKey.last_check_latency_ms != null ? ` · ${Math.round(fastestKey.last_check_latency_ms)} ${adminT("мс")}` : ""}`,
      badge: "AUTO-SPEED",
      metaTag: adminT("Авто #2"),
    });
  }

  const hideDirectVault = cascadeActive && opts.cascade?.hide_direct_vault_keys === true;
  const activeVaultKeys = hideDirectVault
    ? []
    : fastestKey
      ? eligibleVaultKeys.filter((k) => k.id !== fastestKey.id)
      : eligibleVaultKeys;

  for (const k of activeVaultKeys) {
    const lat = k.last_check_latency_ms ?? null;
    items.push({
      key: makeKey("vault", k.id),
      kind: "vault",
      id: k.id,
      title: k.name,
      subtitle: k.masked_uri || adminT("конфиг"),
      badge: adminT("Конфиг"),
      metaTag: lat != null ? `⚡ ${Math.round(lat)} ${adminT("мс")}` : adminT("⚡ Авто"),
    });
  }

  for (const k of opts.wlKeys) {
    if (!k.active || k.removed_from_subscriptions) continue;
    if (wlFilter && !wlFilter.has(k.id)) continue;
    items.push({
      key: makeKey("whitelist", k.id),
      kind: "whitelist",
      id: k.id,
      title: k.name,
      subtitle: k.masked_uri || adminT("белый список"),
      badge: adminT("БС"),
    });
  }

  for (const x of opts.extras ?? []) {
    const id = String(x.id ?? "").trim();
    const uri = String(x.uri ?? "").trim();
    if (!id || !uri) continue;
    items.push({
      key: makeKey("extra", id),
      kind: "extra",
      id,
      title: (x.label || adminT("Доп. ключ")).trim() || adminT("Доп. ключ"),
      subtitle: uri.slice(0, 64),
      badge: adminT("Доп."),
    });
  }

  return items;
}

function orderItems(catalog: VpnDisplayItem[], order: string[]): VpnDisplayItem[] {
  const byKey = new Map(catalog.map((x) => [x.key, x]));
  const pinnedSeen = new Set<string>();
  const pinnedOut: VpnDisplayItem[] = [];

  // 1. Сначала всегда закреплённые серверы панели (в порядке из order)
  for (const key of order) {
    const item = byKey.get(key);
    if (!item || !isPanelServerKind(item.kind) || pinnedSeen.has(key)) continue;
    pinnedSeen.add(key);
    pinnedOut.push(item);
  }
  for (const item of catalog) {
    if (!isPanelServerKind(item.kind) || pinnedSeen.has(item.key)) continue;
    pinnedSeen.add(item.key);
    pinnedOut.push(item);
  }

  const cascadeAuto = catalog.filter((item) => item.key === "cascade:auto");
  const autoSpeedOut = catalog.filter((item) => item.kind === "auto_speed");
  const cascadeOut = catalog.filter((item) => item.kind === "cascade" && item.key !== "cascade:auto");
  const vaultOut = catalog.filter((item) => item.kind === "vault");

  // 3. Остальные (БС, доп. ключи)
  const otherSeen = new Set<string>();
  const otherOut: VpnDisplayItem[] = [];
  for (const key of order) {
    const item = byKey.get(key);
    if (!item || isPanelServerKind(item.kind) || item.kind === "cascade" || item.kind === "auto_speed" || item.kind === "vault" || otherSeen.has(key)) continue;
    otherSeen.add(key);
    otherOut.push(item);
  }
  for (const item of catalog) {
    if (isPanelServerKind(item.kind) || item.kind === "cascade" || item.kind === "auto_speed" || item.kind === "vault" || otherSeen.has(item.key)) continue;
    otherSeen.add(item.key);
    otherOut.push(item);
  }

  const base = [...cascadeAuto, ...pinnedOut, ...cascadeOut, ...vaultOut, ...otherOut];
  if (autoSpeedOut.length > 0) {
    const insertAt = Math.min(1, base.length);
    return [...base.slice(0, insertAt), ...autoSpeedOut, ...base.slice(insertAt)];
  }
  return base;
}

function reorderKeys(keys: string[], fromKey: string, toKey: string): string[] {
  if (fromKey === toKey) return keys;
  // Серверы панели всегда остаются закреплёнными в самом верху и переставляются только между собой
  if (isPanelServerKey(fromKey) !== isPanelServerKey(toKey)) return keys;
  const from = keys.indexOf(fromKey);
  const to = keys.indexOf(toKey);
  if (from < 0 || to < 0) return keys;
  const next = [...keys];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

function userLabel(u: UserDto): string {
  const name = u.name?.trim() || adminT("Без имени");
  const tg = u.tg_id?.trim();
  return tg ? `${name} · tg ${tg}` : `${name} · #${u.id}`;
}

function vaultIdsForUser(user: UserDto, keys: ConfigVaultKeyDto[]): number[] {
  return keys
    .filter((k) => {
      if (!k.active || !k.added_to_subscriptions) return false;
      if (k.subscription_mode === "all") return true;
      return (k.subscription_user_ids ?? []).includes(user.id);
    })
    .map((k) => k.id);
}

function wlIdsForUser(user: UserDto, keys: WhitelistVaultKeyDto[]): number[] {
  // Показываем активные ключи БС, если у пользователя включены БС или есть ручное назначение.
  const hasGrant = user.whitelist_happ_enabled || user.whitelist_purchased;
  const assigned = keys.filter(
    (k) => k.active && !k.removed_from_subscriptions && (k.assigned_user_ids ?? []).includes(user.id),
  );
  if (hasGrant) {
    return keys.filter((k) => k.active && !k.removed_from_subscriptions).map((k) => k.id);
  }
  return assigned.map((k) => k.id);
}

export default function VpnDisplaySettingsPanel({
  entryOrder,
  onEntryOrderChange,
}: {
  entryOrder: string[];
  onEntryOrderChange: (keys: string[]) => void;
}) {
  const { t } = useAdminI18n();
  const [mode, setMode] = useState<"global" | "user">("global");
  const [servers, setServers] = useState<ServerDto[]>([]);
  const [vaultKeys, setVaultKeys] = useState<ConfigVaultKeyDto[]>([]);
  const [cascadeCfg, setCascadeCfg] = useState<ConfigVaultCascadeDto | null>(null);
  const [cascadeStatus, setCascadeStatus] = useState<ConfigVaultCascadeStatusDto | null>(null);
  const [vaultSettings, setVaultSettings] = useState<ConfigVaultSettingsDto | null>(null);
  const [autoSpeedStatus, setAutoSpeedStatus] = useState<ConfigVaultAutoSpeedStatusDto | null>(null);
  const [autoSpeedEnabled, setAutoSpeedEnabled] = useState(false);
  const [wlKeys, setWlKeys] = useState<WhitelistVaultKeyDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [userOrder, setUserOrder] = useState<string[]>([]);
  const [userSaveBusy, setUserSaveBusy] = useState(false);
  const [userMsg, setUserMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = (initial: boolean) => {
      if (initial) setLoading(true);
      void Promise.all([listServers(), listUsers(), loadConfigVault(), loadWhitelistVault()])
        .then(([s, u, vault, wl]) => {
          if (cancelled) return;
          setServers(s);
          setUsers(u);
          setVaultKeys(vault.keys ?? []);
          setCascadeCfg(vault.settings?.cascade ?? null);
          setCascadeStatus(vault.cascade_status ?? null);
          setVaultSettings(vault.settings ?? null);
          setAutoSpeedStatus(vault.auto_speed_status ?? null);
          setAutoSpeedEnabled(Boolean(vault.settings?.auto_fastest_enabled));
          setWlKeys(wl.keys ?? []);
          setLoadErr(null);
        })
        .catch((e) => {
          if (!cancelled && initial) setLoadErr(String(e));
        })
        .finally(() => {
          if (!cancelled && initial) setLoading(false);
        });
    };
    refresh(true);
    // Живое автообновление списка по мере ротации конфигов в хранилище (каждые 15 с.)
    const timer = window.setInterval(() => refresh(false), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const globalCatalog = useMemo(
    () =>
      buildCatalog({
        servers,
        vaultKeys,
        wlKeys,
        cascade: cascadeCfg,
        cascadeStatus,
        vaultSettings,
        autoSpeedStatus,
        autoSpeedEnabled,
      }),
    [servers, vaultKeys, wlKeys, cascadeCfg, cascadeStatus, vaultSettings, autoSpeedStatus, autoSpeedEnabled],
  );
  const globalOrdered = useMemo(() => orderItems(globalCatalog, entryOrder), [globalCatalog, entryOrder]);

  const selectedUser = useMemo(
    () => (selectedUserId == null ? null : users.find((u) => u.id === selectedUserId) ?? null),
    [selectedUserId, users],
  );

  const userCatalog = useMemo(() => {
    if (!selectedUser) return [];
    return buildCatalog({
      servers,
      vaultKeys,
      wlKeys,
      cascade: cascadeCfg,
      cascadeStatus,
      vaultSettings,
      autoSpeedStatus,
      autoSpeedEnabled,
      serverIds: selectedUser.subscription_server_ids ?? [],
      vaultIds: vaultIdsForUser(selectedUser, vaultKeys),
      wlIds: wlIdsForUser(selectedUser, wlKeys),
      extras: selectedUser.extra_vless_links ?? [],
    });
  }, [selectedUser, servers, vaultKeys, wlKeys, cascadeCfg, cascadeStatus, vaultSettings, autoSpeedStatus, autoSpeedEnabled]);

  const userOrdered = useMemo(() => orderItems(userCatalog, userOrder), [userCatalog, userOrder]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return users.slice(0, 40);
    return users
      .filter((u) => `${u.name} ${u.tg_id} ${u.id} ${u.email}`.toLowerCase().includes(q))
      .slice(0, 40);
  }, [users, userQuery]);

  useEffect(() => {
    if (!selectedUser) {
      setUserOrder([]);
      return;
    }
    const catalog = buildCatalog({
      servers,
      vaultKeys,
      wlKeys,
      cascade: cascadeCfg,
      cascadeStatus,
      vaultSettings,
      autoSpeedStatus,
      autoSpeedEnabled,
      serverIds: selectedUser.subscription_server_ids ?? [],
      vaultIds: vaultIdsForUser(selectedUser, vaultKeys),
      wlIds: wlIdsForUser(selectedUser, wlKeys),
      extras: selectedUser.extra_vless_links ?? [],
    });
    const custom = selectedUser.subscription_entry_order ?? [];
    setUserOrder(orderItems(catalog, custom.length ? custom : entryOrder).map((x) => x.key));
    setUserMsg(null);
  }, [selectedUser, servers, vaultKeys, wlKeys, cascadeCfg, cascadeStatus, vaultSettings, autoSpeedStatus, autoSpeedEnabled, entryOrder]);

  const syncGlobal = useCallback(
    (ordered: VpnDisplayItem[]) => {
      onEntryOrderChange(ordered.map((x) => x.key));
    },
    [onEntryOrderChange],
  );

  async function persistUserOrder(nextKeys: string[]) {
    if (!selectedUser) return;
    setUserSaveBusy(true);
    setUserMsg(null);
    try {
      const vlessIds = nextKeys
        .map(parseKey)
        .filter((p): p is { kind: "vless"; id: number } => p?.kind === "vless" && typeof p.id === "number")
        .map((p) => p.id);
      const r = await patchUser(selectedUser.id, {
        subscription_entry_order: nextKeys,
        subscription_server_ids: vlessIds.length ? vlessIds : selectedUser.subscription_server_ids,
      });
      setUsers((prev) => prev.map((u) => (u.id === r.user.id ? r.user : u)));
      setUserOrder(r.user.subscription_entry_order ?? nextKeys);
      setUserMsg({ type: "ok", text: t("Порядок пользователя сохранён.") });
    } catch (e) {
      setUserMsg({ type: "err", text: String(e) });
    } finally {
      setUserSaveBusy(false);
    }
  }

  function onDropGlobal(targetKey: string) {
    if (!dragKey) return;
    const keys = globalOrdered.map((x) => x.key);
    const next = reorderKeys(keys, dragKey, targetKey);
    syncGlobal(orderItems(globalCatalog, next));
    setDragKey(null);
    setOverKey(null);
  }

  function onDropUser(targetKey: string) {
    if (!dragKey) return;
    const next = reorderKeys(userOrder, dragKey, targetKey);
    setUserOrder(next);
    setDragKey(null);
    setOverKey(null);
    void persistUserOrder(next);
  }

  return (
    <div className="vpn-display-panel">
      <div className="vpn-display-mode-row">
        <div className="vpn-display-mode" role="tablist" aria-label={t("Режим порядка")}>
          <button
            type="button"
            role="tab"
            className={`vpn-display-mode-btn${mode === "global" ? " active" : ""}`}
            aria-selected={mode === "global"}
            onClick={() => setMode("global")}
          >
            {t("Общая")}
          </button>
          <button
            type="button"
            role="tab"
            className={`vpn-display-mode-btn${mode === "user" ? " active" : ""}`}
            aria-selected={mode === "user"}
            onClick={() => setMode("user")}
          >
            {t("Пользователь")}
          </button>
        </div>
        <SettingHint text={PANEL_HINTS.vpnDisplayIntro} />
      </div>

      {loading ? <p className="muted">{t("Загрузка…")}</p> : null}
      {loadErr ? <div className="flash err">{loadErr}</div> : null}

      {!loading && !loadErr && mode === "global" ? (
        <VpnServerOrderList
          items={globalOrdered}
          dragKey={dragKey}
          overKey={overKey}
          onDragStart={setDragKey}
          onDragEnd={() => {
            setDragKey(null);
            setOverKey(null);
          }}
          onDragOver={setOverKey}
          onDragLeave={(key) => {
            if (overKey === key) setOverKey(null);
          }}
          onDrop={onDropGlobal}
        />
      ) : null}

      {!loading && !loadErr && mode === "user" ? (
        <div className="vpn-display-user-block">
          <label className="form-field">
            <span className="field-label">{t("Поиск пользователя")}</span>
            <input
              className="input"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              placeholder={t("Имя, Telegram ID или #id")}
            />
          </label>
          <div className="vpn-display-user-picker" role="listbox" aria-label={t("Пользователи")}>
            {filteredUsers.length === 0 ? (
              <p className="muted vpn-display-empty">{t("Никого не найдено.")}</p>
            ) : (
              filteredUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  role="option"
                  aria-selected={selectedUserId === u.id}
                  className={`vpn-display-user-option${selectedUserId === u.id ? " active" : ""}`}
                  onClick={() => setSelectedUserId(u.id)}
                >
                  <span className="vpn-display-user-option-name">{userLabel(u)}</span>
                  <span className="vpn-display-user-option-meta">
                    {(u.subscription_server_ids ?? []).length} {t("серв.")}
                  </span>
                </button>
              ))
            )}
          </div>

          {selectedUser ? (
            <>
              <div className="vpn-display-user-head">
                <strong>{userLabel(selectedUser)}</strong>
                {userSaveBusy ? <span className="muted">{t("Сохранение…")}</span> : null}
              </div>
              {userMsg ? (
                <div className={`flash ${userMsg.type === "ok" ? "ok" : "err"}`}>{userMsg.text}</div>
              ) : null}
              <VpnServerOrderList
                items={userOrdered}
                dragKey={dragKey}
                overKey={overKey}
                onDragStart={setDragKey}
                onDragEnd={() => {
                  setDragKey(null);
                  setOverKey(null);
                }}
                onDragOver={setOverKey}
                onDragLeave={(key) => {
                  if (overKey === key) setOverKey(null);
                }}
                onDrop={onDropUser}
                emptyText="У пользователя нет элементов в подписке."
              />
            </>
          ) : (
            <p className="muted vpn-display-empty">{t("Выберите пользователя, чтобы изменить его порядок.")}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
