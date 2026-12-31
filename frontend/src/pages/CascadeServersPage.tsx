import { useCallback, useEffect, useRef, useState } from "react";
import {
  activateCascadeServer,
  checkCascadeServer,
  createCascadeServer,
  deleteCascadeServer,
  fetchConfigVaultCascadeStatus,
  listCascadeServers,
  saveCascadeFailoverSetting,
  syncConfigVaultCascade,
  updateCascadeServer,
  type CascadeServerDto,
  type CascadeServerInputDto,
  type CascadeServersPayloadDto,
  type ConfigVaultCascadeStatusDto,
} from "../api";
import PageLoadingState from "../components/PageLoadingState";
import SettingsToggleRow from "../components/SettingsToggleRow";
import Spinner from "../components/Spinner";
import CascadeServerModal from "../components/cascade/CascadeServerModal";
import { formatCardDate } from "../lib/vaultUtils";
import "../components/cascade/CascadeServersPage.css";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

type Busy = { id: number; action: "activate" | "check" | "delete" | "sync" } | null;
type LiveSync = NonNullable<ConfigVaultCascadeStatusDto["live_sync"]>;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function memLine(info: CascadeServerDto["last_check_info"]): string | null {
  if (!info || info.mem_total_mb == null) return null;
  const used = info.mem_available_mb != null ? info.mem_total_mb - info.mem_available_mb : null;
  return used != null ? `${used} / ${info.mem_total_mb} ${adminT("МБ")}` : `${info.mem_total_mb} ${adminT("МБ")}`;
}

function SshBadge({ s }: { s: CascadeServerDto }) {
  if (s.last_check_ok == null) return <span className="pill">{adminT("SSH не проверялся")}</span>;
  return s.last_check_ok ? (
    <span className="pill ok" title={s.last_check_at ? adminT("Проверено {dt}", { dt: formatCardDate(s.last_check_at) }) : undefined}>
      SSH ok{s.last_check_latency_ms != null ? ` · ${(s.last_check_latency_ms / 1000).toFixed(1)} ${adminT("с")}` : ""}
    </span>
  ) : (
    <span className="pill bad" title={s.last_check_error ?? undefined}>
      {adminT("SSH недоступен")}
    </span>
  );
}

function XrayBadge({ s }: { s: CascadeServerDto }) {
  if (!s.last_check_ok || !s.last_check_info) return null;
  return s.last_check_info.xray_active ? (
    <span className="pill ok">{adminT("Xray каскада работает")}</span>
  ) : (
    <span className="pill">{adminT("Xray каскада не запущен")}</span>
  );
}

function SyncBadge({ s }: { s: CascadeServerDto }) {
  if (!s.last_sync_status) return <span className="pill">{adminT("Не синхронизирован")}</span>;
  return s.last_sync_status === "ok" ? (
    <span className="pill ok">{adminT("Синхронизирован {dt}", { dt: formatCardDate(s.last_synced_at) })}</span>
  ) : (
    <span className="pill bad" title={s.last_sync_error ?? undefined}>
      {adminT("Ошибка синхронизации")}
    </span>
  );
}

export default function CascadeServersPage() {
  const { t } = useAdminI18n();
  const [data, setData] = useState<CascadeServersPayloadDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [live, setLive] = useState<LiveSync | null>(null);
  const [modal, setModal] = useState<{ open: boolean; server: CascadeServerDto | null }>({ open: false, server: null });
  const [savingFailover, setSavingFailover] = useState(false);
  const pollRef = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await listCascadeServers());
    } catch (e) {
      setMsg({ type: "err", text: errText(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      if (pollRef.current != null) window.clearInterval(pollRef.current);
    };
  }, [reload]);

  // Пока идёт синхронизация на мосту — показываем этап из live_sync.
  // autoStop: синхронизацию запустили не с этой вкладки — по её окончании просто обновляем данные.
  function startLivePoll(autoStop = false) {
    if (pollRef.current != null) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(() => {
      void fetchConfigVaultCascadeStatus()
        .then((r) => {
          const inProgress = Boolean(r.status.live_sync?.in_progress);
          setLive(inProgress ? r.status.live_sync! : null);
          if (!inProgress && autoStop) {
            stopLivePoll();
            void reload();
          }
        })
        .catch(() => undefined);
    }, 1500);
  }

  const syncRunning = Boolean(data?.status.live_sync?.in_progress);
  useEffect(() => {
    if (syncRunning && busy == null && pollRef.current == null) {
      setLive(data?.status.live_sync ?? null);
      startLivePoll(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncRunning]);
  function stopLivePoll() {
    if (pollRef.current != null) window.clearInterval(pollRef.current);
    pollRef.current = null;
    setLive(null);
  }

  const servers = data?.servers ?? [];
  const active = servers.find((s) => s.is_active) ?? null;
  const others = servers.filter((s) => !s.is_active);
  const status = data?.status;

  async function handleActivate(s: CascadeServerDto) {
    const syncNote = data?.cascade_enabled
      ? t("Xray каскада будет развёрнут на новом мосту, каскадные ссылки в подписках клиентов переключатся на него.")
      : t("Каскад сейчас выключен — параметры моста просто станут текущими, синхронизации не будет.");
    if (!window.confirm(`${t("Сделать активным «{name}» ({host})?", { name: s.name, host: s.resolved_host ?? "—" })}\n\n${syncNote}`)) return;
    setBusy({ id: s.id, action: "activate" });
    setMsg(null);
    if (data?.cascade_enabled) startLivePoll();
    try {
      const r = await activateCascadeServer(s.id);
      setData(r);
      if (r.sync && !r.sync.ok) {
        setMsg({ type: "err", text: t("Мост «{name}» активен, но синхронизация не удалась: {error}", { name: s.name, error: r.sync.error ?? t("ошибка") }) });
      } else {
        setMsg({
          type: "ok",
          text: r.sync
            ? t("Активный мост — «{name}». Каскад развёрнут: {keys} ключей, {users} пользователей.", {
                name: s.name,
                keys: r.sync.outbounds_count,
                users: r.sync.users_count,
              })
            : t("Активный мост — «{name}».", { name: s.name }),
        });
      }
    } catch (e) {
      setMsg({ type: "err", text: errText(e) });
    } finally {
      stopLivePoll();
      setBusy(null);
    }
  }

  async function handleCheck(s: CascadeServerDto) {
    setBusy({ id: s.id, action: "check" });
    setMsg(null);
    try {
      const r = await checkCascadeServer(s.id);
      setData(r);
      const after = r.servers.find((x) => x.id === s.id);
      setMsg(
        after?.last_check_ok
          ? { type: "ok", text: t("«{name}»: SSH доступен{host}.", { name: s.name, host: after.last_check_info?.hostname ? ` (${after.last_check_info.hostname})` : "" }) }
          : { type: "err", text: `«${s.name}»: ${after?.last_check_error ?? t("SSH недоступен")}` },
      );
    } catch (e) {
      setMsg({ type: "err", text: errText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function handleSync() {
    if (!active) return;
    setBusy({ id: active.id, action: "sync" });
    setMsg(null);
    startLivePoll();
    try {
      const r = await syncConfigVaultCascade();
      setMsg(
        r.ok
          ? {
              type: "ok",
              text: t("Каскад синхронизирован: {keys} ключей (+AI {ai}), {users} пользователей.", {
                keys: r.outbounds_count,
                ai: r.ai_outbounds_count,
                users: r.users_count,
              }),
            }
          : { type: "err", text: r.error ?? t("Синхронизация не удалась") },
      );
      await reload();
    } catch (e) {
      setMsg({ type: "err", text: errText(e) });
    } finally {
      stopLivePoll();
      setBusy(null);
    }
  }

  async function handleDelete(s: CascadeServerDto) {
    if (!window.confirm(t("Удалить каскадный сервер «{name}»? На самом мосту ничего не изменится.", { name: s.name }))) return;
    setBusy({ id: s.id, action: "delete" });
    setMsg(null);
    try {
      setData(await deleteCascadeServer(s.id));
      setMsg({ type: "ok", text: t("«{name}» удалён из списка.", { name: s.name }) });
    } catch (e) {
      setMsg({ type: "err", text: errText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmit(input: CascadeServerInputDto) {
    const editing = modal.server;
    try {
      const r = editing ? await updateCascadeServer(editing.id, input) : await createCascadeServer(input);
      setData(r);
      setModal({ open: false, server: null });
      if (r.sync && !r.sync.ok) {
        setMsg({ type: "err", text: t("Сохранено, но синхронизация активного моста не удалась: {error}", { error: r.sync.error ?? t("ошибка") }) });
      } else if (r.sync) {
        setMsg({ type: "ok", text: t("Сохранено, каскад переразвёрнут на активном мосту.") });
      } else {
        setMsg({ type: "ok", text: editing ? t("Каскадный сервер сохранён.") : t("Мост «{name}» добавлен.", { name: input.name ?? "" }) });
      }
    } catch (e) {
      // Ошибку покажет модалка — форма остаётся открытой для исправления
      throw new Error(errText(e));
    }
  }

  const isBusy = (id: number, action?: NonNullable<Busy>["action"]) =>
    busy != null && busy.id === id && (action == null || busy.action === action);

  if (loading) {
    return (
      <section className="panel">
        <PageLoadingState />
      </section>
    );
  }

  async function handleToggleAutoFailover() {
    setSavingFailover(true);
    setMsg(null);
    try {
      const next = !data?.auto_failover_enabled;
      const r = await saveCascadeFailoverSetting(next);
      setData(r);
      setMsg({
        type: "ok",
        text: next
          ? t("Авто-переключение на резервный РУ-мост включено.")
          : t("Авто-переключение на резервный РУ-мост выключено."),
      });
    } catch (e) {
      setMsg({ type: "err", text: errText(e) });
    } finally {
      setSavingFailover(false);
    }
  }

  return (
    <div className="cascade-page">
      {msg ? (
        <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`} role="status">
          {msg.text}
        </div>
      ) : null}

      <section className="panel" style={{ marginBottom: "1rem" }}>
        <SettingsToggleRow
          label={t("Авто-переключение на резервный мост")}
          hint={
            servers.length >= 2
              ? t("После 3 последовательных сбоев активного РУ-моста трафик автоматически переключается на живой резервный мост (cooldown 1 ч, откат при ошибке синка).")
              : t("Для работы авто-переключения нужно добавить минимум 2 РУ-моста (сейчас: {n}).", { n: servers.length })
          }
          on={Boolean(data?.auto_failover_enabled)}
          disabled={savingFailover}
          onToggle={() => void handleToggleAutoFailover()}
        />
      </section>

      {live || busy?.action === "activate" || busy?.action === "sync" ? (
        <div className="cascade-live" role="status">
          <div className="cascade-live__row">
            <span>
              <strong>
                {busy?.action === "activate"
                  ? t("Переключение на «{name}»", { name: servers.find((x) => x.id === busy.id)?.name ?? t("мост") })
                  : t("Синхронизация каскада")}
              </strong>
              {" · "}
              {live?.stage || t("Подготовка…")}
            </span>
            {live ? (
              <span>
                {live.step}/{live.total_steps}
              </span>
            ) : null}
          </div>
          <div className="cascade-live__bar">
            <span style={{ width: `${live ? Math.round((live.step / Math.max(1, live.total_steps)) * 100) : 4}%` }} />
          </div>
        </div>
      ) : null}

      {/* ── Активный мост ───────────────────────────── */}
      {active ? (
        <section className="cascade-active" aria-label={t("Активный каскадный сервер")}>
          <div className="cascade-active__head">
            <div className="cascade-active__title-wrap">
              <span className="cascade-active__eyebrow">
                <span className={`cascade-dot${status?.ready_for_subscriptions ? " is-on" : ""}`} aria-hidden />
                {t("Активный мост")}
              </span>
              <h3 className="cascade-active__title">{active.name}</h3>
              <div className="cascade-active__host">
                {active.resolved_host ?? "—"}
                {active.source === "manual" ? `  ·  SSH ${active.ssh_user}, ${t("порт")} ${active.ssh_port}` : ""}
                {active.panel_server_name ? `  ·  ${t("сервер панели «{name}»", { name: active.panel_server_name })}` : ""}
              </div>
            </div>
            <div className="cascade-active__actions">
              <button
                type="button"
                className="ghost"
                onClick={() => void handleCheck(active)}
                disabled={busy != null}
              >
                {isBusy(active.id, "check") ? <Spinner /> : null}
                {t("Проверить SSH")}
              </button>
              <button type="button" className="ghost" onClick={() => setModal({ open: true, server: active })} disabled={busy != null}>
                {t("Изменить")}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void handleSync()}
                disabled={busy != null || !data?.cascade_enabled}
                title={data?.cascade_enabled ? undefined : t("Каскад выключен в Хранилище конфигов")}
              >
                {isBusy(active.id, "sync") ? <Spinner /> : null}
                {t("Синхронизировать")}
              </button>
            </div>
          </div>

          <div className="cascade-active__badges">
            <span className={`pill ${data?.cascade_enabled ? "ok" : ""}`}>
              {t("Каскад")} {data?.cascade_enabled ? t("включён") : t("выключен")}
            </span>
            {data?.cascade_enabled ? (
              <span className={`pill ${status?.ready_for_subscriptions ? "ok" : "bad"}`}>
                {status?.ready_for_subscriptions ? t("Выдаётся в подписках") : t("Не выдаётся в подписках")}
              </span>
            ) : null}
            <SyncBadge s={active} />
            <SshBadge s={active} />
            <XrayBadge s={active} />
          </div>


          {active.last_sync_status === "fail" && active.last_sync_error ? (
            <div className="cascade-active__error">{active.last_sync_error}</div>
          ) : null}

          <div className="cascade-stats">
            <div className="cascade-stat">
              <span className="cascade-stat__label">{t("Входы на мосту")}</span>
              <span className="cascade-stat__value">
                :{active.main_port} · :{active.ai_port}
                {active.auto_port ? ` · :${active.auto_port}` : ""}
              </span>
              <span className="cascade-stat__sub">{t("основной · +AI · KK-Auto")}</span>
            </div>
            <div className="cascade-stat">
              <span className="cascade-stat__label">{t("Ключи в каскаде")}</span>
              <span className="cascade-stat__value">
                {active.last_synced_outbounds_count}
                {active.last_synced_ai_outbounds_count ? ` / +AI ${active.last_synced_ai_outbounds_count}` : ""}
              </span>
              <span className="cascade-stat__sub">
                {t("пул")} {status?.pool_mode === "manual" ? t("вручную") : t("авто")}: {status?.pool_total ?? 0}
              </span>
            </div>
            <div className="cascade-stat">
              <span className="cascade-stat__label">{t("Пользователи")}</span>
              <span className="cascade-stat__value">{active.last_synced_users_count}</span>
              <span className="cascade-stat__sub">
                {active.trial_ports_count ? t("+ {count} пробных портов", { count: active.trial_ports_count }) : t("на мосту")}
              </span>
            </div>
            <div className="cascade-stat">
              <span className="cascade-stat__label">{t("Мост")}</span>
              <span className="cascade-stat__value">{memLine(active.last_check_info) ?? "—"}</span>
              <span className="cascade-stat__sub">
                {active.last_check_info?.uptime ? `${t("аптайм")} ${active.last_check_info.uptime}` : t("проверьте SSH")}
              </span>
            </div>
          </div>
          {active.note ? <div className="cascade-note">{active.note}</div> : null}
        </section>
      ) : (
        <section className="panel">
          <div className="panel-body cascade-empty">
            <div className="cascade-empty__title">{t("Каскадный сервер не задан")}</div>
            <p>
              {t("Добавьте РУ-мост: клиенты подключаются к нему, а он пересылает трафик на зарубежные ключи из Хранилища конфигов. Первый добавленный мост сразу станет активным.")}
            </p>
            <button type="button" className="primary" onClick={() => setModal({ open: true, server: null })}>
              {t("Добавить мост")}
            </button>
          </div>
        </section>
      )}

      {/* ── Все мосты ───────────────────────────────── */}
      {servers.length > 0 ? (
        <>
          <div className="cascade-list-head">
            <div>
              <h3 className="cascade-list-head__title">
                {t("Резервные мосты")} <span className="promo-tab-badge">{others.length}</span>
              </h3>
              <p className="cascade-list-head__sub">
                {t("Переключение переносит каскад на выбранный мост и обновляет каскадные ссылки в подписках. Пул ключей и подписи общие для всех мостов.")}
              </p>
            </div>
            <button type="button" className="primary" onClick={() => setModal({ open: true, server: null })} disabled={busy != null}>
              {t("+ Добавить мост")}
            </button>
          </div>

          {others.length === 0 ? (
            <div className="cascade-empty-inline">
              {t("Резервных мостов пока нет. Добавьте второй мост, чтобы быстро переключить каскад, если текущий IP заблокируют.")}
            </div>
          ) : (
            <div className="cascade-grid">
              {others.map((s) => (
                <article key={s.id} className={`cascade-card${isBusy(s.id) ? " is-busy" : ""}`}>
                  <div className="cascade-card__head">
                    <div className="cascade-card__title">{s.name}</div>
                    <span className="cascade-card__source">{s.source === "server" ? t("Сервер панели") : t("Вручную")}</span>
                  </div>
                  <div className="cascade-card__host">
                    {s.resolved_host ?? "—"}
                    {s.panel_server_missing ? ` · ${t("сервер панели удалён")}` : ""}
                  </div>
                  <div className="cascade-card__badges">
                    <SshBadge s={s} />
                    <XrayBadge s={s} />
                    {s.last_synced_at ? <SyncBadge s={s} /> : null}
                  </div>
                  <dl className="cascade-card__meta">
                    <div>
                      <dt>{t("Входы")}</dt>
                      <dd>
                        :{s.main_port} · :{s.ai_port}
                        {s.auto_port ? ` · :${s.auto_port}` : ""}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("Память")}</dt>
                      <dd>{memLine(s.last_check_info) ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>Reality</dt>
                      <dd>{s.reality_public_key ? `pbk ${s.reality_public_key.slice(0, 6)}…` : t("от активного")}</dd>
                    </div>
                  </dl>
                  {s.note ? <div className="cascade-note">{s.note}</div> : null}
                  <div className="cascade-card__actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => void handleActivate(s)}
                      disabled={busy != null || s.panel_server_missing}
                    >
                      {isBusy(s.id, "activate") ? <Spinner /> : null}
                      {isBusy(s.id, "activate") ? t("Переключаем…") : t("Сделать активным")}
                    </button>
                    <button type="button" className="ghost" onClick={() => void handleCheck(s)} disabled={busy != null}>
                      {isBusy(s.id, "check") ? <Spinner /> : null}
                      {t("Проверить")}
                    </button>
                    <button type="button" className="ghost" onClick={() => setModal({ open: true, server: s })} disabled={busy != null}>
                      {t("Изменить")}
                    </button>
                    <button
                      type="button"
                      className="ghost danger"
                      onClick={() => void handleDelete(s)}
                      disabled={busy != null}
                      aria-label={t("Удалить {name}", { name: s.name })}
                    >
                      {t("Удалить")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      ) : null}

      <CascadeServerModal
        open={modal.open}
        server={modal.server}
        panelServers={data?.panel_servers ?? []}
        onClose={() => setModal({ open: false, server: null })}
        onSubmit={handleSubmit}
      />
    </div>
  );
}
