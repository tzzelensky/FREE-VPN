import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { useModalEscape } from "../hooks/useModalEscape";
import { OPENFLUX_APP_LINKS } from "../lib/openfluxLinks";
import { useAdminI18n } from "../i18n/adminI18n";

export interface OpenFluxQrTarget {
  channel_name: string;
  share_link: string;
  direct_port?: number;
  carrier_type?: string;
  qr_svg?: string;
}

interface Props {
  channel: OpenFluxQrTarget | null;
  onClose: () => void;
}

export default function OpenFluxQrModal({ channel, onClose }: Props) {
  const { t } = useAdminI18n();
  const [dataUrl, setDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [rendering, setRendering] = useState(false);

  useModalEscape(onClose, Boolean(channel));

  useEffect(() => {
    if (!channel?.share_link) {
      setDataUrl("");
      return;
    }

    let alive = true;
    setRendering(true);

    // Generate high-resolution, low-density, wide-margin QR code
    // margin: 4 creates the standard quiet zone so phone cameras lock on instantly.
    // errorCorrectionLevel: 'L' lowers module density for long base64 strings.
    QRCode.toDataURL(channel.share_link, {
      width: 640,
      margin: 4,
      errorCorrectionLevel: "L",
      color: {
        dark: "#000000",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (alive) {
          setDataUrl(url);
          setRendering(false);
        }
      })
      .catch((err) => {
        console.error("Ошибка генерации QR-кода OpenFlux:", err);
        if (alive) setRendering(false);
      });

    return () => {
      alive = false;
    };
  }, [channel?.share_link]);

  if (!channel) return null;

  const handleCopy = () => {
    if (!channel.share_link) return;
    navigator.clipboard.writeText(channel.share_link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const carrierLabel =
    channel.carrier_type === "cupsonline"
      ? "Cups.online"
      : channel.carrier_type === "vyandex"
      ? t("Яндекс Документы")
      : channel.carrier_type === "vmailru"
      ? "Mail.ru"
      : channel.carrier_type || "Direct";

  return createPortal(
    <div
      className="modal-backdrop modal-backdrop--nested openflux-qr-lightbox-backdrop"
      style={{
        zIndex: 1300,
        backgroundColor: "rgba(3, 7, 18, 0.82)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
      }}
      onClick={onClose}
    >
      <div
        className="openflux-qr-lightbox-card"
        style={{
          width: "100%",
          maxWidth: 440,
          backgroundColor: "var(--panel, #181b22)",
          color: "var(--text, #f3f4f6)",
          borderRadius: 20,
          border: "1px solid rgba(255, 255, 255, 0.14)",
          boxShadow: "0 25px 60px -10px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(99, 102, 241, 0.25)",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          position: "relative",
          animation: "proto-modal-enter 0.2s cubic-bezier(0.16, 1, 0.3, 1) both",
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="openflux-qr-title"
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("Закрыть")}
          style={{
            position: "absolute",
            top: 14,
            right: 14,
            background: "rgba(255, 255, 255, 0.08)",
            border: "none",
            borderRadius: "50%",
            width: 32,
            height: 32,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--muted, #9ca3af)",
            fontSize: "1.2rem",
            cursor: "pointer",
            lineHeight: 1,
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = "rgba(255, 255, 255, 0.18)";
            e.currentTarget.style.color = "#ffffff";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = "rgba(255, 255, 255, 0.08)";
            e.currentTarget.style.color = "var(--muted, #9ca3af)";
          }}
        >
          ✕
        </button>

        {/* Header */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
            <span style={{ fontSize: 18 }} aria-hidden>🛡️</span>
            <span
              style={{
                fontSize: "0.74rem",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "#818cf8",
                background: "rgba(99, 102, 241, 0.15)",
                padding: "2px 8px",
                borderRadius: 6,
              }}
            >
              OpenFlux QR
            </span>
          </div>
          <h3
            id="openflux-qr-title"
            style={{
              margin: "4px 0",
              fontSize: "1.25rem",
              fontWeight: 700,
              color: "#ffffff",
            }}
          >
            {channel.channel_name}
          </h3>
          <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--muted, #9ca3af)" }}>
            {t("Канал:")} <b style={{ color: "#e5e7eb" }}>{carrierLabel}</b>
            {channel.direct_port ? ` · ${t("порт")} :${channel.direct_port}` : ""}
          </p>
        </div>

        {/* Large Crisp QR Display Box */}
        <div
          style={{
            width: "min(320px, 80vw)",
            height: "min(320px, 80vw)",
            backgroundColor: "#ffffff",
            borderRadius: 16,
            padding: 14,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 10px 30px rgba(0, 0, 0, 0.45)",
            margin: "0 auto 16px auto",
            position: "relative",
            overflow: "hidden",
          }}
        >
          {rendering ? (
            <div style={{ color: "#4b5563", fontSize: "0.88rem" }}>{t("Генерация QR-кода...")}</div>
          ) : dataUrl ? (
            <img
              src={dataUrl}
              alt={t("QR-код для подключения к OpenFlux {name}", { name: channel.channel_name })}
              style={{
                width: "100%",
                height: "100%",
                display: "block",
                imageRendering: "crisp-edges",
              }}
            />
          ) : channel.qr_svg ? (
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(channel.qr_svg)}`}
              alt={t("QR-код OpenFlux")}
              style={{
                width: "100%",
                height: "100%",
                display: "block",
                imageRendering: "crisp-edges",
              }}
            />
          ) : (
            <div style={{ color: "#ef4444", fontSize: "0.88rem" }}>{t("Не удалось отобразить QR")}</div>
          )}
        </div>

        {/* Help text */}
        <p style={{ margin: "0 0 16px 0", fontSize: "0.84rem", color: "var(--muted, #9ca3af)", lineHeight: 1.4 }}>
          {t("Отсканируйте камерой в приложении OpenFlux или скопируйте ссылку для ручного импорта:")}
        </p>

        {/* Share Link input */}
        <div style={{ width: "100%", marginBottom: 14 }}>
          <input
            type="text"
            readOnly
            value={channel.share_link}
            onClick={(e) => (e.target as HTMLInputElement).select()}
            style={{
              width: "100%",
              padding: "9px 12px",
              borderRadius: 8,
              backgroundColor: "rgba(0, 0, 0, 0.4)",
              border: "1px solid rgba(255, 255, 255, 0.14)",
              color: "#e5e7eb",
              fontSize: "0.78rem",
              fontFamily: "monospace",
              boxSizing: "border-box",
              textAlign: "left",
            }}
          />
        </div>

        {/* Primary Actions */}
        <div style={{ display: "flex", gap: 10, width: "100%", marginBottom: 16 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleCopy}
            style={{
              flex: 1,
              padding: "10px 14px",
              fontWeight: 600,
              fontSize: "0.88rem",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            {copied ? t("✓ Скопировано!") : t("📋 Скопировать ссылку")}
          </button>

          {dataUrl && (
            <a
              href={dataUrl}
              download={`openflux-${channel.channel_name.replace(/[^a-zA-Z0-9_-]/g, "_")}.png`}
              className="btn btn-secondary"
              style={{
                padding: "10px 14px",
                fontWeight: 600,
                fontSize: "0.88rem",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                textDecoration: "none",
                whiteSpace: "nowrap",
              }}
              title={t("Скачать PNG изображение QR-кода")}
            >
              📥 PNG
            </a>
          )}
        </div>

        {/* Quick App Links */}
        <div
          style={{
            width: "100%",
            padding: "10px 12px",
            borderRadius: 10,
            backgroundColor: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <span style={{ fontSize: "0.78rem", color: "var(--muted, #9ca3af)" }}>{t("Клиенты:")}</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a
              href={OPENFLUX_APP_LINKS.androidApk}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: "0.78rem", color: "#38bdf8", textDecoration: "none" }}
            >
              Android APK ↗
            </a>
            <span style={{ color: "rgba(255,255,255,0.2)" }}>·</span>
            <a
              href={OPENFLUX_APP_LINKS.iosTestFlight}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: "0.78rem", color: "#38bdf8", textDecoration: "none" }}
            >
              iOS TestFlight ↗
            </a>
            <span style={{ color: "rgba(255,255,255,0.2)" }}>·</span>
            <a
              href={OPENFLUX_APP_LINKS.desktop}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: "0.78rem", color: "#38bdf8", textDecoration: "none" }}
            >
              Desktop ↗
            </a>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
