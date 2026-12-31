import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import RoutersPage from "./RoutersPage";
import OpenvpnPanel from "../components/routers/OpenvpnPanel";
import WgCudyModal from "../components/routers/WgCudyModal";
import { formatHandshakeAge, formatRouterBytes } from "../components/routers/WireguardPanel";
import type { RouterServerDto } from "../api/routers";

vi.mock("../components/AdminModalBackdrop", () => ({
  default: ({ children }: { children: ReactNode }) => <div className="modal-backdrop">{children}</div>,
}));

const SAMPLE_SERVER: RouterServerDto = {
  id: 1,
  name: "Нидерланды-1",
  host: "203.0.113.10",
  country_code: "NL",
  country_flag: "🇳🇱",
  last_ssh_ok: true,
  wg_deployed: true,
  wg_interface: "wg0",
  wg_port: 51820,
  wg_subnet: "10.66.66.0/24",
  wg_ext_iface: "eth0",
  wg_server_public_key: "SRV_PUB_KEY_1234567890",
  wg_dns: "1.1.1.1, 8.8.8.8",
  wg_mtu: 1420,
  wg_peers_count: 2,
  ovpn_deployed: false,
  ovpn_port: 1194,
  ovpn_subnet: "10.67.67.0/24",
  ovpn_ext_iface: "",
  ovpn_dns: "1.1.1.1, 8.8.8.8",
  ovpn_clients_count: 0,
};

describe("RoutersPage SSR", () => {
  it("renders empty state when no servers exist", () => {
    const html = renderToStaticMarkup(<RoutersPage initialServers={[]} />);
    expect(html).toContain("Пока нет добавленных VPS-серверов");
  });

  it("renders server selector, protocol tabs, and WireGuard controls", () => {
    const html = renderToStaticMarkup(<RoutersPage initialServers={[SAMPLE_SERVER]} />);
    expect(html).toContain("Нидерланды-1");
    expect(html).toContain("WireGuard (Основной)");
    expect(html).toContain("OpenVPN TCP (Резерв при DPI)");
    expect(html).toContain("Проверить handshake (wg show)");
    expect(html).toContain("1420");
    expect(html).toContain("1360");
    expect(html).toContain("1280");
    expect(html).toContain("Создать пир");
  });

  it("renders OpenVPN TCP panel cleanly via SSR", () => {
    const html = renderToStaticMarkup(
      <OpenvpnPanel
        server={{ ...SAMPLE_SERVER, ovpn_deployed: true }}
        users={[]}
        onServerUpdated={() => {}}
        onNotify={() => {}}
      />,
    );
    expect(html).toContain("OpenVPN TCP (Резерв при DPI)");
    expect(html).toContain("Проверить статус");
    expect(html).toContain("Добавить обход для TG");
    expect(html).toContain("Создать профиль .ovpn");
  });

  it("formats traffic bytes and handshake age cleanly", () => {
    expect(formatRouterBytes(0)).toBe("0 Б");
    expect(formatRouterBytes(2048)).toBe("2.0 КБ");
    expect(formatRouterBytes(5 * 1024 * 1024)).toBe("5.0 МБ");
    expect(formatHandshakeAge(null)).toBe("Нет handshake");
    expect(formatHandshakeAge(42)).toBe("42 сек. назад");
    expect(formatHandshakeAge(125)).toBe("2 мин. назад");
  });

  it("renders WgCudyModal with router fields and masked secrets via SSR", () => {
    const html = renderToStaticMarkup(
      <WgCudyModal
        peerName="Cudy Дом"
        config={{
          filename: "Cudy_Дом.conf",
          conf: "[Interface]\nPrivateKey = SECRET_PRIV\n",
          cudy: {
            privateKey: "SECRET_PRIV_KEY_VALUE",
            address: "10.66.66.2/32",
            dns: "1.1.1.1, 8.8.8.8",
            mtu: 1360,
            serverPublicKey: "SRV_PUB_KEY_VALUE",
            endpoint: "203.0.113.10:51820",
            allowedIps: "0.0.0.0/0",
            persistentKeepalive: 25,
            presharedKey: "SECRET_PSK_VALUE",
          },
        }}
        onClose={() => {}}
        onDownloadConf={() => {}}
      />,
    );
    expect(html).toContain("Настройка роутера (WireGuard)");
    expect(html).toContain("Интерфейс (Клиент)");
    expect(html).toContain("Сервер (Peer)");
    expect(html).toContain("Cudy Дом");
    expect(html).toContain("203.0.113.10:51820");
    expect(html).toContain("Скачать Cudy_Дом.conf");
    expect(html).not.toContain("SECRET_PRIV_KEY_VALUE");
    expect(html).not.toContain("SECRET_PSK_VALUE");
  });
});
