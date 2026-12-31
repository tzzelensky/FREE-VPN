import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cancelScheduledMailing,
  cancelTriggerQueueItem,
  deleteCommunicationHistory,
  fetchCommunicationHistoryPhoto,
  getCommunicationHistoryItem,
  listCommunicationHistory,
  listScheduledMailings,
  listTriggerMailingsHistory,
  loadTriggerQueue,
  type CommunicationMessageLogDto,
  type ScheduledMailingDto,
  type TriggerMailingHistoryEntryDto,
  type TriggerQueueItemDto,
} from "../../api";
import Spinner from "../Spinner";
import { MESSAGE_BUTTON_OPTIONS, type MessageButtonId } from "./commsTypes";
import type { SentCopyDraft } from "./BroadcastWizard";
import { IconClock, IconRefresh, IconRepeat, IconTrash, IconUsers } from "./commsIcons";
import RecipientsModal, { type RecipientItem } from "./RecipientsModal";

type HistoryFilter = "all" | "manual" | "scheduled" | "triggers" | "auto";

type Props = {
  from: string;
  to: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  onCopyToDraft: (draft: SentCopyDraft) => void;
  onFlash: (msg: { type: "ok" | "err"; text: string } | null) => void;
};

const BUTTON_IDS = new Set(MESSAGE_BUTTON_OPTIONS.map((b) => b.id));

function fmtWhen(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso || "—";
  return new Date(t).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function btnLabel(id: string): string {
  return MESSAGE_BUTTON_OPTIONS.find((b) => b.id === id)?.short ?? id;
}

export default function UnifiedHistoryPanel({
  from,
  to,
  onFromChange,
  onToChange,
  onCopyToDraft,
  onFlash,
}: Props) {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [commLogs, setCommLogs] = useState<CommunicationMessageLogDto[]>([]);
  const [scheduled, setScheduled] = useState<ScheduledMailingDto[]>([]);
  const [triggerQueue, setTriggerQueue] = useState<TriggerQueueItemDto[]>([]);
  const [triggerHistory, setTriggerHistory] = useState<TriggerMailingHistoryEntryDto[]>([]);

  const [recipientsModal, setRecipientsModal] = useState<{ title: string; list: RecipientItem[] } | null>(null);

  const reloadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, sRes, qRes, thRes] = await Promise.all([
        listCommunicationHistory({ limit: 200, from, to }).catch(() => ({ items: [] })),
        listScheduledMailings().catch(() => ({ items: [] })),
        loadTriggerQueue().catch(() => ({ queue: [], total_queued: 0, active_users_count: 0 })),
        listTriggerMailingsHistory({ from, to, limit: 200 }).catch(() => ({ items: [] })),
      ]);
      setCommLogs(hRes.items ?? []);
      setScheduled(sRes.items ?? []);
      setTriggerQueue(qRes.queue ?? []);
      setTriggerHistory(thRes.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  const manualLogs = useMemo(() => commLogs.filter((x) => !x.automatic), [commLogs]);
  const autoLogs = useMemo(() => commLogs.filter((x) => x.automatic), [commLogs]);
  const pendingScheduled = useMemo(() => scheduled.filter((x) => x.status === "pending"), [scheduled]);

  async function handleCopyDraft(row: CommunicationMessageLogDto) {
    setBusyId(row.id);
    try {
      const full = await getCommunicationHistoryItem(row.id).catch(() => row);
      let photo: File | null = null;
      if (full.has_photo) {
        photo = await fetchCommunicationHistoryPhoto(full.id).catch(() => null);
      }
      const audience =
        full.mode === "segment" && full.segment_id
          ? "segment"
          : full.mode === "selected" || full.mode === "single"
            ? "users"
            : "global";
      const validButtons = (full.buttons ?? []).filter((b): b is MessageButtonId =>
        BUTTON_IDS.has(b as MessageButtonId),
      );
      onCopyToDraft({
        audience,
        selectedIds: full.user_ids ?? full.recipients.map((r) => r.user_id),
        segmentId: full.segment_id ?? "",
        title: full.title ?? "",
        text: full.body_text ?? full.text ?? "",
        photo,
        messageButtons: validButtons,
        markEnabled: full.mark_enabled,
        markText: full.mark_text ?? "",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteLog(id: string) {
    if (!window.confirm("Удалить эту запись из истории?")) return;
    setBusyId(id);
    try {
      await deleteCommunicationHistory(id);
      setCommLogs((prev) => prev.filter((x) => x.id !== id));
      onFlash({ type: "ok", text: "Запись удалена." });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelScheduled(id: string) {
    if (!window.confirm("Отменить запланированную рассылку?")) return;
    setBusyId(id);
    try {
      await cancelScheduledMailing(id);
      setScheduled((prev) => prev.filter((x) => x.id !== id));
      onFlash({ type: "ok", text: "Запланированная рассылка отменена." });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelTriggerQueue(id: string) {
    setBusyId(id);
    try {
      await cancelTriggerQueueItem(id);
      setTriggerQueue((prev) => prev.filter((x) => x.id !== id));
      onFlash({ type: "ok", text: "Шаг из очереди триггеров отменён." });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setBusyId(null);
    }
  }

  const showScheduled = filter === "all" || filter === "scheduled";
  const showTriggerQueue = filter === "all" || filter === "triggers";
  const showCommLogs = filter === "all" || filter === "manual" || filter === "auto";
  const showTriggerHistory = filter === "all" || filter === "triggers" || filter === "auto";

  const visibleCommLogs = useMemo(() => {
    if (filter === "manual") return manualLogs;
    if (filter === "auto") return autoLogs;
    return commLogs;
  }, [filter, manualLogs, autoLogs, commLogs]);

  return (
    <div className="comms-history-wrap">
      <section className="comms-glass-card">
        <div className="comms-history-toolbar">
          <div className="comms-filter-pills" role="group" aria-label="Тип записей">
            {(
              [
                { id: "all", label: `Все (${commLogs.length + pendingScheduled.length + triggerQueue.length + triggerHistory.length})` },
                { id: "manual", label: `Ручные (${manualLogs.length})` },
                { id: "scheduled", label: `Запланировано (${pendingScheduled.length})` },
                { id: "triggers", label: `Триггеры (${triggerQueue.length + triggerHistory.length})` },
                { id: "auto", label: `Авто (${autoLogs.length + triggerHistory.length})` },
              ] as { id: HistoryFilter; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`comms-btn-pill${filter === item.id ? " active" : ""}`}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="comms-history-dates">
            <input type="date" className="input" value={from} onChange={(e) => onFromChange(e.target.value)} />
            <input type="date" className="input" value={to} onChange={(e) => onToChange(e.target.value)} />
            <button type="button" className="btn ghost" onClick={() => void reloadAll()} disabled={loading}>
              {loading ? <Spinner /> : <IconRefresh size={14} />}
              <span>Обновить</span>
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <section className="comms-glass-card comms-center-state">
          <Spinner />
          <p className="comms-muted-note">Загрузка истории и очередей…</p>
        </section>
      ) : (
        <>
          {showScheduled && pendingScheduled.length > 0 ? (
            <section className="comms-glass-card">
              <div className="comms-glass-step-head">
                <IconClock size={16} />
                <h3>Запланированные рассылки ({pendingScheduled.length})</h3>
              </div>
              <div className="comms-table-list">
                {pendingScheduled.map((s) => (
                  <div key={s.id} className="comms-history-row">
                    <div className="comms-history-main">
                      <div className="comms-history-meta">
                        <span className="comms-status-chip comms-status-chip--warn">Ожидает · {fmtWhen(s.send_at)}</span>
                        <span>{s.title || s.mode}</span>
                      </div>
                      <p className="comms-history-text">{s.text_preview}</p>
                    </div>
                    <div className="comms-history-actions">
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={busyId === s.id}
                        onClick={() => void handleCancelScheduled(s.id)}
                      >
                        Отменить
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {showTriggerQueue && triggerQueue.length > 0 ? (
            <section className="comms-glass-card">
              <div className="comms-glass-step-head">
                <IconClock size={16} />
                <h3>Очередь триггерных шагов ({triggerQueue.length})</h3>
              </div>
              <div className="comms-table-list">
                {triggerQueue.slice(0, 50).map((q) => (
                  <div key={q.id} className="comms-history-row">
                    <div className="comms-history-main">
                      <div className="comms-history-meta">
                        <span className="comms-status-chip">
                          {q.campaign_id} · {q.step_id}
                        </span>
                        <span className="tabular-nums">TG: {q.tg_chat_id}</span>
                        <span className="tabular-nums">{fmtWhen(q.scheduled_at)}</span>
                      </div>
                    </div>
                    <div className="comms-history-actions">
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={busyId === q.id}
                        onClick={() => void handleCancelTriggerQueue(q.id)}
                      >
                        Отменить
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {showCommLogs ? (
            <section className="comms-glass-card">
              <div className="comms-glass-step-head">
                <h3>
                  {filter === "manual"
                    ? "Ручные рассылки"
                    : filter === "auto"
                      ? "Авто-уведомления"
                      : "Журнал рассылок"}
                  {" "}
                  ({visibleCommLogs.length})
                </h3>
              </div>
              {visibleCommLogs.length === 0 ? (
                <p className="comms-muted-note">За выбранный период записей нет.</p>
              ) : (
                <div className="comms-table-list">
                  {visibleCommLogs.map((row) => (
                    <div key={row.id} className="comms-history-row">
                      <div className="comms-history-main">
                        <div className="comms-history-meta">
                          <span className={`comms-status-chip${row.automatic ? "" : " comms-status-chip--accent"}`}>
                            {row.source_label}
                          </span>
                          <span className="tabular-nums">{fmtWhen(row.sent_at)}</span>
                          <span className="tabular-nums">
                            Доставлено: <strong>{row.sent}/{row.attempted}</strong>
                            {row.failed > 0 ? ` · ошибок ${row.failed}` : ""}
                          </span>
                          {row.has_photo ? <span className="comms-mini-chip">Медиа</span> : null}
                          {(row.buttons ?? []).map((b) => (
                            <span key={b} className="comms-mini-chip">
                              {btnLabel(b)}
                            </span>
                          ))}
                        </div>
                        {row.title ? <strong className="comms-history-title">{row.title}</strong> : null}
                        <p className="comms-history-text">{row.text}</p>
                      </div>
                      <div className="comms-history-actions">
                        {row.recipients.length > 0 ? (
                          <button
                            type="button"
                            className="btn ghost"
                            onClick={() =>
                              setRecipientsModal({
                                title: row.title || row.source_label,
                                list: row.recipients,
                              })
                            }
                          >
                            <IconUsers size={14} />
                            <span className="tabular-nums">{row.recipients.length}</span>
                          </button>
                        ) : null}
                        {!row.automatic ? (
                          <button
                            type="button"
                            className="btn ghost"
                            disabled={busyId === row.id}
                            onClick={() => void handleCopyDraft(row)}
                            title="Повторить в черновик"
                          >
                            {busyId === row.id ? <Spinner /> : <IconRepeat size={14} />}
                            <span>Повторить</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="comms-icon-btn comms-icon-btn--danger"
                          disabled={busyId === row.id}
                          onClick={() => void handleDeleteLog(row.id)}
                          aria-label="Удалить запись"
                          title="Удалить запись"
                        >
                          <IconTrash size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {showTriggerHistory ? (
            <section className="comms-glass-card">
              <div className="comms-glass-step-head">
                <h3>Отправленные триггерные шаги ({triggerHistory.length})</h3>
              </div>
              {triggerHistory.length === 0 ? (
                <p className="comms-muted-note">За выбранный период триггерных отправок нет.</p>
              ) : (
                <div className="comms-table-list">
                  {triggerHistory.slice(0, 100).map((e) => (
                    <div key={e.id} className="comms-history-row">
                      <div className="comms-history-main">
                        <div className="comms-history-meta">
                          <span className="comms-status-chip">{e.campaign_title || e.campaign_id} · {e.step_name || e.step_id}</span>
                          <span className="tabular-nums">TG: {e.tg_chat_id}</span>
                          <span className="tabular-nums">{fmtWhen(e.sent_at)}</span>
                        </div>
                        <p className="comms-history-text">{e.text_preview}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}
        </>
      )}

      <RecipientsModal
        open={recipientsModal !== null}
        title={recipientsModal?.title}
        recipients={recipientsModal?.list ?? []}
        onClose={() => setRecipientsModal(null)}
      />
    </div>
  );
}
