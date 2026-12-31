import type { Dispatch, SetStateAction } from "react";
import type { ConfigVaultOverviewDto } from "../../api";
import { formatVaultDt } from "../../lib/vaultUtils";
import PageSectionHero from "../PageSectionHero";
import VaultBulkDock from "./VaultBulkDock";
import type { VaultStatItem } from "./VaultStatCards";
import {
  CascadeBoltIcon,
  EditPencilIcon,
  LinkChainIcon,
  MergeIcon,
  SettingsGearIcon,
  ShieldCheckIcon,
  TrashCanIcon,
  UsersGroupIcon,
} from "./VaultIcons";
import type { ConfigVaultFilterKey } from "./configVaultCheckHelpers";

export function buildConfigVaultStatItems(
  stats: ConfigVaultOverviewDto["stats"] | undefined,
  setFilter: Dispatch<SetStateAction<ConfigVaultFilterKey>>,
): VaultStatItem[] {
  return [
    {
      id: "total",
      label: "Всего ключей",
      value: stats?.total ?? 0,
      tone: "neutral",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1zm3 8V5.5a3 3 0 1 0-6 0V9h6z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "in_subs",
      label: "В подписках",
      value: stats?.in_subscriptions ?? 0,
      tone: "info",
      onClick: () => setFilter((prev) => (prev === "in_subs" ? "all" : "in_subs")),
      title: "Нажмите, чтобы показать обычные ключи в подписках",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path d="M10 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-7 9a7 7 0 1 1 14 0H3z" />
        </svg>
      ),
    },
    {
      id: "whitelist_only",
      label: "Только для БС",
      value: stats?.whitelist_only ?? 0,
      tone: "info",
      onClick: () => setFilter((prev) => (prev === "whitelist_only" ? "all" : "whitelist_only")),
      title: "Нажмите, чтобы показать конфиги со свитчем «Только для БС»",
      icon: <ShieldCheckIcon size={14} />,
    },
    {
      id: "available",
      label: "Доступны",
      value: stats?.available ?? 0,
      tone: "ok",
      onClick: () => setFilter((prev) => (prev === "available" ? "all" : "available")),
      title: "Нажмите, чтобы показать доступные ключи",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M16.707 5.293a1 1 0 0 1 0 1.414l-8 8a1 1 0 0 1-1.414 0l-4-4a1 1 0 0 1 1.414-1.414L8 12.586l7.293-7.293a1 1 0 0 1 1.414 0z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "unavailable",
      label: "Недоступны",
      value: stats?.unavailable ?? 0,
      tone: "bad",
      onClick: () => setFilter((prev) => (prev === "unavailable" ? "all" : "unavailable")),
      title: "Нажмите, чтобы показать недоступные ключи",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M4.293 4.293a1 1 0 0 1 1.414 0L10 8.586l4.293-4.293a1 1 0 1 1 1.414 1.414L11.414 10l4.293 4.293a1 1 0 0 1-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 0 1-1.414-1.414L8.586 10 4.293 5.707a1 1 0 0 1 0-1.414z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "unstable",
      label: "Нестабильны",
      value: stats?.unstable ?? 0,
      tone: "warn",
      onClick: () => setFilter((prev) => (prev === "unstable" ? "all" : "unstable")),
      title: "Нажмите, чтобы показать нестабильные ключи",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm-1-8a1 1 0 0 0-1 1v3a1 1 0 0 0 2 0V6a1 1 0 0 0-1-1z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      id: "never",
      label: "Не проверялись",
      value: stats?.never ?? 0,
      tone: "neutral",
      onClick: () => setFilter((prev) => (prev === "never" ? "all" : "never")),
      title: "Нажмите, чтобы показать непроверенные ключи",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <circle cx="10" cy="10" r="6" strokeWidth="2" stroke="currentColor" fill="none" />
        </svg>
      ),
    },
    {
      id: "last_auto",
      label: "Автопроверка",
      value: formatVaultDt(stats?.last_auto_run_at ?? null),
      isSmallText: true,
      tone: "neutral",
      icon: (
        <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
  ];
}

export function ConfigVaultToolbar(props: {
  busy: boolean;
  checkRunning: boolean;
  botHunterRunning?: boolean;
  geminiSync?: ConfigVaultOverviewDto["gemini_sync"];
  cascadeStatus?: ConfigVaultOverviewDto["cascade_status"];
  onOpenAdd: () => void;
  onOpenLinkImport: () => void;
  onOpenBotHunter: () => void;
  onOpenJsonImport: () => void;
  onSyncGemini: () => void;
  onCheckAll: () => void;
  onOpenCascade: () => void;
  onOpenSettings: () => void;
}) {
  const {
    busy,
    checkRunning,
    botHunterRunning,
    geminiSync,
    cascadeStatus,
    onOpenAdd,
    onOpenLinkImport,
    onOpenBotHunter,
    onOpenJsonImport,
    onSyncGemini,
    onCheckAll,
    onOpenCascade,
    onOpenSettings,
  } = props;

  return (
    <div className="vault-toolbar">
      <div className="vault-toolbar-group">
        <button type="button" className="btn primary vault-btn-icon" disabled={busy} onClick={onOpenAdd}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden>
            <path d="M8 2a.75.75 0 0 1 .75.75v4.5h4.5a.75.75 0 0 1 0 1.5h-4.5v4.5a.75.75 0 0 1-1.5 0v-4.5h-4.5a.75.75 0 0 1 0-1.5h4.5v-4.5A.75.75 0 0 1 8 2z" />
          </svg>
          <span>Добавить ключ</span>
        </button>
        <button type="button" className="btn vault-btn-icon" disabled={busy} onClick={onOpenLinkImport}>
          <LinkChainIcon size={14} />
          <span>Импорт из ссылки</span>
        </button>
        <button
          type="button"
          className={`btn vault-btn-icon${botHunterRunning ? " is-busy" : ""}`}
          disabled={busy}
          onClick={onOpenBotHunter}
          title="Фоновый автопоиск Telegram VPN-ботов с бесплатными триалами"
        >
          <svg
            viewBox="0 0 16 16"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5 14 14" />
            <circle cx="7" cy="7" r="1.5" />
          </svg>
          <span>{botHunterRunning ? "Поиск триалов..." : "Автопоиск триалов"}</span>
          {botHunterRunning && <span className="vault-hunter-toolbar-dot" aria-hidden />}
        </button>
        <button type="button" className="btn vault-btn-icon" disabled={busy} onClick={onOpenJsonImport}>
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M5.5 3.5 2 8l3.5 4.5m5-9L14 8l-3.5 4.5" />
          </svg>
          <span>Импорт JSON</span>
        </button>
      </div>

      <div className="vault-toolbar-group vault-toolbar-group--right">
        <button
          type="button"
          className={`btn vault-btn-icon${geminiSync?.running ? " is-busy" : ""}`}
          disabled={busy || checkRunning || Boolean(geminiSync?.running)}
          title="Проверить доступность Google Gemini через каждый конфиг и пометить рабочие как +AI"
          onClick={onSyncGemini}
        >
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M8 1.5 9.7 6l4.8.5-3.6 3.1 1 4.7L8 11.9l-4.1 2.4 1-4.7L1.3 6.5 6.1 6z" />
          </svg>
          <span>{geminiSync?.running ? `AI Check ${geminiSync.done}/${geminiSync.total}` : "AI Check"}</span>
        </button>
        <button type="button" className="btn vault-btn-icon" disabled={busy || checkRunning} onClick={onCheckAll}>
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M2.5 8a5.5 5.5 0 1 0 1.2-3.4L2 6" />
            <path d="M2 2.5v3.5h3.5" />
          </svg>
          <span>Проверить все</span>
        </button>
        <button
          type="button"
          className={`btn vault-btn-icon vault-cascade-btn${
            cascadeStatus?.live_sync?.in_progress
              ? " is-busy"
              : cascadeStatus?.enabled && cascadeStatus?.last_sync_status === "fail"
                ? " is-error"
                : cascadeStatus?.enabled
                  ? " is-active"
                  : ""
          }`}
          disabled={busy}
          onClick={onOpenCascade}
          title="Умный Авто-Каскад (KK-Auto / KK-каскад): настройки моста, триалов и проверка YT/TG"
        >
          <CascadeBoltIcon size={14} />
          <span>Каскад</span>
          <span className="vault-cascade-btn__badge">
            {cascadeStatus?.live_sync?.in_progress
              ? "Синк…"
              : cascadeStatus?.enabled
                ? cascadeStatus?.last_sync_status === "fail"
                  ? "Ошибка"
                  : `${cascadeStatus?.last_synced_outbounds_count ?? cascadeStatus?.pool_total ?? 0}`
                : "Выкл"}
          </span>
        </button>
        <button
          type="button"
          className="btn vault-btn-icon"
          disabled={busy}
          onClick={onOpenSettings}
          title="Настройки параметров автопроверки и лимитов подписки"
        >
          <SettingsGearIcon size={15} />
        </button>
      </div>
    </div>
  );
}

export function ConfigVaultBulkActions(props: {
  selectedCount: number;
  totalKeysCount: number;
  groupsCount: number;
  busy: boolean;
  onClear: () => void;
  onBulkWhitelistOnly: (wl: boolean) => void;
  onOpenAddToGroup: () => void;
  onOpenGroupMerge: () => void;
  onOpenBulkRename: () => void;
  onOpenAssignBulk: () => void;
  onBulkDelete: () => void;
  onDeleteAll: () => void;
}) {
  const {
    selectedCount,
    totalKeysCount,
    groupsCount,
    busy,
    onClear,
    onBulkWhitelistOnly,
    onOpenAddToGroup,
    onOpenGroupMerge,
    onOpenBulkRename,
    onOpenAssignBulk,
    onBulkDelete,
    onDeleteAll,
  } = props;

  return (
    <VaultBulkDock selectedCount={selectedCount} onClear={onClear}>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--sync"
        disabled={busy || selectedCount === 0}
        onClick={() => onBulkWhitelistOnly(true)}
        title="Включить «Только для БС» у выбранных конфигов"
      >
        <ShieldCheckIcon size={13} />
        <span>Только БС ({selectedCount})</span>
      </button>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--subtle"
        disabled={busy || selectedCount === 0}
        onClick={() => onBulkWhitelistOnly(false)}
        title="Снять «Только для БС» и сделать обычными конфигами"
      >
        <span>Снять БС</span>
      </button>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--subtle"
        disabled={selectedCount === 0 || groupsCount === 0}
        onClick={onOpenAddToGroup}
      >
        <UsersGroupIcon size={13} />
        <span>В группу</span>
      </button>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--subtle"
        disabled={selectedCount < 2}
        onClick={onOpenGroupMerge}
      >
        <MergeIcon size={13} />
        <span>Объединить в группу</span>
      </button>
      <button type="button" className="vault-action-btn vault-action-btn--subtle" onClick={onOpenBulkRename}>
        <EditPencilIcon size={13} />
        <span>Переименовать</span>
      </button>
      <button type="button" className="vault-action-btn vault-action-btn--subtle" onClick={onOpenAssignBulk}>
        <UsersGroupIcon size={13} />
        <span>Назначить подпискам</span>
      </button>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--danger"
        disabled={busy}
        onClick={onBulkDelete}
      >
        <TrashCanIcon size={13} />
        <span>Удалить выбранные</span>
      </button>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--danger-ghost"
        disabled={busy}
        onClick={onDeleteAll}
      >
        <TrashCanIcon size={13} />
        <span>Удалить все ({totalKeysCount})</span>
      </button>
    </VaultBulkDock>
  );
}

export function ConfigVaultHero(props: {
  whitelistOnlyCount: number;
  whitelistEnabled?: boolean;
  telegramConfigured?: boolean;
  toast: { type: "ok" | "err"; text: string } | null;
  onEnableWhitelist: () => void;
}) {
  const { whitelistOnlyCount, whitelistEnabled, telegramConfigured, toast, onEnableWhitelist } = props;
  return (
    <PageSectionHero
      title="Сторонние Конфиги"
      helpCards={[
        {
          kicker: "Ключи и БС",
          title: "Общее хранилище + БС",
          text: "Все внешние конфиги (VLESS / Trojan / HY2) в одном месте — включите свитч «Только для БС» у нужных узлов.",
        },
        {
          kicker: "OpenFlux и Каскад",
          title: "Резервные каналы",
          text: "OpenFlux-туннели, Умный Авто-Каскад и аварийный автопоиск триалов.",
        },
        {
          kicker: "Монетизация БС",
          title: "Продажа и инструкции",
          text: "Управление продажей белых списков, ручной выдачей клиентам и историей покупок.",
        },
      ]}
    >
      {whitelistOnlyCount > 0 && whitelistEnabled === false && (
        <div className="vault-warn" role="status" style={{ justifyContent: "space-between" }}>
          <span>
            Есть конфиги со свитчем «Только для БС» ({whitelistOnlyCount}), но модуль Белых списков отключён.
          </span>
          <button type="button" className="btn btn-sm" onClick={onEnableWhitelist}>
            Включить в «Продажа БС»
          </button>
        </div>
      )}

      {telegramConfigured === false && (
        <div className="vault-warn" role="status">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" style={{ flexShrink: 0 }}>
            <path
              fillRule="evenodd"
              d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM9 9a.75.75 0 0 0 0 1.5h.253a.25.25 0 0 1 .244.304l-.459 2.066A1.75 1.75 0 0 0 10.747 15H11a.75.75 0 0 0 0-1.5h-.253a.25.25 0 0 1-.244-.304l.459-2.066A1.75 1.75 0 0 0 9.253 9H9z"
              clipRule="evenodd"
            />
          </svg>
          <span>Telegram-уведомления не настроены (укажите токен бота и ID админов в настройках панели).</span>
        </div>
      )}

      {toast && (
        <div className={`vault-toast vault-toast--${toast.type}`} role="status">
          {toast.type === "ok" ? "✓ " : "⚠ "}
          {toast.text}
        </div>
      )}
    </PageSectionHero>
  );
}

export function ConfigVaultEmptyState(props: {
  hasFilter: boolean;
  onAdd: () => void;
  onLinkImport: () => void;
}) {
  const { hasFilter, onAdd, onLinkImport } = props;
  return (
    <div className="vault-empty">
      <div className="vault-empty-icon">📁</div>
      <h3 className="vault-empty-title">В хранилище пока пусто</h3>
      <p className="vault-empty-text">
        {hasFilter
          ? "Попробуйте изменить поисковый запрос или сбросить фильтры."
          : "Добавьте ссылку (vless / trojan / hysteria2) или импортируйте подписку по URL."}
      </p>
      <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
        <button type="button" className="btn primary" onClick={onAdd}>
          Добавить ключ
        </button>
        <button type="button" className="btn" onClick={onLinkImport}>
          Импорт по ссылке
        </button>
      </div>
    </div>
  );
}
