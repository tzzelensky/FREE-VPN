import type { ConfigVaultKeyDto } from "../../api/vault";
import { fetchConfigVaultKeyRaw } from "../../api/vault";
import { parseVaultErr } from "../../lib/vaultUtils";
import VaultCard from "./VaultCard";
import {
  CheckPulseIcon,
  EditPencilIcon,
  EyeIcon,
  HistoryClockIcon,
  SubscriptionToggleIcon,
  TrashCanIcon,
  UsersGroupIcon,
} from "./VaultIcons";

export interface ConfigVaultKeyCardProps {
  item: ConfigVaultKeyDto;
  nested?: boolean;
  busy: boolean;
  selected: boolean;
  maskSecret: (s: string) => string;
  onToggleSelect: (id: number) => void;
  onCopyUri: (uri: string) => Promise<boolean>;
  onShowToast: (type: "ok" | "err", text: string) => void;
  onToggleWhitelistOnly: (k: ConfigVaultKeyDto) => void;
  onCheckOne: (k: ConfigVaultKeyDto) => void;
  onToggleSubs: (k: ConfigVaultKeyDto, next: boolean) => void;
  onOpenSubscriptionTargets: (k: ConfigVaultKeyDto) => void;
  onOpenView: (k: ConfigVaultKeyDto) => void;
  onOpenEdit: (k: ConfigVaultKeyDto) => void;
  onOpenHistory: (k: ConfigVaultKeyDto) => void;
  onDelete: (k: ConfigVaultKeyDto) => void;
}

export function ConfigVaultKeyCard({
  item: k,
  nested = false,
  busy,
  selected,
  maskSecret,
  onToggleSelect,
  onCopyUri,
  onShowToast,
  onToggleWhitelistOnly,
  onCheckOne,
  onToggleSubs,
  onOpenSubscriptionTargets,
  onOpenView,
  onOpenEdit,
  onOpenHistory,
  onDelete,
}: ConfigVaultKeyCardProps) {
  return (
    <VaultCard
      id={k.id}
      name={k.name}
      originalName={k.original_name}
      maskedUri={maskSecret(k.masked_uri)}
      rawUri={k.raw_uri}
      status={k.last_check_status}
      latencyMs={k.last_check_latency_ms}
      lastCheckAt={k.last_check_at}
      active={k.active}
      selected={selected}
      nested={nested}
      geminiAvailable={k.gemini_available || k.name.includes("+AI")}
      badges={
        <>
          <span className="vault-badge vault-badge--store" title={`ID конфига в панели: ${k.id} (используется для выбора в каскад)`}>
            ID #{k.id}
          </span>
          {k.whitelist_only ? (
            <span className="vault-badge vault-badge--wl" title="Активный свитч «Только для БС»: конфиг выдаётся ТОЛЬКО пользователям с Белыми списками">
              🛡 Только для БС
            </span>
          ) : null}
          {k.in_cascade ? (
            <span className="vault-badge vault-badge--subs" title="Этот конфиг участвует в пуле Умного Авто-Каскада (KK-Каскад)">
              ⚡ KK-Каскад
            </span>
          ) : null}
          {k.whitelist_only ? (
            k.is_in_whitelist_subscriptions ? (
              <span className="vault-badge vault-badge--subs" title="Выдаётся пользователям с активными Белыми списками">
                В подписках БС
              </span>
            ) : (
              <span className="vault-badge vault-badge--store" title="Ключ приостановлен (отключён или убран из подписок)">
                БС на паузе
              </span>
            )
          ) : k.is_in_subscriptions ? (
            <span className="vault-badge vault-badge--subs" title="Входит в топ быстрых узлов и раздаётся в подписках клиентов">
              В подписках
            </span>
          ) : k.added_to_subscriptions && k.last_check_status === "available" ? (
            <span
              className="vault-badge vault-badge--store"
              title="Узел проверен и доступен, но находится в резерве (не вошёл в лимит самых быстрых для подписки)"
            >
              В резерве (лимит)
            </span>
          ) : k.added_to_subscriptions && k.last_check_status !== "available" ? (
            <span
              className="vault-badge vault-badge--store"
              title={
                k.last_check_status === "never"
                  ? "Добавлен в хранилище, ожидает первой проверки доступности перед раздачей в подписки"
                  : "Исключён из подписок клиентов из-за недоступности узла"
              }
            >
              {k.last_check_status === "never" ? "Ожидает проверки" : "Исключён"}
            </span>
          ) : (
            <span className="vault-badge vault-badge--store" title="Только в хранилище">
              Не в подписках
            </span>
          )}
          {k.notify_on_expiry && k.expiry_notify_date ? (
            <span
              className={`vault-badge ${k.expiry_notified_at ? "vault-badge--warn" : "vault-badge--auto"}`}
              title={
                k.expiry_notified_at
                  ? `Уведомление об истечении отправлено ${k.expiry_notified_at}`
                  : `Уведомление в 11:00 ${k.expiry_notify_date}`
              }
            >
              🔔 {k.expiry_notified_at ? "Истекла" : `До ${k.expiry_notify_date}`}
            </span>
          ) : null}
        </>
      }
      metaExtra={
        (k.whitelist_only ? k.is_in_whitelist_subscriptions : (k.is_in_subscriptions ?? (k.added_to_subscriptions && k.active !== false && k.last_check_status === "available"))) ? (
          <span className="vault-meta-item">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden>
              <path d="M7 14s-1 0-1-1 1-4 5-4 5 3 5 4-1 1-1 1H7zm4-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5.5 4a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 13s-.8 0-.8-.8C2.2 11 3.5 9 6.5 9c.4 0 .7.03 1 .1-.7.7-1 1.6-1 2.9v1H3z" />
            </svg>
            <span>{k.subscription_label ?? (k.whitelist_only ? "Только для БС" : "Всем подпискам")}</span>
          </span>
        ) : null
      }
      onToggleSelect={() => onToggleSelect(k.id)}
      onCopyUri={async () => {
        const uri = k.raw_uri;
        if (uri) return await onCopyUri(uri);
        try {
          const r = await fetchConfigVaultKeyRaw(k.id);
          if (r.key.raw_uri) return await onCopyUri(r.key.raw_uri);
        } catch (e) {
          onShowToast("err", parseVaultErr(e));
        }
        return false;
      }}
      actions={
        <>
          <label
            className={`vault-bs-switch${k.whitelist_only ? " is-on" : ""}`}
            title="Если свитч активен — конфиг идёт ТОЛЬКО в Белые списки (БС)"
          >
            <span className="vault-bs-switch__label">Только для БС</span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(k.whitelist_only)}
              disabled={busy}
              className={`toggle toggle--sm${k.whitelist_only ? " on" : ""}`}
              onClick={() => onToggleWhitelistOnly(k)}
            />
          </label>
          <button
            type="button"
            className="vault-action-btn vault-action-btn--subtle"
            disabled={busy}
            onClick={() => onCheckOne(k)}
            title="Проверить доступность узла"
          >
            <CheckPulseIcon size={13} />
            <span>Проверить</span>
          </button>
          <button
            type="button"
            className={`vault-action-btn ${k.added_to_subscriptions ? "vault-action-btn--subtle" : "vault-action-btn--primary"}`}
            disabled={busy}
            onClick={() => onToggleSubs(k, !k.added_to_subscriptions)}
          >
            <SubscriptionToggleIcon size={13} />
            <span>{k.added_to_subscriptions ? "Убрать из подписок" : "Добавить в подписки"}</span>
          </button>
          <button
            type="button"
            className="vault-action-btn vault-action-btn--subtle"
            disabled={busy}
            onClick={() => onOpenSubscriptionTargets(k)}
            title="Настроить, каким пользователям отдавать ключ"
          >
            <UsersGroupIcon size={13} />
            <span>Кому в подписках</span>
          </button>
          <button
            type="button"
            className="vault-action-btn vault-action-btn--subtle"
            onClick={() => onOpenView(k)}
          >
            <EyeIcon size={13} />
            <span>Просмотр</span>
          </button>
          <button
            type="button"
            className="vault-action-btn vault-action-btn--subtle"
            onClick={() => onOpenEdit(k)}
          >
            <EditPencilIcon size={13} />
            <span>Изменить</span>
          </button>
          <button
            type="button"
            className="vault-action-btn vault-action-btn--subtle"
            onClick={() => onOpenHistory(k)}
          >
            <HistoryClockIcon size={13} />
            <span>История</span>
          </button>
          <button
            type="button"
            className="vault-action-btn vault-action-btn--danger"
            onClick={() => onDelete(k)}
          >
            <TrashCanIcon size={13} />
            <span>Удалить</span>
          </button>
        </>
      }
    />
  );
}
