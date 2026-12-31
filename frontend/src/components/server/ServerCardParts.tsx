import type { ReactNode, SVGProps } from "react";
import type { ServerDto } from "../../api";
import { useModalEscape } from "../../hooks/useModalEscape";
import Spinner from "../Spinner";
import { SettingsGearIcon } from "../vault/VaultIcons";
import { adminT, useAdminI18n } from "../../i18n/adminI18n";

export type ChipItem = { label: string; value: string; title?: string };
export type Tone = "ok" | "warn" | "bad" | "muted";

export function IconGear(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

export function IconCopy(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconTrash(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

export function IconMore(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden {...p}>
      <circle cx="12" cy="5" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="12" cy="19" r="1.7" />
    </svg>
  );
}

export function formatTs(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
  } catch {
    return iso;
  }
}

export function displayOrNone(raw: string | undefined | null, emptyLabel = "не задано"): string {
  const v = String(raw ?? "").trim();
  if (!v || v === "—") return adminT(emptyLabel);
  return v;
}

export function truncateMiddle(text: string, head = 8, tail = 4): string {
  if (text.length <= head + tail + 1) return text;
  return `${text.slice(0, head)}…${text.slice(-tail)}`;
}

export function subscriptionChips(server: ServerDto): ChipItem[] {
  const sub = server.subscription_settings;
  const address =
    sub?.address_mode === "custom" && sub.address_override.trim()
      ? sub.address_override.trim()
      : server.host;
  const port = sub?.vless_port ?? server.sub_port ?? server.vless_port;
  const security = displayOrNone(sub?.security ?? server.sub_security, "none");
  const network = displayOrNone(sub?.network ?? server.sub_network, "none");
  const encRaw = (sub?.encryption ?? sub?.vless?.encrypt_value ?? "none").trim() || "none";
  const authMode = sub?.vless?.auth_mode ?? "";
  let encDisplay = "none";
  let encTitle = encRaw;
  if (encRaw.startsWith("mlkem") || authMode === "ml-kem-768") {
    encDisplay = "ML-KEM";
    encTitle = encRaw.length > 48 ? `${encRaw.slice(0, 24)}…${encRaw.slice(-12)}` : encRaw;
  } else if (authMode === "x25519") {
    encDisplay = "X25519";
    encTitle = encRaw !== "none" ? encRaw : "X25519";
  } else if (encRaw !== "none") {
    encDisplay = encRaw.length > 20 ? truncateMiddle(encRaw, 10, 6) : encRaw;
  }
  const flowRaw =
    sub?.flow?.trim() ||
    (encRaw.startsWith("mlkem") ? "" : security === "reality" && network === "tcp" ? "xtls-rprx-vision" : "");
  const flow = displayOrNone(flowRaw, "none");
  const fp = displayOrNone(sub?.reality?.fingerprint ?? server.sub_fp, "none");
  const sni = displayOrNone(sub?.reality?.server_name ?? server.sub_sni, "не задано");

  return [
    { label: "address", value: address },
    { label: "port", value: String(port) },
    { label: "security", value: security },
    { label: "network", value: network },
    { label: "flow", value: flow },
    { label: "uTLS", value: fp },
    { label: "SNI", value: sni, title: sni },
    { label: "encryption", value: encDisplay, title: encTitle },
  ];
}

export function sshBadge(server: ServerDto): { tone: "ok" | "warn" | "bad"; text: string } {
  if (server.last_ssh_ok) return { tone: "ok", text: "SSH OK" };
  if (server.last_error) return { tone: "bad", text: "SSH error" };
  return { tone: "warn", text: adminT("Не проверялся") };
}

export function xrayBadge(server: ServerDto): { tone: Tone; text: string } {
  if (server.vless_deployed) return { tone: "ok", text: "Xray OK" };
  if (server.last_ssh_ok) return { tone: "warn", text: adminT("Не установлен") };
  return { tone: "muted", text: "Xray ?" };
}

export function CopyButton({
  copyKey,
  copiedKey,
  disabled,
  title,
  onCopy,
}: {
  copyKey: string;
  copiedKey: string | null;
  disabled?: boolean;
  title: string;
  onCopy: () => void;
}) {
  const done = copiedKey === copyKey;
  return (
    <button
      type="button"
      className={`server-card-v2__copy-btn ghost ${done ? "is-copied" : ""}`.trim()}
      disabled={disabled}
      onClick={onCopy}
      title={done ? adminT("Скопировано") : title}
      aria-label={title}
    >
      {done ? "✓" : <IconCopy />}
    </button>
  );
}

export function TechRow({
  label,
  value,
  displayValue,
  copyKey,
  copiedKey,
  onCopy,
  disabled,
}: {
  label: string;
  value: string;
  displayValue?: string;
  copyKey?: string;
  copiedKey?: string | null;
  onCopy?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="server-card-v2__tech-row">
      <span className="server-card-v2__tech-label">{label}</span>
      <span className="server-card-v2__tech-value mono" title={value}>
        {displayValue ?? value}
      </span>
      {onCopy && copyKey ? (
        <CopyButton
          copyKey={copyKey}
          copiedKey={copiedKey ?? null}
          disabled={disabled}
          title={adminT("Копировать {label}", { label })}
          onCopy={onCopy}
        />
      ) : (
        <span className="server-card-v2__copy-spacer" aria-hidden />
      )}
    </div>
  );
}

export function ProtocolPill({
  label,
  tone,
  inSub,
  title,
}: {
  label: string;
  tone: Tone;
  inSub?: boolean;
  title: string;
}) {
  return (
    <span
      className={`server-card-v2__pill server-card-v2__pill--${tone}${inSub ? " server-card-v2__pill--in-sub" : ""}`}
      title={title}
    >
      {label}
    </span>
  );
}

function protoIcon(name: string) {
  switch (name.toLowerCase()) {
    case "vless":
      return "⚡";
    case "hysteria2":
    case "hy2":
      return "🚀";
    case "openflux":
      return "🌐";
    case "ssh":
      return "💻";
    case "xray":
      return "⚙️";
    default:
      return "🌐";
  }
}

export function ProtocolTile({
  name,
  tone,
  status,
  busy,
  disabled,
  primaryLabel,
  primaryKind,
  onPrimary,
  showSubToggle,
  subOn,
  subBusy,
  onToggleSub,
  showConfigure,
  onConfigure,
  badges,
  isFlagship,
  footerExtra,
}: {
  name: string;
  tone: Tone;
  status: string;
  busy: boolean;
  disabled: boolean;
  primaryLabel: string;
  primaryKind: "ghost" | "primary";
  onPrimary: () => void;
  showSubToggle?: boolean;
  subOn?: boolean;
  subBusy?: boolean;
  onToggleSub?: () => void;
  showConfigure?: boolean;
  onConfigure?: () => void;
  badges?: string[];
  isFlagship?: boolean;
  footerExtra?: ReactNode;
}) {
  const { t } = useAdminI18n();
  return (
    <div
      className={`server-card-v2__tile server-card-v2__tile--${tone}${isFlagship ? " server-card-v2__tile--flagship" : ""}${busy ? " is-busy" : ""}`}
    >
      <div className="server-card-v2__tile-head">
        <div className="server-card-v2__tile-identity">
          <span className="server-card-v2__tile-icon-wrap" aria-hidden>
            {protoIcon(name)}
          </span>
          <div className="server-card-v2__tile-name-wrap">
            <span className="server-card-v2__tile-name">{name}</span>
            {isFlagship ? (
              <span className="server-card-v2__flagship-tag" title={t("Рекомендуемый флагманский протокол панели")}>
                {t("Флагман")}
              </span>
            ) : null}
          </div>
        </div>
        <div className={`server-card-v2__tile-pill server-card-v2__tile-pill--${tone}`}>
          <span className={`server-card-v2__tile-dot server-card-v2__tile-dot--${tone}`} aria-hidden />
          <span className="server-card-v2__tile-pill-text">{status}</span>
        </div>
      </div>

      {badges && badges.length > 0 ? (
        <div className="server-card-v2__tile-body">
          <div className="server-card-v2__tile-badges">
            {badges.map((b, i) => (
              <span key={i} className="server-card-v2__tile-badge" title={b}>
                {b}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="server-card-v2__tile-footer">
        {showConfigure && onConfigure ? (
          <div className="server-card-v2__tile-btn-row">
            <button
              type="button"
              className={`btn btn-sm ${primaryKind} server-card-v2__tile-btn`}
              disabled={disabled}
              onClick={onPrimary}
            >
              {busy && !subBusy ? (
                <>
                  <Spinner /> <span>{primaryLabel}</span>
                </>
              ) : (
                <span>{primaryLabel}</span>
              )}
            </button>
            <button
              type="button"
              className="btn btn-sm ghost server-card-v2__tile-gear-btn"
              disabled={disabled}
              onClick={onConfigure}
              title={t("Настройки протокола")}
              aria-label={t("Настройки протокола")}
            >
              <SettingsGearIcon size={14} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`btn btn-sm ${primaryKind} server-card-v2__tile-btn`}
            disabled={disabled}
            onClick={onPrimary}
          >
            {busy && !subBusy ? (
              <>
                <Spinner /> <span>{primaryLabel}</span>
              </>
            ) : (
              <span>{primaryLabel}</span>
            )}
          </button>
        )}

        {showSubToggle ? (
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(subOn)}
            className={`server-card-v2__tile-toggle-row ${subOn ? "is-active" : ""}`}
            disabled={disabled || subBusy}
            onClick={onToggleSub}
            title={subOn ? t("Включено в подписку (нажмите, чтобы выключить)") : t("Выключено в подписке (нажмите, чтобы включить)")}
          >
            <span className="server-card-v2__tile-toggle-label">{t("В подписке")}</span>
            <span className="server-card-v2__tile-toggle-indicator">
              {subBusy ? (
                <span className="server-card-v2__tile-toggle-busy">…</span>
              ) : (
                <span className={`server-card-v2__tile-toggle-state ${subOn ? "on" : "off"}`}>
                  {subOn ? t("✓ Вкл") : t("Выкл")}
                </span>
              )}
            </span>
          </button>
        ) : footerExtra ? (
          footerExtra
        ) : (
          <div className="server-card-v2__tile-toggle-row server-card-v2__tile-toggle-row--placeholder" aria-hidden>
            <span className="server-card-v2__tile-toggle-label">{t("В подписке")}</span>
            <span className="server-card-v2__tile-toggle-state off">—</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ServerDeleteModal({
  displayName,
  usersInSubs,
  subscriptionUsersTotal,
  deleteBusy,
  deleteError,
  onCancel,
  onConfirm,
}: {
  displayName: string;
  usersInSubs: boolean;
  subscriptionUsersTotal: number;
  deleteBusy: boolean;
  deleteError: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useAdminI18n();
  useModalEscape(() => {
    if (!deleteBusy) onCancel();
  }, true);

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal server-card-v2__delete-modal" role="dialog">
        <div className="modal-head">
          <h2>{t("Удалить сервер?")}</h2>
        </div>
        <div className="modal-body">
          <p>{t("Вы действительно хотите удалить сервер «{name}» из панели?", { name: displayName })}</p>
          <p className="muted server-card-v2__delete-note">
            {t("Это действие уберёт сервер из панели. Перед удалением убедитесь, что сервер не используется в активных подписках.")}
          </p>
          {usersInSubs ? (
            <p className="server-card-v2__delete-warn">
              {t("Сервер используется в активных подписках ({count} пользователей). Удаление может повлиять на пользователей.", { count: subscriptionUsersTotal })}
            </p>
          ) : null}
          {deleteError ? <p className="server-card-v2__delete-error">{t("Не удалось удалить сервер:")} {deleteError}</p> : null}
        </div>
        <div className="modal-footer">
          <button type="button" className="ghost" disabled={deleteBusy} onClick={onCancel}>
            {t("Отмена")}
          </button>
          <button type="button" className="danger" disabled={deleteBusy} onClick={onConfirm}>
            {deleteBusy ? (
              <>
                <Spinner /> {t("Удаляем…")}
              </>
            ) : (
              t("Удалить сервер")
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
