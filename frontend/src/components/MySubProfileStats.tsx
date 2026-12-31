import { useEffect, useState } from "react";
import {
  fetchOpenFluxClientPayload,
  type MySubProfileDto,
  type OpenFluxClientPayloadDto,
} from "../api";
import { useWebAppI18n } from "../i18n/webappI18n";
import { pluralForm } from "../i18n/translate";
import type { AppLanguage } from "../i18n/types";

type SubStats = MySubProfileDto["subscriptions"][number]["stats"];
type Sub = MySubProfileDto["subscriptions"][number];
type Whitelist = NonNullable<MySubProfileDto["whitelist"]>;

function daysLabel(count: number, lang: AppLanguage): string {
  const n = Math.max(0, Math.floor(count));
  const word = pluralForm(lang, n, {
    ru: ["день", "дня", "дней"],
    en: ["day", "days"],
    de: ["Tag", "Tage"],
  });
  return `${n} ${word}`;
}

function formatWlDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleDateString(locale, {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  } catch {
    return null;
  }
}

function ringPercentValue(percent: number | null, unlimited = false): number {
  if (unlimited) return 100;
  if (percent == null) return 0;
  return Math.max(0, Math.min(100, percent));
}

function TrafficBlock({ sub, st }: { sub: Sub; st: SubStats }) {
  const { t } = useWebAppI18n();
  return (
    <div className="mysub-profile-traffic">
      <div className="mysub-profile-traffic__labels">
        <span>{t("Трафик")}</span>
        <span>
          {sub.used_text} / {sub.total_text}
        </span>
      </div>
      <div className="mysub-profile-traffic__bar">
        <div
          className="mysub-profile-traffic__fill"
          style={{
            width: st.unlimited_traffic ? "18%" : `${st.traffic_percent ?? 0}%`,
          }}
        />
      </div>
    </div>
  );
}

function RingGauge({
  valueLabel,
  subLabel,
  percent,
  tone,
  unlimited = false,
}: {
  valueLabel: string;
  subLabel: string;
  percent: number | null;
  tone: "ok" | "warn" | "bad" | "muted";
  unlimited?: boolean;
}) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const p = ringPercentValue(percent, unlimited);
  const offset = c - (p / 100) * c;
  return (
    <div className={`mysub-ring-gauge mysub-ring-gauge--${tone}`}>
      <svg viewBox="0 0 100 100" className="mysub-ring-gauge__svg" aria-hidden>
        <circle className="mysub-ring-gauge__track" cx="50" cy="50" r={r} />
        <circle
          className="mysub-ring-gauge__fill"
          cx="50"
          cy="50"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="mysub-ring-gauge__center">
        <strong>{valueLabel}</strong>
        <span>{subLabel}</span>
      </div>
    </div>
  );
}

function fallbackSubStats(sub: Sub): SubStats {
  if (sub.stats) return sub.stats;
  const now = Date.now();
  const active = sub.enable && (sub.expiry_time <= 0 || sub.expiry_time > now);
  const remaining_ms = sub.expiry_time > 0 ? Math.max(0, sub.expiry_time - now) : null;
  const remaining_days =
    remaining_ms != null ? (remaining_ms > 0 ? Math.max(1, Math.ceil(remaining_ms / 86400000)) : 0) : null;
  let traffic_percent: number | null = null;
  if (sub.total_gb > 0) {
    const limit = sub.total_gb * 1073741824;
    traffic_percent = Math.min(100, Math.round(((sub.traffic_up + sub.traffic_down) / limit) * 100));
  }
  return {
    subscription_active: active,
    access_ok: sub.allowed,
    unlimited_time: sub.expiry_time <= 0,
    unlimited_traffic: sub.total_gb <= 0,
    remaining_ms,
    remaining_days,
    time_progress:
      remaining_ms == null ? null : remaining_ms <= 0 ? 0 : Math.min(100, Math.round((remaining_ms / (30 * 86400000)) * 100)),
    traffic_percent,
    expiry_label:
      sub.expiry_time > 0
        ? new Date(sub.expiry_time).toLocaleDateString("ru-RU", {
            day: "2-digit",
            month: "long",
            year: "numeric",
          })
        : null,
  };
}

function SubscriptionStatsCard({ sub, title }: { sub: Sub; title?: string }) {
  const { t, lang, dateLocale } = useWebAppI18n();
  const st = sub.stats ?? {
    ...fallbackSubStats(sub),
    expiry_label:
      sub.expiry_time > 0
        ? new Date(sub.expiry_time).toLocaleDateString(dateLocale, {
            day: "2-digit",
            month: "long",
            year: "numeric",
          })
        : null,
  };
  const tone = st.subscription_active ? (st.access_ok ? "ok" : "warn") : "bad";
  const timeValue = st.unlimited_time
    ? "∞"
    : st.remaining_days != null && st.remaining_days > 0
      ? String(st.remaining_days)
      : "0";
  const timeSub = st.unlimited_time
    ? t("без срока")
    : st.remaining_days != null && st.remaining_days > 0
      ? daysLabel(st.remaining_days, lang)
      : t("истекла");

  return (
    <article className={`mysub-profile-stat-card mysub-profile-stat-card--${tone}`}>
      <header className="mysub-profile-stat-card__head">
        <span className="mysub-profile-stat-card__icon" aria-hidden>
          📡
        </span>
        <div>
          <h4>{title?.trim() || t("Основная подписка")}</h4>
          <p className="mysub-profile-stat-card__badge">
            {st.subscription_active ? (st.access_ok ? t("Активна") : t("Ограничена")) : t("Неактивна")}
          </p>
        </div>
      </header>
      <div className="mysub-profile-stat-card__body">
        <RingGauge
          valueLabel={timeValue}
          subLabel={timeSub}
          percent={st.time_progress}
          tone={tone}
          unlimited={st.unlimited_time}
        />
        <div className="mysub-profile-stat-card__meta">
          {st.expiry_label ? (
            <p>
              <span className="muted">{t("До")}</span> <b>{st.expiry_label}</b>
            </p>
          ) : (
            <p>
              <b>{t("Без срока")}</b>
            </p>
          )}
          <TrafficBlock sub={sub} st={st} />
        </div>
      </div>
    </article>
  );
}

/** Статус БС для карточки профиля — по выбранной подписке, иначе глобальный оффер. */
function resolveProfileWhitelist(subscription: Sub | undefined, whitelist: Whitelist | undefined): Whitelist | undefined {
  if (!whitelist || whitelist.status === "hidden" || !whitelist.visible) return whitelist;
  const subWl = subscription?.whitelist;
  if (!subWl) return whitelist;

  const statusMap = {
    none: "not_connected",
    active: "connected",
    suspended: "suspended",
    expired: "expired",
  } as const;
  const status = statusMap[subWl.status] ?? "not_connected";
  const connected = status === "connected" || status === "suspended";

  return {
    ...whitelist,
    status,
    can_buy: Boolean(subWl.can_buy) && !connected,
    active_until: subWl.active_until ?? null,
    remaining_days: subWl.remaining_days ?? null,
    access_status: subWl.status,
    block_reason: subWl.block_reason ?? whitelist.block_reason ?? null,
  };
}

function WhitelistStatsCard({ wl, sub }: { wl: Whitelist; sub?: Sub }) {
  const { t, lang, dateLocale } = useWebAppI18n();
  if (!wl.visible || wl.status === "hidden") return null;

  const tone =
    wl.status === "connected"
      ? "ok"
      : wl.status === "suspended"
        ? "warn"
        : wl.status === "expired"
          ? "bad"
          : "muted";

  const statusLabel =
    wl.status === "connected"
      ? t("Активны")
      : wl.status === "suspended"
        ? t("Приостановлены")
        : wl.status === "expired"
          ? t("Истекли")
          : t("Не подключены");

  const days =
    wl.remaining_days != null && wl.remaining_days > 0 ? String(wl.remaining_days) : wl.status === "connected" ? "∞" : "—";
  const daysSub =
    wl.remaining_days != null && wl.remaining_days > 0
      ? daysLabel(wl.remaining_days, lang)
      : wl.active_until
        ? t("осталось")
        : wl.status === "connected"
          ? t("без срока")
          : statusLabel.toLowerCase();

  const wlUnlimitedTime =
    wl.status === "connected" && !wl.active_until && (wl.remaining_days == null || wl.remaining_days <= 0);

  const ringPercent =
    wlUnlimitedTime
      ? 100
      : wl.remaining_days != null && wl.remaining_days > 0
        ? Math.min(100, (wl.remaining_days / 30) * 100)
        : null;

  const until = formatWlDate(wl.active_until, dateLocale);
  const subSt = sub ? fallbackSubStats(sub) : null;

  return (
    <article className={`mysub-profile-stat-card mysub-profile-stat-card--wl mysub-profile-stat-card--${tone}`}>
      <header className="mysub-profile-stat-card__head">
        <span className="mysub-profile-stat-card__icon" aria-hidden>
          ⬜
        </span>
        <div>
          <h4>{t("Белые списки")}</h4>
          <p className="mysub-profile-stat-card__badge">{statusLabel}</p>
        </div>
      </header>
      <div className="mysub-profile-stat-card__body">
        {(wl.status === "connected" || wl.status === "suspended" || wl.status === "expired") && (
          <RingGauge
            valueLabel={days}
            subLabel={daysSub}
            percent={ringPercent}
            tone={tone}
            unlimited={wlUnlimitedTime}
          />
        )}
        <div className="mysub-profile-stat-card__meta">
          {until ? (
            <p>
              <span className="muted">{t("До")}</span> <b>{until}</b>
            </p>
          ) : wl.status === "connected" ? (
            <p>
              <b>{t("Без срока")}</b>
            </p>
          ) : null}
          {sub && subSt ? <TrafficBlock sub={sub} st={subSt} /> : null}
          {wl.status === "suspended" ? (
            <p className="mysub-profile-stat-hint">
              {t("Продлите основную подписку, чтобы снова пользоваться белыми списками на оставшийся период.")}
            </p>
          ) : null}
          {wl.status === "not_connected" && wl.can_buy ? (
            <p className="mysub-profile-stat-hint">{t("Можно подключить в разделе «Оплата».")}</p>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function extractSubTokenFromUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const clean = url.split("?")[0]!.split("#")[0]!;
  const parts = clean.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : undefined;
}

function OpenFluxRescueCard({ sub }: { sub: Sub | undefined }) {
  const { t } = useWebAppI18n();
  const [payload, setPayload] = useState<OpenFluxClientPayloadDto | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);

  const subToken = extractSubTokenFromUrl(sub?.subscription_url);

  useEffect(() => {
    fetchOpenFluxClientPayload({ subToken })
      .then((res) => {
        if (res.ok && res.available && res.channel) {
          setPayload(res);
        }
      })
      .catch(() => {});
  }, [subToken]);

  if (!payload || !payload.channel) return null;

  const ch = payload.channel;
  const copyLink = () => {
    navigator.clipboard.writeText(ch.share_link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <article
      className="mysub-profile-stat-card mysub-profile-stat-card--openflux"
      style={{
        borderColor: "rgba(16, 185, 129, 0.4)",
        backgroundColor: "rgba(16, 185, 129, 0.05)",
      }}
    >
      <header className="mysub-profile-stat-card__head">
        <span className="mysub-profile-stat-card__icon" aria-hidden>
          🛡️
        </span>
        <div>
          <h4>{t("Аварийный OpenFlux")}</h4>
          <p className="mysub-profile-stat-card__badge" style={{ color: "#10b981" }}>
            {t("Белые списки")}
          </p>
        </div>
      </header>
      <div
        className="mysub-profile-stat-card__body mysub-openflux-rescue__body"
      >
        <p className="mysub-openflux-rescue__desc">
          {t("При полной блокировке обычного VPN подключитесь через доверенные платформы (Cups, Яндекс).")}
        </p>
        <div className="mysub-openflux-rescue__actions">
          <a
            href={ch.share_link}
            className="mn-openflux-rescue__btn mn-openflux-rescue__btn--primary"
          >
            {t("Подключить OpenFlux")}
          </a>
          <button type="button" className="mn-openflux-rescue__btn mn-openflux-rescue__btn--secondary" onClick={copyLink}>
            {copied ? t("✓ Скопировано") : t("Скопировать ссылку")}
          </button>
          {ch.qr_svg && (
            <button
              type="button"
              className="mn-openflux-rescue__btn mn-openflux-rescue__btn--secondary"
              onClick={() => setShowQr(!showQr)}
            >
              {showQr ? t("Скрыть QR") : t("QR-код")}
            </button>
          )}
        </div>
        {showQr && ch.qr_svg && (
          <div className="mysub-openflux-rescue__qr">
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(ch.qr_svg)}`}
              alt={t("QR-код OpenFlux")}
              style={{ width: "100%", height: "100%", display: "block", imageRendering: "crisp-edges" }}
            />
          </div>
        )}
        <div className="mysub-openflux-rescue__apps">
          <span className="mysub-openflux-rescue__apps-label">{t("Приложения:")}</span>
          <a href={payload.apps.androidApk} target="_blank" rel="noreferrer">
            Android APK
          </a>
          <span>·</span>
          <a href={payload.apps.iosTestFlight} target="_blank" rel="noreferrer">
            iOS TestFlight
          </a>
          <span>·</span>
          <a href={payload.apps.desktop} target="_blank" rel="noreferrer">
            Desktop
          </a>
        </div>
      </div>
    </article>
  );
}

export default function MySubProfileStats({
  subscription,
  whitelist,
  subscriptionTitle,
}: {
  subscription: Sub | undefined;
  whitelist: Whitelist | undefined;
  subscriptionTitle?: string;
}) {
  const { t } = useWebAppI18n();
  const profileWl = resolveProfileWhitelist(subscription, whitelist);
  if (!subscription && (!profileWl || profileWl.status === "hidden")) {
    return (
      <div className="mysub-profile-stats-empty">
        <p>{t("Нет активной подписки для отображения статистики.")}</p>
      </div>
    );
  }

  return (
    <div className="mysub-profile-stats">
      {subscription ? <SubscriptionStatsCard sub={subscription} title={subscriptionTitle} /> : null}
      {profileWl ? <WhitelistStatsCard wl={profileWl} sub={subscription} /> : null}
      <OpenFluxRescueCard sub={subscription} />
    </div>
  );
}

