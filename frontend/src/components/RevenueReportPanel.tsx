import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createRevenueEntry,
  deleteRevenueEntry,
  listUsers,
  loadRevenueReport,
  patchRevenueAmount,
  type RevenueReportDto,
  type RevenueReportRowDto,
  type UserDto,
} from "../api";
import PageLoadingState from "./PageLoadingState";
import Spinner from "./Spinner";
import { usePanelSettings } from "../panelSettingsContext";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import { DEFAULT_TIMEZONE } from "../lib/timezone";

function ymdMonthInTimezone(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date(ts))
    .slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map((x) => Number(x));
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  const yy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${yy}-${mm}`;
}

function formatMonthLabel(month: string, lang: string): string {
  const [y, m] = month.split("-").map((x) => Number(x));
  if (!Number.isFinite(y) || !Number.isFinite(m)) return month;
  const d = new Date(Date.UTC(y, m - 1, 1));
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  return d.toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
}

function formatWhen(iso: string | null, timeZone: string, lang: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  return d.toLocaleString(locale, {
    timeZone,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function channelLabel(channel: string): string {
  if (channel === "webapp") return "WebApp";
  if (channel === "admin") return adminT("Админ");
  return adminT("Бот");
}

function kindLabel(kind: string): string {
  if (kind === "topup") return adminT("Докупка");
  if (kind === "test") return adminT("Тест");
  if (kind === "combo") return adminT("Комбо");
  return adminT("Подписка");
}

function clientLabel(row: RevenueReportRowDto): string {
  const name = row.target_user_name?.trim();
  if (name) return name;
  return row.payer_name || "—";
}

export default function RevenueReportPanel({ onMutate }: { onMutate?: () => void } = {}) {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const panel = usePanelSettings();
  const timeZone = panel.settings?.ui.timezone?.trim() || DEFAULT_TIMEZONE;
  const currentMonth = useMemo(() => ymdMonthInTimezone(Date.now(), timeZone), [timeZone]);
  const [month, setMonth] = useState(currentMonth);
  const [report, setReport] = useState<RevenueReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftAmount, setDraftAmount] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [addUserIds, setAddUserIds] = useState<number[]>([]);
  const [addAmount, setAddAmount] = useState("");
  const [addDate, setAddDate] = useState("");
  const [adding, setAdding] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const refresh = useCallback(async (m: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadRevenueReport(m);
      setReport(data);
    } catch (e) {
      setError(String(e));
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(month);
  }, [month, refresh]);

  useEffect(() => {
    void listUsers()
      .then((rows) => setUsers(rows.filter((u) => !u.exclude_from_revenue)))
      .catch(() => setUsers([]));
  }, []);

  function startEdit(row: RevenueReportRowDto) {
    setEditingId(row.id);
    setDraftAmount(String(row.amount_rub));
  }

  function cancelEdit() {
    setEditingId(null);
    setDraftAmount("");
  }

  async function saveEdit(row: RevenueReportRowDto) {
    const amount = Math.round(Number(draftAmount.replace(",", ".")));
    if (!Number.isFinite(amount) || amount < 0) {
      setError(t("Сумма должна быть числом ≥ 0"));
      return;
    }
    setSavingId(row.id);
    setError(null);
    try {
      const res = await patchRevenueAmount(row.id, amount);
      setReport((prev) => {
        if (!prev) return prev;
        const rows = prev.rows.map((r) => (r.id === row.id ? { ...r, ...res.row } : r));
        const total_rub = rows.reduce((s, r) => s + Math.max(0, Math.round(r.amount_rub) || 0), 0);
        const by_channel = { chat: 0, webapp: 0, admin: 0 };
        for (const r of rows) {
          const a = Math.max(0, Math.round(r.amount_rub) || 0);
          if (r.channel === "webapp") by_channel.webapp += a;
          else if (r.channel === "admin") by_channel.admin += a;
          else by_channel.chat += a;
        }
        return { ...prev, rows, total_rub, count: rows.length, by_channel };
      });
      cancelEdit();
      onMutate?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setSavingId(null);
    }
  }

  async function onAddManual() {
    const amount = Math.round(Number(String(addAmount).replace(",", ".")));
    if (addUserIds.length === 0) {
      setError(t("Выберите хотя бы одного клиента"));
      return;
    }
    if (!Number.isFinite(amount) || amount < 0) {
      setError(t("Сумма должна быть числом ≥ 0"));
      return;
    }
    setAdding(true);
    setError(null);
    try {
      const completed_at = addDate.trim()
        ? new Date(`${addDate.trim()}T12:00:00`).toISOString()
        : undefined;
      await createRevenueEntry({
        user_ids: addUserIds,
        amount_rub: amount,
        ...(completed_at ? { completed_at } : {}),
      });
      setAddAmount("");
      setAddUserIds([]);
      await refresh(month);
      onMutate?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setAdding(false);
    }
  }

  function recomputeFromRows(rows: RevenueReportRowDto[]): Pick<RevenueReportDto, "rows" | "total_rub" | "count" | "by_channel"> {
    const total_rub = rows.reduce((s, r) => s + Math.max(0, Math.round(r.amount_rub) || 0), 0);
    const by_channel = { chat: 0, webapp: 0, admin: 0 };
    for (const r of rows) {
      const a = Math.max(0, Math.round(r.amount_rub) || 0);
      if (r.channel === "webapp") by_channel.webapp += a;
      else if (r.channel === "admin") by_channel.admin += a;
      else by_channel.chat += a;
    }
    return { rows, total_rub, count: rows.length, by_channel };
  }

  async function onDeleteRow(row: RevenueReportRowDto) {
    if (row.channel !== "admin") return;
    const name = clientLabel(row);
    if (!window.confirm(t("Удалить «{name}» из выручки?", { name }))) return;
    setDeletingId(row.id);
    setError(null);
    try {
      await deleteRevenueEntry(row.id);
      setReport((prev) => {
        if (!prev) return prev;
        return { ...prev, ...recomputeFromRows(prev.rows.filter((r) => r.id !== row.id)) };
      });
      if (editingId === row.id) cancelEdit();
      onMutate?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setDeletingId(null);
    }
  }

  const alreadyInReport = useMemo(() => {
    const ids = new Set<number>();
    for (const row of report?.rows ?? []) {
      const id = Math.floor(Number(row.target_user_id) || 0);
      if (id > 0) ids.add(id);
    }
    return ids;
  }, [report]);

  const availableUsers = useMemo(
    () =>
      [...users]
        .filter((u) => !alreadyInReport.has(u.id))
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [users, alreadyInReport],
  );

  useEffect(() => {
    setAddUserIds((prev) => prev.filter((id) => availableUsers.some((u) => u.id === id)));
  }, [availableUsers]);

  function toggleAddUser(id: number) {
    setAddUserIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  return (
    <section className="panel pay-sess-panel">
      <div className="pay-sess-head">
        <div>
          <h2 className="pay-sess-title">{t("Выручка за месяц")}</h2>
          <p className="pay-sess-sub">
            {t("Подтверждённые оплаты и ручные продления админом. Клиенты с флагом «Не учитывать в выручке» скрыты.")}
          </p>
        </div>
        <div className="pay-sess-head-actions" style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <button type="button" className="btn secondary" onClick={() => setMonth((m) => shiftMonth(m, -1))} disabled={loading}>
            ←
          </button>
          <span style={{ minWidth: "9rem", textAlign: "center", fontWeight: 600, textTransform: "capitalize" }}>
            {formatMonthLabel(month, lang)}
          </span>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            disabled={loading || month >= currentMonth}
          >
            →
          </button>
          {month !== currentMonth ? (
            <button type="button" className="btn secondary" onClick={() => setMonth(currentMonth)} disabled={loading}>
              {t("Текущий")}
            </button>
          ) : null}
        </div>
      </div>

      {error ? <div className="flash err">{error}</div> : null}

      {loading && !report ? (
        <PageLoadingState />
      ) : report ? (
        <>
          <div className="pay-sess-stats">
            <div className="pay-sess-stat pay-sess-stat--ok">
              <span>{t("Сумма")}</span>
              <strong>{report.total_rub.toLocaleString(locale)} ₽</strong>
            </div>
            <div className="pay-sess-stat">
              <span>{t("Покупок")}</span>
              <strong>{report.count}</strong>
            </div>
            <div className="pay-sess-stat">
              <span>{t("Бот")}</span>
              <strong>{report.by_channel.chat.toLocaleString(locale)} ₽</strong>
            </div>
            <div className="pay-sess-stat">
              <span>WebApp</span>
              <strong>{report.by_channel.webapp.toLocaleString(locale)} ₽</strong>
            </div>
            <div className="pay-sess-stat">
              <span>{t("Админ")}</span>
              <strong>{report.by_channel.admin.toLocaleString(locale)} ₽</strong>
            </div>
          </div>

          <div className="pay-sess-filters" style={{ marginTop: "1rem", alignItems: "flex-start" }}>
            <div className="pay-sess-filter pay-sess-filter--grow">
              <span>{t("Добавить вручную")}{addUserIds.length ? ` (${addUserIds.length})` : ""}</span>
              {availableUsers.length === 0 ? (
                <p className="pay-sess-sub" style={{ margin: "0.35rem 0 0" }}>
                  {t("Все клиенты уже есть в отчёте за этот месяц.")}
                </p>
              ) : (
                <div
                  style={{
                    maxHeight: "11rem",
                    overflow: "auto",
                    border: "1px solid var(--border, #333)",
                    borderRadius: "0.4rem",
                    padding: "0.35rem 0.5rem",
                    display: "grid",
                    gap: "0.2rem",
                  }}
                >
                  {availableUsers.map((u) => {
                    const checked = addUserIds.includes(u.id);
                    return (
                      <label
                        key={u.id}
                        style={{ display: "flex", gap: "0.45rem", alignItems: "center", cursor: "pointer" }}
                      >
                        <input type="checkbox" checked={checked} onChange={() => toggleAddUser(u.id)} />
                        <span>{u.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <label className="pay-sess-filter">
              <span>{t("Сумма ₽")}</span>
              <input type="number" min={0} step={1} value={addAmount} onChange={(e) => setAddAmount(e.target.value)} />
            </label>
            <label className="pay-sess-filter">
              <span>{t("Дата")}</span>
              <input type="date" value={addDate} onChange={(e) => setAddDate(e.target.value)} />
            </label>
            <button
              type="button"
              className="btn"
              disabled={adding || addUserIds.length === 0 || availableUsers.length === 0}
              onClick={() => void onAddManual()}
              style={{ marginTop: "1.35rem" }}
            >
              {adding ? <Spinner /> : t("Добавить")}
            </button>
          </div>

          {report.rows.length === 0 ? (
            <p className="pay-sess-sub" style={{ marginTop: "1.25rem" }}>
              {t("За этот месяц подтверждённых покупок нет.")}
            </p>
          ) : (
            <div className="table-wrap" style={{ marginTop: "1rem" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Дата")}</th>
                    <th>{t("Клиент")}</th>
                    <th>{t("Тип")}</th>
                    <th>{t("Тариф")}</th>
                    <th>{t("Источник")}</th>
                    <th>{t("Сумма")}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => {
                    const editing = editingId === row.id;
                    const canDelete = row.channel === "admin";
                    return (
                      <tr key={row.id}>
                        <td>{formatWhen(row.completed_at || row.created_at, timeZone, lang)}</td>
                        <td>{clientLabel(row)}</td>
                        <td>
                          <span className="pay-sess-kind">{kindLabel(row.kind)}</span>
                        </td>
                        <td>{row.plan_title || row.tariff_line || "—"}</td>
                        <td>
                          <span className={`pay-sess-badge pay-sess-badge--${row.channel === "admin" ? "pending_admin" : "confirmed"}`}>
                            {channelLabel(row.channel)}
                          </span>
                        </td>
                        <td>
                          {editing ? (
                            <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", flexWrap: "wrap" }}>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={draftAmount}
                                onChange={(e) => setDraftAmount(e.target.value)}
                                style={{ width: "5.5rem" }}
                                disabled={savingId === row.id}
                              />
                              <span>₽</span>
                              <button
                                type="button"
                                className="btn"
                                disabled={savingId === row.id}
                                onClick={() => void saveEdit(row)}
                              >
                                {savingId === row.id ? <Spinner /> : "OK"}
                              </button>
                              <button type="button" className="btn secondary" disabled={savingId === row.id} onClick={cancelEdit}>
                                {t("Отмена")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn secondary"
                              style={{ padding: "0.2rem 0.55rem" }}
                              onClick={() => startEdit(row)}
                              title={t("Изменить сумму")}
                            >
                              {row.amount_rub.toLocaleString(locale)} ₽
                              {row.amount_original_rub != null && row.amount_original_rub !== row.amount_rub
                                ? ` (${t("было")} ${row.amount_original_rub.toLocaleString(locale)})`
                                : ""}
                            </button>
                          )}
                        </td>
                        <td>
                          {canDelete ? (
                            <button
                              type="button"
                              className="btn secondary"
                              style={{ padding: "0.2rem 0.55rem", color: "var(--danger, #c44)" }}
                              disabled={deletingId === row.id}
                              onClick={() => void onDeleteRow(row)}
                              title={t("Удалить из выручки")}
                            >
                              {deletingId === row.id ? <Spinner /> : t("Удалить")}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {loading ? (
            <p className="pay-sess-sub" style={{ marginTop: "0.75rem" }}>
              {t("Обновление…")}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
