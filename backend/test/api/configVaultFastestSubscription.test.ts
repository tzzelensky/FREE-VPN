import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultKey,
  deleteConfigVaultKey,
  getConfigVaultKey,
  listConfigVaultKeys,
  getConfigVaultSettings,
  saveConfigVaultSettings,
  configVaultLinksForUser,
  configVaultLinksCountForUser,
  applyConfigVaultCheckResult,
  configVaultStats,
  isKeyInSubscriptions,
} from "../../src/configVaultDb.ts";
import { DEFAULT_CONFIG_VAULT_SETTINGS } from "../../src/configVaultTypes.ts";
import { createServer, createUser, updateServer, updateUserRow, type UserRow } from "../../src/db.js";
import { subscriptionVlessLinksForUser } from "../../src/subscriptionLinks.ts";
import { buildHappJsonSubscriptionBody } from "../../src/happSubscriptionJson.ts";
import { resolveVpnDisplayEntryOrderForUser } from "../../src/vpnDisplayCatalog.ts";

describe("Config Vault Fastest Subscription Delivery", () => {
  let user: UserRow;

  beforeEach(() => {
    resetTestData();
    for (const k of listConfigVaultKeys()) {
      deleteConfigVaultKey(k.id);
    }
    saveConfigVaultSettings({ ...DEFAULT_CONFIG_VAULT_SETTINGS });
    user = createUser({
      name: "FixtureMember",
      tg_id: "81000042",
      subscription_server_ids: [],
    });
  });

  it("returns default fastest settings and updates them via PATCH /api/config-vault/settings", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const getRes = await agent.get("/api/config-vault/settings").expect(200);
    expect(getRes.body.settings.fastest_mode_enabled).toBe(true);
    expect(getRes.body.settings.fastest_limit).toBe(0);
    expect(getRes.body.settings.auto_hunt_below_fastest_limit).toBe(false);
    expect(getRes.body.settings.exclude_unavailable_keys).toBe(true);
    expect(getRes.body.settings.max_latency_filter_ms).toBeNull();

    const patchRes = await agent
      .patch("/api/config-vault/settings")
      .send({
        fastest_mode_enabled: true,
        fastest_limit: 40,
        auto_hunt_below_fastest_limit: true,
        exclude_unavailable_keys: true,
        max_latency_filter_ms: 1200,
      })
      .expect(200);

    expect(patchRes.body.settings.fastest_limit).toBe(40);
    expect(patchRes.body.settings.auto_hunt_below_fastest_limit).toBe(true);
    expect(patchRes.body.settings.max_latency_filter_ms).toBe(1200);

    const saved = getConfigVaultSettings();
    expect(saved.fastest_mode_enabled).toBe(true);
    expect(saved.fastest_limit).toBe(40);
    expect(saved.auto_hunt_below_fastest_limit).toBe(true);
    expect(saved.exclude_unavailable_keys).toBe(true);
    expect(saved.max_latency_filter_ms).toBe(1200);
  });

  it("ranks and delivers vault keys sorted by lowest latency first", () => {
    // Key A: 320 ms
    const keyA = createConfigVaultKey({
      name: "Slow Node",
      raw_uri: "vless://aaaa-aaaa-aaaa-aaaa@1.1.1.1:443?type=tcp&security=reality#SlowNode",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(keyA.id, {
      status: "available",
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 320,
      min_latency_ms: 300,
      max_latency_ms: 340,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    // Key B: 45 ms (Fastest)
    const keyB = createConfigVaultKey({
      name: "Fast Node",
      raw_uri: "vless://bbbb-bbbb-bbbb-bbbb@2.2.2.2:443?type=tcp&security=reality#FastNode",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(keyB.id, {
      status: "available",
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 45,
      min_latency_ms: 40,
      max_latency_ms: 50,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    // Key C: 150 ms (Medium)
    const keyC = createConfigVaultKey({
      name: "Medium Node",
      raw_uri: "vless://cccc-cccc-cccc-cccc@3.3.3.3:443?type=tcp&security=reality#MediumNode",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(keyC.id, {
      status: "available",
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 150,
      min_latency_ms: 140,
      max_latency_ms: 160,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const links = configVaultLinksForUser(user);
    expect(links.map((l) => l.vault_key_id)).toEqual([keyB.id, keyC.id, keyA.id]);
    expect(configVaultLinksCountForUser(user)).toBe(3);

    // Check vless subscription text
    const vlessLines = subscriptionVlessLinksForUser(user);
    expect(vlessLines[0]).toContain("2.2.2.2:443"); // Key B (45ms)
    expect(vlessLines[1]).toContain("3.3.3.3:443"); // Key C (150ms)
    expect(vlessLines[2]).toContain("1.1.1.1:443"); // Key A (320ms)

    // Check Happ JSON body
    const happResult = buildHappJsonSubscriptionBody(user, vlessLines);
    expect(happResult).not.toBeNull();
    const happJson = JSON.parse(happResult!.body) as Array<{
      outbounds: Array<{
        settings: {
          vnext: Array<{ address: string }>;
        };
      }>;
    }>;
    expect(happJson).toHaveLength(3);
    expect(happJson[0]?.outbounds[0]?.settings.vnext[0]?.address).toBe("2.2.2.2");
    expect(happJson[1]?.outbounds[0]?.settings.vnext[0]?.address).toBe("3.3.3.3");
    expect(happJson[2]?.outbounds[0]?.settings.vnext[0]?.address).toBe("1.1.1.1");
  });

  it("excludes unavailable keys when exclude_unavailable_keys is enabled", () => {
    const keyOk = createConfigVaultKey({
      name: "Working Node",
      raw_uri: "vless://1111-1111-1111-1111@10.0.0.1:443?type=tcp&security=reality#WorkingNode",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(keyOk.id, {
      status: "available",
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 80,
      min_latency_ms: 80,
      max_latency_ms: 80,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const keyDead = createConfigVaultKey({
      name: "Broken Node",
      raw_uri: "vless://2222-2222-2222-2222@10.0.0.2:443?type=tcp&security=reality#BrokenNode",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(keyDead.id, {
      status: "unavailable",
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      error_message: "Connection timed out",
      triggered_by: "manual",
      notification_sent: false,
    });

    // By default exclude_unavailable_keys is true
    const links = configVaultLinksForUser(user);
    expect(links.map((l) => l.vault_key_id)).toEqual([keyOk.id]);
    expect(configVaultLinksCountForUser(user)).toBe(1);

    // If exclude_unavailable_keys is set to false, it includes dead node at the end
    saveConfigVaultSettings({ exclude_unavailable_keys: false });
    const linksWithDead = configVaultLinksForUser(user);
    expect(linksWithDead.map((l) => l.vault_key_id)).toEqual([keyOk.id, keyDead.id]);
  });

  it("limits number of configs when fastest_limit > 0", () => {
    const ids: number[] = [];
    for (let i = 1; i <= 5; i++) {
      const k = createConfigVaultKey({
        name: `Node ${i}`,
        raw_uri: `vless://0000-0000-0000-000${i}@10.0.0.${i}:443?type=tcp&security=reality#Node${i}`,
        active: true,
        added_to_subscriptions: true,
      });
      applyConfigVaultCheckResult(k.id, {
        status: "available",
        attempts_total: 1,
        attempts_success: 1,
        attempts_failed: 0,
        avg_latency_ms: i * 50, // 50, 100, 150, 200, 250
        min_latency_ms: i * 50,
        max_latency_ms: i * 50,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      ids.push(k.id);
    }

    // Limit to 1 (only the single fastest node)
    saveConfigVaultSettings({ fastest_limit: 1 });
    const singleFastest = configVaultLinksForUser(user);
    expect(singleFastest).toHaveLength(1);
    expect(singleFastest[0]?.vault_key_id).toBe(ids[0]);

    // Limit to top 2
    saveConfigVaultSettings({ fastest_limit: 2 });
    const topTwo = configVaultLinksForUser(user);
    expect(topTwo.map((l) => l.vault_key_id)).toEqual([ids[0], ids[1]]);

    // Limit 0 = all
    saveConfigVaultSettings({ fastest_limit: 0 });
    expect(configVaultLinksForUser(user)).toHaveLength(5);
  });

  it("filters out nodes exceeding max_latency_filter_ms", () => {
    const kFast = createConfigVaultKey({
      name: "Fast",
      raw_uri: "vless://aaaa-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#Fast",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kFast.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 120,
      min_latency_ms: 120,
      max_latency_ms: 120,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const kSlow = createConfigVaultKey({
      name: "Slow",
      raw_uri: "vless://aaaa-0000-0000-0002@10.0.0.2:443?type=tcp&security=reality#Slow",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kSlow.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 950,
      min_latency_ms: 950,
      max_latency_ms: 950,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    saveConfigVaultSettings({ max_latency_filter_ms: 500 });
    const links = configVaultLinksForUser(user);
    expect(links.map((l) => l.vault_key_id)).toEqual([kFast.id]);
  });

  it("re-orders vault entries in resolveVpnDisplayEntryOrderForUser according to speed", () => {
    const kSlow = createConfigVaultKey({
      name: "Slow",
      raw_uri: "vless://1111-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#Slow",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kSlow.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 600,
      min_latency_ms: 600,
      max_latency_ms: 600,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const kFast = createConfigVaultKey({
      name: "Fast",
      raw_uri: "vless://2222-0000-0000-0002@10.0.0.2:443?type=tcp&security=reality#Fast",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kFast.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 70,
      min_latency_ms: 70,
      max_latency_ms: 70,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    // Custom order was saved with slow before fast:
    user.subscription_entry_order = [`vault:${kSlow.id}`, `vault:${kFast.id}`];

    const resolved = resolveVpnDisplayEntryOrderForUser(user);
    // Fastest should take the first slot!
    expect(resolved).toEqual([`vault:${kFast.id}`, `vault:${kSlow.id}`]);
  });

  it("excludes untested keys ('never') by default, but preserves them behind verified fast keys when exclude_unavailable_keys is false", () => {
    const kFast = createConfigVaultKey({
      name: "Verified Fast",
      raw_uri: "vless://1111-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#Fast",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kFast.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 90,
      min_latency_ms: 90,
      max_latency_ms: 90,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const kNew = createConfigVaultKey({
      name: "Brand New Unchecked",
      raw_uri: "vless://2222-0000-0000-0002@10.0.0.2:443?type=tcp&security=reality#New",
      active: true,
      added_to_subscriptions: true,
    });
    // kNew has last_check_status === "never"

    // По умолчанию exclude_unavailable_keys === true: непроверенные ключи исключаются из раздачи
    const linksDefault = configVaultLinksForUser(user);
    expect(linksDefault.map((l) => l.vault_key_id)).toEqual([kFast.id]);

    // При выключенном exclude_unavailable_keys непроверенные ключи сохраняются в хвосте за быстрыми
    saveConfigVaultSettings({
      ...DEFAULT_CONFIG_VAULT_SETTINGS,
      exclude_unavailable_keys: false,
      fastest_mode_enabled: true,
    });
    const linksWithUntested = configVaultLinksForUser(user);
    expect(linksWithUntested.map((l) => l.vault_key_id)).toEqual([kFast.id, kNew.id]);
  });

  it("handles all keys unavailable safely without crashing", () => {
    const kDead1 = createConfigVaultKey({
      name: "Dead 1",
      raw_uri: "vless://1111-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#Dead1",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kDead1.id, {
      status: "unavailable",
      attempts_total: 1,
      attempts_success: 0,
      attempts_failed: 1,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      error_message: "timeout",
      triggered_by: "manual",
      notification_sent: false,
    });

    const links = configVaultLinksForUser(user);
    expect(links).toEqual([]);
    expect(configVaultLinksCountForUser(user)).toBe(0);
    expect(subscriptionVlessLinksForUser(user)).toEqual([]);
  });

  it("reverts to standard order and disables filtering when fastest_mode_enabled is false", () => {
    const kSlow = createConfigVaultKey({
      name: "Slow",
      raw_uri: "vless://1111-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#Slow",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kSlow.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 999,
      min_latency_ms: 999,
      max_latency_ms: 999,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const kFast = createConfigVaultKey({
      name: "Fast",
      raw_uri: "vless://2222-0000-0000-0002@10.0.0.2:443?type=tcp&security=reality#Fast",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kFast.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 50,
      min_latency_ms: 50,
      max_latency_ms: 50,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    saveConfigVaultSettings({ fastest_mode_enabled: false });
    const links = configVaultLinksForUser(user);
    // Standard listConfigVaultKeys order is id desc (kFast.id, kSlow.id)
    expect(links.map((l) => l.vault_key_id)).toEqual([kFast.id, kSlow.id]);
  });

  it("excludes unstable nodes from user subscription delivery", () => {
    // Unstable node with very low latency
    const kUnstable = createConfigVaultKey({
      name: "Unstable Low Ping",
      raw_uri: "vless://1111-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#Unstable",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kUnstable.id, {
      status: "unstable",
      attempts_total: 2,
      attempts_success: 1,
      attempts_failed: 1,
      avg_latency_ms: 30,
      min_latency_ms: 30,
      max_latency_ms: 30,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    // Available node with slightly higher latency
    const kAvailable = createConfigVaultKey({
      name: "Available Higher Ping",
      raw_uri: "vless://2222-0000-0000-0002@10.0.0.2:443?type=tcp&security=reality#Available",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kAvailable.id, {
      status: "available",
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 80,
      min_latency_ms: 80,
      max_latency_ms: 80,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const links = configVaultLinksForUser(user);
    // Unstable node must be excluded, only available node returned
    expect(links.map((l) => l.vault_key_id)).toEqual([kAvailable.id]);
  });

  it("handles avg_latency_ms when last_check_latency_ms is null for sorting and filtering", () => {
    // Key A: avg_latency_ms 60ms, last_check_latency_ms null
    const keyA = createConfigVaultKey({
      name: "Avg Only Fast",
      raw_uri: "vless://aaaa-1111-aaaa-1111@10.0.0.1:443?type=tcp&security=reality#AvgFast",
      active: true,
      added_to_subscriptions: true,
    });
    // Manually set avg_latency_ms directly
    applyConfigVaultCheckResult(keyA.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 60,
      min_latency_ms: 60,
      max_latency_ms: 60,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    // Key B: avg_latency_ms 300ms, last_check_latency_ms null
    const keyB = createConfigVaultKey({
      name: "Avg Only Slow",
      raw_uri: "vless://bbbb-2222-bbbb-2222@10.0.0.2:443?type=tcp&security=reality#AvgSlow",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(keyB.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 300,
      min_latency_ms: 300,
      max_latency_ms: 300,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const links = configVaultLinksForUser(user);
    expect(links.map((l) => l.vault_key_id)).toEqual([keyA.id, keyB.id]);

    // Max latency filter should also catch avg_latency_ms
    saveConfigVaultSettings({ max_latency_filter_ms: 100 });
    const filtered = configVaultLinksForUser(user);
    expect(filtered.map((l) => l.vault_key_id)).toEqual([keyA.id]);
  });

  it("preserves vault slot position at top of subscription when fastest key changes", () => {
    // Server 1
    const keySlow = createConfigVaultKey({
      name: "Old Slower Vault Node",
      raw_uri: "vless://1111-0000-0000-0001@10.0.0.1:443?type=tcp&security=reality#OldVault",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(keySlow.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 400,
      min_latency_ms: 400,
      max_latency_ms: 400,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const keyFast = createConfigVaultKey({
      name: "New Fastest Vault Node",
      raw_uri: "vless://2222-0000-0000-0002@10.0.0.2:443?type=tcp&security=reality#FastVault",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(keyFast.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 35,
      min_latency_ms: 35,
      max_latency_ms: 35,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    // Fastest limit = 1: only keyFast is available
    saveConfigVaultSettings({ fastest_limit: 1 });

    // User previously configured custom order where a vault node was at the top before server:
    user.subscription_entry_order = [`vault:${keySlow.id}`, "extra:custom-1"];
    user.extra_vless_links = [
      { id: "custom-1", uri: "vless://abcd@server.com:443#CustomServer", label: "CustomServer" },
    ];

    const resolved = resolveVpnDisplayEntryOrderForUser(user);
    // The vault slot at index 0 must be occupied by the fastest vault key (keyFast)!
    expect(resolved[0]).toBe(`vault:${keyFast.id}`);
    expect(resolved[1]).toBe("extra:custom-1");
  });

  it("normalizes and preserves base fastest settings when partial settings saved", () => {
    saveConfigVaultSettings({
      fastest_mode_enabled: true,
      fastest_limit: 5,
      max_latency_filter_ms: 1500,
    });

    // Saving partial update should NOT erase fastest_limit or max_latency_filter_ms
    saveConfigVaultSettings({ notify_on_fail: true });

    const current = getConfigVaultSettings();
    expect(current.fastest_limit).toBe(5);
    expect(current.max_latency_filter_ms).toBe(1500);
  });

  it("always places +AI servers first by default in subscription and entry order", () => {
    // Node 1: Fast non-AI node (30ms latency)
    const kFastNonAi = createConfigVaultKey({
      name: "Fast Non-AI",
      raw_uri: "vless://aaaa-1111@10.0.0.1:443?type=tcp#FastNonAi",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kFastNonAi.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 30,
      min_latency_ms: 30,
      max_latency_ms: 30,
      gemini_available: false,
    });

    // Node 2: Slower +AI node (120ms latency)
    const kAiSlow = createConfigVaultKey({
      name: "AI Node",
      raw_uri: "vless://bbbb-2222@10.0.0.2:443?type=tcp#AiNode",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kAiSlow.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 120,
      min_latency_ms: 120,
      max_latency_ms: 120,
      gemini_available: true,
    });

    // Node 3: Another +AI node with name containing +AI
    const kAiFast = createConfigVaultKey({
      name: "Super AI +AI",
      raw_uri: "vless://cccc-3333@10.0.0.3:443?type=tcp#SuperAi",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kAiFast.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 50,
      min_latency_ms: 50,
      max_latency_ms: 50,
      gemini_available: true,
    });

    const links = configVaultLinksForUser(user);
    // +AI nodes must come first, sorted by latency (50ms then 120ms), then non-AI (30ms)
    expect(links[0].vault_key_id).toBe(kAiFast.id);
    expect(links[1].vault_key_id).toBe(kAiSlow.id);
    expect(links[2].vault_key_id).toBe(kFastNonAi.id);

    const resolvedOrder = resolveVpnDisplayEntryOrderForUser(user);
    // In resolved entry order, +AI vault entries must be at the top
    expect(resolvedOrder[0]).toBe(`vault:${kAiFast.id}`);
    expect(resolvedOrder[1]).toBe(`vault:${kAiSlow.id}`);
    expect(resolvedOrder[2]).toBe(`vault:${kFastNonAi.id}`);
  });

  it("in_subscriptions stat and is_in_subscriptions flag only count available keys", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    // 1. Available node with added_to_subscriptions = true
    const kAvailable = createConfigVaultKey({
      name: "Node Available",
      raw_uri: "vless://aaaa-1111@10.0.0.1:443?type=tcp#Available",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kAvailable.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 100,
      min_latency_ms: 100,
      max_latency_ms: 100,
    });

    // 2. Unavailable node with added_to_subscriptions = true
    const kUnavailable = createConfigVaultKey({
      name: "Node Unavailable",
      raw_uri: "vless://bbbb-2222@10.0.0.2:443?type=tcp#Unavailable",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(kUnavailable.id, {
      status: "unavailable",
      attempts_total: 1,
      attempts_success: 0,
      attempts_failed: 1,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
    });

    // 3. Never checked node with added_to_subscriptions = true
    const kNever = createConfigVaultKey({
      name: "Node Never Checked",
      raw_uri: "vless://cccc-3333@10.0.0.3:443?type=tcp#Never",
      active: true,
      added_to_subscriptions: true,
    });

    // 4. Available node with added_to_subscriptions = false
    const kStoreOnly = createConfigVaultKey({
      name: "Node Store Only",
      raw_uri: "vless://dddd-4444@10.0.0.4:443?type=tcp#StoreOnly",
      active: true,
      added_to_subscriptions: false,
    });
    applyConfigVaultCheckResult(kStoreOnly.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 80,
      min_latency_ms: 80,
      max_latency_ms: 80,
    });

    const stats = configVaultStats();
    expect(stats.total).toBe(4);
    expect(stats.available).toBe(2);
    expect(stats.unavailable).toBe(1);
    expect(stats.never).toBe(1);
    // ONLY kAvailable is in subscriptions! (unavailable, never, and store-only are not in subscriptions)
    expect(stats.in_subscriptions).toBe(1);

    expect(isKeyInSubscriptions(getConfigVaultKey(kAvailable.id)!)).toBe(true);
    expect(isKeyInSubscriptions(getConfigVaultKey(kUnavailable.id)!)).toBe(false);
    expect(isKeyInSubscriptions(getConfigVaultKey(kNever.id)!)).toBe(false);
    expect(isKeyInSubscriptions(getConfigVaultKey(kStoreOnly.id)!)).toBe(false);

    // Verify API returns overview with accurate in_subscriptions and is_in_subscriptions flags
    const res = await agent.get("/api/config-vault/").expect(200);
    expect(res.body.stats.in_subscriptions).toBe(1);
    expect(res.body.stats.available).toBe(2);

    const keysMap = new Map(res.body.keys.map((k: { id: number }) => [k.id, k]));
    expect((keysMap.get(kAvailable.id) as any).is_in_subscriptions).toBe(true);
    expect((keysMap.get(kUnavailable.id) as any).is_in_subscriptions).toBe(false);
    expect((keysMap.get(kNever.id) as any).is_in_subscriptions).toBe(false);
    expect((keysMap.get(kStoreOnly.id) as any).is_in_subscriptions).toBe(false);
  });

  it("limits in_subscriptions count and marks overflow keys as reserve when fastest_limit is set", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    saveConfigVaultSettings({
      fastest_mode_enabled: true,
      fastest_limit: 2,
      exclude_unavailable_keys: true,
      max_latency_filter_ms: null,
    });

    // Create 4 available keys with different latencies: 50ms, 100ms, 150ms, 200ms
    const k1 = createConfigVaultKey({
      name: "Server 50ms",
      raw_uri: "vless://k1@1.1.1.1:443?type=tcp#k1",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(k1.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 50,
      min_latency_ms: 50,
      max_latency_ms: 50,
    });

    const k2 = createConfigVaultKey({
      name: "Server 100ms",
      raw_uri: "vless://k2@2.2.2.2:443?type=tcp#k2",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(k2.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 100,
      min_latency_ms: 100,
      max_latency_ms: 100,
    });

    const k3 = createConfigVaultKey({
      name: "Server 150ms",
      raw_uri: "vless://k3@3.3.3.3:443?type=tcp#k3",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(k3.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 150,
      min_latency_ms: 150,
      max_latency_ms: 150,
    });

    const k4 = createConfigVaultKey({
      name: "Server 200ms",
      raw_uri: "vless://k4@4.4.4.4:443?type=tcp#k4",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(k4.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 200,
      min_latency_ms: 200,
      max_latency_ms: 200,
    });

    const stats = configVaultStats();
    expect(stats.total).toBe(4);
    expect(stats.available).toBe(4);
    // Since fastest_limit = 2, in_subscriptions should strictly be 2!
    expect(stats.in_subscriptions).toBe(2);

    expect(isKeyInSubscriptions(getConfigVaultKey(k1.id)!)).toBe(true);
    expect(isKeyInSubscriptions(getConfigVaultKey(k2.id)!)).toBe(true);
    expect(isKeyInSubscriptions(getConfigVaultKey(k3.id)!)).toBe(false);
    expect(isKeyInSubscriptions(getConfigVaultKey(k4.id)!)).toBe(false);

    // Check API response
    const res = await agent.get("/api/config-vault/").expect(200);
    expect(res.body.stats.in_subscriptions).toBe(2);
    expect(res.body.stats.available).toBe(4);

    const keysMap = new Map(res.body.keys.map((k: { id: number }) => [k.id, k]));
    const item1 = keysMap.get(k1.id) as any;
    const item2 = keysMap.get(k2.id) as any;
    const item3 = keysMap.get(k3.id) as any;
    const item4 = keysMap.get(k4.id) as any;

    expect(item1.is_in_subscriptions).toBe(true);
    expect(item1.subscription_label).toBe("Всем подпискам");

    expect(item2.is_in_subscriptions).toBe(true);
    expect(item2.subscription_label).toBe("Всем подпискам");

    expect(item3.is_in_subscriptions).toBe(false);
    expect(item3.subscription_label).toBe("В резерве (лимит)");

    expect(item4.is_in_subscriptions).toBe(false);
    expect(item4.subscription_label).toBe("В резерве (лимит)");
  });

  it("always pins panel-added servers before vault configs even when vault has +AI keys", () => {
    const srvId = createServer({
      name: "Panel NL",
      country_code: "NL",
      country_flag: "🇳🇱",
      host: "198.51.100.10",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "",
      vless_port: 443,
      vless_uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      xray_config_path: null,
      sub_port: 443,
      sub_network: "tcp",
      sub_security: "reality",
      sub_type: "",
      sub_host: "",
      sub_path: "",
      sub_sni: "www.example.com",
      sub_fp: "chrome",
      sub_alpn: "",
      sub_allow_insecure: 0,
      sub_reality_pbk: "Z84J2IelR9ch3k8VtlVhhs5ycBUlXA7wHBWcBrjqnAw",
      sub_reality_sid: "6ba85179e30d4fc2",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });
    updateServer(srvId, { vless_deployed: 1, vless_in_subscriptions: 1 });

    const kAi = createConfigVaultKey({
      name: "Vault +AI Fast",
      raw_uri: "vless://ai@10.0.0.9:443?type=tcp#VaultAi",
      active: true,
      added_to_subscriptions: true,
      subscription_mode: "all",
    });
    applyConfigVaultCheckResult(kAi.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 15,
      min_latency_ms: 15,
      max_latency_ms: 15,
      gemini_available: true,
    });

    const userWithServer = updateUserRow(user.id, {
      subscription_server_ids: [srvId],
      subscription_entry_order: [`vault:${kAi.id}`, `vless:${srvId}`],
    })!;

    const resolved = resolveVpnDisplayEntryOrderForUser(userWithServer);
    expect(resolved[0]).toBe(`vless:${srvId}`);
    expect(resolved[1]).toBe(`vault:${kAi.id}`);
  });
});
