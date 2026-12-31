import { useEffect, useMemo, useState } from "react";
import {
  fetchConfigVaultCascadeStatus,
  listServers,
  syncConfigVaultCascade,
  type ConfigVaultCascadeDto,
  type ConfigVaultCascadePatchDto,
  type ConfigVaultCascadeStatusDto,
  type ConfigVaultCascadeSyncResultDto,
  type ConfigVaultKeyDto,
  type ServerDto,
} from "../../api";
import { CascadeBoltIcon } from "./VaultIcons";

const DEFAULT_CASCADE_SNI =
  String(import.meta.env.VITE_DEFAULT_CASCADE_SNI ?? "").trim() || "addons.mozilla.org";

const DEFAULT_CASCADE_FORM: ConfigVaultCascadeDto = {
  enabled: false,
  server_id: null,
  host: "",
  ssh_port: 22,
  ssh_user: "root",
  ssh_password_configured: false,
  ssh_host_key_sha256: "",
  auto_port: 8442,
  main_port: 8443,
  ai_port: 8444,
  api_port: 10089,
  sni: DEFAULT_CASCADE_SNI,
  reality_private_key_configured: false,
  reality_public_key: "",
  reality_short_id: "",
  fingerprint: "firefox",
  max_trials: 10,
  key_ids: [],
  auto_entry_enabled: true,
  ai_entry_enabled: true,
  hide_direct_vault_keys: false,
  cascade_panel_servers: true,
  memory_limit_mb: 256,
  auto_label: "🇪🇺 ⚡ KK-Auto",
  main_label: "🇷🇺 ⚡ KK-VPN",
  ai_label: "🇷🇺 ✨ KK-VPN +AI",
  last_synced_at: null,
  last_sync_status: null,
  last_sync_error: null,
  last_synced_outbounds_count: 0,
  last_synced_ai_outbounds_count: 0,
  last_synced_users_count: 0,
};

type KeyListFilter = "all" | "in_cascade" | "available" | "ai";

function parseKeyIdsInput(raw: string): number[] {
  const out: number[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const n = Math.floor(Number(part.trim()));
    if (Number.isFinite(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

function formatSyncTime(iso?: string | null): string {
  if (!iso) return "не выполнялась";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTimer(sec: number): string {
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

export type ConfigVaultCascadeModalProps = {
  isOpen: boolean;
  onClose: () => void;
  cascade?: ConfigVaultCascadeDto;
  keys?: ConfigVaultKeyDto[];
  cascadeStatus?: ConfigVaultCascadeStatusDto | null;
  onSave: (patch: ConfigVaultCascadePatchDto, opts?: { keepOpen?: boolean }) => Promise<void>;
  onCascadeSynced?: () => Promise<unknown>;
  busy: boolean;
};

export default function ConfigVaultCascadeModal({
  isOpen,
  onClose,
  cascade,
  keys = [],
  cascadeStatus,
  onSave,
  onCascadeSynced,
  busy,
}: ConfigVaultCascadeModalProps) {
  const [form, setForm] = useState<ConfigVaultCascadeDto>({
    ...DEFAULT_CASCADE_FORM,
    ...(cascade ?? {}),
    key_ids: [...(cascade?.key_ids ?? [])],
  });
  const [sshPassword, setSshPassword] = useState("");
  const [keyIdsText, setKeyIdsText] = useState((cascade?.key_ids ?? []).join(", "));
  const [keySearch, setKeySearch] = useState("");
  const [keyFilter, setKeyFilter] = useState<KeyListFilter>("all");
  const [servers, setServers] = useState<ServerDto[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<ConfigVaultCascadeSyncResultDto | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveSync, setLiveSync] = useState<NonNullable<ConfigVaultCascadeStatusDto["live_sync"]> | null>(null);
  const [showLog, setShowLog] = useState(true);

  useEffect(() => {
    const next: ConfigVaultCascadeDto = {
      ...DEFAULT_CASCADE_FORM,
      ...(cascade ?? {}),
      key_ids: [...(cascade?.key_ids ?? [])],
    };
    setForm(next);
    setKeyIdsText(next.key_ids.join(", "));
    setSshPassword("");
  }, [cascade, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setSyncResult(null);
      setKeySearch("");
      setKeyFilter("all");
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void listServers()
      .then((list) => {
        if (!cancelled) setServers(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !syncing) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, busy, syncing, onClose]);

  useEffect(() => {
    if (!syncing) {
      setElapsedSec(0);
      setLiveSync(null);
      return;
    }
    const started = Date.now();
    setElapsedSec(0);
    const secTimer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    let stopped = false;
    const pollStatus = () => {
      void fetchConfigVaultCascadeStatus()
        .then((res) => {
          if (!stopped && res?.status?.live_sync) {
            setLiveSync(res.status.live_sync);
          }
        })
        .catch(() => undefined);
    };
    pollStatus();
    const pollTimer = window.setInterval(pollStatus, 1200);
    return () => {
      stopped = true;
      window.clearInterval(secTimer);
      window.clearInterval(pollTimer);
    };
  }, [syncing]);

  const parsedManualIds = useMemo(() => parseKeyIdsInput(keyIdsText), [keyIdsText]);

  const filteredKeys = useMemo(() => {
    const q = keySearch.trim().toLowerCase();
    const pickedSet = new Set(parsedManualIds);
    return keys
      .filter((k) => {
        if (!k.active) return false;
        if (keyFilter === "in_cascade" && !k.in_cascade && !pickedSet.has(k.id)) return false;
        if (keyFilter === "available" && k.last_check_status !== "available") return false;
        if (keyFilter === "ai" && !k.gemini_available) return false;
        if (q) {
          const hit =
            String(k.id).includes(q) ||
            k.name.toLowerCase().includes(q) ||
            (k.group_name ?? "").toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ap = pickedSet.has(a.id) ? 0 : a.in_cascade ? 1 : 2;
        const bp = pickedSet.has(b.id) ? 0 : b.in_cascade ? 1 : 2;
        if (ap !== bp) return ap - bp;
        const al = a.last_check_latency_ms ?? 999999;
        const bl = b.last_check_latency_ms ?? 999999;
        return al - bl || a.id - b.id;
      });
  }, [keys, keySearch, keyFilter, parsedManualIds]);

  if (!isOpen) return null;

  const isActive = Boolean(form.enabled);
  const autoPortVal = form.auto_port ?? 8442;
  const hasPortConflict =
    isActive &&
    ((form.ai_entry_enabled !== false && form.main_port === form.ai_port) ||
      form.api_port === form.main_port ||
      (form.ai_entry_enabled !== false && form.api_port === form.ai_port) ||
      (form.auto_entry_enabled !== false &&
        (autoPortVal === form.main_port ||
          (form.ai_entry_enabled !== false && autoPortVal === form.ai_port) ||
          autoPortVal === form.api_port)));

  const buildPatch = (): ConfigVaultCascadePatchDto => {
    const patch: ConfigVaultCascadePatchDto = {
      ...form,
      key_ids: parsedManualIds,
    };
    if (sshPassword.trim()) {
      patch.ssh_password = sshPassword;
    }
    return patch;
  };

  const toggleKeyId = (id: number) => {
    const next = parsedManualIds.includes(id)
      ? parsedManualIds.filter((x) => x !== id)
      : [...parsedManualIds, id];
    setForm({ ...form, key_ids: next });
    setKeyIdsText(next.join(", "));
  };

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    setShowLog(true);
    try {
      await onSave(buildPatch(), { keepOpen: true });
      const res = await syncConfigVaultCascade();
      setSyncResult(res);
      if (res.cascade) {
        setForm({
          ...DEFAULT_CASCADE_FORM,
          ...res.cascade,
          key_ids: [...(res.cascade.key_ids ?? [])],
        });
        setKeyIdsText((res.cascade.key_ids ?? []).join(", "));
      }
      if (onCascadeSynced) await onCascadeSynced();
    } catch (e) {
      setSyncResult({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        outbounds_count: 0,
        ai_outbounds_count: 0,
        users_count: 0,
        pool_mode: "auto",
        selected_key_ids: [],
        logs: [],
      });
    } finally {
      setSyncing(false);
    }
  };

  const selectedServer = form.server_id != null ? servers.find((s) => s.id === form.server_id) : null;
  const bridgeDisplay = selectedServer?.host || cascadeStatus?.bridge_host || form.host.trim() || "не задан";
  const lastOutbounds = syncResult?.ok ? syncResult.outbounds_count : (cascadeStatus?.last_synced_outbounds_count ?? form.last_synced_outbounds_count);
  const lastAi = syncResult?.ok ? syncResult.ai_outbounds_count : (cascadeStatus?.last_synced_ai_outbounds_count ?? form.last_synced_ai_outbounds_count);
  const lastUsers = syncResult?.ok ? syncResult.users_count : (cascadeStatus?.last_synced_users_count ?? form.last_synced_users_count);

  const syncStatusKind = syncing
    ? "syncing"
    : !isActive
      ? "off"
      : syncResult
        ? syncResult.ok
          ? "ok"
          : "fail"
        : cascadeStatus?.last_sync_status === "fail"
          ? "fail"
          : cascadeStatus?.last_sync_status === "ok"
            ? "ok"
            : "idle";

  const statusLabel =
    syncStatusKind === "syncing"
      ? "Синхронизация"
      : syncStatusKind === "off"
        ? "Выключен"
        : syncStatusKind === "ok"
          ? "Активен"
          : syncStatusKind === "fail"
            ? "Ошибка синка"
            : "Не синхронизирован";

  const lastErrorText = syncResult && !syncResult.ok ? syncResult.error : cascadeStatus?.last_sync_error;
  const inCascadeCount = keys.filter((k) => k.active && k.in_cascade).length;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => e.target === e.currentTarget && !busy && !syncing && onClose()}
    >
      <div className="modal vault-modal vcd-modal" role="dialog" aria-modal="true" aria-label="Умный Авто-Каскад">
        {/* Header */}
        <div className="modal-head vcd-head">
          <div className="vcd-head__title-wrap">
            <div className={`vcd-head__icon ${isActive ? "is-active" : ""}`}>
              <CascadeBoltIcon size={18} />
            </div>
            <div>
              <h2 className="vcd-head__title">Умный Авто-Каскад (KK-VPN)</h2>
              <p className="vcd-head__subtitle">
                Единый Reality-вход на РУ-мосте с балансировкой (leastPing) и автопроверкой YouTube + Telegram
              </p>
            </div>
          </div>

          <div className="vcd-head__controls">
            <label className="vcd-master-switch">
              <span className="vcd-master-switch__label">{isActive ? "Включён" : "Выключен"}</span>
              <button
                type="button"
                className={`toggle ios-switch ${isActive ? "on" : ""}`}
                aria-pressed={isActive}
                aria-label={isActive ? "Выключить каскад" : "Включить каскад"}
                disabled={busy || syncing}
                onClick={() => setForm({ ...form, enabled: !isActive })}
              />
            </label>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              disabled={busy || syncing}
              aria-label="Закрыть"
            >
              ×
            </button>
          </div>
        </div>

        {/* Engineering Telemetry Strip */}
        <div className="vcd-telemetry">
          <span className={`vcd-status-chip vcd-status-chip--${syncStatusKind}`}>
            <span className="vcd-status-chip__dot" aria-hidden />
            {statusLabel}
          </span>

          <div className="vcd-telemetry__items">
            <span className="vcd-spec">
              <span className="vcd-spec__k">Мост</span>
              <code className="vcd-spec__v">{bridgeDisplay}</code>
            </span>
            <span className="vcd-spec">
              <span className="vcd-spec__k">Входы</span>
              <code className="vcd-spec__v">
                {form.auto_entry_enabled !== false ? `${autoPortVal} Auto` : "Auto выкл"} · {form.main_port} Main
                {form.ai_entry_enabled !== false ? ` · ${form.ai_port} +AI` : ""}
              </code>
            </span>
            <span className="vcd-spec">
              <span className="vcd-spec__k">Пул</span>
              <code className="vcd-spec__v">
                {lastOutbounds}/{form.max_trials} триалов · AI {lastAi} · {lastUsers} кл.
              </code>
            </span>
            <span className="vcd-spec">
              <span className="vcd-spec__k">Синк</span>
              <span className="vcd-spec__v">{formatSyncTime(cascadeStatus?.last_synced_at ?? form.last_synced_at)}</span>
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="modal-body vcd-body">
          {!isActive ? (
            <div className="vcd-disabled-state">
              <div className="vcd-disabled-state__content">
                <h3>Каскадная маршрутизация отключена</h3>
                <p>
                  Пользователи получают прямые конфиги из хранилища. При включении трафик пойдёт через РУ-мост{" "}
                  <strong>KK-Auto</strong> и <strong>KK-VPN</strong> с автоматическим отбором самых быстрых
                  триалов, открывающих YouTube и Telegram.
                </p>
              </div>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => setForm({ ...form, enabled: true })}
              >
                Включить каскад
              </button>
            </div>
          ) : (
            <div className="vcd-columns">
              {/* Left Column: Infrastructure, Ports & Routing */}
              <div className="vcd-col">
                <section className="vcd-box">
                  <div className="vcd-box__head">
                    <h3 className="vcd-box__title">РУ-сервер-мост</h3>
                    <span className="vcd-box__meta">
                      {form.server_id != null ? "Сервер панели" : "Внешний SSH"}
                    </span>
                  </div>

                  <div className="vcd-field">
                    <label className="vcd-field__label" htmlFor="vcd-bridge-select">
                      Узел для запуска Xray-каскада
                    </label>
                    <select
                      id="vcd-bridge-select"
                      className="input vcd-input"
                      value={form.server_id ?? ""}
                      disabled={busy || syncing}
                      onChange={(e) => {
                        const v = e.target.value;
                        setForm({ ...form, server_id: v ? Number(v) : null });
                      }}
                    >
                      <option value="">Указать вручную (IP / SSH)</option>
                      {servers.map((s) => (
                        <option key={s.id} value={s.id}>
                          #{s.id} · {s.name || s.host} ({s.host})
                        </option>
                      ))}
                    </select>
                  </div>

                  {form.server_id == null && (
                    <div className="vcd-grid vcd-grid--2 vcd-mt-sm">
                      <label className="vcd-field">
                        <span className="vcd-field__label">IP / Хост</span>
                        <input
                          className="input vcd-input vcd-mono"
                          type="text"
                          value={form.host}
                          disabled={busy || syncing}
                          placeholder="203.0.113.10"
                          onChange={(e) => setForm({ ...form, host: e.target.value })}
                        />
                      </label>
                      <label className="vcd-field">
                        <span className="vcd-field__label">SSH порт</span>
                        <input
                          className="input vcd-input vcd-mono"
                          type="number"
                          min={1}
                          max={65535}
                          value={form.ssh_port}
                          disabled={busy || syncing}
                          onChange={(e) => setForm({ ...form, ssh_port: Math.max(1, Number(e.target.value) || 22) })}
                        />
                      </label>
                      <label className="vcd-field">
                        <span className="vcd-field__label">SSH пользователь</span>
                        <input
                          className="input vcd-input vcd-mono"
                          type="text"
                          value={form.ssh_user}
                          disabled={busy || syncing}
                          onChange={(e) => setForm({ ...form, ssh_user: e.target.value })}
                        />
                      </label>
                      <label className="vcd-field">
                        <span className="vcd-field__label">SSH пароль</span>
                        <input
                          className="input vcd-input"
                          type="password"
                          value={sshPassword}
                          disabled={busy || syncing}
                          placeholder={form.ssh_password_configured ? "•••••• (сохранён)" : "Введите пароль"}
                          onChange={(e) => setSshPassword(e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                </section>

                <section className="vcd-box">
                  <div className="vcd-box__head">
                    <h3 className="vcd-box__title">Порты и параметры Xray Reality</h3>
                    <span className="vcd-box__meta">не используйте порт 443</span>
                  </div>

                  <div className="vcd-grid vcd-grid--3">
                    <label className="vcd-field">
                      <span className="vcd-field__label">KK-Auto (#1)</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="number"
                        min={1}
                        max={65535}
                        value={autoPortVal}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, auto_port: Math.max(1, Number(e.target.value) || 8442) })}
                      />
                    </label>
                    <label className="vcd-field">
                      <span className="vcd-field__label">KK Main</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="number"
                        min={1}
                        max={65535}
                        value={form.main_port}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, main_port: Math.max(1, Number(e.target.value) || 8443) })}
                      />
                    </label>
                    <label className="vcd-field">
                      <span className="vcd-field__label">KK +AI</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="number"
                        min={1}
                        max={65535}
                        value={form.ai_port}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, ai_port: Math.max(1, Number(e.target.value) || 8444) })}
                      />
                    </label>
                  </div>

                  <div className="vcd-grid vcd-grid--2 vcd-mt-sm">
                    <label className="vcd-field">
                      <span className="vcd-field__label">SNI (Reality)</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="text"
                        value={form.sni}
                        disabled={busy || syncing}
                        placeholder={DEFAULT_CASCADE_SNI}
                        onChange={(e) => setForm({ ...form, sni: e.target.value })}
                      />
                    </label>
                    <label className="vcd-field">
                      <span className="vcd-field__label">RAM лимит (GOMEMLIMIT, МБ)</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="number"
                        min={64}
                        max={4096}
                        value={form.memory_limit_mb}
                        disabled={busy || syncing}
                        onChange={(e) =>
                          setForm({ ...form, memory_limit_mb: Math.max(64, Math.min(4096, Number(e.target.value) || 256)) })
                        }
                      />
                    </label>
                    <label className="vcd-field">
                      <span className="vcd-field__label">Reality Public Key</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="text"
                        value={form.reality_public_key}
                        disabled={busy || syncing}
                        placeholder="Авто при установке"
                        onChange={(e) => setForm({ ...form, reality_public_key: e.target.value })}
                      />
                    </label>
                    <label className="vcd-field">
                      <span className="vcd-field__label">Reality Short ID (hex)</span>
                      <input
                        className="input vcd-input vcd-mono"
                        type="text"
                        value={form.reality_short_id}
                        disabled={busy || syncing}
                        placeholder="Авто"
                        onChange={(e) => setForm({ ...form, reality_short_id: e.target.value })}
                      />
                    </label>
                  </div>

                  {hasPortConflict && (
                    <div className="vcd-inline-error vcd-mt-sm">
                      Конфликт портов: входы KK-Auto, основной, +AI и Stats API должны использовать разные порты.
                    </div>
                  )}
                </section>

                <section className="vcd-box">
                  <div className="vcd-box__head">
                    <h3 className="vcd-box__title">Выдача в подписках</h3>
                    <span className="vcd-box__meta">порядок и видимость</span>
                  </div>

                  <div className="vcd-check-list">
                    <label className="vcd-check-item">
                      <input
                        type="checkbox"
                        checked={form.auto_entry_enabled !== false}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, auto_entry_enabled: e.target.checked })}
                      />
                      <span>
                        Первый сервер <strong>«🇪🇺 ⚡ KK-Auto»</strong> — самый быстрый узел
                      </span>
                    </label>
                    <label className="vcd-check-item">
                      <input
                        type="checkbox"
                        checked={form.ai_entry_enabled !== false}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, ai_entry_enabled: e.target.checked })}
                      />
                      <span>
                        Отдельный вход <strong>«✨ KK-VPN +AI»</strong> для AI-триалов
                      </span>
                    </label>
                    <label className="vcd-check-item">
                      <input
                        type="checkbox"
                        checked={form.cascade_panel_servers !== false}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, cascade_panel_servers: e.target.checked })}
                      />
                      <span>Проводить серверы панели через каскад (KK-серверы)</span>
                    </label>
                    <label className="vcd-check-item">
                      <input
                        type="checkbox"
                        checked={form.hide_direct_vault_keys === true}
                        disabled={busy || syncing}
                        onChange={(e) => setForm({ ...form, hide_direct_vault_keys: e.target.checked })}
                      />
                      <span>Скрывать прямые триалы (отдавать только KK-каскад)</span>
                    </label>
                  </div>
                </section>
              </div>

              {/* Right Column: Trial Pool Selection & Sync Control */}
              <div className="vcd-col">
                <section className="vcd-box vcd-box--grow">
                  <div className="vcd-box__head">
                    <h3 className="vcd-box__title">Пул триалов</h3>
                    <span className={`vcd-mode-tag ${parsedManualIds.length > 0 ? "is-manual" : ""}`}>
                      {parsedManualIds.length > 0
                        ? `Ручной выбор: ${parsedManualIds.length} шт.`
                        : `Автоотбор: до ${form.max_trials} с YT + TG`}
                    </span>
                  </div>

                  <div className="vcd-pool-controls">
                    <div className="vcd-field vcd-field--compact">
                      <label className="vcd-field__label" htmlFor="vcd-max-trials">
                        Лимит триалов
                      </label>
                      <div className="vcd-limit-row">
                        <div className="vcd-limit-input-wrap">
                          <input
                            id="vcd-max-trials"
                            className="input vcd-input vcd-mono"
                            type="number"
                            min={1}
                            max={50}
                            value={form.max_trials}
                            disabled={busy || syncing}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                max_trials: Math.max(1, Math.min(50, Number(e.target.value) || 5)),
                              })
                            }
                          />
                        </div>
                        <div className="vcd-seg">
                          {[3, 5, 10, 15, 20].map((n) => (
                            <button
                              key={n}
                              type="button"
                              className={`vcd-seg__btn ${form.max_trials === n ? "is-active" : ""}`}
                              disabled={busy || syncing}
                              onClick={() => setForm({ ...form, max_trials: n })}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="vcd-field vcd-field--compact">
                      <label className="vcd-field__label" htmlFor="vcd-manual-ids">
                        ID конфигов вручную (пусто = автоотбор по скорости)
                      </label>
                      <div className="vcd-id-input-row">
                        <input
                          id="vcd-manual-ids"
                          className="input vcd-input vcd-mono"
                          type="text"
                          value={keyIdsText}
                          disabled={busy || syncing}
                          placeholder="Автоотбор (или: 1291, 1451, 3022)"
                          onChange={(e) => {
                            setKeyIdsText(e.target.value);
                            setForm({ ...form, key_ids: parseKeyIdsInput(e.target.value) });
                          }}
                        />
                        {parsedManualIds.length > 0 && (
                          <button
                            type="button"
                            className="vcd-clear-btn"
                            disabled={busy || syncing}
                            onClick={() => {
                              setKeyIdsText("");
                              setForm({ ...form, key_ids: [] });
                            }}
                          >
                            Авто
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Filter + Key Table */}
                  <div className="vcd-table-toolbar">
                    <div className="vcd-table-search-wrap">
                      <input
                        className="input vcd-input"
                        type="text"
                        placeholder="Поиск по #ID, названию, группе…"
                        value={keySearch}
                        onChange={(e) => setKeySearch(e.target.value)}
                      />
                    </div>
                    <div className="vcd-seg" role="group" aria-label="Фильтр ключей">
                      {(
                        [
                          { id: "all", label: "Все" },
                          { id: "in_cascade", label: `В каскаде (${inCascadeCount})` },
                          { id: "available", label: "Живые" },
                          { id: "ai", label: "+AI" },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          className={`vcd-seg__btn ${keyFilter === tab.id ? "is-active" : ""}`}
                          onClick={() => setKeyFilter(tab.id)}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="vcd-table-wrap">
                    <table className="vcd-table">
                      <thead>
                        <tr>
                          <th className="vcd-th-id">#ID</th>
                          <th>Конфиг</th>
                          <th className="vcd-th-lat">Пинг</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredKeys.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="vcd-table-empty">
                              Подходящие активные конфиги не найдены
                            </td>
                          </tr>
                        ) : (
                          filteredKeys.slice(0, 60).map((k) => {
                            const picked = parsedManualIds.includes(k.id);
                            const lat = k.last_check_latency_ms != null ? Math.round(k.last_check_latency_ms) : null;
                            const statusCls =
                              k.last_check_status === "available"
                                ? "ok"
                                : k.last_check_status === "unstable"
                                  ? "warn"
                                  : k.last_check_status === "unavailable"
                                    ? "danger"
                                    : "muted";
                            return (
                              <tr
                                key={k.id}
                                className={`vcd-row ${picked ? "is-picked" : ""} ${k.in_cascade ? "is-in-cascade" : ""}`}
                                onClick={() => !busy && !syncing && toggleKeyId(k.id)}
                                title="Нажмите, чтобы добавить или убрать конфиг из ручного списка"
                              >
                                <td className="vcd-td-id">
                                  <div className="vcd-td-id__inner">
                                    <input
                                      type="checkbox"
                                      checked={picked}
                                      disabled={busy || syncing}
                                      onChange={() => {}}
                                      aria-label={`Выбрать конфиг #${k.id}`}
                                    />
                                    <code>#{k.id}</code>
                                  </div>
                                </td>
                                <td className="vcd-td-name">
                                  <div className="vcd-td-name__inner">
                                    <span className="vcd-name-text">{k.name}</span>
                                    {k.gemini_available && <span className="vcd-tag vcd-tag--ai">+AI</span>}
                                    {k.in_cascade && <span className="vcd-tag vcd-tag--live">⚡</span>}
                                  </div>
                                </td>
                                <td className="vcd-td-lat">
                                  <span className={`vcd-dot vcd-dot--${statusCls}`} aria-hidden />
                                  <span className={`vcd-lat vcd-lat--${statusCls}`}>
                                    {lat != null ? `${lat} мс` : "—"}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="vcd-box">
                  <div className="vcd-sync-actions">
                    <button
                      type="button"
                      className="btn primary vcd-sync-btn"
                      disabled={busy || syncing || hasPortConflict}
                      onClick={() => void handleSync()}
                    >
                      {syncing ? (
                        <>
                          <span className="vcd-spinner" aria-hidden />
                          <span>Синхронизация… {formatTimer(elapsedSec)}</span>
                        </>
                      ) : (
                        <>
                          <CascadeBoltIcon size={14} />
                          <span>Сохранить и синхронизировать</span>
                        </>
                      )}
                    </button>
                    {((liveSync?.logs && liveSync.logs.length > 0) ||
                      (syncResult?.logs && syncResult.logs.length > 0)) && (
                      <button
                        type="button"
                        className="btn btn-sm vcd-log-toggle"
                        onClick={() => setShowLog((v) => !v)}
                      >
                        {showLog ? "Скрыть лог" : "Показать лог"}
                      </button>
                    )}
                  </div>

                  {!hasPortConflict && !syncing && lastErrorText && (
                    <div className="vcd-inline-error vcd-mt-sm">Последняя ошибка: {lastErrorText}</div>
                  )}

                  {syncing && (
                    <div className="vcd-live-box vcd-mt-sm">
                      <div className="vcd-live-box__head">
                        <span className="vcd-live-box__stage">
                          <span className="vcd-live-dot" aria-hidden />
                          {liveSync?.stage
                            ? `Шаг ${liveSync.step}/${liveSync.total_steps}: ${liveSync.stage}`
                            : "Сохранение настроек и подключение к РУ-мосту…"}
                        </span>
                        <span className="vcd-live-box__timer">{formatTimer(elapsedSec)}</span>
                      </div>
                      <div className="vcd-progress">
                        <div
                          className="vcd-progress__fill"
                          style={{
                            width: `${Math.max(12, Math.min(95, Math.round(((liveSync?.step || 1) / (liveSync?.total_steps || 5)) * 100)))}%`,
                          }}
                        />
                      </div>
                      {showLog && liveSync?.logs && liveSync.logs.length > 0 && (
                        <pre className="vcd-log">{liveSync.logs.join("\n")}</pre>
                      )}
                    </div>
                  )}

                  {syncResult && !syncing && (
                    <div className={`vcd-result-box ${syncResult.ok ? "is-ok" : "is-fail"} vcd-mt-sm`}>
                      <div className="vcd-result-box__title">
                        {syncResult.ok
                          ? `✓ Каскад запущен на ${syncResult.host}:${syncResult.main_port} (триалов: ${syncResult.outbounds_count}, AI: ${syncResult.ai_outbounds_count}, клиентов: ${syncResult.users_count})`
                          : `✕ ${syncResult.error || "Ошибка синхронизации"}`}
                      </div>
                      {showLog && syncResult.logs.length > 0 && (
                        <pre className="vcd-log">{syncResult.logs.join("\n")}</pre>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer vcd-footer">
          <span className="vcd-footer__hint">
            Параметры выдачи подписок применяются сразу после «Сохранить»; Xray на мосте — по «Синхронизировать».
          </span>
          <div className="vcd-footer__actions">
            <button type="button" className="btn" disabled={busy || syncing} onClick={onClose}>
              Закрыть
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy || syncing || hasPortConflict}
              onClick={() => void onSave(buildPatch())}
            >
              {busy ? "Сохранение…" : "Сохранить"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
