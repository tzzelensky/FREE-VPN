import { useState } from "react";
import Card from "../components/Card";
import PrimaryButton from "../components/PrimaryButton";
import Badge from "../components/Badge";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = { ctrl: MySubWebAppController };

function triggerHaptic() {
  try {
    const tg = (window as unknown as { Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred: (style: string) => void } } } }).Telegram?.WebApp;
    tg?.HapticFeedback?.impactOccurred("light");
  } catch {
    /* ignore */
  }
}

function PaperPlaneIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="mn-gp-icon"
    >
      <path
        d="M21.426 2.574a1.15 1.15 0 0 0-1.18-.266L2.86 9.09a1.12 1.12 0 0 0 .06 2.104l6.29 2.09 2.09 6.29a1.12 1.12 0 0 0 2.104.06l6.782-17.386a1.15 1.15 0 0 0-.26-1.174Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20.9 3.1 9.21 13.28"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TelegramIcon() {
  return <PaperPlaneIcon size={17} />;
}

function CopyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export default function FriendsTabNew({ ctrl }: Props) {
  const { t, dateLocale } = useWebAppI18n();
  const { data, copySubscription, shareReferralInTelegram } = ctrl;
  const [copied, setCopied] = useState(false);

  const ref = data.referral;
  if (!ref?.enabled) {
    return (
      <Card>
        <p className="mn-empty">{t("Реферальная программа временно отключена.")}</p>
      </Card>
    );
  }

  const rewardDays = (ref as { inviter_reward_days?: number })?.inviter_reward_days ?? ref?.invited_friends?.[0]?.reward_days ?? 0;
  const inviteeDiscount = (ref as { invited_discount_percent?: number })?.invited_discount_percent;

  const totalInvited = ref?.invited_friends?.length ?? 0;
  const claimedFriends = (ref?.invited_friends ?? []).filter((f) => f.status === "claimed");
  const claimedCount = claimedFriends.length;
  const totalDaysEarned = claimedFriends.reduce((sum, f) => sum + (Number(f.reward_days) || rewardDays), 0);
  const pendingCount = totalInvited - claimedCount;

  return (
    <div className="mn-friends">
      {/* 1. Refined Editorial Hero Card */}
      <div className="mn-friends-editorial-hero">
        <div className="mn-friends-kicker">
          <span className="mn-friends-kicker__dot" />
          <span>{t("Реферальная программа")}</span>
        </div>
        <h2 className="mn-friends-title">{t("Свободный интернет для ваших близких")}</h2>
        <p className="mn-friends-lead">
          {t("Делитесь персональной ссылкой. При первой оплате подписки другом вы оба получаете бонус.")}
        </p>

        {(rewardDays > 0 || inviteeDiscount) && (
          <div className="mn-friends-offer-row">
            {rewardDays > 0 && (
              <div className="mn-friends-offer-pill">
                <span className="mn-friends-offer-pill__label">{t("Вам")}</span>
                <strong className="mn-friends-offer-pill__val">+{rewardDays} {t("дн.")}</strong>
              </div>
            )}
            {inviteeDiscount ? (
              <div className="mn-friends-offer-pill">
                <span className="mn-friends-offer-pill__label">{t("Другу")}</span>
                <strong className="mn-friends-offer-pill__val">{t("Скидка {percent}%", { percent: inviteeDiscount })}</strong>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* 2. Refined Metrics Strip */}
      <div className="mn-friends-metrics">
        <div className="mn-friends-metric-item">
          <span className="mn-friends-metric-val">{totalInvited}</span>
          <span className="mn-friends-metric-label">{t("Приглашено")}</span>
        </div>
        <div className="mn-friends-metric-divider" />
        <div className="mn-friends-metric-item">
          <span className="mn-friends-metric-val">{totalDaysEarned > 0 ? `+${totalDaysEarned}` : "0"}</span>
          <span className="mn-friends-metric-label">{t("Дней бонуса")}</span>
        </div>
        <div className="mn-friends-metric-divider" />
        <div className="mn-friends-metric-item">
          <span className="mn-friends-metric-val">{pendingCount}</span>
          <span className="mn-friends-metric-label">{t("В ожидании")}</span>
        </div>
      </div>

      {/* 3. Link & Sharing Box */}
      <Card className="mn-friends-share-card">
        <span className="mn-card-title">{t("Ваша реферальная ссылка")}</span>
        <div className="mn-friends-link-box">
          <span className="mn-friends-link-text">{ref.invite_link || t("Ссылка генерируется...")}</span>
          <button
            type="button"
            className="mn-friends-copy-btn"
            disabled={!ref.invite_link}
            onClick={() => {
              if (!ref.invite_link) return;
              triggerHaptic();
              void copySubscription(ref.invite_link);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            aria-label={t("Скопировать ссылку")}
          >
            {copied ? (
              <>
                <CheckIcon />
                <span>{t("Скопировано")}</span>
              </>
            ) : (
              <>
                <CopyIcon />
                <span>{t("Копировать")}</span>
              </>
            )}
          </button>
        </div>

        <div className="mn-friends-actions">
          <PrimaryButton
            fullWidth
            disabled={!ref.invite_link}
            onClick={() => {
              triggerHaptic();
              shareReferralInTelegram();
            }}
          >
            <TelegramIcon />
            <span>{t("Отправить в Telegram")}</span>
          </PrimaryButton>
        </div>
      </Card>

      {/* 4. 3-Step Process */}
      <Card className="mn-friends-steps-card">
        <span className="mn-card-title">{t("Как это работает")}</span>
        <div className="mn-friends-steps">
          <div className="mn-friends-step">
            <span className="mn-friends-step__num">01</span>
            <div className="mn-friends-step__content">
              <strong>{t("Отправьте ссылку")}</strong>
              <p>{t("Перешлите персональную ссылку другу или поделитесь ею в соцсетях.")}</p>
            </div>
          </div>
          <div className="mn-friends-step">
            <span className="mn-friends-step__num">02</span>
            <div className="mn-friends-step__content">
              <strong>{t("Друг подключается")}</strong>
              <p>
                {inviteeDiscount
                  ? t("Друг переходит по ссылке и оплачивает любой тариф со скидкой {percent}%.", { percent: inviteeDiscount })
                  : t("Друг переходит по ссылке и оплачивает любой тариф.")}
              </p>
            </div>
          </div>
          <div className="mn-friends-step">
            <span className="mn-friends-step__num">03</span>
            <div className="mn-friends-step__content">
              <strong>{t("Бонус начисляется")}</strong>
              <p>{t("Дни автоматически прибавляются к вашей активной подписке.")}</p>
            </div>
          </div>
        </div>
      </Card>

      {/* 5. Friends List */}
      <Card className="mn-friends-list-card">
        <div className="mn-friends-list-header">
          <span className="mn-card-title">{t("Приглашённые друзья")}</span>
          <span className="mn-friends-count">{totalInvited}</span>
        </div>

        {ref.invited_friends.length === 0 ? (
          <div className="mn-friends-empty">
            <div className="mn-friends-empty__icon">
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <line x1="19" y1="8" x2="19" y2="14" />
                <line x1="22" y1="11" x2="16" y2="11" />
              </svg>
            </div>
            <p className="mn-friends-empty__title">{t("Вы пока никого не пригласили")}</p>
            <p className="mn-friends-empty__desc">
              {t("Поделитесь ссылкой с первым другом, чтобы получить бонусные дни на вашу подписку.")}
            </p>
          </div>
        ) : (
          <div className="mn-stack">
            {ref.invited_friends.map((f, idx) => {
              const initial = (f.name || "?").trim().charAt(0).toUpperCase();
              const isClaimed = f.status === "claimed";
              const days = Number(f.reward_days) || rewardDays;
              return (
                <div key={`${f.tg_user_id}-${idx}`} className="mn-friend-row">
                  <div className="mn-friend-avatar">{initial}</div>
                  <div className="mn-friend-info">
                    <strong className="mn-friend-name">{f.name || t("Пользователь #{id}", { id: f.tg_user_id })}</strong>
                    <span className="mn-friend-date">
                      {new Date(f.created_at).toLocaleDateString(dateLocale, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  </div>
                  <Badge tone={isClaimed ? "success" : "muted"}>
                    {isClaimed ? `+${days} ${t("дн.")}` : t("Ожидает")}
                  </Badge>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
