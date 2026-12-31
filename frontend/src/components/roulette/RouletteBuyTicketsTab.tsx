import TicketIcon from "../TicketIcon";
import { subscriptionLabel } from "../../subscriptionLabel";
import type { RouletteTicketShopPublicDto } from "../../api";
import {
  daysWord,
  ticketsWord,
  type BuyPaymentType,
  type RouletteSubscriptionDto,
} from "./rouletteGameHelpers";
import { useWebAppI18n } from "../../i18n/webappI18n";

export type RouletteBuyTicketsTabProps = {
  shop: RouletteTicketShopPublicDto;
  subscriptions: RouletteSubscriptionDto[];
  selectedSubId: number;
  setSelectedSubId: (id: number) => void;
  selectedSub: RouletteSubscriptionDto;
  ticketCount: number;
  maxBuyTicketsDays: number;
  minTickets: number;
  previewMode: boolean;
  openBuyModal: (type: BuyPaymentType) => void;
  setTicketsHelpOpen: (v: boolean) => void;
};

export default function RouletteBuyTicketsTab({
  shop,
  subscriptions,
  selectedSubId,
  setSelectedSubId,
  selectedSub,
  ticketCount,
  maxBuyTicketsDays,
  minTickets,
  previewMode,
  openBuyModal,
  setTicketsHelpOpen,
}: RouletteBuyTicketsTabProps) {
  const { t, lang } = useWebAppI18n();
  return (
    <section className="roulette-game__buy-page">
      <div className="roulette-game__tickets-card roulette-game__tickets-card--compact">
        {subscriptions.length > 1 ? (
          <div className="roulette-game__sub-picker">
            <label className="roulette-game__sub-picker-label">{t("Подписка для покупки")}</label>
            <select
              className="mn-input roulette-game__sub-select"
              value={String(selectedSubId)}
              onChange={(e) => setSelectedSubId(Number(e.target.value) || 0)}
            >
              {subscriptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {subscriptionLabel(s)} — {s.tickets} {ticketsWord(s.tickets, lang)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <p className="roulette-game__tickets-line">
          <span className="roulette-game__tickets-icon" aria-hidden="true">
            <TicketIcon size={20} />
          </span>
          <span>{t("Билетов:")}</span> <b>{ticketCount}</b>
        </p>
      </div>
      <div className="roulette-game__buy-head">
        <h1 className="roulette-game__buy-title">{t("Купить билеты")}</h1>
        <p className="mn-muted roulette-game__buy-hint">
          {t("Списание за дни или ГБ — с выбранной подписки. Билеты начисляются на неё же.")}
        </p>
      </div>
      {selectedSub.stats ? (
        <div className="roulette-game__buy-balances roulette-game__buy-balances--page">
          {selectedSub.stats.remaining_days != null && !selectedSub.stats.unlimited_time ? (
            <p>
              <span>{t("Дней подписки доступно:")}</span> <b>{selectedSub.stats.remaining_days}</b>
            </p>
          ) : selectedSub.stats.unlimited_time ? (
            <p className="mn-muted">{t("Подписка без срока — оплата за дни недоступна")}</p>
          ) : null}
          {selectedSub.stats.remaining_gb != null && !selectedSub.stats.unlimited_traffic ? (
            <p>
              <span>{t("ГБ доступно:")}</span> <b>{selectedSub.stats.remaining_gb}</b>
            </p>
          ) : selectedSub.stats.unlimited_traffic ? (
            <p className="mn-muted">{t("Безлимитный тариф — оплата за ГБ недоступна")}</p>
          ) : null}
        </div>
      ) : null}
      <div className="roulette-game__buy-cards roulette-game__buy-cards--page">
        {shop.allow_days ? (
          <div className="roulette-game__buy-card">
            <div className="roulette-game__buy-card-icon" aria-hidden="true">
              <TicketIcon size={28} />
            </div>
            <p className="roulette-game__buy-card-line">1 {ticketsWord(1, lang)}</p>
            <p className="mn-muted roulette-game__buy-card-cost">
              {t("Стоимость:")} {shop.price_days_per_ticket} {daysWord(shop.price_days_per_ticket, lang)}
            </p>
            {selectedSub.stats?.unlimited_time ? (
              <p className="roulette-game__buy-card-warn">{t("Покупка за дни недоступна")}</p>
            ) : maxBuyTicketsDays < minTickets ? (
              <p className="roulette-game__buy-card-warn">{t("Недостаточно дней подписки")}</p>
            ) : null}
            <button
              type="button"
              className="mn-btn mn-btn--primary mn-btn--full roulette-game__buy-card-btn"
              disabled={
                previewMode ||
                selectedSub.stats?.unlimited_time ||
                !selectedSub.stats ||
                maxBuyTicketsDays < minTickets
              }
              onClick={() => openBuyModal("subscription_days")}
            >
              {t("Купить за дни")}
            </button>
          </div>
        ) : null}
        {shop.allow_gb ? (
          <div className="roulette-game__buy-card">
            <div className="roulette-game__buy-card-icon" aria-hidden="true">
              <TicketIcon size={28} />
            </div>
            <p className="roulette-game__buy-card-line">1 {ticketsWord(1, lang)}</p>
            <p className="mn-muted roulette-game__buy-card-cost">
              {t("Стоимость:")} {shop.price_gb_per_ticket} {t("ГБ")}
            </p>
            {selectedSub.stats?.unlimited_traffic ? (
              <p className="roulette-game__buy-card-warn">{t("На безлимитном тарифе покупка за ГБ недоступна")}</p>
            ) : selectedSub.stats && (selectedSub.stats.remaining_gb ?? 0) < shop.price_gb_per_ticket ? (
              <p className="roulette-game__buy-card-warn">{t("Недостаточно ГБ трафика")}</p>
            ) : null}
            <button
              type="button"
              className="mn-btn mn-btn--primary mn-btn--full roulette-game__buy-card-btn"
              disabled={
                previewMode ||
                selectedSub.stats?.unlimited_traffic ||
                !selectedSub.stats ||
                (selectedSub.stats.remaining_gb ?? 0) < shop.price_gb_per_ticket
              }
              onClick={() => openBuyModal("traffic_gb")}
            >
              {t("Купить за ГБ")}
            </button>
          </div>
        ) : null}
      </div>
      <button type="button" className="roulette-game__help-pill" onClick={() => setTicketsHelpOpen(true)}>
        {t("Как получить билеты за покупку?")}
      </button>
    </section>
  );
}
