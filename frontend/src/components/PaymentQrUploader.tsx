import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import QRCode from "qrcode";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import { decodeQrFromBlob, qrTextToPaymentUrl, type QrDecodeResult } from "../lib/qrDecode";
import Spinner from "./Spinner";

type Props = {
  url: string;
  onChange: (url: string) => void;
  inputId?: string;
};

const pasteTargets = new Set<symbol>();
let activePasteTarget: symbol | null = null;

/** Ctrl+V обрабатывает загрузчик под курсором/фокусом, иначе — первый на странице. */
function ownsPaste(me: symbol): boolean {
  if (pasteTargets.size <= 1) return true;
  if (activePasteTarget && pasteTargets.has(activePasteTarget)) return activePasteTarget === me;
  return pasteTargets.values().next().value === me;
}

function errorText(res: Exclude<QrDecodeResult, { ok: true }>): string {
  if (res.reason === "not_url") return adminT("В QR-коде нет ссылки на оплату — нужен QR со ссылкой (https://…).");
  if (res.reason === "bad_image") return adminT("Не удалось открыть изображение. Попробуйте PNG или JPG.");
  return adminT("QR-код не найден. Попробуйте более чёткое фото, где код целиком в кадре.");
}

function imageFromDataTransfer(dt: DataTransfer | null): File | null {
  if (!dt) return null;
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  return Array.from(dt.files ?? []).find((f) => f.type.startsWith("image/")) ?? null;
}

function IconPaste() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="6" y="4" width="12" height="17" rx="2.5" />
      <path d="M9 4.5V3.8A1.8 1.8 0 0 1 10.8 2h2.4A1.8 1.8 0 0 1 15 3.8v.7" />
      <path d="M9.5 11h5M9.5 15h5" />
    </svg>
  );
}

function IconFile() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <circle cx="9" cy="10" r="1.7" />
      <path d="m20.5 16-5-5-8 8" />
    </svg>
  );
}

function IconCamera() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z" />
      <circle cx="12" cy="12.5" r="3.4" />
    </svg>
  );
}

function IconQr() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.2" />
      <rect x="14" y="3.5" width="6.5" height="6.5" rx="1.2" />
      <rect x="3.5" y="14" width="6.5" height="6.5" rx="1.2" />
      <path d="M14 14h2.5v2.5H14zM18 18h2.5v2.5H18zM18 14h2.5M14 20.5h2.5" />
    </svg>
  );
}

export default function PaymentQrUploader({ url, onChange, inputId = "pay-qr-url" }: Props) {
  const { t } = useAdminI18n();
  const [pasteKey] = useState(() => Symbol("qr-paste"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [qrSrc, setQrSrc] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const showDrop = !url || replacing;

  useEffect(() => {
    const value = url.trim();
    if (!value) {
      setQrSrc("");
      return;
    }
    let alive = true;
    QRCode.toDataURL(value, { width: 360, margin: 1, errorCorrectionLevel: "M" })
      .then((src) => alive && setQrSrc(src))
      .catch(() => alive && setQrSrc(""));
    return () => {
      alive = false;
    };
  }, [url]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(""), 6000);
    return () => window.clearTimeout(t);
  }, [note]);

  const handleImage = useCallback(
    async (blob: Blob) => {
      setBusy(true);
      setError("");
      setNote("");
      try {
        const res = await decodeQrFromBlob(blob);
        if (res.ok) {
          onChange(res.url);
          setReplacing(false);
          setNote(t("QR-код распознан. Не забудьте нажать «Сохранить»."));
        } else {
          setError(errorText(res));
        }
      } finally {
        setBusy(false);
      }
    },
    [onChange],
  );

  useEffect(() => {
    if (!showDrop) return;
    const onPaste = (e: ClipboardEvent) => {
      if (!ownsPaste(pasteKey)) return;
      const img = imageFromDataTransfer(e.clipboardData);
      if (!img) return;
      e.preventDefault();
      void handleImage(img);
    };
    pasteTargets.add(pasteKey);
    window.addEventListener("paste", onPaste);
    return () => {
      pasteTargets.delete(pasteKey);
      if (activePasteTarget === pasteKey) activePasteTarget = null;
      window.removeEventListener("paste", onPaste);
    };
  }, [showDrop, handleImage, pasteKey]);

  async function pasteFromClipboard() {
    setError("");
    setNote("");
    if (!navigator.clipboard?.read) {
      setError(t("Браузер не даёт прочитать буфер кнопкой — нажмите Ctrl+V (⌘V) прямо на этой странице."));
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((tp) => tp.startsWith("image/"));
        if (type) {
          await handleImage(await item.getType(type));
          return;
        }
      }
      for (const item of items) {
        if (!item.types.includes("text/plain")) continue;
        const text = (await (await item.getType("text/plain")).text()).trim();
        const res = qrTextToPaymentUrl(text);
        if (res.ok) {
          onChange(res.url);
          setReplacing(false);
          setNote(t("Вставлена ссылка из буфера. Не забудьте нажать «Сохранить»."));
          return;
        }
      }
      setError(t("В буфере нет картинки. Скопируйте изображение QR-кода и попробуйте снова."));
    } catch {
      setError(t("Нет доступа к буферу. Разрешите доступ или нажмите Ctrl+V (⌘V) на этой странице."));
    }
  }

  function onPickFile(input: HTMLInputElement | null) {
    const file = input?.files?.[0];
    if (input) input.value = "";
    if (file) void handleImage(file);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const img = imageFromDataTransfer(e.dataTransfer);
    if (img) void handleImage(img);
    else setError(t("Перетащите файл изображения (PNG, JPG, WEBP)."));
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setNote(t("Ссылка скопирована."));
    } catch {
      setError(t("Не удалось скопировать ссылку."));
    }
  }

  return (
    <div
      className="pay-qr"
      onPointerEnter={() => {
        activePasteTarget = pasteKey;
      }}
      onFocusCapture={() => {
        activePasteTarget = pasteKey;
      }}
    >
      {url ? (
        <div className="pay-qr-result">
          <div className="pay-qr-result__qr">
            {qrSrc ? <img src={qrSrc} alt={t("QR-код оплаты")} /> : <div className="pay-qr-result__qr-empty" />}
          </div>
          <div className="pay-qr-result__body">
            <span className="pay-qr-badge">{t("QR распознан")}</span>
            <div className="form-field">
              <label htmlFor={inputId}>{t("Ссылка из QR-кода")}</label>
              <input
                id={inputId}
                value={url}
                onChange={(e) => onChange(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <p className="field-hint">{t("Клиенты увидят чистый QR-код по этой ссылке и саму ссылку под ним.")}</p>
            </div>
            <div className="pay-qr-result__actions">
              <button type="button" className="ghost" onClick={() => window.open(url, "_blank", "noopener,noreferrer")}>
                {t("Открыть")}
              </button>
              <button type="button" className="ghost" onClick={() => void copyUrl()}>
                {t("Скопировать")}
              </button>
              <button type="button" className="ghost" onClick={() => setReplacing((v) => !v)}>
                {replacing ? t("Отмена") : t("Заменить QR")}
              </button>
              <button
                type="button"
                className="ghost danger"
                onClick={() => {
                  onChange("");
                  setReplacing(false);
                  setNote(t("QR-код удалён. Не забудьте нажать «Сохранить»."));
                }}
              >
                {t("Убрать QR")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showDrop ? (
        <div
          className={`pay-qr-drop${dragOver ? " is-over" : ""}${busy ? " is-busy" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <span className="pay-qr-drop__icon">
            <IconQr />
          </span>
          <strong className="pay-qr-drop__title">{t("Загрузите QR-код оплаты")}</strong>
          <span className="pay-qr-drop__sub">{t("Перетащите фото сюда или нажмите Ctrl+V (⌘V) — панель сама расшифрует ссылку")}</span>
          <div className="pay-qr-actions">
            <button type="button" className="pay-qr-action pay-qr-action--paste" disabled={busy} onClick={() => void pasteFromClipboard()}>
              <IconPaste />
              <span>{t("Вставить из буфера")}</span>
            </button>
            <button type="button" className="pay-qr-action pay-qr-action--file" disabled={busy} onClick={() => fileRef.current?.click()}>
              <IconFile />
              <span>{t("Выбрать файл")}</span>
            </button>
            <button type="button" className="pay-qr-action pay-qr-action--camera" disabled={busy} onClick={() => cameraRef.current?.click()}>
              <IconCamera />
              <span>{t("Сфотографировать")}</span>
            </button>
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPickFile(e.currentTarget)} />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => onPickFile(e.currentTarget)}
          />
          {busy ? (
            <span className="pay-qr-drop__status">
              <Spinner /> {t("Распознаём QR-код…")}
            </span>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="pay-qr-msg pay-qr-msg--err" role="alert">
          {error}
        </p>
      ) : note ? (
        <p className="pay-qr-msg pay-qr-msg--ok" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
