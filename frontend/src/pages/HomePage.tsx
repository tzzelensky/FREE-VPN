import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  fetchDetailedHealth,
  listServers,
  type DetailedHealthDto,
  type ServerDto,
  type UserDto,
} from "../api";
import HomeStatsListModal, { type HomeStatsModalMode } from "../components/HomeStatsListModal";
import HomeTrafficInfoModal from "../components/HomeTrafficInfoModal";
import PanelRknIndicator from "../components/PanelRknIndicator";
import SystemHealthModal, { formatSystemUptime } from "../components/SystemHealthModal";
import ServerLoadSection from "../components/home/ServerLoadSection";
import SystemAvailabilityCard from "../components/home/SystemAvailabilityCard";
import { fetchWithCache, getCached } from "../lib/apiCache";
import {
  computeDashboardStats,
  formatTrafficAmount,
  isExpirySoon,
  isTrafficSoon,
  remainingTrafficGb,
  sumTrafficBytes,
} from "../dashboardStats";
import { useAnimatedNumber } from "../hooks/useAnimatedNumber";
import { PANEL_NAV_SECTIONS } from "../panelNavUtils";
import { usePanelSettings } from "../panelSettingsContext";
import type { PanelSectionKey } from "../panelSettingsTypes";
import { prefetchUsersInBackground, USERS_CACHE_UPDATED_EVENT } from "../usersPrefetch";
import {
  ensureOnlineStatsSynced,
  getOnlineStatsStatus,
  ONLINE_STATS_EVENT,
  type OnlineStatsEventDetail,
} from "../onlineStatsSync";
import { readUsersListCache } from "../usersListCache";
import { useAdminI18n } from "../i18n/adminI18n";

const ATTENTION_LIMIT = 5;

function greetingForHour(hour: number): string {
  if (hour < 5 || hour >= 23) return "Доброй ночи";
  if (hour < 12) return "Доброе утро";
  if (hour < 18) return "Добрый день";
  return "Добрый вечер";
}

function formatExpiry(ms: number, locale: string): string {
  return new Date(ms).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
}

function attentionLine(
  u: UserDto,
  now: number,
  t: (ruText: string, params?: Record<string, string | number>) => string,
  locale: string,
): string {
  const parts: string[] = [];
  if (isExpirySoon(u, now) && u.expiry_time > 0) parts.push(t("до {date}", { date: formatExpiry(u.expiry_time, locale) }));
  if (isTrafficSoon(u)) {
    const gb = remainingTrafficGb(u);
    parts.push(gb != null ? t("осталось {gb} ГБ", { gb }) : t("мало трафика"));
  }
  return parts.join(" · ") || t("Требует внимания");
}

function KpiValue({ value, loading }: { value: number | null; loading: boolean }) {
  const animated = useAnimatedNumber(loading && value == null ? null : (value ?? 0));
  if (loading && value == null) return <span className="home-kpi__value home-kpi__value--skeleton">—</span>;
  return <span className="home-kpi__value">{animated ?? 0}</span>;
}

export default function HomePage() {
  useEffect(() => {
    if (import.meta.env.VITE_FREE_VPN_MANAGED === "1") {
      void fetch("/api/auth/setup-confirm", {
        method: "POST", headers: { "X-Panel-Page": "home" },
      }).catch(() => undefined);
    }
  }, []);
  const { t, dateLocale } = useAdminI18n();
  const panel = usePanelSettings();
  const [users, setUsers] = useState<UserDto[]>(() => readUsersListCache()?.users ?? []);
  const [servers, setServers] = useState<ServerDto[]>(() => getCached<ServerDto[]>("admin:servers", 120_000) ?? []);
  const [usersLoading, setUsersLoading] = useState(() => readUsersListCache() == null);
  const [onlineLoading, setOnlineLoading] = useState(() => getOnlineStatsStatus() !== "ready");
  const [serversLoading, setServersLoading] = useState(() => !getCached<ServerDto[]>("admin:servers", 120_000));
  const [statsModal, setStatsModal] = useState<HomeStatsModalMode | null>(null);
  const [trafficModalOpen, setTrafficModalOpen] = useState(false);
  const [healthModalOpen, setHealthModalOpen] = useState(false);

  const [health, setHealth] = useState<DetailedHealthDto | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const res = await fetchDetailedHealth();
      setHealth(res);
      setHealthError(null);
    } catch (e) {
      setHealthError(e instanceof Error ? e.message : t("Не удалось загрузить состояние системы"));
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const timer = window.setInterval(() => {
      void loadHealth();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadHealth]);

  const visibleKeys = useMemo(() => {
    const keys = new Set<PanelSectionKey>();
    for (const s of PANEL_NAV_SECTIONS) {
      if (panel.settings?.sections[s.key] !== false) keys.add(s.key);
    }
    if (keys.size === 0) {
      for (const s of PANEL_NAV_SECTIONS) keys.add(s.key);
    }
    return keys;
  }, [panel.settings]);

  useEffect(() => {
    let cancelled = false;
    const runUsersPrefetch = () => {
      if (cancelled) return;
      void prefetchUsersInBackground()
        .then((cache) => {
          if (!cancelled) setUsers(cache.users);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setUsersLoading(false);
        });
    };
    const prefetchTimer =
      readUsersListCache() == null ? window.setTimeout(runUsersPrefetch, 150) : null;
    if (prefetchTimer == null) {
      runUsersPrefetch();
    }
    void ensureOnlineStatsSynced({ deferMs: 1500 });
    void fetchWithCache("admin:servers", () => listServers(), {
      ttlMs: 30_000,
      onBackgroundUpdate: (fresh) => {
        if (!cancelled) setServers(fresh);
      },
    })
      .then((list) => {
        if (!cancelled) setServers(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setServersLoading(false);
      });
    const onCache = (e: Event) => {
      const detail = (e as CustomEvent<{ users?: UserDto[] }>).detail;
      if (detail?.users) setUsers(detail.users);
    };
    const onOnline = (e: Event) => {
      const detail = (e as CustomEvent<OnlineStatsEventDetail>).detail;
      if (!detail) return;
      if (detail.status === "loading") {
        setOnlineLoading(true);
        return;
      }
      if (detail.status === "ready") {
        if (detail.users) setUsers(detail.users);
        setOnlineLoading(false);
      }
    };
    window.addEventListener(USERS_CACHE_UPDATED_EVENT, onCache);
    window.addEventListener(ONLINE_STATS_EVENT, onOnline);
    return () => {
      cancelled = true;
      if (prefetchTimer != null) window.clearTimeout(prefetchTimer);
      window.removeEventListener(USERS_CACHE_UPDATED_EVENT, onCache);
      window.removeEventListener(ONLINE_STATS_EVENT, onOnline);
    };
  }, []);

  const stats = useMemo(() => computeDashboardStats(users), [users]);
  const traffic = useMemo(() => sumTrafficBytes(users), [users]);
  const serverRows = useMemo(() => homeServerRows(servers, users), [servers, users]);
  const maxServerClients = useMemo(
    () => serverRows.reduce((m, r) => Math.max(m, r.clients), 0),
    [serverRows],
  );
  const attentionNow = Date.now();
  const attention = useMemo(() => {
    const now = Date.now();
    return users
      .filter((u) => u.enable && (isExpirySoon(u, now) || isTrafficSoon(u)))
      .sort((a, b) => (a.expiry_time || Infinity) - (b.expiry_time || Infinity))
      .slice(0, ATTENTION_LIMIT);
  }, [users]);

  const panelTitle = panel.settings?.panel.title || t("Панель управления");
  const brand = panel.settings?.panel.brandName || panelTitle;
  const showOnline = panel.settings?.ui.showOnlineStatus !== false;
  const greeting = t(greetingForHour(new Date().getHours()));
  const usersVisible = visibleKeys.has("users");
  const serversVisible = visibleKeys.has("servers");
  const isSystemHealthy = health ? health.summary.allHealthy : !healthError;

  return (
    <>
      <div className="home-page">
        <section className="panel home-hero">
          <div className="home-hero__head">
            <div className="home-hero__brand">
              <p className="home-hero__kicker">{greeting}</p>
              <h1 className="home-hero__title">{brand}</h1>
            </div>
            {panel.settings?.security?.rknCheckEnabled && <PanelRknIndicator />}
          </div>

          <div className="home-system" aria-label={t("Состояние системы")}>
            {healthError && !health ? (
              <div className="home-system__error" role="alert">
                <span>{t("Не удалось загрузить состояние системы:")} {healthError}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void loadHealth()}
                  disabled={healthLoading}
                >
                  {t("Повторить")}
                </button>
              </div>
            ) : (
              <div className="home-system__grid">
                <div className="home-system__card">
                  <span className="home-system__label">{t("Статус сервиса")}</span>
                  <span
                    className={`home-system__value${
                      !health
                        ? " home-system__value--muted"
                        : isSystemHealthy
                          ? " home-system__value--ok"
                          : " home-system__value--err"
                    }`}
                  >
                    {!health
                      ? t("Проверка…")
                      : isSystemHealthy
                        ? t("Все службы в норме")
                        : t("Сбоев: {count}", { count: health.summary.failing })}
                  </span>
                </div>

                <div className="home-system__card">
                  <span className="home-system__label">{t("Время работы (Uptime)")}</span>
                  <span className="home-system__value">
                    {health ? formatSystemUptime(health.uptime) : "—"}
                  </span>
                </div>

                <div className="home-system__card">
                  <span className="home-system__label">{t("Память Node.js (RSS / Heap)")}</span>
                  <span className="home-system__value">
                    {health
                      ? `${health.process.memoryUsage.rssMb} ${t("МБ")} / ${health.process.memoryUsage.heapUsedMb} ${t("МБ")}`
                      : "—"}
                  </span>
                </div>

                <div className="home-system__card">
                  <span className="home-system__label">{t("Хранилище данных")}</span>
                  <span className="home-system__value home-system__value--upper">
                    {health ? health.storage.mode || "JSON" : "—"}
                  </span>
                </div>
              </div>
            )}

            <div className="home-hero__footer">
              <button
                type="button"
                className="home-system__refresh"
                onClick={() => void loadHealth()}
                disabled={healthLoading}
                title={t("Обновить состояние системы")}
              >
                {healthLoading ? t("Обновляем…") : t("Обновить")}
              </button>

              <button
                type="button"
                className={`home-workers-link${!isSystemHealthy ? " is-warn" : ""}`}
                onClick={() => setHealthModalOpen(true)}
                title={t("Показать фоновые процессы и их описание")}
              >
                <span
                  className={`home-workers-link__dot${isSystemHealthy ? " is-ok" : " is-err"}`}
                  aria-hidden
                />
                <span>{t("Фоновые процессы")}</span>
                {health ? (
                  <span className="home-workers-link__count">
                    {health.summary.healthy}/{health.summary.total}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
        </section>

        <section
          className={`home-kpi-grid${!showOnline ? " home-kpi-grid--3" : ""}`}
          aria-label={t("Сводка")}
        >
          <KpiCard
            label={t("Клиентов")}
            value={stats.totalClients}
            loading={usersLoading}
            to={usersVisible ? "/users/active" : undefined}
            tone="total"
          />
          {showOnline ? (
            <KpiCard
              label={t("Онлайн")}
              value={onlineLoading ? 0 : stats.onlineCount}
              loading={onlineLoading}
              onClick={usersVisible ? () => setStatsModal("online") : undefined}
              tone="online"
            />
          ) : null}
          <KpiCard
            label={t("Скоро истечёт")}
            value={stats.expiringSoonCount}
            loading={usersLoading}
            onClick={usersVisible ? () => setStatsModal("warn") : undefined}
            tone="warn"
          />
          <TrafficKpiCard
            total={traffic.total}
            up={traffic.up}
            down={traffic.down}
            loading={usersLoading}
            onClick={() => setTrafficModalOpen(true)}
          />
        </section>

        <ServerLoadSection />
        <SystemAvailabilityCard />

        <div className="home-split">
          <section className="panel home-attention">
            <div className="home-attention__head">
              <h2 className="home-section-title">{t("Истекающие подписки")}</h2>
              {usersVisible ? (
                <Link to="/users/active" className="home-attention__all">
                  {t("Все в Пользователях")}
                </Link>
              ) : null}
            </div>
            {attention.length === 0 ? (
              <p className="home-attention__empty">{t("Истекающих подписок нет — всё спокойно.")}</p>
            ) : (
              <ul className="home-attention__list">
                {attention.map((u) => (
                  <li key={u.id}>
                    <Link
                      to={usersVisible ? `/users/active?user=${u.id}` : "/home"}
                      className="home-attention__row"
                    >
                      <span className="home-attention__name">{u.name}</span>
                      <span className="home-attention__meta">{attentionLine(u, attentionNow, t, dateLocale)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel home-servers">
            <div className="home-attention__head">
              <h2 className="home-section-title">
                {t("Серверы")}
                {servers.length > 0 ? (
                  <span className="home-servers__count">{servers.length}</span>
                ) : null}
              </h2>
              {serversVisible ? (
                <Link to="/servers" className="home-attention__all">
                  {t("Все серверы")}
                </Link>
              ) : null}
            </div>
            {serversLoading && servers.length === 0 ? (
              <p className="home-attention__empty">{t("Загрузка узлов…")}</p>
            ) : serverRows.length === 0 ? (
              <p className="home-attention__empty">{t("Серверов пока нет — добавьте узел в разделе «Сервера».")}</p>
            ) : (
              <ul className="home-servers__list">
                {serverRows.map((row) => {
                  const pct = maxServerClients > 0 ? Math.round((row.clients / maxServerClients) * 100) : 0;
                  const inner = (
                    <>
                      <span className="home-servers__flag" aria-hidden>
                        {row.flag || "•"}
                      </span>
                      <span className="home-servers__body">
                        <span className="home-servers__name">{row.name}</span>
                        <span className="home-servers__host">{row.host}</span>
                        <span className="home-servers__meta">
                          <span className={`home-servers__badge home-servers__badge--${row.sshTone}`}>{t(row.sshText)}</span>
                          {row.stack.map((tag) => (
                            <span key={tag} className="home-servers__badge home-servers__badge--ok">
                              {tag}
                            </span>
                          ))}
                        </span>
                        <span className="home-servers__bar" aria-hidden>
                          <span className="home-servers__bar-fill" style={{ width: `${pct}%` }} />
                        </span>
                      </span>
                      <span className="home-servers__clients">
                        <strong>{row.clients}</strong>
                        <span>{t("кл.")}</span>
                      </span>
                    </>
                  );
                  return (
                    <li key={row.id}>
                      {serversVisible ? (
                        <Link to="/servers" className="home-servers__row">
                          {inner}
                        </Link>
                      ) : (
                        <div className="home-servers__row home-servers__row--static">{inner}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
      {statsModal ? (
        <HomeStatsListModal
          mode={statsModal}
          users={users}
          usersVisible={usersVisible}
          onClose={() => setStatsModal(null)}
        />
      ) : null}
      {trafficModalOpen ? (
        <HomeTrafficInfoModal
          total={traffic.total}
          up={traffic.up}
          down={traffic.down}
          onClose={() => setTrafficModalOpen(false)}
        />
      ) : null}
      <SystemHealthModal
        isOpen={healthModalOpen}
        onClose={() => setHealthModalOpen(false)}
        initialData={health}
        onDataUpdate={setHealth}
      />
    </>
  );
}

function TrafficKpiCard({
  total,
  up,
  down,
  loading,
  onClick,
}: {
  total: number;
  up: number;
  down: number;
  loading: boolean;
  onClick?: () => void;
}) {
  const { t } = useAdminI18n();
  const inner = (
    <>
      <span className="home-kpi__label">{t("Трафик")}</span>
      {loading && total === 0 ? (
        <span className="home-kpi__value home-kpi__value--skeleton">—</span>
      ) : (
        <span className="home-kpi__value">{formatTrafficAmount(total)}</span>
      )}
      <span className="home-kpi__hint">
        {t("по серверам")} · ↑ {formatTrafficAmount(up)} · ↓ {formatTrafficAmount(down)}
      </span>
    </>
  );
  const cls = `home-kpi home-kpi--traffic${onClick ? " home-kpi--link" : ""}`;
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}

function KpiCard({
  label,
  value,
  loading,
  to,
  onClick,
  tone,
}: {
  label: string;
  value: number;
  loading: boolean;
  to?: string;
  onClick?: () => void;
  tone: "total" | "online" | "warn";
}) {
  const inner = (
    <>
      <span className="home-kpi__label">{label}</span>
      <KpiValue value={loading && value === 0 ? null : value} loading={loading} />
    </>
  );
  const interactive = Boolean(to || onClick);
  const cls = `home-kpi home-kpi--${tone}${interactive ? " home-kpi--link" : ""}`;
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick}>
        {inner}
      </button>
    );
  }
  if (to) {
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    );
  }
  return <div className={cls}>{inner}</div>;
}

type HomeServerRow = {
  id: number;
  name: string;
  host: string;
  flag: string;
  clients: number;
  sshTone: "ok" | "warn" | "bad";
  sshText: string;
  stack: string[];
};

function sshStatus(server: ServerDto): { tone: "ok" | "warn" | "bad"; text: string } {
  if (server.last_ssh_ok) return { tone: "ok", text: "SSH OK" };
  if (server.last_error) return { tone: "bad", text: "SSH error" };
  return { tone: "warn", text: "Не проверялся" };
}

function serverStack(server: ServerDto): string[] {
  const tags: string[] = [];
  if (server.vless_deployed) tags.push("VLESS");
  if (server.hysteria2_deployed) tags.push("Hy2");
  return tags;
}

function userOnServer(u: UserDto, serverId: number, deployedIds: Set<number>): boolean {
  const ids = u.subscription_server_ids ?? [];
  if (ids.length > 0) return ids.includes(serverId);
  return deployedIds.has(serverId);
}

function homeServerRows(servers: ServerDto[], users: UserDto[]): HomeServerRow[] {
  const deployedIds = new Set(
    servers.filter((s) => s.vless_deployed || s.hysteria2_deployed).map((s) => s.id),
  );
  return servers.map((s) => {
    const ssh = sshStatus(s);
    const counted =
      typeof s.subscription_users_total === "number"
        ? s.subscription_users_total
        : users.filter((u) => userOnServer(u, s.id, deployedIds)).length;
    return {
      id: s.id,
      name: s.name || s.host,
      host: s.host,
      flag: s.country_flag || "",
      clients: counted,
      sshTone: ssh.tone,
      sshText: ssh.text,
      stack: serverStack(s),
    };
  });
}
