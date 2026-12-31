import type { ReactNode } from "react";
import Badge from "./Badge";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  title: string;
  meta: string;
  price: string;
  oldPrice?: string;
  discountPercent?: number;
  selected?: boolean;
  popular?: boolean;
  art?: ReactNode;
  onSelect: () => void;
};

export default function TariffCard({ title, meta, price, oldPrice, discountPercent, selected, popular, art, onSelect }: Props) {
  const { t } = useWebAppI18n();
  return (
    <button
      type="button"
      className={`mn-tariff ${selected ? "is-selected" : ""}`.trim()}
      onClick={onSelect}
      aria-pressed={selected}
    >
      {art ? <span className="mn-tariff__art">{art}</span> : null}
      <span className="mn-tariff__body">
        <span className="mn-tariff__title">{title}</span>
        {popular ? <Badge tone="accent">{t("Популярный")}</Badge> : null}
        <span className="mn-tariff__meta">{meta}</span>
      </span>
      <span className="mn-tariff__price">
        {oldPrice ? <s className="mn-tariff__price-old">{oldPrice}</s> : null}
        <span>{price}</span>
        {discountPercent ? <span className="mn-tariff__discount">−{discountPercent}%</span> : null}
        {selected ? <span className="mn-tariff__check" aria-hidden>✓</span> : null}
      </span>
    </button>
  );
}
