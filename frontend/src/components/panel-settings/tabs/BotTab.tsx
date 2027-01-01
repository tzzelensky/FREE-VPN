import { useEffect, useState } from "react";
import type { PanelSettings, TelegramButtonColors } from "../../../panelSettingsTypes";
import type { PanelSettingsResponse } from "../../../panelSettingsTypes";
import { PANEL_HINTS } from "../../../panelSettingsHints";
import {
  settingDomId,
  type SettingsCollapsibleCard,
} from "../../../panelSettingsSearchCatalog";
import { FieldLabel } from "../../SettingHint";
import SettingsToggleRow from "../../SettingsToggleRow";
import SettingsCard from "../SettingsCard";
import { useSettingsSearchHighlight } from "../useSettingsSearchHighlight";
import type { MsgState, PatchDraft } from "../types";
import { useAdminI18n } from "../../../i18n/adminI18n";
import { loadSupportAppeals, saveSupportAppealsConfig, type SupportAppealsConfigDto } from "../../../api";

const BUTTON_COLOR_KEYS: Array<[keyof TelegramButtonColors, string]> = [
  ["menuHome", "« В меню"],
  ["menuSubscription", "Подписка"],
  ["menuPay", "Оплата подписки"],
  ["menuBuyGb", "Докупить ГБ"],
  ["menuBuyDevice", "Устройства"],
  ["deleteSubscription", "Удалить подписку"],
  ["createNewSubscription", "Создать новую подписку"],
  ["pickSubscription", "Выбор готовой подписки"],
  ["applyPromo", "Применить промокод"],
  ["buyWhitelist", "Купить белые списки"],
  ["sendAppeal", "Отправить обращение"],
  ["askAi", "Спросить AI"],
  ["inviteFriend", "Пригласить друга"],
];

export default function BotTab({
  draft,
  patchDraft,
  telegram,
  busy,
  botTokenEdit,
  setBotTokenEdit,
  showToken,
  revealedToken,
  tokenRevealBusy,
  onToggleShowToken,
  setDirty,
  setMsg,
  botTest,
  onTestBot,
  onTestMessage,
  focusSettingId = null,
  focusCard = null,
}: {
  draft: PanelSettings;
  patchDraft: PatchDraft;
  telegram: PanelSettingsResponse["telegram"] | null;
  busy: boolean;
  botTokenEdit: string;
  setBotTokenEdit: (v: string) => void;
  showToken: boolean;
  revealedToken: string | null;
  tokenRevealBusy: boolean;
  onToggleShowToken: () => void;
  setDirty: (v: boolean) => void;
  setMsg: (m: MsgState) => void;
  botTest: { type: "ok" | "err"; text: string } | null;
  onTestBot: () => void;
  onTestMessage: () => void;
  focusSettingId?: string | null;
  focusCard?: SettingsCollapsibleCard | null;
}) {
  const { t } = useAdminI18n();
  const [colorsOpen, setColorsOpen] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [appealsCfg, setAppealsCfg] = useState<SupportAppealsConfigDto | null>(null);
  const [appealsBusy, setAppealsBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void loadSupportAppeals()
      .then((r) => {
        if (active) setAppealsCfg(r.config);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (focusCard === "colors") setColorsOpen(true);
  }, [focusCard]);

  useSettingsSearchHighlight(focusSettingId);

  function flashCopied(which: "token") {
    if (which === "token") {
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 1600);
    }
  }

  return (
    <div
      className="panel-settings-tab-content panel-settings-tab-content--animate"
      id={focusSettingId === "tab-bot" ? settingDomId("tab-bot") : undefined}
    >
      <SettingsCard title="Telegram Mini App">
        {telegram?.webAppUrl ? (
          <a style={{ overflowWrap: "anywhere" }} href={telegram.webAppUrl} target="_blank" rel="noreferrer">
            {telegram.webAppUrl}
          </a>
        ) : (
          <div role="status" style={{ color: "var(--warning, #e8aa45)" }}>
            {t("Нужен публичный HTTPS. Настройте адрес через sudo free-vpn → 4 или задайте TELEGRAM_WEBAPP_URL.")}
          </div>
        )}
      </SettingsCard>
      <SettingsCard title={t("Доступ")} sub={t("Токен бота, Gemini и админы")}>
        <div className="form-field" id={settingDomId("botToken")}>
          <FieldLabel label="Telegram Bot Token" hint={PANEL_HINTS.botToken} />
          <div className="panel-token-row">
            <input
              type={showToken || !telegram?.botTokenConfigured ? "text" : "password"}
              value={
                botTokenEdit
                  ? botTokenEdit
                  : telegram?.botTokenConfigured
                    ? showToken
                      ? (revealedToken ?? "")
                      : "••••••••••••••••"
                    : ""
              }
              placeholder={
                telegram?.botTokenConfigured
                  ? t("Оставьте пустым, чтобы не менять")
                  : t("Введите новый токен")
              }
              onChange={(e) => {
                setBotTokenEdit(e.target.value);
                setDirty(true);
              }}
            />
            <button
              type="button"
              className="ghost"
              disabled={(!telegram?.botTokenConfigured && !botTokenEdit) || tokenRevealBusy}
              onClick={onToggleShowToken}
            >
              {tokenRevealBusy ? "…" : showToken ? t("Скрыть") : t("Показать")}
            </button>
            <button
              type="button"
              className={`ghost${copiedToken ? " is-copied" : ""}`}
              title={copiedToken ? t("Скопировано") : t("Копировать")}
              onClick={() => {
                const toCopy = botTokenEdit.trim() || (showToken ? (revealedToken ?? "").trim() : "");
                if (!toCopy) {
                  setMsg({ type: "err", text: t("Нажмите «Показать», чтобы скопировать токен, или введите новый.") });
                  return;
                }
                void navigator.clipboard.writeText(toCopy).then(
                  () => flashCopied("token"),
                  () => setMsg({ type: "err", text: t("Не удалось скопировать.") }),
                );
              }}
            >
              {copiedToken ? t("Скопировано") : t("Копировать")}
            </button>
          </div>
        </div>

        <div className="form-field" id={settingDomId("adminIds")}>
          <FieldLabel label="Telegram Admin ID" hint={PANEL_HINTS.adminIds} />
          <input
            value={draft.telegram.adminIds.join(", ")}
            onChange={(e) => {
              const ids = e.target.value
                .split(/[,;\s]+/)
                .map((x) => Math.floor(Number(x)))
                .filter((n) => Number.isFinite(n) && n > 0);
              patchDraft((d) => ({ ...d, telegram: { ...d.telegram, adminIds: ids } }));
            }}
            placeholder={t("например 123456789")}
          />
        </div>

        <div className="form-field" id={settingDomId("geminiSshHost")}>
          <FieldLabel label="SSH-узел для Gemini" hint={PANEL_HINTS.geminiSshHost} />
          <input
            value={draft.telegram.geminiSshHost ?? ""}
            onChange={(e) =>
              patchDraft((d) => ({ ...d, telegram: { ...d.telegram, geminiSshHost: e.target.value } }))
            }
            placeholder={t("IP/хост сервера из панели (по умолчанию GEMINI_SSH_HOST)")}
            autoComplete="off"
          />
        </div>

        <div className="panel-settings-actions">
          <button type="button" className="ghost" disabled={busy} onClick={onTestBot}>
            {t("Проверить бота")}
          </button>
          <button type="button" className="ghost" disabled={busy} onClick={onTestMessage}>
            {t("Тестовое сообщение")}
          </button>
        </div>
        {botTest ? (
          <div className={`panel-settings-status flash ${botTest.type}`} role="status">
            {botTest.type === "ok" ? "✓ " : ""}
            {botTest.text}
          </div>
        ) : null}
      </SettingsCard>

      <SettingsCard title={t("Уведомления")} sub={t("2FA и меню админа")}>
        <div className="settings-toggle-list">
          <SettingsToggleRow
            settingId="login2faEnabled"
            label="Двухфакторная аутентификация"
            hint={PANEL_HINTS.login2faEnabled}
            on={draft.telegram.login2faEnabled === true}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                telegram: {
                  ...d.telegram,
                  login2faEnabled: d.telegram.login2faEnabled !== true,
                },
              }))
            }
          />
          <SettingsToggleRow
            settingId="supportAppealsEnabled"
            label="Прием обращений в поддержку"
            hint="Включает возможность для пользователей отправлять обращения администратору из бота и приложения."
            on={appealsCfg?.enabled ?? false}
            onToggle={() => {
              if (!appealsCfg || busy || appealsBusy) return;
              const next = { ...appealsCfg, enabled: !appealsCfg.enabled };
              setAppealsBusy(true);
              setAppealsCfg(next);
              void saveSupportAppealsConfig(next)
                .then((saved) => {
                  setAppealsCfg(saved);
                  setMsg({ type: "ok", text: t("Настройки сохранены.") });
                })
                .catch((e) => {
                  setAppealsCfg(appealsCfg);
                  setMsg({ type: "err", text: String(e) });
                })
                .finally(() => setAppealsBusy(false));
            }}
          />
        </div>
      </SettingsCard>

      <SettingsCard
        title={t("Цвета кнопок")}
        sub={t("Стили Telegram Bot API")}
        collapsible
        open={colorsOpen}
        onToggle={() => setColorsOpen((v) => !v)}
      >
        <div id={settingDomId("telegramButtonColors")}>
          <p className="field-hint">{t(PANEL_HINTS.telegramButtonColors)}</p>
          <div className="panel-tg-button-colors panel-tg-button-colors--styles">
            {BUTTON_COLOR_KEYS.map(([key, label]) => {
              const style = (draft.telegram.buttonColors?.[key] as "primary" | "success" | "danger") || "primary";
              const translatedLabel = t(label);
              return (
                <div key={key} className="panel-tg-style-row">
                  <span className={`panel-tg-style-preview panel-tg-style-preview--${style}`}>{translatedLabel}</span>
                  <div className="panel-tg-style-chips" role="group" aria-label={t("Стиль: {label}", { label: translatedLabel })}>
                    {(
                      [
                        ["primary", "Синий"],
                        ["success", "Зелёный"],
                        ["danger", "Красный"],
                      ] as const
                    ).map(([value, chipLabel]) => {
                      const translatedChip = t(chipLabel);
                      return (
                        <button
                          key={value}
                          type="button"
                          className={`panel-tg-style-chip panel-tg-style-chip--${value}${
                            style === value ? " is-active" : ""
                          }`}
                          aria-pressed={style === value}
                          title={translatedChip}
                          onClick={() =>
                            patchDraft((d) => ({
                              ...d,
                              telegram: {
                                ...d.telegram,
                                buttonColors: { ...d.telegram.buttonColors, [key]: value },
                              },
                            }))
                          }
                        >
                          {translatedChip}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}
