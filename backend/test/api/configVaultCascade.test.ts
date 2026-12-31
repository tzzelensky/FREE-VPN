import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/createApp.ts";
import { loginAsAdmin } from "../helpers/auth.ts";
import {
  applyConfigVaultCheckResult,
  createConfigVaultKey,
  getConfigVaultSettings,
  getEffectiveSubscriptionVaultKeys,
  isKeyInSubscriptions,
  listConfigVaultKeys,
  saveConfigVaultSettings,
  selectFastestVaultKeyForAutoSpeed,
} from "../../src/configVaultDb.ts";
import {
  buildCascadeEntriesForUser,
  buildCascadeOnlineFallbackCommand,
  buildCascadeSystemdUnit,
  buildCascadeXrayServerConfig,
  CASCADE_OBSERVATORY_PROBE_URL,
  computeCascadeInfraSignature,
  computeCascadeSyncSignature,
  listCascadePanelServers,
  parseCascadeStatsOutput,
  parseCascadeYtTgProbeLines,
  selectCascadeTrialKeys,
  shouldAutoSyncCascade,
} from "../../src/configVaultCascade.ts";
import { createServer, createUser, getUser, updateServer, updateUserRow } from "../../src/db.ts";
import { subscriptionVlessLinksForUser } from "../../src/subscriptionLinks.ts";
import { buildHappJsonSubscriptionBody } from "../../src/happSubscriptionJson.ts";
import {
  buildVpnDisplayCatalogItems,
  listGlobalVpnDisplayAvailableKeys,
  listVpnDisplayAvailableKeysForUser,
  resolveVpnDisplayEntryOrderForUser,
} from "../../src/vpnDisplayCatalog.ts";

function makeVlessUri(host: string, port: number, uuid: string, name: string): string {
  return `vless://${uuid}@${host}:${port}?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome&pbk=pubKeyTest123&sid=aabbccdd&type=tcp&flow=xtls-rprx-vision#${encodeURIComponent(name)}`;
}

describe("Config Vault Smart Auto-Cascade (KK-DEMO-VPN)", () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    app = createApp();
    // Сброс каскада в дефолтное выключенное состояние перед каждым тестом
    saveConfigVaultSettings({
      cascade: {
        enabled: false,
        server_id: null,
        host: "",
        ssh_port: 22,
        ssh_user: "root",
        clear_ssh_password: true,
        main_port: 8443,
        ai_port: 8444,
        api_port: 10089,
        sni: "www.microsoft.com",
        reality_public_key: "",
        reality_short_id: "",
        max_trials: 5,
        key_ids: [],
        ai_entry_enabled: true,
        hide_direct_vault_keys: true,
        memory_limit_mb: 256,
        main_label: "🇷🇺 ⚡ KK-DEMO-VPN",
        ai_label: "🇷🇺 ✨ KK-DEMO-VPN +AI",
        last_synced_at: null,
        last_sync_status: null,
        last_sync_error: null,
        last_synced_outbounds_count: 0,
        last_synced_ai_outbounds_count: 0,
        last_synced_users_count: 0,
      },
    });
  });

  it("exposes default disabled cascade settings without leaking secrets and preserves secrets on partial PATCH", async () => {
    const agent = await loginAsAdmin(app);

    const initial = await agent
      .get("/api/config-vault/cascade/status")
      .expect(200);
    expect(initial.body.cascade.enabled).toBe(false);
    expect(initial.body.cascade.main_port).toBe(8443);
    expect(initial.body.cascade.ai_port).toBe(8444);
    expect(initial.body.cascade.max_trials).toBe(5);
    expect(initial.body.cascade.key_ids).toEqual([]);
    expect(initial.body.cascade.ssh_password_enc).toBeUndefined();
    expect(initial.body.cascade.reality_private_key).toBeUndefined();
    expect(initial.body.cascade.ssh_password_configured).toBe(false);

    // Сохраняем параметры моста с паролем, приватным ключом и префиксом DEMO-VPN (должен стать KK-DEMO-VPN)
    const patch1 = await agent
      .patch("/api/config-vault/settings")
      .send({
        cascade: {
          enabled: true,
          host: "203.0.113.10",
          ssh_port: 2222,
          ssh_user: "root",
          ssh_password: "super-secret-ssh-password",
          main_port: 8443,
          ai_port: 8444,
          reality_private_key: "privKeySecretValue",
          reality_public_key: "pubKeyPublicValue",
          reality_short_id: "1a2b3c4d",
          max_trials: 7,
          key_ids: [10, 20],
          main_label: "🇷🇺 ⚡ DEMO-VPN",
        },
      })
      .expect(200);

    expect(patch1.body.settings.cascade.enabled).toBe(true);
    expect(patch1.body.settings.cascade.host).toBe("203.0.113.10");
    expect(patch1.body.settings.cascade.ssh_port).toBe(2222);
    expect(patch1.body.settings.cascade.max_trials).toBe(7);
    expect(patch1.body.settings.cascade.key_ids).toEqual([10, 20]);
    expect(patch1.body.settings.cascade.main_label).toContain("KK-DEMO-VPN");
    expect(patch1.body.settings.cascade.ssh_password_configured).toBe(true);
    expect(patch1.body.settings.cascade.reality_private_key_configured).toBe(true);
    expect(patch1.body.settings.cascade.ssh_password_enc).toBeUndefined();
    expect(patch1.body.settings.cascade.reality_private_key).toBeUndefined();

    // Частичный PATCH без пароля и ключей не должен их стирать
    const patch2 = await agent
      .patch("/api/config-vault/settings")
      .send({
        cascade_max_trials: 4,
      })
      .expect(200);

    expect(patch2.body.settings.cascade.max_trials).toBe(4);
    expect(patch2.body.settings.cascade.ssh_password_configured).toBe(true);
    expect(patch2.body.settings.cascade.reality_private_key_configured).toBe(true);
    expect(patch2.body.settings.cascade.key_ids).toEqual([10, 20]);

    const stored = getConfigVaultSettings().cascade;
    expect(stored.ssh_password_enc.length).toBeGreaterThan(10);
    expect(stored.reality_private_key).toBe("privKeySecretValue");
  });

  it("selects trial pool automatically by fastest latency OR manually by config IDs", () => {
    const k1 = createConfigVaultKey({
      name: "🇩🇪 DEMO-VPN Slow",
      raw_uri: makeVlessUri("198.51.100.1", 443, "11111111-1111-4111-8111-111111111111", "🇩🇪 Slow"),
      added_to_subscriptions: true,
    });
    const k2 = createConfigVaultKey({
      name: "🇳🇱 DEMO-VPN Fast",
      raw_uri: makeVlessUri("198.51.100.2", 443, "22222222-2222-4222-8222-222222222222", "🇳🇱 Fast"),
      added_to_subscriptions: true,
    });
    const k3 = createConfigVaultKey({
      name: "🇺🇸 DEMO-VPN +AI",
      raw_uri: makeVlessUri("198.51.100.3", 443, "33333333-3333-4333-8333-333333333333", "🇺🇸 +AI"),
      added_to_subscriptions: true,
    });
    const k4 = createConfigVaultKey({
      name: "🇫🇷 DEMO-VPN Dead",
      raw_uri: makeVlessUri("198.51.100.4", 443, "44444444-4444-4444-8444-444444444444", "🇫🇷 Dead"),
      added_to_subscriptions: true,
    });

    applyConfigVaultCheckResult(k1.id, {
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 250,
      min_latency_ms: 240,
      max_latency_ms: 260,
      status: "available",
      error_message: null,
      triggered_by: "manual",
    });
    applyConfigVaultCheckResult(k2.id, {
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 45,
      min_latency_ms: 40,
      max_latency_ms: 50,
      status: "available",
      error_message: null,
      triggered_by: "manual",
    });
    applyConfigVaultCheckResult(k3.id, {
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 90,
      min_latency_ms: 85,
      max_latency_ms: 95,
      status: "available",
      gemini_available: true,
      error_message: null,
      triggered_by: "manual",
    });
    applyConfigVaultCheckResult(k4.id, {
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      status: "unavailable",
      error_message: "timeout",
      triggered_by: "manual",
    });

    // Авторежим с max_trials = 2 → +AI (k3) и самый быстрый (k2); k4 (dead) исключён
    const sAuto = saveConfigVaultSettings({
      cascade: { enabled: true, max_trials: 2, key_ids: [] },
    });
    const autoPool = selectCascadeTrialKeys(listConfigVaultKeys(), sAuto);
    expect(autoPool.mode).toBe("auto");
    expect(autoPool.allSelectedIds).toEqual([k3.id, k2.id]);
    expect(autoPool.aiKeys.map((k) => k.id)).toEqual([k3.id]);

    // Ручной режим по конкретным ID: [k1.id, k3.id, 999999] → берёт строго k1 и k3 в указанном порядке
    const sManual = saveConfigVaultSettings({
      cascade: { enabled: true, max_trials: 5, key_ids: [k1.id, k3.id, 999999] },
    });
    const manualPool = selectCascadeTrialKeys(listConfigVaultKeys(), sManual);
    expect(manualPool.mode).toBe("manual");
    expect(manualPool.allSelectedIds).toEqual([k1.id, k3.id]);
    expect(manualPool.aiKeys.map((k) => k.id)).toEqual([k3.id]);
  });

  it("delivers KK-DEMO-VPN entries right after pinned panel servers in VLESS, Happ JSON and VpnDisplay, and restores direct vault when disabled", () => {
    const srvId = createServer({
      name: "🇳🇱 Panel Main",
      host: "198.51.100.50",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "enc",
      vless_port: 443,
      vless_uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });
    updateServer(srvId, {
      sub_security: "reality",
      sub_reality_pbk: "panelPbk123",
      sub_reality_sid: "1122",
      sub_sni: "www.microsoft.com",
    });

    const user = createUser({
      name: "CascadeTester",
      email: "cascade-tester@example.com",
      subscription_server_ids: [srvId],
    });
    const freshUser = getUser(user.id)!;

    const trialMain = createConfigVaultKey({
      name: "🇩🇪 DEMO-VPN Trial",
      raw_uri: makeVlessUri("198.51.100.77", 443, "55555555-5555-4555-8555-555555555555", "🇩🇪 Trial"),
      added_to_subscriptions: true,
    });
    const trialAi = createConfigVaultKey({
      name: "🇺🇸 DEMO-VPN AI Trial +AI",
      raw_uri: makeVlessUri("198.51.100.78", 443, "66666666-6666-4666-8666-666666666666", "🇺🇸 AI Trial +AI"),
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(trialMain.id, {
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 50,
      min_latency_ms: 50,
      max_latency_ms: 50,
      status: "available",
      error_message: null,
      triggered_by: "manual",
    });
    applyConfigVaultCheckResult(trialAi.id, {
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 80,
      min_latency_ms: 80,
      max_latency_ms: 80,
      status: "available",
      gemini_available: true,
      error_message: null,
      triggered_by: "manual",
    });

    // 1. Включаем каскад
    saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.99",
        main_port: 8443,
        ai_port: 8444,
        reality_public_key: "cascadePubKeyXYZ",
        reality_short_id: "abcd1234",
        sni: "www.microsoft.com",
        hide_direct_vault_keys: true,
        ai_entry_enabled: true,
      },
    });

    // Проверяем порядок в VpnDisplayCatalog: [cascade:auto, vless:<srvId>, cascade:ai, cascade:main, cascade:key-*...] (прямые vault:* скрыты)
    const entryOrder = resolveVpnDisplayEntryOrderForUser(freshUser);
    expect(entryOrder.slice(0, 4)).toEqual(["cascade:auto", `vless:${srvId}`, "cascade:ai", "cascade:main"]);
    expect(entryOrder.filter((k) => k.startsWith("cascade:key-")).length).toBeGreaterThanOrEqual(2);

    const catalog = buildVpnDisplayCatalogItems(entryOrder, { user: freshUser });
    expect(catalog[0]?.title).toContain("KK-Auto");
    expect(catalog[0]?.title).toContain("🇪🇺");
    expect(catalog[0]?.title).toContain("⚡");
    expect(catalog[2]?.title).toContain("KK-DEMO-VPN");
    expect(catalog[2]?.title).toContain("+AI");
    expect(catalog[3]?.title).toContain("KK-DEMO-VPN");

    // Проверяем VLESS-подписку без флага cascade_via_bridge: 1) 🇪🇺 ⚡ KK-Auto, 2) прямой сервер панели, затем остальные KK-узлы
    const links = subscriptionVlessLinksForUser(freshUser);
    expect(links.length).toBe(entryOrder.length);
    expect(links[0]).toContain(`${freshUser.vless_uuid}@203.0.113.99:8442`);
    expect(decodeURIComponent(links[0]!)).toContain("🇪🇺 ⚡ KK-Auto");
    expect(links[1]).toContain("198.51.100.50:443");
    expect(links[2]).toContain(`${freshUser.vless_uuid}@203.0.113.99:8444`);
    expect(decodeURIComponent(links[2]!)).toContain("KK-DEMO-VPN +AI");
    expect(links.some((u) => u.includes(`${freshUser.vless_uuid}@203.0.113.99:8443`))).toBe(true);
    expect(links.some((u) => u.includes(`${freshUser.vless_uuid}@203.0.113.99:8445`))).toBe(true);
    // Прямые триалы (198.51.100.77 / .78) скрыты
    expect(links.some((u) => u.includes("198.51.100.77"))).toBe(false);

    // Включаем флаг cascade_via_bridge = 1 на сервере панели — замена на месте (без дубликата!)
    updateServer(srvId, { cascade_via_bridge: 1 });
    const replacedLinks = subscriptionVlessLinksForUser(freshUser);
    expect(replacedLinks.length).toBe(entryOrder.length);
    expect(replacedLinks[0]).toContain(`${freshUser.vless_uuid}@203.0.113.99:8442`);
    expect(decodeURIComponent(replacedLinks[0]!)).toContain("🇪🇺 ⚡ KK-Auto");
    expect(replacedLinks[1]).toContain(`${freshUser.vless_uuid}@203.0.113.99:8445`);
    expect(decodeURIComponent(replacedLinks[1]!)).toContain("KK-Panel Main");
    expect(replacedLinks.some((u) => u.includes("198.51.100.50:443"))).toBe(false);

    // Проверяем Happ JSON: те же профили с KK-Auto первым и заменой сервера на месте
    const happ = buildHappJsonSubscriptionBody(freshUser, replacedLinks);
    expect(happ).not.toBeNull();
    const profiles = JSON.parse(happ!.body) as Array<{ remarks?: string; dns?: { queryStrategy?: string } }>;
    expect(profiles.length).toBe(replacedLinks.length);
    expect(profiles[0]?.remarks).toContain("🇪🇺 ⚡ KK-Auto");
    expect(profiles[0]?.dns?.queryStrategy).toBe("UseIPv4");
    expect(profiles[1]?.remarks).toContain("KK-Panel Main");
    expect(profiles[1]?.dns?.queryStrategy).toBe("UseIPv4");
    expect(profiles[2]?.remarks).toContain("KK-DEMO-VPN +AI");
    expect(profiles[2]?.dns?.queryStrategy).toBe("UseIPv4");
    expect(profiles.every((p) => p.remarks?.includes("KK-"))).toBe(true);

    // 2. Выключаем каскад — всё возвращается к обычной прямой выдаче триалов
    saveConfigVaultSettings({ cascade: { enabled: false } });
    expect(buildCascadeEntriesForUser(freshUser)).toEqual([]);
    const directLinks = subscriptionVlessLinksForUser(freshUser);
    expect(directLinks.some((u) => u.includes("203.0.113.99:8443"))).toBe(false);
    expect(directLinks.some((u) => u.includes("198.51.100.77"))).toBe(true);
    expect(directLinks.some((u) => u.includes("198.51.100.78"))).toBe(true);
  });

  it("generates optimized Xray cascade config (no access log, Stats API, observatory + leastPing, active users only) and systemd unit with GOMEMLIMIT", () => {
    const activeUser = createUser({
      name: "ActiveUser",
      email: "active-cascade@example.com",
    });
    const disabledUser = createUser({
      name: "DisabledUser",
      email: "disabled-cascade@example.com",
    });
    updateUserRow(disabledUser.id, { expiry_time: Date.now() - 2 * 86_400_000 });

    const k1 = createConfigVaultKey({
      name: "🇳🇱 Trial 1",
      raw_uri: makeVlessUri("198.51.100.81", 443, "77777777-7777-4777-8777-777777777777", "🇳🇱 Trial 1"),
      added_to_subscriptions: true,
    });
    const k2 = createConfigVaultKey({
      name: "🇺🇸 Trial 2 +AI",
      raw_uri: makeVlessUri("198.51.100.82", 443, "88888888-8888-4888-8888-888888888888", "🇺🇸 Trial 2 +AI"),
      added_to_subscriptions: true,
    });

    const settings = saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.55",
        main_port: 8443,
        ai_port: 8444,
        api_port: 10089,
        reality_private_key: "privKeyXYZ",
        reality_public_key: "pubKeyXYZ",
        reality_short_id: "deadbeef",
        memory_limit_mb: 256,
      },
    });

    const built = buildCascadeXrayServerConfig({
      cascade: settings.cascade,
      mainKeys: [k1, k2],
      aiKeys: [k2],
      users: [getUser(activeUser.id)!, getUser(disabledUser.id)!],
    });

    expect(built.mainOutboundsCount).toBe(2);
    expect(built.aiOutboundsCount).toBe(1);
    expect(built.panelOutboundsCount).toBe(1);
    expect(built.usersCount).toBe(1);

    const cfg = built.config as Record<string, unknown>;
    expect((cfg.log as Record<string, unknown>).access).toBe("none");
    expect(cfg.stats).toEqual({});
    expect((cfg.dns as { queryStrategy?: string })?.queryStrategy).toBe("UseIPv4");
    expect((((cfg.policy as Record<string, unknown>).levels as Record<string, Record<string, unknown>>)["0"]).bufferSize).toBe(64);
    expect(cfg.observatory).toBeTruthy();
    expect((cfg.observatory as Record<string, unknown>).probeURL).toBe(CASCADE_OBSERVATORY_PROBE_URL);
    expect((cfg.observatory as Record<string, unknown>).enableConcurrency).toBe(true);

    const inbounds = cfg.inbounds as Array<Record<string, unknown>>;
    expect(inbounds.map((i) => i.port)).toEqual([10089, 8442, 8443, 8444, 8445, 8446, 8447]);
    const mainClients = ((inbounds[1]!.settings as Record<string, unknown>).clients as Array<{ id: string }>);
    expect(mainClients.map((c) => c.id)).toEqual([activeUser.vless_uuid]);

    const routing = cfg.routing as {
      rules: Array<{ ip?: string[]; outboundTag?: string }>;
      balancers: Array<{ tag: string; selector: string[]; strategy: { type: string }; fallbackTag?: string }>;
    };
    expect(routing.rules.some((r) => Array.isArray(r.ip) && r.ip.includes("::/0") && r.outboundTag === "block")).toBe(true);
    expect(routing.balancers.map((b) => b.tag)).toEqual([
      "balancer-auto",
      "balancer-main",
      "balancer-ai",
      "balancer-panel-srv-1",
      `balancer-key-${k1.id}`,
      `balancer-key-${k2.id}`,
    ]);
    expect(routing.balancers[3]).toMatchObject({
      tag: "balancer-panel-srv-1",
      selector: ["panel-srv-1"],
      fallbackTag: `trial-main-${k1.id}`,
    });
    expect(routing.balancers[0]!.strategy.type).toBe("leastPing");
    expect(routing.balancers[0]!.selector).toEqual(["panel-", "trial-main-"]);
    expect(routing.balancers[0]!.fallbackTag).toBe(`trial-main-${k1.id}`);
    expect(routing.balancers[1]!.strategy.type).toBe("leastPing");
    expect(routing.balancers[1]!.fallbackTag).toBe(`trial-main-${k1.id}`);
    expect(routing.balancers[2]!.fallbackTag).toBe(`trial-main-${k2.id}`);

    const unit = buildCascadeSystemdUnit(256);
    expect(unit).toContain('Environment="GOMEMLIMIT=256MiB"');
    expect(unit).toContain("MemoryMax=320M");
    expect(unit).toContain("/etc/vpnpanel-cascade-xray/config.json");
  });

  it("parses cascade traffic and online counters from both statsquery and statsgetallonlineusers", () => {
    const u1 = "11111111-1111-4111-8111-111111111111";
    const u2 = "22222222-2222-4222-8222-222222222222";
    const statsQueryOut = JSON.stringify({
      stat: [
        { name: `user>>>${u1}>>>traffic>>>uplink`, value: "1024" },
        { name: `user>>>${u1}>>>traffic>>>downlink`, value: 4096 },
        { name: `user>>>${u1}>>>online`, value: "2" },
      ],
    });
    const onlineUsersOut = JSON.stringify({
      users: [`user>>>${u1}>>>online`, `user>>>${u2}>>>online`],
    });

    const parsed = parseCascadeStatsOutput(statsQueryOut, onlineUsersOut);
    expect(parsed.get(u1)).toEqual({ up: 1024, down: 4096, online: 2 });
    // u2 has 0 traffic so far, but is online via statsgetallonlineusers
    expect(parsed.get(u2)).toEqual({ up: 0, down: 0, online: 1 });
  });

  it("parses cascade online fallback lines when statsgetallonlineusers is unsupported", () => {
    const u1 = "11111111-1111-4111-8111-111111111111";
    const u2 = "22222222-2222-4222-8222-222222222222";
    const statsQueryOut = JSON.stringify({
      stat: [{ name: `user>>>${u1}>>>traffic>>>downlink`, value: "2048" }],
    });
    const fallbackOut = `ONLINE:${u1}\nONLINE:${u2.toUpperCase()}\n`;
    const parsed = parseCascadeStatsOutput(statsQueryOut, fallbackOut);
    expect(parsed.get(u1)).toEqual({ up: 0, down: 2048, online: 1 });
    expect(parsed.get(u2)).toEqual({ up: 0, down: 0, online: 1 });
  });

  it("changes cascade sync signature when a trial URI changes in-place to a different URI of the exact same length", () => {
    const k1 = createConfigVaultKey({
      name: "🇩🇪 SameLen",
      raw_uri: makeVlessUri("198.51.100.11", 443, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "🇩🇪 SameLen"),
      added_to_subscriptions: true,
    });
    const settings = saveConfigVaultSettings({
      cascade: { enabled: true, host: "203.0.113.55", key_ids: [k1.id] },
    });
    const sig1 = computeCascadeSyncSignature(settings, [k1], []);
    const mutated = {
      ...k1,
      raw_uri: makeVlessUri("198.51.100.22", 443, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "🇩🇪 SameLen"),
    };
    expect(mutated.raw_uri.length).toBe(k1.raw_uri.length);
    const sig2 = computeCascadeSyncSignature(settings, [mutated], []);
    expect(sig2).not.toBe(sig1);
  });

  it("requires admin authentication for cascade status and sync endpoints", async () => {
    await request(app).get("/api/config-vault/cascade/status").expect(401);
    await request(app).post("/api/config-vault/cascade/sync").expect(401);
  });

  it("returns clean 400 error on POST /api/config-vault/cascade/sync when no bridge host is configured or ports collide", async () => {
    const agent = await loginAsAdmin(app);
    const resNoHost = await agent
      .post("/api/config-vault/cascade/sync")
      .expect(400);
    expect(resNoHost.body.ok).toBe(false);
    expect(resNoHost.body.error).toBeTruthy();
    expect(resNoHost.body.status.last_sync_status).toBe("fail");

    // Port collision: main_port === ai_port with ai_entry_enabled: true
    saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.55",
        main_port: 8443,
        ai_port: 8443,
        ai_entry_enabled: true,
      },
    });
    const resPortConflict = await agent
      .post("/api/config-vault/cascade/sync")
      .expect(400);
    expect(resPortConflict.body.ok).toBe(false);
    expect(String(resPortConflict.body.error)).toContain("Конфликт портов");
  });

  it("parses RU bridge YouTube+Telegram probe output and filters out keys lacking YT or TG access", () => {
    const stdout = [
      "CAND:101|204 0.310|302 0.250",
      "CAND:102|000 5.000|000 5.000",
      "CAND:103|204 0.180|000 5.000",
      "CAND:104|000 5.000|302 0.420",
      "CAND:105|204 0.190|302 0.210",
      "CAND:106|204 0.200|302 0.200|000 4.000",
      "CAND:107|204 0.200|302 0.200|204 1.400",
      "CAND:108|204 0.200|302 0.200|204 0.200|28 3.000",
      "CAND:109|204 0.200|302 0.200|204 0.200|35 0.900",
    ].join("\n");
    const parsed = parseCascadeYtTgProbeLines(stdout);
    expect(parsed.length).toBe(9);
    expect(parsed.find((x) => x.keyId === 101)).toMatchObject({ ok: true, youtubeOk: true, telegramOk: true, latencyMs: 280 });
    expect(parsed.find((x) => x.keyId === 102)).toMatchObject({ ok: false, youtubeOk: false, telegramOk: false });
    expect(parsed.find((x) => x.keyId === 103)).toMatchObject({ ok: false, youtubeOk: true, telegramOk: false });
    expect(parsed.find((x) => x.keyId === 104)).toMatchObject({ ok: false, youtubeOk: false, telegramOk: true });
    expect(parsed.find((x) => x.keyId === 105)).toMatchObject({ ok: true, youtubeOk: true, telegramOk: true, latencyMs: 200 });
    expect(parsed.find((x) => x.keyId === 106)).toMatchObject({ ok: false, youtubeOk: false, telegramOk: true });
    expect(parsed.find((x) => x.keyId === 107)).toMatchObject({ ok: true, youtubeOk: true, telegramOk: true, latencyMs: 1000 });
    expect(parsed.find((x) => x.keyId === 108)).toMatchObject({ ok: false, youtubeOk: true, telegramOk: false });
    expect(parsed.find((x) => x.keyId === 109)).toMatchObject({ ok: true, youtubeOk: true, telegramOk: true });
  });

  it("prefers non-RU trial keys in auto mode and avoids frequent restarts while deployed pool is healthy", () => {
    const kRu = createConfigVaultKey({
      name: "🇷🇺 DEMO-VPN FastRU",
      raw_uri: makeVlessUri("198.51.100.10", 443, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "🇷🇺 FastRU"),
      added_to_subscriptions: true,
    });
    const kDe = createConfigVaultKey({
      name: "🇩🇪 DEMO-VPN DE",
      raw_uri: makeVlessUri("198.51.100.11", 443, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "🇩🇪 DE"),
      added_to_subscriptions: true,
    });
    const kNl = createConfigVaultKey({
      name: "🇳🇱 DEMO-VPN NL",
      raw_uri: makeVlessUri("198.51.100.12", 443, "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "🇳🇱 NL"),
      added_to_subscriptions: true,
    });
    const kFi = createConfigVaultKey({
      name: "🇫🇮 DEMO-VPN FI",
      raw_uri: makeVlessUri("198.51.100.13", 443, "dddddddd-dddd-4ddd-8ddd-dddddddddddd", "🇫🇮 FI"),
      added_to_subscriptions: true,
    });
    const kSe = createConfigVaultKey({
      name: "🇸🇪 DEMO-VPN SE",
      raw_uri: makeVlessUri("198.51.100.14", 443, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", "🇸🇪 SE"),
      added_to_subscriptions: true,
    });

    for (const [id, lat] of [
      [kRu.id, 15],
      [kDe.id, 120],
      [kNl.id, 140],
      [kFi.id, 160],
      [kSe.id, 180],
    ] as const) {
      applyConfigVaultCheckResult(id, {
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: lat,
        min_latency_ms: lat,
        max_latency_ms: lat,
        status: "available",
        error_message: null,
        triggered_by: "manual",
      });
    }

    const s = saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.55",
        max_trials: 4,
        key_ids: [],
        last_sync_status: "ok",
        last_synced_at: new Date(1_700_000_000_000).toISOString(),
        last_synced_trial_keys: [
          { id: kDe.id, port: 9446, label: "DE", country_code: "DE", is_ai: false },
          { id: kNl.id, port: 9447, label: "NL", country_code: "NL", is_ai: false },
          { id: kFi.id, port: 9448, label: "FI", country_code: "FI", is_ai: false },
          { id: kSe.id, port: 9449, label: "SE", country_code: "SE", is_ai: false },
        ],
      },
    });
    const isolatedIds = new Set([kRu.id, kDe.id, kNl.id, kFi.id, kSe.id]);
    const isolatedKeys = listConfigVaultKeys().filter((k) => isolatedIds.has(k.id));
    const pool = selectCascadeTrialKeys(isolatedKeys, s);
    expect(pool.allSelectedIds).not.toContain(kRu.id);
    expect(pool.allSelectedIds).toEqual([kDe.id, kNl.id, kFi.id, kSe.id]);

    const infraSig = computeCascadeInfraSignature(s, []);
    // Спустя 10 минут пул из 4/4 живых ключей не должен триггерить рестарт
    expect(
      shouldAutoSyncCascade({
        settings: s,
        keys: isolatedKeys,
        users: [],
        nowMs: 1_700_000_000_000 + 10 * 60_000,
        lastInfraSig: infraSig,
      }),
    ).toEqual({ shouldSync: false, reason: "pool_healthy_cooldown" });

    // Спустя 50 минут плановый рефреш разрешён
    expect(
      shouldAutoSyncCascade({
        settings: s,
        keys: isolatedKeys,
        users: [],
        nowMs: 1_700_000_000_000 + 50 * 60_000,
        lastInfraSig: infraSig,
      }),
    ).toEqual({ shouldSync: true, reason: "periodic_refresh" });

    // Если >50% текущего пула упало — разрешает аварийное обновление через 6 минут
    for (const id of [kDe.id, kNl.id, kFi.id]) {
      applyConfigVaultCheckResult(id, {
        attempts_total: 2,
        attempts_success: 0,
        attempts_failed: 2,
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        status: "unavailable",
        error_message: "timeout",
        triggered_by: "auto",
      });
    }
    expect(
      shouldAutoSyncCascade({
        settings: s,
        keys: listConfigVaultKeys().filter((k) => isolatedIds.has(k.id)),
        users: [],
        nowMs: 1_700_000_000_000 + 6 * 60_000,
        lastInfraSig: infraSig,
      }),
    ).toEqual({ shouldSync: true, reason: "deployed_pool_degraded" });
  });

  it("uses server master vless_uuid, applies probed sub_port override, and routes main/ai to panel server instead of direct when 0 trials exist", () => {
    const srvId = createServer({
      name: "🇳🇱 Panel DirectPort",
      host: "198.51.100.88",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "enc",
      vless_port: 443,
      vless_uuid: "99999999-9999-4999-8999-999999999999",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });
    updateServer(srvId, {
      sub_port: 8443,
      sub_fp: "firefox",
      sub_security: "reality",
      sub_reality_pbk: "panelPbk888",
      sub_reality_sid: "8899",
      sub_sni: "addons.mozilla.org",
      cascade_via_bridge: 1,
    });
    const user = createUser({
      name: "FallbackUser",
      email: "fallback-user@example.com",
      subscription_server_ids: [srvId],
    });
    const s = saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.77",
        auto_port: 9442,
        main_port: 9443,
        ai_port: 9444,
        reality_private_key: "privKey777",
        reality_public_key: "pubKey777",
        reality_short_id: "77889900",
      },
    });

    const built = buildCascadeXrayServerConfig({
      cascade: s.cascade,
      mainKeys: [],
      aiKeys: [],
      users: [getUser(user.id)!],
      panelServers: listCascadePanelServers(s.cascade).filter((p) => p.server.id === srvId),
      panelEndpointOverridesByServerId: new Map([[srvId, { address: "127.0.0.1", port: 1443 }]]),
    });
    const outbounds = (built.config as { outbounds: Array<Record<string, unknown>> }).outbounds;
    const panelOb = outbounds.find((o) => o.tag === `panel-srv-${srvId}`)!;
    expect(panelOb).toBeTruthy();
    const vnext = ((panelOb.settings as { vnext: Array<{ address: string; port: number; users: Array<{ id: string }> }> }).vnext)[0]!;
    expect(vnext.address).toBe("127.0.0.1");
    expect(vnext.port).toBe(1443);
    expect(vnext.users[0]!.id).toBe("99999999-9999-4999-8999-999999999999");
    const realityFp = (((panelOb.streamSettings as Record<string, unknown>).realitySettings as Record<string, unknown>).fingerprint);
    expect(realityFp).toBe("firefox");

    const rules = ((built.config as { routing: { rules: Array<{ inboundTag?: string[]; outboundTag?: string }> } }).routing).rules;
    expect(rules.find((r) => r.inboundTag?.includes("cascade-vless-auto"))?.outboundTag).toBe(`panel-srv-${srvId}`);
    expect(rules.find((r) => r.inboundTag?.includes("cascade-vless-main"))?.outboundTag).toBe(`panel-srv-${srvId}`);
    expect(rules.find((r) => r.inboundTag?.includes("cascade-vless-ai"))?.outboundTag).toBe(`panel-srv-${srvId}`);
  });

  it("detects online users in fallback shell command even with multi-line pretty-printed JSON from xray api", () => {
    const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), "fake-xray-"));
    try {
      const xrayPath = path.join(tmpBin, "xray");
      fs.writeFileSync(
        xrayPath,
        `#!/bin/sh
cmd="$2"
if [ "$cmd" = "statsonlineiplist" ]; then
  case "$*" in
    *u1-online-ip*)
      printf '{\\n    "ips": {\\n        "203.0.113.10": 1733312345\\n    }\\n}\\n'
      ;;
    *)
      printf '{\\n    "ips": {}\\n}\\n'
      ;;
  esac
elif [ "$cmd" = "statsonline" ]; then
  case "$*" in
    *u2-online-stat*)
      printf '{\\n    "stat": {\\n        "name": "user>>>u2-online-stat>>>online",\\n        "value": 1\\n    }\\n}\\n'
      ;;
    *)
      printf '{\\n    "stat": {\\n        "value": 0\\n    }\\n}\\n'
      ;;
  esac
fi
`,
        { mode: 0o755 },
      );
      const fbCmd = buildCascadeOnlineFallbackCommand("127.0.0.1:10089", [
        "u1-online-ip",
        "u2-online-stat",
        "u3-offline",
      ]);
      // Подставляем путь к фейковому xray вместо /usr/local/bin/xray (если он есть в системе)
      const patchedCmd = fbCmd.replace("X=/usr/local/bin/xray", `X=${JSON.stringify(xrayPath)}`);
      const stdout = execFileSync("sh", ["-c", patchedCmd], { encoding: "utf8" });
      const parsed = parseCascadeStatsOutput("", stdout);
      expect(parsed.get("u1-online-ip")?.online).toBe(1);
      expect(parsed.get("u2-online-stat")?.online).toBe(1);
      expect(parsed.get("u3-offline")).toBeUndefined();
    } finally {
      fs.rmSync(tmpBin, { recursive: true, force: true });
    }
  });

  it("excludes cascade_only group keys from direct subscriptions, AUTO-SPEED, Happ JSON, and vpnDisplay while keeping them in cascade", async () => {
    const agent = await loginAsAdmin(app);
    const k1 = createConfigVaultKey({
      name: "🇩🇪 Cascade-Only-Node",
      raw_uri: makeVlessUri("198.51.100.11", 443, "aaaaaaaa-1111-4111-8111-111111111111", "🇩🇪 Cascade-Only-Node"),
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    const k2 = createConfigVaultKey({
      name: "🇫🇮 Direct-Node",
      raw_uri: makeVlessUri("198.51.100.12", 443, "bbbbbbbb-2222-4222-8222-222222222222", "🇫🇮 Direct-Node"),
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(k1.id, {
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 1,
      min_latency_ms: 1,
      max_latency_ms: 1,
      status: "available",
      last_error: null,
      triggered_by: "manual",
      notification_sent: false,
    });
    applyConfigVaultCheckResult(k2.id, {
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 55,
      min_latency_ms: 55,
      max_latency_ms: 55,
      status: "available",
      last_error: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    saveConfigVaultSettings({
      auto_fastest_enabled: true,
      cascade: {
        enabled: true,
        host: "203.0.113.10",
        main_port: 8443,
        ai_port: 8444,
        reality_public_key: "pubCascadeKey",
        reality_short_id: "11223344",
        hide_direct_vault_keys: false,
        max_trials: 5,
      },
    });

    const user = createUser({
      name: "CascadeOnlyUser",
      vless_uuid: "cccccccc-3333-4333-8333-333333333333",
      days: 30,
    });

    // Создаём группу с cascade_only: true
    const createRes = await agent
      .post("/api/config-vault/groups")
      .send({ name: "Cascade Only Sub", key_ids: [k1.id], cascade_only: true })
      .expect(201);

    const groupId = createRes.body.group.id as number;
    expect(createRes.body.group.cascade_only).toBe(true);

    const vaultKey1 = (createRes.body.keys as Array<{ id: number; is_in_subscriptions: boolean; subscription_label: string }>).find(
      (x) => x.id === k1.id,
    )!;
    expect(vaultKey1.is_in_subscriptions).toBe(false);
    expect(vaultKey1.subscription_label).toBe("Только каскад");

    // 1. В каскаде ключ участвует
    const pool = selectCascadeTrialKeys();
    expect(pool.allSelectedIds).toContain(k1.id);

    // 2. В прямых подписках и Auto-Speed ключа нет
    const effectiveIds = getEffectiveSubscriptionVaultKeys().map((x) => x.id);
    expect(effectiveIds).not.toContain(k1.id);
    expect(effectiveIds).toContain(k2.id);

    const freshK1 = listConfigVaultKeys().find((x) => x.id === k1.id)!;
    expect(isKeyInSubscriptions(freshK1)).toBe(false);

    const fastestPanel = selectFastestVaultKeyForAutoSpeed();
    expect(fastestPanel?.id).not.toBe(k1.id);

    // 3. В каталоге отображения VPN нет vault:<k1.id>
    expect(listGlobalVpnDisplayAvailableKeys()).not.toContain(`vault:${k1.id}`);
    expect(listVpnDisplayAvailableKeysForUser(user)).not.toContain(`vault:${k1.id}`);

    // 4. В VLESS-подписке и Happ JSON нет прямого IP k1 (198.51.100.11), но есть каскад (203.0.113.10) и k2 (198.51.100.12)
    const vlessLinks = subscriptionVlessLinksForUser(user);
    expect(vlessLinks.some((u) => u.includes("198.51.100.11"))).toBe(false);
    expect(vlessLinks.some((u) => u.includes("203.0.113.10"))).toBe(true);
    expect(vlessLinks.some((u) => u.includes("198.51.100.12"))).toBe(true);

    const happ = buildHappJsonSubscriptionBody(user, vlessLinks);
    expect(happ).not.toBeNull();
    expect(happ!.body).not.toContain("198.51.100.11");
    expect(happ!.body).toContain("203.0.113.10");

    // 4b. В GET /api/users (даже при fastest_limit: 0) ключ из cascade_only-группы не учитывается в счётчике конфигов
    await agent.patch("/api/config-vault/settings").send({ fastest_limit: 0 }).expect(200);
    const usersResBefore = await agent.get("/api/users").expect(200);
    const listedBefore = (usersResBefore.body as Array<{ id: number; config_vault_links_count?: number }>).find(
      (u) => u.id === user.id,
    );
    expect(listedBefore).toBeDefined();

    // 5. Выключаем cascade_only через PATCH (в т.ч. строкой "false") — ключ возвращается в прямые подписки и Auto-Speed
    const patchRes = await agent
      .patch(`/api/config-vault/groups/${groupId}`)
      .send({ cascade_only: "false" })
      .expect(200);
    expect(patchRes.body.group.cascade_only).toBe(false);

    expect(getEffectiveSubscriptionVaultKeys().map((x) => x.id)).toContain(k1.id);
    expect(selectFastestVaultKeyForAutoSpeed()?.id).toBe(k1.id);
    expect(listGlobalVpnDisplayAvailableKeys()).toContain(`vault:${k1.id}`);

    const usersResAfter = await agent.get("/api/users").expect(200);
    const listedAfter = (usersResAfter.body as Array<{ id: number; config_vault_links_count?: number }>).find(
      (u) => u.id === user.id,
    );
    expect(listedAfter?.config_vault_links_count).toBe((listedBefore!.config_vault_links_count ?? 0) + 1);
  });
});
