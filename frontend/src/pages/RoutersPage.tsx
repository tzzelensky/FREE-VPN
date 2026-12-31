import { useCallback, useEffect, useState } from "react";
import { listRouterServers, listUsers, type RouterServerDto, type UserDto } from "../api";
import PageLoadingState from "../components/PageLoadingState";
import WireguardPanel from "../components/routers/WireguardPanel";
import OpenvpnPanel from "../components/routers/OpenvpnPanel";
import "../components/routers/RoutersPage.css";
import { useAdminI18n } from "../i18n/adminI18n";

type ProtocolTab = "wg" | "ovpn";

type Props = {
  /** Начальные серверы (для SSR-тестов или предзагрузки). */
  initialServers?: RouterServerDto[];
};

export default function RoutersPage({ initialServers }: Props = {}) {
  const { t } = useAdminI18n();
  const [servers, setServers] = useState<RouterServerDto[]>(initialServers ?? []);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [loading, setLoading] = useState(initialServers === undefined);
  const [selectedServerId, setSelectedServerId] = useState<number | null>(
    initialServers && initialServers.length > 0 ? initialServers[0]!.id : null,
  );
  const [protocolTab, setProtocolTab] = useState<ProtocolTab>("wg");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [srvRes, usersRes] = await Promise.all([
        listRouterServers(),
        listUsers().catch(() => [] as UserDto[]),
      ]);
      setServers(srvRes.servers);
      setUsers(usersRes);
      setSelectedServerId((prev) => {
        if (prev != null && srvRes.servers.some((s) => s.id === prev)) return prev;
        return srvRes.servers[0]?.id ?? null;
      });
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialServers !== undefined) return;
    void reload();
  }, [initialServers, reload]);

  const selectedServer = servers.find((s) => s.id === selectedServerId) ?? servers[0] ?? null;

  function handleServerUpdated(updated: RouterServerDto) {
    setServers((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
  }

  return (
    <div className="routers-page">
      {msg ? (
        <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`} role="status">
          {msg.text}
        </div>
      ) : null}

      {loading ? (
        <section className="panel">
          <PageLoadingState />
        </section>
      ) : servers.length === 0 ? (
        <section className="panel">
          <div className="panel-body">
            <div className="routers-empty">
              {t("Пока нет добавленных VPS-серверов. Добавьте сервер на вкладке «Сервера», затем настройте здесь WireGuard или OpenVPN TCP для роутеров.")}
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Выбор VPS-сервера */}
          <div className="routers-server-strip" role="listbox" aria-label={t("Выбор сервера для роутеров")}>
            {servers.map((srv) => {
              const active = selectedServer?.id === srv.id;
              return (
                <button
                  key={srv.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`routers-server-card${active ? " is-active" : ""}`}
                  onClick={() => {
                    setSelectedServerId(srv.id);
                    setMsg(null);
                  }}
                >
                  <div className="routers-server-card__head">
                    <span className="routers-server-card__title">
                      {srv.country_flag ? `${srv.country_flag} ` : ""}
                      {srv.name}
                    </span>
                  </div>
                  <div className="routers-server-card__host">{srv.host}</div>
                  <div className="routers-server-card__badges">
                    <span className={`pill ${srv.wg_deployed ? "pill-online" : "pill-offline"}`}>
                      WG: {srv.wg_deployed ? `:${srv.wg_port} (${srv.wg_peers_count})` : t("выкл")}
                    </span>
                    <span className={`pill ${srv.ovpn_deployed ? "pill-online" : "pill-offline"}`}>
                      OVPN: {srv.ovpn_deployed ? `:${srv.ovpn_port} (${srv.ovpn_clients_count})` : t("выкл")}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedServer ? (
            <>
              {/* Переключатель протоколов */}
              <div className="routers-proto-tabs">
                <div className="survey-segmented" role="tablist" aria-label={t("Протокол для роутера")}>
                  <button
                    type="button"
                    role="tab"
                    className={`survey-segmented-btn${protocolTab === "wg" ? " active" : ""}`}
                    aria-selected={protocolTab === "wg"}
                    onClick={() => setProtocolTab("wg")}
                  >
                    {t("WireGuard (Основной)")}
                    {selectedServer.wg_peers_count > 0 ? (
                      <span className="promo-tab-badge">{selectedServer.wg_peers_count}</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className={`survey-segmented-btn${protocolTab === "ovpn" ? " active" : ""}`}
                    aria-selected={protocolTab === "ovpn"}
                    onClick={() => setProtocolTab("ovpn")}
                  >
                    {t("OpenVPN TCP (Резерв при DPI)")}
                    {selectedServer.ovpn_clients_count > 0 ? (
                      <span className="promo-tab-badge">{selectedServer.ovpn_clients_count}</span>
                    ) : null}
                  </button>
                </div>

                <span className="routers-proto-note">
                  {t("Совместимо с Cudy WR3000E v2.0, Keenetic, MikroTik, ASUS")}
                </span>
              </div>

              {protocolTab === "wg" ? (
                <WireguardPanel
                  server={selectedServer}
                  users={users}
                  onServerUpdated={handleServerUpdated}
                  onNotify={(type, text) => setMsg({ type, text })}
                  onSwitchToOvpn={() => setProtocolTab("ovpn")}
                />
              ) : (
                <OpenvpnPanel
                  server={selectedServer}
                  users={users}
                  onServerUpdated={handleServerUpdated}
                  onNotify={(type, text) => setMsg({ type, text })}
                />
              )}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
