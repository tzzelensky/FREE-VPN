import { useEffect, useRef, useState } from "react";
import { panelLastDeployAtMs, panelVersionLabel } from "../panelVersion";
import { usePanelSettings } from "../panelSettingsContext";
import { DEFAULT_TIMEZONE } from "../lib/timezone";
import { useAdminI18n } from "../i18n/adminI18n";

const TZ_CITY_LABEL: Record<string, string> = {
  "Asia/Yekaterinburg": "Екатеринбург",
  "Europe/Moscow": "Москва",
  "Asia/Yerevan": "Ереван",
};

function formatPanelDateTime(ts: number, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ts));
}

type Props = {
  brandName: string;
};

export default function AdminPageFooter({ brandName }: Props) {
  const { t, dateLocale } = useAdminI18n();
  const panel = usePanelSettings();
  const timeZone = panel.settings?.ui.timezone?.trim() || DEFAULT_TIMEZONE;
  const cityLabel = TZ_CITY_LABEL[timeZone] ? t(TZ_CITY_LABEL[timeZone]!) : timeZone;

  const [now, setNow] = useState(() => Date.now());
  const [tipOpen, setTipOpen] = useState(false);
  const tipWrapRef = useRef<HTMLLIElement | null>(null);
  const lastDeployAt = panelLastDeployAtMs();
  const lastDeployLabel = formatPanelDateTime(lastDeployAt, timeZone, dateLocale);
  const year = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric" }).format(new Date(now));

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!tipOpen) return;
    const onDoc = (e: MouseEvent) => {
      const el = tipWrapRef.current;
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      setTipOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTipOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [tipOpen]);

  const brand = brandName.trim() || t("Сервис");

  return (
    <footer className="admin-page-footer" role="contentinfo">
      <p className="admin-page-footer__copy">
        {t("© {year} {brand}. Все права защищены.", { year, brand })}
      </p>
      <ul className="admin-page-footer__meta">
        <li ref={tipWrapRef} className="admin-page-footer__version-wrap">
          <span className="admin-page-footer__meta-label">{t("Версия")}</span>
          <button
            type="button"
            className="admin-page-footer__meta-value admin-page-footer__version"
            aria-expanded={tipOpen}
            aria-haspopup="dialog"
            onClick={() => setTipOpen((v) => !v)}
          >
            {panelVersionLabel(undefined, brandName)}
          </button>
          {tipOpen ? (
            <div className="admin-page-footer__tip" role="dialog" aria-label={t("Обновление панели")}>
              <div className="admin-page-footer__tip-title">{t("Обновление панели")}</div>
              <time dateTime={new Date(lastDeployAt).toISOString()}>
                {lastDeployLabel} ({cityLabel})
              </time>
            </div>
          ) : null}
        </li>
        <li>
          <span className="admin-page-footer__meta-label">{cityLabel}</span>
          <time className="admin-page-footer__meta-value" dateTime={new Date(now).toISOString()}>
            {formatPanelDateTime(now, timeZone, dateLocale)}
          </time>
        </li>
      </ul>
    </footer>
  );
}
