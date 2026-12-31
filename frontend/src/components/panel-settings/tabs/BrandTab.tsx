import { useEffect, useState, type RefObject } from "react";
import {
  DEFAULT_WHITELIST_OFFER,
  DEFAULT_WHITELIST_OFFER_TEXT,
  type PanelSettings,
} from "../../../panelSettingsTypes";
import { PANEL_HINTS } from "../../../panelSettingsHints";
import {
  settingDomId,
  type SettingsCollapsibleCard,
} from "../../../panelSettingsSearchCatalog";
import { FieldLabel } from "../../SettingHint";
import SettingsToggleRow from "../../SettingsToggleRow";
import SettingsCard from "../SettingsCard";
import { useSettingsSearchHighlight } from "../useSettingsSearchHighlight";
import type { PatchDraft } from "../types";
import { useAdminI18n } from "../../../i18n/adminI18n";

export default function BrandTab({
  draft,
  patchDraft,
  busy,
  avatarDisplaySrc,
  avatarInputRef,
  onOpenAvatarCrop,
  onAvatarFile,
  onDeleteAvatar,
  focusSettingId = null,
  focusCard = null,
}: {
  draft: PanelSettings;
  patchDraft: PatchDraft;
  busy: boolean;
  avatarDisplaySrc: string | null;
  avatarInputRef: RefObject<HTMLInputElement | null>;
  onOpenAvatarCrop: () => void;
  onAvatarFile: (file: File | null) => void;
  onDeleteAvatar: () => void;
  focusSettingId?: string | null;
  focusCard?: SettingsCollapsibleCard | null;
}) {
  const { t } = useAdminI18n();
  const [identityOpen, setIdentityOpen] = useState(true);
  const [subscriptionOpen, setSubscriptionOpen] = useState(false);

  useEffect(() => {
    if (focusCard === "identity") setIdentityOpen(true);
    if (focusCard === "subscription") setSubscriptionOpen(true);
    if (focusSettingId === "tab-brand" || focusSettingId === "panel-settings") {
      setIdentityOpen(true);
    }
  }, [focusCard, focusSettingId]);

  useSettingsSearchHighlight(focusSettingId);

  const panelInitials = draft.panel.title?.trim()
    ? draft.panel.title.trim().slice(0, 2).toUpperCase()
    : "VP";

  return (
    <div
      className="panel-settings-tab-content panel-settings-tab-content--animate"
      id={
        focusSettingId === "tab-brand" || focusSettingId === "panel-settings"
          ? settingDomId(focusSettingId)
          : undefined
      }
    >
      {/* Apple ID Style Profile Card */}
      <div className="profile-apple-card" id={settingDomId("avatar")}>
        <div className="apple-avatar-wrap">
          <button
            type="button"
            className="apple-avatar"
            disabled={busy}
            title={avatarDisplaySrc ? t("Кадрировать аватар") : t("Загрузить фото")}
            aria-label={t("Аватар панели")}
            onClick={avatarDisplaySrc ? onOpenAvatarCrop : () => avatarInputRef.current?.click()}
          >
            {avatarDisplaySrc ? (
              <img src={avatarDisplaySrc} alt="" className="apple-avatar-img" />
            ) : (
              <span>{panelInitials}</span>
            )}
          </button>
        </div>

        <div className="profile-info">
          <h3>{draft.panel.title || t("Панель управления")}</h3>
          <span>{draft.panel.subtitle || t("Админ-панель VPN")}</span>
        </div>

        <div className="apple-actions-group">
          <input
            ref={avatarInputRef as RefObject<HTMLInputElement>}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="panel-avatar-file-input"
            style={{ display: "none" }}
            onChange={(e) => {
              onAvatarFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="btn-apple-pill"
            disabled={busy}
            onClick={() => avatarInputRef.current?.click()}
          >
            {avatarDisplaySrc ? t("Сменить фото") : t("Загрузить фото")}
          </button>
          {avatarDisplaySrc ? (
            <button
              type="button"
              className="btn-apple-pill"
              disabled={busy}
              onClick={onOpenAvatarCrop}
            >
              {t("Кадрировать")}
            </button>
          ) : null}
          {avatarDisplaySrc ? (
            <button
              type="button"
              className="btn-apple-pill btn-apple-pill--danger"
              disabled={busy}
              onClick={onDeleteAvatar}
            >
              {t("Удалить")}
            </button>
          ) : null}
        </div>
      </div>

      <SettingsCard
        title={t("Идентичность")}
        sub={t("Название, описания и тексты в панели и боте")}
        collapsible
        open={identityOpen}
        onToggle={() => setIdentityOpen((v) => !v)}
      >
        <div className="form-field" id={settingDomId("panelTitle")}>
          <FieldLabel label="Название панели" hint={PANEL_HINTS.panelTitle} />
          <input
            className="apple-input-text"
            value={draft.panel.title}
            onChange={(e) =>
              patchDraft((d) => ({ ...d, panel: { ...d.panel, title: e.target.value } }))
            }
          />
        </div>
        <div className="form-field" id={settingDomId("panelSubtitle")}>
          <FieldLabel label="Подпись / описание" hint={PANEL_HINTS.panelSubtitle} />
          <input
            className="apple-input-text"
            value={draft.panel.subtitle}
            onChange={(e) =>
              patchDraft((d) => ({ ...d, panel: { ...d.panel, subtitle: e.target.value } }))
            }
          />
        </div>
        <div className="form-field" id={settingDomId("brandName")}>
          <FieldLabel label="Название бренда для сообщений" hint={PANEL_HINTS.brandName} />
          <input
            className="apple-input-text"
            value={draft.panel.brandName}
            onChange={(e) =>
              patchDraft((d) => ({ ...d, panel: { ...d.panel, brandName: e.target.value } }))
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard
        title={t("Подписка и обслуживание")}
        sub={t("Баннеры и предложение белых списков")}
        collapsible
        open={subscriptionOpen}
        onToggle={() => setSubscriptionOpen((v) => !v)}
      >
        <div className="panel-subscription-text-block">
          <div className="settings-toggle-list">
            <SettingsToggleRow
              settingId="subscriptionBanner"
              label="Текст подписки"
              hint={PANEL_HINTS.subscriptionBanner}
              on={draft.panel.subscriptionBanner?.enabled ?? false}
              onToggle={() =>
                patchDraft((d) => ({
                  ...d,
                  panel: {
                    ...d.panel,
                    subscriptionBanner: {
                      ...(d.panel.subscriptionBanner ?? {
                        enabled: false,
                        text: "",
                        whitelistText: "",
                        telegramUrl: "",
                        telegramLinkText: "тех. поддержку",
                      }),
                      enabled: !(d.panel.subscriptionBanner?.enabled ?? false),
                    },
                  },
                }))
              }
            />
          </div>
          {draft.panel.subscriptionBanner?.enabled ? (
            <div className="panel-subscription-text-fields">
              <div className="form-field" id={settingDomId("subscriptionBannerText")}>
                <FieldLabel
                  label="Текст в Happ / подписке"
                  hint={PANEL_HINTS.subscriptionBannerText}
                />
                <textarea
                  className="comms-textarea apple-input-text"
                  rows={4}
                  placeholder={t(
                    "Нет подключения к интернету? Обновите подписку 🔄\n🪄 = Подключение к RU сайтам без VPN",
                  )}
                  value={draft.panel.subscriptionBanner.text}
                  onChange={(e) =>
                    patchDraft((d) => ({
                      ...d,
                      panel: {
                        ...d.panel,
                        subscriptionBanner: { ...d.panel.subscriptionBanner, text: e.target.value },
                      },
                    }))
                  }
                />
              </div>
              <div className="form-field" id={settingDomId("subscriptionBannerWhitelistText")}>
                <FieldLabel
                  label="Текст для белых списков (Happ)"
                  hint={PANEL_HINTS.subscriptionBannerWhitelistText}
                />
                <textarea
                  className="comms-textarea apple-input-text"
                  rows={3}
                  placeholder={t("🪄 Белые списки подключены — обновите подписку 🔄")}
                  value={draft.panel.subscriptionBanner.whitelistText ?? ""}
                  onChange={(e) =>
                    patchDraft((d) => ({
                      ...d,
                      panel: {
                        ...d.panel,
                        subscriptionBanner: {
                          ...d.panel.subscriptionBanner,
                          whitelistText: e.target.value,
                        },
                      },
                    }))
                  }
                />
              </div>
              <div className="panel-settings-grid-2">
                <div className="form-field" id={settingDomId("subscriptionBannerTelegram")}>
                  <FieldLabel
                    label="Ссылка Telegram"
                    hint={PANEL_HINTS.subscriptionBannerTelegram}
                  />
                  <input
                    className="apple-input-text"
                    value={draft.panel.subscriptionBanner.telegramUrl}
                    placeholder={t("https://t.me/… или @username")}
                    onChange={(e) =>
                      patchDraft((d) => ({
                        ...d,
                        panel: {
                          ...d.panel,
                          subscriptionBanner: {
                            ...d.panel.subscriptionBanner,
                            telegramUrl: e.target.value,
                          },
                        },
                      }))
                    }
                  />
                </div>
                <div className="form-field" id={settingDomId("subscriptionBannerLinkText")}>
                  <FieldLabel label="Текст ссылки" hint={PANEL_HINTS.subscriptionBannerLinkText} />
                  <input
                    className="apple-input-text"
                    value={draft.panel.subscriptionBanner.telegramLinkText}
                    placeholder="тех. поддержку"
                    onChange={(e) =>
                      patchDraft((d) => ({
                        ...d,
                        panel: {
                          ...d.panel,
                          subscriptionBanner: {
                            ...d.panel.subscriptionBanner,
                            telegramLinkText: e.target.value,
                          },
                        },
                      }))
                    }
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="panel-subscription-text-block">
          <div className="settings-toggle-list">
            <SettingsToggleRow
              settingId="whitelistOffer"
              label="Предложение белых списков"
              hint={PANEL_HINTS.whitelistOffer}
              on={draft.panel.whitelistOffer?.enabled ?? false}
              onToggle={() =>
                patchDraft((d) => ({
                  ...d,
                  panel: {
                    ...d.panel,
                    whitelistOffer: {
                      ...(d.panel.whitelistOffer ?? DEFAULT_WHITELIST_OFFER),
                      enabled: !(d.panel.whitelistOffer?.enabled ?? false),
                    },
                  },
                }))
              }
            />
          </div>
          {draft.panel.whitelistOffer?.enabled ? (
            <div className="panel-subscription-text-fields">
              <div className="form-field" id={settingDomId("whitelistOfferText")}>
                <FieldLabel
                  label="Текст предложения"
                  hint={PANEL_HINTS.whitelistOfferText}
                />
                <textarea
                  className="comms-textarea apple-input-text"
                  rows={2}
                  placeholder={DEFAULT_WHITELIST_OFFER_TEXT}
                  value={draft.panel.whitelistOffer.text ?? DEFAULT_WHITELIST_OFFER_TEXT}
                  onChange={(e) =>
                    patchDraft((d) => ({
                      ...d,
                      panel: {
                        ...d.panel,
                        whitelistOffer: {
                          ...(d.panel.whitelistOffer ?? DEFAULT_WHITELIST_OFFER),
                          text: e.target.value,
                        },
                      },
                    }))
                  }
                />
              </div>
            </div>
          ) : null}
        </div>
      </SettingsCard>
    </div>
  );
}
