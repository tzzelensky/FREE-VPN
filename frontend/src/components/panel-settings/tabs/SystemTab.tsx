import { useEffect, useMemo, useState } from "react";
import type { PanelSettings } from "../../../panelSettingsTypes";
import { PANEL_HINTS } from "../../../panelSettingsHints";
import {
  changeAdminPassword,
  fetchPanelHttpsStatus,
  panelSettingsExportUrl,
  type PanelHttpsStatusDto,
} from "../../../api";
import { usePanelUpdates } from "../../../panelUpdatesContext";
import { usePanelSettings } from "../../../panelSettingsContext";
import { settingDomId } from "../../../panelSettingsSearchCatalog";
import { FieldLabel, SettingHint } from "../../SettingHint";
import SettingsToggleRow from "../../SettingsToggleRow";
import SettingsCard from "../SettingsCard";
import EnableHttpsModal from "../EnableHttpsModal";
import DisablePanelModal from "../../DisablePanelModal";
import RestorePanelModal from "../../RestorePanelModal";
import { useSettingsSearchHighlight } from "../useSettingsSearchHighlight";
import type { MsgState, PatchDraft } from "../types";
import { LANGUAGE_OPTIONS } from "../../../i18n/types";
import { useAdminI18n } from "../../../i18n/adminI18n";

export default function SystemTab({
  draft,
  patchDraft,
  busy,
  systemInfo,
  setMsg,
  setDirty,
  setBusy,
  onImport,
  onReset,
  onPasswordChanged,
  focusSettingId = null,
}: {
  draft: PanelSettings;
  patchDraft: PatchDraft;
  busy: boolean;
  systemInfo: Record<string, unknown> | null;
  setMsg: (m: MsgState) => void;
  setDirty: (v: boolean) => void;
  setBusy: (v: boolean) => void;
  onImport: (settings: PanelSettings) => Promise<void>;
  onReset: () => Promise<void>;
  onPasswordChanged: () => void;
  focusSettingId?: string | null;
}) {
  useSettingsSearchHighlight(focusSettingId);
  const { t, setLang: setAdminLanguage, dateLocale } = useAdminI18n();

  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPassword2, setNewPassword2] = useState("");
  const [pwdBusy, setPwdBusy] = useState(false);
  const [httpsModalOpen, setHttpsModalOpen] = useState(false);
  const [httpsStatus, setHttpsStatus] = useState<PanelHttpsStatusDto | null>(null);
  const [httpsStatusLoading, setHttpsStatusLoading] = useState(true);
  const [diagCopied, setDiagCopied] = useState(false);
  const [disableModalOpen, setDisableModalOpen] = useState(false);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);

  const {
    info: updateInfo,
    lastCheckedAt,
    checking,
    applyPhase,
    applyMessage,
    updateAvailable,
    refresh,
    apply,
  } = usePanelUpdates();

  const panelSettings = usePanelSettings();

  const matchState = useMemo(() => {
    if (!newPassword2) return "idle" as const;
    if (newPassword === newPassword2 && newPassword.length >= 8) return "match" as const;
    if (newPassword === newPassword2) return "match-short" as const;
    return "mismatch" as const;
  }, [newPassword, newPassword2]);

  const canSubmitPassword =
    Boolean(oldPassword) && matchState === "match" && !pwdBusy && !busy;

  useEffect(() => {
    let cancelled = false;
    setHttpsStatusLoading(true);
    void fetchPanelHttpsStatus()
      .then((s) => {
        if (!cancelled) setHttpsStatus(s);
      })
      .catch(() => {
        if (!cancelled) setHttpsStatus(null);
      })
      .finally(() => {
        if (!cancelled) setHttpsStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const applying = applyPhase !== "idle" && applyPhase !== "error";
  const updateBusy = checking || applying;

  async function submitPassword() {
    if (!canSubmitPassword) return;
    setPwdBusy(true);
    try {
      await changeAdminPassword(oldPassword, newPassword);
      setMsg({ type: "ok", text: t("Пароль изменён. Выполняется выход…") });
      setOldPassword("");
      setNewPassword("");
      setNewPassword2("");
      onPasswordChanged();
    } catch (e) {
      const raw = String(e);
      let text = raw;
      if (raw.includes("invalid_old_password")) text = t("Неверный текущий пароль.");
      else if (raw.includes("password_too_short")) text = t("Новый пароль должен быть не короче 8 символов.");
      else if (raw.includes("password_unchanged")) text = t("Новый пароль совпадает со старым.");
      setMsg({ type: "err", text });
    } finally {
      setPwdBusy(false);
    }
  }

  async function onCheckUpdates() {
    setMsg(null);
    const info = await refresh({ force: true });
    if (!info) {
      setMsg({ type: "err", text: t("Не удалось проверить обновления.") });
      return;
    }
    setMsg({
      type: !info.ok || !info.gitAvailable ? "err" : "ok",
      text: info.message ?? (info.updateAvailable ? t("Есть обновления.") : t("Актуально.")),
    });
  }

  const phaseSteps = [
    { id: "pulling" as const, label: t("Загрузка") },
    { id: "building" as const, label: t("Сборка") },
    { id: "restarting" as const, label: t("Перезапуск") },
    { id: "done" as const, label: t("Готово") },
  ];
  const phaseOrder = ["pulling", "building", "restarting", "done"] as const;
  const activeIdx = phaseOrder.indexOf(applyPhase as (typeof phaseOrder)[number]);

  return (
    <div
      className="panel-settings-tab-content panel-settings-tab-content--animate"
      id={focusSettingId === "tab-system" ? settingDomId("tab-system") : undefined}
    >
      <SettingsCard
        title={t("Язык панели")}
        sub={t("Язык интерфейса админ-панели (не влияет на Telegram-бота и WebApp)")}
      >
        <div className="form-field" id={settingDomId("language")}>
          <FieldLabel
            label={t("Язык интерфейса")}
            hint={t("Язык интерфейса админ-панели (не влияет на Telegram-бота и WebApp)")}
          />
          <div className="survey-segmented" role="radiogroup" aria-label={t("Язык интерфейса")}>
            {LANGUAGE_OPTIONS.map((opt) => {
              const selected = (draft.ui.language ?? "ru") === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={busy}
                  className={`survey-segmented-btn ${selected ? "active" : ""}`}
                  onClick={() => {
                    patchDraft((d) => ({
                      ...d,
                      ui: { ...d.ui, language: opt.id },
                    }));
                    setAdminLanguage(opt.id);
                  }}
                >
                  {opt.flag} {opt.nativeLabel}
                </button>
              );
            })}
          </div>
        </div>
      </SettingsCard>

      <SettingsCard title={t("Безопасность")}>
        <div className="settings-toggle-list">
          {(
            [
              ["maskSecrets", "maskSecrets", "Маскировать секреты в UI"],
              ["confirmDangerousActions", "confirmDangerous", "Подтверждение опасных действий"],
              ["rknCheckEnabled", "rknCheckEnabled", "Внешняя проверка IP панели (РКН)"],
              ["manualTrafficAdjust", "manualTrafficAdjust", "Регулировка потраченных ГБ на странице пользователей"],
              ["trafficFillEnabled", "trafficFill", "Заполнение трафика"],
            ] as const
          ).map(([key, settingId, label]) => {
            const hintMap: Record<string, string> = {
              maskSecrets: PANEL_HINTS.maskSecrets,
              confirmDangerousActions: PANEL_HINTS.confirmDangerous,
              rknCheckEnabled: PANEL_HINTS.rknCheckEnabled,
              manualTrafficAdjust: PANEL_HINTS.manualTrafficAdjust,
              trafficFillEnabled: PANEL_HINTS.trafficFill,
            };
            return (
              <SettingsToggleRow
                key={key}
                settingId={settingId}
                label={t(label)}
                hint={t(hintMap[key] ?? "")}
                on={draft.security[key]}
                onToggle={() =>
                  patchDraft((d) => ({
                    ...d,
                    security: { ...d.security, [key]: !d.security[key] },
                  }))
                }
                extra={
                  key === "trafficFillEnabled" ? (
                    <div className="settings-toggle-row__inline-limit" id={settingDomId("trafficFillDailyGb")}>
                      <span className="settings-toggle-row__inline-label">{t("Суточный лимит (ГБ)")}</span>
                      <SettingHint text={t(PANEL_HINTS.trafficFillDailyGb)} />
                      <input
                        type="number"
                        className="input settings-toggle-row__inline-input"
                        step="0.1"
                        min="0.1"
                        max="500"
                        value={draft.security.trafficFillDailyGb ?? 2.5}
                        disabled={busy || !draft.security.trafficFillEnabled}
                        aria-label={t("Суточный лимит трафика (ГБ)")}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          patchDraft((d) => ({
                            ...d,
                            security: { ...d.security, trafficFillDailyGb: Number.isNaN(val) ? 2.5 : val },
                          }));
                        }}
                      />
                    </div>
                  ) : undefined
                }
              />
            );
          })}
        </div>

        <div className={`panel-lockdown-box ${draft.security.panelDisabled ? "is-isolated" : ""}`} id={settingDomId("panelDisabled")}>
          <div className="panel-lockdown-header">
            <div className="panel-lockdown-title-wrap">
              <div className={`panel-lockdown-icon-wrap ${draft.security.panelDisabled ? "is-isolated" : ""}`} aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="M12 8v4" />
                  <path d="M12 16h.01" />
                </svg>
              </div>
              <div className="panel-lockdown-title-block">
                <div className="panel-lockdown-title-row">
                  <strong className="panel-lockdown-title">{t("Режим изоляции (Отключение панели)")}</strong>
                  <span
                    className={`panel-lockdown-badge ${
                      draft.security.panelDisabled
                        ? "panel-lockdown-badge--isolated"
                        : "panel-lockdown-badge--active"
                    }`}
                  >
                    <span className="panel-lockdown-beacon" />
                    {draft.security.panelDisabled ? t("РЕЖИМ ИЗОЛЯЦИИ АКТИВЕН") : t("ПАНЕЛЬ В СЕТИ")}
                  </span>
                </div>
                <p className="panel-lockdown-sub">
                  {t("Аварийное выключение бота и WebApp. Вход администратора в админку остаётся доступен по /login.")}
                </p>
              </div>
            </div>
          </div>

          <div className="panel-lockdown-effects-grid">
            <div className="panel-lockdown-effect-item">
              <span className="panel-lockdown-effect-icon" aria-hidden="true">📵</span>
              <span className="panel-lockdown-effect-text"><strong>Telegram-бот:</strong> {t("отключается")}</span>
            </div>
            <div className="panel-lockdown-effect-item">
              <span className="panel-lockdown-effect-icon" aria-hidden="true">🛑</span>
              <span className="panel-lockdown-effect-text"><strong>WebApp:</strong> {t("экран техработ")}</span>
            </div>
            <div className="panel-lockdown-effect-item">
              <span className="panel-lockdown-effect-icon" aria-hidden="true">🔑</span>
              <span className="panel-lockdown-effect-text">
                <strong>{t("Вход:")}</strong> {t("по адресу")} <code>/login</code>
              </span>
            </div>
          </div>

          <div className="panel-lockdown-row">
            <div
              className={`panel-lockdown-toggle-box ${draft.security.panelDisabled ? "is-checked" : ""}`}
              role="checkbox"
              aria-checked={draft.security.panelDisabled === true}
              tabIndex={0}
              onClick={() => {
                if (busy) return;
                if (draft.security.panelDisabled) {
                  setRestoreModalOpen(true);
                } else {
                  setDisableModalOpen(true);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  if (busy) return;
                  if (draft.security.panelDisabled) {
                    setRestoreModalOpen(true);
                  } else {
                    setDisableModalOpen(true);
                  }
                }
              }}
            >
              <div className={`panel-lockdown-custom-checkbox ${draft.security.panelDisabled ? "is-checked" : ""}`} aria-hidden="true">
                {draft.security.panelDisabled ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : null}
              </div>
              <div className="panel-lockdown-label-text">
                <span className="panel-lockdown-checkbox-title">{t("Отключить панель")}</span>
                <span className="panel-lockdown-checkbox-hint">
                  {draft.security.panelDisabled
                    ? t("Панель сейчас отключена (режим изоляции активен). Нажмите, чтобы восстановить работу бота и WebApp.")
                    : t("Для отключения потребуется ввести пароль администратора и 4-значный код из Telegram (удаляется через 30 сек).")}
                </span>
              </div>
            </div>

            {draft.security.panelDisabled ? (
              <button
                type="button"
                className="primary panel-lockdown-restore-btn"
                onClick={() => setRestoreModalOpen(true)}
                disabled={busy}
              >
                {t("Включить панель")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="form-field form-field--spaced" id={settingDomId("autoLogout")}>
          <FieldLabel label={t("Автовыход из панели")} hint={t(PANEL_HINTS.autoLogout)} />
          <select
            value={draft.security.autoLogoutMinutes == null ? "" : String(draft.security.autoLogoutMinutes)}
            onChange={(e) => {
              const v = e.target.value;
              patchDraft((d) => ({
                ...d,
                security: {
                  ...d.security,
                  autoLogoutMinutes: v === "" ? null : Number(v),
                },
              }));
            }}
          >
            <option value="">{t("Никогда")}</option>
            <option value="15">{t("15 минут бездействия")}</option>
            <option value="30">{t("30 минут бездействия")}</option>
            <option value="60">{t("1 час бездействия")}</option>
            <option value="720">{t("12 часов бездействия")}</option>
          </select>
        </div>
      </SettingsCard>

      <SettingsCard
        title={t("Панель в Telegram WebApp")}
        sub={t("Мобильная админка после пяти нажатий по иконке профиля")}
      >
        <div className="settings-toggle-list">
          <SettingsToggleRow
            settingId="webAppAdminPanelEnabled"
            label={t("Вход в панель из WebApp")}
            hint={t(PANEL_HINTS.webAppAdminPanelEnabled)}
            on={draft.telegram.webAppAdminPanelEnabled !== false}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                telegram: {
                  ...d.telegram,
                  webAppAdminPanelEnabled: d.telegram.webAppAdminPanelEnabled === false,
                },
              }))
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard title={t("Смена пароля")} sub={t("Логин остаётся прежним")}>
        <div id={settingDomId("changePassword")}>
        <div className="form-field form-field--spaced">
          <FieldLabel label={t("Текущий пароль")} hint={t("Пароль, которым вы сейчас входите в панель.")} />
          <input
            type="password"
            autoComplete="current-password"
            value={oldPassword}
            disabled={pwdBusy}
            onChange={(e) => setOldPassword(e.target.value)}
          />
        </div>
        <div className="form-field form-field--spaced">
          <FieldLabel label={t("Новый пароль")} hint={t("Не меньше 8 символов.")} />
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            disabled={pwdBusy}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </div>
        <div
          className={`form-field form-field--spaced password-confirm-field password-confirm-field--${matchState}`}
        >
          <FieldLabel label={t("Повтор нового пароля")} hint={t("Должен совпадать с новым паролем.")} />
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword2}
            disabled={pwdBusy}
            onChange={(e) => setNewPassword2(e.target.value)}
          />
          {matchState === "match" || matchState === "match-short" ? (
            <p className="password-confirm-hint password-confirm-hint--ok" aria-live="polite">
              {matchState === "match" ? t("Пароли совпадают") : t("Совпадают, но короче 8 символов")}
            </p>
          ) : null}
          {matchState === "mismatch" ? (
            <p className="password-confirm-hint password-confirm-hint--err" aria-live="polite">
              {t("Пароли не совпадают")}
            </p>
          ) : null}
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="primary"
            disabled={!canSubmitPassword}
            onClick={() => void submitPassword()}
          >
            {pwdBusy ? t("Сохранение…") : t("Сменить пароль")}
          </button>
        </div>
        </div>
      </SettingsCard>

      <SettingsCard title={t("Резервные копии")} sub={t("Экспорт и сброс настроек")}>
        <div className="row-actions" id={settingDomId("export")}>
          <a className="ghost" href={panelSettingsExportUrl()} download>
            {t("Скачать настройки")}
          </a>
          <label className="ghost panel-avatar-upload" id={settingDomId("import")}>
            <input
              type="file"
              accept="application/json"
              className="comms-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                void (async () => {
                  if (!window.confirm(t("Применить импортированные настройки?"))) return;
                  try {
                    const text = await f.text();
                    const parsed = JSON.parse(text) as PanelSettings;
                    await onImport(parsed);
                    setMsg({ type: "ok", text: t("Настройки импортированы.") });
                  } catch (err) {
                    setMsg({ type: "err", text: String(err) });
                  }
                })();
              }}
            />
            {t("Импортировать")}
          </label>
          <button
            type="button"
            className="ghost danger"
            id={settingDomId("reset")}
            disabled={busy}
            onClick={() => {
              if (!window.confirm(t("Вы уверены, что хотите сбросить настройки панели?"))) return;
              void (async () => {
                setBusy(true);
                try {
                  await onReset();
                  setDirty(false);
                  setMsg({ type: "ok", text: t("Настройки сброшены.") });
                } catch (e) {
                  setMsg({ type: "err", text: String(e) });
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            {t("Сбросить")}
          </button>
        </div>
        <p className="field-hint">{t(PANEL_HINTS.export)}</p>
      </SettingsCard>

      <SettingsCard title={t("О системе")} sub={updateAvailable ? t("Доступно обновление панели") : undefined}>
        {systemInfo ? (
          <ul className="panel-about-list">
            <li>{t("Версия панели:")} {String(systemInfo.panelVersion ?? "—")}</li>
            <li>Node: {String(systemInfo.nodeVersion ?? "—")}</li>
            <li>{t("Окружение:")} {String(systemInfo.environment ?? "—")}</li>
            <li>Uptime: {String(systemInfo.uptimeSec ?? "—")} {t("с")}</li>
            <li>
              {t("Обновление настроек:")}{" "}
              {systemInfo.settingsUpdatedAt
                ? new Date(Number(systemInfo.settingsUpdatedAt)).toLocaleString(dateLocale)
                : "—"}
            </li>
            <li>
              Telegram:{" "}
              {systemInfo.telegramBotConfigured ? String(systemInfo.telegramBotMasked) : t("не настроен")}
            </li>
          </ul>
        ) : (
          <p className="sub">{t("Загрузка…")}</p>
        )}

        <div
          className={`panel-https-block${httpsStatus?.httpsEnabled ? " panel-https-block--ok" : ""}`}
        >
          <div className="panel-https-block__text">
            <strong>{t("HTTPS‑шифрование")}</strong>
            {httpsStatusLoading ? (
              <p className="field-hint">{t("Проверяем статус…")}</p>
            ) : httpsStatus?.httpsEnabled ? (
              <p className="field-hint panel-https-block__ok-text">
                {t("Уже подключено")}
                {httpsStatus.httpsUrl ? (
                  <>
                    {" · "}
                    <a href={httpsStatus.httpsUrl} target="_blank" rel="noreferrer">
                      {httpsStatus.httpsUrl}
                    </a>
                  </>
                ) : httpsStatus.domain ? (
                  <> · {httpsStatus.domain}</>
                ) : null}
              </p>
            ) : (
              <p className="field-hint">
                {t("Получить бесплатный сертификат Let's Encrypt и включить https:// для домена панели.")}
              </p>
            )}
          </div>
          {httpsStatus?.httpsEnabled ? (
            <button type="button" className="ghost" onClick={() => setHttpsModalOpen(true)}>
              {t("Подробнее")}
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => setHttpsModalOpen(true)}>
              {t("Подключить HTTPS шифрование")}
            </button>
          )}
        </div>

        <div className={`panel-updates-block ${updateAvailable ? "panel-updates-block--available" : ""}`}>
          <div className="panel-updates-head">
            <strong>{t("Обновления")}</strong>
            <span className="field-hint">
              {t("Автопроверка каждые 30 мин")}
              {lastCheckedAt
                ? ` · ${t("последний раз")} ${new Date(lastCheckedAt).toLocaleTimeString(dateLocale, {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : ""}
            </span>
          </div>

          <div
            className={`panel-updates-status-card panel-updates-status-card--${
              applyPhase !== "idle" ? applyPhase : updateAvailable ? "available" : checking ? "checking" : "ok"
            }`}
            aria-live="polite"
          >
            {applyPhase !== "idle" ? (
              <>
                <p className="panel-updates-status-card__title">
                  {applyPhase === "done"
                    ? t("Обновление завершено")
                    : applyPhase === "error"
                      ? t("Ошибка обновления")
                      : t("Идёт обновление…")}
                </p>
                <p className="panel-updates-status-card__msg">{applyMessage}</p>
                {applyPhase !== "error" ? (
                  <ol className="panel-updates-steps">
                    {phaseSteps.map((step, idx) => {
                      const done = activeIdx > idx || applyPhase === "done";
                      const current = phaseOrder[idx] === applyPhase;
                      return (
                        <li
                          key={step.id}
                          className={`panel-updates-steps__item${done ? " is-done" : ""}${
                            current ? " is-current" : ""
                          }`}
                        >
                          {step.label}
                        </li>
                      );
                    })}
                  </ol>
                ) : null}
              </>
            ) : (
              <>
                <p className="panel-updates-status-card__title">
                  {checking
                    ? t("Проверяем обновления…")
                    : !updateInfo
                      ? t("Обновления")
                      : !updateInfo.ok
                        ? t("Не удалось проверить обновления.")
                        : updateAvailable
                          ? updateInfo.managed
                            ? t("Доступно обновление панели")
                            : t("Доступно обновлений: {count}", { count: updateInfo.behindCount })
                          : updateInfo.gitAvailable
                            ? t("Панель актуальна")
                            : t("Git-обновления недоступны")}
                </p>
                <p className="panel-updates-status-card__msg">
                  {updateInfo?.message ??
                    (checking ? t("Запрос к репозиторию…") : t("Нажмите «Проверить», чтобы обновить статус."))}
                  {updateInfo?.gitAvailable && updateInfo.localSha
                    ? ` (${updateInfo.localSha}${
                        updateInfo.remoteSha && updateInfo.updateAvailable
                          ? ` → ${updateInfo.remoteSha}`
                          : ""
                      })`
                    : ""}
                </p>
              </>
            )}
          </div>

          <div className="row-actions">
            <button
              type="button"
              className="ghost"
              disabled={updateBusy}
              onClick={() => void onCheckUpdates()}
            >
              {checking ? t("Проверка…") : t("Проверить наличие обновлений")}
            </button>
            {updateAvailable && updateInfo?.managed ? (
              <button type="button" className="primary" onClick={() => {
                void navigator.clipboard.writeText("sudo free-vpn").then(
                  () => setMsg({ type: "ok", text: t("Скопировано") }),
                  () => setMsg({ type: "err", text: t("Не удалось скопировать.") }),
                );
              }}>{t("Скопировать команду")}</button>
            ) : updateAvailable && applyPhase === "idle" ? (
              <button type="button" className="primary" disabled={updateBusy} onClick={() => void apply()}>
                {t("Обновить сейчас")}
              </button>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          className={`ghost${diagCopied ? " is-copied" : ""}`}
          title={diagCopied ? t("Скопировано") : t("Скопировать диагностику")}
          onClick={() => {
            const text = JSON.stringify(systemInfo ?? {}, null, 2);
            void navigator.clipboard.writeText(text).then(
              () => {
                setDiagCopied(true);
                window.setTimeout(() => setDiagCopied(false), 1600);
              },
              () => setMsg({ type: "err", text: t("Не удалось скопировать.") }),
            );
          }}
        >
          {diagCopied ? t("Скопировано") : t("Скопировать диагностику")}
        </button>
      </SettingsCard>

      <EnableHttpsModal
        open={httpsModalOpen}
        onClose={() => {
          setHttpsModalOpen(false);
          void fetchPanelHttpsStatus()
            .then(setHttpsStatus)
            .catch(() => {});
        }}
      />

      <DisablePanelModal
        open={disableModalOpen}
        onClose={() => setDisableModalOpen(false)}
        onSuccess={() => {
          patchDraft((d) => ({
            ...d,
            security: { ...d.security, panelDisabled: true },
          }));
          setDirty(false);
          void panelSettings?.refresh();
          setMsg({
            type: "ok",
            text: t("Панель переведена в режим изоляции. Бот и WebApp отключены."),
          });
        }}
      />

      <RestorePanelModal
        open={restoreModalOpen}
        onClose={() => setRestoreModalOpen(false)}
        onSuccess={() => {
          patchDraft((d) => ({
            ...d,
            security: { ...d.security, panelDisabled: false },
          }));
          setDirty(false);
          void panelSettings?.refresh();
          setMsg({
            type: "ok",
            text: t("Панель включена. Бот и WebApp возобновили работу."),
          });
        }}
      />
    </div>
  );
}
