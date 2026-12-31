import type { SubscriptionDurationMonths } from "../../lib/periodPricing";
import { useWebAppI18n } from "../../i18n/webappI18n";

interface PeriodOption {
  months: SubscriptionDurationMonths;
  label: string;
  badge?: string;
}

const PERIOD_OPTIONS: PeriodOption[] = [
  { months: 1, label: "1 мес" },
  { months: 3, label: "3 мес" },
  { months: 6, label: "6 мес", badge: "−10%" },
  { months: 12, label: "12 мес", badge: "−25%" },
];

interface Props {
  value: SubscriptionDurationMonths;
  onChange: (months: SubscriptionDurationMonths) => void;
  disabled?: boolean;
}

export default function SubscriptionPeriodChain({ value, onChange, disabled }: Props) {
  const { t } = useWebAppI18n();
  const handleSelect = (months: SubscriptionDurationMonths) => {
    if (disabled || months === value) return;
    try {
      (window as unknown as { Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred: (style: string) => void } } } })
        ?.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.("medium");
    } catch {
      /* ignore */
    }
    onChange(months);
  };

  const activeIdx = PERIOD_OPTIONS.findIndex((p) => p.months === value);

  return (
    <div className="mn-period-chain-wrap">
      <div className="mn-period-chain" role="radiogroup" aria-label={t("Срок подписки")}>
        {/* Органическая линия-перемычка между узлами */}
        <div className="mn-period-chain__track" aria-hidden>
          <div
            className="mn-period-chain__track-fill"
            style={{ width: `${(Math.max(0, activeIdx) / (PERIOD_OPTIONS.length - 1)) * 100}%` }}
          />
        </div>

        {PERIOD_OPTIONS.map((opt, idx) => {
          const isSelected = opt.months === value;
          const isPassed = idx <= activeIdx;

          return (
            <div
              key={opt.months}
              className={`mn-period-node-wrap${isSelected ? " is-selected" : ""}${isPassed ? " is-passed" : ""}`}
            >
              {opt.badge ? (
                <span className="mn-period-node__badge" aria-label={t("Скидка {badge}", { badge: opt.badge })}>
                  {opt.badge}
                </span>
              ) : null}

              <button
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={disabled}
                className={`mn-period-node${isSelected ? " is-active" : ""}`}
                onClick={() => handleSelect(opt.months)}
                title={t("Оформить на {period}", { period: t(opt.label) })}
              >
                <span className="mn-period-node__icon" aria-hidden>
                  {opt.months === 1 ? (
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M13 2L3 14h7v8l11-12h-8z" />
                    </svg>
                  ) : opt.months === 3 ? (
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-2 .9-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V9h14v11zM7 11h4v4H7zm6 0h4v4h-4z" />
                    </svg>
                  ) : opt.months === 6 ? (
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2.5c-.6 2.2-2.2 4-3.5 5.7C7 10.2 6 12 6 14.2a6 6 0 0 0 12 0c0-3.2-1.9-5.9-4.3-8.4-.7-.8-1.2-2-1.7-3.3zm0 15.5c-1.7 0-3-1.3-3-3 0-1.2.7-2.3 1.7-2.8.2.9.8 1.6 1.7 2v3.8z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .55-.45 1-1 1H6c-.55 0-1-.45-1-1v-1h14v1z" />
                    </svg>
                  )}
                </span>
                <span className="mn-period-node__label">{t(opt.label)}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
