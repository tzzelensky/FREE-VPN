import { createPortal } from "react-dom";
import type { RouletteTicketShopPublicDto } from "../../api";
import { useHoldRepeatHandlers } from "../../lib/useHoldRepeat";
import {
  getPrizeAccentClass,
  getPrizeShortTitle,
  getRouletteLoseMessage,
  historyStatusLabel,
  resolveHistoryPrize,
  type PrizeDisplayInput,
} from "../../roulettePrizeDisplay";
import { subscriptionLabel } from "../../subscriptionLabel";
import RoulettePrizeIcon from "../RoulettePrizeIcon";
import Spinner from "../Spinner";
import TicketIcon from "../TicketIcon";
import { useWebAppI18n } from "../../i18n/webappI18n";
import { pluralForm } from "../../i18n/translate";
import type { AppLanguage } from "../../i18n/types";

export type RouletteModalBuyPaymentType = "subscription_days" | "traffic_gb";
export type RouletteModalBuyStep = "quantity" | "confirm" | null;
export type RouletteModalBuySuccess = {
  tickets: number;
  paymentType: RouletteModalBuyPaymentType;
  cost: number;
};
export type RouletteModalWinState = {
  prize: PrizeDisplayInput;
  winText?: string;
  winSub?: string;
  lose: boolean;
};

export type RouletteMergedHistoryItem =
  | {
      kind: "spin";
      key: string;
      date: string;
      spin: { id: number; date: string; prize: string; status: string };
    }
  | {
      kind: "ticket_purchase";
      key: string;
      date: string;
      purchase: { payment_type: RouletteModalBuyPaymentType; tickets: number; cost: number };
    };

export type RouletteModalSubscription = {
  id: number;
  name?: string | null;
  email?: string | null;
  stats?: {
    remaining_days?: number | null;
    unlimited_time?: boolean;
    remaining_gb?: number | null;
    unlimited_traffic?: boolean;
  };
};

function formatDate(iso: string, dateLocale = "ru-RU"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(dateLocale, { day: "2-digit", month: "2-digit", year: "numeric" });
}

function ticketsWord(n: number, lang?: AppLanguage): string {
  return pluralForm(lang ?? "ru", n, {
    ru: ["билет", "билета", "билетов"],
    en: ["ticket", "tickets"],
    de: ["Ticket", "Tickets"],
  });
}

function daysWord(n: number, lang?: AppLanguage): string {
  return pluralForm(lang ?? "ru", n, {
    ru: ["день подписки", "дня подписки", "дней подписки"],
    en: ["day of subscription", "days of subscription"],
    de: ["Abo-Tag", "Abo-Tage"],
  });
}

function ModalCloseButton({ onClick, disabled, ariaLabel }: { onClick: () => void; disabled?: boolean; ariaLabel: string }) {
  return (
    <button type="button" className="mn-modal__close roulette-glass-close" onClick={onClick} disabled={disabled} aria-label={ariaLabel}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M18 6L6 18M6 6l12 12" />
      </svg>
    </button>
  );
}

export interface RouletteGameModalsProps {
  portalRoot: HTMLElement | null;
  portalBackdropClass: string;
  ticketsHelpOpen: boolean;
  setTicketsHelpOpen: (v: boolean) => void;
  ticketsPerPurchase: number;
  onBuyClick: () => void;

  historyOpen: boolean;
  setHistoryOpen: (v: boolean) => void;
  mergedHistory: RouletteMergedHistoryItem[];
  catalog: PrizeDisplayInput[];

  buyModalStep: RouletteModalBuyStep;
  setBuyModalStep: (v: RouletteModalBuyStep) => void;
  buyPaymentType: RouletteModalBuyPaymentType | null;
  shop: RouletteTicketShopPublicDto | null | undefined;
  buySubmitting: boolean;
  buyQuantity: number;
  minTickets: number;
  buyTicketCap: number;
  buyCost: number;
  selectedSub: RouletteModalSubscription | undefined;
  subscriptionsCount: number;
  maxBuyTicketsDays: number;
  buyError: string | null;
  canPayWithDays: boolean;
  canPayWithGb: boolean;
  holdDecBuyQty: ReturnType<typeof useHoldRepeatHandlers>;
  holdIncBuyQty: ReturnType<typeof useHoldRepeatHandlers>;
  closeBuyModal: () => void;
  confirmBuy: () => void;

  buySuccess: RouletteModalBuySuccess | null;
  setBuySuccess: (v: RouletteModalBuySuccess | null) => void;

  winModal: RouletteModalWinState | null;
  setWinModal: (v: RouletteModalWinState | null) => void;
  ticketCount: number;
  requestSpin: () => void;
}

export function RouletteGameModals({
  portalRoot,
  portalBackdropClass,
  ticketsHelpOpen,
  setTicketsHelpOpen,
  ticketsPerPurchase,
  onBuyClick,
  historyOpen,
  setHistoryOpen,
  mergedHistory,
  catalog,
  buyModalStep,
  setBuyModalStep,
  buyPaymentType,
  shop,
  buySubmitting,
  buyQuantity,
  minTickets,
  buyTicketCap,
  buyCost,
  selectedSub,
  subscriptionsCount,
  maxBuyTicketsDays,
  buyError,
  canPayWithDays,
  canPayWithGb,
  holdDecBuyQty,
  holdIncBuyQty,
  closeBuyModal,
  confirmBuy,
  buySuccess,
  setBuySuccess,
  winModal,
  setWinModal,
  ticketCount,
  requestSpin,
}: RouletteGameModalsProps) {
  const { t, lang, dateLocale } = useWebAppI18n();
  if (!portalRoot) return null;

  const sheetBackdropClass = `${portalBackdropClass} roulette-sheet-backdrop`;

  return (
    <>
      {ticketsHelpOpen
        ? createPortal(
            <div className={sheetBackdropClass} onClick={() => setTicketsHelpOpen(false)}>
              <div className="mn-modal roulette-glass-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
                <div className="mn-sheet__handle" aria-hidden="true" />
                <div className="mn-modal__head">
                  <h2>{t("Как получить билеты?")}</h2>
                  <ModalCloseButton onClick={() => setTicketsHelpOpen(false)} ariaLabel={t("Закрыть")} />
                </div>
                <div className="mn-modal__body">
                  <p className="roulette-game__modal-text">
                    {t("Билеты начисляются за подтверждённые покупки.")}
                    <br />
                    {t("За одну покупку вы получаете")} <b>{ticketsPerPurchase}</b>{" "}
                    {ticketsWord(ticketsPerPurchase, lang)}.
                  </p>
                </div>
                <div className="mn-modal__foot mn-modal__foot--split">
                  <button type="button" className="mn-btn mn-btn--secondary" onClick={() => setTicketsHelpOpen(false)}>
                    {t("Понятно")}
                  </button>
                  <button
                    type="button"
                    className="mn-btn mn-btn--primary"
                    onClick={() => {
                      setTicketsHelpOpen(false);
                      onBuyClick();
                    }}
                  >
                    {t("Купить подписку")}
                  </button>
                </div>
              </div>
            </div>,
            portalRoot,
          )
        : null}

      {historyOpen
        ? createPortal(
            <div className={sheetBackdropClass} onClick={() => setHistoryOpen(false)}>
              <div
                className="mn-modal roulette-glass-sheet roulette-game__history-modal"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
              >
                <div className="mn-sheet__handle" aria-hidden="true" />
                <div className="mn-modal__head">
                  <h2>{t("Мои выигрыши")}</h2>
                  <ModalCloseButton onClick={() => setHistoryOpen(false)} ariaLabel={t("Закрыть")} />
                </div>
                <div className="mn-modal__body roulette-game__history-modal-body">
                  {mergedHistory.length === 0 ? (
                    <p className="mn-muted">{t("Вы ещё не крутили рулетку")}</p>
                  ) : (
                    <ul className="roulette-game__history">
                      {mergedHistory.map((item) => {
                        if (item.kind === "ticket_purchase") {
                          const p = item.purchase;
                          const label =
                            p.payment_type === "subscription_days"
                              ? t("Куплено {tickets} {ticketsWord} за {cost} {unit}", {
                                  tickets: p.tickets,
                                  ticketsWord: ticketsWord(p.tickets, lang),
                                  cost: p.cost,
                                  unit: daysWord(p.cost, lang),
                                })
                              : t("Куплено {tickets} {ticketsWord} за {cost} ГБ", {
                                  tickets: p.tickets,
                                  ticketsWord: ticketsWord(p.tickets, lang),
                                  cost: p.cost,
                                });
                          return (
                            <li key={item.key}>
                              <span className="roulette-game__history-icon" aria-hidden="true">
                                <TicketIcon size={18} />
                              </span>
                              <span className="roulette-game__history-text">{label}</span>
                              <span className="roulette-game__history-date">{formatDate(item.date, dateLocale)}</span>
                            </li>
                          );
                        }
                        const resolved = resolveHistoryPrize(item.spin.prize, catalog);
                        return (
                          <li key={item.key}>
                            <span className="roulette-game__history-icon" aria-hidden="true">
                              <RoulettePrizeIcon type={resolved.type} size={18} className="roulette-game__history-icon-svg" />
                            </span>
                            <span className="roulette-game__history-text">
                              {getPrizeShortTitle(resolved, lang)} — {historyStatusLabel(item.spin.status, lang)}
                            </span>
                            <span className="roulette-game__history-date">{formatDate(item.date, dateLocale)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <div className="mn-modal__foot mn-modal__foot--stack">
                  <button type="button" className="mn-btn mn-btn--primary mn-btn--full" onClick={() => setHistoryOpen(false)}>
                    {t("Закрыть")}
                  </button>
                </div>
              </div>
            </div>,
            portalRoot,
          )
        : null}

      {buyModalStep && buyPaymentType && shop
        ? createPortal(
            <div className={sheetBackdropClass} onClick={closeBuyModal}>
              <div className="mn-modal roulette-glass-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
                <div className="mn-sheet__handle" aria-hidden="true" />
                <div className="mn-modal__head">
                  <h2>{buyModalStep === "confirm" ? t("Подтверждение покупки") : t("Покупка билетов")}</h2>
                  <ModalCloseButton onClick={closeBuyModal} disabled={buySubmitting} ariaLabel={t("Закрыть")} />
                </div>
                <div className="mn-modal__body">
                  {buyModalStep === "quantity" ? (
                    <>
                      <div className="roulette-game__buy-qty">
                        <button
                          type="button"
                          className="mn-btn mn-btn--secondary roulette-game__buy-qty-btn"
                          disabled={buyQuantity <= minTickets}
                          aria-label={t("Уменьшить")}
                          {...holdDecBuyQty}
                        >
                          −
                        </button>
                        <span className="roulette-game__buy-qty-value">{buyQuantity}</span>
                        <button
                          type="button"
                          className="mn-btn mn-btn--secondary roulette-game__buy-qty-btn"
                          disabled={buyQuantity >= buyTicketCap}
                          aria-label={t("Увеличить")}
                          {...holdIncBuyQty}
                        >
                          +
                        </button>
                      </div>
                      <p className="roulette-game__buy-cost">
                        {t("Стоимость:")}{" "}
                        {buyPaymentType === "subscription_days"
                          ? `${buyCost} ${daysWord(buyCost, lang)}`
                          : `${buyCost} ${t("ГБ трафика")}`}
                      </p>
                      {selectedSub?.stats ? (
                        <div className="roulette-game__buy-balances">
                          {subscriptionsCount > 1 ? (
                            <p className="mn-muted">
                              {t("Подписка:")} <b>{subscriptionLabel(selectedSub as Parameters<typeof subscriptionLabel>[0])}</b>
                            </p>
                          ) : null}
                          {selectedSub.stats.remaining_days != null && !selectedSub.stats.unlimited_time ? (
                            <p className="roulette-game__buy-balance-row">
                              <span>
                                {t("Дней подписки доступно:")} <b>{selectedSub.stats.remaining_days}</b>
                              </span>
                              {buyPaymentType === "subscription_days" && maxBuyTicketsDays > 0 ? (
                                <span className="roulette-game__buy-max">
                                  {t("макс.")} {maxBuyTicketsDays} {ticketsWord(maxBuyTicketsDays, lang)}
                                </span>
                              ) : null}
                            </p>
                          ) : null}
                          {selectedSub.stats.remaining_gb != null && !selectedSub.stats.unlimited_traffic ? (
                            <p>
                              {t("ГБ доступно:")} <b>{selectedSub.stats.remaining_gb}</b>
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <p className="roulette-game__modal-text">
                      {t("Вы хотите купить {count} {ticketsWord} за {cost}?", {
                        count: buyQuantity,
                        ticketsWord: ticketsWord(buyQuantity, lang),
                        cost:
                          buyPaymentType === "subscription_days"
                            ? `${buyCost} ${daysWord(buyCost, lang)}`
                            : `${buyCost} ${t("ГБ трафика")}`,
                      })}
                    </p>
                  )}
                  {buyError ? <div className="roulette-glass-alert roulette-glass-alert--err">{buyError}</div> : null}
                </div>
                <div className="mn-modal__foot mn-modal__foot--split">
                  <button type="button" className="mn-btn mn-btn--secondary" disabled={buySubmitting} onClick={closeBuyModal}>
                    {t("Отмена")}
                  </button>
                  {buyModalStep === "quantity" ? (
                    <button
                      type="button"
                      className="mn-btn mn-btn--primary"
                      disabled={
                        buySubmitting ||
                        (buyPaymentType === "subscription_days" ? !canPayWithDays : !canPayWithGb)
                      }
                      onClick={() => setBuyModalStep("confirm")}
                    >
                      {t("Купить")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mn-btn mn-btn--primary"
                      disabled={
                        buySubmitting ||
                        (buyPaymentType === "subscription_days" ? !canPayWithDays : !canPayWithGb)
                      }
                      onClick={confirmBuy}
                    >
                      {buySubmitting ? (
                        <>
                          <Spinner /> {t("Покупаем…")}
                        </>
                      ) : (
                        t("Подтвердить")
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>,
            portalRoot,
          )
        : null}

      {buySuccess
        ? createPortal(
            <div className={sheetBackdropClass} onClick={() => setBuySuccess(null)}>
              <div className="mn-modal roulette-glass-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
                <div className="mn-sheet__handle" aria-hidden="true" />
                <div className="mn-modal__head">
                  <h2>{t("Готово")}</h2>
                  <ModalCloseButton onClick={() => setBuySuccess(null)} ariaLabel={t("Закрыть")} />
                </div>
                <div className="mn-modal__body">
                  <p className="roulette-game__modal-text roulette-game__buy-success-line">
                    {t("Вы купили {count} {ticketsWord}", {
                      count: buySuccess.tickets,
                      ticketsWord: ticketsWord(buySuccess.tickets, lang),
                    })}{" "}
                    <TicketIcon size={18} className="roulette-game__inline-ticket" />
                  </p>
                  <p className="mn-muted roulette-game__buy-success-meta">
                    {t("Списано:")}{" "}
                    {buySuccess.paymentType === "subscription_days"
                      ? `${buySuccess.cost} ${daysWord(buySuccess.cost, lang)}`
                      : `${buySuccess.cost} ${t("ГБ трафика")}`}
                  </p>
                </div>
                <div className="mn-modal__foot mn-modal__foot--stack">
                  <button
                    type="button"
                    className="mn-btn mn-btn--primary mn-btn--full"
                    onClick={() => {
                      setBuySuccess(null);
                      requestSpin();
                    }}
                  >
                    {t("Крутить рулетку")}
                  </button>
                  <button type="button" className="mn-btn mn-btn--secondary mn-btn--full" onClick={() => setBuySuccess(null)}>
                    {t("Закрыть")}
                  </button>
                </div>
              </div>
            </div>,
            portalRoot,
          )
        : null}

      {winModal
        ? createPortal(
            <div
              className={`${sheetBackdropClass} roulette-game__win-backdrop`}
              onClick={() => setWinModal(null)}
            >
              <div
                className={`mn-modal roulette-glass-sheet roulette-game__win-sheet ${winModal.lose ? "roulette-game__win-sheet--lose" : ""} ${getPrizeAccentClass(winModal.prize)}`}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
              >
                <div className="mn-sheet__handle" aria-hidden="true" />
                <div className="roulette-game__win-sheet-glow" aria-hidden="true" />
                <div className="roulette-game__win-sheet-top">
                  <ModalCloseButton onClick={() => setWinModal(null)} ariaLabel={t("Закрыть")} />
                </div>
                <div className="roulette-game__win-sheet-body">
                  <div className="roulette-game__win-icon-ring" aria-hidden="true">
                    <RoulettePrizeIcon type={winModal.prize.type} size={36} className="roulette-game__win-icon-svg" />
                  </div>
                  <h2 className="roulette-game__win-heading">{winModal.lose ? t("Не повезло") : t("Поздравляем")}</h2>
                  {winModal.lose ? (
                    <>
                      <p className="roulette-game__win-prize">{getRouletteLoseMessage(lang)}</p>
                      <p className="roulette-game__win-sub">{winModal.winSub ?? t("Билет списан. Попробуйте ещё раз")}</p>
                    </>
                  ) : (
                    <>
                      <p className="roulette-game__win-kicker">{t("Вы выиграли")}</p>
                      <p className="roulette-game__win-prize roulette-game__win-prize--big">
                        {winModal.winText ?? getPrizeShortTitle(winModal.prize, lang)}
                      </p>
                      <p className="roulette-game__win-sub">{winModal.winSub ?? t("Приз уже начислен в вашу подписку")}</p>
                    </>
                  )}
                </div>
                <div className="roulette-game__win-sheet-actions">
                  <button
                    type="button"
                    className="mn-btn mn-btn--primary mn-btn--full roulette-game__win-btn roulette-game__win-btn--main"
                    onClick={() => setWinModal(null)}
                  >
                    {winModal.lose ? t("Понятно") : t("Забрать")}
                  </button>
                  {!winModal.lose && ticketCount > 0 ? (
                    <button
                      type="button"
                      className="mn-btn mn-btn--secondary mn-btn--full roulette-game__win-btn"
                      onClick={() => {
                        setWinModal(null);
                        requestSpin();
                      }}
                    >
                      {t("Крутить ещё")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="mn-btn mn-btn--secondary mn-btn--full roulette-game__win-btn"
                    onClick={() => {
                      setWinModal(null);
                      setHistoryOpen(true);
                    }}
                  >
                    {t("Мои выигрыши")}
                  </button>
                </div>
              </div>
            </div>,
            portalRoot,
          )
        : null}
    </>
  );
}
