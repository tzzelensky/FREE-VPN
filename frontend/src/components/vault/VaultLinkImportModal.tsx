import { useMemo, useState } from "react";
import type { ConfigVaultUrlPreviewItem, SubscriptionUserInfoDto, VlessCheckStatusDto } from "../../api";
import { useModalEscape } from "../../hooks/useModalEscape";
import { LinkChainIcon } from "./VaultIcons";
import { formatVaultSubscriptionTraffic, formatVaultSubscriptionDays } from "../../lib/vaultUtils";

export type VaultLinkImportModalProps = {
  isOpen: boolean;
  onClose: () => void;
  step: "url" | "loading" | "select";
  url: string;
  onUrlChange: (url: string) => void;
  text: string;
  onTextChange: (text: string) => void;
  createGroup: boolean;
  onCreateGroupChange: (create: boolean) => void;
  groupName: string;
  onGroupNameChange: (name: string) => void;
  notifyOnExpiry?: boolean;
  onNotifyOnExpiryChange?: (notify: boolean) => void;
  expiryNotifyDate?: string;
  onExpiryNotifyDateChange?: (date: string) => void;
  whitelistOnly?: boolean;
  onWhitelistOnlyChange?: (wl: boolean) => void;
  userInfo?: SubscriptionUserInfoDto | null;
  items: ConfigVaultUrlPreviewItem[];
  selected: Set<string>;
  onToggleItem: (id: string, checked: boolean) => void;
  onSelectAll: (onlyNew: boolean) => void;
  onDeselectAll: () => void;
  checkResults: Record<
    string,
    { status: VlessCheckStatusDto; latency_ms: number | null; error?: string | null }
  >;
  checking: boolean;
  onCheckKazan: () => void | Promise<void>;
  onTransferToWhitelist?: (items?: ConfigVaultUrlPreviewItem[]) => void | Promise<void>;
  onConfirm: (items?: ConfigVaultUrlPreviewItem[]) => void | Promise<void>;
  onSubmitUrl: () => void | Promise<void>;
  error: string | null;
  busy: boolean;
  onResetToUrl: () => void;
  onUpdateItemName?: (id: string, newName: string) => void;
};

export default function VaultLinkImportModal({
  isOpen,
  onClose,
  step,
  url,
  onUrlChange,
  text,
  onTextChange,
  createGroup,
  onCreateGroupChange,
  groupName,
  onGroupNameChange,
  notifyOnExpiry,
  onNotifyOnExpiryChange,
  expiryNotifyDate,
  onExpiryNotifyDateChange,
  whitelistOnly,
  onWhitelistOnlyChange,
  userInfo,
  items,
  selected,
  onToggleItem,
  onSelectAll,
  onDeselectAll,
  checkResults,
  checking,
  onCheckKazan,
  onTransferToWhitelist,
  onConfirm,
  onSubmitUrl,
  error,
  busy,
  onResetToUrl,
  onUpdateItemName,
}: VaultLinkImportModalProps) {
  const [showPaste, setShowPaste] = useState(false);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "new" | "ok" | "fail">("all");
  const [copiedUri, setCopiedUri] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>("");

  const startEditing = (item: ConfigVaultUrlPreviewItem, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditingId(item.id);
    setEditingName(item.display_name || "VPN");
  };

  const commitEditing = (item: ConfigVaultUrlPreviewItem) => {
    const trimmed = editingName.trim();
    if (trimmed && onUpdateItemName) {
      onUpdateItemName(item.id, trimmed);
    }
    setEditingId(null);
  };

  const flushEditing = (): ConfigVaultUrlPreviewItem[] => {
    if (!editingId) return items;
    const trimmed = editingName.trim();
    if (trimmed && onUpdateItemName) {
      onUpdateItemName(editingId, trimmed);
      const updated = items.map((it) => (it.id === editingId ? { ...it, display_name: trimmed } : it));
      setEditingId(null);
      return updated;
    }
    setEditingId(null);
    return items;
  };

  const cancelEditing = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setEditingId(null);
  };

  useModalEscape(onClose, isOpen && step !== "loading");

  // Statistics for preview header
  const stats = useMemo(() => {
    const total = items.length;
    const newItems = items.filter((x) => !x.already_exists).length;
    const existing = items.filter((x) => x.already_exists).length;
    const checkedCount = Object.keys(checkResults).length;
    const availableCount = Object.values(checkResults).filter((r) => r.status === "available").length;
    const failedCount = Object.values(checkResults).filter((r) => r.status === "unavailable").length;

    return { total, newItems, existing, checkedCount, availableCount, failedCount };
  }, [items, checkResults]);

  // Filtered items based on search and status tabs
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filterMode === "new" && item.already_exists) return false;
      const res = checkResults[item.uri];
      if (filterMode === "ok" && res?.status !== "available") return false;
      if (filterMode === "fail" && res?.status !== "unavailable") return false;

      if (!q) return true;
      const name = (item.display_name || "").toLowerCase();
      const orig = (item.original_name || "").toLowerCase();
      const addr = `${item.address}:${item.port}`.toLowerCase();
      const proto = (item.protocol || "").toLowerCase();
      return name.includes(q) || orig.includes(q) || addr.includes(q) || proto.includes(q);
    });
  }, [items, search, filterMode, checkResults]);

  const handleCopyUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(uri);
      setTimeout(() => setCopiedUri(null), 1800);
    } catch {
      /* ignore */
    }
  };

  if (!isOpen) return null;

  const title = "Импорт из ссылки в Хранилище";

  return (
    <div className="modal-backdrop vault-link-import-backdrop">
      <div
        className={`modal vault-modal vault-link-import-modal vault-link-import-modal--${step}`}
        role="dialog"
        aria-labelledby="vault-link-import-title"
      >
        {/* Header */}
        <div className="modal-head vault-link-import-head">
          <div className="vault-link-import-head__main">
            <div className="vault-link-import-head__icon" aria-hidden>
              <LinkChainIcon size={20} />
            </div>
            <div>
              <h2 id="vault-link-import-title" className="vault-link-import-head__title">
                {title}
              </h2>
              <p className="vault-link-import__sub">
                {step === "url"
                  ? "Укажите ссылку на подписку (VLESS / Trojan / Hysteria2) для разбора конфигураций"
                  : step === "loading"
                    ? "Скачиваем и парсим конфигурации…"
                    : `Шаг 2 из 2: предпросмотр узлов (${items.length} найдено, ${selected.size} выбрано)`}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close"
            disabled={step === "loading"}
            onClick={onClose}
            aria-label="Закрыть"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="modal-body vault-link-import__body">
          {/* STEP 1: URL & Settings */}
          {step === "url" && (
            <div className="vault-link-import__step vault-link-import__step--in" key="url">
              {error && <div className="vault-link-import__err">{error}</div>}

              <div className="vault-link-input-group">
                <label className="field" style={{ margin: 0 }}>
                  <span className="vault-link-input-label" style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                    <LinkChainIcon size={15} />
                    <span>Ссылка на подписку</span>
                  </span>
                  <div className="vault-input-with-action">
                    <input
                      className="input vault-link-primary-input"
                      type="url"
                      autoFocus
                      placeholder="https://provider.domain/sub/vless/..."
                      value={url}
                      onChange={(e) => onUrlChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void onSubmitUrl();
                        }
                      }}
                    />
                    {url && (
                      <button
                        type="button"
                        className="vault-input-clear-btn"
                        onClick={() => onUrlChange("")}
                        title="Очистить"
                        aria-label="Очистить поле ссылки"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </label>
              </div>

              {/* Group & Auto-sync card */}
              <div className="vault-import-group-card">
                <label className="vault-import-group-switch">
                  <input
                    type="checkbox"
                    checked={createGroup}
                    onChange={(e) => onCreateGroupChange(e.target.checked)}
                  />
                  <div className="vault-import-group-switch__meta">
                    <div className="vault-import-group-switch__title-row">
                      <span className="vault-import-group-switch__title">
                        📁 Создать группу с сохранением ссылки
                      </span>
                      <span className="vault-badge vault-badge--auto">Авто-синхронизация 2ч</span>
                    </div>
                    <span className="vault-import-group-switch__desc">
                      Система сохранит URL подписки и будет каждые 2 часа автоматически обновлять ключи в этой группе.
                    </span>
                  </div>
                </label>

                {createGroup && (
                  <div className="vault-import-group-name-wrap">
                    <label className="field" style={{ margin: 0 }}>
                      <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>Название группы</span>
                      <input
                        className="input"
                        type="text"
                        placeholder="Например: Внешняя подписка"
                        value={groupName}
                        onChange={(e) => onGroupNameChange(e.target.value)}
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Expiry Notification card */}
              <div className="vault-import-group-card">
                <label className="vault-import-group-switch">
                  <input
                    type="checkbox"
                    checked={Boolean(notifyOnExpiry)}
                    onChange={(e) => onNotifyOnExpiryChange?.(e.target.checked)}
                  />
                  <div className="vault-import-group-switch__meta">
                    <div className="vault-import-group-switch__title-row">
                      <span className="vault-import-group-switch__title">
                        🔔 Уведомление об окончании
                      </span>
                      {notifyOnExpiry && expiryNotifyDate && (
                        <span className="vault-badge vault-badge--auto">{expiryNotifyDate} в 11:00</span>
                      )}
                    </div>
                    <span className="vault-import-group-switch__desc">
                      В выбранную дату в 11:00 бот отправит администратору сообщение с напоминанием, что ссылка возможно истекла.
                    </span>
                  </div>
                </label>

                {notifyOnExpiry && (
                  <div className="vault-import-group-name-wrap">
                    <label className="field" style={{ margin: 0 }}>
                      <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                        Дата окончания ссылки <span style={{ color: "var(--accent, #e53935)" }}>*</span>
                      </span>
                      <input
                        className="input"
                        type="date"
                        min={new Date().toISOString().slice(0, 10)}
                        value={expiryNotifyDate || ""}
                        onChange={(e) => onExpiryNotifyDateChange?.(e.target.value)}
                        required={notifyOnExpiry}
                      />
                    </label>
                  </div>
                )}
              </div>

              {onWhitelistOnlyChange && (
                <div className="vault-import-group-card">
                  <label className="vault-import-group-switch">
                    <input
                      type="checkbox"
                      checked={Boolean(whitelistOnly)}
                      onChange={(e) => onWhitelistOnlyChange(e.target.checked)}
                    />
                    <div className="vault-import-group-switch__meta">
                      <div className="vault-import-group-switch__title-row">
                        <span className="vault-import-group-switch__title">
                          🛡 Только для БС (Белые списки)
                        </span>
                        {whitelistOnly ? (
                          <span className="vault-badge vault-badge--wl">Только для БС</span>
                        ) : null}
                      </div>
                      <span className="vault-import-group-switch__desc">
                        Импортированные конфиги будут выдаваться только пользователям с подключёнными Белыми списками.
                      </span>
                    </div>
                  </label>
                </div>
              )}

              {/* Feature guide callout */}
              <div className="vault-info-callout">
                <div className="vault-info-callout__icon">💡</div>
                <div className="vault-info-callout__text">
                  <strong>Формат подписки:</strong> поддерживаются ссылки (plaintext или base64) с протоколами{" "}
                  <code>vless://</code>, <code>trojan://</code> и <code>hy2://</code>. Имена серверов будут
                  аккуратно нормализованы с сохранением флага страны.
                </div>
              </div>

              {/* Manual paste accordion */}
              {!showPaste && !error ? (
                <button
                  type="button"
                  className="btn ghost btn-sm vault-show-paste-btn"
                  onClick={() => setShowPaste(true)}
                >
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
                    <path d="M5.75 3a.75.75 0 0 0-.75.75v12.5c0 .414.336.75.75.75h8.5a.75.75 0 0 0 .75-.75V3.75a.75.75 0 0 0-.75-.75h-8.5z" />
                  </svg>
                  <span>Вставить текст/base64 вручную</span>
                </button>
              ) : (
                <div className="vault-manual-paste-block">
                  <div className="vault-manual-paste-block__head">
                    <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                      Содержимое ответа сервера подписки
                    </span>
                    <button
                      type="button"
                      className="btn ghost btn-sm"
                      style={{ padding: "0.1rem 0.4rem", fontSize: "0.78rem" }}
                      onClick={() => {
                        setShowPaste(false);
                        onTextChange("");
                      }}
                    >
                      Скрыть
                    </button>
                  </div>
                  <textarea
                    className="input vault-link-textarea"
                    rows={6}
                    placeholder="Вставьте base64-строку или список vless:// / trojan:// ссылок..."
                    value={text}
                    onChange={(e) => onTextChange(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {/* STEP 1.5: Loading */}
          {step === "loading" && (
            <div className="vault-link-import__step vault-link-import__loading" key="loading">
              <div className="vault-link-import__spinner-ring">
                <div className="vault-link-import__spinner-dot" />
              </div>
              <h3 className="vault-link-import__loading-title">Загрузка и парсинг подписки</h3>
              <p className="vault-hint" style={{ maxWidth: "26rem", margin: "0 auto" }}>
                Связываемся с сервером подписки, скачиваем узел за узлом, извлекаем параметры Reality/TLS и готовим
                интерактивное превью...
              </p>
            </div>
          )}

          {/* STEP 2: Preview & Select */}
          {step === "select" && (
            <div className="vault-link-import__step vault-link-import__step--in" key="select">
              {error && <div className="vault-link-import__err">{error}</div>}

              {/* Stats overview banner */}
              <div className="vault-import-preview-stats">
                <div className="vault-import-stat-chip">
                  <span className="vault-import-stat-chip__label">Всего узлов</span>
                  <strong className="vault-import-stat-chip__val">{stats.total}</strong>
                </div>
                <div className="vault-import-stat-chip is-ok">
                  <span className="vault-import-stat-chip__label">Новые</span>
                  <strong className="vault-import-stat-chip__val">{stats.newItems}</strong>
                </div>
                {stats.existing > 0 && (
                  <div className="vault-import-stat-chip is-muted">
                    <span className="vault-import-stat-chip__label">Уже есть</span>
                    <strong className="vault-import-stat-chip__val">{stats.existing}</strong>
                  </div>
                )}
                {stats.checkedCount > 0 && (
                  <div className="vault-import-stat-chip is-kazan">
                    <span className="vault-import-stat-chip__label">🇷🇺 РУ-зонд доступно</span>
                    <strong className="vault-import-stat-chip__val">
                      {stats.availableCount} / {stats.checkedCount}
                    </strong>
                  </div>
                )}
                <div className="vault-import-stat-chip is-selected-count">
                  <span className="vault-import-stat-chip__label">Выбрано</span>
                  <strong className="vault-import-stat-chip__val">{selected.size}</strong>
                </div>
                {(() => {
                  const trafficInfo = userInfo
                    ? formatVaultSubscriptionTraffic({
                        sub_total_bytes: userInfo.total,
                        sub_upload_bytes: userInfo.upload,
                        sub_download_bytes: userInfo.download,
                      })
                    : null;
                  return trafficInfo ? (
                    <div className="vault-import-stat-chip" title={trafficInfo.tooltip}>
                      <span className="vault-import-stat-chip__label">📊 Трафик</span>
                      <strong className="vault-import-stat-chip__val" style={{ fontSize: "0.85rem" }}>
                        {trafficInfo.label}
                      </strong>
                    </div>
                  ) : null;
                })()}
                {(() => {
                  const daysInfo = userInfo?.expire
                    ? formatVaultSubscriptionDays({ sub_expire_at: userInfo.expire })
                    : null;
                  return daysInfo ? (
                    <div className="vault-import-stat-chip" title={daysInfo.tooltip}>
                      <span className="vault-import-stat-chip__label">⏳ Срок</span>
                      <strong className="vault-import-stat-chip__val" style={{ fontSize: "0.85rem" }}>
                        {daysInfo.label}
                      </strong>
                    </div>
                  ) : notifyOnExpiry && expiryNotifyDate ? (
                    <div className="vault-import-stat-chip">
                      <span className="vault-import-stat-chip__label">🔔 Истекает</span>
                      <strong className="vault-import-stat-chip__val" style={{ fontSize: "0.85rem" }}>
                        {expiryNotifyDate}
                      </strong>
                    </div>
                  ) : null;
                })()}
              </div>

              {/* Interactive Toolbar */}
              <div className="vault-preview-toolbar">
                {/* Row 1: Search + Segmented Filter Tabs */}
                <div className="vault-preview-toolbar__top">
                  <div className="vault-preview-toolbar__search">
                    <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden>
                      <path
                        fillRule="evenodd"
                        d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM2 9a7 7 0 1 1 12.45 4.39l3.58 3.58a.75.75 0 1 1-1.06 1.06l-3.58-3.58A7 7 0 0 1 2 9z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <input
                      type="search"
                      className="input vault-preview-search-input"
                      placeholder="Быстрый фильтр узлов..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        className="vault-preview-search-clear"
                        onClick={() => setSearch("")}
                        title="Очистить фильтр"
                        aria-label="Очистить фильтр"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {/* Segmented Control for node filter */}
                  <div className="vault-preview-segmented" role="tablist" aria-label="Фильтр узлов">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filterMode === "all"}
                      className={`vault-preview-seg-btn ${filterMode === "all" ? "is-active" : ""}`}
                      onClick={() => setFilterMode("all")}
                    >
                      <span>Все</span>
                      <span className="vault-preview-seg-count">{items.length}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filterMode === "new"}
                      className={`vault-preview-seg-btn ${filterMode === "new" ? "is-active" : ""}`}
                      onClick={() => setFilterMode("new")}
                    >
                      <span>Новые</span>
                      <span className="vault-preview-seg-count">{stats.newItems}</span>
                    </button>
                    {stats.checkedCount > 0 && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={filterMode === "ok"}
                        className={`vault-preview-seg-btn ${filterMode === "ok" ? "is-active" : ""}`}
                        onClick={() => setFilterMode("ok")}
                      >
                        <span>⚡ ОК</span>
                        <span className="vault-preview-seg-count">{stats.availableCount}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Row 2: Structured Actions Bar */}
                <div className="vault-preview-toolbar__bar">
                  <div className="vault-preview-select-tools">
                    <span className="vault-preview-tools-label">Выбор:</span>
                    <button
                      type="button"
                      className="btn btn-sm secondary vault-ctrl-btn"
                      onClick={() => onSelectAll(true)}
                      title="Выбрать все новые узлы, которых ещё нет в хранилище"
                    >
                      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                        <path d="M13.5 4.5 6 12 2.5 8.5" />
                      </svg>
                      <span>Новые ({stats.newItems})</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm ghost vault-ctrl-btn"
                      onClick={() => onSelectAll(false)}
                      title="Выбрать все узлы"
                    >
                      <span>Все ({items.length})</span>
                    </button>
                    {selected.size > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm ghost vault-ctrl-btn vault-ctrl-btn--reset"
                        onClick={onDeselectAll}
                        title="Снять выбор"
                      >
                        <span>Снять выбор</span>
                      </button>
                    )}
                  </div>

                  <div className="vault-preview-ops-tools">
                    <button
                      type="button"
                      className="btn btn-sm vault-ctrl-btn vault-kazan-probe-btn"
                      disabled={checking || items.length === 0}
                      onClick={() => void onCheckKazan()}
                      title="Проверить сетевой handshake через российский зонд"
                    >
                      {checking ? (
                        <>
                          <span className="vault-inline-spinner" />
                          <span>РУ-зонд: опрос…</span>
                        </>
                      ) : (
                        <>
                          <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden>
                            <path d="M8.5 1.5 3 9h4.5v5.5L13 7H8.5V1.5z" />
                          </svg>
                          <span>РУ-зонд</span>
                          {stats.checkedCount > 0 && (
                            <span className="vault-probe-count">
                              {stats.availableCount}/{stats.checkedCount}
                            </span>
                          )}
                        </>
                      )}
                    </button>

                    {/* Button to transfer selected directly to Whitelist if in Config Vault */}
                    {onTransferToWhitelist && (
                      <button
                        type="button"
                        className="btn btn-sm secondary vault-ctrl-btn vault-transfer-bs-btn"
                        disabled={busy || selected.size === 0}
                        onClick={() => {
                          const currentItems = flushEditing();
                          void onTransferToWhitelist(currentItems);
                        }}
                        title="Перенести выбранные узлы напрямую в Белый список"
                      >
                        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                          <path d="M8 15s5-2.5 5-6.5V3.5L8 1.5 3 3.5v5c0 4 5 6.5 5 6.5z" />
                          <path d="m6 8 1.5 1.5 3-3" />
                        </svg>
                        <span>В БС ({selected.size})</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-sm ghost vault-ctrl-btn"
                      onClick={onResetToUrl}
                      title="Ввести другую ссылку"
                    >
                      <span>Другая ссылка</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Node items list */}
              <div className="vault-preview-list-wrap">
                {filteredItems.length === 0 ? (
                  <div className="vault-preview-empty">
                    <span>Узлы не найдены по заданному фильтру</span>
                  </div>
                ) : (
                  <ul className="vault-preview-list">
                    {filteredItems.map((item) => {
                      const isChecked = selected.has(item.id);
                      const isDup = item.already_exists;
                      const check = checkResults[item.uri];
                      const isAvail = check?.status === "available";
                      const isUnavail = check?.status === "unavailable";

                      return (
                        <li
                          key={item.id}
                          className={`vault-preview-item ${isChecked ? "is-checked" : ""} ${isDup ? "is-duplicate" : ""}`}
                        >
                          <label className="vault-preview-item__main">
                            <div className="vault-preview-item__checkbox-col">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={isDup}
                                onChange={(e) => onToggleItem(item.id, e.target.checked)}
                              />
                            </div>

                            <div className="vault-preview-item__content">
                              <div className="vault-preview-item__title-row">
                                {editingId === item.id ? (
                                  <div
                                    className="vault-item-name-edit"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                    }}
                                  >
                                    <input
                                      type="text"
                                      className="input vault-item-name-edit__input"
                                      value={editingName}
                                      autoFocus
                                      onChange={(e) => setEditingName(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          commitEditing(item);
                                        } else if (e.key === "Escape") {
                                          e.preventDefault();
                                          cancelEditing();
                                        }
                                      }}
                                      onBlur={() => commitEditing(item)}
                                    />
                                    <button
                                      type="button"
                                      className="vault-item-name-edit__btn is-save"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => commitEditing(item)}
                                      title="Сохранить название"
                                      aria-label="Сохранить"
                                    >
                                      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
                                        <path d="M13.5 4.5 6 12 2.5 8.5" />
                                      </svg>
                                    </button>
                                    <button
                                      type="button"
                                      className="vault-item-name-edit__btn is-cancel"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={cancelEditing}
                                      title="Отмена"
                                      aria-label="Отмена"
                                    >
                                      ×
                                    </button>
                                  </div>
                                ) : (
                                  <div className="vault-preview-item__name-wrap">
                                    <span
                                      className="vault-preview-item__name is-clickable"
                                      onClick={(e) => startEditing(item, e)}
                                      title="Нажмите или кликните карандаш, чтобы отредактировать название"
                                    >
                                      {item.display_name || "VPN"}
                                    </span>
                                    <button
                                      type="button"
                                      className="vault-preview-item__pencil-btn"
                                      onClick={(e) => startEditing(item, e)}
                                      title="Отредактировать название узла"
                                      aria-label={`Отредактировать название: ${item.display_name || "VPN"}`}
                                    >
                                      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                                        <path d="M11.013 1.427a1.75 1.75 0 0 1 2.474 0l1.086 1.086a1.75 1.75 0 0 1 0 2.474l-8.61 8.61a2 2 0 0 1-.778.472l-3.23 1.077a.5.5 0 0 1-.633-.633l1.077-3.23a2 2 0 0 1 .472-.778l8.61-8.61z" />
                                        <path d="m9.5 3 3.5 3.5" />
                                      </svg>
                                    </button>
                                  </div>
                                )}
                                <span className={`vault-proto-badge vault-proto-badge--${item.protocol.toLowerCase()}`}>
                                  {item.protocol}
                                </span>
                                {isDup && (
                                  <span className="vault-badge vault-badge--duplicate">
                                    Уже в хранилище
                                  </span>
                                )}
                              </div>

                              <div className="vault-preview-item__addr-row">
                                <code className="vault-preview-item__addr">
                                  {item.address}:{item.port}
                                </code>
                                {item.original_name && (
                                  <span className="vault-preview-item__original">
                                    исходное: {item.original_name}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="vault-preview-item__status-col">
                              {check ? (
                                <span
                                  className={`vault-probe-badge ${isAvail ? "is-available" : isUnavail ? "is-fail" : "is-pending"}`}
                                  title={
                                    isAvail
                                      ? `РУ-зонд: доступен (${check.latency_ms ?? "—"} мс)`
                                      : `РУ-зонд: недоступен (${check.error || "таймаут / ошибка"})`
                                  }
                                >
                                  {isAvail ? (
                                    <>
                                      <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                                        <path d="M8.5 1.5 3 9h4.5v5.5L13 7H8.5V1.5z" />
                                      </svg>
                                      <span>{check.latency_ms != null ? `${check.latency_ms} мс` : "ОК"}</span>
                                    </>
                                  ) : (
                                    <>
                                      <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                                        <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z" />
                                      </svg>
                                      <span>{check.error ? "Сбой" : "Недоступен"}</span>
                                    </>
                                  )}
                                </span>
                              ) : null}

                              <button
                                type="button"
                                className="vault-preview-copy-btn"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  void handleCopyUri(item.uri);
                                }}
                                title="Скопировать URI ключа"
                              >
                                {copiedUri === item.uri ? "✓" : "📋"}
                              </button>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer vault-link-import-footer">
          {step === "select" ? (
            <button
              type="button"
              className="btn ghost"
              onClick={onResetToUrl}
            >
              ← Назад к ссылке
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              disabled={step === "loading"}
              onClick={onClose}
            >
              Отмена
            </button>
          )}

          <div className="vault-link-import-footer__right">
            {step === "select" && (
              <button
                type="button"
                className="btn"
                onClick={onClose}
              >
                Закрыть
              </button>
            )}

            {step === "url" ? (
              <button
                type="button"
                className="btn primary vault-submit-url-btn"
                disabled={(!url.trim() && !text.trim()) || (Boolean(notifyOnExpiry) && !expiryNotifyDate?.trim())}
                onClick={() => void onSubmitUrl()}
              >
                <span>Загрузить конфигурации</span>
                <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                  <path
                    fillRule="evenodd"
                    d="M4 8a.5.5 0 0 1 .5-.5h5.793L8.146 5.354a.5.5 0 1 1 .708-.708l3 3a.5.5 0 0 1 0 .708l-3 3a.5.5 0 0 1-.708-.708L10.293 8.5H4.5A.5.5 0 0 1 4 8z"
                  />
                </svg>
              </button>
            ) : step === "select" ? (
              <button
                type="button"
                className="btn primary vault-confirm-import-btn"
                disabled={busy || selected.size === 0}
                onClick={() => {
                  const currentItems = flushEditing();
                  void onConfirm(currentItems);
                }}
              >
                <span>Импортировать выбранные ({selected.size})</span>
                <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                  <path d="M13.854 3.646a.5.5 0 0 1 0 .708l-7 7a.5.5 0 0 1-.708 0l-3.5-3.5a.5.5 0 1 1 .708-.708L6.5 10.293l6.646-6.647a.5.5 0 0 1 .708 0z" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
