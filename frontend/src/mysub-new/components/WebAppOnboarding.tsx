import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Step = {
  /** CSS-селектор подсвечиваемого элемента; пусто — подсказка по центру. */
  target: string;
  title: string;
  text: string;
};

type Rect = { top: number; left: number; width: number; height: number };

const PAD = 8;

export function onboardingStorageKey(tgUserId: string | number): string {
  return `mysub_onboarding_v1:${tgUserId}`;
}

export function isOnboardingDone(tgUserId: string | number): boolean {
  try {
    return localStorage.getItem(onboardingStorageKey(tgUserId)) === "1";
  } catch {
    return true;
  }
}

export function markOnboardingDone(tgUserId: string | number): void {
  try {
    localStorage.setItem(onboardingStorageKey(tgUserId), "1");
  } catch {
    /* ignore */
  }
}

export const ONBOARDING_RESTART_EVENT = "mysub-onboarding-restart";

/** Запуск обучения заново из профиля. */
export function restartOnboarding(tgUserId: string | number): void {
  try {
    localStorage.removeItem(onboardingStorageKey(tgUserId));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent(ONBOARDING_RESTART_EVENT));
}

function readRect(selector: string): Rect | null {
  if (!selector) return null;
  const el = document.querySelector(selector);
  if (!el || el.closest('[aria-hidden="true"]')) return null;
  try {
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch {}
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

export default function WebAppOnboarding({
  open,
  hasDevicesTab,
  hasSubUrl = true,
  theme = "dark",
  accentId,
  onFinish,
}: {
  open: boolean;
  hasDevicesTab: boolean;
  hasSubUrl?: boolean;
  theme?: "dark" | "light";
  accentId?: string;
  onFinish: () => void;
}) {
  const { t } = useWebAppI18n();
  const steps = useMemo<Step[]>(() => {
    const rows: Step[] = [
      {
        target: ".mn-user-header",
        title: t("Профиль"),
        text: t("Здесь ваше имя и срок подписки."),
      },
      {
        target: ".mn-hero-carousel, .mn-hero",
        title: t("Ваш тариф"),
        text: t("Карточка показывает текущий тариф, остаток трафика и дату окончания."),
      },
      {
        target: ".mn-sub-dock-wrap, .mn-sub-dock, .mn-home-link",
        title: t("Ссылка на подписку"),
        text: hasSubUrl
          ? t("Скопируйте ссылку круглой кнопкой и вставьте её в приложение. Рядом — инструкция по подключению.")
          : t("Тут будет храниться ваша подписка после покупки. Вы сможете скопировать её в один клик и подключить VPN."),
      },
      {
        target: '.mn-bottom-nav__btn[data-tab="subscription"]',
        title: t("Магазин"),
        text: t("Покупка и продление подписки, докупка гигабайтов и промокоды."),
      },
    ];
    if (hasDevicesTab) {
      rows.push({
        target: '.mn-bottom-nav__btn[data-tab="devices"]',
        title: t("Устройства"),
        text: t("Список подключённых устройств, лимит и удаление лишних."),
      });
    }
    rows.push({
      target: '.mn-bottom-nav__btn[data-tab="more"]',
      title: t("Другое"),
      text: t("Друзья, ежедневный подарок, игры и поддержка собраны здесь."),
    });
    return rows;
  }, [hasDevicesTab, hasSubUrl, t]);

  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [tipTop, setTipTop] = useState<number | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) setIndex(0);
  }, [open]);

  const step = steps[Math.min(index, steps.length - 1)];

  useLayoutEffect(() => {
    if (!open || !step) return;
    const sync = () => {
      const next = readRect(step.target);
      setRect(next);
      const tip = tipRef.current;
      const vh = window.innerHeight;
      const safe = 12;
      if (!tip) return;
      const h = tip.offsetHeight;
      if (!next) {
        setTipTop(Math.max(safe, (vh - h) / 2));
        return;
      }
      const belowTop = next.top + next.height + PAD + 12;
      const aboveTop = next.top - PAD - 12 - h;
      const fitsBelow = belowTop + h <= vh - safe;
      const fitsAbove = aboveTop >= safe;
      const preferred = fitsBelow || !fitsAbove ? belowTop : aboveTop;
      setTipTop(Math.max(safe, Math.min(preferred, vh - h - safe)));
    };
    const target = step.target ? document.querySelector(step.target) : null;
    if (target && !target.closest('[aria-hidden="true"]')) {
      target.scrollIntoView({ block: "center", inline: "nearest" });
    }
    sync();
    const raf = window.requestAnimationFrame(sync);
    const retries = [80, 200, 360, 520].map((ms) => window.setTimeout(sync, ms));
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    return () => {
      window.cancelAnimationFrame(raf);
      retries.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
    };
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open || !step) return null;

  const isLast = index >= steps.length - 1;
  const spotlight: Rect | null = rect
    ? {
        top: rect.top - PAD,
        left: rect.left - PAD,
        width: rect.width + PAD * 2,
        height: rect.height + PAD * 2,
      }
    : null;

  return (
    <div
      className={`mn-onboarding mn-onboarding--${theme}`}
      data-mn-accent={accentId || undefined}
      role="dialog"
      aria-modal="true"
      aria-label={t("Обучение по интерфейсу")}
    >
      {spotlight ? (
        <div
          className="mn-onboarding__spot"
          style={{
            top: `${spotlight.top}px`,
            left: `${spotlight.left}px`,
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`,
          }}
          aria-hidden
        />
      ) : (
        <div className="mn-onboarding__veil" aria-hidden />
      )}

      <div
        ref={tipRef}
        className={`mn-onboarding__tip${spotlight ? "" : " is-center"}`}
        style={spotlight && tipTop != null ? { top: `${tipTop}px`, transform: "translateX(-50%)" } : undefined}
      >
        <span className="mn-onboarding__counter">
          {t("Шаг {current} из {total}", { current: index + 1, total: steps.length })}
        </span>
        <h3 className="mn-onboarding__title">{step.title}</h3>
        <p className="mn-onboarding__text">{step.text}</p>
        <div className="mn-onboarding__dots" aria-hidden>
          {steps.map((s, i) => (
            <span key={s.target || i} className={`mn-onboarding__dot${i === index ? " is-active" : ""}`} />
          ))}
        </div>
        <div className="mn-onboarding__actions">
          <button type="button" className="mn-onboarding__skip" onClick={onFinish}>
            {t("Пропустить")}
          </button>
          <button
            type="button"
            className="mn-onboarding__next"
            onClick={() => {
              if (isLast) {
                onFinish();
                return;
              }
              setIndex((v) => v + 1);
            }}
          >
            {isLast ? t("Понятно") : t("Далее")}
          </button>
        </div>
      </div>
    </div>
  );
}
