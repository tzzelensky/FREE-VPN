import { describe, expect, it } from "vitest";
import {
  DEFAULT_CASCADE_CONFIG,
  DEFAULT_CASCADE_MAX_TRIALS,
  type ConfigVaultCascadeConfig,
  type ConfigVaultSettings,
  type VlessKeyRow,
} from "../../src/configVaultTypes.js";
import {
  allocateTrialKeyPorts,
  type CascadePanelServerEntry,
} from "../../src/vault/cascadeCommon.js";
import {
  buildCascadeXrayServerConfig,
  buildXrayOutboundFromParsedProxy,
} from "../../src/vault/cascadeXrayBuilder.js";
import {
  buildCascadeBackupAndPromoteCmd,
  buildCascadeBbrCmd,
  extractCascadeVlessClientDiff,
} from "../../src/configVaultCascade.js";
import {
  HAPP_DEFAULT_TUNNEL_DNS_SERVERS,
  HAPP_RU_DIRECT_DOMAINS,
  buildHappClientDns,
  buildHappClientRoutingRules,
} from "../../src/happClientRouting.js";
import { buildHappJsonSubscriptionBody } from "../../src/happSubscriptionJson.js";
import {
  subscriptionVlessLinksForUser,
  type PreparedUserSubscription,
} from "../../src/subscriptionLinks.js";
import { parseProxyUri } from "../../src/configVaultUri.js";
import type { ServerRow, UserRow } from "../../src/db.js";

function makeCascadeCfg(overrides?: Partial<ConfigVaultCascadeConfig>): ConfigVaultCascadeConfig {
  return {
    ...DEFAULT_CASCADE_CONFIG,
    enabled: true,
    host: "198.51.100.151",
    reality_private_key: "privKey",
    reality_public_key: "pubKey",
    reality_short_id: "a1b2c3d4",
    key_ids: [],
    ...overrides,
  };
}

function makeUser(overrides?: Partial<UserRow>): UserRow {
  return {
    id: 1,
    name: "Alice",
    email: "alice@example.com",
    sub_token: "tok-alice",
    vless_uuid: "11111111-1111-4111-8111-111111111111",
    flow: "xtls-rprx-vision",
    expiry_time: Date.now() + 86_400_000,
    enabled: 1,
    enable: 1,
    subscription_server_ids: [1],
    extra_vless_links: [],
    whitelist_happ_enabled: 0,
    ...overrides,
  } as UserRow;
}

function makeServer(id: number, host: string, overrides?: Partial<ServerRow>): ServerRow {
  return {
    id,
    name: `NL-${id}`,
    country_code: "NL",
    host,
    ssh_port: 22,
    ssh_user: "root",
    ssh_password_enc: "",
    vless_port: 443,
    vless_uuid: `22222222-2222-4222-8222-00000000000${id}`,
    sub_port: 443,
    sub_network: "tcp",
    sub_security: "reality",
    sub_sni: "www.microsoft.com",
    sub_fp: "chrome",
    sub_reality_pbk: "panelPbk",
    sub_reality_sid: "11223344",
    vless_deployed: 1,
    vless_in_subscriptions: 1,
    hysteria2_deployed: 0,
    hysteria2_in_subscriptions: 0,
    hysteria2_port: 36712,
    hysteria2_sni: host,
    hysteria2_cert_sha256: "aa:bb:cc",
    cascade_via_bridge: 1,
    ...overrides,
  } as ServerRow;
}

function makeVaultKey(id: number, host: string): VlessKeyRow {
  return {
    id,
    name: `DE Key ${id}`,
    country_code: "DE",
    raw_uri: `vless://33333333-3333-4333-8333-00000000000${id}@${host}:443?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome&pbk=pbk123&sid=aabb&type=tcp&flow=xtls-rprx-vision#DE-${id}`,
    active: true,
    added_to_subscriptions: true,
    last_check_status: "available",
    last_check_latency_ms: 50 + id,
  } as VlessKeyRow;
}

describe("Cascade hardening v6.90", () => {
  it("uses unified default max_trials=10 and hide_direct_vault_keys=true", () => {
    expect(DEFAULT_CASCADE_MAX_TRIALS).toBe(10);
    expect(DEFAULT_CASCADE_CONFIG.max_trials).toBe(10);
    expect(DEFAULT_CASCADE_CONFIG.hide_direct_vault_keys).toBe(true);
  });

  it("routes auto/main/ai to blackhole (block) instead of direct when 0 live outbounds exist", () => {
    const { config } = buildCascadeXrayServerConfig({
      cascade: makeCascadeCfg({ auto_entry_enabled: true, ai_entry_enabled: true }),
      mainKeys: [],
      aiKeys: [],
      users: [makeUser()],
      panelServers: [],
    });
    const rules = ((config.routing as { rules: Array<Record<string, unknown>> }).rules);
    for (const tag of ["cascade-vless-auto", "cascade-vless-main", "cascade-vless-ai"]) {
      const rule = rules.find((r) => Array.isArray(r.inboundTag) && r.inboundTag.includes(tag));
      expect(rule, `rule for ${tag}`).toBeDefined();
      expect(rule!.outboundTag).toBe("block");
    }

    const unhealthyOnly = makeServer(7, "198.51.100.7");
    const degradedZero = buildCascadeXrayServerConfig({
      cascade: makeCascadeCfg({ auto_entry_enabled: true, ai_entry_enabled: true }),
      mainKeys: [],
      aiKeys: [],
      users: [makeUser()],
      panelServers: [{ server: unhealthyOnly, kind: "srv-7", port: 8457, hy2Port: null, label: "KK-NL-7" }],
      unhealthyPanelServerIds: new Set([7]),
    });
    const degRules = (degradedZero.config.routing as { rules: Array<Record<string, unknown>> }).rules;
    const degRule = degRules.find((r) => Array.isArray(r.inboundTag) && r.inboundTag.includes("cascade-panel-srv-7"));
    expect(degRule).toBeDefined();
    expect(degRule!.outboundTag).toBe("block");
  });

  it("creates balancer-panel-pool across all panelVlessOutboundTags when mainOutboundsCount === 0 and 2+ panel servers", () => {
    const s1 = makeServer(1, "198.51.100.1");
    const s2 = makeServer(2, "198.51.100.2");
    const panelServers: CascadePanelServerEntry[] = [
      { server: s1, kind: "srv-1", port: 8445, hy2Port: null, label: "KK-NL-1" },
      { server: s2, kind: "srv-2", port: 8446, hy2Port: null, label: "KK-NL-2" },
    ];
    const { config, mainOutboundsCount, panelOutboundsCount } = buildCascadeXrayServerConfig({
      cascade: makeCascadeCfg({ auto_entry_enabled: true, ai_entry_enabled: true }),
      mainKeys: [],
      aiKeys: [],
      users: [makeUser()],
      panelServers,
    });
    expect(mainOutboundsCount).toBe(0);
    expect(panelOutboundsCount).toBe(2);
    const routing = config.routing as {
      balancers: Array<{ tag: string; selector: string[]; fallbackTag?: string }>;
      rules: Array<Record<string, unknown>>;
    };
    const poolBal = routing.balancers.find((b) => b.tag === "balancer-panel-pool");
    expect(poolBal).toBeDefined();
    expect(poolBal!.selector).toEqual(["panel-srv-1", "panel-srv-2"]);
    expect(poolBal!.fallbackTag).toBe("panel-srv-1");
    for (const tag of ["cascade-vless-auto", "cascade-vless-main", "cascade-vless-ai"]) {
      const rule = routing.rules.find((r) => Array.isArray(r.inboundTag) && r.inboundTag.includes(tag));
      expect(rule!.balancerTag).toBe("balancer-panel-pool");
    }
  });

  it("respects u.flow per user and falls back to xtls-rprx-vision when empty", () => {
    const uCustom = makeUser({ id: 1, vless_uuid: "11111111-1111-4111-8111-111111111111", flow: "custom-flow" });
    const uEmpty = makeUser({ id: 2, vless_uuid: "22222222-2222-4222-8222-222222222222", flow: "" });
    const { config } = buildCascadeXrayServerConfig({
      cascade: makeCascadeCfg(),
      mainKeys: [],
      aiKeys: [],
      users: [uCustom, uEmpty],
      panelServers: [],
    });
    const inbounds = config.inbounds as Array<{ tag: string; settings?: { clients?: Array<{ id: string; flow: string }> } }>;
    const mainIb = inbounds.find((ib) => ib.tag === "cascade-vless-main");
    expect(mainIb?.settings?.clients).toEqual([
      { id: uCustom.vless_uuid, email: uCustom.vless_uuid, flow: "custom-flow", level: 0 },
      { id: uEmpty.vless_uuid, email: uEmpty.vless_uuid, flow: "xtls-rprx-vision", level: 0 },
    ]);
  });

  it("passes pinnedPeerCertSha256 and allowInsecure (without pin) to hysteria2 outbound", () => {
    const withPin = parseProxyUri(
      "hysteria2://secret@198.51.100.9:36712?sni=hy.example.com&insecure=1&pinSHA256=AA:BB:CC:DD#hy-pin",
    )!;
    const obPin = buildXrayOutboundFromParsedProxy(withPin, "hy-pin") as {
      streamSettings: { tlsSettings: Record<string, unknown> };
    };
    expect(obPin.streamSettings.tlsSettings.pinnedPeerCertSha256).toBe("aabbccdd");
    expect(obPin.streamSettings.tlsSettings.allowInsecure).toBeUndefined();

    const withInsecure = parseProxyUri("hysteria2://secret@198.51.100.9:36712?sni=hy.example.com&insecure=1#hy-ins")!;
    const obIns = buildXrayOutboundFromParsedProxy(withInsecure, "hy-ins") as {
      streamSettings: { tlsSettings: Record<string, unknown> };
    };
    expect(obIns.streamSettings.tlsSettings.allowInsecure).toBe(true);
    expect(obIns.streamSettings.tlsSettings.pinnedPeerCertSha256).toBeUndefined();
  });

  it("allocateTrialKeyPorts keeps existing key ports stable when a new key with smaller id is added", () => {
    const cascade = makeCascadeCfg({
      last_synced_trial_keys: [
        { id: 10, port: 8445, label: "K10", country_code: "DE", is_ai: false },
        { id: 20, port: 8446, label: "K20", country_code: "NL", is_ai: false },
      ],
    });
    const keys = [makeVaultKey(1, "198.51.100.11"), makeVaultKey(10, "198.51.100.12"), makeVaultKey(20, "198.51.100.13")];
    const portById = allocateTrialKeyPorts(cascade, keys, []);
    expect(portById.get(10)).toBe(8445);
    expect(portById.get(20)).toBe(8446);
    expect(portById.get(1)).toBe(8447);
  });

  it("cleans HAPP_RU_DIRECT_DOMAINS, blocks ::/0 IPv6, and routes DNS through tunnel by default", () => {
    const banned = [
      "keyword:yandex",
      "domain:sberbank.com",
      "domain:2gis.com",
      "domain:jivosite.com",
      "domain:timeweb.com",
      "domain:yandex.by",
      "domain:yandex.kz",
      "domain:yandex.uz",
      "domain:yandex.ua",
    ];
    for (const d of banned) {
      expect(HAPP_RU_DIRECT_DOMAINS).not.toContain(d);
    }
    const rules = buildHappClientRoutingRules("proxy");
    expect(rules.some((r) => Array.isArray(r.ip) && r.ip.includes("::/0") && r.outboundTag === "block")).toBe(true);
    const dnsRuleIdx = rules.findIndex((r) => r.port === 53 && r.network === "tcp,udp" && r.outboundTag === "proxy");
    const ruRuleIdx = rules.findIndex((r) => Array.isArray(r.domain) && r.outboundTag === "direct");
    expect(dnsRuleIdx).toBeGreaterThanOrEqual(0);
    expect(dnsRuleIdx).toBeLessThan(ruRuleIdx);

    const dns = buildHappClientDns();
    expect(dns.servers).toEqual([...HAPP_DEFAULT_TUNNEL_DNS_SERVERS]);
    expect(dns.servers).not.toContain("8.8.8.8");
    expect(dns.servers).not.toContain("1.1.1.1");
  });

  it("never falls back to direct URI for cascade_via_bridge=1 and hides direct extras/whitelist/auto_speed in strict mode", () => {
    const user = makeUser({
      whitelist_happ_enabled: 1,
      extra_vless_links: [
        {
          id: "ext-1",
          label: "Direct Extra",
          uri: "vless://44444444-4444-4444-8444-444444444444@203.0.113.99:443?security=none#DirectExtra",
        },
      ],
    });
    const brokenPanel = makeServer(1, "203.0.113.50", {
      cascade_via_bridge: 1,
      hysteria2_deployed: 1,
      hysteria2_in_subscriptions: 1,
    });
    const cascadeEntryUri =
      "vless://11111111-1111-4111-8111-111111111111@198.51.100.151:8443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=firefox&pbk=pubKey&sid=a1b2c3d4&type=tcp#Main";
    const prepared: PreparedUserSubscription = {
      vaultSettings: {
        cascade: makeCascadeCfg({ hide_direct_vault_keys: true }),
      } as ConfigVaultSettings,
      vaultKeys: [],
      deployedServers: [brokenPanel],
      // Пустой cascadePanelServers заставляет buildCascadedPanel* вернуть null для brokenPanel
      cascadePanelServers: [],
      cascadeEntries: [
        {
          id: "main",
          entryKey: "cascade:main",
          label: "Main",
          displayName: "Main",
          uri: cascadeEntryUri,
          port: 8443,
          host: "198.51.100.151",
          isAi: false,
        },
      ],
      autoSpeedLink: {
        vault_key_id: 99,
        name: "Direct Speed",
        uri: "vless://55555555-5555-4555-8555-555555555555@203.0.113.77:443?security=none#Speed",
        client_json: null,
      },
      vaultLinks: [
        {
          vault_key_id: 77,
          name: "Direct Vault",
          uri: "vless://88888888-8888-4888-8888-888888888888@203.0.113.66:443?security=none#DirectVault",
          client_json: null,
        },
      ],
      wlEntries: [
        {
          key_id: 88,
          name: "Direct WL",
          uri: "vless://66666666-6666-4666-8666-666666666666@203.0.113.88:443?security=none#WL",
          client_json: null,
        },
      ],
      entryOrder: ["vless:1", "hy2:1", "cascade:main", "auto_speed", "vault:77", "whitelist:88", "extra:ext-1"],
    };

    const links = subscriptionVlessLinksForUser(user, prepared);
    expect(links).toEqual([cascadeEntryUri]);
    expect(links.join("\n")).not.toContain("203.0.113.50");
    expect(links.join("\n")).not.toContain("203.0.113.66");
    expect(links.join("\n")).not.toContain("203.0.113.77");
    expect(links.join("\n")).not.toContain("203.0.113.88");
    expect(links.join("\n")).not.toContain("203.0.113.99");

    const happRes = buildHappJsonSubscriptionBody(user, links, prepared);
    expect(happRes).not.toBeNull();
    expect(happRes!.body).toContain("198.51.100.151");
    expect(happRes!.body).not.toContain("203.0.113.50");
    expect(happRes!.body).not.toContain("203.0.113.66");
    expect(happRes!.body).not.toContain("203.0.113.77");
    expect(happRes!.body).not.toContain("203.0.113.88");
    expect(happRes!.body).not.toContain("203.0.113.99");
  });

  it("happSubscriptionJson detects cascade nodes by metadata (not 'KK-' substring) when entryOrder is empty", () => {
    const user = makeUser();
    const realCascadeNoKk =
      "vless://11111111-1111-4111-8111-111111111111@198.51.100.151:8443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=firefox&pbk=pubKey&sid=a1b2c3d4&type=tcp#NoPrefixNode";
    const fakeKkDirect =
      "vless://77777777-7777-4777-8777-777777777777@203.0.113.123:443?encryption=none&security=none&type=tcp#KK-Fake";
    const prepared: PreparedUserSubscription = {
      vaultSettings: {
        cascade: makeCascadeCfg({ hide_direct_vault_keys: true }),
      } as ConfigVaultSettings,
      vaultKeys: [],
      deployedServers: [],
      cascadePanelServers: [],
      cascadeEntries: [
        {
          id: "main",
          entryKey: "cascade:main",
          label: "NoPrefixNode",
          displayName: "NoPrefixNode",
          uri: realCascadeNoKk,
          port: 8443,
          host: "198.51.100.151",
          isAi: false,
        },
      ],
      autoSpeedLink: null,
      vaultLinks: [],
      wlEntries: [],
      entryOrder: [],
    };
    const res = buildHappJsonSubscriptionBody(user, [realCascadeNoKk, fakeKkDirect], prepared);
    expect(res).not.toBeNull();
    const profiles = JSON.parse(res!.body) as Array<{ remarks: string; dns: { queryStrategy: string } }>;
    const real = profiles.find((p) => p.remarks === "NoPrefixNode");
    const fake = profiles.find((p) => p.remarks === "KK-Fake");
    expect(real?.dns.queryStrategy).toBe("UseIPv4");
    expect(fake?.dns.queryStrategy).toBe("UseIP");
  });

  it("buildCascadeBackupAndPromoteCmd runs xray -test, creates .bak BEFORE atomically replacing config.json, and BBR cmd sets bbr", () => {
    const cmd = buildCascadeBackupAndPromoteCmd("/etc/vpnpanel-cascade-xray/config.json", "/etc/vpnpanel-cascade-xray/config.tmp.json");
    const testIdx = cmd.indexOf("xray run -test -config /etc/vpnpanel-cascade-xray/config.tmp.json");
    const bakIdx = cmd.indexOf("cp -a /etc/vpnpanel-cascade-xray/config.json /etc/vpnpanel-cascade-xray/config.json.bak");
    const stageIdx = cmd.indexOf("cp -a /etc/vpnpanel-cascade-xray/config.tmp.json /etc/vpnpanel-cascade-xray/config.json.promote");
    const chmodIdx = cmd.indexOf("chmod 600 /etc/vpnpanel-cascade-xray/config.json.promote");
    const promoteIdx = cmd.indexOf("mv -f /etc/vpnpanel-cascade-xray/config.json.promote /etc/vpnpanel-cascade-xray/config.json");
    expect(testIdx).toBeGreaterThan(-1);
    expect(bakIdx).toBeGreaterThan(testIdx);
    expect(stageIdx).toBeGreaterThan(bakIdx);
    expect(chmodIdx).toBeGreaterThan(stageIdx);
    expect(promoteIdx).toBeGreaterThan(chmodIdx);
    expect(buildCascadeBbrCmd()).toContain("tcp_congestion_control=bbr");
  });

  it("extractCascadeVlessClientDiff returns diff only when clients changed, null on infra change", () => {
    const baseCfg = {
      inbounds: [
        { tag: "cascade-vless-main", port: 8443, protocol: "vless", settings: { decryption: "none", clients: [{ id: "u1", email: "u1", flow: "xtls-rprx-vision", level: 0 }] } },
      ],
      outbounds: [{ tag: "direct", protocol: "freedom" }],
      routing: { rules: [] },
      observatory: {},
      policy: {},
      dns: {},
    };
    const withNewUser = {
      ...baseCfg,
      inbounds: [
        {
          ...baseCfg.inbounds[0],
          settings: {
            decryption: "none",
            clients: [
              { id: "u2", email: "u2", flow: "xtls-rprx-vision", level: 0 },
            ],
          },
        },
      ],
    };
    const diff = extractCascadeVlessClientDiff(baseCfg, withNewUser);
    expect(diff).toEqual([
      {
        tag: "cascade-vless-main",
        removedEmails: ["u1"],
        addedClients: [{ id: "u2", email: "u2", flow: "xtls-rprx-vision", level: 0 }],
      },
    ]);

    const withChangedOutbound = {
      ...withNewUser,
      outbounds: [{ tag: "block", protocol: "blackhole" }],
    };
    expect(extractCascadeVlessClientDiff(baseCfg, withChangedOutbound)).toBeNull();
  });
});
