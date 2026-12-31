import { describe, expect, it } from "vitest";
import {
  detectProtocol,
  formatCardDate,
  formatLatencyTone,
  formatVaultBytes,
  formatVaultGb,
  formatVaultSubscriptionDays,
  formatVaultSubscriptionTraffic,
  pluralRu,
} from "./vaultUtils";

describe("vaultUtils", () => {
  describe("detectProtocol", () => {
    it("detects VLESS accurately", () => {
      expect(detectProtocol("vless://uuid@domain:443?type=tcp#name")).toBe("VLESS");
      expect(detectProtocol("  VLESS://UUID@DOMAIN:443  ")).toBe("VLESS");
    });

    it("detects Trojan accurately", () => {
      expect(detectProtocol("trojan://pass@domain:443#name")).toBe("TROJAN");
      expect(detectProtocol("TROJAN://PASS@DOMAIN:443")).toBe("TROJAN");
    });

    it("detects Hysteria2 / HY2 accurately", () => {
      expect(detectProtocol("hysteria2://pass@domain:443#name")).toBe("HY2");
      expect(detectProtocol("hysteria://pass@domain:443")).toBe("HY2");
      expect(detectProtocol("hy2://pass@domain:443")).toBe("HY2");
    });

    it("falls back to CONFIG for other or empty protocols safely without crashing", () => {
      expect(detectProtocol("ss://YWVzLTI1Ni1nY206cGFzc0AxMjcuMC4wLjE6MTIzNA==")).toBe("CONFIG");
      expect(detectProtocol("vmess://eyJhZGRyIjoiMS4yLjMuNCJ9")).toBe("CONFIG");
      expect(detectProtocol("")).toBe("CONFIG");
      expect(detectProtocol("   ")).toBe("CONFIG");
      expect(detectProtocol(null)).toBe("CONFIG");
      expect(detectProtocol(undefined)).toBe("CONFIG");
    });
  });

  describe("pluralRu", () => {
    it("handles standard Russian pluralization rules", () => {
      expect(pluralRu(0, "ключ", "ключа", "ключей")).toBe("ключей");
      expect(pluralRu(1, "ключ", "ключа", "ключей")).toBe("ключ");
      expect(pluralRu(2, "ключ", "ключа", "ключей")).toBe("ключа");
      expect(pluralRu(3, "ключ", "ключа", "ключей")).toBe("ключа");
      expect(pluralRu(4, "ключ", "ключа", "ключей")).toBe("ключа");
      expect(pluralRu(5, "ключ", "ключа", "ключей")).toBe("ключей");
      expect(pluralRu(11, "ключ", "ключа", "ключей")).toBe("ключей");
      expect(pluralRu(14, "ключ", "ключа", "ключей")).toBe("ключей");
      expect(pluralRu(21, "ключ", "ключа", "ключей")).toBe("ключ");
      expect(pluralRu(22, "ключ", "ключа", "ключей")).toBe("ключа");
      expect(pluralRu(25, "ключ", "ключа", "ключей")).toBe("ключей");
      expect(pluralRu(101, "конфиг", "конфига", "конфигов")).toBe("конфиг");
    });
  });

  describe("formatCardDate", () => {
    it("formats ISO dates correctly", () => {
      const res = formatCardDate("2026-05-10T14:30:00Z");
      expect(res).toMatch(/2026/);
    });

    it("handles null, undefined and invalid dates gracefully", () => {
      expect(formatCardDate(null)).toBe("—");
      expect(formatCardDate(undefined)).toBe("—");
      expect(formatCardDate("")).toBe("—");
      expect(formatCardDate("not-a-date")).toBe("not-a-date");
    });
  });

  describe("formatLatencyTone", () => {
    it("returns correct tone according to latency thresholds", () => {
      expect(formatLatencyTone(45)).toBe("ok");
      expect(formatLatencyTone(149)).toBe("ok");
      expect(formatLatencyTone(150)).toBe("warn");
      expect(formatLatencyTone(349)).toBe("warn");
      expect(formatLatencyTone(350)).toBe("bad");
      expect(formatLatencyTone(800)).toBe("bad");
      expect(formatLatencyTone(null)).toBe(null);
      expect(formatLatencyTone(undefined)).toBe(null);
      expect(formatLatencyTone(NaN)).toBe(null);
    });
  });

  describe("formatVaultBytes & formatVaultGb", () => {
    it("formats bytes accurately across units", () => {
      expect(formatVaultBytes(0)).toBe("0 Б");
      expect(formatVaultBytes(null)).toBe("0 Б");
      expect(formatVaultBytes(500)).toBe("500 Б");
      expect(formatVaultBytes(1024)).toBe("1 КБ");
      expect(formatVaultBytes(1048576)).toBe("1 МБ");
      expect(formatVaultBytes(1073741824)).toBe("1 ГБ");
      expect(formatVaultBytes(10737418240)).toBe("10 ГБ");
      expect(formatVaultBytes(1610612736)).toBe("1.5 ГБ");
    });

    it("formats GB with clean decimal display", () => {
      expect(formatVaultGb(0)).toBe("0 ГБ");
      expect(formatVaultGb(1073741824)).toBe("1 ГБ");
      expect(formatVaultGb(10737418240)).toBe("10 ГБ");
      expect(formatVaultGb(21474836480)).toBe("20 ГБ");
      expect(formatVaultGb(1610612736)).toBe("1.5 ГБ");
    });
  });

  describe("formatVaultSubscriptionTraffic", () => {
    it("returns null when no traffic information is available", () => {
      expect(formatVaultSubscriptionTraffic({})).toBe(null);
      expect(formatVaultSubscriptionTraffic({ sub_total_bytes: null, sub_upload_bytes: null, sub_download_bytes: null })).toBe(null);
    });

    it("formats total limit and remaining traffic like Happ", () => {
      const res = formatVaultSubscriptionTraffic({
        sub_total_bytes: 10 * 1073741824, // 10 GB
        sub_upload_bytes: 0,
        sub_download_bytes: 104857600, // 100 MB
      });
      expect(res).not.toBe(null);
      expect(res?.label).toBe("100 МБ / 10 ГБ");
      expect(res?.tooltip).toContain("10 ГБ");
      expect(res?.isUnlimited).toBe(false);

      const resGb = formatVaultSubscriptionTraffic({
        sub_total_bytes: 50 * 1073741824,
        sub_upload_bytes: 1073741824, // 1 GB
        sub_download_bytes: 1610612736, // 1.5 GB -> 2.5 GB
      });
      expect(resGb?.label).toBe("2.5 ГБ / 50 ГБ");
    });

    it("handles zero usage with total limit", () => {
      const res = formatVaultSubscriptionTraffic({
        sub_total_bytes: 5 * 1073741824,
        sub_upload_bytes: 0,
        sub_download_bytes: 0,
      });
      expect(res?.label).toBe("5 ГБ");
      expect(res?.tooltip).toContain("5 ГБ");
    });

    it("handles unlimited traffic placeholder", () => {
      const res = formatVaultSubscriptionTraffic({
        sub_total_bytes: 9_007_199_254_740_991,
        sub_upload_bytes: 1073741824,
        sub_download_bytes: 2147483648,
      });
      expect(res?.label).toBe("Безлимит");
      expect(res?.isUnlimited).toBe(true);
      expect(res?.tooltip).toContain("Безлимитный трафик");
    });
  });

  describe("formatVaultSubscriptionDays", () => {
    it("returns null when no expiration info is present", () => {
      expect(formatVaultSubscriptionDays({})).toBe(null);
      expect(formatVaultSubscriptionDays({ name: " Обычная группа " })).toBe(null);
    });

    it("calculates remaining days from exact timestamp", () => {
      const threeDaysLater = Date.now() + 3 * 24 * 3600 * 1000 - 1000;
      const res = formatVaultSubscriptionDays({
        sub_expire_at: threeDaysLater,
      });
      expect(res).not.toBe(null);
      expect(res?.label).toBe("3 дня");
      expect(res?.status).toBe("normal");
    });

    it("identifies urgent expiration when <= 2 days", () => {
      const oneDayLater = Date.now() + 1.2 * 24 * 3600 * 1000;
      const res = formatVaultSubscriptionDays({
        sub_expire_at: oneDayLater,
      });
      expect(res?.status).toBe("urgent");
      expect(res?.label).toBe("2 дня");
    });

    it("identifies expired subscriptions", () => {
      const past = Date.now() - 3600 * 1000;
      const res = formatVaultSubscriptionDays({
        sub_expire_at: past,
      });
      expect(res?.status).toBe("expired");
      expect(res?.label).toBe("Истекла");
    });

    it("falls back to parsing trial duration from group name like «Тест @bot (3 дня)»", () => {
      const res = formatVaultSubscriptionDays({
        name: "Тест @pupa_vpn_bot (3 дня)",
        created_at: new Date().toISOString(),
      });
      expect(res).not.toBe(null);
      expect(res?.label).toBe("3 дня");
    });
  });
});
