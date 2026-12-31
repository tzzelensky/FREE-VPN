import { useEffect, useMemo, useState } from "react";
import {
  createWireguardPeer,
  deleteWireguardPeer,
  deployServerWireguard,
  fetchWireguardPeerConfig,
  fetchWireguardStatus,
  getWireguardPeerDownloadUrl,
  listWireguardPeers,
  uninstallServerWireguard,
  updateWireguardPeer,
  type RouterServerDto,
  type WgLivePeerStatDto,
  type WgLiveStatusDto,
  type WgPeerConfigDto,
  type WgPeerDto,
} from "../../api/routers";
import type { UserDto } from "../../api/users";
import { adminT, useAdminI18n } from "../../i18n/adminI18n";
import WgCudyModal from "./WgCudyModal";

const MTU_PRESETS = [
  { value: 1420, label: "1420 (стандарт)" },
  { value: 1360, label: "1360 (PPPoE / мобильный)" },
  { value: 1280, label: "1280 (минимум при фрагментации)" },
];

export function formatRouterBytes(bytes: number): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} ${adminT("Б")}`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} ${adminT("КБ")}`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} ${adminT("МБ")}`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} ${adminT("ГБ")}`;
}

export function formatHandshakeAge(ageSec: number | null): string {
  if (ageSec == null) return adminT("Нет handshake");
  if (ageSec < 60) return adminT("{n} сек. назад", { n: ageSec });
  if (ageSec < 3600) return adminT("{n} мин. назад", { n: Math.floor(ageSec / 60) });
  if (ageSec < 86400) return adminT("{n} ч. назад", { n: Math.floor(ageSec / 3600) });
  return adminT("{n} дн. назад", { n: Math.floor(ageSec / 86400) });
}

function triggerFileDownload(filename: string, content: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Props = {
  server: RouterServerDto;
  users: UserDto[];
  onServerUpdated: (s: RouterServerDto) => void;
  onNotify: (type: "ok" | "err", text: string) => void;
  onSwitchToOvpn: () => void;
};

export default function WireguardPanel({
  server,
  users,
  onServerUpdated,
  onNotify,
  onSwitchToOvpn,
}: Props) {
  const { t } = useAdminI18n();
  const [port, setPort] = useState(String(server.wg_port || 51820));
  const [subnet, setSubnet] = useState(server.wg_subnet || "10.66.66.0/24");
  const [dns, setDns] = useState(server.wg_dns || "1.1.1.1, 8.8.8.8");
  const [mtu, setMtu] = useState(server.wg_mtu || 1420);

  const [peers, setPeers] = useState<WgPeerDto[]>([]);
  const [loadingPeers, setLoadingPeers] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<WgLiveStatusDto | null>(null);

  // Форма создания пира
  const [newName, setNewName] = useState("");
  const [newUserId, setNewUserId] = useState<string>("");
  const [newMtu, setNewMtu] = useState<string>("");
  const [usePsk, setUsePsk] = useState(true);
  const [newRoutingMode, setNewRoutingMode] = useState<"all" | "services">("services");

  // Модалка «Поля для Cudy»
  const [cudyModal, setCudyModal] = useState<{
    peerId: string;
    peerName: string;
    config: Omit<WgPeerConfigDto, "ok">;
  } | null>(null);

  useEffect(() => {
    setPort(String(server.wg_port || 51820));
    setSubnet(server.wg_subnet || "10.66.66.0/24");
    setDns(server.wg_dns || "1.1.1.1, 8.8.8.8");
    setMtu(server.wg_mtu || 1420);
    setLiveStatus(null);
  }, [server.id, server.wg_port, server.wg_subnet, server.wg_dns, server.wg_mtu]);

  useEffect(() => {
    let cancelled = false;
    setLoadingPeers(true);
    listWireguardPeers(server.id)
      .then((res) => {
        if (!cancelled) setPeers(res.peers);
      })
      .catch((e) => {
        if (!cancelled) onNotify("err", e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingPeers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [server.id]);

  const livePeerByPub = useMemo(() => {
    const map = new Map<string, WgLivePeerStatDto>();
    for (const lp of liveStatus?.peers ?? []) {
      map.set(lp.public_key, lp);
    }
    return map;
  }, [liveStatus]);

  async function handleDeploy() {
    setBusyAction("deploy");
    try {
      const res = await deployServerWireguard(server.id, {
        port: Number(port) || 51820,
        subnet: subnet.trim(),
        dns: dns.trim(),
        mtu,
      });
      onServerUpdated(res.server);
      const xrayNote = res.xray_active_after ? ` ${t("Xray работает штатно.")}` : "";
      onNotify("ok", `${t("WireGuard развёрнут на UDP/{port} ({iface}).", { port: res.server.wg_port, iface: res.server.wg_interface })}${xrayNote}`);
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUninstall() {
    if (!window.confirm(t("Удалить WireGuard с сервера «{name}»? VLESS/Xray и остальные сервисы не будут затронуты.", { name: server.name }))) {
      return;
    }
    setBusyAction("uninstall");
    try {
      const res = await uninstallServerWireguard(server.id, false);
      onServerUpdated(res.server);
      setLiveStatus(null);
      onNotify("ok", t("WireGuard удалён с сервера."));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCheckHandshake() {
    setBusyAction("status");
    try {
      const res = await fetchWireguardStatus(server.id);
      setLiveStatus(res.status);
      if (!res.status.active) {
        onNotify("err", res.status.raw_error || t("Интерфейс WireGuard не активен на сервере."));
      } else {
        const onlineCount = res.status.peers.filter((p) => p.online).length;
        onNotify("ok", t("wg show: интерфейс активен (UDP/{port}), онлайн-пиров: {count}.", { port: res.status.listen_port, count: onlineCount }));
      }
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreatePeer(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      onNotify("err", t("Введите название пира (например, «Cudy Дом»)."));
      return;
    }
    setBusyAction("create_peer");
    try {
      const res = await createWireguardPeer(server.id, {
        name: trimmed,
        user_id: newUserId ? Number(newUserId) : null,
        mtu: newMtu ? Number(newMtu) : null,
        use_preshared_key: usePsk,
        routing_mode: newRoutingMode,
      });
      setPeers((prev) => [...prev, res.peer]);
      onServerUpdated({ ...server, wg_peers_count: server.wg_peers_count + 1 });
      setNewName("");
      setNewUserId("");
      setNewMtu("");
      setCudyModal({ peerId: res.peer.id, peerName: res.peer.name, config: res.config });
      onNotify("ok", t("Пир «{name}» ({ip}) создан и применён без разрыва туннелей.", { name: res.peer.name, ip: res.peer.client_ip }));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTogglePeer(peer: WgPeerDto) {
    setBusyAction(`toggle:${peer.id}`);
    try {
      const res = await updateWireguardPeer(server.id, peer.id, { enabled: !peer.enabled });
      setPeers((prev) => prev.map((p) => (p.id === peer.id ? res.peer : p)));
      onNotify("ok", res.peer.enabled ? t("Пир «{name}» включён.", { name: peer.name }) : t("Пир «{name}» отключён.", { name: peer.name }));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePeerMtuChange(peer: WgPeerDto, rawVal: string) {
    const val = rawVal.trim() === "" ? null : Number(rawVal);
    if (val != null && (!Number.isFinite(val) || val < 1200 || val > 1500)) {
      onNotify("err", t("MTU должен быть от 1200 до 1500 (или пусто — наследовать от сервера)."));
      return;
    }
    setBusyAction(`mtu:${peer.id}`);
    try {
      const res = await updateWireguardPeer(server.id, peer.id, { mtu: val });
      setPeers((prev) => prev.map((p) => (p.id === peer.id ? res.peer : p)));
      onNotify("ok", t("MTU пира «{name}» обновлён.", { name: peer.name }));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleChangeRoutingMode(peer: WgPeerDto, mode: "all" | "services") {
    setBusyAction(`route:${peer.id}`);
    try {
      const res = await updateWireguardPeer(server.id, peer.id, { routing_mode: mode });
      setPeers((prev) => prev.map((p) => (p.id === peer.id ? res.peer : p)));
      onNotify(
        "ok",
        mode === "services"
          ? t("Для «{name}» включён режим «Только TG + YouTube + соцсети» (скачайте обновлённый .conf).", { name: peer.name })
          : t("Для «{name}» включён режим «Весь трафик 0.0.0.0/0» (скачайте обновлённый .conf).", { name: peer.name }),
      );
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeletePeer(peer: WgPeerDto) {
    if (!window.confirm(t("Удалить пир «{name}» ({ip})? Роутер сразу потеряет доступ.", { name: peer.name, ip: peer.client_ip }))) {
      return;
    }
    setBusyAction(`del:${peer.id}`);
    try {
      await deleteWireguardPeer(server.id, peer.id);
      setPeers((prev) => prev.filter((p) => p.id !== peer.id));
      onServerUpdated({ ...server, wg_peers_count: Math.max(0, server.wg_peers_count - 1) });
      onNotify("ok", t("Пир «{name}» удалён.", { name: peer.name }));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleOpenCudy(peer: WgPeerDto) {
    setBusyAction(`cudy:${peer.id}`);
    try {
      const cfg = await fetchWireguardPeerConfig(server.id, peer.id);
      setCudyModal({ peerId: peer.id, peerName: peer.name, config: cfg });
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  const anyOnline = (liveStatus?.peers ?? []).some((p) => p.online);
  const showDpiHint = Boolean(liveStatus?.active && peers.length > 0 && !anyOnline);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* Настройки и деплой WireGuard */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">{t("Стандартный WireGuard — {name}", { name: server.name })}</h3>
            <p className="field-hint" style={{ margin: "0.15rem 0 0" }}>
              {t("Совместим со стоковыми прошивками Cudy WR3000E v2.0, Keenetic, MikroTik, ASUS. Xray и VLESS не затрагиваются.")}
            </p>
          </div>
          <span className={`pill ${server.wg_deployed ? "pill-online" : "pill-offline"}`}>
            {server.wg_deployed ? t("Активен • UDP/{port}", { port: server.wg_port }) : t("Не развёрнут")}
          </span>
        </div>

        <div className="panel-body">
          <div className="routers-grid-form">
            <div className="form-group">
              <label className="field-label" htmlFor="wg-port">{t("UDP-порт")}</label>
              <input
                id="wg-port"
                type="number"
                min={1}
                max={65535}
                className="input"
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="field-label" htmlFor="wg-subnet">{t("Подсеть (/24)")}</label>
              <input
                id="wg-subnet"
                type="text"
                className="input"
                placeholder="10.66.66.0/24"
                value={subnet}
                onChange={(e) => setSubnet(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="field-label" htmlFor="wg-dns">{t("DNS для клиентов")}</label>
              <input
                id="wg-dns"
                type="text"
                className="input"
                placeholder="1.1.1.1, 8.8.8.8"
                value={dns}
                onChange={(e) => setDns(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="field-label" htmlFor="wg-mtu">MTU</label>
              <input
                id="wg-mtu"
                type="number"
                min={1200}
                max={1500}
                className="input"
                value={mtu}
                onChange={(e) => setMtu(Number(e.target.value) || 1420)}
              />
              <div className="routers-mtu-presets">
                {MTU_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={`routers-mtu-chip${mtu === p.value ? " is-active" : ""}`}
                    onClick={() => setMtu(p.value)}
                  >
                    {p.value}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="routers-actions-bar">
            <button
              type="button"
              className="btn primary"
              disabled={busyAction !== null}
              onClick={() => void handleDeploy()}
            >
              {busyAction === "deploy"
                ? t("Развёртывание…")
                : server.wg_deployed
                  ? t("Перенастроить WireGuard")
                  : t("Развернуть WireGuard")}
            </button>

            {server.wg_deployed ? (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleCheckHandshake()}
                >
                  {busyAction === "status" ? t("Проверка…") : t("Проверить handshake (wg show)")}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={busyAction !== null}
                  onClick={() => void handleUninstall()}
                >
                  {busyAction === "uninstall" ? t("Удаление…") : t("Удалить WireGuard")}
                </button>
              </>
            ) : null}
          </div>

          {liveStatus ? (
            <div className={`routers-status-banner ${liveStatus.active ? (showDpiHint ? "is-warn" : "is-ok") : "is-danger"}`}>
              <div>
                <strong>
                  {liveStatus.active
                    ? t("Интерфейс {iface} активен (UDP/{port})", { iface: liveStatus.iface, port: liveStatus.listen_port })
                    : t("Интерфейс {iface} не активен", { iface: liveStatus.iface })}
                </strong>
                {showDpiHint ? (
                  <div className="routers-peer-sub">
                    {t("Ни один пир ещё не прошёл handshake. Если роутер уже настроен и трафик не идёт — возможно, провайдер режет UDP/WireGuard по DPI. Попробуйте резервный OpenVPN TCP.")}
                  </div>
                ) : liveStatus.raw_error ? (
                  <div className="routers-peer-sub">{liveStatus.raw_error}</div>
                ) : null}
              </div>
              {showDpiHint ? (
                <button type="button" className="btn btn-sm" onClick={onSwitchToOvpn}>
                  {t("Перейти к OpenVPN TCP")}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Пиры WireGuard */}
      <section className="panel">
        <div className="panel-header">
          <h3 className="panel-title">{t("Пиры роутеров ({count})", { count: peers.length })}</h3>
          {server.wg_server_public_key ? (
            <span className="routers-mono" style={{ color: "var(--muted)" }} title={server.wg_server_public_key}>
              PubKey: {server.wg_server_public_key.slice(0, 12)}…
            </span>
          ) : null}
        </div>

        <div className="panel-body">
          {server.wg_deployed ? (
            <form className="routers-add-form" onSubmit={(e) => void handleCreatePeer(e)}>
              <div className="form-group">
                <label className="field-label" htmlFor="wg-new-name">{t("Название пира")}</label>
                <input
                  id="wg-new-name"
                  type="text"
                  className="input"
                  placeholder={t("Например, Cudy Дом")}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="field-label" htmlFor="wg-new-user">{t("Клиент (опционально)")}</label>
                <select
                  id="wg-new-user"
                  className="input"
                  value={newUserId}
                  onChange={(e) => setNewUserId(e.target.value)}
                >
                  <option value="">{t("Без привязки")}</option>
                  {users.map((u) => (
                    <option key={u.id} value={String(u.id)}>
                      #{u.id} — {u.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="field-label" htmlFor="wg-new-mtu">{t("MTU (опц.)")}</label>
                <input
                  id="wg-new-mtu"
                  type="number"
                  min={1200}
                  max={1500}
                  className="input"
                  placeholder={String(server.wg_mtu || 1420)}
                  value={newMtu}
                  onChange={(e) => setNewMtu(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="field-label" htmlFor="wg-new-route">{t("Маршрутизация")}</label>
                <select
                  id="wg-new-route"
                  className="input"
                  value={newRoutingMode}
                  onChange={(e) => setNewRoutingMode(e.target.value === "all" ? "all" : "services")}
                >
                  <option value="services">{t("Только TG + YouTube + соцсети")}</option>
                  <option value="all">{t("Весь трафик (0.0.0.0/0)")}</option>
                </select>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.78rem", color: "var(--muted)" }}>
                  <input
                    type="checkbox"
                    checked={usePsk}
                    onChange={(e) => setUsePsk(e.target.checked)}
                  />
                  PresharedKey
                </label>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={busyAction !== null}
                >
                  {busyAction === "create_peer" ? t("Создание…") : t("+ Создать пир")}
                </button>
              </div>
            </form>
          ) : (
            <div className="routers-empty" style={{ marginBottom: "0.75rem" }}>
              {t("Разверните WireGuard выше, чтобы создавать пиры и скачивать конфиги для роутеров.")}
            </div>
          )}

          {loadingPeers ? (
            <div className="routers-empty">{t("Загрузка пиров…")}</div>
          ) : peers.length === 0 ? (
            <div className="routers-empty">{t("Пока нет пиров WireGuard на этом сервере.")}</div>
          ) : (
            <div className="routers-table-wrap">
              <table className="routers-table">
                <thead>
                  <tr>
                    <th>{t("Пир / Клиент")}</th>
                    <th>IP</th>
                    <th>{t("Handshake / Трафик")}</th>
                    <th>MTU</th>
                    <th>{t("Вкл")}</th>
                    <th>{t("Действия")}</th>
                  </tr>
                </thead>
                <tbody>
                  {peers.map((peer) => {
                    const stat = livePeerByPub.get(peer.public_key);
                    return (
                      <tr key={peer.id}>
                        <td>
                          <div className="routers-peer-name" style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                            <span>{peer.name}</span>
                            {peer.routing_mode === "services" ? (
                              <span className="pill pill-online" style={{ fontSize: "0.7rem", padding: "0.1rem 0.45rem" }}>
                                TG + YouTube
                              </span>
                            ) : peer.routing_mode === "all" || !peer.routing_mode ? (
                              <span className="pill" style={{ fontSize: "0.7rem", padding: "0.1rem 0.45rem" }}>
                                {t("Весь трафик")}
                              </span>
                            ) : (
                              <span className="pill pill-offline" style={{ fontSize: "0.7rem", padding: "0.1rem 0.45rem" }}>
                                Custom
                              </span>
                            )}
                          </div>
                          <div className="routers-peer-sub">
                            {peer.user_name ? t("Клиент: {name}", { name: peer.user_name }) : t("Без привязки к клиенту")}
                          </div>
                        </td>
                        <td className="routers-mono">{peer.client_ip}</td>
                        <td>
                          {stat ? (
                            <div>
                              <span className={`pill ${stat.online ? "pill-online" : "pill-offline"}`}>
                                {formatHandshakeAge(stat.handshake_age_sec)}
                              </span>
                              <div className="routers-peer-sub">
                                ↓ {formatRouterBytes(stat.rx_bytes)} / ↑ {formatRouterBytes(stat.tx_bytes)}
                              </div>
                            </div>
                          ) : (
                            <span className="routers-peer-sub">{t("Нажмите «Проверить handshake»")}</span>
                          )}
                        </td>
                        <td>
                          <select
                            className="input routers-mtu-inline"
                            aria-label={t("MTU для {name}", { name: peer.name })}
                            value={peer.mtu != null ? String(peer.mtu) : ""}
                            disabled={busyAction !== null}
                            onChange={(e) => void handlePeerMtuChange(peer, e.target.value)}
                          >
                            <option value="">{server.wg_mtu} ({t("авто")})</option>
                            <option value="1420">1420</option>
                            <option value="1360">1360</option>
                            <option value="1280">1280</option>
                            {peer.mtu != null && ![1420, 1360, 1280].includes(peer.mtu) ? (
                              <option value={String(peer.mtu)}>{peer.mtu}</option>
                            ) : null}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`toggle ${peer.enabled ? "on" : ""}`}
                            aria-pressed={peer.enabled}
                            aria-label={t("Переключить пир {name}", { name: peer.name })}
                            disabled={busyAction !== null}
                            onClick={() => void handleTogglePeer(peer)}
                          >
                            <span className="toggle-thumb" />
                          </button>
                        </td>
                        <td>
                          <div className="routers-row-actions">
                            {server.wg_deployed ? (
                              <a
                                className="btn routers-btn-sm"
                                href={getWireguardPeerDownloadUrl(server.id, peer.id)}
                                download
                              >
                                {t("Скачать .conf")}
                              </a>
                            ) : (
                              <button type="button" className="btn routers-btn-sm" disabled>
                                {t("Скачать .conf")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn routers-btn-sm"
                              disabled={busyAction !== null || !server.wg_deployed}
                              onClick={() => void handleOpenCudy(peer)}
                            >
                              {t("Поля для Cudy")}
                            </button>
                            <button
                              type="button"
                              className="btn routers-btn-sm"
                              disabled={busyAction !== null}
                              onClick={() =>
                                void handleChangeRoutingMode(peer, peer.routing_mode === "services" ? "all" : "services")
                              }
                              title={t("Переключить AllowedIPs между «Только TG + YouTube + соцсети» и «Весь трафик»")}
                            >
                              {peer.routing_mode === "services" ? t("Весь трафик") : "TG + YouTube"}
                            </button>
                            <button
                              type="button"
                              className="btn danger routers-btn-sm"
                              disabled={busyAction !== null}
                              onClick={() => void handleDeletePeer(peer)}
                            >
                              {t("Удалить")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {cudyModal ? (
        <WgCudyModal
          peerName={cudyModal.peerName}
          config={cudyModal.config}
          downloadUrl={getWireguardPeerDownloadUrl(server.id, cudyModal.peerId)}
          onClose={() => setCudyModal(null)}
          onDownloadConf={() => triggerFileDownload(cudyModal.config.filename, cudyModal.config.conf)}
        />
      ) : null}
    </div>
  );
}
