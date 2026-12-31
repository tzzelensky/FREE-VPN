import { useEffect, useState } from "react";
import QRCode from "qrcode";
import PrimaryButton from "./PrimaryButton";
import SecondaryButton from "./SecondaryButton";
import MySubModalBackdrop from "./MySubModalBackdrop";
import type { MySubTheme } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

interface Props {
  open: boolean;
  onClose: () => void;
  url: string;
  subscriptionName?: string;
  onCopy: (url: string) => void;
  theme: MySubTheme;
}

export default function SubscriptionQrModal({
  open,
  onClose,
  url,
  subscriptionName,
  onCopy,
  theme,
}: Props) {
  const { t } = useWebAppI18n();
  const [src, setSrc] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !url) {
      setSrc("");
      return;
    }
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
  }, [open, url]);

  return (
    <MySubModalBackdrop open={open} theme={theme} onClose={onClose}>
      <div
        className="mn-modal mn-modal--solid mn-sub-qr-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("QR-код для подключения подписки")}
      >
        <div className="mn-sub-qr-modal__hero">
          <button
            type="button"
            className="mn-instruction__close"
            onClick={onClose}
            aria-label={t("Закрыть")}
          >
            ×
          </button>
          <span className="mn-instruction__kicker">{t("Быстрое подключение")}</span>
          <h2 className="mn-sub-qr-modal__title">
            {subscriptionName ? t("QR-код: {name}", { name: subscriptionName }) : t("QR-код подписки")}
          </h2>
          <p className="mn-sub-qr-modal__desc">
            {t("Наведите камеру другого устройства или отсканируйте код в приложении Happ / V2Ray")}
          </p>
        </div>

        <div className="mn-sub-qr-modal__code-wrap">
          {src ? (
            <img className="mn-sub-qr-modal__img" src={src} alt={t("QR-код подписки")} />
          ) : (
            <div className="mn-sub-qr-modal__placeholder" aria-hidden />
          )}
        </div>

        <div className="mn-modal__foot mn-modal__foot--stack">
          <SecondaryButton
            fullWidth
            onClick={() => {
              onCopy(url);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            }}
          >
            {copied ? t("Ссылка скопирована!") : t("Скопировать ссылку")}
          </SecondaryButton>
          <PrimaryButton fullWidth onClick={onClose}>
            {t("Закрыть")}
          </PrimaryButton>
        </div>
      </div>
    </MySubModalBackdrop>
  );
}
