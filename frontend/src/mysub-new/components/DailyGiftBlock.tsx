import { useEffect, useRef, useState, type SVGProps } from "react";
import {
  markMySubDailyGiftSeen,
  toggleMySubDailyGiftReminder,
  type MySubDailyGiftDto,
} from "../../api";
import { formatMySubError } from "../formatMySubError";
import Card from "./Card";
import PrimaryButton from "./PrimaryButton";
import type { MySubWebAppController } from "../types";
import {
  claimDailyGiftWithAnimation,
  prefetchDailyGiftBanner,
} from "../dailyGiftPrefetch";
import DailyGiftUnboxAnimation from "./DailyGiftUnboxAnimation";
import GiftBoxIcon from "./GiftBoxIcon";
import { useWebAppI18n } from "../../i18n/webappI18n";
import { pluralForm } from "../../i18n/translate";
import type { AppLanguage } from "../../i18n/types";

type Props = {
  ctrl: MySubWebAppController;
  gift: MySubDailyGiftDto;
  subscriptionName?: string;
  multiSub?: boolean;
};

function parseApiError(raw: unknown): { code: string; dailyGift?: MySubDailyGiftDto } {
  const text = String(raw ?? "").trim();
  if (!text.startsWith("{")) return { code: text };
  try {
    const parsed = JSON.parse(text) as { error?: string; daily_gift?: MySubDailyGiftDto };
    return { code: String(parsed.error ?? ""), dailyGift: parsed.daily_gift };
  } catch {
    return { code: text };
  }
}

function isPromoCodeValue(value: string): boolean {
  return /^[A-Z0-9_-]{3,40}$/i.test(value.trim());
}

function IconCopy(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function IconBell({ off, ...p }: SVGProps<SVGSVGElement> & { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M6.5 9a5.5 5.5 0 0 1 11 0c0 6 2.5 7.5 2.5 7.5H4S6.5 15 6.5 9" />
      <path d="M10.2 20a1.9 1.9 0 0 0 3.6 0" />
      {off ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

function IconCheck(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden {...p}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function PromoCodeLine({
  code,
  copied,
  onCopy,
  t,
}: {
  code: string;
  copied: boolean;
  onCopy: () => void;
  t: (ruText: string, params?: Record<string, string | number>) => string;
}) {
  return (
    <div className="mn-daily-gift__promo-code">
      <strong className="mn-daily-gift__promo-code-text">{code}</strong>
      <button
        type="button"
        className={`mn-daily-gift__promo-copy${copied ? " mn-daily-gift__promo-copy--done" : ""}`}
        onClick={onCopy}
        aria-label={copied ? t("Скопировано") : t("Скопировать промокод")}
        title={copied ? t("Скопировано") : t("Скопировать")}
      >
        {copied ? <IconCheck /> : <IconCopy />}
      </button>
    </div>
  );
}

function giftValueLabel(
  type: string,
  value: string,
  lang: AppLanguage,
  t: (ruText: string, params?: Record<string, string | number>) => string,
): string {
  if (type === "gb") return `+${value} ${t("ГБ")}`;
  if (type === "days") {
    const n = Number(value);
    const word = pluralForm(lang, n, {
      ru: ["день", "дня", "дней"],
      en: ["day", "days"],
      de: ["Tag", "Tage"],
    });
    return `+${value} ${word}`;
  }
  if (type === "discount") return t("Скидка {value}%", { value });
  return value;
}

function giftDisplayTitle(
  type: string,
  value: string,
  lang: AppLanguage,
  t: (ruText: string, params?: Record<string, string | number>) => string,
  adminTitle?: string,
  creditMode?: string | null,
): string {
  if (creditMode === "piggy" && type === "gb") return t("+{value} ГБ в копилку игры", { value });
  if (type === "gb") return t("+{value} ГБ трафика", { value });
  if (type === "days") {
    const n = Number(value);
    const word = pluralForm(lang, n, {
      ru: ["день", "дня", "дней"],
      en: ["day", "days"],
      de: ["Tag", "Tage"],
    });
    return t("+{value} {word} подписки", { value, word });
  }
  if (type === "discount") return t("Скидка {value}%", { value });
  if (type === "promo") return adminTitle?.trim() || t("Промокод на покупку тарифа");
  return adminTitle?.trim() || giftValueLabel(type, value, lang, t);
}

function giftDisplayDescription(
  type: string,
  t: (ruText: string, params?: Record<string, string | number>) => string,
  custom?: string,
  creditMode?: string | null,
): string {
  if (creditMode === "piggy" && type === "gb") {
    return t("У вас безлимитный тариф — ГБ отправлены в копилку в игре «Рулетка»");
  }
  const byType: Record<string, string> = {
    gb: t("Дополнительный трафик уже начислен"),
    days: t("Подарок уже начислен на ваш аккаунт"),
    promo: t("Скопируйте промокод и используйте при оплате"),
    discount: t("Скидка доступна при следующей оплате"),
  };
  return byType[type] ?? custom?.trim() ?? "";
}

function giftIcon(type: string, creditMode?: string | null): string {
  if (creditMode === "piggy" && type === "gb") return "🪙";
  if (type === "gb") return "📶";
  if (type === "days") return "📅";
  if (type === "promo") return "🏷️";
  if (type === "discount") return "💸";
  return "🎁";
}

function PrizeIcon({ type, compact, creditMode }: { type: string; compact?: boolean; creditMode?: string | null }) {
  const icon = giftIcon(type, creditMode);
  const cls = compact
    ? "mn-daily-gift__prize-icon mn-daily-gift__prize-icon--compact"
    : "mn-daily-gift__prize-icon";
  if (type === "days") {
    return (
      <div className={`${cls} mn-daily-gift__prize-icon--days`} aria-hidden>
        <span className="mn-daily-gift__prize-icon-main">{icon}</span>
      </div>
    );
  }
  return (
    <div className={cls} aria-hidden>
      {icon}
    </div>
  );
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, ms);
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function DailyGiftResetCountdown({ nextResetAt }: { nextResetAt: string | null }) {
  const { t } = useWebAppI18n();
  const [countdown, setCountdown] = useState("00:00:00");

  useEffect(() => {
    if (!nextResetAt) return;
    const target = Date.parse(nextResetAt);
    const tick = () => setCountdown(formatCountdown(target - Date.now()));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [nextResetAt]);

  if (!nextResetAt) return null;

  return (
    <div className="mn-daily-gift__reset">
      <span className="mn-daily-gift__reset-label">{t("Новый подарок через")}</span>
      <span className="mn-daily-gift__reset-timer" aria-live="polite">
        {countdown}
      </span>
    </div>
  );
}

export default function DailyGiftBlock({ ctrl, gift }: Props) {
  const { t, lang } = useWebAppI18n();
  const { initData, homeSub, refreshProfile, setMsg, setTab, previewMode } = ctrl;
  const [phase, setPhase] = useState<"closed" | "opening" | "open">(
    gift.opened && !gift.can_open ? "open" : gift.opened ? "open" : "closed",
  );
  const [busy, setBusy] = useState(false);
  const [localReminder, setLocalReminder] = useState<boolean | null>(null);
  const [notifPulse, setNotifPulse] = useState<{ status: "on" | "off"; id: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [localClaim, setLocalClaim] = useState<{
    subId: number;
    gift: NonNullable<MySubDailyGiftDto["opened_gift"]>;
  } | null>(null);
  const seenRef = useRef(false);
  const activeSubIdRef = useRef(homeSub?.id);
  const notifTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (notifTimerRef.current) window.clearTimeout(notifTimerRef.current);
    };
  }, []);

  const unlimitedTraffic = Boolean(
    homeSub && (homeSub.total_gb <= 0 || homeSub.stats.unlimited_traffic),
  );

  function effectiveCreditMode(
    openedGift: NonNullable<MySubDailyGiftDto["opened_gift"]>,
  ): "direct" | "piggy" {
    if (openedGift.credit_mode === "piggy") return "piggy";
    if (openedGift.type === "gb" && unlimitedTraffic && openedGift.status === "applied") return "piggy";
    return openedGift.credit_mode ?? "direct";
  }

  const localGiftForSub =
    localClaim && homeSub?.id === localClaim.subId ? localClaim.gift : null;
  const opened = localGiftForSub ?? gift.opened_gift;
  const openedCreditMode = opened ? effectiveCreditMode(opened) : "direct";
  const isGolden = gift.golden || opened?.golden === true || gift.prize_preview?.golden === true;
  const alreadyClaimedToday = Boolean(
    opened?.status === "applied" || localGiftForSub?.status === "applied",
  );
  const instantReveal = alreadyClaimedToday && phase !== "opening";
  const showBanner = phase === "closed" || phase === "opening";
  const showReveal =
    phase === "opening" ||
    phase === "open" ||
    alreadyClaimedToday ||
    Boolean(localGiftForSub);
  const showRevealContent = Boolean(opened) && (phase === "open" || alreadyClaimedToday);
  useEffect(() => {
    activeSubIdRef.current = homeSub?.id;
  }, [homeSub?.id]);

  useEffect(() => {
    if (!gift.visible || seenRef.current) return;
    seenRef.current = true;
    void markMySubDailyGiftSeen(initData).catch(() => {});
  }, [gift.visible, initData]);

  useEffect(() => {
    setCopied(false);
    setBusy(false);
    setLocalClaim((prev) => (prev && prev.subId === homeSub?.id ? prev : null));
    const claimedToday = !gift.can_open && gift.opened_gift?.status === "applied";
    setPhase(claimedToday ? "open" : "closed");
  }, [homeSub?.id, gift.day_key, gift.can_open, gift.opened_gift?.status]);

  useEffect(() => {
    prefetchDailyGiftBanner(gift);
  }, [gift.banner_image_url]);

  if (!gift.enabled || !gift.visible) {
    if (gift.enabled && gift.empty_message) {
      return (
        <Card className="mn-daily-gift mn-daily-gift--empty">
          <p className="mn-muted mn-daily-gift__empty">{gift.empty_message}</p>
        </Card>
      );
    }
    return null;
  }

  const failed = opened?.status === "failed";
  const failMessage = opened?.error_message ? formatMySubError(opened.error_message) : null;
  const promoCode =
    opened?.type === "promo" && opened.status === "applied" && isPromoCodeValue(opened.value)
      ? opened.value.trim().toUpperCase()
      : null;

  function handleCopyPromo() {
    if (!promoCode) return;
    void copyPromo(promoCode);
  }

  function handleAlreadyClaimed() {
    setPhase("open");
    void refreshProfile();
  }

  async function openGift() {
    if (previewMode) {
      setMsg(t("Превью — получение подарка отключено"));
      return;
    }
    if (!gift.can_open || busy) return;
    if (!homeSub?.id) {
      setMsg(formatMySubError("subscription_required"));
      return;
    }
    setBusy(true);
    setPhase("opening");
    const claimSubId = homeSub.id;
    try {
      const res = await claimDailyGiftWithAnimation(initData, claimSubId, { golden: isGolden });
      if (activeSubIdRef.current !== claimSubId) return;
      if (res.gift) {
        setLocalClaim({ subId: claimSubId, gift: res.gift });
      }
      setPhase("open");
      void refreshProfile();
      if (!res.ok && res.gift?.status === "failed") {
        setMsg(formatMySubError(res.gift.error_message ?? "apply_failed"));
      }
    } catch (e) {
      if (activeSubIdRef.current !== claimSubId) return;
      const { code } = parseApiError(e instanceof Error ? e.message : String(e));
      setPhase(gift.opened ? "open" : "closed");
      if (code === "already_claimed") {
        handleAlreadyClaimed();
      } else if (code === "prize_limit_reached") {
        setMsg(formatMySubError(code));
        handleAlreadyClaimed();
      } else {
        setMsg(formatMySubError(code || e));
      }
    } finally {
      if (activeSubIdRef.current === claimSubId) setBusy(false);
    }
  }

  const effectiveReminder = localReminder !== null ? localReminder : gift.reminder_enabled;

  function toggleReminder(e?: { stopPropagation?: () => void }) {
    e?.stopPropagation?.();
    if (previewMode) {
      setMsg(t("Превью — напоминания отключены"));
      return;
    }
    const next = !effectiveReminder;
    // Мгновенное оптимистичное переключение без ожидания бэкенда
    setLocalReminder(next);
    const pulseStatus = next ? "on" : "off";
    setNotifPulse({ status: pulseStatus, id: Date.now() });
    if (notifTimerRef.current) window.clearTimeout(notifTimerRef.current);
    notifTimerRef.current = window.setTimeout(() => setNotifPulse(null), 2400);

    // Убрали оповещение снизу (setMsg не вызываем при штатном переключении)
    toggleMySubDailyGiftReminder({ init_data: initData, enabled: next })
      .then(() => {
        void refreshProfile();
      })
      .catch((err) => {
        // Откат при сетевой ошибке
        setLocalReminder(!next);
        setNotifPulse(null);
        setMsg(formatMySubError(err instanceof Error ? err.message : String(err)));
      });
  }

  async function copyPromo(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setMsg(t("Не удалось скопировать промокод"));
    }
  }

  return (
    <Card
      className={`mn-daily-gift${isGolden ? " mn-daily-gift--golden" : ""}${showBanner && !showReveal ? " mn-daily-gift--closed" : ""}${showReveal ? " mn-daily-gift--revealed" : ""}${alreadyClaimedToday ? " mn-daily-gift--claimed" : ""}${phase === "opening" ? " mn-daily-gift--opening" : ""}${instantReveal ? " mn-daily-gift--instant" : ""}${notifPulse ? (notifPulse.status === "on" ? " mn-daily-gift--pulse-on" : " mn-daily-gift--pulse-off") : ""}`}
    >
      {notifPulse ? (
        <div
          key={notifPulse.id}
          className={`mn-daily-gift__notif-badge mn-daily-gift__notif-badge--${notifPulse.status}`}
          aria-live="polite"
        >
          <span className="mn-daily-gift__notif-icon">
            {notifPulse.status === "on" ? "🔔" : "🔕"}
          </span>
          <span className="mn-daily-gift__notif-text">
            {notifPulse.status === "on" ? t("Уведомления включены") : t("Уведомления выключены")}
          </span>
        </div>
      ) : null}
      <div className="mn-daily-gift__wrap">
        {showBanner ? (
            <button
              type="button"
              className="mn-daily-gift__banner"
              onClick={() => void openGift()}
              disabled={previewMode || !gift.can_open || busy}
              aria-label={t("Открыть ежедневный подарок")}
            >
              <div className="mn-daily-gift__banner-inner">
                <div className="mn-daily-gift__banner-bg" aria-hidden />
                <div className="mn-daily-gift__banner-shine" aria-hidden />
                {isGolden ? <div className="mn-daily-gift__banner-sparkles" aria-hidden /> : null}
                {gift.banner_image_url ? (
                  <img src={gift.banner_image_url} alt="" className="mn-daily-gift__banner-img" />
                ) : (
                  <div className="mn-daily-gift__banner-art" aria-hidden>
                    <GiftBoxIcon golden={isGolden} />
                  </div>
                )}
                <div className="mn-daily-gift__banner-text">
                  <span className="mn-daily-gift__banner-title">
                    {isGolden ? t("Золотой подарок") : t("Ежедневный подарок")}
                  </span>
                  <span className="mn-daily-gift__banner-hint">
                    {isGolden ? t("Редкая награда — нажми, чтобы открыть") : t("Нажми, чтобы открыть")}
                  </span>
                </div>
                <span className="mn-daily-gift__banner-cta">{isGolden ? t("Открыть ✦") : t("Открыть")}</span>
              </div>
            </button>
          ) : null}

          <div className="mn-daily-gift__reveal" aria-hidden={!showReveal}>
            {showRevealContent && opened ? (
              alreadyClaimedToday || localGiftForSub?.status === "applied" ? (
                <div className={`mn-daily-gift__claimed${isGolden ? " mn-daily-gift__claimed--golden" : ""}`}>
                  <PrizeIcon type={opened.type} compact creditMode={openedCreditMode} />
                  <div className="mn-daily-gift__claimed-body">
                    <span className={`mn-daily-gift__badge${isGolden ? " mn-daily-gift__badge--golden" : ""}`}>
                      {isGolden ? t("✦ Золотой подарок") : t("Получено сегодня")}
                    </span>
                    <h3 className="mn-daily-gift__prize-title">
                      {giftDisplayTitle(opened.type, opened.value, lang, t, opened.title, openedCreditMode)}
                    </h3>
                    <p className="mn-daily-gift__prize-desc">
                      {giftDisplayDescription(opened.type, t, opened.description, openedCreditMode)}
                    </p>
                    {promoCode ? (
                      <PromoCodeLine code={promoCode} copied={copied} onCopy={handleCopyPromo} t={t} />
                    ) : null}
                    <DailyGiftResetCountdown nextResetAt={gift.next_reset_at} />
                  </div>
                </div>
              ) : (
                <>
                  {opened.status !== "failed" ? (
                    <span className={`mn-daily-gift__badge${isGolden ? " mn-daily-gift__badge--golden" : ""}`}>
                      {isGolden ? t("✦ Золотой подарок") : t("Получено сегодня")}
                    </span>
                  ) : null}
                  <PrizeIcon type={opened.type} creditMode={openedCreditMode} />
                  <h3 className="mn-daily-gift__prize-title">
                    {opened.status === "failed"
                      ? t("Не удалось получить подарок")
                      : giftDisplayTitle(opened.type, opened.value, lang, t, opened.title, openedCreditMode)}
                  </h3>
                  <p className="mn-daily-gift__prize-desc">
                    {opened.status === "failed"
                      ? failMessage ?? t("Попробуйте позже или обратитесь в поддержку.")
                      : giftDisplayDescription(opened.type, t, opened.description, openedCreditMode)}
                  </p>
                  {promoCode ? (
                    <PromoCodeLine code={promoCode} copied={copied} onCopy={handleCopyPromo} t={t} />
                  ) : null}
                  {failed && gift.can_open ? (
                    <PrimaryButton fullWidth disabled={previewMode || busy} onClick={() => void openGift()}>
                      {t("Попробовать снова")}
                    </PrimaryButton>
                  ) : null}
                  {opened.type === "discount" && opened.status === "applied" ? (
                    <PrimaryButton fullWidth onClick={() => setTab("subscription")}>
                      {t("Перейти к оплате")}
                    </PrimaryButton>
                  ) : null}
                </>
              )
            ) : phase === "opening" ? (
              <DailyGiftUnboxAnimation golden={isGolden} />
            ) : null}
          </div>
        </div>

      <button
        type="button"
        className={`mn-daily-gift__bell${effectiveReminder ? " is-on" : " is-off"}`}
        disabled={previewMode}
        aria-pressed={effectiveReminder === true}
        aria-label={effectiveReminder ? t("Выключить напоминания") : t("Включить напоминания в чат")}
        onClick={() => void toggleReminder()}
      >
        <IconBell off={!effectiveReminder} />
      </button>
    </Card>
  );
}
