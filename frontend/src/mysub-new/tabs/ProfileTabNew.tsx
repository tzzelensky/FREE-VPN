import MySubProfileStats from "../../components/MySubProfileStats";
import { subscriptionProfileHeading } from "../../subscriptionLabel";
import Card from "../components/Card";
import PrimaryButton from "../components/PrimaryButton";
import SecondaryButton from "../components/SecondaryButton";
import { restartOnboarding } from "../components/WebAppOnboarding";
import { getVisibleSubscriptions, isExpiredTestSubscription } from "../subscriptionVisibility";
import type { MySubWebAppController, MySubTheme } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = { ctrl: MySubWebAppController };

export default function ProfileTabNew({ ctrl }: Props) {
  const { t } = useWebAppI18n();
  const {
    data,
    profileSub,
    pickedSubId,
    setPickedSubId,
    setShowInstruction,
    copySubscription,
    theme,
    applyMySubTheme,
    setTab,
  } = ctrl;

  const visibleSubscriptions = getVisibleSubscriptions(data.subscriptions);
  const sub =
    profileSub && !isExpiredTestSubscription(profileSub)
      ? profileSub
      : visibleSubscriptions[0];

  return (
    <>
      <div className="mn-profile-grid">
        {sub ? (
          <Card className="mn-profile-stats">
            <h3 className="mn-card-title">{subscriptionProfileHeading(sub, data.plans)}</h3>
            {visibleSubscriptions.length > 1 ? (
              <select
                className="mn-select"
                value={pickedSubId > 0 ? String(pickedSubId) : String(sub.id)}
                onChange={(e) => setPickedSubId(Number(e.target.value) || 0)}
                style={{ marginBottom: "0.65rem" }}
              >
                {visibleSubscriptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {subscriptionProfileHeading(s, data.plans)}
                    {s.stats.subscription_active ? ` · ${t("активна")}` : ""}
                  </option>
                ))}
              </select>
            ) : null}
            <MySubProfileStats
              subscription={sub}
              whitelist={data.whitelist}
              subscriptionTitle={subscriptionProfileHeading(sub, data.plans)}
            />
            <div style={{ marginTop: "0.65rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              <PrimaryButton fullWidth onClick={() => void copySubscription(sub.subscription_url)}>
                {t("Скопировать ссылку")}
              </PrimaryButton>
              <SecondaryButton fullWidth onClick={() => setShowInstruction(true)}>
                {t("Инструкция")}
              </SecondaryButton>
            </div>
          </Card>
        ) : (
          <Card className="mn-profile-stats">
            <p className="mn-empty">{t("Подписок пока нет.")}</p>
          </Card>
        )}

        <Card className="mn-profile-theme">
          <h3 className="mn-card-title">{t("Оформление")}</h3>
          <div className="mn-segment">
            {(["light", "dark"] as MySubTheme[]).map((tm) => (
              <button key={tm} type="button" className={theme === tm ? "is-active" : ""} onClick={() => applyMySubTheme(tm)}>
                {tm === "light" ? t("Светлая") : t("Тёмная")}
              </button>
            ))}
          </div>
        </Card>
      </div>

      <SecondaryButton fullWidth onClick={() => restartOnboarding(data.tg_id)}>
        {t("Пройти обучение заново")}
      </SecondaryButton>

      {data.support_appeals?.enabled ? (
        <SecondaryButton
          fullWidth
          className="mn-support-btn"
          onClick={() => setTab("support")}
        >
          {t("Сообщить о проблеме")}
        </SecondaryButton>
      ) : null}
    </>
  );
}
