import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  percent: number;
  inviterName: string;
};

export default function ReferralDiscountCard({ percent, inviterName }: Props) {
  const { t } = useWebAppI18n();
  return (
    <section className="mn-ref-discount" aria-label={t("Скидка {percent}% за приглашение", { percent })}>
      <div className="mn-ref-discount__pills">
        <span className="mn-ref-discount__pill">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19 5 5 19" />
            <circle cx="7" cy="7" r="2.5" />
            <circle cx="17" cy="17" r="2.5" />
          </svg>
          {t("Скидка")}
        </span>
        <span className="mn-ref-discount__pill">−{percent}%</span>
      </div>
      <div className="mn-ref-discount__body">
        <p className="mn-ref-discount__title">{t("Скидка −{percent}% на подписку", { percent })}</p>
        <p className="mn-ref-discount__sub">
          {t("За приглашение от {name}. Действует до оплаты.", { name: inviterName })}
        </p>
      </div>
    </section>
  );
}
