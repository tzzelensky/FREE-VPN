import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { subscriptionLabel } from "../../subscriptionLabel";
import { openExternalUrl } from "../../lib/openExternalUrl";
import HomeSubscriptionCarousel from "../components/HomeSubscriptionCarousel";
import Card from "../components/Card";
import PrimaryButton from "../components/PrimaryButton";
import SecondaryButton from "../components/SecondaryButton";
import HomeBannerCarousel from "../components/HomeBannerCarousel";
import DailyGiftBlock from "../components/DailyGiftBlock";
import { getVisibleSubscriptions, isExpiredTestSubscription } from "../subscriptionVisibility";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

const SubscriptionQrModal = lazy(() => import("../components/SubscriptionQrModal"));

type Props = { ctrl: MySubWebAppController };

export default function HomeTabNew({ ctrl }: Props) {
  const { t } = useWebAppI18n();
  const {
    data,
    homeSub,
    setHomeSubId,
    setPickedSubId,
    salesDisabledForNew,
    testPlanAvailable,
    copySubscription,
    setShowInstruction,
    setTab,
    selectComboOffer,
    busyPay,
    claimFreeTest,
    onboardingOpen,
    theme,
  } = ctrl;

  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [activeClient, setActiveClient] = useState<"happ" | "incy">("happ");
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [clientInteracted, setClientInteracted] = useState(false);
  const [clientPeekHint, setClientPeekHint] = useState(false);
  const touchState = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    lastDy: number;
    locked: "vertical" | "horizontal" | null;
  } | null>(null);
  const justDraggedRef = useRef(false);

  const visibleSubscriptions = getVisibleSubscriptions(data.subscriptions);
  const activeHomeSub =
    homeSub && !isExpiredTestSubscription(homeSub)
      ? homeSub
      : (visibleSubscriptions[0] ?? null);
  const subUrl = activeHomeSub?.subscription_url?.trim() ?? "";
  const homeBanners = (data.home_banners ?? []).filter((b) => b.image_url);
  const showClientPeek = Boolean(subUrl) && clientPeekHint && !isDragging && !clientInteracted && !onboardingOpen;

  useEffect(() => {
    if (!subUrl || clientInteracted || onboardingOpen) {
      setClientPeekHint(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setClientPeekHint(true);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [subUrl, clientInteracted, onboardingOpen]);

  function selectClient(next: "happ" | "incy") {
    setClientInteracted(true);
    setClientPeekHint(false);
    setActiveClient(next);
    try {
      (
        window as unknown as {
          Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred?: (s: string) => void } } };
        }
      ).Telegram?.WebApp?.HapticFeedback?.impactOccurred?.("light");
    } catch {
      /* ignore haptic error outside Telegram */
    }
  }

  async function handleCopy(url: string) {
    const ok = await copySubscription(url);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  function handleOpenHapp(url: string) {
    if (!url) return;
    void handleCopy(url);
    const bridgeUrl = `/api/mysub/happ-open?url=${encodeURIComponent(url)}`;
    openExternalUrl(bridgeUrl);
  }

  function handleOpenIncy(url: string) {
    if (!url) return;
    void handleCopy(url);
    const bridgeUrl = `/api/mysub/incy-open?url=${encodeURIComponent(url)}`;
    openExternalUrl(bridgeUrl);
  }

  function handleClientTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    if (!t) return;
    touchState.current = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      lastDy: 0,
      locked: null,
    };
    setIsDragging(false);
    setDragY(0);
  }

  function handleClientTouchMove(e: React.TouchEvent) {
    const state = touchState.current;
    if (!state) return;
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - state.startY;
    const dx = t.clientX - state.startX;

    if (!state.locked) {
      if (Math.abs(dy) > 4 && Math.abs(dy) > Math.abs(dx)) {
        state.locked = "vertical";
        setIsDragging(true);
        justDraggedRef.current = true;
      } else if (Math.abs(dx) > 6) {
        state.locked = "horizontal";
      }
    }

    if (state.locked === "vertical") {
      if (e.cancelable) {
        e.preventDefault();
      }
      let effectiveDy = dy;
      if (activeClient === "happ" && dy > 0) {
        effectiveDy = dy * 0.22;
      } else if (activeClient === "incy" && dy < 0) {
        effectiveDy = dy * 0.22;
      }
      effectiveDy = Math.max(-44, Math.min(44, effectiveDy));
      state.lastDy = effectiveDy;
      setDragY(effectiveDy);
    }
  }

  function handleClientTouchEnd() {
    const state = touchState.current;
    touchState.current = null;
    setIsDragging(false);

    if (state && state.locked === "vertical") {
      const dy = state.lastDy;
      const elapsed = Date.now() - state.startTime;
      const isFlick = elapsed < 320 && Math.abs(dy) > 10;
      const threshold = 14;

      if ((dy < -threshold || (isFlick && dy < -10)) && activeClient === "happ") {
        selectClient("incy");
      } else if ((dy > threshold || (isFlick && dy > 10)) && activeClient === "incy") {
        selectClient("happ");
      } else {
        setClientInteracted(true);
      }
    }
    setDragY(0);
    window.setTimeout(() => {
      justDraggedRef.current = false;
    }, 280);
  }

  function handleClientMouseDown(e: React.MouseEvent) {
    const startY = e.clientY;
    const startX = e.clientX;
    const startTime = Date.now();
    let currentDragY = 0;
    let locked = false;

    const onMouseMove = (ev: MouseEvent) => {
      const dy = ev.clientY - startY;
      const dx = ev.clientX - startX;
      if (!locked) {
        if (Math.abs(dy) > 4 && Math.abs(dy) > Math.abs(dx)) {
          locked = true;
          setIsDragging(true);
          justDraggedRef.current = true;
        }
      }
      if (locked) {
        let eff = dy;
        if (activeClient === "happ" && dy > 0) eff = dy * 0.22;
        else if (activeClient === "incy" && dy < 0) eff = dy * 0.22;
        currentDragY = Math.max(-44, Math.min(44, eff));
        setDragY(currentDragY);
      }
    };

    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      setIsDragging(false);
      if (locked) {
        const elapsed = Date.now() - startTime;
        const isFlick = elapsed < 320 && Math.abs(currentDragY) > 10;
        const threshold = 14;
        if ((currentDragY < -threshold || (isFlick && currentDragY < -10)) && activeClient === "happ") {
          selectClient("incy");
        } else if ((currentDragY > threshold || (isFlick && currentDragY > 10)) && activeClient === "incy") {
          selectClient("happ");
        } else {
          setClientInteracted(true);
        }
      }
      setDragY(0);
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 280);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  return (
    <div className="mn-home">
      <HomeSubscriptionCarousel
        subscriptions={visibleSubscriptions}
        activeSubId={activeHomeSub?.id ?? 0}
        onSelect={(id) => {
          setHomeSubId(id);
          setPickedSubId(id);
        }}
      />

      {/* В обучении, если нет активной ссылки на подписку, временно показываем анимированную карточку вместо блока «Подписка не активна», чтобы они не накладывались в CSS Grid */}
      {!subUrl && onboardingOpen ? (
        <Card className="mn-home-link mn-home-link--onboarding-placeholder">
          <div className="mn-onboarding-sub-placeholder">
            <div className="mn-onboarding-sub-placeholder__badge">
              <span className="mn-onboarding-sub-placeholder__pulse" />
              <span>{t("Ссылка на подписку")}</span>
            </div>
            <h4 className="mn-onboarding-sub-placeholder__title">
              {t("Тут будет храниться ваша подписка после покупки")}
            </h4>
            <p className="mn-onboarding-sub-placeholder__desc">
              {t("После оплаты здесь сразу появится персональная ссылка и кнопка копирования для быстрого подключения в Happ, V2Ray или другие приложения.")}
            </p>
            <div className="mn-onboarding-sub-placeholder__mock-row" aria-hidden>
              <div className="mn-onboarding-sub-placeholder__mock-url">
                <span>vless://your-key-will-be-here...</span>
              </div>
              <div className="mn-onboarding-sub-placeholder__mock-btn">📋</div>
            </div>
          </div>
        </Card>
      ) : visibleSubscriptions.length === 0 ? (
        <Card className="mn-home-empty">
          {salesDisabledForNew ? (
            <p className="mn-muted">{t("Оформление новых подписок сейчас недоступно.")}</p>
          ) : (
            <>
              <h3 className="mn-card-title">{t("Подписка не активна")}</h3>
              <p className="mn-muted">{t("Оформите подписку, чтобы получить ссылку для подключения.")}</p>
              <PrimaryButton fullWidth onClick={() => setTab("subscription")} style={{ marginTop: "0.75rem" }}>
                {t("Купить подписку")}
              </PrimaryButton>
              {testPlanAvailable ? (
                <SecondaryButton
                  fullWidth
                  disabled={busyPay}
                  onClick={() => void claimFreeTest()}
                  style={{ marginTop: "0.5rem" }}
                >
                  {busyPay
                    ? t("Выдача…")
                    : data.test_plan?.is_free
                      ? t("Получить бесплатный тест")
                      : t("Получить тестовую подписку")}
                </SecondaryButton>
              ) : null}
            </>
          )}
        </Card>
      ) : subUrl ? (
        <div className="mn-sub-dock-wrap">
          <div className="mn-sub-dock" role="region" aria-label={t("Подключение подписки")}>
            <div
              className="mn-sub-dock__url-box"
              title={subUrl}
              role="button"
              tabIndex={0}
              onClick={() => {
                if (!activeHomeSub) return;
                void handleCopy(activeHomeSub.subscription_url);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  if (activeHomeSub) {
                    void handleCopy(activeHomeSub.subscription_url);
                  }
                }
              }}
            >
              <span className="mn-sub-dock__url-text">{subUrl}</span>
            </div>

            <div className="mn-sub-dock__actions">
              <button
                type="button"
                className={`mn-sub-dock__btn mn-sub-dock__btn--copy${copied ? " is-copied" : ""}`}
                aria-label={copied ? t("Скопировано") : t("Скопировать ссылку")}
                title={copied ? t("Скопировано") : t("Скопировать ссылку")}
                disabled={!activeHomeSub}
                onClick={() => {
                  if (!activeHomeSub) return;
                  void handleCopy(activeHomeSub.subscription_url);
                }}
              >
                {copied ? (
                  <svg
                    viewBox="0 0 24 24"
                    width="17"
                    height="17"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    width="17"
                    height="17"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                className="mn-sub-dock__btn mn-sub-dock__btn--qr"
                aria-label={t("Показать QR-код")}
                title={t("Показать QR-код для подключения")}
                disabled={!activeHomeSub}
                onClick={() => setQrOpen(true)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="17"
                  height="17"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" />
                  <rect x="14" y="14" width="4" height="4" />
                  <line x1="21" y1="14" x2="21" y2="14.01" />
                  <line x1="18" y1="21" x2="21" y2="21" />
                </svg>
              </button>

              <div className={`mn-sub-dock__switcher-group${showClientPeek ? " is-peeking" : ""}`}>
                <div
                  className="mn-sub-dock__client-rotator"
                  onTouchStart={handleClientTouchStart}
                  onTouchMove={handleClientTouchMove}
                  onTouchEnd={handleClientTouchEnd}
                  onTouchCancel={handleClientTouchEnd}
                  onMouseDown={handleClientMouseDown}
                >
                  <div
                    className={`mn-sub-dock__client-nudge${showClientPeek ? ` mn-sub-dock__client-nudge--${activeClient}` : ""}`}
                  >
                    <div
                      className="mn-sub-dock__client-track"
                      style={{
                        transform: `translateY(${(activeClient === "happ" ? 0 : -40) + dragY}px)`,
                        transition: isDragging ? "none" : "transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1)",
                      }}
                    >
                      <button
                        type="button"
                        className="mn-sub-dock__btn mn-sub-dock__btn--happ mn-sub-dock__client-slide"
                        aria-label={t("Открыть в Happ (смахните вверх для INCY)")}
                        title={t("Импортировать и открыть в Happ (смахните для выбора INCY)")}
                        disabled={!activeHomeSub}
                        onClick={() => {
                          if (!activeHomeSub || isDragging || justDraggedRef.current || Math.abs(dragY) > 5) return;
                          handleOpenHapp(activeHomeSub.subscription_url);
                        }}
                      >
                        <span className="mn-sub-dock__happ-logo" aria-hidden="true">
                          <svg viewBox="0 0 32 39" width="14" height="17" fill="none">
                            <path d="M12.2983 4.41131L1.79344 14.9383L4.19455 0H13.1987L12.2983 4.41131Z" fill="currentColor" />
                            <path d="M13.5989 4.81234L3.09405 15.3393L0 34.5887L10.5048 24.0617L10.7305 22.6581H12.0982L18.7012 16.0411H11.794L13.5989 4.81234Z" fill="currentColor" />
                            <path d="M18.4011 34.1877L28.906 23.6607L32 4.41131L21.4952 14.9383L21.2695 16.3419H19.9018L13.2988 22.9589H20.206L18.4011 34.1877Z" fill="currentColor" />
                            <path d="M30.3066 4.41131L19.8018 14.9383L22.2029 0H31.207L30.3066 4.41131Z" fill="currentColor" />
                            <path d="M1.59335 34.5887L12.0982 24.0617L9.69709 39H0.692936L1.59335 34.5887Z" fill="currentColor" />
                            <path d="M19.6017 34.5887L30.1065 24.0617L27.7054 39H18.7012L19.6017 34.5887Z" fill="currentColor" />
                          </svg>
                        </span>
                        <span className="mn-sub-dock__happ-text">Happ</span>
                        <ClientSwipeChevrons />
                      </button>

                      <button
                        type="button"
                        className="mn-sub-dock__btn mn-sub-dock__btn--incy mn-sub-dock__client-slide"
                        aria-label={t("Открыть в INCY (смахните вниз для Happ)")}
                        title={t("Импортировать и открыть в INCY (смахните для выбора Happ)")}
                        disabled={!activeHomeSub}
                        onClick={() => {
                          if (!activeHomeSub || isDragging || justDraggedRef.current || Math.abs(dragY) > 5) return;
                          handleOpenIncy(activeHomeSub.subscription_url);
                        }}
                      >
                        <span className="mn-sub-dock__incy-wordmark" aria-hidden="true">
                          <svg viewBox="0 0 74 22" width="58" height="18" fill="none">
                            <defs>
                              <linearGradient id="dockIncyTxtGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                                <stop offset="0%" stopColor="#27cc63" />
                                <stop offset="40%" stopColor="#3ece5d" />
                                <stop offset="70%" stopColor="#6cd255" />
                                <stop offset="100%" stopColor="#a0d84f" />
                              </linearGradient>
                            </defs>
                            <text
                              x="0"
                              y="17"
                              fill="url(#dockIncyTxtGrad)"
                              fontSize="19"
                              fontFamily="-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Inter', Arial, sans-serif"
                              fontWeight="900"
                              letterSpacing="0.05em"
                            >
                              INCY
                            </text>
                          </svg>
                        </span>
                        <ClientSwipeChevrons />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mn-sub-dock__vertical-dots" aria-label={t("Переключение клиента (Happ / INCY)")}>
                  <button
                    type="button"
                    className={`mn-sub-dock__vdot${activeClient === "happ" ? " is-active" : ""}`}
                    onClick={() => selectClient("happ")}
                    title="Happ"
                    aria-label={t("Клиент Happ")}
                  />
                  <button
                    type="button"
                    className={`mn-sub-dock__vdot mn-sub-dock__vdot--incy${activeClient === "incy" ? " is-active" : ""}`}
                    onClick={() => selectClient("incy")}
                    title="INCY"
                    aria-label={t("Клиент INCY")}
                  />
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="mn-sub-dock__instruction-link"
            onClick={() => setShowInstruction(true)}
          >
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </svg>
            <span>{t("Инструкция по подключению")}</span>
          </button>
        </div>
      ) : !onboardingOpen ? (
        <Card className="mn-home-link">
          <p className="mn-empty">{t("Ссылка пока недоступна")}</p>
          <p className="mn-muted">{t("Обновите страницу или напишите в поддержку.")}</p>
        </Card>
      ) : null}
      {homeBanners.length > 0 ? (
        <div className="mn-home-gift mn-home-banners-wrap">
          <HomeBannerCarousel banners={homeBanners} ctrl={ctrl} />
        </div>
      ) : null}

      {/* Ежедневный подарок на главной ниже баннеров */}
      {(() => {
        const homeGift = data.daily_gift ?? activeHomeSub?.daily_gift;
        const showDailyGift = Boolean(homeGift?.enabled && activeHomeSub?.stats.subscription_active);
        const multiSub = visibleSubscriptions.length > 1;
        if (showDailyGift && homeGift) {
          return (
            <div className="mn-home-gift mn-home-daily-gift-wrap" style={{ marginTop: "0.6rem" }}>
              <DailyGiftBlock
                ctrl={ctrl}
                gift={homeGift}
                multiSub={multiSub}
                subscriptionName={activeHomeSub ? subscriptionLabel(activeHomeSub) : undefined}
              />
            </div>
          );
        }
        if (homeGift?.enabled) {
          return (
            <div className="mn-home-gift mn-home-daily-gift-wrap" style={{ marginTop: "0.6rem" }}>
              <Card className="mn-home-link">
                <p className="mn-empty">{t("Ежедневный подарок")}</p>
                <p className="mn-muted">{t("Доступен при активной подписке.")}</p>
              </Card>
            </div>
          );
        }
        return null;
      })()}
      <HomeCombos data={data} onPick={(id) => { selectComboOffer(id); setTab("subscription"); }} />

      {qrOpen ? (
        <Suspense fallback={null}>
          <SubscriptionQrModal
            open={qrOpen}
            onClose={() => setQrOpen(false)}
            url={subUrl}
            subscriptionName={activeHomeSub ? subscriptionLabel(activeHomeSub) : undefined}
            onCopy={(u) => void handleCopy(u)}
            theme={theme}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

function ClientSwipeChevrons() {
  return (
    <span className="mn-sub-dock__swipe-chevrons" aria-hidden="true">
      <svg viewBox="0 0 10 14" width="9" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path className="mn-sub-dock__chev-up" d="M2 5L5 2l3 3" />
        <path className="mn-sub-dock__chev-down" d="M2 9l3 3 3-3" />
      </svg>
    </span>
  );
}

function comboSubtitle(
  offers: Array<{ addon_labels: string[] }>,
  t: (ruText: string, params?: Record<string, string | number>) => string,
): string {
  const labels = [...new Set(offers.flatMap((o) => o.addon_labels.filter(Boolean)))];
  if (labels.length === 0) return t("Подписка вместе с дополнениями со скидкой.");
  if (labels.length === 1) return t("Подписка + {addon} со скидкой.", { addon: labels[0]! });
  const last = labels[labels.length - 1]!;
  return t("Подписка + {addons} и {last} со скидкой.", { addons: labels.slice(0, -1).join(", "), last });
}

function HomeCombos({
  data,
  onPick,
}: {
  data: MySubWebAppController["data"];
  onPick: (id: string) => void;
}) {
  const { t } = useWebAppI18n();
  const offers = (data.combo_offers ?? []).filter((o) => o.eligible);
  if (offers.length === 0) return null;
  return (
    <Card className="mn-combo-section">
      <div className="mn-combo-section__head">
        <h3 className="mn-card-title">{t("Спецпредложения")}</h3>
        <span className="mn-combo-badge">−{offers[0]?.discount_percent ?? 15}%</span>
      </div>
      <p className="mn-muted">{comboSubtitle(offers, t)}</p>
      <div className="mn-combo-list">
        {offers.map((offer) => {
          const addonText = offer.addon_labels.join(" + ");
          return (
            <button key={offer.id} type="button" className="mn-combo-card" onClick={() => onPick(offer.id)}>
              <div className="mn-combo-card__shine" aria-hidden />
              <div className="mn-combo-card__body">
                <div className="mn-combo-card__title">{offer.title}</div>
                <div className="mn-combo-card__meta">
                  {offer.plan_title}
                  {addonText ? ` + ${addonText}` : ""}
                </div>
                {offer.for_subscription_hint ? <div className="mn-combo-card__hint">{offer.for_subscription_hint}</div> : null}
                <div className="mn-combo-card__price">
                  <s>{offer.original_rub} ₽</s>
                  <strong>{offer.final_rub} ₽</strong>
                  <span className="mn-combo-card__disc">−{offer.discount_percent}%</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
