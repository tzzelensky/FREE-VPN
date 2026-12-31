import { useId, useState, type DragEvent } from "react";
import { MESSAGE_BUTTON_OPTIONS, type MessageButtonId } from "./commsTypes";
import { isVideoFile } from "./photoUtils";
import { IconClipboard, IconClock, IconPaperclip, IconX } from "./commsIcons";
import PromoPhotoPromptModal from "./PromoPhotoPromptModal";
import RichTelegramTextarea, { type VariableChip } from "./RichTelegramTextarea";

type Props = {
  text: string;
  onTextChange: (next: string) => void;
  title: string;
  onTitleChange: (next: string) => void;
  photo: File | null;
  onPhotoChange: (f: File | null) => void;
  messageButtons: MessageButtonId[];
  onToggleButton: (id: MessageButtonId) => void;
  markEnabled: boolean;
  onMarkEnabledChange: (next: boolean) => void;
  markText: string;
  onMarkTextChange: (next: string) => void;
  scheduleMode: boolean;
  onScheduleModeChange: (next: boolean) => void;
  sendAtLocal: string;
  onSendAtLocalChange: (next: string) => void;
  busy: boolean;
  onFlash: (msg: { type: "ok" | "err"; text: string } | null) => void;
};

const BROADCAST_VARS: VariableChip[] = [
  { token: "{days_before_end}", label: "Осталось дней", hint: "Например: 3 дня" },
  { token: "{gb_before_end}", label: "Остаток ГБ", hint: "Например: 18.4 ГБ" },
];

export default function MessageComposer({
  text,
  onTextChange,
  title,
  onTitleChange,
  photo,
  onPhotoChange,
  messageButtons,
  onToggleButton,
  markEnabled,
  onMarkEnabledChange,
  markText,
  onMarkTextChange,
  scheduleMode,
  onScheduleModeChange,
  sendAtLocal,
  onSendAtLocalChange,
  busy,
  onFlash,
}: Props) {
  const fileInputId = useId();
  const [dragging, setDragging] = useState(false);
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const effectiveMarkText = markEnabled ? markText : "";
  const canGenerateImagePrompt = Boolean(text.trim() || title.trim() || effectiveMarkText.trim());

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const f = e.dataTransfer.files?.[0];
    if (f) onPhotoChange(f);
  }

  async function handlePasteFromClipboardBtn() {
    if (busy) return;
    if (typeof navigator === "undefined" || !navigator.clipboard?.read) {
      onFlash({ type: "err", text: "Нажмите Ctrl+V / Cmd+V в поле текста, чтобы вставить скопированное фото." });
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith("image/"));
        if (!imgType) continue;
        const blob = await item.getType(imgType);
        const ext = imgType.split("/")[1]?.replace("jpeg", "jpg") || "png";
        const file = new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imgType });
        onPhotoChange(file);
        onFlash({ type: "ok", text: "Фото вставлено из буфера обмена." });
        return;
      }
      onFlash({ type: "err", text: "В буфере обмена нет скопированного изображения." });
    } catch {
      onFlash({ type: "err", text: "Нет доступа к буферу. Вставьте фото через Ctrl+V / Cmd+V в поле текста." });
    }
  }

  return (
    <>
      <section className="comms-glass-card">
        <div className="comms-glass-step-head">
          <span className="comms-step-num tabular-nums">02 /</span>
          <h3>Сообщение и медиа</h3>
        </div>

        <div className="comms-field-row">
          <label className="comms-field">
            <span>Название для истории (необязательно)</span>
            <input
              type="text"
              className="input"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="Например: Ноябрьская акция -20%"
              disabled={busy}
            />
          </label>
          <div className="comms-field">
            <div className="comms-field-head">
              <span>Шапка сообщения</span>
              <button
                type="button"
                className={`toggle toggle--sm${markEnabled ? " on" : ""}`}
                aria-pressed={markEnabled}
                onClick={() => onMarkEnabledChange(!markEnabled)}
                disabled={busy}
                title="Добавляет жирный заголовок в начале сообщения"
              />
            </div>
            <input
              type="text"
              className="input"
              value={markText}
              onChange={(e) => onMarkTextChange(e.target.value)}
              placeholder="Заголовок жирным…"
              disabled={busy || !markEnabled}
            />
          </div>
        </div>

        <RichTelegramTextarea
          value={text}
          onChange={onTextChange}
          disabled={busy}
          variables={BROADCAST_VARS}
          allowHtmlToolbar
          allowPromoPicker
          onGenerateImagePrompt={() => setPromptModalOpen(true)}
          imagePromptDisabled={!canGenerateImagePrompt}
          imagePromptTitle={
            canGenerateImagePrompt
              ? "Сгенерировать промпт для рекламного фото"
              : "Сначала введите текст или заголовок рассылки"
          }
          onPasteImage={(f) => {
            onPhotoChange(f);
            onFlash({ type: "ok", text: "Фото вставлено из буфера обмена." });
          }}
          onStatus={onFlash}
          placeholder="Текст рассылки… Поддерживаются <b>, <i>, <code>, <a> и переменные."
        />

        <div className="comms-media-row">
          <label
            htmlFor={fileInputId}
            className={`comms-media-drop${dragging ? " dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <input
              id={fileInputId}
              type="file"
              accept="image/*,video/mp4,video/webm,video/quicktime"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                if (f) onPhotoChange(f);
                e.target.value = "";
              }}
            />
            <IconPaperclip size={15} />
            {photo ? (
              <span className="comms-media-name">
                {isVideoFile(photo) ? "Видео: " : "Фото: "}
                <strong>{photo.name}</strong> ({Math.max(1, Math.round(photo.size / 1024))} КБ)
              </span>
            ) : (
              <span>Прикрепить фото/видео (или вставьте Ctrl+V / Cmd+V)</span>
            )}
          </label>
          <button
            type="button"
            className="comms-icon-btn comms-icon-btn--media"
            onClick={() => void handlePasteFromClipboardBtn()}
            disabled={busy}
            aria-label="Вставить фото из буфера обмена"
            title="Вставить фото из буфера обмена"
          >
            <IconClipboard size={16} />
          </button>
          {photo ? (
            <button
              type="button"
              className="comms-icon-btn"
              onClick={() => onPhotoChange(null)}
              disabled={busy}
              title="Удалить вложение"
            >
              <IconX size={15} />
            </button>
          ) : null}
        </div>
      </section>

      <section className="comms-glass-card">
        <div className="comms-glass-step-head">
          <span className="comms-step-num tabular-nums">03 /</span>
          <h3>Inline-кнопки и время отправки</h3>
        </div>

        <div className="comms-buttons-grid">
          {MESSAGE_BUTTON_OPTIONS.map((b) => {
            const active = messageButtons.includes(b.id);
            return (
              <button
                key={b.id}
                type="button"
                className={`comms-btn-pill${active ? " active" : ""}`}
                onClick={() => onToggleButton(b.id)}
                disabled={busy}
              >
                {b.label}
              </button>
            );
          })}
        </div>

        <div className="comms-schedule-row">
          <div className="comms-segmented" role="group" aria-label="Время отправки">
            <button
              type="button"
              className={!scheduleMode ? "active" : ""}
              onClick={() => onScheduleModeChange(false)}
              disabled={busy}
            >
              Отправить сейчас
            </button>
            <button
              type="button"
              className={scheduleMode ? "active" : ""}
              onClick={() => onScheduleModeChange(true)}
              disabled={busy}
            >
              <IconClock size={14} />
              <span>По расписанию</span>
            </button>
          </div>
          {scheduleMode ? (
            <input
              type="datetime-local"
              className="input comms-schedule-input"
              value={sendAtLocal}
              onChange={(e) => onSendAtLocalChange(e.target.value)}
              disabled={busy}
            />
          ) : null}
        </div>
      </section>

      {promptModalOpen ? (
        <PromoPhotoPromptModal
          text={text}
          title={title}
          markText={effectiveMarkText}
          onClose={() => setPromptModalOpen(false)}
        />
      ) : null}
    </>
  );
}
