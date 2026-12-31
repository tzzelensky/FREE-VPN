import { useEffect, useState } from "react";
import type { ConfigVaultAutoSpeedStatusDto, ConfigVaultSettingsDto } from "../../api";
import { SettingsGearIcon } from "./VaultIcons";

export type ConfigVaultSettingsSavePayload = ConfigVaultSettingsDto;

export type ConfigVaultSettingsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  settings: ConfigVaultSettingsDto;
  autoSpeedStatus?: ConfigVaultAutoSpeedStatusDto | null;
  panelProbing?: boolean;
  onProbeAutoSpeed?: () => Promise<void>;
  onSave: (updated: ConfigVaultSettingsSavePayload) => Promise<void>;
  busy: boolean;
};

export default function ConfigVaultSettingsModal({
  isOpen,
  onClose,
  settings,
  autoSpeedStatus,
  panelProbing = false,
  onProbeAutoSpeed,
  onSave,
  busy,
}: ConfigVaultSettingsModalProps) {
  const [form, setForm] = useState<ConfigVaultSettingsDto>({ ...settings });

  useEffect(() => {
    setForm({ ...settings });
  }, [settings, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, busy, onClose]);

  if (!isOpen) return null;

  const isRuServerActive = Boolean(form.check_via_ru_server);
  const isAutoManageSubs = form.ru_server_auto_manage_subs !== false;
  const isAutoSpeedActive = Boolean(form.auto_fastest_enabled);
  const isFastestActive = form.fastest_mode_enabled !== false;
  const isExcludeUnavailable = form.exclude_unavailable_keys !== false;
  const isMinLimitAutoHunt = Boolean(form.auto_hunt_below_fastest_limit);
  const currentFastestLimit = Math.max(0, Math.floor(Number(form.fastest_limit) || 0));

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal vault-modal vault-settings-modal" role="dialog" aria-modal="true">
        {/* Header */}
        <div className="modal-head vault-settings-modal__head">
          <div className="vault-settings-modal__title-group">
            <div className="vault-settings-modal__icon">
              <SettingsGearIcon size={20} />
            </div>
            <div>
              <h2 className="vault-settings-modal__title">Автопроверка хранилища</h2>
              <p className="vault-settings-modal__subtitle">
                Диагностика доступности узлов, эмуляция клиентов и авто-ротация подписок
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Закрыть"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="modal-body vault-settings-modal__body">
          {/* Card 1: РУ-СЕРВЕР & Happ/Incy эмуляция */}
          <div className={`vault-settings-card ${isRuServerActive ? "vault-settings-card--active" : ""}`}>
            <div className="vault-settings-card__top">
              <div className="vault-settings-card__info">
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                  <span className="vault-settings-card__label">Проверка через РУ-СЕРВЕР</span>
                  <span className="pill pill-online" style={{ fontSize: "0.72rem", padding: "0.15rem 0.5rem" }}>
                    🇷🇺 Happ / Incy
                  </span>
                </div>
                <p className="vault-settings-card__hint">
                  Эмулирует подключение реальных мобильных клиентов (Happ / Incy) из РФ через российский узел панели.
                  Проверяет прохождение TLS/TCP трафика через фильтры ТСППУ.
                </p>
              </div>
              <button
                type="button"
                className={`toggle ios-switch ${isRuServerActive ? "on" : ""}`}
                aria-pressed={isRuServerActive}
                disabled={busy}
                onClick={() =>
                  setForm({
                    ...form,
                    check_via_ru_server: !isRuServerActive,
                    ru_server_auto_manage_subs:
                      form.ru_server_auto_manage_subs !== undefined ? form.ru_server_auto_manage_subs : true,
                  })
                }
              />
            </div>

            {isRuServerActive && (
              <>
                <div className="vault-settings-subcard">
                  <div className="vault-settings-card__top" style={{ alignItems: "center" }}>
                    <div className="vault-settings-card__info">
                      <span className="vault-settings-card__sublabel">
                        Эмуляция клиента
                      </span>
                      <p className="vault-settings-card__hint">
                        TLS Client Hello и User-Agent профиль для прохождения через ТСППУ
                      </p>
                    </div>
                    <div className="vault-emulation-selector">
                      <button
                        type="button"
                        className={`vault-emulation-btn ${
                          (form.ru_server_client_emulation ?? "happ") === "happ" ? "active" : ""
                        }`}
                        onClick={() => setForm({ ...form, ru_server_client_emulation: "happ" })}
                        disabled={busy}
                      >
                        Happ (iOS)
                      </button>
                      <button
                        type="button"
                        className={`vault-emulation-btn ${
                          form.ru_server_client_emulation === "incy" ? "active" : ""
                        }`}
                        onClick={() => setForm({ ...form, ru_server_client_emulation: "incy" })}
                        disabled={busy}
                      >
                        Incy (Android)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="vault-settings-subcard">
                  <div className="vault-settings-card__top">
                    <div className="vault-settings-card__info">
                      <span className="vault-settings-card__sublabel">
                        Автоматически убирать недоступные конфиги из подписок
                      </span>
                      <p className="vault-settings-card__hint">
                        Конфиги, которые не пингуются из РФ, сразу исключаются из подписок клиентов.
                        При восстановлении связи узел автоматически возвращается в раздачу.
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`toggle ios-switch ${isAutoManageSubs ? "on" : ""}`}
                      aria-pressed={isAutoManageSubs}
                      disabled={busy}
                      onClick={() =>
                        setForm({
                          ...form,
                          ru_server_auto_manage_subs: !isAutoManageSubs,
                        })
                      }
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Card 1.5: Авто самый быстрый конфиг (🇪🇺 ⚡ AUTO-SPEED) */}
          <div className={`vault-settings-card ${isAutoSpeedActive ? "vault-settings-card--active" : ""}`}>
            <div className="vault-settings-card__top">
              <div className="vault-settings-card__info">
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                  <span className="vault-settings-card__label">Авто самый быстрый конфиг</span>
                  <span className="pill pill-online" style={{ fontSize: "0.72rem", padding: "0.15rem 0.5rem" }}>
                    🇪🇺 ⚡ AUTO-SPEED
                  </span>
                </div>
                <p className="vault-settings-card__hint">
                  Пингует конфиги с РУ-сервера, автоматически выбирает и переключает самый быстрый рабочий узел и
                  выдаёт его вторым в списке подписок под названием «🇪🇺 ⚡ AUTO-SPEED».
                </p>
              </div>
              <button
                type="button"
                className={`toggle ios-switch ${isAutoSpeedActive ? "on" : ""}`}
                aria-pressed={isAutoSpeedActive}
                aria-label="Авто самый быстрый конфиг AUTO-SPEED"
                disabled={busy}
                onClick={() =>
                  setForm({
                    ...form,
                    auto_fastest_enabled: !isAutoSpeedActive,
                  })
                }
              />
            </div>

            {isAutoSpeedActive && (
              <div className="vault-settings-subcard">
                <div className="vault-settings-card__top" style={{ alignItems: "center" }}>
                  <div className="vault-settings-card__info">
                    <span className="vault-settings-card__sublabel">
                      {(autoSpeedStatus?.key_name ?? autoSpeedStatus?.candidate_key_name)
                        ? `Текущий лидер: ${autoSpeedStatus?.key_name ?? autoSpeedStatus?.candidate_key_name}${
                            (autoSpeedStatus?.latency_ms ?? autoSpeedStatus?.candidate_latency_ms) != null
                              ? ` (${autoSpeedStatus?.latency_ms ?? autoSpeedStatus?.candidate_latency_ms} мс)`
                              : ""
                          }`
                        : "Быстрый узел будет выбран после проверки доступных конфигов"}
                    </span>
                    <p className="vault-settings-card__hint">
                      {!settings.auto_fastest_enabled
                        ? "Нажмите «Сохранить настройки», чтобы активировать выдачу «🇪🇺 ⚡ AUTO-SPEED» в подписках"
                        : "Замер с РУ-сервера автоматически обновляет позицию #2 в подписках при смене лидера"}
                    </p>
                  </div>
                  {onProbeAutoSpeed && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy || panelProbing}
                      onClick={() => void onProbeAutoSpeed()}
                    >
                      {panelProbing ? "Замер с РУ…" : "Пингануть с РУ"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Card 2: Лимит конфигов в подписках и фильтрация по скорости */}
          <div className="vault-settings-card vault-settings-card--active">
            <div className="vault-settings-card__top">
              <div className="vault-settings-card__info">
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                  <span className="vault-settings-card__label">Лимит конфигов в подписках и фильтр по скорости</span>
                  <span className="pill pill-online" style={{ fontSize: "0.72rem", padding: "0.15rem 0.5rem" }}>
                    ⚡ Топ самых быстрых
                  </span>
                </div>
                <p className="vault-settings-card__hint">
                  Определяет, сколько узлов и какие именно уходят в подписки клиентов (vless, Happ JSON, WebApp). Отбор идёт строго по скорости (минимальной задержке). Серверы сверх лимита остаются в резерве.
                </p>
              </div>
            </div>

            <div className="vault-settings-grid" style={{ marginTop: "0.4rem" }}>
              <div className="vault-field">
                <span className="vault-field__label">Лимит конфигов в подписках</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={0}
                  max={500}
                  value={form.fastest_limit ?? 0}
                  disabled={busy}
                  placeholder="0 — все доступные без лимита"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      fastest_limit: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    })
                  }
                />
                <div className="vault-settings-presets">
                  <span className="vault-settings-presets__label">Быстрый выбор:</span>
                  <button
                    type="button"
                    className={`vault-preset-btn ${(form.fastest_limit ?? 0) === 0 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 0 })}
                  >
                    Без лимита (0)
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 5 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 5 })}
                  >
                    5 конфигов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 10 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 10 })}
                  >
                    10 конфигов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 15 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 15 })}
                  >
                    15 конфигов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 20 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 20 })}
                  >
                    20 конфигов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 30 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 30 })}
                  >
                    30 конфигов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 40 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 40 })}
                  >
                    40 конфигов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.fastest_limit === 50 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, fastest_limit: 50 })}
                  >
                    50 конфигов
                  </button>
                </div>
              </div>

              <div className="vault-field">
                <span className="vault-field__label">Макс. допустимый пинг (мс)</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={0}
                  max={60000}
                  step={100}
                  value={form.max_latency_filter_ms ?? ""}
                  disabled={busy}
                  placeholder="0 или пусто — без порога"
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    setForm({
                      ...form,
                      max_latency_filter_ms: val === "" || Number(val) <= 0 ? null : Number(val),
                    });
                  }}
                />
                <div className="vault-settings-presets">
                  <span className="vault-settings-presets__label">Порог:</span>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.max_latency_filter_ms == null ? "active" : ""}`}
                    onClick={() => setForm({ ...form, max_latency_filter_ms: null })}
                  >
                    Без порога
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.max_latency_filter_ms === 800 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, max_latency_filter_ms: 800 })}
                  >
                    800 мс
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.max_latency_filter_ms === 1500 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, max_latency_filter_ms: 1500 })}
                  >
                    1500 мс
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.max_latency_filter_ms === 2500 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, max_latency_filter_ms: 2500 })}
                  >
                    2500 мс
                  </button>
                </div>
              </div>
            </div>

            <div className="vault-settings-subcard" style={{ marginTop: "0.6rem" }}>
              <div className="vault-settings-card__top">
                <div className="vault-settings-card__info">
                  <span className="vault-settings-card__sublabel">
                    Сортировать по скорости (от самых быстрых)
                  </span>
                  <p className="vault-settings-card__hint">
                    Ранжирует ключи хранилища по минимальной задержке (пинг / ping ms). Пользователи в подписках получают самые быстрые узлы первыми.
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle ios-switch ${isFastestActive ? "on" : ""}`}
                  aria-pressed={isFastestActive}
                  disabled={busy}
                  onClick={() =>
                    setForm({
                      ...form,
                      fastest_mode_enabled: !isFastestActive,
                    })
                  }
                />
              </div>
            </div>

            <div className="vault-settings-subcard">
              <div className="vault-settings-card__top">
                <div className="vault-settings-card__info">
                  <span className="vault-settings-card__sublabel">
                    Исключать недоступные и нестабильные узлы (unavailable / unstable)
                  </span>
                  <p className="vault-settings-card__hint">
                    Серверы со статусом «недоступен» или «нестабилен» автоматически исключаются из раздачи клиентам.
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle ios-switch ${isExcludeUnavailable ? "on" : ""}`}
                  aria-pressed={isExcludeUnavailable}
                  disabled={busy}
                  onClick={() =>
                    setForm({
                      ...form,
                      exclude_unavailable_keys: !isExcludeUnavailable,
                    })
                  }
                />
              </div>
            </div>

            <div className="vault-settings-subcard">
              <div className="vault-settings-card__top">
                <div className="vault-settings-card__info">
                  <span className="vault-settings-card__sublabel">
                    Не допускать меньше лимита конфигов (автопоиск триалов)
                  </span>
                  <p className="vault-settings-card__hint">
                    {currentFastestLimit > 0
                      ? `Если доступных конфигов в подписках станет меньше ${currentFastestLimit}, автоматически запустится поиск триалов и будет искать до набора ≥ ${currentFastestLimit} конфигов с автодобавлением в подписки.`
                      : "Укажите «Лимит конфигов в подписках» больше 0 (например, 40) — при падении числа доступных конфигов ниже лимита запустится автопоиск триалов с автодобавлением."}
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle ios-switch ${isMinLimitAutoHunt ? "on" : ""}`}
                  aria-pressed={isMinLimitAutoHunt}
                  aria-label="Не допускать меньше лимита конфигов"
                  disabled={busy}
                  onClick={() =>
                    setForm({
                      ...form,
                      auto_hunt_below_fastest_limit: !isMinLimitAutoHunt,
                    })
                  }
                />
              </div>
            </div>
          </div>

          {/* Card 3: Автообновление импортированных ссылок */}
          <div className="vault-settings-card">
            <div className="vault-settings-card__top">
              <div className="vault-settings-card__info">
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                  <span className="vault-settings-card__label">Автообновление импортированных ссылок</span>
                  <span className="pill pill-online" style={{ fontSize: "0.72rem", padding: "0.15rem 0.5rem" }}>
                    🔄 Подписки и вайтлисты
                  </span>
                </div>
                <p className="vault-settings-card__hint">
                  Как часто панель автоматически синхронизирует внешние URL подписок хранилища и белых списков для подгрузки свежих ключей и актуализации трафика.
                </p>
              </div>
            </div>

            <div className="vault-settings-grid" style={{ marginTop: "0.4rem" }}>
              <div className="vault-field">
                <span className="vault-field__label">Частота обновления (в минутах)</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={1}
                  max={10080}
                  value={form.sync_interval_minutes ?? 120}
                  disabled={busy}
                  placeholder="120 (каждые 2 часа)"
                  onChange={(e) =>
                    setForm({
                      ...form,
                      sync_interval_minutes: Math.max(1, Math.min(10080, Number(e.target.value) || 120)),
                    })
                  }
                />
                <div className="vault-settings-presets">
                  <span className="vault-settings-presets__label">Быстрый выбор:</span>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.sync_interval_minutes === 15 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 15 })}
                  >
                    15 мин
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.sync_interval_minutes === 30 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 30 })}
                  >
                    30 мин
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.sync_interval_minutes === 60 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 60 })}
                  >
                    1 час
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${(form.sync_interval_minutes ?? 120) === 120 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 120 })}
                  >
                    2 часа
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.sync_interval_minutes === 360 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 360 })}
                  >
                    6 часов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.sync_interval_minutes === 720 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 720 })}
                  >
                    12 часов
                  </button>
                  <button
                    type="button"
                    className={`vault-preset-btn ${form.sync_interval_minutes === 1440 ? "active" : ""}`}
                    onClick={() => setForm({ ...form, sync_interval_minutes: 1440 })}
                  >
                    24 часа
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Card 4: Расписание и сеть */}
          <div className="vault-settings-card">
            <div className="vault-settings-card__top">
              <div className="vault-settings-card__info">
                <span className="vault-settings-card__label">Автопроверка по расписанию</span>
                <p className="vault-settings-card__hint">
                  Периодическая фоновая проверка доступности всех активных узлов хранилища
                </p>
              </div>
              <button
                type="button"
                className={`toggle ios-switch ${form.auto_check_enabled ? "on" : ""}`}
                aria-pressed={form.auto_check_enabled}
                disabled={busy}
                onClick={() => setForm({ ...form, auto_check_enabled: !form.auto_check_enabled })}
              />
            </div>

            <div className="vault-settings-grid">
              <label className="vault-field">
                <span className="vault-field__label">Интервал проверки (мин)</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={1}
                  max={1440}
                  value={form.interval_minutes}
                  disabled={busy}
                  onChange={(e) =>
                    setForm({ ...form, interval_minutes: Math.max(1, Number(e.target.value) || 15) })
                  }
                />
              </label>

              <label className="vault-field">
                <span className="vault-field__label">Попыток на узел</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={1}
                  max={10}
                  value={form.attempts_per_check}
                  disabled={busy}
                  onChange={(e) =>
                    setForm({ ...form, attempts_per_check: Math.max(1, Number(e.target.value) || 2) })
                  }
                />
              </label>

              <label className="vault-field">
                <span className="vault-field__label">Таймаут попытки (сек)</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={3}
                  max={60}
                  value={form.attempt_timeout_sec}
                  disabled={busy}
                  onChange={(e) =>
                    setForm({ ...form, attempt_timeout_sec: Math.max(3, Number(e.target.value) || 4) })
                  }
                />
              </label>

              <label className="vault-field">
                <span className="vault-field__label">Антиспам Telegram (мин)</span>
                <input
                  className="input vault-field__input"
                  type="number"
                  min={5}
                  max={240}
                  value={form.notify_cooldown_minutes}
                  disabled={busy}
                  onChange={(e) =>
                    setForm({ ...form, notify_cooldown_minutes: Math.max(5, Number(e.target.value) || 45) })
                  }
                />
              </label>
            </div>

            <div className="vault-field" style={{ marginTop: "0.25rem" }}>
              <span className="vault-field__label">Тестовый URL</span>
              <input
                className="input vault-field__input"
                type="text"
                value={form.test_url}
                disabled={busy}
                placeholder="https://www.google.com/generate_204"
                onChange={(e) => setForm({ ...form, test_url: e.target.value })}
              />
              <div className="vault-settings-presets">
                <span className="vault-settings-presets__label">Быстрый выбор:</span>
                <button
                  type="button"
                  className="vault-preset-btn"
                  onClick={() => setForm({ ...form, test_url: "https://www.google.com/generate_204" })}
                >
                  Google 204
                </button>
                <button
                  type="button"
                  className="vault-preset-btn"
                  onClick={() => setForm({ ...form, test_url: "http://cp.cloudflare.com/generate_204" })}
                >
                  Cloudflare 204
                </button>
                <button
                  type="button"
                  className="vault-preset-btn"
                  onClick={() => setForm({ ...form, test_url: "https://ya.ru/generate_204" })}
                >
                  Yandex 204
                </button>
              </div>
            </div>
          </div>

          {/* Card 5: Уведомления */}
          <div className="vault-settings-card">
            <span className="vault-settings-card__label" style={{ marginBottom: "0.5rem", display: "block" }}>
              Оповещения администраторам в Telegram
            </span>
            <div className="vault-settings-toggle-list">
              <div className="vault-settings-subcard">
                <div className="vault-settings-card__top" style={{ alignItems: "center" }}>
                  <div className="vault-settings-card__info">
                    <span className="vault-settings-card__sublabel">Оповещать при недоступности узла</span>
                  </div>
                  <button
                    type="button"
                    className={`toggle ios-switch ${form.notify_on_unavailable ? "on" : ""}`}
                    aria-pressed={form.notify_on_unavailable}
                    aria-label="Оповещать при недоступности узла"
                    disabled={busy}
                    onClick={() => setForm({ ...form, notify_on_unavailable: !form.notify_on_unavailable })}
                  />
                </div>
              </div>

              <div className="vault-settings-subcard">
                <div className="vault-settings-card__top" style={{ alignItems: "center" }}>
                  <div className="vault-settings-card__info">
                    <span className="vault-settings-card__sublabel">Оповещать при восстановлении связи</span>
                  </div>
                  <button
                    type="button"
                    className={`toggle ios-switch ${form.notify_on_recovery ? "on" : ""}`}
                    aria-pressed={form.notify_on_recovery}
                    aria-label="Оповещать при восстановлении связи"
                    disabled={busy}
                    onClick={() => setForm({ ...form, notify_on_recovery: !form.notify_on_recovery })}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="modal-footer vault-settings-modal__footer">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void onSave(form)}
          >
            {busy ? "Сохранение..." : "Сохранить настройки"}
          </button>
        </div>
      </div>
    </div>
  );
}
