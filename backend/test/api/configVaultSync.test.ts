import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultGroup,
  createConfigVaultKey,
  listConfigVaultGroups,
  listConfigVaultKeys,
  getConfigVaultGroup,
  getConfigVaultKey,
  applyConfigVaultCheckResult,
  getConfigVaultSettings,
  saveConfigVaultSettings,
} from "../../src/configVaultDb.ts";
import { runConfigVaultSyncLoopOnce } from "../../src/configVaultSyncLoop.ts";
import {
  createWhitelistVaultGroup,
  createWhitelistVaultKey,
  listWhitelistVaultGroups,
  listWhitelistVaultKeys,
  getWhitelistVaultKey,
  applyWhitelistVaultCheckResult,
} from "../../src/whitelistVaultDb.ts";
import {
  createKazanProbeTunnel,
  startViaConfigTunnel,
  parseIPv6ToBuffer,
  KAZAN_PROBE_SOCKS_HOST,
  KAZAN_PROBE_SOCKS_PORT,
  KAZAN_PROBE_USER,
  KAZAN_PROBE_PASS,
} from "../../src/configVaultViaConfig.ts";
import {
  syncConfigVaultGroupFromUrl,
  syncWhitelistVaultGroupFromUrl,
  isRetryableFetchError,
  subscriptionUrlCandidates,
} from "../../src/configVaultSubscriptionImport.ts";
import { mapNetworkError } from "../../src/vault/subscriptionParsing.ts";
import { getPanelSettings, savePanelSettings, setPanelBotToken } from "../../src/panelSettings.ts";
import { sendTelegramHtml } from "../../src/telegram/api.js";
import { getPanelSettings, savePanelSettings, setPanelBotToken } from "../../src/panelSettings.ts";
import { sendTelegramHtml } from "../../src/telegram/api.js";

describe("Kazan Probe Tunnel Configuration", () => {
  it("provides SOCKS5 probe tunnel from env (TEST-NET)", () => {
    process.env.KAZAN_PROBE_HOST = "198.51.100.10";
    process.env.KAZAN_PROBE_PORT = "10855";
    process.env.KAZAN_PROBE_USER = "probeuser";
    process.env.KAZAN_PROBE_PASS = "test-probe-pass";
    const tunnel = createKazanProbeTunnel();
    expect(tunnel.socksHost).toBe("198.51.100.10");
    expect(tunnel.socksPort).toBe(10855);
    expect(tunnel.auth?.user).toBe("probeuser");
    expect(tunnel.auth?.pass).toBe("test-probe-pass");
  });

  it("falls back to Kazan probe tunnel when via node is unreachable", async () => {
    process.env.KAZAN_PROBE_HOST = "198.51.100.10";
    process.env.KAZAN_PROBE_PORT = "10855";
    process.env.KAZAN_PROBE_USER = "probeuser";
    process.env.KAZAN_PROBE_PASS = "test-probe-pass";
    // 192.0.2.1 is TEST-NET-1 (non-routable/timeout)
    const dummyViaUri = "vless://11111111-1111-1111-1111-111111111111@192.0.2.1:443?type=tcp&security=reality#Unreachable";
    const tunnel = await startViaConfigTunnel(dummyViaUri);
    expect(tunnel.socksHost).toBe("198.51.100.10");
    expect(tunnel.socksPort).toBe(10855);
    expect(tunnel.auth?.user).toBe("probeuser");
    await tunnel.stop();
  });

  it("identifies geo-blocking and network errors (403, 502, timeout, etc.) as retryable", () => {
    expect(isRetryableFetchError(new Error("Сервер подписки ответил 403"))).toBe(true);
    expect(isRetryableFetchError(new Error("Сервер подписки ответил 401"))).toBe(true);
    expect(isRetryableFetchError(new Error("Сервер подписки ответил 429"))).toBe(true);
    expect(isRetryableFetchError(new Error("Сервер подписки ответил 502"))).toBe(true);
    expect(isRetryableFetchError(new Error("Сервер подписки ответил 503"))).toBe(true);
    expect(isRetryableFetchError(new Error("Таймаут загрузки ссылки"))).toBe(true);
    expect(isRetryableFetchError(new Error("Forbidden"))).toBe(true);
  });

  it("does not inject hardcoded madvpn/sub-ru mirrors on URL candidates or timeout errors", () => {
    expect(subscriptionUrlCandidates("https://sub.provider-c.example/abc")).toEqual(["https://sub.provider-c.example/abc"]);
    expect(subscriptionUrlCandidates("https://sub-ru.provider-d.example/abc")).toEqual(["https://sub-ru.provider-d.example/abc"]);
    const timeoutErr = mapNetworkError(new Error("The operation was aborted due to timeout"));
    expect(timeoutErr.message).toMatch(/таймаут/i);
    expect(timeoutErr.message).not.toMatch(/madvpn|sub-ru|зеркал/i);
  });
});

describe("Config Vault & Whitelist Sync and Transfer", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("creates config vault group with source_url and saves sync status", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const testUri1 = "vless://11111111-1111-1111-1111-111111111111@198.51.100.1:443?type=tcp&security=reality#Test1";
    const testUri2 = "vless://22222222-2222-2222-2222-222222222222@198.51.100.2:443?type=tcp&security=reality#Test2";

    const confirmRes = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [testUri1, testUri2],
        create_group: true,
        group_name: "SubGroup1",
        source_url: "https://example.com/sub.txt",
      })
      .expect(200);

    expect(confirmRes.body.added).toBe(2);
    expect(confirmRes.body.group).toBeDefined();
    expect(confirmRes.body.group.name).toBe("SubGroup1");
    expect(confirmRes.body.group.source_url).toBe("https://example.com/sub.txt");

    const groups = listConfigVaultGroups();
    const found = groups.find((g) => g.name === "SubGroup1");
    expect(found).toBeDefined();
    expect(found?.source_url).toBe("https://example.com/sub.txt");
  });

  it("handles preview check endpoint with empty or invalid uris gracefully", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent
      .post("/api/config-vault/check-preview-keys")
      .send({ uris: [] })
      .expect(200);

    expect(res.body.results).toEqual({});
  });

  it("syncs group diff correctly: adds new, updates changed, ignores duplicate", async () => {
    // Mock global fetch to return fresh subscription content
    const originalFetch = globalThis.fetch;
    const uriOld = "vless://55555555-5555-5555-5555-555555555555@198.51.100.5:443?type=tcp&security=reality#OldNode";
    const uriUpdated = "vless://55555555-5555-5555-5555-555555555555@198.51.100.5:443?type=tcp&security=reality&sni=new.example.com#UpdatedNode";
    const uriBrandNew = "vless://66666666-6666-6666-6666-666666666666@198.51.100.6:443?type=tcp&security=reality#BrandNewNode";

    const subContent = `${uriUpdated}\n${uriBrandNew}`;

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => subContent,
    } as any);

    try {
      // Create initial key and group
      const kOld = createConfigVaultKey({
        name: "OldNode",
        raw_uri: uriOld,
      });

      const group = createConfigVaultGroup("AutoSyncGroup", [kOld.id], "https://sub.provider.com/vless");
      expect(group.source_url).toBe("https://sub.provider.com/vless");

      // Trigger sync
      const syncResult = await syncConfigVaultGroupFromUrl(group.id);
      expect(syncResult.added).toBe(1); // uriBrandNew
      expect(syncResult.updated).toBe(1); // uriUpdated modified existing kOld
      expect(syncResult.total).toBe(2);
      expect(syncResult.changed).toBe(true);

      // Verify DB state
      const updatedKeys = listConfigVaultKeys();
      const brandNew = updatedKeys.find((k) => k.raw_uri.includes("66666666"));
      expect(brandNew).toBeDefined();
      expect(brandNew?.group_id).toBe(group.id);

      const modifiedKey = updatedKeys.find((k) => k.id === kOld.id);
      expect(modifiedKey?.raw_uri).toContain("new.example.com");
      // Ротация параметров (sni) при совпадении uuid/адреса/порта: статус проверки
      // сброшен в «never» — иначе протухший «available» уехал бы в подписки.
      expect(modifiedKey?.last_check_status).toBe("never");

      const refreshedGroup = getConfigVaultGroup(group.id);
      expect(refreshedGroup?.last_sync_status).toBe("ok");
      expect(refreshedGroup?.last_synced_at).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("resets stale «available» when provider rotates connection params (config + whitelist)", async () => {
    const originalFetch = globalThis.fetch;
    const uriOld =
      "vless://55555555-5555-5555-5555-555555555555@198.51.100.7:443" +
      "?type=tcp&security=reality&sni=old.example.com&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA#RotNode";
    const uriRotated =
      "vless://55555555-5555-5555-5555-555555555555@198.51.100.7:443" +
      "?type=tcp&security=reality&sni=rotated.example.com&pbk=BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB#RotNode";

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => `${uriRotated}\n`,
    } as any);

    try {
      // Config Vault: ключ был «available» и в подписках → синк с ротацией → «never»
      const k = createConfigVaultKey({ name: "RotNode", raw_uri: uriOld, added_to_subscriptions: true });
      applyConfigVaultCheckResult(k.id, {
        status: "available",
        attempts_total: 1,
        attempts_success: 1,
        attempts_failed: 0,
        avg_latency_ms: 10,
        min_latency_ms: 10,
        max_latency_ms: 10,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
        auto_manage_subs: false,
      });
      expect(getConfigVaultKey(k.id)?.last_check_status).toBe("available");

      const group = createConfigVaultGroup("RotGroup", [k.id], "https://sub.provider.com/rot");
      await syncConfigVaultGroupFromUrl(group.id);

      const after = getConfigVaultKey(k.id);
      expect(after?.raw_uri).toContain("rotated.example.com");
      expect(after?.last_check_status).toBe("never");

      // Whitelist Vault: то же самое
      const w = createWhitelistVaultKey({ name: "WRot", raw_uri: uriOld });
      applyWhitelistVaultCheckResult(w.id, {
        status: "available",
        attempts_total: 1,
        attempts_success: 1,
        attempts_failed: 0,
        avg_latency_ms: 10,
        min_latency_ms: 10,
        max_latency_ms: 10,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      expect(getWhitelistVaultKey(w.id)?.last_check_status).toBe("available");

      const wGroup = createWhitelistVaultGroup("WRotGroup", [w.id], "https://sub.provider.com/wrot");
      await syncWhitelistVaultGroupFromUrl(wGroup.id);

      const wAfter = getWhitelistVaultKey(w.id);
      expect(wAfter?.raw_uri).toContain("rotated.example.com");
      expect(wAfter?.last_check_status).toBe("never");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("handles sync errors cleanly and records last_sync_status = fail", async () => {
    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network timeout connecting to subscription provider"));

    try {
      const group = createConfigVaultGroup("FailingGroup", [], "https://unreachable.link/sub");
      await expect(syncConfigVaultGroupFromUrl(group.id)).rejects.toThrow();

      const refreshedGroup = getConfigVaultGroup(group.id);
      expect(refreshedGroup?.last_sync_status).toBe("fail");
      expect(refreshedGroup?.last_sync_error).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("notifies admins on first sync fail, stays quiet on repeat fail, notifies on recovery", async () => {
    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const settings = getPanelSettings();
    savePanelSettings({
      ...settings,
      telegram: { ...settings.telegram, adminIds: [999000111] },
    });
    setPanelBotToken("123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11");
    vi.mocked(sendTelegramHtml).mockClear();

    const originalFetch = globalThis.fetch;
    const okUri = "vless://aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee@198.51.100.77:443?type=tcp&security=reality#RecoverNode";
    const failMsgs = () =>
      vi.mocked(sendTelegramHtml).mock.calls.filter(([, t]) => String(t).includes("Подписка перестала обновляться"));
    const recoverMsgs = () =>
      vi.mocked(sendTelegramHtml).mock.calls.filter(([, t]) => String(t).includes("Подписка снова обновляется"));

    try {
      const group = createConfigVaultGroup("NotifySyncGroup", [], "https://provider.example/sub");

      // 1) First fail → Telegram alert
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Сервер подписки ответил 403"));
      await expect(syncConfigVaultGroupFromUrl(group.id)).rejects.toThrow();
      expect(getConfigVaultGroup(group.id)?.last_sync_status).toBe("fail");
      expect(failMsgs().length).toBe(1);
      expect(String(failMsgs()[0][1])).toContain("NotifySyncGroup");
      expect(String(failMsgs()[0][1])).toContain("Config Vault");

      // 2) Repeat fail → no spam
      vi.mocked(sendTelegramHtml).mockClear();
      await expect(syncConfigVaultGroupFromUrl(group.id)).rejects.toThrow();
      expect(failMsgs().length).toBe(0);
      expect(recoverMsgs().length).toBe(0);

      // 3) Recovery → Telegram alert
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => okUri,
      } as any);
      vi.mocked(sendTelegramHtml).mockClear();
      const res = await syncConfigVaultGroupFromUrl(group.id);
      expect(res.added).toBe(1);
      expect(getConfigVaultGroup(group.id)?.last_sync_status).toBe("ok");
      expect(recoverMsgs().length).toBe(1);
      expect(String(recoverMsgs()[0][1])).toContain("NotifySyncGroup");
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("does not create group when create_group is false even if source_url is passed", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const uriNoGroup = "vless://aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@198.51.100.10:443?type=tcp&security=reality#NoGroupNode";
    const res = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [uriNoGroup],
        create_group: false,
        source_url: "https://example.com/sub.txt",
      })
      .expect(200);

    expect(res.body.added).toBe(1);
    expect(res.body.group).toBeNull();

    const keys = listConfigVaultKeys();
    const found = keys.find((k) => k.raw_uri.includes("aaaaaaaa"));
    expect(found).toBeDefined();
    expect(found?.group_id).toBeNull();
  });

  it("supports importing config vault keys with custom edited names", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const testUri1 = "vless://dddddddd-dddd-dddd-dddd-dddddddddddd@198.51.100.20:443?type=tcp&security=reality#DefaultName1";
    const testUri2 = "vless://eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee@198.51.100.21:443?type=tcp&security=reality#DefaultName2";

    const res = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [testUri1, testUri2],
        names: {
          [testUri1]: "🇩🇪 Custom Fast Node",
        },
        items: [
          { uri: testUri2, name: "🇳🇱 Custom Euro Node" },
        ],
      })
      .expect(200);

    expect(res.body.added).toBe(2);

    const keys = listConfigVaultKeys();
    const key1 = keys.find((k) => k.raw_uri.includes("dddddddd"));
    const key2 = keys.find((k) => k.raw_uri.includes("eeeeeeee"));

    expect(key1).toBeDefined();
    expect(key1?.name).toBe("🇩🇪 Custom Fast Node");

    expect(key2).toBeDefined();
    expect(key2?.name).toBe("🇳🇱 Custom Euro Node");
  });

  it("correctly parses IPv6 addresses into 16-byte buffers and rejects invalid strings", () => {
    const loopback = parseIPv6ToBuffer("::1");
    expect(loopback).toBeInstanceOf(Buffer);
    expect(loopback?.length).toBe(16);
    expect(loopback?.[15]).toBe(1);

    const full = parseIPv6ToBuffer("2001:db8::1");
    expect(full).toBeInstanceOf(Buffer);
    expect(full?.length).toBe(16);
    expect(full?.readUInt16BE(0)).toBe(0x2001);
    expect(full?.readUInt16BE(2)).toBe(0x0db8);
    expect(full?.readUInt16BE(14)).toBe(1);

    const bracketed = parseIPv6ToBuffer("[2001:db8::2]");
    expect(bracketed).toBeInstanceOf(Buffer);
    expect(bracketed?.readUInt16BE(14)).toBe(2);

    expect(parseIPv6ToBuffer("not-an-ip")).toBeNull();
    expect(parseIPv6ToBuffer("192.168.1.1")).toBeNull();
  });

  it("preserves custom edited key names and updates existing keys on import-from-url confirm", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const uri1 = "vless://aaaaaaaa-1111-2222-3333-444444444444@198.51.100.31:443?type=tcp&security=reality#NL-Server";
    const uri2 = "vless://bbbbbbbb-1111-2222-3333-444444444444@198.51.100.32:443?type=tcp&security=reality#DE-Server";

    // First import with custom names
    const res1 = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [uri1, uri2],
        names: {
          [uri1]: "Мой Сервер Нидерланды",
          [uri2]: "Мой Сервер Германия",
        },
        create_group: true,
        group_name: "Тестовая группа",
      });

    if (res1.status !== 200) {
      console.log("FAIL RES1:", res1.status, res1.body);
    }
    expect(res1.status).toBe(200);

    expect(res1.body.added).toBe(2);
    const keys1 = listConfigVaultKeys();
    const k1 = keys1.find((k) => k.raw_uri.includes("198.51.100.31"));
    const k2 = keys1.find((k) => k.raw_uri.includes("198.51.100.32"));
    expect(k1?.name).toBe("Мой Сервер Нидерланды");
    expect(k2?.name).toBe("Мой Сервер Германия");

    // Second import: re-importing the same key (duplicate) with an updated custom name
    const res2 = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [uri1],
        names: {
          [uri1]: "Переименованный Сервер 1",
        },
      })
      .expect(200);

    expect(res2.body.skipped_duplicates).toBe(1);
    const keys2 = listConfigVaultKeys();
    const k1Updated = keys2.find((k) => k.raw_uri.includes("198.51.100.31"));
    expect(k1Updated?.name).toBe("Переименованный Сервер 1");
  });

  it("returns check_all_running flag in Config Vault overview", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent.get("/api/config-vault").expect(200);
    expect(res.body).toHaveProperty("check_all_running");
    expect(typeof res.body.check_all_running).toBe("boolean");
  });

  it("strictly preserves user-given custom key names during Config Vault group sync diff", async () => {
    const originalFetch = globalThis.fetch;
    const uri1 = "vless://11111111-aaaa-bbbb-cccc-111111111111@198.51.100.41:443?type=tcp&security=reality#RemoteRemark1";
    const uri2 = "vless://22222222-aaaa-bbbb-cccc-222222222222@198.51.100.42:443?type=tcp&security=reality#RemoteRemark2";
    const uri3New = "vless://33333333-aaaa-bbbb-cccc-333333333333@198.51.100.43:443?type=tcp&security=reality#BrandNewRemote3";

    // Subscription returns new connection parameters for key 1 and 2, plus brand new key 3
    const uri1Updated = "vless://11111111-aaaa-bbbb-cccc-111111111111@198.51.100.41:443?type=tcp&security=reality&sni=new-sni.com#ChangedRemoteRemark1";
    const uri2Updated = "vless://22222222-aaaa-bbbb-cccc-222222222222@198.51.100.42:443?type=tcp&security=reality&sni=new-sni2.com#ChangedRemoteRemark2";

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => `${uri1Updated}\n${uri2Updated}\n${uri3New}`,
    } as any);

    try {
      const k1 = createConfigVaultKey({
        name: "Германия (Для нейросетей)",
        raw_uri: uri1,
      });
      const k2 = createConfigVaultKey({
        name: "Болгария",
        raw_uri: uri2,
      });

      const group = createConfigVaultGroup("CustomNamedGroup", [k1.id, k2.id], "https://feed.provider.com/sub");

      const res = await syncConfigVaultGroupFromUrl(group.id);
      expect(res.added).toBe(1);
      expect(res.updated).toBe(2);

      const all = listConfigVaultKeys();
      const updatedK1 = all.find((k) => k.id === k1.id);
      const updatedK2 = all.find((k) => k.id === k2.id);
      const addedK3 = all.find((k) => k.raw_uri.includes("198.51.100.43"));

      // Custom names MUST be strictly preserved
      expect(updatedK1?.name).toBe("Германия (Для нейросетей)");
      expect(updatedK2?.name).toBe("Болгария");
      // Connection parameters updated
      expect(updatedK1?.raw_uri).toContain("new-sni.com");
      expect(updatedK2?.raw_uri).toContain("new-sni2.com");
      // Brand new key: no flag → 🇪🇺 VPN + in all subscriptions
      expect(addedK3?.name).toBe("🇪🇺 VPN");
      expect(addedK3?.added_to_subscriptions).toBe(true);
      expect(addedK3?.subscription_mode).toBe("all");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("prunes group keys missing from upstream and returns deleted count", async () => {
    const originalFetch = globalThis.fetch;
    const uriA = "vless://aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@198.51.100.61:443?type=tcp&security=reality#NodeA";
    const uriB = "vless://bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb@198.51.100.62:443?type=tcp&security=reality#NodeB";
    const uriC = "vless://cccccccc-cccc-cccc-cccc-cccccccccccc@198.51.100.63:443?type=tcp&security=reality#NodeC";

    try {
      const kA = createConfigVaultKey({ name: "Ru_A", raw_uri: uriA });
      const kB = createConfigVaultKey({ name: "Ru_B", raw_uri: uriB });
      const group = createConfigVaultGroup("PruneGroup", [kA.id, kB.id], "https://provider.example/prune");

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => `${uriA}\n${uriC}`,
      } as any);

      const res = await syncConfigVaultGroupFromUrl(group.id);
      expect(res.deleted).toBeGreaterThanOrEqual(1);
      expect(res.total).toBe(2);
      expect(res.changed).toBe(true);

      const all = listConfigVaultKeys().filter((k) => k.group_id === group.id);
      expect(all).toHaveLength(2);
      expect(all.find((k) => k.id === kA.id)?.name).toBe("Ru_A");
      expect(all.find((k) => k.id === kB.id)).toBeUndefined();
      const addedC = all.find((k) => k.raw_uri.includes("198.51.100.63"));
      expect(addedC).toBeDefined();
      expect(addedC?.name).toContain("🇪🇺");
      expect(addedC?.added_to_subscriptions).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("new sync nodes without flag get EU DEMO-VPN name and join all subscriptions", async () => {
    const originalFetch = globalThis.fetch;
    const uri = "vless://dddddddd-dddd-dddd-dddd-dddddddddddd@198.51.100.71:443?type=tcp&security=reality#PlainUpstream";
    const uriFlag = "vless://eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee@198.51.100.72:443?type=tcp&security=reality#%F0%9F%87%BA%F0%9F%87%B8%20USA";

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => `${uri}\n${uriFlag}`,
    } as any);

    try {
      const group = createConfigVaultGroup("EuFlagGroup", [], "https://provider.example/eu");
      const res = await syncConfigVaultGroupFromUrl(group.id);
      expect(res.added).toBe(2);

      const all = listConfigVaultKeys().filter((k) => k.group_id === group.id);
      const plain = all.find((k) => k.raw_uri.includes("198.51.100.71"));
      const flagged = all.find((k) => k.raw_uri.includes("198.51.100.72"));
      expect(plain?.name).toBe("🇪🇺 VPN");
      expect(plain?.added_to_subscriptions).toBe(true);
      expect(plain?.subscription_mode).toBe("all");
      expect(flagged?.name).toBe("🇺🇸 VPN");
      expect(flagged?.added_to_subscriptions).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("strictly preserves user-given custom key names during Whitelist Vault group sync diff", async () => {
    const originalFetch = globalThis.fetch;
    const uri1 = "vless://44444444-aaaa-bbbb-cccc-444444444444@198.51.100.51:443?type=tcp&security=reality#WLRemoteRemark1";
    const uri2 = "vless://55555555-aaaa-bbbb-cccc-555555555555@198.51.100.52:443?type=tcp&security=reality#WLRemoteRemark2";
    const uri3New = "vless://66666666-aaaa-bbbb-cccc-666666666666@198.51.100.53:443?type=tcp&security=reality#WLBrandNewRemote3";

    const uri1Updated = "vless://44444444-aaaa-bbbb-cccc-444444444444@198.51.100.51:443?type=tcp&security=reality&sni=wl-sni.com#WLChangedRemote1";
    const uri2Updated = "vless://55555555-aaaa-bbbb-cccc-555555555555@198.51.100.52:443?type=tcp&security=reality&sni=wl-sni2.com#WLChangedRemote2";

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => `${uri1Updated}\n${uri2Updated}\n${uri3New}`,
    } as any);

    try {
      const k1 = createWhitelistVaultKey({
        name: "Швеция (Для игр) · proxy",
        raw_uri: uri1,
      });
      const k2 = createWhitelistVaultKey({
        name: "Германия (Для игр) · proxy",
        raw_uri: uri2,
      });

      const group = createWhitelistVaultGroup("WLCustomNamedGroup", [k1.id, k2.id], "https://feed.provider.com/wl");

      const res = await syncWhitelistVaultGroupFromUrl(group.id);
      expect(res.added).toBe(1);
      expect(res.updated).toBe(2);

      const all = listWhitelistVaultKeys();
      const updatedK1 = all.find((k) => k.id === k1.id);
      const updatedK2 = all.find((k) => k.id === k2.id);
      const addedK3 = all.find((k) => k.raw_uri.includes("198.51.100.53"));

      // Custom names MUST be strictly preserved
      expect(updatedK1?.name).toBe("Швеция (Для игр) · proxy");
      expect(updatedK2?.name).toBe("Германия (Для игр) · proxy");
      // Connection parameters updated
      expect(updatedK1?.raw_uri).toContain("wl-sni.com");
      expect(updatedK2?.raw_uri).toContain("wl-sni2.com");
      // Brand new key receives remark from URL
      expect(addedK3?.name).toBe("WLBrandNewRemote3");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("handles nodes sharing the same IP:port:uuid with different security/transport without collisions during sync", async () => {
    const originalFetch = globalThis.fetch;
    const commonUuid = "11111111-2222-4333-8444-555555555555";

    // 1. Germany Games (TLS on 443)
    const uriDeGames = `vless://${commonUuid}@de1.provider-e.example:443?encryption=none&type=tcp&security=tls&sni=game-de.provider-e.example#ScroogeDeGames`;
    // 2. Germany Main (Reality on 443, same host & uuid!)
    const uriDeMain = `vless://${commonUuid}@de1.provider-e.example:443?encryption=none&type=tcp&security=reality&flow=xtls-rprx-vision&sni=de.nalkonici.com&pbk=FBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQ#ScroogeDeMain`;
    // 3. Sweden Games (TLS on 443)
    const uriSeGames = `vless://${commonUuid}@se2.provider-e.example:443?encryption=none&type=tcp&security=tls&sni=game-se.provider-e.example#ScroogeSeGames`;
    // 4. Sweden Main (Reality on 443, same host & uuid!)
    const uriSeMain = `vless://${commonUuid}@se2.provider-e.example:443?encryption=none&type=tcp&security=reality&flow=xtls-rprx-vision&sni=se2.provider-e.example&pbk=FRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRU#ScroogeSeMain`;
    // 5. Germany AI (port 8445)
    const uriDeAi = `vless://${commonUuid}@de1.provider-e.example:8445?encryption=none&type=tcp&security=reality&sni=de.nalkonici.com#ScroogeDeAi`;

    // Updated subscription returns new remarks from remote provider
    const uriDeGamesUpdated = `vless://${commonUuid}@de1.provider-e.example:443?encryption=none&type=tcp&security=tls&sni=game-de.provider-e.example#ProviderRemark1`;
    const uriDeMainUpdated = `vless://${commonUuid}@de1.provider-e.example:443?encryption=none&type=tcp&security=reality&flow=xtls-rprx-vision&sni=de.nalkonici.com&pbk=FBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQ#ProviderRemark2`;
    const uriSeGamesUpdated = `vless://${commonUuid}@se2.provider-e.example:443?encryption=none&type=tcp&security=tls&sni=game-se.provider-e.example#ProviderRemark3`;
    const uriSeMainUpdated = `vless://${commonUuid}@se2.provider-e.example:443?encryption=none&type=tcp&security=reality&flow=xtls-rprx-vision&sni=se2.provider-e.example&pbk=FRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRU#ProviderRemark4`;
    const uriDeAiUpdated = `vless://${commonUuid}@de1.provider-e.example:8445?encryption=none&type=tcp&security=reality&sni=de.nalkonici.com#ProviderRemark5`;

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => [uriDeGamesUpdated, uriDeMainUpdated, uriSeGamesUpdated, uriSeMainUpdated, uriDeAiUpdated].join("\n"),
    } as any);

    try {
      const k1 = createConfigVaultKey({ name: "Германия (Для игр) · proxy", raw_uri: uriDeGames });
      const k2 = createConfigVaultKey({ name: "Германия", raw_uri: uriDeMain });
      const k3 = createConfigVaultKey({ name: "Швеция (Для игр) · proxy", raw_uri: uriSeGames });
      const k4 = createConfigVaultKey({ name: "Швеция", raw_uri: uriSeMain });
      const k5 = createConfigVaultKey({ name: "Германия (Для нейросетей)", raw_uri: uriDeAi });

      const group = createConfigVaultGroup("ExampleGroup", [k1.id, k2.id, k3.id, k4.id, k5.id], "https://sub.provider-e.example/feed");

      await syncConfigVaultGroupFromUrl(group.id);

      const all = listConfigVaultKeys();
      expect(all.find((k) => k.id === k1.id)?.name).toBe("Германия (Для игр) · proxy");
      expect(all.find((k) => k.id === k2.id)?.name).toBe("Германия");
      expect(all.find((k) => k.id === k3.id)?.name).toBe("Швеция (Для игр) · proxy");
      expect(all.find((k) => k.id === k4.id)?.name).toBe("Швеция");
      expect(all.find((k) => k.id === k5.id)?.name).toBe("Германия (Для нейросетей)");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("supports configurable sync_interval_minutes via API and respects it in sync loop", async () => {
    const originalFetch = globalThis.fetch;
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    // 1. Check default value
    const initialSettings = getConfigVaultSettings();
    expect(initialSettings.sync_interval_minutes).toBe(120);

    // 2. PATCH settings via API
    const patchRes = await agent
      .patch("/api/config-vault/settings")
      .send({ sync_interval_minutes: 30 })
      .expect(200);

    expect(patchRes.body.settings.sync_interval_minutes).toBe(30);
    expect(getConfigVaultSettings().sync_interval_minutes).toBe(30);

    // 3. Create group with source_url and last_synced_at = 45 minutes ago
    const dummyKey = createConfigVaultKey({
      name: "SyncIntervalKey",
      raw_uri: "vless://11111111-1111-1111-1111-111111111111@198.51.100.99:443?type=tcp#Test",
    });
    const group = createConfigVaultGroup("SyncIntervalGroup", [dummyKey.id], "https://example.com/sub_interval.txt");

    let fetchCount = 0;
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      fetchCount++;
      return {
        ok: true,
        status: 200,
        text: async () => dummyKey.raw_uri,
      } as any;
    });

    try {
      // Set last_synced_at to 45 mins ago
      const fortyFiveMinsAgo = new Date(Date.now() - 45 * 60 * 1000).toISOString();
      const dbGroup = getConfigVaultGroup(group.id);
      if (dbGroup) {
        dbGroup.last_synced_at = fortyFiveMinsAgo;
      }

      // With sync_interval_minutes = 30, 45 mins ago >= 30 mins -> MUST sync
      await runConfigVaultSyncLoopOnce();
      expect(fetchCount).toBe(1);

      // Reset fetch count
      fetchCount = 0;

      // Now set interval to 120 minutes (2 hours)
      saveConfigVaultSettings({ sync_interval_minutes: 120 });
      const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const dbGroupAfter = getConfigVaultGroup(group.id);
      if (dbGroupAfter) {
        dbGroupAfter.last_synced_at = tenMinsAgo;
      }

      // With sync_interval_minutes = 120, 10 mins ago < 120 mins -> MUST NOT sync
      await runConfigVaultSyncLoopOnce();
      expect(fetchCount).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});


