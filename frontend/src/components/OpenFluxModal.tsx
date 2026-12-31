import { useEffect, useMemo, useState } from "react";
import AdminModalBackdrop from "./AdminModalBackdrop";
import OpenFluxQrModal from "./OpenFluxQrModal";
import { OPENFLUX_APP_LINKS } from "../lib/openfluxLinks";
import { useAdminI18n } from "../i18n/adminI18n";
import {
  deleteOpenFluxChannel,
  deployOpenFluxChannel,
  listOpenFluxChannels,
  toggleOpenFluxChannel,
  type OpenFluxCarrierType,
  type OpenFluxChannelDto,
  type OpenFluxMode,
  type ServerDto,
} from "../api";

export interface OpenFluxModalPrefill {
  channelName?: string;
  carrierType?: OpenFluxCarrierType;
  carrierUrl?: string;
  mode?: OpenFluxMode;
  directPort?: number;
}

interface Props {
  server: ServerDto;
  prefill?: OpenFluxModalPrefill | null;
  onClose: () => void;
  onSuccess?: (msg: string) => void;
  onError?: (err: string) => void;
}

function nextChannelDefaults(channels: OpenFluxChannelDto[]): { name: string; port: number } {
  let maxN = 0;
  let maxPort = 4489;
  for (const ch of channels) {
    const m = /^rescue-(\d+)$/i.exec(ch.channel_name);
    if (m) maxN = Math.max(maxN, Number(m[1]) || 0);
    if (ch.direct_port) maxPort = Math.max(maxPort, ch.direct_port);
  }
  return { name: `rescue-${maxN + 1 || 1}`, port: Math.min(maxPort + 1, 65535) };
}

function formatSessionAt(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ClientOccupancyBadge({ channel }: { channel: OpenFluxChannelDto }) {
  const { t } = useAdminI18n();
  const live = channel.live;
  if (!live) {
    return (
      <span
        style={{
          fontSize: "0.72rem",
          padding: "2px 6px",
          borderRadius: 4,
          background: "rgba(255,255,255,0.06)",
          color: "var(--muted, #9ca3af)",
        }}
      >
        {t("Статус клиента:")} …
      </span>
    );
  }

  if (live.client_connected || live.client_state === "in_use") {
    const when = formatSessionAt(live.last_session_at);
    const transport = live.last_session_transport
      ? live.last_session_transport === "cupsonline"
        ? "Cups.online"
        : live.last_session_transport === "direct"
          ? "Direct"
          : live.last_session_transport
      : null;
    return (
      <span
        title={t("На этом ключе уже есть клиентская сессия (1 устройство на ключ)")}
        style={{
          fontSize: "0.72rem",
          padding: "2px 6px",
          borderRadius: 4,
          backgroundColor: "rgba(245, 158, 11, 0.15)",
          color: "#fbbf24",
          border: "1px solid rgba(245, 158, 11, 0.35)",
          fontWeight: 650,
        }}
      >
        {t("Используется")}
        {transport ? ` · ${transport}` : ""}
        {when ? ` · ${t("с {when}", { when })}` : ""}
      </span>
    );
  }

  if (channel.status === "active" && live.unit_active) {
    return (
      <span
        style={{
          fontSize: "0.72rem",
          padding: "2px 6px",
          borderRadius: 4,
          backgroundColor: "rgba(16, 185, 129, 0.12)",
          color: "#34d399",
          border: "1px solid rgba(16, 185, 129, 0.28)",
          fontWeight: 650,
        }}
      >
        {t("Свободен")}
      </span>
    );
  }

  return (
    <span
      style={{
        fontSize: "0.72rem",
        padding: "2px 6px",
        borderRadius: 4,
        background: "rgba(255,255,255,0.06)",
        color: "var(--muted, #9ca3af)",
      }}
    >
      {t("Нет сессии")}
    </span>
  );
}

export default function OpenFluxModal({ server, prefill, onClose, onSuccess, onError }: Props) {
  const { t } = useAdminI18n();
  const [channels, setChannels] = useState<OpenFluxChannelDto[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);

  // Form states
  const [carrierType, setCarrierType] = useState<OpenFluxCarrierType>(prefill?.carrierType || "cupsonline");
  const [carrierUrl, setCarrierUrl] = useState(prefill?.carrierUrl || "");
  const [mode, setMode] = useState<OpenFluxMode>(prefill?.mode || "l3");
  const [directPort, setDirectPort] = useState<number>(prefill?.directPort || 4490);
  const [channelName, setChannelName] = useState(prefill?.channelName || "rescue-1");
  const [isRescue, setIsRescue] = useState(false);
  const [defaultsReady, setDefaultsReady] = useState(Boolean(prefill));

  // Deploy process
  const [deploying, setDeploying] = useState(false);
  const [deployLogs, setDeployLogs] = useState<string[]>([]);
  const [deployedChannel, setDeployedChannel] = useState<OpenFluxChannelDto | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [qrModalTarget, setQrModalTarget] = useState<OpenFluxChannelDto | null>(null);

  const occupancy = useMemo(() => {
    const inUse = channels.filter((c) => c.live?.client_connected || c.live?.client_state === "in_use").length;
    const free = channels.filter(
      (c) => c.status === "active" && c.live?.unit_active && !c.live?.client_connected && c.live?.client_state !== "in_use",
    ).length;
    return { inUse, free };
  }, [channels]);

  const loadChannels = async () => {
    try {
      setLoadingChannels(true);
      const res = await listOpenFluxChannels(server.id);
      if (res.ok) {
        setChannels(res.channels);
        if (!defaultsReady && !prefill && !deploying) {
          const next = nextChannelDefaults(res.channels);
          setChannelName(next.name);
          setDirectPort(next.port);
          setDefaultsReady(true);
        }
      }
    } catch (e) {
      console.error("Ошибка загрузки каналов OpenFlux:", e);
    } finally {
      setLoadingChannels(false);
    }
  };

  useEffect(() => {
    if (!prefill) {
      setDefaultsReady(false);
    }
    loadChannels();
    const timer = window.setInterval(() => {
      void loadChannels();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [server.id]);

  const handleDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeploying(true);
    setDeployLogs([t("Старт развертывания OpenFlux на {name} ({host})...", { name: server.name, host: server.host })]);
    setDeployedChannel(null);

    try {
      const res = await deployOpenFluxChannel(
        {
          server_id: server.id,
          channel_name: channelName.trim() || undefined,
          carrier_type: carrierType,
          carrier_url: carrierUrl.trim() || undefined,
          mode,
          direct_port: directPort,
          is_rescue: isRescue,
        },
        (line) => setDeployLogs((prev) => [...prev, line]),
      );

      if (res.ok && res.channel) {
        if (res.logs && res.logs.length > 0) {
          setDeployLogs(res.logs);
        } else {
          setDeployLogs((prev) => [...prev, t("Успешно завершено!")]);
        }
        setDeployedChannel(res.channel);
        onSuccess?.(t("OpenFlux канал \"{name}\" успешно развернут!", { name: res.channel.channel_name }));
        await loadChannels();
      } else {
        throw new Error(t("Не удалось развернуть канал"));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDeployLogs((prev) => [...prev, `[${t("ОШИБКА")}] ${msg}`]);
      onError?.(msg);
    } finally {
      setDeploying(false);
    }
  };

  const handleToggle = async (channelId: string) => {
    try {
      const res = await toggleOpenFluxChannel(channelId);
      if (res.ok) {
        setChannels((prev) => prev.map((c) => (c.id === channelId ? res.channel : c)));
        onSuccess?.(t("Статус канала изменен на {status}", { status: res.channel.status }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onError?.(msg);
    }
  };

  const handleDelete = async (channelId: string) => {
    if (!window.confirm(t("Удалить этот канал OpenFlux с сервера?"))) return;
    try {
      const res = await deleteOpenFluxChannel(channelId);
      if (res.ok) {
        setChannels((prev) => prev.filter((c) => c.id !== channelId));
        if (deployedChannel?.id === channelId) {
          setDeployedChannel(null);
        }
        onSuccess?.(t("Канал OpenFlux удален"));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onError?.(msg);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <AdminModalBackdrop
      className="openflux-modal-backdrop"
      onClose={deploying ? undefined : onClose}
      escapeEnabled={!deploying}
    >
      <div
        className="modal modal--wide openflux-modal proto-settings-modal"
        role="dialog"
        aria-labelledby="openflux-modal-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: "var(--panel, #181b22)",
          color: "var(--text, #f3f4f6)",
        }}
      >
        <div className="modal-head openflux-head">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontSize: 26 }} aria-hidden>🛡️</span>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 id="openflux-modal-title" style={{ margin: 0, fontSize: "1.2rem", fontWeight: 700 }}>
                  {t("OpenFlux — Обход Белых Списков")}
                </h2>
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 650,
                    padding: "2px 8px",
                    borderRadius: 6,
                    background: "rgba(99, 102, 241, 0.15)",
                    color: "#818cf8",
                    border: "1px solid rgba(99, 102, 241, 0.3)",
                    letterSpacing: "0.02em",
                  }}
                >
                  {t("ТСПУ Bypass")}
                </span>
              </div>
              <p style={{ margin: "3px 0 0", fontSize: "0.82rem", color: "var(--muted, #9ca3af)" }}>
                {t("Сервер:")} <b>{server.name || server.host}</b> (<code>{server.host}</code>)
              </p>
            </div>
          </div>
          <button
            type="button"
            className="ghost modal-close"
            onClick={onClose}
            disabled={deploying}
            aria-label={t("Закрыть")}
            style={{
              fontSize: "1.5rem",
              background: "none",
              border: "none",
              color: "var(--muted, #9ca3af)",
              cursor: deploying ? "not-allowed" : "pointer",
              lineHeight: 1,
              padding: "4px 8px",
            }}
          >
            ✕
          </button>
        </div>

        <div className="modal-body openflux-body">
          {/* Active channels section */}
          <div className="openflux-card" style={{ marginBottom: 20 }}>
            <h3 style={{ fontSize: "0.95rem", margin: "0 0 12px 0", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span>{t("Развернутые каналы")}</span>
              <span
                style={{
                  fontSize: "0.75rem",
                  padding: "1px 8px",
                  borderRadius: 10,
                  background: "rgba(255, 255, 255, 0.08)",
                  color: "var(--text, #fff)",
                }}
              >
                {channels.length}
              </span>
              {channels.length > 0 && (
                <span style={{ fontSize: "0.78rem", color: "var(--muted, #9ca3af)", fontWeight: 500 }}>
                  · {t("свободно {free} · занято {inUse}", { free: occupancy.free, inUse: occupancy.inUse })}
                </span>
              )}
            </h3>

            {loadingChannels && channels.length === 0 ? (
              <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--muted, #9ca3af)" }}>{t("Загрузка каналов...")}</p>
            ) : channels.length === 0 ? (
              <div
                style={{
                  padding: "14px 16px",
                  borderRadius: 8,
                  backgroundColor: "rgba(255, 255, 255, 0.03)",
                  border: "1px dashed rgba(255, 255, 255, 0.15)",
                  color: "var(--muted, #9ca3af)",
                  fontSize: "0.88rem",
                }}
              >
                {t("На этом сервере еще не развернуты каналы OpenFlux. Заполните форму ниже для запуска в 1 клик.")}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {[...channels]
                  .sort((a, b) => a.direct_port - b.direct_port || a.channel_name.localeCompare(b.channel_name))
                  .map((ch) => (
                  <div
                    key={ch.id}
                    style={{
                      padding: "12px 14px",
                      borderRadius: 10,
                      backgroundColor:
                        ch.live?.client_connected || ch.live?.client_state === "in_use"
                          ? "rgba(245, 158, 11, 0.06)"
                          : "rgba(255, 255, 255, 0.04)",
                      border:
                        ch.live?.client_connected || ch.live?.client_state === "in_use"
                          ? "1px solid rgba(245, 158, 11, 0.28)"
                          : "1px solid rgba(255, 255, 255, 0.08)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      flexWrap: "wrap",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: "50%",
                            backgroundColor:
                              ch.live?.client_connected || ch.live?.client_state === "in_use"
                                ? "#f59e0b"
                                : ch.status === "active"
                                  ? "#10b981"
                                  : "#ef4444",
                          }}
                        />
                        <strong style={{ fontSize: "0.95rem" }}>{ch.channel_name}</strong>
                        <ClientOccupancyBadge channel={ch} />
                        <span
                          style={{
                            fontSize: "0.72rem",
                            textTransform: "uppercase",
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "rgba(255, 255, 255, 0.08)",
                          }}
                        >
                          {ch.mode}
                        </span>
                        <span
                          style={{
                            fontSize: "0.72rem",
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "rgba(255, 255, 255, 0.08)",
                          }}
                        >
                          {ch.carrier_type === "cupsonline"
                            ? "Cups.online"
                            : ch.carrier_type === "vyandex"
                            ? t("Яндекс Документы")
                            : "Mail.ru"}
                        </span>
                        {ch.is_rescue && (
                          <span
                            style={{
                              fontSize: "0.72rem",
                              padding: "2px 6px",
                              borderRadius: 4,
                              backgroundColor: "rgba(16, 185, 129, 0.15)",
                              color: "#10b981",
                              border: "1px solid rgba(16, 185, 129, 0.3)",
                            }}
                          >
                            {t("Спасательный канал")}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "0.8rem", color: "var(--muted, #9ca3af)" }}>
                        {t("Прямой порт:")} <code>:{ch.direct_port}</code> · {t("Служба:")}{" "}
                        <span style={{ color: ch.status === "active" ? "#10b981" : "#ef4444" }}>
                          {ch.status === "active" ? t("Активна") : t("Отключена")}
                        </span>
                        {ch.live && (
                          <>
                            {" "}
                            · unit:{" "}
                            <span style={{ color: ch.live.unit_active ? "#10b981" : "#ef4444" }}>
                              {ch.live.unit_active ? "online" : "offline"}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setQrModalTarget(ch)}
                        title={t("Показать крупный QR-код для этого канала")}
                      >
                        {t("📷 QR-код")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleCopy(ch.share_link)}
                        title={t("Скопировать ссылку openflux://")}
                      >
                        {t("Копировать ссылку")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleToggle(ch.id)}
                      >
                        {ch.status === "active" ? t("Отключить") : t("Включить")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDelete(ch.id)}
                        title={t("Удалить канал")}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Result QR / Link card */}
          {deployedChannel && (
            <div
              className="openflux-card"
              style={{
                marginBottom: 20,
                backgroundColor: "rgba(16, 185, 129, 0.1)",
                border: "1px solid rgba(16, 185, 129, 0.35)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <strong style={{ color: "#10b981", fontSize: "0.95rem" }}>
                  {t("🎉 Канал успешно развернут и готов к работе!")}
                </strong>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => handleCopy(deployedChannel.share_link)}
                >
                  {copiedLink ? t("✓ Скопировано!") : t("Скопировать openflux://")}
                </button>
              </div>

              <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setQrModalTarget(deployedChannel)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setQrModalTarget(deployedChannel);
                    }
                  }}
                  title={t("Нажмите, чтобы открыть QR-код крупно")}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    cursor: "pointer",
                    textDecoration: "none",
                  }}
                >
                  <div
                    style={{
                      width: 150,
                      height: 150,
                      backgroundColor: "#ffffff",
                      padding: 8,
                      borderRadius: 12,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      boxShadow: "0 6px 18px rgba(0,0,0,0.35)",
                      border: "2px solid rgba(255,255,255,0.2)",
                      transition: "transform 0.15s ease, box-shadow 0.15s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.transform = "scale(1.03)";
                      e.currentTarget.style.boxShadow = "0 8px 24px rgba(99, 102, 241, 0.4)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = "scale(1)";
                      e.currentTarget.style.boxShadow = "0 6px 18px rgba(0,0,0,0.35)";
                    }}
                  >
                    {deployedChannel.qr_svg ? (
                      <img
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(deployedChannel.qr_svg)}`}
                        alt={t("QR-код OpenFlux")}
                        style={{ width: "100%", height: "100%", display: "block", imageRendering: "crisp-edges" }}
                      />
                    ) : null}
                  </div>
                  <span
                    style={{
                      marginTop: 6,
                      fontSize: "0.72rem",
                      color: "#38bdf8",
                      fontWeight: 600,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    {t("🔍 Увеличить QR")}
                  </span>
                </div>

                <div style={{ flex: 1, minWidth: 220 }}>
                  <p style={{ margin: "0 0 8px 0", fontSize: "0.85rem", color: "var(--muted, #9ca3af)" }}>
                    {t("Отсканируйте QR-код в мобильном приложении OpenFlux или скопируйте ссылку:")}
                  </p>
                  <input
                    type="text"
                    readOnly
                    value={deployedChannel.share_link}
                    style={{
                      width: "100%",
                      fontSize: "0.8rem",
                      padding: "8px 12px",
                      borderRadius: 6,
                      backgroundColor: "rgba(0,0,0,0.35)",
                      border: "1px solid rgba(255,255,255,0.12)",
                      fontFamily: "monospace",
                      color: "var(--text, #fff)",
                    }}
                  />
                  <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setQrModalTarget(deployedChannel)}
                    >
                      {t("🔍 Открыть крупно")}
                    </button>
                    <a
                      href={OPENFLUX_APP_LINKS.androidApk}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      Android APK
                    </a>
                    <a
                      href={OPENFLUX_APP_LINKS.iosTestFlight}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      iOS TestFlight
                    </a>
                    <a
                      href={OPENFLUX_APP_LINKS.desktop}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      Desktop
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Deploy form */}
          <form onSubmit={handleDeploy} className="openflux-card">
            <h3 style={{ fontSize: "1rem", margin: "0 0 14px 0", fontWeight: 700 }}>{t("Новый канал OpenFlux")}</h3>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14, marginBottom: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: "0.85rem", marginBottom: 6, color: "var(--text, #f3f4f6)" }}>
                  {t("Имя канала (systemd инстанс)")}
                </label>
                <input
                  type="text"
                  className="input"
                  value={channelName}
                  onChange={(e) => setChannelName(e.target.value)}
                  placeholder="rescue-1"
                  required
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.85rem", marginBottom: 6, color: "var(--text, #f3f4f6)" }}>
                  {t("Прямой TCP-порт (Direct Transport)")}
                </label>
                <input
                  type="number"
                  className="input"
                  value={directPort}
                  onChange={(e) => setDirectPort(Number(e.target.value))}
                  min={1024}
                  max={65535}
                  required
                />
              </div>
            </div>

            {/* Carrier selection */}
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: "block", fontSize: "0.85rem", marginBottom: 6, color: "var(--text, #f3f4f6)" }}>
                {t("Несущая платформа (Транспорт обхода ТСПУ)")}
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
                <label className={`openflux-carrier-pill ${carrierType === "cupsonline" ? "is-active" : ""}`}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      type="radio"
                      name="carrier"
                      checked={carrierType === "cupsonline"}
                      onChange={() => setCarrierType("cupsonline")}
                    />
                    <strong>Cups.online</strong>
                  </div>
                  <span style={{ fontSize: "0.75rem", color: "var(--muted, #9ca3af)" }}>
                    {t("1 клик, полностью автономно (Centrifugo)")}
                  </span>
                </label>

                <label className={`openflux-carrier-pill ${carrierType === "vyandex" ? "is-active" : ""}`}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      type="radio"
                      name="carrier"
                      checked={carrierType === "vyandex"}
                      onChange={() => setCarrierType("vyandex")}
                    />
                    <strong>{t("Яндекс Документы")}</strong>
                  </div>
                  <span style={{ fontSize: "0.75rem", color: "var(--muted, #9ca3af)" }}>
                    {t("Нужна ссылка на документ docs.yandex.ru")}
                  </span>
                </label>

                <label className={`openflux-carrier-pill ${carrierType === "mailru" ? "is-active" : ""}`}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      type="radio"
                      name="carrier"
                      checked={carrierType === "mailru"}
                      onChange={() => setCarrierType("mailru")}
                    />
                    <strong>{t("Mail.ru Облако")}</strong>
                  </div>
                  <span style={{ fontSize: "0.75rem", color: "var(--muted, #9ca3af)" }}>
                    {t("Нужна ссылка cloud.mail.ru/public/...")}
                  </span>
                </label>
              </div>
            </div>

            {/* Carrier URL input if needed */}
            {carrierType !== "cupsonline" && (
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: "block", fontSize: "0.85rem", marginBottom: 6, color: "var(--text, #f3f4f6)" }}>
                  {carrierType === "vyandex" ? t("Ссылка на Яндекс Документ") : t("Ссылка на публичный файл Mail.ru")}
                </label>
                <input
                  type="url"
                  className="input"
                  value={carrierUrl}
                  onChange={(e) => setCarrierUrl(e.target.value)}
                  placeholder={
                    carrierType === "vyandex"
                      ? "https://docs.yandex.ru/edit/d/..."
                      : "https://cloud.mail.ru/public/..."
                  }
                  required
                />
              </div>
            )}

            {/* Mode selection */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14, marginBottom: 16 }}>
              <div>
                <label style={{ display: "block", fontSize: "0.85rem", marginBottom: 6, color: "var(--text, #f3f4f6)" }}>
                  {t("Сетевой режим ноды")}
                </label>
                <select
                  className="input"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as OpenFluxMode)}
                >
                  <option value="l3">{t("L3 (Raw socket + iptables, высокая скорость)")}</option>
                  <option value="l4">{t("L4 (gVisor userspace, совместимость)")}</option>
                </select>
              </div>

              <div style={{ display: "flex", alignItems: "center", paddingTop: 24 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: "0.85rem", color: "var(--text, #f3f4f6)" }}>
                  <input
                    type="checkbox"
                    checked={isRescue}
                    onChange={(e) => setIsRescue(e.target.checked)}
                  />
                  {t("Сделать аварийным спасательным каналом для клиентов")}
                </label>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={deploying}>
                {t("Отмена")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={deploying}>
                {deploying ? t("Развертывание...") : t("Развернуть OpenFlux")}
              </button>
            </div>
          </form>

          {/* Logs terminal */}
          {deployLogs.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <label style={{ display: "block", fontSize: "0.85rem", marginBottom: 6, color: "var(--muted, #9ca3af)" }}>
                {t("Лог операции:")}
              </label>
              <pre
                style={{
                  backgroundColor: "#0d1117",
                  color: "#38bdf8",
                  padding: 12,
                  borderRadius: 8,
                  fontSize: "0.78rem",
                  fontFamily: "monospace",
                  maxHeight: 180,
                  overflowY: "auto",
                  whiteSpace: "pre-wrap",
                  border: "1px solid rgba(255,255,255,0.12)",
                }}
              >
                {deployLogs.join("\n")}
              </pre>
            </div>
          )}
        </div>
      </div>
      <OpenFluxQrModal channel={qrModalTarget} onClose={() => setQrModalTarget(null)} />
    </AdminModalBackdrop>
  );
}
