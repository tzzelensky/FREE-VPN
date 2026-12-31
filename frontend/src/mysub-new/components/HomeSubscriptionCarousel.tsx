import { useState, useRef, useEffect, useCallback } from "react";
import type { MySubProfileDto } from "../../api";
import { subscriptionLabel } from "../../subscriptionLabel";
import { useWebAppI18n } from "../../i18n/webappI18n";
import HeroCard from "./HeroCard";

type Props = {
  subscriptions: MySubProfileDto["subscriptions"];
  activeSubId: number;
  onSelect: (subId: number) => void;
  className?: string;
};

function getHeroBadges(
  sub: MySubProfileDto["subscriptions"][number] | null,
  t: (ruText: string, params?: Record<string, string | number>) => string,
): string[] {
  if (!sub) return [t("подписка не активна")];
  const badges: string[] = [];
  if (sub.stats.unlimited_traffic) {
    badges.push(t("без лимита трафика"));
  } else if (typeof sub.stats.remaining_gb === "number") {
    badges.push(t("осталось {gb} ГБ", { gb: Math.max(0, Math.round(sub.stats.remaining_gb)) }));
  }
  if (sub.stats.unlimited_time) {
    badges.push(t("без срока"));
  } else if (sub.stats.expiry_label) {
    badges.push(t("до {date}", { date: sub.stats.expiry_label }));
  }
  if (!sub.stats.subscription_active) {
    badges.push(t("подписка не активна"));
  }
  return badges;
}

export default function HomeSubscriptionCarousel(props: Props) {
  const { subscriptions, className } = props;
  const { t } = useWebAppI18n();
  // If 0 or 1 subscription, render single standard HeroCard
  if (!subscriptions || subscriptions.length <= 1) {
    const singleSub = subscriptions?.[0] ?? null;
    return (
      <HeroCard
        caption={t("мой тариф")}
        title={singleSub ? subscriptionLabel(singleSub) : t("Нет подписки")}
        badges={getHeroBadges(singleSub, t)}
        className={className}
      />
    );
  }

  return <MultiSubscriptionCarousel {...props} subscriptions={subscriptions} />;
}

function MultiSubscriptionCarousel({
  subscriptions,
  activeSubId,
  onSelect,
  className,
}: Props & { subscriptions: NonNullable<Props["subscriptions"]> }) {
  const { t } = useWebAppI18n();
  const count = subscriptions.length;
  const currentIdx = Math.max(
    0,
    subscriptions.findIndex((s) => s.id === activeSubId),
  );
  const [visualIdx, setVisualIdx] = useState(currentIdx);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [peekHint, setPeekHint] = useState(false);
  const [settleDir, setSettleDir] = useState<"left" | "right" | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const touchState = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  // Sync visual index with activeSubId if changed externally
  useEffect(() => {
    setVisualIdx(currentIdx);
  }, [currentIdx]);

  // Initial peek micro-animation hint on open
  useEffect(() => {
    if (count < 2) return;
    const timer = window.setTimeout(() => {
      setPeekHint(true);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [count]);

  const handleSelect = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(count - 1, index));
      setVisualIdx(clamped);
      const sub = subscriptions[clamped];
      if (sub && sub.id !== activeSubId) {
        onSelect(sub.id);
      }
    },
    [activeSubId, count, onSelect, subscriptions],
  );

  // Touch & pointer handlers
  const handleTouchStart = (e: React.TouchEvent | React.MouseEvent) => {
    if (peekHint) setPeekHint(false);
    const clientX = "touches" in e ? e.touches[0]!.clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0]!.clientY : e.clientY;
    touchState.current = {
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      locked: null,
    };
  };

  const handleTouchMove = (e: React.TouchEvent | React.MouseEvent) => {
    const state = touchState.current;
    if (!state) return;
    const clientX = "touches" in e ? e.touches[0]!.clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0]!.clientY : e.clientY;
    const dx = clientX - state.startX;
    const dy = clientY - state.startY;

    if (!state.locked) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 7) {
        state.locked = "vertical";
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 7) {
        state.locked = "horizontal";
        setIsDragging(true);
      }
    }

    if (state.locked === "horizontal") {
      if ("cancelable" in e && e.cancelable) {
        e.preventDefault();
      }
      let effectiveDx = dx;
      // Resistance at boundaries
      if ((visualIdx === 0 && dx > 0) || (visualIdx === count - 1 && dx < 0)) {
        effectiveDx = dx * 0.28;
      }
      state.lastX = clientX;
      setDragX(effectiveDx);
    }
  };

  const handleTouchEnd = () => {
    const state = touchState.current;
    touchState.current = null;
    if (!state || state.locked !== "horizontal") {
      setIsDragging(false);
      setDragX(0);
      return;
    }

    setIsDragging(false);
    const threshold = 40; // minimum drag distance in px to commit switch
    let targetIdx = visualIdx;
    let direction: "left" | "right" | null = null;

    if (dragX < -threshold && visualIdx < count - 1) {
      targetIdx = visualIdx + 1;
      direction = "left";
    } else if (dragX > threshold && visualIdx > 0) {
      targetIdx = visualIdx - 1;
      direction = "right";
    }

    setDragX(0);
    setSettleDir(direction);
    if (targetIdx !== visualIdx) {
      handleSelect(targetIdx);
    }

    window.setTimeout(() => {
      setSettleDir(null);
    }, 420);
  };

  const trackTranslate = `calc(-${visualIdx * 100}% + ${dragX}px)`;

  return (
    <div
      ref={containerRef}
      className={`mn-hero-carousel${className ? ` ${className}` : ""}${settleDir ? ` mn-hero-carousel--settle-${settleDir}` : ""}`}
      data-no-tab-swipe="true"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onMouseDown={handleTouchStart}
      onMouseMove={handleTouchMove}
      onMouseUp={handleTouchEnd}
      onMouseLeave={handleTouchEnd}
    >
      <div
        className={`mn-hero-carousel__track${isDragging ? " is-dragging" : ""}${peekHint ? " mn-hero-carousel__track--hint" : ""}`}
        style={{
          transform: `translate3d(${trackTranslate}, 0, 0)`,
          transition: isDragging
            ? "none"
            : "transform 0.38s cubic-bezier(0.22, 1.25, 0.36, 1)",
        }}
        onAnimationEnd={() => setPeekHint(false)}
      >
        {subscriptions.map((sub) => {
          const badges = getHeroBadges(sub, t);
          return (
            <div key={sub.id} className="mn-hero-carousel__slide">
              <section className="mn-hero mn-hero--carousel-card">
                <svg className="mn-hero__mark" viewBox="0 0 120 130" aria-hidden="true">
                  <path
                    d="M60 6 109 24v44c0 31-20 50-49 60-29-10-49-29-49-60V24z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="9"
                    strokeLinejoin="round"
                  />
                  <path d="M64 36 44 74h14l-4 26 24-40H64l6-24z" fill="currentColor" />
                </svg>

                <div className="mn-hero__body">
                  <span className="mn-hero__caption">{t("мой тариф")}</span>
                  <div className="mn-hero__title-row">
                    <h2 className="mn-hero__title">{subscriptionLabel(sub)}</h2>
                  </div>
                  {badges.length > 0 ? (
                    <div className="mn-hero__badges">
                      {badges.map((b) => (
                        <span key={b} className="mn-hero__badge">
                          {b}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {/* Pagination dots */}
                  <div
                    className="mn-hero__dots"
                    role="tablist"
                    aria-label={t("Переключение подписки")}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {subscriptions.map((s, dotIdx) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`mn-hero__dot${dotIdx === visualIdx ? " is-active" : ""}`}
                        aria-label={t("Переключить на подписку: {name}", { name: subscriptionLabel(s) })}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelect(dotIdx);
                        }}
                      />
                    ))}
                  </div>
                </div>
              </section>
            </div>
          );
        })}
      </div>
    </div>
  );
}
