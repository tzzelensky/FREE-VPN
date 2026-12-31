import { useState, useEffect, useCallback } from "react";
import type { MySubWebAppController } from "../types";
import type { UserLanguagePreference, UserSettingsDto } from "../../api";
import { updateMySubUserSettings } from "../../api";
import { WEBAPP_ACCENTS, cacheWebAppAccent, webAppAccent, type WebAppAccentId } from "../../webAppAccents";
import { LANGUAGE_OPTIONS, normalizeAppLanguage } from "../../i18n/types";
import { cacheWebAppLanguage, useWebAppI18n } from "../../i18n/webappI18n";
import MySubModalBackdrop from "./MySubModalBackdrop";
import PrimaryButton from "./PrimaryButton";
import SecondaryButton from "./SecondaryButton";
import Badge from "./Badge";

function SettingsAvatar({ url, name }: { url?: string | null; name?: string }) {
  const [broken, setBroken] = useState(false);
  if (url && !broken) {
    return (
      <img
        key={url}
        src={url}
        alt=""
        className="mn-settings-avatar"
        decoding="async"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <div className="mn-settings-avatar mn-settings-avatar--fallback">
      {(name || "U").trim().slice(0, 1).toUpperCase()}
    </div>
  );
}

type Props = {
  open: boolean;
  onClose: () => void;
  ctrl: MySubWebAppController;
};

export default function UserSettingsModal({
  open,
  onClose,
  ctrl,
}: Props) {
  const { data, theme, applyMySubTheme, initData, setData } = ctrl;
  const { t, lang } = useWebAppI18n();
  const [copiedId, setCopiedId] = useState(false);
  const [confirmBroadcastOff, setConfirmBroadcastOff] = useState(false);
  const [saving, setSaving] = useState(false);

  const settings: UserSettingsDto = data?.settings ?? {
    tg_user_id: data?.tg_id ?? 0,
    allow_broadcasts: true,
    notify_expiry: true,
    notify_traffic: true,
    theme: theme === "light" ? "light" : "dark",
    accent: (data?.webapp_accent as UserSettingsDto["accent"]) || "blue",
    language: lang,
  };

  const [localSettings, setLocalSettings] = useState<UserSettingsDto>(settings);

  useEffect(() => {
    if (data?.settings) {
      setLocalSettings(data.settings);
    }
  }, [data?.settings]);

  const savePatch = useCallback(
    async (patch: Partial<Omit<UserSettingsDto, "tg_user_id" | "updated_at">>) => {
      if (!initData || saving) return;
      setSaving(true);
      try {
        const res = await updateMySubUserSettings(initData, patch);
        if (res.ok && res.settings) {
          setLocalSettings(res.settings);
          if (setData) {
            setData((prev) => (prev ? { ...prev, settings: res.settings } : prev));
          }
        }
      } catch {
        /* ignore network errors */
      } finally {
        setSaving(false);
      }
    },
    [initData, saving, setData],
  );

  const handleCopyId = useCallback(() => {
    if (!data?.tg_id) return;
    void navigator.clipboard?.writeText(String(data.tg_id)).then(() => {
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    });
  }, [data?.tg_id]);

  const handleToggleBroadcasts = () => {
    if (localSettings.allow_broadcasts) {
      // User is turning it off -> show confirmation alert
      setConfirmBroadcastOff(true);
    } else {
      // Turning it on
      const next = { ...localSettings, allow_broadcasts: true };
      setLocalSettings(next);
      void savePatch({ allow_broadcasts: true });
    }
  };

  const confirmDisableBroadcasts = () => {
    setConfirmBroadcastOff(false);
    const next = { ...localSettings, allow_broadcasts: false };
    setLocalSettings(next);
    void savePatch({ allow_broadcasts: false });
  };

  const handleToggleExpiry = () => {
    const nextVal = !localSettings.notify_expiry;
    setLocalSettings((prev) => ({ ...prev, notify_expiry: nextVal }));
    void savePatch({ notify_expiry: nextVal });
  };

  const handleToggleTraffic = () => {
    const nextVal = !localSettings.notify_traffic;
    setLocalSettings((prev) => ({ ...prev, notify_traffic: nextVal }));
    void savePatch({ notify_traffic: nextVal });
  };

  const handleSelectAccent = (accentId: WebAppAccentId) => {
    setLocalSettings((prev) => ({ ...prev, accent: accentId }));
    const root = document.documentElement;
    root.setAttribute("data-mn-accent", accentId);
    cacheWebAppAccent(accentId);
    void savePatch({ accent: accentId });
  };

  const handleSelectLanguage = (langId: UserLanguagePreference) => {
    setLocalSettings((prev) => ({ ...prev, language: langId }));
    cacheWebAppLanguage(langId);
    if (setData) {
      setData((prev) =>
        prev
          ? {
              ...prev,
              settings: {
                ...(prev.settings ?? {
                  tg_user_id: prev.tg_id,
                  allow_broadcasts: true,
                  notify_expiry: true,
                  notify_traffic: true,
                }),
                language: langId,
              },
            }
          : prev,
      );
    }
    void savePatch({ language: langId });
  };

  const activeLanguage = normalizeAppLanguage(localSettings.language ?? lang);

  const activeAccent = webAppAccent(localSettings.accent || data?.webapp_accent);

  const activeSub = data?.subscriptions.find((s) => s.stats.subscription_active) || data?.subscriptions[0];

  return (
    <MySubModalBackdrop open={open} theme={theme} onClose={onClose}>
      <div
        className="mn-modal mn-modal--solid mn-settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("Настройки пользователя")}
      >
        <div className="mn-settings-modal__header">
          <div className="mn-settings-modal__title-wrap">
            <h2 className="mn-settings-modal__title">{t("Настройки")}</h2>
            <span className="mn-settings-modal__subtitle">{t("Профиль и приложение")}</span>
          </div>
          <button type="button" className="mn-settings-modal__close" onClick={onClose} aria-label={t("Закрыть")}>
            ×
          </button>
        </div>

        <div className="mn-settings-modal__body">
          {/* Card: User Profile info */}
          <div className="mn-settings-card mn-settings-card--profile">
            <div className="mn-settings-card__profile-head">
              <SettingsAvatar url={data?.avatar_url} name={data?.name} />
              <div className="mn-settings-card__profile-meta">
                <div className="mn-settings-card__name">{data?.name || t("Пользователь")}</div>
                <div className="mn-settings-card__badges">
                  <Badge tone={activeSub?.stats.subscription_active ? "success" : "warning"}>
                    {activeSub?.stats.subscription_active ? t("Подписка активна") : t("Нет активной подписки")}
                  </Badge>
                </div>
              </div>
            </div>

            <div className="mn-settings-id-row">
              <div className="mn-settings-id-info">
                <span className="mn-settings-id-label">Telegram ID</span>
                <span className="mn-settings-id-value">{data?.tg_id || "—"}</span>
              </div>
              <button
                type="button"
                className={`mn-settings-copy-btn ${copiedId ? "is-copied" : ""}`}
                onClick={handleCopyId}
              >
                {copiedId ? t("Скопировано ✓") : t("Копировать")}
              </button>
            </div>
          </div>

          {/* Section: Notifications & Mailings */}
          <div className="mn-settings-section">
            <h3 className="mn-settings-section__title">{t("Рассылки и уведомления")}</h3>
            <div className="mn-settings-card mn-settings-card--switches">
              {/* Broadcasts switch */}
              <div className="mn-settings-switch-row">
                <div className="mn-settings-switch-text">
                  <span className="mn-settings-switch-label">{t("Получать рассылки")}</span>
                  <span className="mn-settings-switch-desc">
                    {t("Оповещения о технических работах, серверах и акциях")}
                  </span>
                </div>
                <label className="mn-switch">
                  <input
                    type="checkbox"
                    checked={localSettings.allow_broadcasts}
                    onChange={handleToggleBroadcasts}
                  />
                  <span className="mn-switch__slider" />
                </label>
              </div>

              {!localSettings.allow_broadcasts && (
                <div className="mn-settings-warning-notice">
                  {t("⚠️ Вы отключили рассылки. Важные сообщения об авариях, техработах и блокировках не будут приходить в Telegram.")}
                </div>
              )}

              {/* Expiry reminder switch */}
              <div className="mn-settings-switch-row">
                <div className="mn-settings-switch-text">
                  <span className="mn-settings-switch-label">{t("Напоминание о подписке")}</span>
                  <span className="mn-settings-switch-desc">{t("Предупреждать за 3 дня и в день окончания")}</span>
                </div>
                <label className="mn-switch">
                  <input
                    type="checkbox"
                    checked={localSettings.notify_expiry}
                    onChange={handleToggleExpiry}
                  />
                  <span className="mn-switch__slider" />
                </label>
              </div>

              {/* Traffic reminder switch */}
              <div className="mn-settings-switch-row">
                <div className="mn-settings-switch-text">
                  <span className="mn-settings-switch-label">{t("Контроль трафика")}</span>
                  <span className="mn-settings-switch-desc">{t("Оповещать при исчерпании лимита гигабайт")}</span>
                </div>
                <label className="mn-switch">
                  <input
                    type="checkbox"
                    checked={localSettings.notify_traffic}
                    onChange={handleToggleTraffic}
                  />
                  <span className="mn-switch__slider" />
                </label>
              </div>
            </div>
          </div>

          {/* Section: Appearance */}
          <div className="mn-settings-section">
            <h3 className="mn-settings-section__title">{t("Внешний вид")}</h3>
            <div className="mn-settings-card">
              <div className="mn-settings-theme-row">
                <span className="mn-settings-row-label">{t("Язык")}</span>
                <div className="mn-settings-theme-toggle">
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`mn-theme-btn ${activeLanguage === opt.id ? "is-active" : ""}`}
                      onClick={() => handleSelectLanguage(opt.id)}
                    >
                      {opt.flag} {opt.nativeLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mn-settings-theme-row">
                <span className="mn-settings-row-label">{t("Тема оформления")}</span>
                <div className="mn-settings-theme-toggle">
                  <button
                    type="button"
                    className={`mn-theme-btn ${theme === "dark" ? "is-active" : ""}`}
                    onClick={() => {
                      applyMySubTheme("dark");
                      void savePatch({ theme: "dark" });
                    }}
                  >
                    {t("🌙 Тёмная")}
                  </button>
                  <button
                    type="button"
                    className={`mn-theme-btn ${theme === "light" ? "is-active" : ""}`}
                    onClick={() => {
                      applyMySubTheme("light");
                      void savePatch({ theme: "light" });
                    }}
                  >
                    {t("☀️ Светлая")}
                  </button>
                </div>
              </div>

              <div className="mn-settings-accent-block">
                <div className="mn-settings-accent-head">
                  <span className="mn-settings-row-label">{t("Акцентный цвет")}</span>
                  <span className="mn-settings-accent-current">{t(activeAccent.label)}</span>
                </div>
                <div className="mn-settings-accent-grid" role="radiogroup" aria-label={t("Акцентный цвет")}>
                  {WEBAPP_ACCENTS.map((acc) => {
                    const isSelected = activeAccent.id === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        className={`mn-accent-tile ${isSelected ? "is-active" : ""}`}
                        onClick={() => handleSelectAccent(acc.id)}
                      >
                        <span
                          className="mn-accent-tile__orb"
                          style={{
                            background: `linear-gradient(135deg, ${acc.from}, ${acc.to})`,
                            boxShadow: isSelected ? `0 0 12px ${acc.from}66` : undefined,
                          }}
                          aria-hidden="true"
                        >
                          {isSelected ? <span className="mn-accent-tile__check">✓</span> : null}
                        </span>
                        <span className="mn-accent-tile__label">{t(acc.label)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Confirmation modal when user attempts to disable broadcasts */}
      {confirmBroadcastOff && (
        <div className="mn-confirm-dialog-overlay" onClick={() => setConfirmBroadcastOff(false)}>
          <div
            className="mn-confirm-dialog"
            onClick={(e) => e.stopPropagation()}
            role="alertdialog"
            aria-modal="true"
          >
            <div className="mn-confirm-dialog__icon">⚠️</div>
            <h3 className="mn-confirm-dialog__title">{t("Отключить рассылки?")}</h3>
            <p className="mn-confirm-dialog__message">
              {t("При отключении вы не будете получать важные сообщения о технических работах, переносах серверов, сбоях и изменениях в работе VPN.")}
            </p>
            <div className="mn-confirm-dialog__actions">
              <PrimaryButton fullWidth onClick={() => setConfirmBroadcastOff(false)}>
                {t("Оставить включёнными")}
              </PrimaryButton>
              <SecondaryButton
                fullWidth
                onClick={confirmDisableBroadcasts}
                style={{ marginTop: "0.5rem", color: "var(--mn-danger, #ef4444)" }}
              >
                {t("Всё равно отключить")}
              </SecondaryButton>
            </div>
          </div>
        </div>
      )}
    </MySubModalBackdrop>
  );
}
