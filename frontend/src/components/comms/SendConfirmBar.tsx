import { useMemo } from "react";
import type { SendCommunicationResult } from "../../api";
import AdminModalBackdrop from "../AdminModalBackdrop";
import Spinner from "../Spinner";
import { buttonLabel, type BroadcastMode, type MessageButtonId } from "./commsTypes";
import { IconSend, IconX } from "./commsIcons";
import TelegramMessagePreview from "./TelegramMessagePreview";

type Props = {
  brandName: string;
  mode: BroadcastMode | null;
  recipientCount: number;
  canSend: boolean;
  busy: boolean;
  needsConfirm: boolean;
  confirmOpen: boolean;
  onConfirmOpenChange: (open: boolean) => void;
  onRequestSend: () => void;
  onConfirmSend: () => void;
  scheduleMode: boolean;
  sendAtLocal: string;
  text: string;
  markEnabled: boolean;
  markText: string;
  photoUrl: string | null;
  isVideo: boolean;
  messageButtons: MessageButtonId[];
  lastResult: SendCommunicationResult | null;
};

export default function SendConfirmBar({
  brandName,
  mode,
  recipientCount,
  canSend,
  busy,
  needsConfirm,
  confirmOpen,
  onConfirmOpenChange,
  onRequestSend,
  onConfirmSend,
  scheduleMode,
  sendAtLocal,
  text,
  markEnabled,
  markText,
  photoUrl,
  isVideo,
  messageButtons,
  lastResult,
}: Props) {
  const scheduleSummary = useMemo(() => {
    if (!scheduleMode) return "Сейчас";
    const t = Date.parse(sendAtLocal);
    if (!Number.isFinite(t)) return "По расписанию";
    return new Date(t).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }, [scheduleMode, sendAtLocal]);

  const previewButtons = useMemo(
    () => messageButtons.map((id) => ({ label: buttonLabel(id) })),
    [messageButtons],
  );

  return (
    <>
      {lastResult && lastResult.failures.length > 0 ? (
        <div className="comms-glass-card comms-failures-card">
          <div className="comms-glass-step-head">
            <h3>Ошибки доставки ({lastResult.failures.length})</h3>
          </div>
          <ul className="comms-failures-list">
            {lastResult.failures.slice(0, 10).map((f) => (
              <li key={f.user_id}>
                <span>{f.user_name || `#${f.user_id}`}</span>
                <span className="comms-muted-note">{f.error}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <footer className="comms-glass-action-dock">
        <div className="comms-dock-meta">
          <span className="comms-dock-stat">
            Получателей: <strong className="tabular-nums">{recipientCount}</strong>
          </span>
          <span className="comms-dock-sep" aria-hidden="true">·</span>
          <span className="comms-dock-stat">
            Отправка: <strong>{scheduleSummary}</strong>
          </span>
          {needsConfirm ? (
            <>
              <span className="comms-dock-sep" aria-hidden="true">·</span>
              <span className="comms-muted-note">С подтверждением</span>
            </>
          ) : null}
        </div>
        <button
          type="button"
          className="btn primary comms-dock-cta"
          disabled={!canSend || busy || recipientCount === 0}
          onClick={onRequestSend}
        >
          {busy ? <Spinner /> : <IconSend size={15} />}
          <span>
            {busy
              ? "Отправляем…"
              : scheduleMode
                ? "Запланировать рассылку"
                : "Запустить рассылку"}
          </span>
        </button>
      </footer>

      {confirmOpen && mode ? (
        <AdminModalBackdrop onClose={() => !busy && onConfirmOpenChange(false)}>
          <div className="comms-modal comms-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="comms-modal-head">
              <div>
                <h3>Подтверждение отправки</h3>
                <span className="comms-muted-note tabular-nums">
                  {recipientCount} получателей · {scheduleSummary}
                </span>
              </div>
              <button
                type="button"
                className="comms-icon-btn"
                onClick={() => onConfirmOpenChange(false)}
                disabled={busy}
                aria-label="Закрыть"
              >
                <IconX size={16} />
              </button>
            </div>
            <div className="comms-modal-body">
              <TelegramMessagePreview
                compact
                botName={brandName}
                headerMark={markEnabled ? markText : undefined}
                text={text}
                mediaUrl={photoUrl}
                isVideo={isVideo}
                buttons={previewButtons}
              />
            </div>
            <div className="comms-modal-foot">
              <button type="button" className="btn ghost" onClick={() => onConfirmOpenChange(false)} disabled={busy}>
                Отмена
              </button>
              <button type="button" className="btn primary" onClick={onConfirmSend} disabled={busy}>
                {busy ? <Spinner /> : <IconSend size={15} />}
                <span>{scheduleMode ? "Запланировать" : `Отправить (${recipientCount})`}</span>
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}
    </>
  );
}
