import { useEffect, useMemo, useState } from "react";
import {
  createOpenvpnTcpClient,
  deleteOpenvpnTcpClient,
  deployServerOpenvpnTcp,
  fetchOpenvpnTcpStatus,
  getOpenvpnClientDownloadUrl,
  listOpenvpnTcpClients,
  uninstallServerOpenvpnTcp,
  updateOpenvpnTcpClient,
  type OvpnClientDto,
  type OvpnLiveClientDto,
  type OvpnLiveStatusDto,
  type RouterServerDto,
} from "../../api/routers";
import type { UserDto } from "../../api/users";
import { useAdminI18n } from "../../i18n/adminI18n";
import { formatRouterBytes } from "./WireguardPanel";

function triggerOvpnDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: "application/x-openvpn-profile;charset=utf-8" });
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
};

export default function OpenvpnPanel({ server, users, onServerUpdated, onNotify }: Props) {
  const { t } = useAdminI18n();
  const [port, setPort] = useState(String(server.ovpn_port || 1194));
  const [subnet, setSubnet] = useState(server.ovpn_subnet || "10.67.67.0/24");
  const [dns, setDns] = useState(server.ovpn_dns || "1.1.1.1, 8.8.8.8");

  const [clients, setClients] = useState<OvpnClientDto[]>([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<OvpnLiveStatusDto | null>(null);

  const [newName, setNewName] = useState("");
  const [newUserId, setNewUserId] = useState("");
  const [telegramBypass, setTelegramBypass] = useState(false);

  useEffect(() => {
    setPort(String(server.ovpn_port || 1194));
    setSubnet(server.ovpn_subnet || "10.67.67.0/24");
    setDns(server.ovpn_dns || "1.1.1.1, 8.8.8.8");
    setLiveStatus(null);
  }, [server.id, server.ovpn_port, server.ovpn_subnet, server.ovpn_dns]);

  useEffect(() => {
    let cancelled = false;
    setLoadingClients(true);
    listOpenvpnTcpClients(server.id)
      .then((res) => {
        if (!cancelled) setClients(res.clients);
      })
      .catch((e) => {
        if (!cancelled) onNotify("err", e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingClients(false);
      });
    return () => {
      cancelled = true;
    };
  }, [server.id]);

  const liveByCn = useMemo(() => {
    const map = new Map<string, OvpnLiveClientDto>();
    for (const c of liveStatus?.clients ?? []) {
      map.set(c.common_name, c);
    }
    return map;
  }, [liveStatus]);

  async function handleDeploy() {
    setBusyAction("deploy");
    try {
      const res = await deployServerOpenvpnTcp(server.id, {
        port: Number(port) || 1194,
        subnet: subnet.trim(),
        dns: dns.trim(),
      });
      onServerUpdated(res.server);
      const xrayNote = res.xray_active_after ? ` ${t("Xray работает штатно.")}` : "";
      onNotify("ok", `${t("OpenVPN TCP развёрнут на порту TCP/{port}.", { port: res.server.ovpn_port })}${xrayNote}`);
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUninstall() {
    if (!window.confirm(t("Удалить OpenVPN TCP и PKI с сервера «{name}»? WireGuard и Xray не будут затронуты.", { name: server.name }))) {
      return;
    }
    setBusyAction("uninstall");
    try {
      const res = await uninstallServerOpenvpnTcp(server.id);
      onServerUpdated(res.server);
      setClients([]);
      setLiveStatus(null);
      onNotify("ok", t("OpenVPN TCP удалён с сервера."));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCheckStatus() {
    setBusyAction("status");
    try {
      const res = await fetchOpenvpnTcpStatus(server.id);
      setLiveStatus(res.status);
      if (!res.status.active) {
        onNotify("err", res.status.raw_error || t("Сервис OpenVPN TCP не активен."));
      } else {
        onNotify("ok", t("OpenVPN TCP активен. Подключённых роутеров: {count}.", { count: res.status.clients.length }));
      }
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateClient(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      onNotify("err", t("Введите название профиля (например, «Cudy Резерв»)."));
      return;
    }
    setBusyAction("create_client");
    try {
      const res = await createOpenvpnTcpClient(server.id, {
        name: trimmed,
        user_id: newUserId ? Number(newUserId) : null,
        telegram_bypass: telegramBypass,
      });
      setClients((prev) => [...prev, res.client]);
      onServerUpdated({ ...server, ovpn_clients_count: server.ovpn_clients_count + 1 });
      setNewName("");
      setNewUserId("");
      triggerOvpnDownload(res.filename, res.ovpn);
      onNotify(
        "ok",
        res.client.telegram_bypass
          ? t("Профиль «{name}» выпущен (обход только для TG) и скачан (.ovpn).", { name: res.client.name })
          : t("Профиль «{name}» выпущен и скачан (.ovpn).", { name: res.client.name }),
      );
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleTelegramBypass(client: OvpnClientDto) {
    const nextBypass = !client.telegram_bypass;
    setBusyAction(`tg:${client.id}`);
    try {
      const res = await updateOpenvpnTcpClient(server.id, client.id, {
        telegram_bypass: nextBypass,
      });
      setClients((prev) => prev.map((c) => (c.id === client.id ? res.client : c)));
      onNotify(
        "ok",
        nextBypass
          ? t("Для «{name}» добавлен обход для TG — скачайте обновлённый .ovpn.", { name: client.name })
          : t("Для «{name}» включён полный туннель (без route-nopull) — скачайте обновлённый .ovpn.", { name: client.name }),
      );
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevoke(client: OvpnClientDto) {
    if (!window.confirm(t("Отозвать сертификат и удалить клиента «{name}» ({cn})?", { name: client.name, cn: client.common_name }))) {
      return;
    }
    setBusyAction(`del:${client.id}`);
    try {
      await deleteOpenvpnTcpClient(server.id, client.id);
      setClients((prev) => prev.filter((c) => c.id !== client.id));
      onServerUpdated({ ...server, ovpn_clients_count: Math.max(0, server.ovpn_clients_count - 1) });
      onNotify("ok", t("Клиент «{name}» отозван и удалён.", { name: client.name }));
    } catch (e) {
      onNotify("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <section className="panel">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">{t("OpenVPN TCP (Резерв при DPI) — {name}", { name: server.name })}</h3>
            <p className="field-hint" style={{ margin: "0.15rem 0 0" }}>
              {t("Изолированный PKI, AES-128-GCM + tls-crypt по TCP. Используйте, если провайдер блокирует UDP/WireGuard.")}
            </p>
          </div>
          <span className={`pill ${server.ovpn_deployed ? "pill-online" : "pill-offline"}`}>
            {server.ovpn_deployed ? t("Активен • TCP/{port}", { port: server.ovpn_port }) : t("Не развёрнут")}
          </span>
        </div>

        <div className="panel-body">
          <div className="routers-grid-form">
            <div className="form-group">
              <label className="field-label" htmlFor="ovpn-port">{t("TCP-порт")}</label>
              <input
                id="ovpn-port"
                type="number"
                min={1}
                max={65535}
                className="input"
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="field-label" htmlFor="ovpn-subnet">{t("Подсеть (/24)")}</label>
              <input
                id="ovpn-subnet"
                type="text"
                className="input"
                placeholder="10.67.67.0/24"
                value={subnet}
                onChange={(e) => setSubnet(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="field-label" htmlFor="ovpn-dns">{t("DNS для клиентов")}</label>
              <input
                id="ovpn-dns"
                type="text"
                className="input"
                placeholder="1.1.1.1, 8.8.8.8"
                value={dns}
                onChange={(e) => setDns(e.target.value)}
              />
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
                : server.ovpn_deployed
                  ? t("Перенастроить OpenVPN TCP")
                  : t("Развернуть OpenVPN TCP")}
            </button>

            {server.ovpn_deployed ? (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleCheckStatus()}
                >
                  {busyAction === "status" ? t("Проверка…") : t("Проверить статус")}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={busyAction !== null}
                  onClick={() => void handleUninstall()}
                >
                  {busyAction === "uninstall" ? t("Удаление…") : t("Удалить OpenVPN TCP")}
                </button>
              </>
            ) : null}
          </div>

          {liveStatus ? (
            <div className={`routers-status-banner ${liveStatus.active ? "is-ok" : "is-danger"}`}>
              <div>
                <strong>
                  {liveStatus.active
                    ? t("OpenVPN TCP активен (онлайн: {count})", { count: liveStatus.clients.length })
                    : t("Сервис OpenVPN TCP не активен")}
                </strong>
                {liveStatus.raw_error ? <div className="routers-peer-sub">{liveStatus.raw_error}</div> : null}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h3 className="panel-title">{t("Профили OpenVPN (.ovpn) ({count})", { count: clients.length })}</h3>
        </div>

        <div className="panel-body">
          {server.ovpn_deployed ? (
            <form className="routers-add-form routers-add-form--ovpn" onSubmit={(e) => void handleCreateClient(e)}>
              <div className="form-group">
                <label className="field-label" htmlFor="ovpn-new-name">{t("Название профиля")}</label>
                <input
                  id="ovpn-new-name"
                  type="text"
                  className="input"
                  placeholder={t("Например, Cudy Резерв")}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="field-label" htmlFor="ovpn-new-user">{t("Клиент (опционально)")}</label>
                <select
                  id="ovpn-new-user"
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

              <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.78rem", color: "var(--muted)", cursor: "pointer" }}>
                  <input
                    id="ovpn-telegram-bypass"
                    type="checkbox"
                    checked={telegramBypass}
                    onChange={(e) => setTelegramBypass(e.target.checked)}
                  />
                  {t("Добавить обход для TG")}
                </label>
                <button type="submit" className="btn primary" disabled={busyAction !== null}>
                  {busyAction === "create_client" ? t("Выпуск…") : t("+ Создать профиль .ovpn")}
                </button>
              </div>
            </form>
          ) : (
            <div className="routers-empty" style={{ marginBottom: "0.75rem" }}>
              {t("Разверните OpenVPN TCP выше, чтобы выпускать inline-профили")} <code>.ovpn</code> {t("для роутеров.")}
            </div>
          )}

          {loadingClients ? (
            <div className="routers-empty">{t("Загрузка профилей…")}</div>
          ) : clients.length === 0 ? (
            <div className="routers-empty">{t("Пока нет клиентов OpenVPN TCP на этом сервере.")}</div>
          ) : (
            <div className="routers-table-wrap">
              <table className="routers-table">
                <thead>
                  <tr>
                    <th>{t("Профиль / Клиент")}</th>
                    <th>Common Name</th>
                    <th>{t("Статус / Трафик")}</th>
                    <th>{t("Действия")}</th>
                  </tr>
                </thead>
                <tbody>
                  {clients.map((client) => {
                    const live = liveByCn.get(client.common_name);
                    return (
                      <tr key={client.id}>
                        <td>
                          <div className="routers-peer-name" style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                            <span>{client.name}</span>
                            {client.telegram_bypass ? (
                              <span className="pill pill-online" style={{ fontSize: "0.68rem", padding: "0.1rem 0.45rem" }}>
                                {t("Обход TG")}
                              </span>
                            ) : null}
                          </div>
                          <div className="routers-peer-sub">
                            {client.user_name ? t("Клиент: {name}", { name: client.user_name }) : t("Без привязки к клиенту")}
                          </div>
                        </td>
                        <td className="routers-mono">{client.common_name}</td>
                        <td>
                          {live ? (
                            <div>
                              <span className="pill pill-online">{t("Подключён")} • {live.virtual_address || "TCP"}</span>
                              <div className="routers-peer-sub">
                                ↓ {formatRouterBytes(live.rx_bytes)} / ↑ {formatRouterBytes(live.tx_bytes)}
                              </div>
                            </div>
                          ) : liveStatus ? (
                            <span className="pill pill-offline">{t("Не в сети")}</span>
                          ) : (
                            <span className="routers-peer-sub">{t("Нажмите «Проверить статус»")}</span>
                          )}
                        </td>
                        <td>
                          <div className="routers-row-actions">
                            <button
                              type="button"
                              className={`btn routers-btn-sm${client.telegram_bypass ? " primary" : ""}`}
                              disabled={busyAction !== null}
                              title={t("Переключить режим маршрутизации: только подсети Telegram (route-nopull) или весь трафик")}
                              onClick={() => void handleToggleTelegramBypass(client)}
                            >
                              {client.telegram_bypass ? t("Обход TG: вкл") : t("Весь трафик")}
                            </button>
                            <a
                              className="btn routers-btn-sm"
                              href={getOpenvpnClientDownloadUrl(server.id, client.id)}
                              download
                            >
                              {t("Скачать .ovpn")}
                            </a>
                            <button
                              type="button"
                              className="btn danger routers-btn-sm"
                              disabled={busyAction !== null}
                              onClick={() => void handleRevoke(client)}
                            >
                              {t("Отозвать")}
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
    </div>
  );
}
