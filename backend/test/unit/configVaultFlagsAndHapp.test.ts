import { describe, it, expect } from "vitest";
import {
  extractCountryFlag,
  extractLeadingCountryFlag,
  detectCountryCodeFromText,
  detectCountryCodeFromHost,
  resolveCountryFlag,
  brandedVpnNameFromOriginal,
  withBrandedVpnRemark,
  parseProxyUri,
} from "../../src/configVaultUri.js";
import { formatSubscriptionNodeName } from "../../src/subscriptionNodeName.js";
import { sanitizeHappProfileForReality } from "../../src/happSubscriptionJson.ts";
import { buildHappClientRoutingRules } from "../../src/happClientRouting.js";
import { setCachedCountryCode } from "../../src/configVaultGeminiChecker.js";

describe("Config Vault Flag Resolution & Node Naming", () => {
  it("extracts country flag from text (beginning, bracketed, or mid-string)", () => {
    expect(extractCountryFlag("🇫🇮 Helsinki")).toBe("🇫🇮");
    expect(extractCountryFlag("[🇩🇪] Frankfurt")).toBe("🇩🇪");
    expect(extractCountryFlag("Server 🇳🇱 Amsterdam")).toBe("🇳🇱");
    expect(extractCountryFlag("No Flag Here")).toBe("");
  });

  it("extractLeadingCountryFlag supports bracketed emojis like [🇫🇮]", () => {
    expect(extractLeadingCountryFlag("🇫🇮 Helsinki")).toBe("🇫🇮");
    expect(extractLeadingCountryFlag("[🇫🇮] Helsinki")).toBe("🇫🇮");
    expect(extractLeadingCountryFlag("?? DEMO-VPN")).toBe("");
    expect(extractLeadingCountryFlag("[??] DEMO-VPN")).toBe("");
  });

  it("detects country code from text keywords in English and Russian", () => {
    expect(detectCountryCodeFromText("Helsinki Fast")).toBe("FI");
    expect(detectCountryCodeFromText("Сервер Финляндия")).toBe("FI");
    expect(detectCountryCodeFromText("Frankfurt am Main")).toBe("DE");
    expect(detectCountryCodeFromText("Германия")).toBe("DE");
    expect(detectCountryCodeFromText("Amsterdam 10G")).toBe("NL");
    expect(detectCountryCodeFromText("Нидерланды")).toBe("NL");
    expect(detectCountryCodeFromText("Sweden Stockholm")).toBe("SE");
    expect(detectCountryCodeFromText("London UK")).toBe("GB");
    expect(detectCountryCodeFromText("Tokyo Japan")).toBe("JP");
    expect(detectCountryCodeFromText("Unknown 123")).toBeNull();
  });

  it("detects country code from host domain or TLD", () => {
    expect(detectCountryCodeFromHost("node1.helsinki.fi")).toBe("FI");
    expect(detectCountryCodeFromHost("fra.server.de")).toBe("DE");
    expect(detectCountryCodeFromHost("ams.nl")).toBe("NL");
    expect(detectCountryCodeFromHost("192.168.1.1")).toBeNull();
  });

  it("resolves country flag from cached GeoIP when text has no country", () => {
    setCachedCountryCode("198.51.100.149", "FI");
    expect(resolveCountryFlag("DEMO-VPN", "198.51.100.149")).toBe("🇫🇮");

    setCachedCountryCode("198.51.100.150", "DE");
    expect(resolveCountryFlag("?? DEMO-VPN", "198.51.100.150")).toBe("🇩🇪");
    expect(resolveCountryFlag("[??] DEMO-VPN", "198.51.100.150")).toBe("🇩🇪");
  });

  it("brandedVpnNameFromOriginal never returns ?? and resolves flag properly, preserving +AI", () => {
    expect(brandedVpnNameFromOriginal("🇫🇮 Helsinki")).toBe("🇫🇮 VPN");
    expect(brandedVpnNameFromOriginal("[🇩🇪] Frankfurt")).toBe("🇩🇪 VPN");
    expect(brandedVpnNameFromOriginal("?? DEMO-VPN", "node.fi")).toBe("🇫🇮 VPN");
    expect(brandedVpnNameFromOriginal("[??] DEMO-VPN", "node.fi")).toBe("🇫🇮 VPN");
    expect(brandedVpnNameFromOriginal("?? DEMO-VPN")).toBe("🇪🇺 VPN");
    expect(brandedVpnNameFromOriginal("?? DEMO-VPN +AI")).toBe("🇪🇺 VPN +AI");
    expect(brandedVpnNameFromOriginal("Random Server")).toBe("🇪🇺 VPN");
  });

  it("withBrandedVpnRemark properly formats URI remark without broken ?? prefixes", () => {
    const raw = "vless://11111111-1111-1111-1111-111111111111@node.fi:443?type=tcp&security=reality#??%20DEMO-VPN";
    const res = withBrandedVpnRemark(raw);
    expect(decodeURIComponent(res)).toContain("#🇫🇮 VPN");
    expect(parseProxyUri(res)?.remark).toBe("🇫🇮 VPN");

    const rawAi = "vless://11111111-1111-1111-1111-111111111111@203.0.113.15:443?type=tcp&security=reality#??%20DEMO-VPN%20+AI";
    const resAi = withBrandedVpnRemark(rawAi, "NL");
    expect(decodeURIComponent(resAi)).toContain("#🇳🇱 VPN +AI");
    expect(parseProxyUri(resAi)?.remark).toBe("🇳🇱 VPN +AI");
  });

  it("formatSubscriptionNodeName replaces broken ?? prefixes with valid country flag", () => {
    expect(formatSubscriptionNodeName("?? DEMO-VPN +AI", "demo_user")).toBe(
      "🇪🇺 DEMO-VPN +AI · demo_user",
    );
    expect(formatSubscriptionNodeName("[??] DEMO-VPN +AI", "demo_user")).toBe(
      "🇪🇺 DEMO-VPN +AI · demo_user",
    );
    expect(formatSubscriptionNodeName("?? DEMO-VPN +AI", "@demo_user")).toBe(
      "🇪🇺 DEMO-VPN +AI · @demo_user",
    );
    expect(formatSubscriptionNodeName("?? DEMO-VPN +AI", "@demo_user", "NL")).toBe(
      "🇳🇱 DEMO-VPN +AI · @demo_user",
    );
    expect(formatSubscriptionNodeName("Германия (Для игр)", "@demo_user")).toBe(
      "🇩🇪 Германия (Для игр) · @demo_user",
    );
    expect(formatSubscriptionNodeName("🇫🇮 DEMO-VPN +AI", "@demo_user")).toBe(
      "🇫🇮 DEMO-VPN +AI · @demo_user",
    );
    expect(formatSubscriptionNodeName("??", "user")).toBe("🇪🇺 VPN · user");
  });
});

describe("Happ Profile Sanitize & Client Routing", () => {
  it("enforces xtls-rprx-vision for Reality over TCP", () => {
    const rawProfile: Record<string, unknown> = {
      outbounds: [
        {
          protocol: "vless",
          streamSettings: {
            network: "tcp",
            security: "reality",
            realitySettings: {
              serverName: "yahoo.com",
            },
          },
          settings: {
            vnext: [
              {
                address: "1.2.3.4",
                port: 443,
                users: [{ id: "test-uuid" }],
              },
            ],
          },
        },
      ],
    };

    const sanitized = sanitizeHappProfileForReality(rawProfile);
    const out = (sanitized.outbounds as any[])[0];
    expect(out.streamSettings.realitySettings.fingerprint).toBe("chrome");
    expect(out.settings.vnext[0].users[0].flow).toBe("xtls-rprx-vision");
  });

  it("removes xtls-rprx-vision for Reality over non-TCP networks (e.g. xhttp, ws)", () => {
    const rawProfile: Record<string, unknown> = {
      outbounds: [
        {
          protocol: "vless",
          streamSettings: {
            network: "xhttp",
            security: "reality",
            realitySettings: {
              serverName: "yahoo.com",
            },
          },
          settings: {
            vnext: [
              {
                address: "1.2.3.4",
                port: 443,
                users: [{ id: "test-uuid", flow: "xtls-rprx-vision" }],
              },
            ],
          },
        },
      ],
    };

    const sanitized = sanitizeHappProfileForReality(rawProfile);
    const out = (sanitized.outbounds as any[])[0];
    expect(out.settings.vnext[0].users[0].flow).toBe("");
  });

  it("buildHappClientRoutingRules: ни одного правила без эффективных полей", () => {
    const rules = buildHappClientRoutingRules("proxy");
    const effective = [
      "domain",
      "ip",
      "port",
      "sourcePort",
      "network",
      "sourceIp",
      "user",
      "inboundTag",
      "protocol",
      "attrs",
    ];
    for (const r of rules) {
      const has = effective.some((f) => {
        const v = (r as Record<string, unknown>)[f];
        if (v == null) return false;
        if (Array.isArray(v)) return v.length > 0;
        if (typeof v === "string") return v.trim().length > 0;
        return true;
      });
      expect(has, `правило без эффективных полей: ${JSON.stringify(r)}`).toBe(true);
    }
    // catch-all реализован через network tcp,udp (пустое { type, outboundTag }
    // отклоняется новыми ядрами Xray в Happ)
    expect(rules[rules.length - 1]).toEqual({
      type: "field",
      network: "tcp,udp",
      outboundTag: "proxy",
    });
  });
});
