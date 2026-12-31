import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  applyConfigVaultCheckResult,
  buildAutoSpeedSubscriptionLinkForUser,
  createConfigVaultKey,
  deleteConfigVaultKey,
  getConfigVaultKey,
  getConfigVaultSettings,
  listConfigVaultKeys,
  saveConfigVaultSettings,
  selectFastestVaultKeyForAutoSpeed,
} from "../../src/configVaultDb.ts";
import { DEFAULT_CONFIG_VAULT_SETTINGS } from "../../src/configVaultTypes.ts";
import { createServer, createUser, getUser, updateServer, type UserRow } from "../../src/db.js";
import { subscriptionVlessLinksForUser } from "../../src/subscriptionLinks.ts";
import { buildHappJsonSubscriptionBody } from "../../src/happSubscriptionJson.ts";
import {
  buildVpnDisplayCatalogItems,
  resolveVpnDisplayEntryOrderForUser,
} from "../../src/vpnDisplayCatalog.ts";
import {
  getAutoSpeedStatusSummary,
  runConfigVaultCheckAll,
  runAutoSpeedRuProbe,
} from "../../src/configVaultService.ts";
import { runConfigVaultAutoCheckOnce } from "../../src/configVaultAutoCheck.ts";

function makeVlessUri(host: string, port: number, uuid: string, name: string): string {
  return `vless://${uuid}@${host}:${port}?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome&pbk=pubKeyTest123&sid=aabbccdd&type=tcp&flow=xtls-rprx-vision#${encodeURIComponent(name)}`;
}

function markAvailable(keyId: number, latencyMs: number | null, geminiAvailable = false): void {
  applyConfigVaultCheckResult(keyId, {
    status: "available",
    attempts_total: 2,
    attempts_success: 2,
    attempts_failed: 0,
    avg_latency_ms: latencyMs,
    min_latency_ms: latencyMs,
    max_latency_ms: latencyMs,
    error_message: null,
    gemini_available: geminiAvailable,
    triggered_by: "manual",
    notification_sent: false,
  });
}

describe("Auto Fastest Config (🇪🇺 ⚡ AUTO-SPEED)", () => {
  let user: UserRow;
  const savedKazanHost = process.env.KAZAN_PROBE_HOST;
  const savedKazanPort = process.env.KAZAN_PROBE_PORT;

  beforeEach(() => {
    resetTestData();
    for (const k of listConfigVaultKeys()) {
      deleteConfigVaultKey(k.id);
    }
    saveConfigVaultSettings({ ...DEFAULT_CONFIG_VAULT_SETTINGS });
    user = createUser({
      name: "SpeedUser",
      tg_id: "77889900",
      subscription_server_ids: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (savedKazanHost === undefined) delete process.env.KAZAN_PROBE_HOST;
    else process.env.KAZAN_PROBE_HOST = savedKazanHost;
    if (savedKazanPort === undefined) delete process.env.KAZAN_PROBE_PORT;
    else process.env.KAZAN_PROBE_PORT = savedKazanPort;
  });

  it("defaults auto_fastest_enabled to false and preserves it across partial PATCH", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const getRes = await agent.get("/api/config-vault/settings").expect(200);
    expect(getRes.body.settings.auto_fastest_enabled).toBe(false);
    expect(getRes.body.auto_speed_status).toMatchObject({
      enabled: false,
      key_id: null,
    });

    const patchEnable = await agent
      .patch("/api/config-vault/settings")
      .send({ auto_fastest_enabled: true })
      .expect(200);
    expect(patchEnable.body.settings.auto_fastest_enabled).toBe(true);
    expect(getConfigVaultSettings().auto_fastest_enabled).toBe(true);

    // Частичный PATCH без auto_fastest_enabled не должен сбрасывать флаг
    const patchOther = await agent
      .patch("/api/config-vault/settings")
      .send({ fastest_limit: 7 })
      .expect(200);
    expect(patchOther.body.settings.auto_fastest_enabled).toBe(true);
    expect(patchOther.body.settings.fastest_limit).toBe(7);
  });

  it("requires auth for POST /api/config-vault/auto-speed/probe and starts probe when authenticated", async () => {
    const app = getTestApp();
    await request(app).post("/api/config-vault/auto-speed/probe").expect(401);

    const agent = await loginAsAdmin(app);
    const res = await agent.post("/api/config-vault/auto-speed/probe").expect(200);
    expect(res.body.ok).toBe(true);
    expect(typeof res.body.started).toBe("boolean");
  });

  it("picks the fastest non-RU available key (even faster than slower +AI), skips unavailable/WL, and switches dynamically", () => {
    const kRuFast = createConfigVaultKey({
      name: "🇷🇺 RU Node",
      raw_uri: makeVlessUri("198.51.100.1", 443, "11111111-1111-4111-8111-111111111111", "🇷🇺 RU Node"),
      added_to_subscriptions: true,
    });
    const kAiSlow = createConfigVaultKey({
      name: "🇺🇸 AI Slow +AI",
      raw_uri: makeVlessUri("198.51.100.2", 443, "22222222-2222-4222-8222-222222222222", "🇺🇸 AI Slow +AI"),
      added_to_subscriptions: true,
    });
    const kDeFast = createConfigVaultKey({
      name: "🇩🇪 DE Fast",
      raw_uri: makeVlessUri("198.51.100.3", 443, "33333333-3333-4333-8333-333333333333", "🇩🇪 DE Fast"),
      added_to_subscriptions: true,
    });
    const kNlMedium = createConfigVaultKey({
      name: "🇳🇱 NL Medium",
      raw_uri: makeVlessUri("198.51.100.4", 443, "44444444-4444-4444-8444-444444444444", "🇳🇱 NL Medium"),
      added_to_subscriptions: true,
    });
    const kWl = createConfigVaultKey({
      name: "🇫🇮 WL UltraFast",
      raw_uri: makeVlessUri("198.51.100.5", 443, "55555555-5555-4555-8555-555555555555", "🇫🇮 WL UltraFast"),
      added_to_subscriptions: true,
      whitelist_only: true,
    });

    markAvailable(kRuFast.id, 12);
    markAvailable(kAiSlow.id, 190, true);
    markAvailable(kDeFast.id, 42);
    markAvailable(kNlMedium.id, 78);
    markAvailable(kWl.id, 5);

    const settings = saveConfigVaultSettings({ auto_fastest_enabled: true });
    const picked1 = selectFastestVaultKeyForAutoSpeed(listConfigVaultKeys(), settings, user);
    expect(picked1?.id).toBe(kDeFast.id);

    const link = buildAutoSpeedSubscriptionLinkForUser(user, settings);
    expect(link).not.toBeNull();
    expect(link!.vault_key_id).toBe(kDeFast.id);
    expect(link!.name).toBe("🇪🇺 ⚡ AUTO-SPEED · SpeedUser");
    expect(decodeURIComponent(link!.uri)).toContain("🇪🇺 ⚡ AUTO-SPEED · SpeedUser");

    // Если DE Fast стал медленнее (или недоступен), автоматически переключается на NL Medium
    applyConfigVaultCheckResult(kDeFast.id, {
      status: "unavailable",
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      error_message: "timeout",
      triggered_by: "auto",
      notification_sent: false,
    });

    const picked2 = selectFastestVaultKeyForAutoSpeed(listConfigVaultKeys(), settings, user);
    expect(picked2?.id).toBe(kNlMedium.id);
    const link2 = buildAutoSpeedSubscriptionLinkForUser(user, settings);
    expect(link2?.vault_key_id).toBe(kNlMedium.id);
  });

  it("places 🇪🇺 ⚡ AUTO-SPEED 2nd in VpnDisplay, VLESS subscription, and Happ JSON without duplicating the underlying vault key", () => {
    const srv1 = createServer({
      name: "🇳🇱 Panel One",
      host: "198.51.100.51",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "enc",
      vless_port: 443,
      vless_uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });
    const srv2 = createServer({
      name: "🇩🇪 Panel Two",
      host: "198.51.100.52",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "enc",
      vless_port: 443,
      vless_uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });
    updateServer(srv1, {
      sub_security: "reality",
      sub_reality_pbk: "panelPbk1",
      sub_reality_sid: "1122",
      sub_sni: "www.microsoft.com",
    });
    updateServer(srv2, {
      sub_security: "reality",
      sub_reality_pbk: "panelPbk2",
      sub_reality_sid: "3344",
      sub_sni: "www.microsoft.com",
    });

    const kFast = createConfigVaultKey({
      name: "🇫🇮 Fastest Trial",
      raw_uri: makeVlessUri("198.51.100.71", 443, "66666666-6666-4666-8666-666666666666", "🇫🇮 Fastest Trial"),
      added_to_subscriptions: true,
    });
    const kSecond = createConfigVaultKey({
      name: "🇸🇪 Second Trial",
      raw_uri: makeVlessUri("198.51.100.72", 443, "77777777-7777-4777-8777-777777777777", "🇸🇪 Second Trial"),
      added_to_subscriptions: true,
    });
    markAvailable(kFast.id, 35);
    markAvailable(kSecond.id, 110);

    const assignedUser = createUser({
      name: "SubOrderUser",
      tg_id: "11223344",
      subscription_server_ids: [srv1, srv2],
    });
    const freshUser = getUser(assignedUser.id)!;

    // 1. При выключенном свитче поведение прежнее — AUTO-SPEED отсутствует
    const offOrder = resolveVpnDisplayEntryOrderForUser(freshUser);
    expect(offOrder).toEqual([`vless:${srv1}`, `vless:${srv2}`, `vault:${kFast.id}`, `vault:${kSecond.id}`]);

    // 2. При включённом свитче 🇪🇺 ⚡ AUTO-SPEED становится строго вторым в списке (индекс 1), без дубля kFast в vault:*
    saveConfigVaultSettings({ auto_fastest_enabled: true });
    const onOrder = resolveVpnDisplayEntryOrderForUser(freshUser);
    expect(onOrder).toEqual([`vless:${srv1}`, "auto_speed:auto", `vless:${srv2}`, `vault:${kSecond.id}`]);

    const catalog = buildVpnDisplayCatalogItems(onOrder, { user: freshUser });
    expect(catalog[1]).toMatchObject({
      key: "auto_speed:auto",
      kind: "auto_speed",
      title: "🇪🇺 ⚡ AUTO-SPEED",
      badge: "AUTO-SPEED",
    });

    const links = subscriptionVlessLinksForUser(freshUser);
    expect(links.length).toBe(4);
    expect(links[0]).toContain("198.51.100.51:443");
    expect(links[1]).toContain("198.51.100.71:443");
    expect(decodeURIComponent(links[1]!)).toBe("vless://66666666-6666-4666-8666-666666666666@198.51.100.71:443?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome&pbk=pubKeyTest123&sid=aabbccdd&type=tcp&flow=xtls-rprx-vision#🇪🇺 ⚡ AUTO-SPEED · SubOrderUser");
    expect(links[2]).toContain("198.51.100.52:443");
    expect(links[3]).toContain("198.51.100.72:443");
    // 198.51.100.71 не дублируется
    expect(links.filter((u) => u.includes("198.51.100.71:443")).length).toBe(1);

    const happ = buildHappJsonSubscriptionBody(freshUser, links);
    expect(happ).not.toBeNull();
    const profiles = JSON.parse(happ!.body) as Array<{ remarks?: string }>;
    expect(profiles.length).toBe(4);
    expect(profiles[1]?.remarks).toBe("🇪🇺 ⚡ AUTO-SPEED · SubOrderUser");
    expect(profiles.filter((p) => p.remarks?.includes("AUTO-SPEED")).length).toBe(1);

    // 3. Если включён каскад (KK-Auto #1) и НЕ строгий режим (hide_direct_vault_keys: false), AUTO-SPEED остаётся #2
    saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.99",
        auto_port: 8442,
        main_port: 8443,
        ai_port: 8444,
        reality_public_key: "cascadePubKeyXYZ",
        reality_short_id: "abcd1234",
        hide_direct_vault_keys: false,
        auto_entry_enabled: true,
      },
    });
    const cascadeOrder = resolveVpnDisplayEntryOrderForUser(freshUser);
    expect(cascadeOrder.slice(0, 3)).toEqual(["cascade:auto", "auto_speed:auto", `vless:${srv1}`]);
    const cascadeLinks = subscriptionVlessLinksForUser(freshUser);
    expect(decodeURIComponent(cascadeLinks[0]!)).toContain("🇪🇺 ⚡ KK-Auto");
    expect(decodeURIComponent(cascadeLinks[1]!)).toContain("🇪🇺 ⚡ AUTO-SPEED");

    // 4. В строгом режиме каскада (hide_direct_vault_keys: true) прямой AUTO-SPEED скрывается (анти-утечка мимо РУ-моста)
    saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.99",
        auto_port: 8442,
        main_port: 8443,
        ai_port: 8444,
        reality_public_key: "cascadePubKeyXYZ",
        reality_short_id: "abcd1234",
        hide_direct_vault_keys: true,
        auto_entry_enabled: true,
      },
    });
    const strictLinks = subscriptionVlessLinksForUser(freshUser).map((u) => decodeURIComponent(u));
    expect(strictLinks[0]).toContain("🇪🇺 ⚡ KK-Auto");
    expect(strictLinks.some((u) => u.includes("AUTO-SPEED"))).toBe(false);
  });

  it("routes checks through RU Kazan SOCKS5 tunnel when auto_fastest_enabled is true even with check_via_ru_server false", async () => {
    process.env.KAZAN_PROBE_HOST = "127.0.0.1";
    process.env.KAZAN_PROBE_PORT = "10855";

    const k1 = createConfigVaultKey({
      name: "🇩🇪 ProbeKey1",
      raw_uri: makeVlessUri("198.51.100.91", 443, "88888888-8888-4888-8888-888888888888", "🇩🇪 ProbeKey1"),
      added_to_subscriptions: true,
    });

    saveConfigVaultSettings({
      auto_check_enabled: false,
      check_via_ru_server: false,
      auto_fastest_enabled: true,
    });

    const viaCfgMod = await import("../../src/configVaultViaConfig.ts");
    const geminiMod = await import("../../src/configVaultGeminiChecker.ts");
    vi.spyOn(geminiMod, "checkGeminiAccessForKey").mockResolvedValue(false);
    const socksSpy = vi.spyOn(viaCfgMod, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 2,
      attempts_failed: 0,
      avg_latency_ms: 58,
      min_latency_ms: 55,
      max_latency_ms: 61,
      last_error: null,
      status: "available",
    });
    const confirmSpy = vi.spyOn(viaCfgMod, "confirmProxyViaTunnel").mockResolvedValue({
      ok: true,
      skipped: false,
      latencyMs: 62,
      error: null,
    });

    // Проверяем авто-тик (должен сработать даже при auto_check_enabled: false)
    await runConfigVaultAutoCheckOnce();
    expect(socksSpy).toHaveBeenCalled();
    expect(confirmSpy).toHaveBeenCalled();
    const confirmCallOpts = confirmSpy.mock.calls[0]?.[3];
    expect(confirmCallOpts?.chainSocks).toMatchObject({ host: "127.0.0.1", port: 10855 });

    const updated = getConfigVaultKey(k1.id);
    expect(updated?.last_check_status).toBe("available");
    expect(updated?.last_check_latency_ms).toBe(62);

    // Прямой вызов check-all тоже идёт через РУ-зонд
    await runConfigVaultCheckAll("manual");
    expect(socksSpy).toHaveBeenCalledTimes(2);
  });

  it("probes >32 keys in chunks via Cascade RU bridge, checks whitelist keys, sends TG alert on outage, and forces RU probe even when disabled", async () => {
    delete process.env.KAZAN_PROBE_HOST;
    delete process.env.KAZAN_PROBE_PORT;
    process.env.TELEGRAM_BOT_TOKEN = "test-token";
    process.env.TELEGRAM_ADMIN_IDS = "123456";

    saveConfigVaultSettings({
      auto_fastest_enabled: false,
      check_via_ru_server: false,
      notify_on_unavailable: true,
      notify_on_recovery: true,
      cascade: {
        enabled: true,
        host: "203.0.113.10",
        ssh_port: 22,
        ssh_user: "root",
      },
    });

    const createdKeys = Array.from({ length: 35 }, (_, idx) =>
      createConfigVaultKey({
        name: `🇩🇪 Node-${idx + 1}`,
        raw_uri: makeVlessUri(
          `198.51.101.${idx + 1}`,
          443,
          `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
          `🇩🇪 Node-${idx + 1}`,
        ),
        added_to_subscriptions: true,
      }),
    );
    // Первый ключ раньше был available, чтобы проверить TG-оповещение при переходе в unavailable
    markAvailable(createdKeys[0]!.id, 80);

    const cascadeMod = await import("../../src/configVaultCascade.ts");
    const bridgeProbesMod = await import("../../src/vault/cascadeBridgeProbes.ts");
    const tgApiMod = await import("../../src/telegram/api.ts");
    const tgSpy = vi.spyOn(tgApiMod, "sendTelegramHtml").mockResolvedValue(true as never);
    vi.spyOn(cascadeMod, "withCascadeSshRetry").mockImplementation(async (_cfg, fn) => {
      return fn({} as never);
    });
    const probeBatches: number[] = [];
    vi.spyOn(bridgeProbesMod, "probeBridgeCandidatesYouTubeAndTelegram").mockImplementation(
      async (_conn, candidates) => {
        probeBatches.push(candidates.length);
        const latenciesByKeyId = new Map<number, number>();
        for (const c of candidates) {
          if (c.id === createdKeys[0]!.id) continue; // первый ключ упал
          if (c.id === createdKeys[34]!.id) {
            latenciesByKeyId.set(c.id, 19); // 35-й ключ (из второго батча) — самый быстрый!
          } else {
            latenciesByKeyId.set(c.id, 120 + c.id);
          }
        }
        return {
          verifiedKeys: candidates.filter((c) => latenciesByKeyId.has(c.id)),
          latenciesByKeyId,
          testedCount: candidates.length,
          droppedCount: 0,
        };
      },
    );

    // runAutoSpeedRuProbe форсит RU-проверку даже пока auto_fastest_enabled === false
    const probeOut = await runAutoSpeedRuProbe("manual");
    expect(probeOut.checked).toBe(35);
    expect(probeBatches).toEqual([32, 3]);
    expect(getConfigVaultKey(createdKeys[0]!.id)?.last_check_status).toBe("unavailable");
    expect(getConfigVaultKey(createdKeys[34]!.id)?.last_check_status).toBe("available");
    expect(getConfigVaultKey(createdKeys[34]!.id)?.last_check_latency_ms).toBe(19);
    expect(tgSpy).toHaveBeenCalledTimes(1);

    // При выключенном свитче key_id === null, но candidate_key_id показывает 35-й ключ
    const summaryOff = getAutoSpeedStatusSummary();
    expect(summaryOff.enabled).toBe(false);
    expect(summaryOff.key_id).toBeNull();
    expect(summaryOff.candidate_key_id).toBe(createdKeys[34]!.id);
    expect(summaryOff.candidate_latency_ms).toBe(19);
    expect(summaryOff.probe_source).toBe("cascade_bridge");
  });

  it("falls back to Cascade RU bridge when Kazan SOCKS5 tunnel is down and check_via_ru_server is false", async () => {
    process.env.KAZAN_PROBE_HOST = "127.0.0.1";
    process.env.KAZAN_PROBE_PORT = "10855";

    const k1 = createConfigVaultKey({
      name: "🇫🇮 FallbackKey",
      raw_uri: makeVlessUri("198.51.100.99", 443, "99999999-9999-4999-8999-999999999999", "🇫🇮 FallbackKey"),
      added_to_subscriptions: true,
    });
    saveConfigVaultSettings({
      auto_fastest_enabled: true,
      check_via_ru_server: false,
      cascade: {
        enabled: true,
        host: "203.0.113.10",
        ssh_port: 22,
        ssh_user: "root",
      },
    });

    const viaCfgMod = await import("../../src/configVaultViaConfig.ts");
    const cascadeMod = await import("../../src/configVaultCascade.ts");
    const bridgeProbesMod = await import("../../src/vault/cascadeBridgeProbes.ts");
    vi.spyOn(viaCfgMod, "probeVlessEndpointViaSocks").mockResolvedValue({
      attempts_total: 2,
      attempts_success: 0,
      attempts_failed: 2,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      last_error: "РУ-сервер недоступен: connect ECONNREFUSED 127.0.0.1:10855",
      status: "unavailable",
    });
    vi.spyOn(cascadeMod, "withCascadeSshRetry").mockImplementation(async (_cfg, fn) => fn({} as never));
    const bridgeSpy = vi
      .spyOn(bridgeProbesMod, "probeBridgeCandidatesYouTubeAndTelegram")
      .mockResolvedValue({
        verifiedKeys: [k1],
        latenciesByKeyId: new Map([[k1.id, 33]]),
        testedCount: 1,
        droppedCount: 0,
      });

    await runConfigVaultCheckAll("manual");
    expect(bridgeSpy).toHaveBeenCalledTimes(1);
    const updated = getConfigVaultKey(k1.id);
    expect(updated?.last_check_status).toBe("available");
    expect(updated?.last_check_latency_ms).toBe(33);
  });
});
