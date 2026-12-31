import type { PanelSettings } from "../../../panelSettingsTypes";
import { PANEL_HINTS } from "../../../panelSettingsHints";
import { settingDomId } from "../../../panelSettingsSearchCatalog";
import { normalizeWebAppAccent, webAppAccent, WEBAPP_ACCENTS } from "../../../webAppAccents";
import { FieldLabel, SettingHint } from "../../SettingHint";
import SettingsToggleRow from "../../SettingsToggleRow";
import SettingsCard from "../SettingsCard";
import { useSettingsSearchHighlight } from "../useSettingsSearchHighlight";
import type { PatchDraft } from "../types";
import { DEFAULT_TIMEZONE } from "../../../lib/timezone";
import { useAdminI18n } from "../../../i18n/adminI18n";

const TIMEZONE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "Pacific/Midway", label: "(UTC-11:00) Мидуэй" },
  { value: "Pacific/Honolulu", label: "(UTC-10:00) Гонолулу, Гавайи" },
  { value: "America/Anchorage", label: "(UTC-09:00) Анкоридж, Аляска" },
  { value: "America/Los_Angeles", label: "(UTC-08:00) Лос-Анджелес, Сан-Франциско" },
  { value: "America/Denver", label: "(UTC-07:00) Денвер, Финикс" },
  { value: "America/Chicago", label: "(UTC-06:00) Чикаго, Даллас" },
  { value: "America/New_York", label: "(UTC-05:00) Нью-Йорк, Майами" },
  { value: "America/Santiago", label: "(UTC-04:00) Сантьяго, Ла-Пас" },
  { value: "America/Sao_Paulo", label: "(UTC-03:00) Сан-Паулу, Буэнос-Айрес" },
  { value: "Atlantic/South_Georgia", label: "(UTC-02:00) Южная Георгия" },
  { value: "Atlantic/Azores", label: "(UTC-01:00) Азорские о-ва, Кабо-Верде" },
  { value: "UTC", label: "(UTC±00:00) Лондон, Лиссабон, Дублин (UTC)" },
  { value: "Europe/Berlin", label: "(UTC+01:00) Берлин, Париж, Рим, Варшава" },
  { value: "Europe/Kyiv", label: "(UTC+02:00) Калининград, Киев, Рига, Вильнюс, Афины" },
  { value: "Europe/Moscow", label: "(UTC+03:00) Москва, Санкт-Петербург, Минск, Стамбул" },
  { value: "Asia/Dubai", label: "(UTC+04:00) Дубай, Баку, Тбилиси, Ереван, Самара" },
  { value: "Asia/Yekaterinburg", label: "(UTC+05:00) Екатеринбург, Ташкент" },
  { value: "Asia/Almaty", label: "(UTC+06:00) Алматы, Астана, Омск, Бишкек" },
  { value: "Asia/Krasnoyarsk", label: "(UTC+07:00) Красноярск, Новосибирск, Бангкок" },
  { value: "Asia/Irkutsk", label: "(UTC+08:00) Иркутск, Пекин, Сингапур" },
  { value: "Asia/Yakutsk", label: "(UTC+09:00) Якутск, Токио, Сеул" },
  { value: "Asia/Vladivostok", label: "(UTC+10:00) Владивосток, Хабаровск, Сидней" },
  { value: "Asia/Magadan", label: "(UTC+11:00) Магадан, Сахалин" },
  { value: "Asia/Kamchatka", label: "(UTC+12:00) Камчатка, Окленд, Фиджи" },
];

export default function AppearanceTab({
  draft,
  patchDraft,
  focusSettingId = null,
}: {
  draft: PanelSettings;
  patchDraft: PatchDraft;
  focusSettingId?: string | null;
}) {
  useSettingsSearchHighlight(focusSettingId);
  const { t } = useAdminI18n();

  return (
    <div
      className="panel-settings-tab-content panel-settings-tab-content--animate"
      id={focusSettingId === "tab-appearance" ? settingDomId("tab-appearance") : undefined}
    >
      <SettingsCard title={t("Тема и акцент")}>
        <div className="panel-settings-grid-2">
          <div className="form-field" id={settingDomId("theme")}>
            <FieldLabel label={t("Тема")} hint={t(PANEL_HINTS.theme)} />
            <select
              value={draft.ui.theme}
              onChange={(e) =>
                patchDraft((d) => ({
                  ...d,
                  ui: { ...d.ui, theme: e.target.value as PanelSettings["ui"]["theme"] },
                }))
              }
            >
              <option value="system">{t("Системная")}</option>
              <option value="light">{t("Светлая")}</option>
              <option value="dark">{t("Тёмная")}</option>
            </select>
          </div>
          <div className="form-field" id={settingDomId("accent")}>
            <FieldLabel label={t("Акцентный цвет")} hint={t(PANEL_HINTS.accent)} />
            <select
              value={
                ["blue", "green", "purple", "orange", "red"].includes(String(draft.ui.accentColor))
                  ? draft.ui.accentColor
                  : "custom"
              }
              onChange={(e) => {
                const v = e.target.value;
                patchDraft((d) => ({
                  ...d,
                  ui: { ...d.ui, accentColor: v === "custom" ? "#3d9eff" : v },
                }));
              }}
            >
              <option value="blue">{t("Синий")}</option>
              <option value="green">{t("Зелёный")}</option>
              <option value="purple">{t("Фиолетовый")}</option>
              <option value="orange">{t("Оранжевый")}</option>
              <option value="red">{t("Красный")}</option>
              <option value="custom">{t("Свой (hex)")}</option>
            </select>
            {!["blue", "green", "purple", "orange", "red"].includes(String(draft.ui.accentColor)) ? (
              <input
                value={String(draft.ui.accentColor)}
                onChange={(e) => patchDraft((d) => ({ ...d, ui: { ...d.ui, accentColor: e.target.value } }))}
                placeholder="#3d9eff"
              />
            ) : null}
          </div>
        </div>
        <div className="form-field" id={settingDomId("timezone")}>
          <FieldLabel label={t("Часовой пояс")} hint={t(PANEL_HINTS.timezone)} />
          <select
            value={draft.ui.timezone || DEFAULT_TIMEZONE}
            onChange={(e) =>
              patchDraft((d) => ({ ...d, ui: { ...d.ui, timezone: e.target.value } }))
            }
          >
            {draft.ui.timezone && !TIMEZONE_OPTIONS.some((o) => o.value === draft.ui.timezone) ? (
              <option value={draft.ui.timezone}>{draft.ui.timezone}</option>
            ) : null}
            {TIMEZONE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.label)}
              </option>
            ))}
          </select>
        </div>
        <div className="form-field" id={settingDomId("webAppAccent")}>
          <FieldLabel label={t("Цвет WebApp")} hint={t(PANEL_HINTS.webAppAccent)} />
          <div className="webapp-accent-palette" role="radiogroup" aria-label={t("Цвет WebApp")}>
            {WEBAPP_ACCENTS.map((a) => {
              const active = normalizeWebAppAccent(draft.ui.webAppAccent) === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={t(a.label)}
                  className={`webapp-accent-swatch${active ? " is-active" : ""}`}
                  style={{ background: `linear-gradient(135deg, ${a.from}, ${a.to})` }}
                  onClick={() => patchDraft((d) => ({ ...d, ui: { ...d.ui, webAppAccent: a.id } }))}
                >
                  <span className="sr-only">{t(a.label)}</span>
                </button>
              );
            })}
          </div>
          <p className="field-hint">{t(webAppAccent(draft.ui.webAppAccent).label)}</p>
        </div>
        <div className="settings-toggle-list" style={{ marginTop: "0.75rem" }}>
          <SettingsToggleRow
            settingId="webAppNewYearTheme"
            label={t("Новогодняя тема WebApp")}
            hint={t(PANEL_HINTS.webAppNewYearTheme)}
            on={draft.ui.webAppNewYearTheme === true}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                ui: { ...d.ui, webAppNewYearTheme: d.ui.webAppNewYearTheme !== true },
              }))
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard title={t("Интерфейс")}>
        <div className="settings-toggle-list">
          <SettingsToggleRow
            settingId="showHints"
            label={t("Показывать подсказки")}
            hint={t(PANEL_HINTS.showHints)}
            on={draft.ui.showHints}
            onToggle={() => patchDraft((d) => ({ ...d, ui: { ...d.ui, showHints: !d.ui.showHints } }))}
          />
          <SettingsToggleRow
            settingId="webAppPreviewEnabled"
            label={t("Отображение Превью WebApp")}
            hint={t(PANEL_HINTS.webAppPreviewEnabled)}
            on={draft.ui.webAppPreviewEnabled !== false}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                ui: { ...d.ui, webAppPreviewEnabled: !(d.ui.webAppPreviewEnabled !== false) },
              }))
            }
          />
          <SettingsToggleRow
            settingId="webAppDesktopFullscreen"
            label={t("WebApp на весь экран (ПК)")}
            hint={t(PANEL_HINTS.webAppDesktopFullscreen)}
            on={draft.ui.webAppDesktopFullscreen === true}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                ui: { ...d.ui, webAppDesktopFullscreen: d.ui.webAppDesktopFullscreen !== true },
              }))
            }
          />
          <div
            className="settings-toggle-row grouped-row"
            id={settingDomId("webAppDesktopLayout")}
          >
            <div className="settings-toggle-row__label row-label-group">
              <span className="settings-toggle-row__text">{t("Адаптация WebApp для ПК и iPad")}</span>
              <SettingHint text={t(PANEL_HINTS.webAppDesktopLayout)} />
            </div>
            <div className="settings-toggle-row__right">
              <select
                value={draft.ui.webAppDesktopLayout ?? 1}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const layout = (v === 2 || v === 3 || v === 4 ? v : 1) as 1 | 2 | 3 | 4;
                  patchDraft((d) => ({ ...d, ui: { ...d.ui, webAppDesktopLayout: layout } }));
                }}
                style={{ width: "auto", minWidth: "220px", maxWidth: "330px" }}
              >
                <option value={1}>{t("Вариант 1 — 2 колонки + нижний док")}</option>
                <option value={2}>{t("Вариант 2 — Боковое меню (Sidebar) + 2 колонки")}</option>
                <option value={3}>{t("Вариант 3 — Split-Screen (Master-Detail)")}</option>
                <option value={4}>{t("Вариант 4 — Модульная Bento-сетка + верхние вкладки")}</option>
              </select>
            </div>
          </div>
          <SettingsToggleRow
            settingId="showOnlineStatus"
            label={t("Отображать статус «Онлайн»")}
            hint={t(PANEL_HINTS.showOnlineStatus)}
            on={draft.ui.showOnlineStatus !== false}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                ui: { ...d.ui, showOnlineStatus: !(d.ui.showOnlineStatus !== false) },
              }))
            }
          />
          <SettingsToggleRow
            settingId="showUserTraffic"
            label={t("Отображать трафик")}
            hint={t(PANEL_HINTS.showUserTraffic)}
            on={draft.ui.showUserTraffic !== false}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                ui: { ...d.ui, showUserTraffic: !(d.ui.showUserTraffic !== false) },
              }))
            }
          />
        </div>
      </SettingsCard>
    </div>
  );
}
