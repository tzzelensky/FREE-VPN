import type { RouletteGbPiggyDto } from "../../api";
import { subscriptionLabel } from "../../subscriptionLabel";
import type { RouletteSubscriptionDto } from "./rouletteGameHelpers";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  localPiggy: RouletteGbPiggyDto;
  subscriptionsCount: number;
  selectedSub?: RouletteSubscriptionDto;
  previewMode: boolean;
  piggyExchanging: boolean;
  spinBusy: boolean;
  onExchange: () => void;
};

export function RoulettePiggySection({
  localPiggy,
  subscriptionsCount,
  selectedSub,
  previewMode,
  piggyExchanging,
  spinBusy,
  onExchange,
}: Props) {
  const { t } = useWebAppI18n();
  const piggyPct = Math.min(100, (localPiggy.accumulated_gb / localPiggy.exchange_threshold) * 100);
  return (
    <div className="roulette-piggy-wrap">
      <section className={`roulette-piggy ${localPiggy.can_exchange ? "roulette-piggy--ready" : ""}`}>
        <div className="roulette-piggy__visual" aria-hidden="true">
          <div className="roulette-piggy__glow" />
          <div className="roulette-piggy__jar">
            <div className="roulette-piggy__jar-fill" style={{ height: `${piggyPct}%` }} />
            <div className="roulette-piggy__jar-shine" />
            <span className="roulette-piggy__jar-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <ellipse cx="12" cy="5" rx="7" ry="3" />
                <path d="M5 5v14c0 1.66 3.13 3 7 3s7-1.34 7-3V5" />
                <path d="M5 12c0 1.66 3.13 3 7 3s7-1.34 7-3" />
              </svg>
            </span>
          </div>
        </div>
        <div className="roulette-piggy__content">
          <h2 className="roulette-piggy__title">{t("Копилка ГБ")}</h2>
          <p className="roulette-piggy__hint">
            {t("На безлимитном тарифе выигранные ГБ копятся здесь")}
            {subscriptionsCount > 1 && selectedSub ? ` (${subscriptionLabel(selectedSub)})` : ""}
          </p>
          <p className="roulette-piggy__counter">
            <strong>{localPiggy.accumulated_gb}</strong>
            <span> / {localPiggy.exchange_threshold} {t("ГБ")}</span>
          </p>
          <div
            className="roulette-piggy__progress"
            role="progressbar"
            aria-valuenow={localPiggy.accumulated_gb}
            aria-valuemin={0}
            aria-valuemax={localPiggy.exchange_threshold}
          >
            <div className="roulette-piggy__progress-fill" style={{ width: `${piggyPct}%` }} />
          </div>
          <button
            type="button"
            className="mn-btn mn-btn--primary mn-btn--full roulette-piggy__exchange-btn"
            disabled={previewMode || !localPiggy.can_exchange || piggyExchanging || spinBusy}
            onClick={onExchange}
          >
            {piggyExchanging
              ? t("Обмен…")
              : localPiggy.can_exchange
                ? t("Обменять {gb} ГБ → 1 билет", { gb: localPiggy.exchange_threshold })
                : t("Ещё {gb} ГБ до билета", { gb: localPiggy.exchange_threshold - localPiggy.accumulated_gb })}
          </button>
        </div>
      </section>
    </div>
  );
}
