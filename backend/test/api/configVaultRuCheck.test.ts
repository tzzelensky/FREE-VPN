import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultKey,
  getConfigVaultKey,
  getConfigVaultSettings,
  importConfigVaultUrisAsPanel,
  listConfigVaultKeys,
  saveConfigVaultSettings,
  updateConfigVaultKey,
  configVaultLinksForUser,
  applyConfigVaultCheckResult,
} from "../../src/configVaultDb.ts";
import { createUser } from "../../src/db.js";
import {
  runConfigVaultCheckAll,
  runConfigVaultCheckForKey,
  runConfigVaultCheckUnchecked,
} from "../../src/configVaultService.ts";
import * as configVaultViaConfig from "../../src/configVaultViaConfig.ts";

describe("Config Vault RU-SERVER Check and Auto-Removal", () => {
  beforeEach(() => {
    resetTestData();
    // По умолчанию туннель-подтверждение не мешает unit-сценариям reachability
    // (без реального xray / сети). Точечные тесты переопределяют spy.
    vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValue({
      ok: true,
      latencyMs: 42,
      error: null,
      skipped: true,
    });
  });

  it("updates and saves RU-SERVER check settings via PATCH /api/config-vault/settings", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent
      .patch("/api/config-vault/settings")
      .send({
        check_via_ru_server: true,
        ru_server_auto_manage_subs: true,
        ru_server_client_emulation: "incy",
        interval_minutes: 20,
      })
      .expect(200);

    expect(res.body.settings.check_via_ru_server).toBe(true);
    expect(res.body.settings.ru_server_auto_manage_subs).toBe(true);
    expect(res.body.settings.ru_server_client_emulation).toBe("incy");
    expect(res.body.settings.interval_minutes).toBe(20);

    const saved = getConfigVaultSettings();
    expect(saved.check_via_ru_server).toBe(true);
    expect(saved.ru_server_auto_manage_subs).toBe(true);
    expect(saved.ru_server_client_emulation).toBe("incy");
  });

  it("preserves previous name as original_name when key is renamed in panel", () => {
    const randomHost = `203.0.113.15`;
    const uri = `vless://44444444-4444-4444-4444-444444444444@${randomHost}:443?type=tcp&security=reality#InitialName`;
    const key = createConfigVaultKey({
      name: "InitialName",
      raw_uri: uri,
      active: true,
    });

    const updated = updateConfigVaultKey(key.id, {
      name: "🇳🇱 DEMO-VPN",
    });

    expect(updated.name).toBe("🇳🇱 DEMO-VPN");
    expect(updated.original_name).toBe("InitialName");
  });

  it("does not remove keys from subscriptions if RU probe server itself is offline", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
    });

    const randomHost = `203.0.113.16`;
    const uri = `vless://55555555-5555-5555-5555-555555555555@${randomHost}:443?type=tcp&security=reality#Safety-Node`;
    const key = createConfigVaultKey({
      name: "🇳🇱 DEMO-VPN",
      raw_uri: uri,
      active: true,
      added_to_subscriptions: true,
    });

    vi.spyOn(configVaultViaConfig, "createKazanProbeTunnel").mockReturnValue({
      socksHost: "198.51.100.10",
      socksPort: 10855,
      auth: undefined,
      stop: async () => {},
    });

    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      last_error: "РУ-сервер недоступен: connect ECONNREFUSED 198.51.100.10:10855",
      status: "unavailable",
    });

    await runConfigVaultCheckForKey(key.id, "manual");

    const keyAfterCheck = getConfigVaultKey(key.id);
    // Should NOT be purged because RU probe server itself was down, not the foreign node
    expect(keyAfterCheck?.added_to_subscriptions).toBe(true);
    expect(keyAfterCheck?.auto_removed_from_subs).toBeFalsy();

    probeSpy.mockRestore();
  });

  it("imports config URIs and preserves original_name", () => {
    const randomHost = `203.0.113.1`;
    const uri1 = `vless://11111111-1111-1111-1111-111111111111@${randomHost}:443?type=tcp&security=reality#Fast-NL-01`;
    const res = importConfigVaultUrisAsPanel([uri1], {
      names: { [uri1]: "🇳🇱 DEMO-VPN" },
      original_names: { [uri1]: "Fast-NL-01" },
    });

    expect(res.added).toBe(1);
    const keys = listConfigVaultKeys();
    const key = keys.find((k) => k.id === res.key_ids[0]);
    expect(key).toBeDefined();
    expect(key?.name).toBe("🇳🇱 DEMO-VPN");
    expect(key?.original_name).toBe("Fast-NL-01");
  });

  it("removes failing configs from subscriptions when check_via_ru_server is active, and restores on recovery", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
    });

    const randomHost = `203.0.113.2`;
    const uri = `vless://22222222-2222-2222-2222-222222222222@${randomHost}:443?type=tcp&security=reality#Probe-Test`;
    const key = createConfigVaultKey({
      name: "🇳🇱 DEMO-VPN",
      raw_uri: uri,
      active: true,
      added_to_subscriptions: true,
    });

    expect(key.added_to_subscriptions).toBe(true);

    // Mock probeVlessEndpointViaSocks to return unavailable
    vi.spyOn(configVaultViaConfig, "createKazanProbeTunnel").mockReturnValue({
      socksHost: "198.51.100.10",
      socksPort: 10855,
      auth: undefined,
      stop: async () => {},
    });

    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      last_error: "Connection refused via RU probe",
      status: "unavailable",
    });

    // Run check for this key
    await runConfigVaultCheckForKey(key.id, "manual");

    const keyAfterFail = getConfigVaultKey(key.id);
    expect(keyAfterFail?.added_to_subscriptions).toBe(false);
    expect(keyAfterFail?.auto_removed_from_subs).toBe(true);

    // Now mock probeVlessEndpointViaSocks to return available (recovery)
    probeSpy.mockResolvedValueOnce({
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 45,
      min_latency_ms: 40,
      max_latency_ms: 50,
      last_error: null,
      status: "available",
    });

    // Recovery: reachability OK + реальный туннель подтверждает прокси
    vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValueOnce({
      ok: true,
      latencyMs: 48,
      error: null,
      skipped: false,
    });

    await runConfigVaultCheckForKey(key.id, "manual");

    const keyAfterRecovery = getConfigVaultKey(key.id);
    expect(keyAfterRecovery?.added_to_subscriptions).toBe(true);
    expect(keyAfterRecovery?.auto_removed_from_subs).toBe(false);

    probeSpy.mockRestore();
  });

  it("marks key unavailable and removes from subs when tunnel confirm fails (decoy-only Reality)", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
      exclude_unavailable_keys: true,
    });

    const randomHost = `203.0.113.4`;
    const uri = `vless://66666666-6666-6666-6666-666666666666@${randomHost}:443?type=tcp&security=reality&pbk=YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY&sni=yahoo.com&flow=xtls-rprx-vision#Decoy-Only`;
    const key = createConfigVaultKey({
      name: "🇳🇱 DEMO-VPN",
      raw_uri: uri,
      active: true,
      added_to_subscriptions: true,
    });

    vi.spyOn(configVaultViaConfig, "createKazanProbeTunnel").mockReturnValue({
      socksHost: "198.51.100.10",
      socksPort: 10855,
      auth: undefined,
      stop: async () => {},
    });

    vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 30,
      min_latency_ms: 28,
      max_latency_ms: 32,
      last_error: null,
      status: "available",
    });

    vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValue({
      ok: false,
      latencyMs: 120,
      error: "Туннель не установил исходящее соединение",
      skipped: false,
    });

    await runConfigVaultCheckForKey(key.id, "manual");

    const after = getConfigVaultKey(key.id);
    // Мёртвый Reality-ключ: туннель не подтвердился, ключ исключается из подписок
    expect(after?.last_check_status).toBe("unavailable");
    expect(after?.added_to_subscriptions).toBe(false);
    expect(configVaultLinksForUser(createUser("Bob")).some((l) => l.vault_key_id === key.id)).toBe(
      false,
    );
  });

  it("keeps key available if tunnel confirm was skipped (e.g. no local xray)", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
      exclude_unavailable_keys: true,
    });

    const randomHost = `203.0.113.5`;
    const uri = `vless://77777777-7777-7777-7777-777777777777@${randomHost}:443?type=tcp&security=reality&pbk=YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY&sni=yahoo.com&flow=xtls-rprx-vision#Skipped-Confirm`;
    const key = createConfigVaultKey({
      name: "🇫🇮 DEMO-VPN",
      raw_uri: uri,
      active: true,
      added_to_subscriptions: true,
    });

    vi.spyOn(configVaultViaConfig, "createKazanProbeTunnel").mockReturnValue({
      socksHost: "198.51.100.10",
      socksPort: 10855,
      auth: undefined,
      stop: async () => {},
    });

    vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 25,
      min_latency_ms: 25,
      max_latency_ms: 25,
      last_error: null,
      status: "available",
    });

    vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValue({
      ok: true,
      latencyMs: 0,
      error: null,
      skipped: true,
    });

    await runConfigVaultCheckForKey(key.id, "manual");

    const after = getConfigVaultKey(key.id);
    expect(after?.last_check_status).toBe("available");
    expect(after?.added_to_subscriptions).toBe(true);
  });

  it("never exposes config id or original_name to user subscriptions", () => {
    const randomHost = `203.0.113.3`;
    const uri = `vless://33333333-3333-3333-3333-333333333333@${randomHost}:443?type=tcp&security=reality#Provider-Secret-Node`;
    const key = createConfigVaultKey({
      name: "🇳🇱 DEMO-VPN",
      raw_uri: uri,
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(key.id, {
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

    const user = createUser("Alice");
    const userLinks = configVaultLinksForUser(user);
    expect(userLinks.length).toBeGreaterThan(0);

    const userLink = userLinks.find((l) => l.vault_key_id === key.id);
    expect(userLink).toBeDefined();
    // User name must only be the formatted name, without ID or original_name
    expect(userLink?.name).toContain("🇳🇱 DEMO-VPN");
    expect(userLink?.name).not.toContain(`#${key.id}`);
    expect(userLink?.name).not.toContain("Provider-Secret-Node");
    expect(userLink?.uri).not.toContain(`#${key.id}`);
    expect(userLink?.uri).not.toContain("Provider-Secret-Node");
  });

  it("preserves auto_check_enabled, check_via_ru_server, sync_interval_minutes and notification flags across partial PATCH /settings (e.g. cascade save)", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    await agent
      .patch("/api/config-vault/settings")
      .send({
        auto_check_enabled: true,
        interval_minutes: 15,
        sync_interval_minutes: 15,
        check_via_ru_server: true,
        ru_server_auto_manage_subs: true,
        notify_on_unavailable: false,
        notify_on_recovery: false,
        fastest_limit: 25,
      })
      .expect(200);

    // Имитация сохранения только настроек каскада из модалки «Каскад»
    const res = await agent
      .patch("/api/config-vault/settings")
      .send({
        cascade: {
          max_trials: 12,
          auto_entry_enabled: true,
        },
      })
      .expect(200);

    expect(res.body.settings.auto_check_enabled).toBe(true);
    expect(res.body.settings.interval_minutes).toBe(15);
    expect(res.body.settings.sync_interval_minutes).toBe(15);
    expect(res.body.settings.check_via_ru_server).toBe(true);
    expect(res.body.settings.notify_on_unavailable).toBe(false);
    expect(res.body.settings.notify_on_recovery).toBe(false);
    expect(res.body.settings.fastest_limit).toBe(25);
    expect(res.body.settings.cascade.max_trials).toBe(12);
  });

  it("runConfigVaultCheckUnchecked checks only 'never' keys without disturbing already available keys or last_auto_run_at", async () => {
    const fixedAutoAt = "2026-11-25T10:00:00.000Z";
    saveConfigVaultSettings({
      auto_check_enabled: true,
      check_via_ru_server: false,
      last_auto_run_at: fixedAutoAt,
    });

    const alreadyChecked = createConfigVaultKey({
      name: "🇳🇱 Existing",
      raw_uri: "vless://11111111-1111-4111-8111-111111111111@198.51.100.11:443?type=tcp&security=reality#Existing",
      active: true,
      added_to_subscriptions: true,
    });
    applyConfigVaultCheckResult(alreadyChecked.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 50,
      min_latency_ms: 50,
      max_latency_ms: 50,
      error_message: null,
      triggered_by: "auto",
      notification_sent: false,
    });

    const neverKey = createConfigVaultKey({
      name: "🇩🇪 FreshRotated",
      raw_uri: "vless://22222222-2222-4222-8222-222222222222@198.51.100.12:443?type=tcp&security=reality#Fresh",
      active: true,
      added_to_subscriptions: true,
    });

    const geminiMod = await import("../../src/configVaultGeminiChecker.ts");
    vi.spyOn(geminiMod, "checkGeminiAccessForKey").mockResolvedValue(false);
    const checkerMod = await import("../../src/vlessKeyChecker.ts");
    const probeSpy = vi.spyOn(checkerMod, "probeVlessEndpoint").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 35,
      min_latency_ms: 35,
      max_latency_ms: 35,
      last_error: null,
      status: "available",
    });

    const beforeCheckedAt = getConfigVaultKey(alreadyChecked.id)?.last_check_at;
    const expectedNeverIds = new Set(
      listConfigVaultKeys()
        .filter((k) => k.active && k.last_check_status === "never")
        .map((k) => k.id),
    );
    expect(expectedNeverIds.has(neverKey.id)).toBe(true);
    expect(expectedNeverIds.has(alreadyChecked.id)).toBe(false);

    const count = await runConfigVaultCheckUnchecked("auto");
    expect(count).toBe(expectedNeverIds.size);
    expect(probeSpy).toHaveBeenCalledTimes(expectedNeverIds.size);
    expect(getConfigVaultKey(neverKey.id)?.last_check_status).toBe("available");
    expect(getConfigVaultKey(alreadyChecked.id)?.last_check_at).toBe(beforeCheckedAt);
    expect(getConfigVaultSettings().last_auto_run_at).toBe(fixedAutoAt);
  });

  it("drains never-keys added concurrently while runConfigVaultCheckAll is already running", async () => {
    saveConfigVaultSettings({
      auto_check_enabled: true,
      check_via_ru_server: false,
    });
    for (const existing of listConfigVaultKeys()) {
      applyConfigVaultCheckResult(existing.id, {
        status: "available",
        attempts_total: 1,
        attempts_success: 1,
        attempts_failed: 0,
        avg_latency_ms: 40,
        min_latency_ms: 40,
        max_latency_ms: 40,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
    }

    const firstKey = createConfigVaultKey({
      name: "🇳🇱 Concurrent-1",
      raw_uri: "vless://33333333-3333-4333-8333-333333333331@198.51.100.21:443?type=tcp&security=reality#C1",
      active: true,
      added_to_subscriptions: true,
    });

    const geminiMod = await import("../../src/configVaultGeminiChecker.ts");
    vi.spyOn(geminiMod, "checkGeminiAccessForKey").mockResolvedValue(false);
    const checkerMod = await import("../../src/vlessKeyChecker.ts");
    let concurrentAddedKeyId = 0;
    let triggeredFollowup = false;

    vi.spyOn(checkerMod, "probeVlessEndpoint").mockImplementation(async (rawUri) => {
      if (!triggeredFollowup && rawUri.includes("198.51.100.21")) {
        triggeredFollowup = true;
        const added = createConfigVaultKey({
          name: "🇩🇪 Concurrent-2",
          raw_uri: "vless://44444444-4444-4444-8444-444444444442@198.51.100.22:443?type=tcp&security=reality#C2",
          active: true,
          added_to_subscriptions: true,
        });
        concurrentAddedKeyId = added.id;
        // Вызываем во время активного checkAll — должно пометить допроверку.
        const deferred = await runConfigVaultCheckUnchecked("auto");
        expect(deferred).toBe(0);
      }
      return {
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 30,
        min_latency_ms: 30,
        max_latency_ms: 30,
        last_error: null,
        status: "available",
      };
    });

    await runConfigVaultCheckAll("auto");
    expect(concurrentAddedKeyId).toBeGreaterThan(0);
    expect(getConfigVaultKey(firstKey.id)?.last_check_status).toBe("available");
    expect(getConfigVaultKey(concurrentAddedKeyId)?.last_check_status).toBe("available");
  });

  it("preserves available status, latency and +AI badge when RU probe tunnel drops during recheck", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
    });

    const key = createConfigVaultKey({
      name: "🇩🇪 DEMO-VPN +AI",
      raw_uri: "vless://77777777-7777-4777-8777-777777777771@198.51.100.71:443?type=tcp&security=reality#DE-AI",
      active: true,
      added_to_subscriptions: true,
    });
    const { applyConfigVaultCheckResult } = await import("../../src/configVaultDb.ts");
    applyConfigVaultCheckResult(key.id, {
      status: "available",
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 420,
      min_latency_ms: 400,
      max_latency_ms: 440,
      error_message: null,
      triggered_by: "auto",
      notification_sent: false,
      gemini_available: true,
    });

    vi.spyOn(configVaultViaConfig, "createKazanProbeTunnel").mockReturnValue({
      socksHost: "127.0.0.1",
      socksPort: 10855,
      auth: undefined,
      stop: async () => {},
    });
    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      last_error: "РУ-зонд недоступен (connect ECONNREFUSED 127.0.0.1:10855)",
      status: "unavailable",
    });

    await runConfigVaultCheckForKey(key.id, "auto");
    const after = getConfigVaultKey(key.id)!;
    expect(after.last_check_status).toBe("available");
    expect(after.last_check_latency_ms).toBe(420);
    expect(after.gemini_available).toBe(true);
    expect(after.name).toContain("+AI");
    expect(after.added_to_subscriptions).toBe(true);
    probeSpy.mockRestore();
  });

  it("bypasses TCP SOCKS5 pre-check for hysteria2 keys and confirms directly via confirmProxyViaTunnel", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      attempt_timeout_sec: 4,
      ru_server_auto_manage_subs: true,
    });

    const hy2Key = createConfigVaultKey({
      name: "🇳🇱 HY2-Test",
      raw_uri: "hysteria2://testpass@nether.example.com:443?sni=nether.example.com&insecure=1#HY2-Test",
      active: true,
      added_to_subscriptions: false,
    });

    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks");
    const confirmSpy = vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValueOnce({
      ok: true,
      latencyMs: 670,
      error: null,
      skipped: false,
    });

    await runConfigVaultCheckForKey(hy2Key.id, "manual");

    expect(probeSpy).not.toHaveBeenCalled();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]?.[2]).toBeGreaterThanOrEqual(8000);

    const after = getConfigVaultKey(hy2Key.id)!;
    expect(after.last_check_status).toBe("available");
    expect(after.last_check_latency_ms).toBe(670);
    expect(after.added_to_subscriptions).toBe(true);

    probeSpy.mockRestore();
  });

  it("marks hysteria2 key unavailable when confirmProxyViaTunnel is skipped (missing hysteria binary)", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
    });

    const hy2Key = createConfigVaultKey({
      name: "🇳🇱 HY2-NoBin",
      raw_uri: "hysteria2://testpass@nobin.example.com:443?sni=nobin.example.com#HY2-NoBin",
      active: true,
      added_to_subscriptions: false,
    });

    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks");
    vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValueOnce({
      ok: false,
      latencyMs: 0,
      error: "На сервере панели отсутствует бинарь hysteria для проверки Hysteria2",
      skipped: true,
    });

    await runConfigVaultCheckForKey(hy2Key.id, "manual");

    expect(probeSpy).not.toHaveBeenCalled();
    const after = getConfigVaultKey(hy2Key.id)!;
    expect(after.last_check_status).toBe("unavailable");
    expect(after.last_error).toMatch(/hysteria/i);
    expect(after.added_to_subscriptions).toBe(false);

    probeSpy.mockRestore();
  });

  it("marks hysteria2 key unavailable when confirmProxyViaTunnel fails with QUIC timeout", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      ru_server_auto_manage_subs: true,
    });

    const hy2Key = createConfigVaultKey({
      name: "🇳🇱 HY2-Dead",
      raw_uri: "hysteria2://testpass@dead.example.com:443?sni=dead.example.com#HY2-Dead",
      active: true,
      added_to_subscriptions: true,
    });

    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks");
    vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValueOnce({
      ok: false,
      latencyMs: 0,
      error: "timeout: no recent network activity",
      skipped: false,
    });

    await runConfigVaultCheckForKey(hy2Key.id, "manual");

    expect(probeSpy).not.toHaveBeenCalled();
    const after = getConfigVaultKey(hy2Key.id)!;
    expect(after.last_check_status).toBe("unavailable");
    expect(after.last_error).toMatch(/timeout/i);
    expect(after.added_to_subscriptions).toBe(false);

    probeSpy.mockRestore();
  });

  it("passes at least 8000ms timeout to confirmProxyViaTunnel even when attempt_timeout_sec is 4", async () => {
    saveConfigVaultSettings({
      check_via_ru_server: true,
      attempt_timeout_sec: 4,
    });

    const key = createConfigVaultKey({
      name: "🇩🇪 TimeoutFloor",
      raw_uri: "vless://88888888-8888-4888-8888-888888888888@198.51.100.88:443?type=ws&security=tls&alpn=h2&sni=ws.example.com#WS-Timeout",
      active: true,
      added_to_subscriptions: false,
    });

    vi.spyOn(configVaultViaConfig, "createKazanProbeTunnel").mockReturnValue({
      socksHost: "127.0.0.1",
      socksPort: 10855,
      auth: undefined,
      stop: async () => {},
    });
    const probeSpy = vi.spyOn(configVaultViaConfig, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 120,
      min_latency_ms: 100,
      max_latency_ms: 140,
      last_error: null,
      status: "available",
    });
    const confirmSpy = vi.spyOn(configVaultViaConfig, "confirmProxyViaTunnel").mockResolvedValueOnce({
      ok: true,
      latencyMs: 1140,
      error: null,
      skipped: false,
    });

    await runConfigVaultCheckForKey(key.id, "manual");

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]?.[2]).toBe(8000);
    const after = getConfigVaultKey(key.id)!;
    expect(after.last_check_status).toBe("available");
    expect(after.last_check_latency_ms).toBe(1140);

    probeSpy.mockRestore();
  });
});
