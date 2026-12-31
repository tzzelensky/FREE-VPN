import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { UserDto } from "../../api";
import { formatDeviceLastOnline, UserDevicesPopoverCell } from "./UserDevicesPopoverCell";

const SAMPLE_USER = {
  id: 42,
  name: "Тестовый клиент",
  email: "42@tg.vpn",
  tg_id: "123456789",
  vless_uuid: "uuid-42",
  sub_token: "tok",
  subscription_url: "https://example.com/sub/tok",
  flow: "",
  total_gb: 0,
  expiry_time: 0,
  enable: true,
  comment: "",
  traffic_up: 0,
  traffic_down: 0,
  remote_port: null,
  reality_pbk: "",
  reality_fp: "",
  reality_sni: "",
  reality_sid: "",
  reality_spx: "",
  subscription_server_count: 0,
  subscription_server_ids: [],
  device_limit_enabled: true,
  device_limit_active: true,
  device_limit_count: 5,
  device_limit_total: 12,
  devices_registered: 5,
  device_slots: [],
  whitelist_happ_enabled: false,
  online: false,
  online_devices: 1,
  created_at: "2026-12-01T10:00:00.000Z",
} as unknown as UserDto;

describe("UserDevicesPopoverCell", () => {
  it("renders clickable device count button for limited subscription", () => {
    const html = renderToStaticMarkup(<UserDevicesPopoverCell user={SAMPLE_USER} />);
    expect(html).toContain("<button");
    expect(html).toContain("5 / 12");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("ud-devices-pill-btn");
  });

  it("adds full-limit warning class when registered devices reach total slots", () => {
    const html = renderToStaticMarkup(
      <UserDevicesPopoverCell
        user={{ ...SAMPLE_USER, devices_registered: 5, device_limit_total: 5 }}
        mobile
      />,
    );
    expect(html).toContain("ud-devices-pill--full");
    expect(html).toContain("Устройства:");
    expect(html).toContain("5 / 5");
  });

  it("formats last online date cleanly in Russian and handles empty values", () => {
    expect(formatDeviceLastOnline("")).toBe("Нет данных");
    expect(formatDeviceLastOnline(null)).toBe("Нет данных");
    const formatted = formatDeviceLastOnline(new Date(Date.now() - 120_000).toISOString());
    expect(formatted).toContain("мин");
    expect(formatted).toContain("·");
  });
});
