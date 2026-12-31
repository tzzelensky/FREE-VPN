import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { improveCommunicationText, listPromoCodes, type PromoCodeDto } from "../../api";
import Spinner from "../Spinner";
import { IconImage, IconLink, IconRepeat, IconSparkles, IconTag } from "./commsIcons";

export type VariableChip = {
  token: string;
  label: string;
  hint?: string;
};

type Props = {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  disabled?: boolean;
  variables?: VariableChip[];
  allowHtmlToolbar?: boolean;
  allowPromoPicker?: boolean;
  onImproveText?: (text: string) => Promise<{ improved: string }>;
  onGenerateImagePrompt?: () => void;
  imagePromptDisabled?: boolean;
  imagePromptTitle?: string;
  onPasteImage?: (file: File) => void;
  onStatus?: (msg: { type: "ok" | "err"; text: string }) => void;
  ariaLabel?: string;
};

export default function RichTelegramTextarea({
  value,
  onChange,
  placeholder = "Напишите сообщение для Telegram…",
  rows = 6,
  maxLength = 4096,
  disabled = false,
  variables = [],
  allowHtmlToolbar = true,
  allowPromoPicker = true,
  onImproveText,
  onGenerateImagePrompt,
  imagePromptDisabled = false,
  imagePromptTitle = "Сгенерировать промпт для рекламного фото",
  onPasteImage,
  onStatus,
  ariaLabel,
}: Props) {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [improving, setImproving] = useState(false);
  const [beforeImproveText, setBeforeImproveText] = useState<string | null>(null);
  const [promoOpen, setPromoOpen] = useState(false);
  const [promos, setPromos] = useState<PromoCodeDto[]>([]);
  const [promosLoading, setPromosLoading] = useState(false);

  useEffect(() => {
    if (!promoOpen || promos.length > 0) return;
    let alive = true;
    setPromosLoading(true);
    void listPromoCodes()
      .then((res) => {
        if (!alive) return;
        setPromos((res.promos ?? []).filter((p) => p.active !== false));
      })
      .catch(() => {
        if (!alive) return;
        setPromos([]);
      })
      .finally(() => {
        if (alive) setPromosLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [promoOpen, promos.length]);

  function insertAtCursor(snippet: string) {
    const el = taRef.current;
    if (!el) {
      onChange(`${value}${value && !value.endsWith(" ") ? " " : ""}${snippet}`);
      return;
    }
    let start = el.selectionStart ?? value.length;
    let end = el.selectionEnd ?? value.length;
    // Не даём вставке (промокод/переменная) разорвать незакрытую скобку HTML-тега <...>
    const openLt = value.lastIndexOf("<", start - 1);
    const closeGtBefore = value.lastIndexOf(">", start - 1);
    if (openLt > closeGtBefore) {
      const nextGt = value.indexOf(">", start);
      if (nextGt !== -1) {
        start = nextGt + 1;
        end = Math.max(end, start);
      }
    }
    const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
    onChange(next.slice(0, maxLength));
    requestAnimationFrame(() => {
      el.focus();
      const pos = Math.min(next.length, start + snippet.length);
      el.setSelectionRange(pos, pos);
    });
  }

  function wrapSelection(openTag: string, closeTag: string, fallbackInner = "текст") {
    const el = taRef.current;
    if (!el) {
      insertAtCursor(`${openTag}${fallbackInner}${closeTag}`);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || fallbackInner;
    const wrapped = `${openTag}${selected}${closeTag}`;
    const next = `${value.slice(0, start)}${wrapped}${value.slice(end)}`;
    onChange(next.slice(0, maxLength));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + openTag.length, start + openTag.length + selected.length);
    });
  }

  function insertLink() {
    const url = window.prompt("Укажите ссылку (https://...)", "https://");
    if (!url || !url.trim()) return;
    const cleanUrl = url.trim().replace(/"/g, "&quot;");
    wrapSelection(`<a href="${cleanUrl}">`, "</a>", "Открыть");
  }

  async function handleImprove() {
    const draft = value.trim();
    if (!draft || improving || disabled) return;
    setImproving(true);
    try {
      const fn = onImproveText ?? improveCommunicationText;
      const res = await fn(draft);
      const next = res.improved?.trim();
      if (next) {
        setBeforeImproveText(value);
        onChange(next.slice(0, maxLength));
        onStatus?.({ type: "ok", text: "Текст улучшен с помощью ИИ" });
      }
    } catch (e) {
      onStatus?.({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setImproving(false);
    }
  }

  function handleUndoImprove() {
    if (beforeImproveText === null || disabled) return;
    onChange(beforeImproveText);
    setBeforeImproveText(null);
    onStatus?.({ type: "ok", text: "Возвращён исходный текст до обработки ИИ" });
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!onPasteImage || disabled) return;
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((it) => it.kind === "file" && it.type.startsWith("image/"));
    const file =
      imgItem?.getAsFile() ??
      Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    onPasteImage(file);
  }

  function formatPromoBenefit(p: PromoCodeDto): string {
    if (p.type === "percent") return `-${p.discount_percent ?? 0}%`;
    if (p.type === "rub") return `-${p.discount_rub ?? 0} ₽`;
    if (p.type === "gb") return `+${p.gift_gb ?? 0} ГБ`;
    return `+${p.gift_days ?? 0} дн.`;
  }

  function insertPromo(p: PromoCodeDto) {
    insertAtCursor(`Промокод: <code>${p.code}</code> (${formatPromoBenefit(p)})`);
    setPromoOpen(false);
  }

  return (
    <div className="comms-editor-box">
      <div className="comms-editor-toolbar">
        <div className="comms-editor-tools-left">
          {allowHtmlToolbar ? (
            <div className="comms-format-group" role="group" aria-label="Форматирование HTML">
              <button
                type="button"
                className="comms-tool-btn"
                disabled={disabled}
                title="Жирный (<b>)"
                onClick={() => wrapSelection("<b>", "</b>")}
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className="comms-tool-btn"
                disabled={disabled}
                title="Курсив (<i>)"
                onClick={() => wrapSelection("<i>", "</i>")}
              >
                <em>I</em>
              </button>
              <button
                type="button"
                className="comms-tool-btn"
                disabled={disabled}
                title="Подчёркнутый (<u>)"
                onClick={() => wrapSelection("<u>", "</u>")}
              >
                <span style={{ textDecoration: "underline" }}>U</span>
              </button>
              <button
                type="button"
                className="comms-tool-btn"
                disabled={disabled}
                title="Зачёркнутый (<s>)"
                onClick={() => wrapSelection("<s>", "</s>")}
              >
                <span style={{ textDecoration: "line-through" }}>S</span>
              </button>
              <button
                type="button"
                className="comms-tool-btn comms-tool-btn--mono"
                disabled={disabled}
                title="Моноширинный код (<code>)"
                onClick={() => wrapSelection("<code>", "</code>", "КОД")}
              >
                {"</>"}
              </button>
              <button
                type="button"
                className="comms-tool-btn"
                disabled={disabled}
                title="Ссылка (<a href>)"
                onClick={insertLink}
              >
                <IconLink size={14} />
              </button>
            </div>
          ) : null}

          {allowPromoPicker ? (
            <button
              type="button"
              className={`comms-tool-pill${promoOpen ? " active" : ""}`}
              disabled={disabled}
              onClick={() => setPromoOpen((v) => !v)}
            >
              <IconTag size={14} />
              <span>Промокод</span>
            </button>
          ) : null}
        </div>

        <div className="comms-editor-tools-right">
          {beforeImproveText !== null ? (
            <button
              type="button"
              className="comms-tool-pill"
              disabled={disabled || improving}
              onClick={handleUndoImprove}
              title="Вернуть текст до обработки ИИ"
            >
              <IconRepeat size={13} />
              <span>Вернуть до ИИ</span>
            </button>
          ) : null}
          <button
            type="button"
            className="comms-ai-btn"
            disabled={disabled || improving || !value.trim()}
            onClick={() => void handleImprove()}
            title="Улучшить маркетинговый текст рассылки с помощью ИИ"
          >
            {improving ? <Spinner /> : <IconSparkles size={14} />}
            <span>{improving ? "Улучшаем…" : "Улучшить с ИИ"}</span>
          </button>
          {onGenerateImagePrompt ? (
            <button
              type="button"
              className="comms-photo-prompt-btn"
              disabled={disabled || imagePromptDisabled}
              onClick={onGenerateImagePrompt}
              aria-label="Сгенерировать промпт для рекламного фото"
              title={imagePromptTitle}
            >
              <IconImage size={15} />
            </button>
          ) : null}
          <span className="comms-char-counter tabular-nums">
            {value.length} / {maxLength}
          </span>
        </div>
      </div>

      {promoOpen ? (
        <div className="comms-promo-drawer">
          {promosLoading ? (
            <span className="comms-muted-note">Загрузка промокодов…</span>
          ) : promos.length === 0 ? (
            <span className="comms-muted-note">Активных промокодов нет</span>
          ) : (
            <div className="comms-promo-list">
              {promos.slice(0, 12).map((p) => (
                <button key={p.id} type="button" className="comms-promo-chip" onClick={() => insertPromo(p)}>
                  <code>{p.code}</code>
                  <span>{formatPromoBenefit(p)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <textarea
        ref={taRef}
        className="comms-editor-textarea"
        value={value}
        onChange={(e) => {
          const nextVal = e.target.value;
          if (!nextVal) setBeforeImproveText(null);
          onChange(nextVal);
        }}
        onPaste={handlePaste}
        placeholder={placeholder}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        aria-label={ariaLabel ?? placeholder}
      />

      {/<[^>]*$/m.test(value) || /<[^>\n]*</.test(value) ? (
        <div className="comms-var-strip">
          <span className="comms-muted-note" style={{ color: "var(--danger, #e5484d)" }}>
            Проверьте HTML-теги: есть незакрытая скобка &lt; без &gt; (такой тег придёт как текст).
          </span>
        </div>
      ) : null}

      {variables.length > 0 ? (
        <div className="comms-var-strip">
          <span className="comms-var-caption">Переменные:</span>
          {variables.map((v) => (
            <button
              key={v.token}
              type="button"
              className="comms-var-chip"
              disabled={disabled}
              title={v.hint ?? v.label}
              onClick={() => insertAtCursor(v.token)}
            >
              <code>{v.token}</code>
              <span>{v.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
