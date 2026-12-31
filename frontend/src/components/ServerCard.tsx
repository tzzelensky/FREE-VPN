import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  clearServerHostKeyPin,
  confirmServerHostKey,
  loadServerSubscriptionSettings,
  patchServer,
  previewServerSubscriptionSettings,
  type NdjsonEvent,
  type ServerDto,
} from "../api";
import { COUNTRY_CODES_ALPHA2, countryCodeLabel } from "../countryCodes";
import { countryFlagEmoji } from "../flagEmoji";
import { usePanelSettings } from "../panelSettingsContext";
import { useAdminI18n } from "../i18n/adminI18n";
import Hysteria2SettingsModal from "./Hysteria2SettingsModal";
import OpenFluxModal from "./OpenFluxModal";
import Spinner from "./Spinner";
import {
  CopyButton,
  IconGear,
  IconMore,
  IconTrash,
  ProtocolPill,
  ProtocolTile,
  ServerDeleteModal,
  TechRow,
  formatTs,
  sshBadge,
  subscriptionChips,
  truncateMiddle,
  xrayBadge,
  type Tone,
} from "./server/ServerCardParts";

export type ServerBusyAction =
  | "ssh"
  | "xray"
  | "vless"
  | "vlessSubs"
  | "hysteria2"
  | "hy2Subs"
  | "save"
  | "addSubs"
  | "removeSubs"
  | null;

const SERVER_CARD_COLLAPSED_KEY = "vpn.serverCard.collapsed";

function readCollapsedIds(): number[] {
  try {
    const raw = localStorage.getItem(SERVER_CARD_COLLAPSED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0);
  } catch {
    return [];
  }
}

function readServerCardCollapsed(id: number): boolean {
  return readCollapsedIds().includes(id);
}

function writeServerCardCollapsed(id: number, collapsed: boolean): void {
  const set = new Set(readCollapsedIds());
  if (collapsed) set.add(id);
  else set.delete(id);
  localStorage.setItem(SERVER_CARD_COLLAPSED_KEY, JSON.stringify([...set]));
}

type Props = {
  server: ServerDto;
  index?: number;
  disabled: boolean;
  busyAction: ServerBusyAction;
  onSave: (name: string, host: string, countryCode: string) => Promise<void>;
  onOpenSubscriptionSettings: () => void;
  onTestSsh: () => void;
  onInstallXray: () => void;
  onDeployVless: () => void;
  onToggleVlessSubscriptions: () => void;
  onConnectHysteria2: () => void;
  onToggleHysteria2Subscriptions: () => void;
  onDelete: () => Promise<void>;
  onAddToAllSubscriptions?: () => void;
  onRemoveFromAllSubscriptions?: () => void;
  onOpenClientsList?: () => void;
  onNotify?: (type: "ok" | "err", text: string) => void;
  onServerUpdated?: (server: ServerDto) => void;
  onStreamAction?: (action: string, title: string, run: (emit: (ev: NdjsonEvent) => void) => Promise<void>) => void;
};

export default function ServerCard({
  server: s,
  index = 0,
  disabled,
  busyAction,
  onSave,
  onOpenSubscriptionSettings,
  onTestSsh,
  onInstallXray,
  onDeployVless,
  onToggleVlessSubscriptions,
  onConnectHysteria2,
  onToggleHysteria2Subscriptions,
  onDelete,
  onAddToAllSubscriptions,
  onRemoveFromAllSubscriptions,
  onOpenClientsList,
  onNotify,
  onServerUpdated,
  onStreamAction,
}: Props) {
  const { t } = useAdminI18n();
  const navigate = useNavigate();
  const panel = usePanelSettings();
  const advancedMode = Boolean(panel.settings?.ui?.advancedProtocolSettings);
  const [hy2ModalOpen, setHy2ModalOpen] = useState(false);
  const [openfluxModalOpen, setOpenfluxModalOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState(s.name);
  const [host, setHost] = useState(s.host);
  const [cc, setCc] = useState(s.country_code || "");
  const [saving, setSaving] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuUp, setMenuUp] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [jsonPreview, setJsonPreview] = useState("");
  const [vlessPreview, setVlessPreview] = useState("");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => readServerCardCollapsed(s.id));

  useEffect(() => {
    setName(s.name);
    setHost(s.host);
    setCc(s.country_code || "");
  }, [s.id, s.updated_at, s.name, s.host, s.country_code]);

  useEffect(() => {
    setCollapsed(readServerCardCollapsed(s.id));
  }, [s.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: Event) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onScroll = () => setMenuOpen(false);
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpen]);

  const dirty =
    name.trim() !== (s.name || "").trim() ||
    host.trim() !== (s.host || "").trim() ||
    (cc || "").toUpperCase() !== (s.country_code || "").toUpperCase();
  const previewFlag = countryFlagEmoji(cc) || s.country_flag || "🏳️";
  const displayName = (s.name || s.host).trim() || s.host;
  const configPath = s.xray_config_path?.trim() || "/etc/vpnpanel-xray/config.json";
  const configShort = truncateMiddle(configPath, 28, 16);
  const vlessPort = s.sub_port ?? s.vless_port;
  const sshLine = `${s.ssh_user}@${s.host}:${s.ssh_port}`;
  const chips = subscriptionChips(s);
  const ssh = sshBadge(s);
  const xray = xrayBadge(s);
  const usersInSubs = (s.subscription_users_total ?? 0) > 0;
  const usersWithThisServer = Math.max(
    0,
    (s.subscription_users_total ?? 0) - (s.subscription_users_missing ?? 0),
  );
  const xrayInstalled = s.vless_deployed;
  const vlessTone: Tone = s.vless_deployed ? "ok" : "warn";
  const hy2Tone: Tone = s.hysteria2_deployed ? "ok" : "muted";

  function flashCopied(key: string, okMsg: string) {
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    onNotify?.("ok", okMsg);
  }

  async function copyText(key: string, text: string, okMsg: string) {
    try {
      await navigator.clipboard.writeText(text);
      flashCopied(key, okMsg);
    } catch (e) {
      onNotify?.("err", String(e));
    }
  }

  async function loadJsonPreview(openPanel = false) {
    setPreviewBusy(true);
    try {
      const { settings } = await loadServerSubscriptionSettings(s.id);
      const r = await previewServerSubscriptionSettings(s.id, settings, { testLabel: true });
      setJsonPreview(JSON.stringify(r.json, null, 2));
      setVlessPreview(r.vless_uri);
      if (openPanel) setJsonOpen(true);
    } catch (e) {
      onNotify?.("err", String(e));
    } finally {
      setPreviewBusy(false);
    }
  }

  function toggleMenu() {
    if (!menuOpen && moreBtnRef.current) {
      const rect = moreBtnRef.current.getBoundingClientRect();
      setMenuUp(window.innerHeight - rect.bottom < 260);
    }
    setMenuOpen((v) => !v);
  }

  async function handleSave() {
    if (!dirty) return;
    const nextHost = host.trim();
    if (!nextHost) {
      onNotify?.("err", t("Укажите IP или хост сервера."));
      return;
    }
    setSaving(true);
    try {
      await onSave(name.trim() || nextHost, nextHost, cc);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await onDelete();
      setDeleteOpen(false);
      setMenuOpen(false);
      onNotify?.("ok", t("Сервер удалён"));
    } catch (e) {
      setDeleteError(String(e));
    } finally {
      setDeleteBusy(false);
    }
  }

  function openDeleteModal() {
    setMenuOpen(false);
    setDeleteError(null);
    setDeleteOpen(true);
  }

  function openLogs() {
    setMenuOpen(false);
    localStorage.setItem("xray_logs_server_id", String(s.id));
    localStorage.setItem("panel_logs_source", "xray");
    navigate(`/logs?source=xray&server=${s.id}`);
  }

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      writeServerCardCollapsed(s.id, next);
      return next;
    });
  }

  function onHeaderClick(e: MouseEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, label")) return;
    toggleCollapsed();
  }

  const isBusy = disabled || saving || deleteBusy || previewBusy;
  const cardClass = [
    "server-card-v2",
    collapsed ? "server-card-v2--collapsed" : "",
    isBusy ? "server-card-v2--busy" : "",
    menuOpen ? "server-card-v2--menu-open" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <article className={cardClass} style={{ "--i": index } as CSSProperties}>
        <header className="server-card-v2__header" onClick={onHeaderClick}>
          <div className="server-card-v2__identity">
            <span className="server-card-v2__flag" title={cc ? countryCodeLabel(cc) : t("Флаг не выбран")} aria-hidden>
              {previewFlag}
            </span>
            <div className="server-card-v2__title-block">
              <h3 className="server-card-v2__title">{displayName}</h3>
              <div className="server-card-v2__host-row">
                <span className="server-card-v2__host mono" title={sshLine}>
                  {sshLine}
                </span>
                <CopyButton
                  copyKey={`ssh-${s.id}`}
                  copiedKey={copiedKey}
                  disabled={isBusy}
                  title={t("Копировать SSH")}
                  onCopy={() => void copyText(`ssh-${s.id}`, sshLine, t("SSH скопирован"))}
                />
              </div>
            </div>
          </div>

          <div className="server-card-v2__pills" aria-label={t("Статус протоколов")}>
            <ProtocolPill label="SSH" tone={ssh.tone} title={ssh.text} />
            <ProtocolPill label="Xray" tone={xray.tone} title={xray.text} />
            <ProtocolPill
              label="VLESS"
              tone={vlessTone}
              inSub={Boolean(s.vless_deployed && s.vless_in_subscriptions)}
              title={s.vless_deployed ? (s.vless_in_subscriptions ? t("VLESS в подписке") : t("VLESS развёрнут")) : t("VLESS не развёрнут")}
            />
            <ProtocolPill
              label="HY2"
              tone={hy2Tone}
              inSub={Boolean(s.hysteria2_deployed && s.hysteria2_in_subscriptions)}
              title={
                s.hysteria2_deployed
                  ? s.hysteria2_in_subscriptions
                    ? t("HY2 :{port} в подписке", { port: s.hysteria2_port ?? "—" })
                    : `HY2 :${s.hysteria2_port ?? "—"}`
                  : t("HY2 выкл")
              }
            />
            <ProtocolPill
              label="OpenFlux"
              tone="muted"
              title={t("OpenFlux — обход белых списков (Cups/Яндекс/Mail.ru)")}
            />
            {s.cascade_via_bridge ? (
              <ProtocolPill
                label={t("KK Каскад")}
                tone="ok"
                inSub
                title={t("VLESS и HY2 этого сервера идут через РУ-мост каскада (замена в подписке)")}
              />
            ) : null}
          </div>

          <div className="server-card-v2__header-trailing">
            <button
              type="button"
              className="server-card-v2__clients server-card-v2__clients--btn"
              title={t("Клиенты с этим сервером в подписке (открыть список)")}
              aria-label={t("Клиенты с сервером {name}: {count}", { name: displayName, count: usersWithThisServer })}
              onClick={onOpenClientsList}
            >
              <strong>{usersWithThisServer}</strong>
              <span>{t("кл.")}</span>
            </button>
            <div className="server-card-v2__more-wrap" ref={menuRef}>
              <button
                ref={moreBtnRef}
                type="button"
                className="ghost server-card-v2__more-btn"
                disabled={isBusy}
                aria-expanded={menuOpen}
                aria-label={t("Ещё действия")}
                title={t("Ещё")}
                onClick={toggleMenu}
              >
                <IconMore />
              </button>
              {menuOpen ? (
                <div
                  className={`server-card-v2__menu ${menuUp ? "server-card-v2__menu--up" : ""}`.trim()}
                  role="menu"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      void copyText(`menu-ssh-${s.id}`, sshLine, t("SSH скопирован"));
                    }}
                  >
                    {t("Скопировать SSH")}
                  </button>
                  {s.vless_uuid ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void copyText(`menu-uuid-${s.id}`, s.vless_uuid!, t("Server ID скопирован"));
                      }}
                    >
                      {t("Скопировать Server ID")}
                    </button>
                  ) : null}
                  <button type="button" role="menuitem" onClick={openLogs}>
                    {t("Открыть логи")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isBusy}
                    onClick={() => {
                      setMenuOpen(false);
                      const nextVal = !s.cascade_via_bridge;
                      void patchServer(s.id, { cascade_via_bridge: nextVal })
                        .then((res) => {
                          if (res.server) onServerUpdated?.(res.server);
                          onNotify?.(
                            "ok",
                            nextVal
                              ? t("Сервер «{name}» переключён на каскад (KK, через РУ-мост)", { name: displayName })
                              : t("Сервер «{name}» возвращён на прямое подключение", { name: displayName }),
                          );
                        })
                        .catch((err) => {
                          onNotify?.("err", err instanceof Error ? err.message : t("Не удалось обновить флаг каскада"));
                        });
                    }}
                  >
                    {s.cascade_via_bridge ? t("⚡ Каскад (KK): ВКЛ — выключить") : t("⚡ Включить каскад (KK) для сервера")}
                  </button>
                  <div className="server-card-v2__menu-divider" role="separator" aria-hidden />
                  <button
                    type="button"
                    role="menuitem"
                    className="server-card-v2__menu-danger"
                    disabled={isBusy}
                    onClick={openDeleteModal}
                  >
                    <IconTrash /> {t("Удалить сервер")}
                  </button>
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="server-card-v2__collapse"
              aria-expanded={!collapsed}
              aria-label={collapsed ? t("Развернуть карточку сервера") : t("Свернуть карточку сервера")}
              title={collapsed ? t("Развернуть") : t("Свернуть")}
              onClick={toggleCollapsed}
            >
              <span className="server-card-v2__collapse-chevron" aria-hidden />
            </button>
          </div>
        </header>

        <div className="server-card-v2__reveal" aria-hidden={collapsed} {...(collapsed ? { inert: "" } : {})}>
          <div className="server-card-v2__reveal-inner">
            <div className="server-card-v2__main-grid">
              <section className="server-card-v2__section server-card-v2__section--main">
                <h4 className="server-card-v2__section-title">{t("Основное")}</h4>
                <div className="server-card-v2__edit-row">
                  <span className="server-card-v2__edit-flag" aria-hidden>
                    {previewFlag}
                  </span>
                  <div className="server-card-v2__edit-fields">
                    <label className="server-card-v2__field">
                      <span className="server-card-v2__field-label">{t("Название в подписке")}</span>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={host.trim() || s.host}
                        disabled={isBusy}
                      />
                    </label>
                    <label className="server-card-v2__field">
                      <span className="server-card-v2__field-label">{t("IP / хост")}</span>
                      <input
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        placeholder={t("1.2.3.4 или hostname")}
                        disabled={isBusy}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                    <label className="server-card-v2__field">
                      <span className="server-card-v2__field-label">{t("Страна / флаг")}</span>
                      <select value={cc} onChange={(e) => setCc(e.target.value)} disabled={isBusy}>
                        <option value="">{t("Без флага")}</option>
                        {COUNTRY_CODES_ALPHA2.map((code) => (
                          <option key={code} value={code}>
                            {countryFlagEmoji(code)} {countryCodeLabel(code)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
                <div className="server-card-v2__edit-footer">
                  {dirty ? <span className="server-card-v2__dirty">{t("Есть несохранённые изменения")}</span> : null}
                  <button
                    type="button"
                    className={dirty ? "primary" : "ghost"}
                    disabled={isBusy || !dirty || busyAction === "save"}
                    onClick={() => void handleSave()}
                  >
                    {saving || busyAction === "save" ? (
                      <>
                        <Spinner /> {t("Сохранение…")}
                      </>
                    ) : (
                      t("Сохранить")
                    )}
                  </button>
                </div>
              </section>

              <section className="server-card-v2__section server-card-v2__section--tech">
                <h4 className="server-card-v2__section-title">{t("Техническая информация")}</h4>
                <div className="server-card-v2__tech">
                  <TechRow
                    label="SSH"
                    value={sshLine}
                    copyKey={`tech-ssh-${s.id}`}
                    copiedKey={copiedKey}
                    disabled={isBusy}
                    onCopy={() => void copyText(`tech-ssh-${s.id}`, sshLine, t("SSH скопирован"))}
                  />
                  <TechRow
                    label="VLESS"
                    value={`${t("порт")} ${vlessPort} · ${s.vless_deployed ? t("развёрнут") : t("не развёрнут")}`}
                  />
                  {s.vless_uuid ? (
                    <TechRow
                      label="Server ID"
                      value={s.vless_uuid}
                      displayValue={truncateMiddle(s.vless_uuid, 8, 8)}
                      copyKey={`uuid-${s.id}`}
                      copiedKey={copiedKey}
                      disabled={isBusy}
                      onCopy={() => void copyText(`uuid-${s.id}`, s.vless_uuid!, t("Server ID скопирован"))}
                    />
                  ) : null}
                  <TechRow
                    label="Config"
                    value={configPath}
                    displayValue={configShort}
                    copyKey={`tech-cfg-${s.id}`}
                    copiedKey={copiedKey}
                    disabled={isBusy}
                    onCopy={() => void copyText(`tech-cfg-${s.id}`, configPath, t("Config скопирован"))}
                  />
                  <TechRow label={t("Обновлено")} value={formatTs(s.updated_at)} />
                </div>
                {s.last_error ? <p className="server-card-v2__tech-error">{s.last_error}</p> : null}
              </section>

              <section className="server-card-v2__section server-card-v2__section--preview">
                <div className="server-card-v2__preview-intro">
                  <h4 className="server-card-v2__section-title server-card-v2__section-title--lg">{t("В подписке")}</h4>
                  <p className="server-card-v2__preview-desc">
                    {t("Эти параметры попадут в клиентский JSON/VLESS для этого сервера.")}
                  </p>
                </div>
                <div className="server-card-v2__preview-row">
                  <div className="server-card-v2__chips">
                    {chips.map((c) => (
                      <span key={c.label} className="server-card-v2__chip" title={c.title ?? `${c.label}: ${c.value}`}>
                        <span className="server-card-v2__chip-label">{c.label}</span>
                        <span className="server-card-v2__chip-value">{c.value}</span>
                      </span>
                    ))}
                  </div>
                  <div className="server-card-v2__preview-actions">
                    <button
                      type="button"
                      className="ghost"
                      disabled={isBusy || previewBusy}
                      onClick={() => void loadJsonPreview(true)}
                    >
                      {previewBusy ? (
                        <>
                          <Spinner /> {t("Загрузка…")}
                        </>
                      ) : (
                        t("Предпросмотр")
                      )}
                    </button>
                    <button
                      type="button"
                      className="primary server-card-v2__sub-link"
                      disabled={isBusy}
                      onClick={onOpenSubscriptionSettings}
                    >
                      <IconGear /> {t("Настройка подписки")}
                    </button>
                  </div>
                </div>
                {jsonOpen && jsonPreview ? (
                  <div className="server-card-v2__json-preview">
                    <div className="server-card-v2__json-preview-head">
                      <span>{t("Предпросмотр · имя «TEST»")}</span>
                      <button type="button" className="ghost btn-sm" onClick={() => setJsonOpen(false)}>
                        {t("Скрыть")}
                      </button>
                    </div>
                    <div className="server-card-v2__preview-block">
                      <div className="server-card-v2__preview-block-head">
                        <span>JSON</span>
                        <button
                          type="button"
                          className="ghost btn-sm"
                          onClick={() => void copyText("preview-json", jsonPreview, t("JSON скопирован"))}
                        >
                          {copiedKey === "preview-json" ? t("Скопировано") : t("Копировать")}
                        </button>
                      </div>
                      <pre className="mono">{jsonPreview}</pre>
                    </div>
                    {vlessPreview ? (
                      <div className="server-card-v2__preview-block">
                        <div className="server-card-v2__preview-block-head">
                          <span>VLESS</span>
                          <button
                            type="button"
                            className="ghost btn-sm"
                            onClick={() => void copyText("preview-vless", vlessPreview, t("VLESS-ссылка скопирована"))}
                          >
                            {copiedKey === "preview-vless" ? t("Скопировано") : t("Копировать")}
                          </button>
                        </div>
                        <pre className="mono server-card-v2__vless-line">{vlessPreview}</pre>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <section className="server-card-v2__section server-card-v2__section--actions">
                <div className="server-card-v2__section-head">
                  <h4 className="server-card-v2__section-title">{t("Протоколы")}</h4>
                </div>
                <div className="server-card-v2__tiles">
                  <ProtocolTile
                    name="SSH"
                    tone={ssh.tone}
                    status={ssh.text}
                    busy={busyAction === "ssh"}
                    disabled={isBusy}
                    primaryKind="ghost"
                    primaryLabel={
                      busyAction === "ssh" ? t("Проверяем…") : s.last_error && !s.last_ssh_ok ? t("Повторить") : t("Проверить")
                    }
                    onPrimary={onTestSsh}
                    badges={
                      advancedMode
                        ? [
                            `${t("Порт:")} :${s.ssh_port || 22}`,
                            `${t("Пользователь:")} ${s.ssh_user || "root"}`,
                            `${t("Доступ:")} ${s.last_ssh_ok ? t("подтверждён") : t("не проверен")}`,
                            s.ssh_host_key_pinned
                              ? `Host key: ${s.ssh_host_key_sha256_prefix || "pinned"}…`
                              : s.ssh_host_key_pending_sha256
                                ? `Host key pending: ${String(s.ssh_host_key_pending_sha256).slice(0, 12)}…`
                                : t("Host key: авто-фиксация"),
                          ]
                        : undefined
                    }
                    footerExtra={
                      s.ssh_host_key_pending_sha256 ? (
                        <div className="server-card-v2__tile-hostkey-action is-pending">
                          <button
                            type="button"
                            className="server-card-v2__tile-hostkey-btn server-card-v2__tile-hostkey-btn--confirm"
                            disabled={isBusy}
                            title={t("Подтвердить SSH Host Key: {key}", { key: String(s.ssh_host_key_pending_sha256) })}
                            onClick={() => {
                              void (async () => {
                                try {
                                  const next = await confirmServerHostKey(s.id, String(s.ssh_host_key_pending_sha256));
                                  onServerUpdated?.(next);
                                  onNotify?.("ok", t("SSH host key подтверждён и закреплён"));
                                } catch (e) {
                                  onNotify?.("err", e instanceof Error ? e.message : String(e));
                                }
                              })();
                            }}
                          >
                            <span className="server-card-v2__tile-hostkey-icon">⚠️</span>
                            <span className="server-card-v2__tile-hostkey-label">
                              {t("Подтвердить pin")}
                            </span>
                          </button>
                          {s.ssh_host_key_pinned ? (
                            <button
                              type="button"
                              className="server-card-v2__tile-hostkey-sub-btn"
                              disabled={isBusy}
                              title={t("Сбросить сохранённый SSH-отпечаток (Host Key). Используйте только если сервер переустановлен у хостера или сменился SSH-ключ")}
                              onClick={() => {
                                if (
                                  !window.confirm(
                                    t("Сбросить pin SSH host key? Следующее подключение потребует подтверждения нового ключа."),
                                  )
                                ) {
                                  return;
                                }
                                void (async () => {
                                  try {
                                    const next = await clearServerHostKeyPin(s.id);
                                    onServerUpdated?.(next);
                                    onNotify?.("ok", t("Pin host key сброшен"));
                                  } catch (e) {
                                    onNotify?.("err", e instanceof Error ? e.message : String(e));
                                  }
                                })();
                              }}
                            >
                              {t("Сброс")}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="server-card-v2__tile-hostkey-info"
                            title={t("Сбросить сохранённый SSH-отпечаток (Host Key). Используйте только если сервер переустановлен у хостера или сменился SSH-ключ")}
                            aria-label={t("Справка о SSH Host Key")}
                            onClick={(e) => {
                              e.stopPropagation();
                              alert(
                                `${t("SSH Host Key Pinning (защита от MITM):")}\n\n` +
                                  `${t("При первом подключении к серверу панель запоминает SHA256-отпечаток публичного ключа хоста.")}\n\n` +
                                  `${t("• «Подтвердить pin» — подтвердить и зафиксировать новый ключ хоста.")}\n` +
                                  t("• «Сброс» — сбросить сохранённый SSH-отпечаток (Host Key). Используйте только если сервер переустановлен у хостера или сменился SSH-ключ."),
                              );
                            }}
                          >
                            ℹ️
                          </button>
                        </div>
                      ) : s.ssh_host_key_pinned ? (
                        <div className="server-card-v2__tile-hostkey-action">
                          <button
                            type="button"
                            className="server-card-v2__tile-hostkey-btn"
                            disabled={isBusy}
                            title={t("Сбросить сохранённый SSH-отпечаток (Host Key). Используйте только если сервер переустановлен у хостера или сменился SSH-ключ")}
                            onClick={() => {
                              if (
                                !window.confirm(
                                  t("Сбросить pin SSH host key? Следующее подключение потребует подтверждения нового ключа."),
                                )
                              ) {
                                return;
                              }
                              void (async () => {
                                try {
                                  const next = await clearServerHostKeyPin(s.id);
                                  onServerUpdated?.(next);
                                  onNotify?.("ok", t("Pin host key сброшен"));
                                } catch (e) {
                                  onNotify?.("err", e instanceof Error ? e.message : String(e));
                                }
                              })();
                            }}
                          >
                            <span className="server-card-v2__tile-hostkey-icon">🛡️</span>
                            <span className="server-card-v2__tile-hostkey-label">{t("Сбросить pin")}</span>
                          </button>
                          <button
                            type="button"
                            className="server-card-v2__tile-hostkey-info"
                            title={t("Сбросить сохранённый SSH-отпечаток (Host Key). Используйте только если сервер переустановлен у хостера или сменился SSH-ключ")}
                            aria-label={t("Справка о сбросе pin SSH host key")}
                            onClick={(e) => {
                              e.stopPropagation();
                              alert(
                                `${t("Сбросить сохранённый SSH-отпечаток (Host Key).")}\n\n` +
                                  `${t("Используйте только если сервер переустановлен у хостера или сменился SSH-ключ.")}\n\n` +
                                  t("Панель запоминает отпечаток публичного ключа (TOFU) при первом подключении для защиты от MITM-атак. При сбросе сохранённый ключ очищается, и следующее подключение заново зафиксирует ключ хоста."),
                              );
                            }}
                          >
                            ℹ️
                          </button>
                        </div>
                      ) : (
                        <div
                          className="server-card-v2__tile-hostkey-action server-card-v2__tile-hostkey-action--auto"
                          title={t("SSH Host Key будет автоматически закреплён при первом успешном подключении")}
                        >
                          <span className="server-card-v2__tile-hostkey-icon">🛡️</span>
                          <span className="server-card-v2__tile-hostkey-note">{t("Host key: авто")}</span>
                          <button
                            type="button"
                            className="server-card-v2__tile-hostkey-info"
                            title={t("SSH Host Key будет автоматически закреплён при первом успешном подключении (TOFU)")}
                            aria-label={t("Справка об автоматической фиксации SSH host key")}
                            onClick={(e) => {
                              e.stopPropagation();
                              alert(
                                `${t("Авто-фиксация SSH Host Key (TOFU — Trust On First Use):")}\n\n` +
                                  t("При первом успешном подключении панель автоматически зафиксирует публичный ключ хоста для защиты от атак типа «человек посередине» (MITM)."),
                              );
                            }}
                          >
                            ℹ️
                          </button>
                        </div>
                      )
                    }
                  />
                  <ProtocolTile
                    name="Xray"
                    tone={xray.tone}
                    status={xray.text}
                    busy={busyAction === "xray"}
                    disabled={isBusy}
                    primaryKind="ghost"
                    primaryLabel={
                      busyAction === "xray" ? t("Устанавливаем…") : xrayInstalled ? t("Переустановить") : t("Установить")
                    }
                    onPrimary={onInstallXray}
                    badges={
                      advancedMode
                        ? [
                            `${t("Служба:")} ${s.vless_deployed ? t("активна") : t("не установлена")}`,
                            t("Движок: Xray-core"),
                            `${t("Конфиг:")} ${configShort}`,
                          ]
                        : undefined
                    }
                    footerExtra={
                      <div
                        className="server-card-v2__tile-info-row"
                        title={
                          xrayInstalled
                            ? t("Xray-core установлен и готов к работе")
                            : t("Служба Xray-core не установлена на сервере")
                        }
                      >
                        <span className="server-card-v2__tile-info-icon">⚙️</span>
                        <span className="server-card-v2__tile-info-text">
                          {xrayInstalled ? t("Ядро Xray готово") : t("Ожидает установки")}
                        </span>
                      </div>
                    }
                  />
                  <ProtocolTile
                    name="VLESS"
                    tone={vlessTone}
                    status={s.vless_deployed ? `${t("порт")} ${vlessPort}` : t("не развёрнут")}
                    busy={busyAction === "vless"}
                    disabled={isBusy}
                    primaryKind={s.vless_deployed ? "ghost" : "primary"}
                    primaryLabel={
                      busyAction === "vless"
                        ? s.vless_deployed
                          ? t("Обновляем…")
                          : t("Развертываем…")
                        : s.vless_deployed
                          ? t("Обновить")
                          : t("Развернуть")
                    }
                    onPrimary={onDeployVless}
                    showSubToggle={s.vless_deployed}
                    subOn={Boolean(s.vless_in_subscriptions)}
                    subBusy={busyAction === "vlessSubs"}
                    onToggleSub={onToggleVlessSubscriptions}
                    showConfigure={advancedMode}
                    onConfigure={onOpenSubscriptionSettings}
                    isFlagship={true}
                    badges={
                      advancedMode
                        ? [
                            `${(s.subscription_settings?.network || s.sub_network || "tcp").toUpperCase()} · ${(s.subscription_settings?.security || s.sub_security || "reality").toUpperCase()}`,
                            `Flow: ${s.subscription_settings?.flow || (s.vless_deployed ? "xtls-rprx-vision" : "none")}`,
                            `SNI: ${s.subscription_settings?.reality?.server_name || s.sub_sni || "dl.google.com"}`,
                          ]
                        : undefined
                    }
                  />
                  <ProtocolTile
                    name="Hysteria2"
                    tone={hy2Tone}
                    status={s.hysteria2_deployed ? `${t("порт")} ${s.hysteria2_port ?? "—"}` : t("выкл")}
                    busy={busyAction === "hysteria2"}
                    disabled={isBusy}
                    primaryKind={s.hysteria2_deployed ? "ghost" : "primary"}
                    primaryLabel={
                      busyAction === "hysteria2"
                        ? s.hysteria2_deployed
                          ? t("Обновляем…")
                          : t("Подключаем…")
                        : s.hysteria2_deployed
                          ? t("Обновить")
                          : t("Подключить")
                    }
                    onPrimary={onConnectHysteria2}
                    showSubToggle={Boolean(s.hysteria2_deployed)}
                    subOn={Boolean(s.hysteria2_in_subscriptions)}
                    subBusy={busyAction === "hy2Subs"}
                    onToggleSub={onToggleHysteria2Subscriptions}
                    showConfigure={advancedMode}
                    onConfigure={() => setHy2ModalOpen(true)}
                    badges={
                      advancedMode
                        ? [
                            s.hysteria2_obfs_enabled ? "🛡️ Salamander" : t("Без маскировки"),
                            s.hysteria2_port_range ? `🏃 ${s.hysteria2_port_range}` : `UDP :${s.hysteria2_port ?? 36712}`,
                            s.hysteria2_up_mbps || s.hysteria2_down_mbps
                              ? `⚡ ${s.hysteria2_up_mbps || 0}/${s.hysteria2_down_mbps || 0} Mbps`
                              : `SNI: ${s.hysteria2_sni || "cloudflare"}`,
                          ]
                        : undefined
                    }
                  />
                  <ProtocolTile
                    name="OpenFlux"
                    tone="ok"
                    status={t("Белые списки")}
                    busy={false}
                    disabled={isBusy}
                    primaryKind="ghost"
                    primaryLabel={t("Настроить")}
                    onPrimary={() => setOpenfluxModalOpen(true)}
                    badges={
                      advancedMode
                        ? [t("Обход: Cups.online 1-клик"), t("Сервисы: Яндекс / Mail.ru"), t("Уровень: L3/L4 туннель")]
                        : undefined
                    }
                    footerExtra={
                      <div
                        className="server-card-v2__tile-info-row"
                        title={t("Маршрутизация белых списков РФ (Cups/Яндекс/Mail.ru)")}
                      >
                        <span className="server-card-v2__tile-info-icon">🌐</span>
                        <span className="server-card-v2__tile-info-text">{t("РФ белые списки")}</span>
                      </div>
                    }
                  />
                </div>
                {(onAddToAllSubscriptions &&
                  s.vless_deployed &&
                  s.subscription_users_missing != null &&
                  s.subscription_users_missing > 0) ||
                (onRemoveFromAllSubscriptions && s.vless_deployed && usersWithThisServer > 0) ? (
                  <div className="server-card-v2__bulk-bar">
                    <div className="server-card-v2__bulk-meta">
                      <span className="server-card-v2__bulk-icon" aria-hidden>
                        👥
                      </span>
                      <span className="server-card-v2__bulk-title">{t("Подписки клиентов")}</span>
                    </div>
                    <div className="server-card-v2__bulk-actions">
                      {onAddToAllSubscriptions &&
                      s.vless_deployed &&
                      s.subscription_users_missing != null &&
                      s.subscription_users_missing > 0 ? (
                        <button
                          type="button"
                          className="server-card-v2__bulk-btn server-card-v2__bulk-btn--add"
                          disabled={isBusy}
                          onClick={onAddToAllSubscriptions}
                          title={t("Добавить VLESS этого сервера во все {count} недостающие подписки", { count: s.subscription_users_missing })}
                        >
                          {busyAction === "addSubs" ? (
                            <>
                              <Spinner /> <span>{t("Добавляем…")}</span>
                            </>
                          ) : (
                            <>
                              <span className="server-card-v2__bulk-btn-icon" aria-hidden>
                                ➕
                              </span>
                              <span>{t("Во все подписки")}</span>
                              <span className="server-card-v2__bulk-badge server-card-v2__bulk-badge--add">
                                +{s.subscription_users_missing}
                              </span>
                            </>
                          )}
                        </button>
                      ) : null}
                      {onRemoveFromAllSubscriptions && s.vless_deployed && usersWithThisServer > 0 ? (
                        <button
                          type="button"
                          className="server-card-v2__bulk-btn server-card-v2__bulk-btn--remove"
                          disabled={isBusy}
                          onClick={onRemoveFromAllSubscriptions}
                          title={t("Убрать этот сервер из подписок {count} клиентов", { count: usersWithThisServer })}
                        >
                          {busyAction === "removeSubs" ? (
                            <>
                              <Spinner /> <span>{t("Убираем…")}</span>
                            </>
                          ) : (
                            <>
                              <span className="server-card-v2__bulk-btn-icon" aria-hidden>
                                ➖
                              </span>
                              <span>{t("Убрать из подписок")}</span>
                              <span className="server-card-v2__bulk-badge server-card-v2__bulk-badge--remove">
                                {usersWithThisServer}
                              </span>
                            </>
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </div>
        </div>
      </article>

      {deleteOpen ? (
        <ServerDeleteModal
          displayName={displayName}
          usersInSubs={usersInSubs}
          subscriptionUsersTotal={s.subscription_users_total ?? 0}
          deleteBusy={deleteBusy}
          deleteError={deleteError}
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}

      {hy2ModalOpen ? (
        <Hysteria2SettingsModal
          server={s}
          onClose={() => setHy2ModalOpen(false)}
          onSaved={(updated) => {
            onServerUpdated?.(updated);
            onNotify?.("ok", t("Настройки Hysteria 2 сохранены"));
          }}
          onToast={(type, text) => onNotify?.(type, text)}
          onStreamAction={onStreamAction}
        />
      ) : null}


      {openfluxModalOpen ? (
        <OpenFluxModal
          server={s}
          onClose={() => setOpenfluxModalOpen(false)}
          onSuccess={(msg) => onNotify?.("ok", msg)}
          onError={(err) => onNotify?.("err", err)}
        />
      ) : null}
    </>
  );
}
