import { useState } from "react";
import { resetBotHunterSeen, type BotHunterSettingsDto, type MtprotoAuthStep } from "../../api";
import SettingsToggleRow from "../SettingsToggleRow";

export type AccountDraft = {
  id: string;
  label: string;
  tg_api_id: number | null;
  tg_api_hash_masked: string;
  tg_session_configured: boolean;
  tg_phone: string;
  enabled: boolean;
  health_status?: "ok" | "flood_wait" | "auth_dead";
  flood_wait_until?: string | null;
  last_error?: string | null;
  apiHashInput: string;
  sessionInput: string;
  clearSession?: boolean;
};

export type AuthFlow = {
  flowId: string;
  accountId: string;
  step: MtprotoAuthStep;
  phone: string;
  isCodeViaApp: boolean | null;
  passwordHint: string | null;
  lastError: string | null;
};

export interface BotHunterSettingsTabProps {
  isMtProtoConfigured: boolean;
  effectiveReadyCount: number;
  accountsDraft: AccountDraft[];
  sharedApiIdFallback: number | null;
  sharedHashSaved: boolean;
  sharedApiHashInputFallback: string;
  authFlow: AuthFlow | null;
  authBusy: boolean;
  authBusyAccountId: string | null;
  authCode: string;
  setAuthCode: (v: string) => void;
  authPassword: string;
  setAuthPassword: (v: string) => void;
  queriesText: string;
  setQueriesText: (v: string) => void;
  excludedText: string;
  setExcludedText: (v: string) => void;
  settingsForm: BotHunterSettingsDto;
  setSettingsForm: (v: BotHunterSettingsDto) => void;
  savingSettings: boolean;
  handleAddAccount: () => void;
  updateAccountDraft: (accountId: string, patch: Partial<AccountDraft>) => void;
  handleRemoveAccount: (accountId: string) => void;
  handleAuthStart: (acc: AccountDraft) => void;
  handleAuthCodeSubmit: () => void;
  handleAuthPasswordSubmit: () => void;
  handleAuthCancel: () => void;
  handleSaveSettings: () => void;
}

export function BotHunterSettingsTab({
  isMtProtoConfigured,
  effectiveReadyCount,
  accountsDraft,
  sharedApiIdFallback,
  sharedHashSaved,
  sharedApiHashInputFallback,
  authFlow,
  authBusy,
  authBusyAccountId,
  authCode,
  setAuthCode,
  authPassword,
  setAuthPassword,
  queriesText,
  setQueriesText,
  excludedText,
  setExcludedText,
  settingsForm,
  setSettingsForm,
  savingSettings,
  handleAddAccount,
  updateAccountDraft,
  handleRemoveAccount,
  handleAuthStart,
  handleAuthCodeSubmit,
  handleAuthPasswordSubmit,
  handleAuthCancel,
  handleSaveSettings,
}: BotHunterSettingsTabProps) {
  const [resettingSeen, setResettingSeen] = useState(false);
  const [seenResetMsg, setSeenResetMsg] = useState<string | null>(null);

  async function onResetSeenClick() {
    setResettingSeen(true);
    setSeenResetMsg(null);
    try {
      const r = await resetBotHunterSeen();
      setSeenResetMsg(`Память seen_bots очищена (удалено: ${r.removed}).`);
    } catch (e) {
      setSeenResetMsg(`Ошибка сброса: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setResettingSeen(false);
    }
  }

  return (
  <div className="vault-hunter-settings">
    {/* Instruction */}
    <div className="vault-hunter-instruction-card">
      <h4>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="6" />
          <path d="M8 7.5v3.5M8 5.2h.01" />
        </svg>
        Мультиаккаунт: поиск с нескольких аккаунтов одновременно
      </h4>

      <ol className="vault-hunter-instruction-steps">
        <li>
          <b>API ID и API Hash (достаточно одного приложения на все аккаунты).</b> Откройте{" "}
          <a
            href="https://my.telegram.org"
            target="_blank"
            rel="noopener noreferrer"
            className="vault-hunter-link"
          >
            my.telegram.org
          </a>
          , войдите по номеру телефона → <b>API development tools</b> → скопируйте
          <b> api_id</b> и <b>api_hash</b>. Одни и те же API ID и API Hash можно
          использовать для авторизации всех 2–4 аккаунтов (новые карточки подхватывают их автоматически).
        </li>
        <li>
          <b>Авторизация аккаунтов (StringSession).</b> В карточке каждого аккаунта укажите
          номер телефона и нажмите <b>«Войти в Telegram и получить сессию»</b> — панель
          запросит код и сохранит сессию для этого аккаунта. Можно также вставить готовую
          строку <code>1BAA…</code> вручную.
        </li>
        <li>
          <b>Параллельная работа.</b> Все включённые аккаунты с активной сессией ищут и
          проверяют ботов одновременно, распределяя очередь между собой. Если один аккаунт
          словит лимит Telegram — остальные продолжат поиск без остановки.
        </li>
      </ol>
    </div>

    {/* Status banner */}
    <div className={`vault-hunter-status-banner ${isMtProtoConfigured ? "vault-hunter-status-banner--ok" : "vault-hunter-status-banner--warn"}`}>
      <span className="vault-hunter-status-banner__icon" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          {isMtProtoConfigured ? (
            <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
          ) : (
            <>
              <circle cx="8" cy="8" r="6" />
              <path d="M8 5.2v3.3M8 10.8h.01" />
            </>
          )}
        </svg>
      </span>
      <div>
        <div className="vault-hunter-status-banner__title">
          {isMtProtoConfigured
            ? `MTProto настроен (активных аккаунтов: ${effectiveReadyCount}) — параллельный поиск готов`
            : "MTProto не настроен — добавьте хотя бы один аккаунт с сессией"}
        </div>
        <div className="vault-hunter-hint">
          {isMtProtoConfigured
            ? `Агент распределяет очередь ботов между ${effectiveReadyCount} акк. одновременно`
            : "Заполните API ID, API Hash и получите StringSession хотя бы для одного аккаунта"}
        </div>
      </div>
    </div>

    {/* Accounts List */}
    <div className="vault-hunter-card">
      <div className="vault-hunter-accounts-head">
        <div>
          <h4 className="vault-hunter-card-title">
            Аккаунты Telegram (MTProto)
          </h4>
          <span className="vault-hunter-field-hint">
            Добавьте 2, 3 или 4 аккаунта для одновременного поиска и обхода лимитов
          </span>
        </div>
        <div className="vault-hunter-accounts-head__actions">
          <span className="vault-hunter-pill vault-hunter-pill--accent">
            {accountsDraft.filter((a) => a.enabled).length} из {accountsDraft.length} вкл.
          </span>
          <button
            type="button"
            className="btn btn-sm primary"
            disabled={accountsDraft.length >= 10}
            onClick={handleAddAccount}
          >
            + Добавить аккаунт
          </button>
        </div>
      </div>

      <div className="vault-hunter-accounts-list">
        {accountsDraft.map((acc, idx) => {
          const isFirst = idx === 0;
          const accHashSaved = Boolean(acc.tg_api_hash_masked) || sharedHashSaved;
          const accSessionSaved = acc.tg_session_configured && !acc.clearSession;
          const accReady =
            Boolean(acc.tg_api_id ?? sharedApiIdFallback) &&
            (accHashSaved || Boolean(acc.apiHashInput.trim())) &&
            (accSessionSaved || Boolean(acc.sessionInput.trim()));
          const isThisAuthFlow = authFlow?.accountId === acc.id;

          const apiIdInputId = isFirst ? "bh-api-id" : `bh-api-id-${idx}`;
          const apiHashInputId = isFirst ? "bh-api-hash" : `bh-api-hash-${idx}`;
          const phoneInputId = isFirst ? "bh-phone" : `bh-phone-${idx}`;
          const sessionInputId = isFirst ? "bh-session" : `bh-session-${idx}`;
          const labelInputId = isFirst ? "bh-label" : `bh-label-${idx}`;

          return (
            <div
              key={acc.id}
              className={`vault-hunter-account-card${!acc.enabled ? " is-off" : ""}${accReady && acc.enabled ? " is-ready" : ""}`}
            >
              <div className="vault-hunter-account-card__head">
                <div className="vault-hunter-account-card__title-group">
                  <span className="vault-hunter-account-card__num">#{idx + 1}</span>
                  <span className="vault-hunter-account-card__name">
                    {acc.label || acc.tg_phone || `Аккаунт ${idx + 1}`}
                  </span>
                  {acc.health_status === "auth_dead" ? (
                    <span className="vault-hunter-pill vault-hunter-pill--warn" title={acc.last_error ?? undefined}>
                      Нужен перелогин
                    </span>
                  ) : acc.health_status === "flood_wait" && acc.flood_wait_until && Date.parse(acc.flood_wait_until) > Date.now() ? (
                    <span className="vault-hunter-pill vault-hunter-pill--warn" title={acc.last_error ?? undefined}>
                      FloodWait до {new Date(acc.flood_wait_until).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  ) : accReady ? (
                    acc.enabled ? (
                      <span className="vault-hunter-pill vault-hunter-pill--ok">
                        OK · Готов к поиску
                      </span>
                    ) : (
                      <span className="vault-hunter-pill">Отключён</span>
                    )
                  ) : (
                    <span className="vault-hunter-pill vault-hunter-pill--warn">
                      Нужна сессия
                    </span>
                  )}
                </div>

                <div className="vault-hunter-account-card__controls">
                  <label className="vault-hunter-account-toggle-label">
                    <span className="vault-hunter-field-hint">
                      {acc.enabled ? "Участвует в поиске" : "Выключен"}
                    </span>
                    <button
                      type="button"
                      className={`toggle ${acc.enabled ? "on" : ""}`}
                      aria-pressed={acc.enabled}
                      aria-label={`Включить аккаунт ${acc.label || idx + 1}`}
                      onClick={() =>
                        updateAccountDraft(acc.id, { enabled: !acc.enabled })
                      }
                    >
                      <span className="toggle-thumb" />
                    </button>
                  </label>
                  {(accountsDraft.length > 1 || accSessionSaved || acc.tg_phone) && (
                    <button
                      type="button"
                      className="btn btn-sm danger"
                      title={
                        accountsDraft.length > 1
                          ? "Удалить этот аккаунт из списка"
                          : "Очистить данные аккаунта"
                      }
                      onClick={() => void handleRemoveAccount(acc.id)}
                    >
                      {accountsDraft.length > 1 ? "Удалить" : "Сбросить"}
                    </button>
                  )}
                </div>
              </div>

              <div className="vault-hunter-grid">
                <div className="vault-settings-field">
                  <label htmlFor={labelInputId}>Название / метка</label>
                  <input
                    id={labelInputId}
                    type="text"
                    className="input"
                    value={acc.label}
                    onChange={(e) =>
                      updateAccountDraft(acc.id, { label: e.target.value })
                    }
                    placeholder={`Аккаунт ${idx + 1}`}
                  />
                </div>

                <div className="vault-settings-field">
                  <label htmlFor={phoneInputId}>Телефон аккаунта</label>
                  <input
                    id={phoneInputId}
                    type="text"
                    className="input"
                    value={acc.tg_phone}
                    onChange={(e) =>
                      updateAccountDraft(acc.id, { tg_phone: e.target.value })
                    }
                    placeholder="+7 999 123-45-67 / +374 91 123456"
                  />
                </div>

                <div className="vault-settings-field">
                  <label htmlFor={apiIdInputId}>API ID</label>
                  <input
                    id={apiIdInputId}
                    type="number"
                    className="input"
                    value={acc.tg_api_id ?? ""}
                    onChange={(e) =>
                      updateAccountDraft(acc.id, {
                        tg_api_id: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    placeholder={
                      sharedApiIdFallback ? String(sharedApiIdFallback) : "1234567"
                    }
                  />
                </div>

                <div className="vault-settings-field">
                  <label htmlFor={apiHashInputId}>API Hash</label>
                  <input
                    id={apiHashInputId}
                    type="password"
                    className="input"
                    value={acc.apiHashInput}
                    onChange={(e) =>
                      updateAccountDraft(acc.id, { apiHashInput: e.target.value })
                    }
                    placeholder={
                      accHashSaved
                        ? "•••••••• сохранён — можно оставить пустым"
                        : "32 hex-символа"
                    }
                    autoComplete="off"
                  />
                  {accHashSaved && (
                    <span className="vault-hunter-field-hint">
                      {idx > 0 && !acc.tg_api_hash_masked
                        ? "Используется общий API Hash"
                        : "Хэш сохранён на сервере"}
                    </span>
                  )}
                </div>
              </div>

              {/* Быстрая авторизация → StringSession */}
              <div className="vault-hunter-wizard">
                <div className="vault-hunter-wizard__head">
                  <h5 className="vault-hunter-wizard__title">
                    Получить StringSession для #{idx + 1} автоматически
                  </h5>
                  <span className="vault-hunter-field-hint">
                    Укажите телефон аккаунта выше и войдите по коду из Telegram — сессия
                    сохранится для этого аккаунта
                  </span>
                </div>

                {!isThisAuthFlow && (
                  <div className="vault-hunter-wizard__row">
                    <button
                      type="button"
                      className="btn btn-sm primary"
                      disabled={
                        authBusy ||
                        Boolean(authFlow && authFlow.accountId !== acc.id) ||
                        !(acc.tg_api_id ?? sharedApiIdFallback) ||
                        (!acc.apiHashInput.trim() &&
                          !sharedApiHashInputFallback &&
                          !accHashSaved) ||
                        !acc.tg_phone.trim()
                      }
                      onClick={() => void handleAuthStart(acc)}
                    >
                      {authBusy && authBusyAccountId === acc.id
                        ? "Подключение..."
                        : accSessionSaved
                          ? "Перевыпустить сессию через Telegram"
                          : "Войти в Telegram и получить сессию"}
                    </button>
                  </div>
                )}

                {isThisAuthFlow && authFlow && (
                  <div className="vault-hunter-wizard__flow">
                    {authFlow.step === "starting" && (
                      <div className="vault-hunter-hint">
                        Подключаемся к Telegram и отправляем код на {authFlow.phone}...
                      </div>
                    )}

                    {authFlow.step === "awaiting_code" && (
                      <div className="vault-hunter-wizard__step">
                        <label className="vault-hunter-wizard__label" htmlFor="bh-auth-code">
                          Код из Telegram для {authFlow.phone}
                          {authFlow.isCodeViaApp ? " (придёт в приложение Telegram)" : ""}
                        </label>
                        <div className="vault-hunter-wizard__row">
                          <input
                            id="bh-auth-code"
                            type="text"
                            className="input"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            placeholder="12345"
                            value={authCode}
                            onChange={(e) => setAuthCode(e.target.value)}
                            onKeyDown={(e) =>
                              e.key === "Enter" && authCode.trim() && handleAuthCodeSubmit()
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-sm primary vault-hunter-wizard__icon-btn"
                            title="Отправить код"
                            aria-label="Отправить код"
                            disabled={authBusy || !authCode.trim()}
                            onClick={handleAuthCodeSubmit}
                          >
                            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm vault-hunter-wizard__icon-btn"
                            title="Отменить"
                            aria-label="Отменить авторизацию"
                            onClick={handleAuthCancel}
                          >
                            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                              <path d="M4 4l8 8M12 4l-8 8" />
                            </svg>
                          </button>
                        </div>
                        <span className="vault-hunter-field-hint">
                          Код приходит в чат «Telegram» в приложении
                          {authFlow.isCodeViaApp ? "" : " или по SMS"}.
                        </span>
                      </div>
                    )}

                    {authFlow.step === "awaiting_password" && (
                      <div className="vault-hunter-wizard__step">
                        <label className="vault-hunter-wizard__label" htmlFor="bh-auth-password">
                          Пароль двухфакторной защиты
                          {authFlow.passwordHint ? ` (подсказка: ${authFlow.passwordHint})` : ""}
                        </label>
                        <div className="vault-hunter-wizard__row">
                          <input
                            id="bh-auth-password"
                            type="password"
                            className="input"
                            autoComplete="current-password"
                            placeholder="Облачный пароль"
                            value={authPassword}
                            onChange={(e) => setAuthPassword(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && handleAuthPasswordSubmit()}
                          />
                          <button
                            type="button"
                            className="btn btn-sm primary vault-hunter-wizard__icon-btn"
                            title="Войти"
                            aria-label="Войти"
                            disabled={authBusy || !authPassword}
                            onClick={handleAuthPasswordSubmit}
                          >
                            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm vault-hunter-wizard__icon-btn"
                            title="Отменить"
                            aria-label="Отменить авторизацию"
                            onClick={handleAuthCancel}
                          >
                            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                              <path d="M4 4l8 8M12 4l-8 8" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    )}

                    {authFlow.step === "failed" && (
                      <div className="vault-hunter-wizard__step">
                        <div className="vault-hunter-alert vault-hunter-alert--err">
                          <p>
                            Авторизация не удалась: {authFlow.lastError || "неизвестная ошибка"}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm primary"
                          disabled={authBusy}
                          onClick={async () => {
                            await handleAuthCancel();
                            await handleAuthStart(acc);
                          }}
                        >
                          Начать заново
                        </button>
                      </div>
                    )}

                    {authFlow.lastError && authFlow.step !== "failed" && (
                      <div className="vault-hunter-hint vault-hunter-hint--err">
                        {authFlow.lastError} — можно ввести значение ещё раз
                      </div>
                    )}

                    {(authFlow.step === "starting" || authFlow.step === "failed") && (
                      <div className="vault-hunter-wizard__actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={handleAuthCancel}
                        >
                          Отменить
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="vault-settings-field">
                <label htmlFor={sessionInputId}>StringSession (вручную)</label>
                <textarea
                  id={sessionInputId}
                  className="input vault-hunter-textarea"
                  rows={2}
                  value={acc.sessionInput}
                  onChange={(e) =>
                    updateAccountDraft(acc.id, {
                      sessionInput: e.target.value,
                      clearSession: false,
                    })
                  }
                  placeholder={
                    accSessionSaved
                      ? "Сессия сохранена — вставьте новую строку для замены"
                      : "Вставьте строку сессии (начинается с 1BAA…)"
                  }
                  autoComplete="off"
                />
                {accSessionSaved && (
                  <span className="vault-hunter-field-hint">
                    Текущая сессия аккаунта #{idx + 1} хранится на сервере и не показывается
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <SettingsToggleRow
        label="Вступать в каналы, которые просит бот"
        hint="Некоторые боты выдают триал только после подписки на их канал — агент подпишется автоматически"
        on={settingsForm.auto_join_channels}
        onToggle={() =>
          setSettingsForm({
            ...settingsForm,
            auto_join_channels: !settingsForm.auto_join_channels,
          })
        }
      />

      <SettingsToggleRow
        label="Автоматически искать новых VPN-ботов"
        hint="Агент сам ищет ботов через глобальный поиск Telegram со всех активных аккаунтов и проверяет их на триал"
        on={settingsForm.auto_discover_bots}
        onToggle={() =>
          setSettingsForm({
            ...settingsForm,
            auto_discover_bots: !settingsForm.auto_discover_bots,
          })
        }
      />

      <SettingsToggleRow
        label="Аварийный автопоиск при отказе всех конфигов или подписок"
        hint="Если все конфиги в хранилище перестанут быть доступны или все подписки перестанут обновляться, агент сам запустит поиск, найдёт рабочую тестовую подписку, проверит её доступность и автоматически добавит в подписки (пауза между автозапусками — 30 мин.)"
        on={Boolean(settingsForm.auto_hunt_on_outage)}
        onToggle={() =>
          setSettingsForm({
            ...settingsForm,
            auto_hunt_on_outage: !settingsForm.auto_hunt_on_outage,
          })
        }
      />

      <SettingsToggleRow
        label="Авто-расширение поисковых запросов через DeepSeek"
        hint="Когда очередь новых ботов пустеет, агент добавляет новые запросы (пул до 40, не чаще раза в 6 ч.)"
        on={settingsForm.auto_expand_queries !== false}
        onToggle={() =>
          setSettingsForm({
            ...settingsForm,
            auto_expand_queries: settingsForm.auto_expand_queries === false,
          })
        }
      />

      <div className="vault-hunter-grid">
        <div className="vault-settings-field">
          <label htmlFor="bh-seen-fail-days">Сброс неудачных seen_bots (дней)</label>
          <input
            id="bh-seen-fail-days"
            type="number"
            min={1}
            max={90}
            className="input"
            value={settingsForm.seen_fail_retry_days ?? 5}
            onChange={(e) =>
              setSettingsForm({
                ...settingsForm,
                seen_fail_retry_days: Math.max(1, Math.min(90, Math.floor(Number(e.target.value) || 5))),
              })
            }
          />
        </div>
        <div className="vault-settings-field">
          <label htmlFor="bh-seen-ok-days">Повторная проверка успешных seen_bots (дней)</label>
          <input
            id="bh-seen-ok-days"
            type="number"
            min={1}
            max={90}
            className="input"
            value={settingsForm.seen_ok_retry_days ?? 5}
            onChange={(e) =>
              setSettingsForm({
                ...settingsForm,
                seen_ok_retry_days: Math.max(1, Math.min(90, Math.floor(Number(e.target.value) || 5))),
              })
            }
          />
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <button
          type="button"
          className="ghost btn-sm"
          disabled={resettingSeen}
          onClick={() => void onResetSeenClick()}
        >
          {resettingSeen ? "Сбрасываем…" : "Сбросить seen_bots"}
        </button>
        {seenResetMsg ? <span className="vault-hunter-field-hint">{seenResetMsg}</span> : null}
      </div>

      {settingsForm.auto_discover_bots && (
        <div className="vault-settings-field">
          <label htmlFor="bh-queries">Поисковые запросы — по одному на строку</label>
          <textarea
            id="bh-queries"
            className="input vault-hunter-textarea"
            rows={4}
            value={queriesText}
            onChange={(e) => setQueriesText(e.target.value)}
            placeholder={"vpn бот\nбесплатный vpn\nvless"}
          />
          <span className="vault-hunter-field-hint">
            Запросы автоматически распределяются между подключёнными аккаунтами
          </span>
        </div>
      )}

      <div className="vault-settings-field">
        <label htmlFor="bh-excluded">Исключить ботов — по одному на строку</label>
        <textarea
          id="bh-excluded"
          className="input vault-hunter-textarea"
          rows={3}
          value={excludedText}
          onChange={(e) => setExcludedText(e.target.value)}
          placeholder={"example_vpn_bot\nmy_own_bot"}
        />
        <span className="vault-hunter-field-hint">
          Эти боты не будут проверяться, даже если автопоиск их найдёт
          (например, ваш собственный VPN-бот)
        </span>
      </div>
    </div>

    {/* Rules */}
    <div className="vault-hunter-card">
      <h4 className="vault-hunter-card-title">Правила остановки поиска</h4>
      <div className="vault-hunter-grid">
        <div className="vault-settings-field">
          <label htmlFor="bh-stop-rule">Порог досрочной остановки</label>
          <input
            id="bh-stop-rule"
            type="number"
            className="input"
            value={settingsForm.stopping_rule_min_working}
            onChange={(e) =>
              setSettingsForm({
                ...settingsForm,
                stopping_rule_min_working: Math.max(1, Math.min(100, Number(e.target.value) || 20)),
              })
            }
            min={1}
            max={100}
          />
          <span className="vault-hunter-field-hint">
            Поиск продолжается на всех аккаунтах, пока суммарно не наберётся ≥ этого числа
            рабочих серверов (при нахождении триала остальные акк. встают на паузу на время проверки)
          </span>
        </div>

        <div className="vault-settings-field">
          <label htmlFor="bh-target">Целевое число подписок</label>
          <input
            id="bh-target"
            type="number"
            className="input"
            value={settingsForm.max_subscriptions_target}
            onChange={(e) =>
              setSettingsForm({
                ...settingsForm,
                max_subscriptions_target: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
              })
            }
            min={1}
            max={10}
          />
          <span className="vault-hunter-field-hint">
            Максимум подписок, которые агент соберёт за один запуск
          </span>
        </div>

        <div className="vault-settings-field">
          <label htmlFor="bh-parallel-chats">Параллельных чатов на аккаунт</label>
          <input
            id="bh-parallel-chats"
            type="number"
            className="input"
            value={settingsForm.parallel_chats_per_account ?? 3}
            onChange={(e) =>
              setSettingsForm({
                ...settingsForm,
                parallel_chats_per_account: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
              })
            }
            min={1}
            max={5}
          />
          <span className="vault-hunter-field-hint">
            Сколько ботов каждый аккаунт опрашивает одновременно по одному соединению (1–5)
          </span>
        </div>
      </div>
    </div>

    <div className="vault-hunter-actions">
      <button
        type="button"
        className="btn btn-sm primary"
        disabled={savingSettings}
        onClick={handleSaveSettings}
      >
        {savingSettings ? "Сохранение..." : "Сохранить настройки"}
      </button>
    </div>
  </div>
  );
}
