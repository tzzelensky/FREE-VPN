import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { openExternalUrl } from "../../lib/openExternalUrl";
import { useWebAppI18n } from "../../i18n/webappI18n";

function prettyUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

type Props = {
  url: string;
  onCopy: (url: string) => void;
};

function dataUrlToBlob(dataUrl: string): Blob | null {
  const parts = dataUrl.split(",");
  if (parts.length !== 2) return null;
  const mimeMatch = /data:([^;]+);/.exec(parts[0] ?? "");
  const mime = mimeMatch?.[1] || "image/png";
  const bin = atob(parts[1] ?? "");
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export default function PaymentQrCard({ url, onCopy }: Props) {
  const { t } = useWebAppI18n();
  const [src, setSrc] = useState("");
  const [shareState, setShareState] = useState<"idle" | "done" | "err">("idle");

  useEffect(() => {
    if (shareState === "idle") return;
    const timer = window.setTimeout(() => setShareState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [shareState]);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(url, {
      width: 560,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#0b1220", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (alive) setSrc(dataUrl);
      })
      .catch(() => {
        if (alive) setSrc("");
      });
    return () => {
      alive = false;
    };
  }, [url]);

  async function handleSaveOrShare() {
    if (!src) return;
    try {
      const blob = dataUrlToBlob(src);
      if (blob && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const file = new File([blob], "payment-qr.png", { type: "image/png" });
        const canShareFiles =
          typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });
        if (canShareFiles) {
          await navigator.share({ files: [file], title: t("QR-код для оплаты") });
          setShareState("done");
          return;
        }
      }
      const a = document.createElement("a");
      a.href = src;
      a.download = "payment-qr.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setShareState("done");
    } catch (err) {
      if ((err as { name?: string } | null)?.name === "AbortError") return;
      setShareState("err");
    }
  }

  return (
    <div className="mn-qrpay">
      <div className="mn-qrpay__frame">
        {src ? (
          <img className="mn-qrpay__img" src={src} alt={t("QR-код для оплаты")} />
        ) : (
          <div className="mn-qrpay__placeholder" aria-hidden />
        )}
      </div>
      <p className="mn-qrpay__hint">{t("Отсканируйте камерой другого телефона или в приложении банка")}</p>
      <button
        type="button"
        className={`mn-qrpay__share${shareState === "done" ? " is-done" : ""}`}
        disabled={!src}
        onClick={() => void handleSaveOrShare()}
      >
        {shareState === "done"
          ? t("QR сохранён ✓")
          : shareState === "err"
            ? t("Не удалось сохранить QR")
            : t("Сохранить / Поделиться QR")}
      </button>
      <div className="mn-qrpay__link-row">
        <button type="button" className="mn-qrpay__link" title={url} onClick={() => openExternalUrl(url)}>
          {prettyUrl(url)}
        </button>
        <button type="button" className="mn-qrpay__copy" onClick={() => onCopy(url)}>
          {t("Скопировать")}
        </button>
      </div>
    </div>
  );
}
