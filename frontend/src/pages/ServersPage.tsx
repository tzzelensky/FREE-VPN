import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addServerToAllSubscriptions,
  removeServerFromAllSubscriptions,
  confirmAllPendingHostKeys,
  connectHysteria2Stream,
  deleteServer,
  deployVlessStream,
  installXrayStream,
  listServers,
  patchServer,
  setServerVlessInSubscriptions,
  setServerHysteria2InSubscriptions,
  type NdjsonEvent,
  type ServerDto,
  testServerStream,
} from "../api";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import AddServerModal from "../components/AddServerModal";
import LiveLogPanel, { type LogLine } from "../components/LiveLogPanel";
import ServerCard, { type ServerBusyAction } from "../components/ServerCard";
import ServerSubscriptionSettingsPanel from "../components/ServerSubscriptionSettingsPanel";
import ServerClientsModal from "../components/ServerClientsModal";
import { useAnimatedNumber } from "../hooks/useAnimatedNumber";
import { getCached, setCached } from "../lib/apiCache";
import { usePanelTabParam } from "../lib/panelTabRoute";
import RoutersPage from "./RoutersPage";
import CascadeServersPage from "./CascadeServersPage";
import { useAdminI18n } from "../i18n/adminI18n";

const SERVERS_TABS = ["servers", "routers", "cascade"] as const;

export type ServerFilterTone = "all" | "ok" | "err" | "vless" | "clients";
export type ServerKpiTone = "total" | "ok" | "err" | "vless" | "clients";

function serversKpi(servers: ServerDto[]) {
  let sshOk = 0;
  let sshErr = 0;
  let vless = 0;
  let clients = 0;
  for (const s of servers) {
    if (s.last_ssh_ok) sshOk += 1;
    else if (s.last_error) sshErr += 1;
    if (s.vless_deployed) vless += 1;
    const total = s.subscription_users_total ?? 0;
    const missing = s.subscription_users_missing ?? 0;
    clients += Math.max(0, total - missing);
  }
  return { total: servers.length, sshOk, sshErr, vless, clients };
}

function ServersKpi({
  label,
  value,
  loading,
  tone,
  subtitle,
  isActive,
  onClick,
}: {
  label: string;
  value: number;
  loading: boolean;
  tone: ServerKpiTone;
  subtitle?: string;
  isActive?: boolean;
  onClick?: () => void;
}) {
  const animated = useAnimatedNumber(loading ? null : value);
  const icon =
    tone === "total" ? (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="6" rx="2" />
        <rect x="2" y="15" width="20" height="6" rx="2" />
        <circle cx="6" cy="6" r="1" fill="currentColor" />
        <circle cx="6" cy="18" r="1" fill="currentColor" />
      </svg>
    ) : tone === "ok" ? (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <polyline points="9 12 11 14 15 10" />
      </svg>
    ) : tone === "err" ? (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="7.5" x2="12" y2="12.5" />
        <circle cx="12" cy="16" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    ) : tone === "vless" ? (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    ) : (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    );

  const { t } = useAdminI18n();
  return (
    <button
      type="button"
      className={`servers-kpi servers-kpi--${tone}${isActive ? " is-active" : ""}`}
      onClick={onClick}
      title={t("Нажмите для фильтрации: {label}", { label: t(label) })}
    >
      <div className="servers-kpi__head">
        <span className="servers-kpi__icon" aria-hidden>{icon}</span>
        <span className="servers-kpi__label">{t(label)}</span>
      </div>
      <div className="servers-kpi__body">
        <span className={`servers-kpi__value${loading ? " servers-kpi__value--skeleton" : ""}`}>
          {loading ? "—" : (animated ?? 0)}
        </span>
        {subtitle ? <span className="servers-kpi__sub">{t(subtitle)}</span> : null}
      </div>
    </button>
  );
}

export default function ServersPage() {
  const { tab, setTab } = usePanelTabParam("/servers", SERVERS_TABS);
  const { t } = useAdminI18n();
  const [servers, setServers] = useState<ServerDto[]>(() => getCached<ServerDto[]>("admin:servers", 120_000) ?? []);
  const [loading, setLoading] = useState(() => !getCached<ServerDto[]>("admin:servers", 120_000));
  const [refreshing, setRefreshing] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [activity, setActivity] = useState<{ title: string; lines: LogLine[] } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<ServerBusyAction>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [subSettingsServer, setSubSettingsServer] = useState<ServerDto | null>(null);
  const [clientsListServer, setClientsListServer] = useState<ServerDto | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ServerFilterTone>("all");

  const refresh = useCallback(async () => {
    try {
      const s = await listServers();
      setCached("admin:servers", s);
      setServers(s);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    await refresh().catch((e) => setMsg({ type: "err", text: String(e) }));
  };

  useEffect(() => {
    refresh().catch((e) => setMsg({ type: "err", text: String(e) }));
  }, [refresh]);

  const kpi = useMemo(() => serversKpi(servers), [servers]);

  const pendingHostKeys = useMemo(
    () =>
      servers.filter((s) => Boolean(s.ssh_host_key_pending_sha256)).map((s) => ({
        id: s.id,
        name: s.name || s.host,
        host: s.host,
        sha: String(s.ssh_host_key_pending_sha256),
      })),
    [servers],
  );

  const filteredServers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return servers.filter((s) => {
      // Filter by tone
      if (activeFilter === "ok" && !s.last_ssh_ok) return false;
      if (activeFilter === "err" && !s.last_error) return false;
      if (activeFilter === "vless" && !s.vless_deployed) return false;
      if (activeFilter === "clients") {
        const total = s.subscription_users_total ?? 0;
        const missing = s.subscription_users_missing ?? 0;
        if (total - missing <= 0) return false;
      }

      // Search by text
      if (!q) return true;
      const name = (s.name || "").toLowerCase();
      const host = (s.host || "").toLowerCase();
      const cc = (s.country_code || "").toLowerCase();
      const flag = (s.country_flag || "").toLowerCase();
      return name.includes(q) || host.includes(q) || cc.includes(q) || flag.includes(q);
    });
  }, [servers, searchQuery, activeFilter]);

  function appendLog(line: string) {
    setActivity((a) =>
      a ? { ...a, lines: [...a.lines, { msg: line }] } : { title: t("Журнал"), lines: [{ msg: line }] },
    );
  }

  function handleNdjson(_title: string, ev: NdjsonEvent): boolean {
    if (ev.type === "log") {
      appendLog(ev.msg);
      return false;
    }
    if (ev.type === "error") {
      appendLog(`${t("Ошибка:")} ${ev.message}`);
      setMsg({ type: "err", text: ev.message });
      return true;
    }
    if (ev.type === "done") {
      if (ev.ok === false && ev.detail) {
        appendLog(ev.detail);
        setMsg({ type: "err", text: ev.detail });
      } else if (ev.detail) {
        appendLog(ev.detail);
        setMsg({ type: "ok", text: ev.detail });
      } else {
        appendLog(t("Готово."));
        setMsg({ type: "ok", text: t("Операция завершена.") });
      }
      return true;
    }
    return false;
  }

  async function runServerStream(
    serverId: number,
    action: ServerBusyAction,
    title: string,
    run: (emit: (ev: NdjsonEvent) => void) => Promise<void>,
  ) {
    setMsg(null);
    setBusyId(serverId);
    setBusyAction(action);
    setActivity({ title, lines: [] });
    let finished = false;
    try {
      await run((ev) => {
        if (handleNdjson(title, ev)) finished = true;
      });
      if (!finished) appendLog(t("(поток завершён без финального события)"));
    } catch (e) {
      const errText = String(e);
      appendLog(errText);
      setMsg({ type: "err", text: errText });
    } finally {
      setBusyId(null);
      setBusyAction(null);
      await refresh();
    }
  }

  return (
    <>
      <div className="servers-page">
        <PageSectionHero
          title="Серверы"
          helpCards={[
            {
              kicker: "SSH",
              title: "VPS и Xray",
              text: "Подключение по SSH, установка и проверка Xray на серверах панели.",
            },
            {
              kicker: "Протоколы",
              title: "VLESS / HY2",
              text: "Развёртывание протоколов и отображение имени и страны сервера у клиентов.",
            },
            {
              kicker: "Клиенты",
              title: "Подписки",
              text: "Управление тем, какие серверы попадают в VPN-подписки пользователям.",
            },
          ]}
          actions={
            <div className="servers-hero-actions">
                {pendingHostKeys.length > 0 ? (
                  <button
                    type="button"
                    className="ghost"
                    disabled={busyId != null}
                    title={pendingHostKeys
                      .map((p) => `#${p.id} ${p.name}: ${p.sha.slice(0, 16)}…`)
                      .join("\n")}
                    onClick={() => {
                      const lines = pendingHostKeys
                        .map((p) => `• #${p.id} ${p.name} (${p.host})\n  SHA256 ${p.sha.slice(0, 24)}…`)
                        .join("\n");
                      if (
                        !window.confirm(
                          `${t("Подтвердить {count} pending SSH host key?", { count: pendingHostKeys.length })}\n\n${lines}`,
                        )
                      ) {
                        return;
                      }
                      void (async () => {
                        try {
                          const r = await confirmAllPendingHostKeys();
                          setServers(r.servers);
                          setMsg({
                            type: "ok",
                            text: `${t("Подтверждено host key: {count}", { count: r.confirmed_ids.length })}${
                              r.skipped.length ? `, ${t("пропущено: {count}", { count: r.skipped.length })}` : ""
                            }`,
                          });
                        } catch (e) {
                          setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
                        }
                      })();
                    }}
                  >
                    {t("Подтвердить все pending ({count})", { count: pendingHostKeys.length })}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ghost servers-refresh-btn"
                  onClick={() => void handleManualRefresh()}
                  disabled={refreshing || loading}
                  aria-label={t("Обновить список серверов")}
                >
                  <svg
                    className={`servers-refresh-icon ${refreshing ? "is-spinning" : ""}`}
                    viewBox="0 0 24 24"
                    width="15"
                    height="15"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    aria-hidden
                  >
                    <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                  </svg>
                  <span>{refreshing ? t("Обновление…") : t("Обновить")}</span>
                </button>
                <button
                  type="button"
                  className="primary servers-add-btn"
                  onClick={() => setAddModalOpen(true)}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <span>{t("Добавить сервер")}</span>
                </button>
              </div>
          }
        />

            <div className="promo-nav-tabs-wrap" style={{ marginBottom: "0.75rem" }}>
              <div className="survey-segmented" role="tablist" aria-label={t("Подразделы серверов")}>
                <button
                  type="button"
                  role="tab"
                  className={`survey-segmented-btn${tab === "servers" ? " active" : ""}`}
                  aria-selected={tab === "servers"}
                  onClick={() => setTab("servers")}
                >
                  {t("Сервера")}
                  {!loading ? <span className="promo-tab-badge">{servers.length}</span> : null}
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`survey-segmented-btn${tab === "routers" ? " active" : ""}`}
                  aria-selected={tab === "routers"}
                  onClick={() => setTab("routers")}
                >
                  {t("Роутеры")}
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`survey-segmented-btn${tab === "cascade" ? " active" : ""}`}
                  aria-selected={tab === "cascade"}
                  onClick={() => setTab("cascade")}
                >
                  {t("Каскадные сервера")}
                </button>
              </div>
            </div>

            {tab === "routers" ? (
              <RoutersPage />
            ) : tab === "cascade" ? (
              <CascadeServersPage />
            ) : (
            <>
            <div className="servers-kpi-row" aria-label={t("Сводка по серверам")}>
              <ServersKpi
                label="Всего серверов"
                value={kpi.total}
                loading={loading}
                tone="total"
                subtitle="Активных VPS узлов"
                isActive={activeFilter === "all"}
                onClick={() => setActiveFilter("all")}
              />
              <ServersKpi
                label="SSH Online"
                value={kpi.sshOk}
                loading={loading}
                tone="ok"
                subtitle="Связь установлена"
                isActive={activeFilter === "ok"}
                onClick={() => setActiveFilter(activeFilter === "ok" ? "all" : "ok")}
              />
              <ServersKpi
                label="С ошибкой"
                value={kpi.sshErr}
                loading={loading}
                tone="err"
                subtitle="Требуют внимания"
                isActive={activeFilter === "err"}
                onClick={() => setActiveFilter(activeFilter === "err" ? "all" : "err")}
              />
              <ServersKpi
                label="VLESS Reality"
                value={kpi.vless}
                loading={loading}
                tone="vless"
                subtitle="Развёрнут протокол"
                isActive={activeFilter === "vless"}
                onClick={() => setActiveFilter(activeFilter === "vless" ? "all" : "vless")}
              />
              <ServersKpi
                label="В подписках"
                value={kpi.clients}
                loading={loading}
                tone="clients"
                subtitle="Выдаются клиентам"
                isActive={activeFilter === "clients"}
                onClick={() => setActiveFilter(activeFilter === "clients" ? "all" : "clients")}
              />
            </div>

            <div className="servers-filter-toolbar">
              <div className="servers-search-box">
                <svg className="servers-search-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  className="servers-search-input"
                  placeholder={t("Быстрый поиск по имени, IP, стране...")}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={t("Быстрый поиск по имени, IP, стране")}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="servers-search-clear"
                    onClick={() => setSearchQuery("")}
                    title={t("Очистить поиск")}
                    aria-label={t("Очистить поиск")}
                  >
                    ×
                  </button>
                ) : null}
              </div>

              <div className="servers-filter-chips">
                {[
                  { id: "all", label: t("Все ({count})", { count: servers.length }) },
                  { id: "ok", label: `SSH OK (${kpi.sshOk})` },
                  { id: "err", label: t("Ошибки ({count})", { count: kpi.sshErr }) },
                  { id: "vless", label: `VLESS (${kpi.vless})` },
                  { id: "clients", label: t("В подписках ({count})", { count: kpi.clients }) },
                ].map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    className={`servers-filter-chip ${activeFilter === chip.id ? "is-active" : ""}`}
                    onClick={() => setActiveFilter(chip.id as ServerFilterTone)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}
            {activity ? <LiveLogPanel title={activity.title} lines={activity.lines} /> : null}

            {loading ? (
              <section className="panel servers-list-shell">
                <PageLoadingState />
              </section>
            ) : servers.length === 0 ? (
              <section className="panel servers-empty">
                <div className="servers-empty__icon" aria-hidden>
                  <svg viewBox="0 0 48 48" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <rect x="6" y="10" width="36" height="26" rx="4" />
                    <path d="M6 18h36" />
                    <circle cx="14" cy="14" r="1.2" fill="currentColor" stroke="none" />
                    <circle cx="19" cy="14" r="1.2" fill="currentColor" stroke="none" />
                    <path d="M16 28h16M20 32h8" strokeLinecap="round" />
                  </svg>
                </div>
                <h2 className="servers-empty__title">{t("Пока нет серверов")}</h2>
                <p className="servers-empty__text">
                  {t("Добавьте VPS — панель проверит SSH, поставит Xray и развернёт протоколы для подписки.")}
                </p>
                <button type="button" className="primary" onClick={() => setAddModalOpen(true)}>
                  {t("Добавить сервер")}
                </button>
              </section>
            ) : filteredServers.length === 0 ? (
              <section className="panel servers-empty servers-empty--filtered">
                <div className="servers-empty__icon" aria-hidden>
                  <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    <line x1="8" y1="11" x2="14" y2="11" />
                  </svg>
                </div>
                <h2 className="servers-empty__title">{t("Ничего не найдено")}</h2>
                <p className="servers-empty__text">
                  {t("По заданным критериям фильтрации узлы не найдены.")}
                </p>
                <button
                  type="button"
                  className="ghost btn-sm"
                  onClick={() => {
                    setSearchQuery("");
                    setActiveFilter("all");
                  }}
                >
                  {t("Сбросить фильтры")}
                </button>
              </section>
            ) : (
              <div className="server-card-grid">
                {filteredServers.map((s, index) => (
              <ServerCard
                key={s.id}
                server={s}
                index={index}
                disabled={busyId === s.id}
                busyAction={busyId === s.id ? busyAction : null}
                onNotify={(type, text) => setMsg({ type, text })}
                onServerUpdated={(srv) => {
                  setServers((rows) => rows.map((r) => (r.id === srv.id ? srv : r)));
                }}
                onStreamAction={(action, title, run) => {
                  void runServerStream(s.id, action as any, title, run);
                }}
                onSave={async (newName, newHost, cc) => {
                  setMsg(null);
                  setBusyId(s.id);
                  setBusyAction("save");
                  try {
                    await patchServer(s.id, { name: newName, host: newHost, country_code: cc });
                    setMsg({
                      type: "ok",
                      text: t("Сервер сохранён. Клиентам обновите подписку, если меняли IP или имя."),
                    });
                    await refresh();
                  } finally {
                    setBusyId(null);
                    setBusyAction(null);
                  }
                }}
                onOpenSubscriptionSettings={() => setSubSettingsServer(s)}
                onOpenClientsList={() => setClientsListServer(s)}
                onTestSsh={() =>
                  void runServerStream(s.id, "ssh", `SSH: ${s.host}`, async (emit) => {
                    await testServerStream(s.id, emit);
                  })
                }
                onInstallXray={() =>
                  void runServerStream(s.id, "xray", t("Установка Xray: {host}", { host: s.host }), async (emit) => {
                    await installXrayStream(s.id, emit);
                  })
                }
                onDeployVless={() =>
                  void runServerStream(s.id, "vless", `VLESS: ${s.host}`, async (emit) => {
                    await deployVlessStream(s.id, emit);
                  })
                }
                onToggleVlessSubscriptions={() => {
                  const enable = !s.vless_in_subscriptions;
                  const msgText = enable
                    ? t("Добавить VLESS «{name}» в подписки клиентов, у которых выбран этот сервер?", { name: s.name || s.host })
                    : t("Убрать VLESS «{name}» из подписок? Hysteria2 останется.", { name: s.name || s.host });
                  if (!window.confirm(msgText)) return;
                  void (async () => {
                    setBusyId(s.id);
                    setBusyAction("vlessSubs");
                    setMsg(null);
                    try {
                      await setServerVlessInSubscriptions(s.id, enable);
                      await refresh();
                      setMsg({
                        type: "ok",
                        text: enable
                          ? t("VLESS добавлен в подписки. Клиентам обновите подписку.")
                          : t("VLESS убран из подписок."),
                      });
                    } catch (e) {
                      setMsg({ type: "err", text: String(e) });
                    } finally {
                      setBusyId(null);
                      setBusyAction(null);
                    }
                  })();
                }}
                onConnectHysteria2={() =>
                  void runServerStream(s.id, "hysteria2", `Hysteria2: ${s.host}`, async (emit) => {
                    await connectHysteria2Stream(s.id, emit);
                  })
                }
                onToggleHysteria2Subscriptions={() => {
                  const enable = !s.hysteria2_in_subscriptions;
                  const msgText = enable
                    ? t("Добавить Hysteria2 «{name}» в подписки клиентов, у которых выбран этот сервер?", { name: s.name || s.host })
                    : t("Убрать Hysteria2 «{name}» из подписок? VLESS останется.", { name: s.name || s.host });
                  if (!window.confirm(msgText)) return;
                  void (async () => {
                    setBusyId(s.id);
                    setBusyAction("hy2Subs");
                    setMsg(null);
                    try {
                      await setServerHysteria2InSubscriptions(s.id, enable);
                      await refresh();
                      setMsg({
                        type: "ok",
                        text: enable
                          ? t("Hysteria2 добавлен в подписки. Клиентам обновите подписку.")
                          : t("Hysteria2 убран из подписок."),
                      });
                    } catch (e) {
                      setMsg({ type: "err", text: String(e) });
                    } finally {
                      setBusyId(null);
                      setBusyAction(null);
                    }
                  })();
                }}
                onAddToAllSubscriptions={() => {
                  const n = s.subscription_users_missing ?? 0;
                  if (
                    !window.confirm(
                      t("Добавить «{name}» в подписку у {count} клиентов?", { name: s.name || s.host, count: n }),
                    )
                  ) {
                    return;
                  }
                  void (async () => {
                    setBusyId(s.id);
                    setBusyAction("addSubs");
                    setMsg(null);
                    try {
                      const r = await addServerToAllSubscriptions(s.id);
                      await refresh();
                      setMsg({
                        type: "ok",
                        text:
                          r.updated_users > 0
                            ? t("Сервер добавлен в подписки ({count} клиентов).", { count: r.updated_users })
                            : t("Сервер уже был во всех подписках."),
                      });
                    } catch (e) {
                      setMsg({ type: "err", text: String(e) });
                    } finally {
                      setBusyId(null);
                      setBusyAction(null);
                    }
                  })();
                }}
                onRemoveFromAllSubscriptions={() => {
                  const total = s.subscription_users_total ?? 0;
                  const missing = s.subscription_users_missing ?? 0;
                  const n = Math.max(0, total - missing);
                  if (
                    !window.confirm(
                      t("Убрать «{name}» из подписок у {count} клиентов? Остальные узлы в подписках сохранятся.", {
                        name: s.name || s.host,
                        count: n,
                      }),
                    )
                  ) {
                    return;
                  }
                  void (async () => {
                    setBusyId(s.id);
                    setBusyAction("removeSubs");
                    setMsg(null);
                    try {
                      const r = await removeServerFromAllSubscriptions(s.id);
                      await refresh();
                      setMsg({
                        type: "ok",
                        text:
                          r.updated_users > 0
                            ? t("Сервер убран из подписок ({count} клиентов).", { count: r.updated_users })
                            : t("Сервер уже не был ни в одной подписке."),
                      });
                    } catch (e) {
                      setMsg({ type: "err", text: String(e) });
                    } finally {
                      setBusyId(null);
                      setBusyAction(null);
                    }
                  })();
                }}
                onDelete={async () => {
                  await deleteServer(s.id);
                  await refresh();
                }}
              />
            ))}
          </div>
        )}
            </>
            )}
      </div>

      {subSettingsServer ? (
        <ServerSubscriptionSettingsPanel
          server={subSettingsServer}
          onClose={() => setSubSettingsServer(null)}
          onSaved={(srv) => {
            setServers((rows) => rows.map((r) => (r.id === srv.id ? srv : r)));
          }}
          onToast={(type, text) => setMsg({ type, text })}
        />
      ) : null}

      {clientsListServer ? (
        <ServerClientsModal
          server={clientsListServer}
          onClose={() => setClientsListServer(null)}
        />
      ) : null}

      <AddServerModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSuccess={refresh}
        onToast={(type, text) => setMsg({ type, text })}
      />
    </>
  );
}
