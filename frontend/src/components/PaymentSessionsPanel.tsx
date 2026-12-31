import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clearPaymentSessionsReport,
  confirmPaymentSessionReport,
  loadPaymentSessionsReport,
  type PaymentSessionChatMessageDto,
  type PaymentSessionLogStatus,
  type PaymentSessionReportRowDto,
} from "../api";
import PageLoadingState from "./PageLoadingState";
import Spinner from "./Spinner";
import { usePanelSettings } from "../panelSettingsContext";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import { DEFAULT_TIMEZONE } from "../lib/timezone";

function ymdInTimezone(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}

function defaultDateRange(timeZone: string): { from: string; to: string } {
  const to = ymdInTimezone(Date.now(), timeZone);
  const [y, m, d] = to.split("-").map((x) => Number(x));
  const prev = Date.UTC(y, m - 1, d) - 6 * 86_400_000;
  const from = ymdInTimezone(prev, timeZone);
  return { from, to };
}

function statusLabel(status: PaymentSessionLogStatus): string {
  if (status === "awaiting_proof") return adminT("Ждём чек");
  if (status === "pending_admin") return adminT("На проверке");
  if (status === "confirmed") return adminT("Успех");
  if (status === "rejected") return adminT("Отказано");
  return adminT("Отменено");
}

function formatMoney(row: PaymentSessionReportRowDto): string {
  if (row.amount_original_rub != null && row.amount_original_rub > row.amount_rub) {
    return `${row.amount_rub} ₽ (${adminT("было")} ${row.amount_original_rub} ₽)`;
  }
  return `${row.amount_rub} ₽`;
}

function formatWhen(iso: string, timeZone: string, lang: string): string {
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

function MessageBubble({ msg, timeZone, lang }: { msg: PaymentSessionChatMessageDto; timeZone: string; lang: string }) {
  const { t } = useAdminI18n();
  return (
    <div className={`pay-sess-msg pay-sess-msg--${msg.direction}`}>
      <div className="pay-sess-msg-meta">
        <span>{msg.direction === "bot" ? t("Бот") : t("Пользователь")}</span>
        <time dateTime={msg.at}>{formatWhen(msg.at, timeZone, lang)}</time>
      </div>
      <div className="pay-sess-msg-text">
        {msg.has_photo
          ? `📷 ${(msg.text || t("Фото чека")).replace(/^📷\s*/, "")}`
          : msg.text}
      </div>
    </div>
  );
}

export default function PaymentSessionsPanel() {
  const { t, lang } = useAdminI18n();
  const panel = usePanelSettings();
  const timeZone = panel.settings?.ui.timezone?.trim() || DEFAULT_TIMEZONE;
  const defaults = useMemo(() => defaultDateRange(timeZone), [timeZone]);
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [status, setStatus] = useState<string>("all");
  const [rows, setRows] = useState<PaymentSessionReportRowDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string>("");
  const [err, setErr] = useState("");
  const [clearBusy, setClearBusy] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const data = await loadPaymentSessionsReport({ from, to, status });
      setRows(data.sessions ?? []);
    } catch (e) {
      setErr(String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [from, to, status]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const stats = useMemo(() => {
    const counts: Record<string, number> = {
      awaiting_proof: 0,
      pending_admin: 0,
      confirmed: 0,
      rejected: 0,
      cancelled: 0,
    };
    for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
    return counts;
  }, [rows]);

  async function onClear() {
    const statusText =
      status === "all"
        ? t("все записи")
        : status === "awaiting_proof"
          ? t("«Ждём чек»")
          : status === "pending_admin"
            ? t("«На проверке»")
            : status === "confirmed"
              ? t("«Успех»")
              : status === "rejected"
                ? t("«Отказано»")
                : t("«Отменено»");
    const text =
      t("Удалить из отчёта {status} за период {from} — {to}?", { status: statusText, from, to }) +
      "\n\n" +
      t("Для записей «Ждём чек» и «На проверке» бот перестанет ждать фото чека у этих пользователей.");
    if (!window.confirm(text)) return;
    setClearBusy(true);
    setActionMsg(null);
    setErr("");
    try {
      const result = await clearPaymentSessionsReport({ from, to, status });
      setActionMsg({
        type: "ok",
        text:
          result.removed > 0
            ? t("Удалено записей: {count}", { count: result.removed }) +
              (result.bot_sessions_cancelled > 0
                ? `. ${t("Сброшено активных сессий в боте: {count}.", { count: result.bot_sessions_cancelled })}`
                : ".")
            : t("Ничего не найдено по текущим фильтрам."),
      });
      setExpandedId("");
      await refresh();
    } catch (e) {
      setActionMsg({ type: "err", text: String(e) });
    } finally {
      setClearBusy(false);
    }
  }

  async function onConfirmSession(row: PaymentSessionReportRowDto) {
    const targetInfo = row.target_user_name
      ? ` ${t("для «{name}»", { name: row.target_user_name })}`
      : row.new_subscription_name
        ? ` (${t("новая «{name}»", { name: row.new_subscription_name })})`
        : "";
    const stateLabel = row.status === "awaiting_proof" ? t("«Ждём чек»") : t("«На проверке»");
    const question =
      t("Подтвердить оплату ({state}) для {payer}{target}?", { state: stateLabel, payer: row.payer_name, target: targetInfo }) +
      `\n\n${row.kind_label}: ${row.plan_title} · ${row.tariff_line} — ${formatMoney(row)}.\n` +
      t("Подписка будет начислена или продлена, а клиенту отправится уведомление в Telegram.");
    if (!window.confirm(question)) return;
    setConfirmingId(row.id);
    setActionMsg(null);
    setErr("");
    try {
      await confirmPaymentSessionReport(row.id);
      setActionMsg({
        type: "ok",
        text: t("Оплата для {payer} ({amount}) подтверждена, подписка активирована.", {
          payer: row.payer_name,
          amount: formatMoney(row),
        }),
      });
      await refresh();
    } catch (e) {
      setActionMsg({
        type: "err",
        text: e instanceof Error ? e.message : String(e),
      });
      await refresh();
    } finally {
      setConfirmingId(null);
    }
  }

  return (
    <section className="panel pay-sess-panel">
      <div className="pay-sess-head">
        <div>
          <h2 className="pay-sess-title">{t("Сессии оплаты")}</h2>
          <p className="sub pay-sess-sub">
            {t("Журнал заявок из Telegram-бота и WebApp: от выбора тарифа до подтверждения или отказа администратором.")}
          </p>
        </div>
        <div className="pay-sess-head-actions">
          <button
            type="button"
            className="ghost"
            disabled={loading || clearBusy || confirmingId !== null}
            onClick={() => void refresh()}
          >
            {t("Обновить")}
          </button>
          <button
            type="button"
            className="ghost pay-sess-clear-btn"
            disabled={loading || clearBusy || confirmingId !== null || rows.length === 0}
            onClick={() => void onClear()}
          >
            {clearBusy ? (
              <>
                <Spinner /> {t("Очистка…")}
              </>
            ) : (
              t("Очистить")
            )}
          </button>
        </div>
      </div>

      <div className="pay-sess-stats">
        <span className="pay-sess-stat">
          {t("Ждём чек")} <strong>{stats.awaiting_proof}</strong>
        </span>
        <span className="pay-sess-stat">
          {t("На проверке")} <strong>{stats.pending_admin}</strong>
        </span>
        <span className="pay-sess-stat pay-sess-stat--ok">
          {t("Успех")} <strong>{stats.confirmed}</strong>
        </span>
        <span className="pay-sess-stat pay-sess-stat--bad">
          {t("Отказано")} <strong>{stats.rejected}</strong>
        </span>
        <span className="pay-sess-stat pay-sess-stat--muted">
          {t("Отменено")} <strong>{stats.cancelled}</strong>
        </span>
      </div>

      <div className="pay-sess-filters">
        <label className="pay-sess-filter">
          <span>{t("С")}</span>
          <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="pay-sess-filter">
          <span>{t("По")}</span>
          <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="pay-sess-filter pay-sess-filter--grow">
          <span>{t("Статус")}</span>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">{t("Все")}</option>
            <option value="awaiting_proof">{t("Ждём чек")}</option>
            <option value="pending_admin">{t("На проверке")}</option>
            <option value="confirmed">{t("Успех")}</option>
            <option value="rejected">{t("Отказано")}</option>
            <option value="cancelled">{t("Отменено")}</option>
          </select>
        </label>
      </div>

      {err ? <div className="flash err">{err}</div> : null}
      {actionMsg ? <div className={`flash ${actionMsg.type === "ok" ? "ok" : "err"}`}>{actionMsg.text}</div> : null}

      {loading ? (
        <PageLoadingState />
      ) : rows.length === 0 ? (
        <p className="sub pay-sess-empty">{t("За выбранный период сессий оплаты нет.")}</p>
      ) : (
        <div className="pay-sess-list">
          {rows.map((row) => {
            const open = expandedId === row.id;
            const isConfirmableStatus = row.status === "awaiting_proof" || row.status === "pending_admin";
            const canConfirmNow = isConfirmableStatus && row.can_confirm !== false;
            const isConfirming = confirmingId === row.id;
            return (
              <article key={row.id} className={`pay-sess-card ${open ? "pay-sess-card--open" : ""}`}>
                <div className="pay-sess-card-head">
                  <button
                    type="button"
                    className="pay-sess-card-toggle"
                    aria-expanded={open}
                    onClick={() => setExpandedId(open ? "" : row.id)}
                  >
                    <div className="pay-sess-card-main">
                      <div className="pay-sess-card-top">
                        <span className={`pay-sess-badge pay-sess-badge--${row.status}`}>{statusLabel(row.status)}</span>
                        <span className="pay-sess-kind">{row.kind_label}</span>
                        <span className="pay-sess-channel">{row.channel === "webapp" ? "WebApp" : t("Чат")}</span>
                      </div>
                      <div className="pay-sess-card-title">
                        <strong>{row.payer_name}</strong>
                        <span className="pay-sess-amount">{formatMoney(row)}</span>
                      </div>
                      <div className="pay-sess-card-meta">
                        <span>
                          {row.plan_title} · {row.tariff_line}
                        </span>
                        {row.target_user_name ? <span>{t("Клиент: {name}", { name: row.target_user_name })}</span> : null}
                        {row.new_subscription_name ? <span>{t("Новая: {name}", { name: row.new_subscription_name })}</span> : null}
                        {row.discount_label ? <span className="pay-sess-discount">{row.discount_label}</span> : null}
                      </div>
                    </div>
                    <div className="pay-sess-card-side">
                      <time dateTime={row.updated_at}>{formatWhen(row.updated_at, timeZone, lang)}</time>
                      <span className="pay-sess-chevron" aria-hidden="true">
                        {open ? "▴" : "▾"}
                      </span>
                    </div>
                  </button>

                  {isConfirmableStatus ? (
                    <div className="pay-sess-card-actions">
                      <button
                        type="button"
                        className="primary pay-sess-confirm-btn"
                        disabled={confirmingId !== null || clearBusy || !canConfirmNow}
                        title={
                          canConfirmNow
                            ? t("Подтвердить оплату и активировать подписку")
                            : t("Активная сессия устарела в базе бота и больше не доступна для подтверждения")
                        }
                        onClick={() => void onConfirmSession(row)}
                      >
                        {isConfirming ? (
                          <>
                            <Spinner /> {t("Подтверждаем…")}
                          </>
                        ) : (
                          t("Подтвердить оплату")
                        )}
                      </button>
                    </div>
                  ) : null}
                </div>

                {open ? (
                  <div className="pay-sess-card-body">
                    <div className="pay-sess-detail-grid">
                      <div>
                        <span className="pay-sess-detail-label">{t("Создана")}</span>
                        <span>{formatWhen(row.created_at, timeZone, lang)}</span>
                      </div>
                      {row.completed_at ? (
                        <div>
                          <span className="pay-sess-detail-label">{t("Завершена")}</span>
                          <span>{formatWhen(row.completed_at, timeZone, lang)}</span>
                        </div>
                      ) : null}
                      <div>
                        <span className="pay-sess-detail-label">{t("ID сессии")}</span>
                        <code className="pay-sess-id">{row.id}</code>
                      </div>
                    </div>

                    <h3 className="pay-sess-msgs-title">{t("Последние сообщения")}</h3>
                    {row.recent_messages.length === 0 ? (
                      <p className="sub pay-sess-msgs-empty">{t("Сообщений пока нет.")}</p>
                    ) : (
                      <div className="pay-sess-msgs">
                        {row.recent_messages.map((msg, i) => (
                          <MessageBubble key={`${row.id}-${i}`} msg={msg} timeZone={timeZone} lang={lang} />
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
