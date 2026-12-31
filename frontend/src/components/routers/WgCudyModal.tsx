import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useAdminI18n } from "../../i18n/adminI18n";
import AdminModalBackdrop from "../AdminModalBackdrop";
import type { WgPeerConfigDto } from "../../api/routers";

type Props = {
  peerName: string;
  config: Omit<WgPeerConfigDto, "ok">;
  downloadUrl?: string;
  onClose: () => void;
  onDownloadConf: () => void;
};

type FieldSpec = {
  key: string;
  label: string;
  value: string;
  secret?: boolean;
};

export default function WgCudyModal({
  peerName,
  config,
  downloadUrl,
  onClose,
  onDownloadConf,
}: Props) {
  const { t } = useAdminI18n();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [showSecrets, setShowSecrets] = useState(false);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(config.conf, { width: 220, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [config.conf]);

  const interfaceFields: FieldSpec[] = [
    { key: "privateKey", label: "Private Key", value: config.cudy.privateKey, secret: true },
    { key: "address", label: "Address (IP)", value: config.cudy.address },
    { key: "dns", label: "DNS", value: config.cudy.dns },
    { key: "mtu", label: "MTU", value: String(config.cudy.mtu) },
  ];

  const peerFields: FieldSpec[] = [
    { key: "serverPublicKey", label: t("Public Key сервера"), value: config.cudy.serverPublicKey },
    { key: "endpoint", label: t("Endpoint (IP:порт)"), value: config.cudy.endpoint },
    { key: "allowedIps", label: "Allowed IPs", value: config.cudy.allowedIps },
    { key: "keepalive", label: "Persistent Keepalive", value: String(config.cudy.persistentKeepalive) },
  ];
  if (config.cudy.presharedKey) {
    peerFields.push({
      key: "presharedKey",
      label: "Preshared Key",
      value: config.cudy.presharedKey,
      secret: true,
    });
  }

  function handleCopy(key: string, val: string) {
    const markCopied = () => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    };
    const fallbackCopy = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = val;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        markCopied();
      } catch {
        // ignore
      }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(val).then(markCopied).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function renderFieldGroup(title: string, items: FieldSpec[]) {
    return (
      <div className="routers-cudy-group">
        <div className="routers-cudy-group-title">{title}</div>
        <div className="routers-cudy-grid">
          {items.map((f) => {
            const isMasked = Boolean(f.secret && !showSecrets);
            const display = isMasked ? "•".repeat(Math.min(28, Math.max(12, f.value.length))) : f.value;
            const isCopied = copiedKey === f.key;
            return (
              <div key={f.key} className="routers-cudy-field">
                <div className="routers-cudy-field-top">
                  <span className="routers-cudy-label">{f.label}</span>
                  <button
                    type="button"
                    className={`routers-copy-btn${isCopied ? " is-copied" : ""}`}
                    onClick={() => handleCopy(f.key, f.value)}
                  >
                    {isCopied ? t("✓ Скопировано") : t("Копировать")}
                  </button>
                </div>
                <div
                  className={`routers-cudy-val${isMasked ? " is-masked" : ""}`}
                  title={isMasked ? t("Нажмите «Показать ключи» или «Копировать»") : f.value}
                >
                  {display}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <AdminModalBackdrop onClose={onClose}>
      <div
        className="modal routers-cudy-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("Поля WireGuard для {name}", { name: peerName })}
      >
        <div className="modal-head routers-cudy-head">
          <div>
            <div className="routers-cudy-title-row">
              <h3>{t("Настройка роутера (WireGuard)")}</h3>
              <span className="routers-cudy-peer-badge">{peerName}</span>
            </div>
            <p className="field-hint" style={{ margin: "0.2rem 0 0" }}>
              {t("Cudy / Keenetic / MikroTik / ASUS — импортируйте файл")} <code>.conf</code> {t("или скопируйте поля вручную.")}
            </p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t("Закрыть")}>
            ×
          </button>
        </div>

        <div className="modal-body routers-cudy-body">
          <div className="routers-cudy-layout">
            <div className="routers-cudy-fields">
              {renderFieldGroup(t("Интерфейс (Клиент)"), interfaceFields)}
              {renderFieldGroup(t("Сервер (Peer)"), peerFields)}
            </div>

            <aside className="routers-cudy-aside">
              <div className="routers-cudy-qr">
                {qrDataUrl ? (
                  <div className="routers-cudy-qr-frame">
                    <img src={qrDataUrl} alt={t("QR-код WireGuard для {name}", { name: peerName })} />
                  </div>
                ) : (
                  <div className="routers-cudy-hint">{t("Генерация QR…")}</div>
                )}
                <div className="routers-cudy-hint">
                  {t("Отсканируйте в приложении WireGuard для быстрой проверки канала с телефона.")}
                </div>
              </div>

              <div className="routers-cudy-aside-actions">
                {downloadUrl ? (
                  <a
                    className="btn primary routers-aside-btn"
                    href={downloadUrl}
                    download={config.filename}
                  >
                    {t("Скачать {name}", { name: config.filename })}
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn primary routers-aside-btn"
                    onClick={onDownloadConf}
                  >
                    {t("Скачать {name}", { name: config.filename })}
                  </button>
                )}

                <button
                  type="button"
                  className="btn ghost routers-aside-btn"
                  onClick={() => handleCopy("full_conf", config.conf)}
                >
                  {copiedKey === "full_conf" ? t("✓ Весь .conf скопирован") : t("Скопировать весь .conf")}
                </button>

                <button
                  type="button"
                  className="btn ghost routers-aside-btn"
                  onClick={() => setShowSecrets((v) => !v)}
                >
                  {showSecrets ? t("Скрыть секретные ключи") : t("Показать секретные ключи")}
                </button>
              </div>
            </aside>
          </div>
        </div>

        <div className="modal-footer routers-cudy-footer">
          <button type="button" className="btn routers-btn-sm" onClick={onClose}>
            {t("Закрыть")}
          </button>
          {downloadUrl ? (
            <a
              className="btn primary routers-btn-sm"
              href={downloadUrl}
              download={config.filename}
            >
              {t("Скачать файл для импорта (.conf)")}
            </a>
          ) : (
            <button type="button" className="btn primary routers-btn-sm" onClick={onDownloadConf}>
              {t("Скачать файл для импорта (.conf)")}
            </button>
          )}
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
