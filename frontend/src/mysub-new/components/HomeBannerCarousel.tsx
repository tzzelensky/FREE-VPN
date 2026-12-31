import { useEffect, useRef, useState } from "react";
import "./HomeBannerCarousel.css";
import {
  applyWebappBannerAction,
  bannerHasClickAction,
  type WebappHomeBanner,
} from "../bannerActions";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  banners: WebappHomeBanner[];
  ctrl: MySubWebAppController;
  /** Только превью в админке — без реальной навигации. */
  previewOnly?: boolean;
  /** Время показа одного баннера в секундах (по умолчанию из настроек или 10). */
  intervalSec?: number;
};

export default function HomeBannerCarousel({ banners, ctrl, previewOnly, intervalSec }: Props) {
  const { t } = useWebAppI18n();
  const list = banners.filter((b) => b.image_url);
  const [index, setIndex] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const touchState = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  const swipedRef = useRef(false);

  const effectiveIntervalMs = Math.max(
    2000,
    ((intervalSec ?? ctrl.data?.home_banners_interval_sec ?? 10) * 1000)
  );

  useEffect(() => {
    setIndex(0);
  }, [list.map((b) => b.id).join("|")]);

  // Авторотация: останавливается при удержании пальца / перетаскивании
  useEffect(() => {
    if (list.length <= 1 || isDragging) return;
    const t = window.setInterval(() => {
      setIndex((i) => (i + 1) % list.length);
    }, effectiveIntervalMs);
    return () => window.clearInterval(t);
  }, [list.length, index, effectiveIntervalMs, isDragging]);

  if (!list.length) return null;

  const current = list[Math.min(index, list.length - 1)]!;
  const clickable = !previewOnly && bannerHasClickAction(current);

  function onActivate() {
    if (previewOnly || swipedRef.current) return;
    if (!bannerHasClickAction(current)) return;
    applyWebappBannerAction(ctrl, current);
  }

  function handleStart(clientX: number, clientY: number) {
    if (list.length <= 1) return;
    touchState.current = {
      startX: clientX,
      startY: clientY,
      startTime: Date.now(),
      locked: null,
    };
    setIsDragging(false);
    setDragX(0);
    swipedRef.current = false;
  }

  function handleMove(clientX: number, clientY: number, e?: React.TouchEvent | React.MouseEvent) {
    const st = touchState.current;
    if (!st || list.length <= 1) return;

    const dx = clientX - st.startX;
    const dy = clientY - st.startY;

    if (!st.locked) {
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
        st.locked = "horizontal";
        setIsDragging(true);
        swipedRef.current = true;
      } else if (Math.abs(dy) > 6) {
        st.locked = "vertical";
      }
    }

    if (st.locked === "horizontal") {
      if (e && e.cancelable && "touches" in e) {
        e.preventDefault();
      }
      // Ограничение смещения на краях списка с эффектом сопротивления резины
      const isFirst = index === 0 && dx > 0;
      const isLast = index === list.length - 1 && dx < 0;
      const dampenedDx = isFirst || isLast ? dx * 0.35 : dx;
      setDragX(dampenedDx);
    }
  }

  function handleEnd() {
    const st = touchState.current;
    touchState.current = null;
    if (!st) return;

    setIsDragging(false);
    const threshold = 40; // порог свайпа в пикселях

    if (dragX < -threshold && index < list.length - 1) {
      setIndex((i) => i + 1);
    } else if (dragX > threshold && index > 0) {
      setIndex((i) => i - 1);
    }

    setDragX(0);
    window.setTimeout(() => {
      swipedRef.current = false;
    }, 250);
  }

  return (
    <div className="mn-home-banners" data-count={list.length} data-no-tab-swipe="true">
      <div
        className={`mn-home-banners__viewport${clickable ? " mn-home-banners__viewport--clickable" : ""}`}
        role={clickable ? "button" : undefined}
        tabIndex={clickable ? 0 : undefined}
        onClick={(e) => {
          if (swipedRef.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          onActivate();
        }}
        onKeyDown={(e) => {
          if (!clickable) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onActivate();
          }
        }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) handleStart(t.clientX, t.clientY);
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          if (t) handleMove(t.clientX, t.clientY, e);
        }}
        onTouchEnd={handleEnd}
        onTouchCancel={handleEnd}
        onMouseDown={(e) => {
          handleStart(e.clientX, e.clientY);
        }}
        onMouseMove={(e) => {
          handleMove(e.clientX, e.clientY, e);
        }}
        onMouseUp={handleEnd}
        onMouseLeave={handleEnd}
        style={{ cursor: isDragging ? "grabbing" : clickable ? "pointer" : "grab" }}
      >
        <div
          className="mn-home-banners__track"
          style={{
            transform: `translate3d(calc(-${Math.min(index, list.length - 1) * 100}% + ${dragX}px), 0, 0)`,
            transition: isDragging ? "none" : "transform 0.35s cubic-bezier(0.2, 1, 0.3, 1)",
            willChange: "transform",
          }}
        >
          {list.map((b) => (
            <div key={b.id} className="mn-home-banners__slide">
              <img src={b.image_url} alt="" className="mn-home-banners__img" draggable={false} />
            </div>
          ))}
        </div>
      </div>
      {list.length > 1 ? (
        <div className="mn-home-banners__dots" role="tablist" aria-label={t("Баннеры")}>
          {list.map((b, i) => (
            <button
              key={b.id}
              type="button"
              className={`mn-home-banners__dot${i === index ? " is-active" : ""}`}
              aria-label={t("Баннер {n}", { n: i + 1 })}
              aria-selected={i === index}
              onClick={(e) => {
                e.stopPropagation();
                setIndex(i);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
