import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { setBotHunterMockResponder, setBotHunterDiscoveryMock } from "../../src/botHunterGramService.ts";
import {
  startBotHunterJob,
  getBotHunterStatus,
  addHarvestedTrialToConfigVault,
  triggerBelowLimitAutoHuntIfNeeded,
  triggerOutageAutoHuntIfEnabled,
  resetBelowLimitAutoHuntCooldown,
  resetOutageAutoHuntCooldownForTest,
} from "../../src/botHunterService.ts";
import {
  getBotHunterSettings,
  updateBotHunterSettings,
  getBotHunterResults,
  invalidateBotHunterCache,
  getBotHunterUsedAccountIds,
} from "../../src/botHunterStore.ts";
import {
  countAvailableSubscriptionVaultKeys,
  createConfigVaultGroup,
  deleteConfigVaultGroupWithKeys,
  deleteConfigVaultKey,
  importConfigVaultUrisAsPanel,
  listConfigVaultGroups,
  listConfigVaultKeys,
  saveConfigVaultSettings,
  updateConfigVaultGroup,
} from "../../src/configVaultDb.ts";
import { runConfigVaultCheckAll } from "../../src/configVaultService.ts";
import {
  checkAndTriggerExpiringTrialHunt,
  runConfigVaultSyncLoopOnce,
} from "../../src/configVaultSyncLoop.ts";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.ts";

describe("Trial Bot Hunter (Auto-Search TG Bots)", () => {
  beforeEach(() => {
    resetTestData();
    invalidateBotHunterCache();
    resetOutageAutoHuntCooldownForTest();
    setBotHunterMockResponder(null);
    setBotHunterDiscoveryMock(null);
  });

  it("requires admin authentication for status and settings", async () => {
    const app = getTestApp();
    await request(app).get("/api/config-vault/bot-hunter/status").expect(401);
    await request(app).get("/api/config-vault/bot-hunter/settings").expect(401);
    await request(app).post("/api/config-vault/bot-hunter/start").expect(401);
    await request(app).post("/api/config-vault/bot-hunter/mtproto/auth/start").expect(401);
    await request(app).post("/api/config-vault/bot-hunter/mtproto/auth/code").expect(401);
    await request(app).post("/api/config-vault/bot-hunter/mtproto/auth/password").expect(401);
    await request(app).get("/api/config-vault/bot-hunter/mtproto/auth/status").expect(401);
    await request(app).post("/api/config-vault/bot-hunter/mtproto/auth/cancel").expect(401);
  });

  it("mtproto auth: validates input and reports unknown flow", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    // start без обязательных полей и без сохранённых настроек → 400
    const badStart = await agent
      .post("/api/config-vault/bot-hunter/mtproto/auth/start")
      .send({ api_id: 0, api_hash: "", phone: "" })
      .expect(400);
    expect(badStart.body.ok).toBe(false);
    expect(typeof badStart.body.error).toBe("string");

    // code без flow_id → 400
    await agent
      .post("/api/config-vault/bot-hunter/mtproto/auth/code")
      .send({ code: "12345" })
      .expect(400);

    // code с несуществующим flow → 400 «не найдена»
    const badCode = await agent
      .post("/api/config-vault/bot-hunter/mtproto/auth/code")
      .send({ flow_id: "no-such-flow", code: "12345" })
      .expect(400);
    expect(badCode.body.error).toMatch(/не найдена|истекла/i);

    // status без flow_id → 400, с несуществующим → 404
    await agent.get("/api/config-vault/bot-hunter/mtproto/auth/status").expect(400);
    await agent
      .get("/api/config-vault/bot-hunter/mtproto/auth/status?flow_id=no-such-flow")
      .expect(404);

    // cancel несуществующего flow → ok
    await agent
      .post("/api/config-vault/bot-hunter/mtproto/auth/cancel")
      .send({ flow_id: "no-such-flow" })
      .expect(200);
  });

  it("returns initial status and settings for authenticated admin", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const statusRes = await agent.get("/api/config-vault/bot-hunter/status").expect(200);
    expect(statusRes.body).toHaveProperty("status");
    expect(statusRes.body).toHaveProperty("recent_results");

    const settingsRes = await agent.get("/api/config-vault/bot-hunter/settings").expect(200);
    expect(settingsRes.body.stopping_rule_min_working).toBe(20);
    expect(settingsRes.body.max_subscriptions_target).toBe(3);
    expect(Array.isArray(settingsRes.body.bots)).toBe(true);
    expect(settingsRes.body.bots).toEqual([]);
  });

  it("updates settings via PATCH /api/config-vault/bot-hunter/settings", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const patchRes = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({
        stopping_rule_min_working: 15,
        max_subscriptions_target: 2,
        bots: [
          { username: "custom_test_bot", title: "Custom Test Bot", enabled: true },
        ],
      })
      .expect(200);

    expect(patchRes.body.ok).toBe(true);
    expect(patchRes.body.settings.stopping_rule_min_working).toBe(15);
    expect(patchRes.body.settings.max_subscriptions_target).toBe(2);
    expect(patchRes.body.settings.bots[0].username).toBe("custom_test_bot");
  });

  it("Early Exit Rule: stops immediately if 1st bot yields >= 20 working configs", async () => {
    updateBotHunterSettings({
      stopping_rule_min_working: 20,
      max_subscriptions_target: 3,
      auto_discover_bots: false,
    });

    // Generate 25 distinct VLESS URIs for rich_vpn_bot
    const richUris = Array.from({ length: 25 }, (_, i) =>
      `vless://11111111-2222-3333-4444-${String(i + 1).padStart(12, "0")}@198.51.100.${i + 1}:443?type=tcp&security=reality#RichNode_${i + 1}`,
    ).join("\n");

    const secondUris = Array.from({ length: 5 }, (_, i) =>
      `vless://22222222-3333-4444-5555-${String(i + 1).padStart(12, "0")}@198.51.101.${i + 1}:443?type=tcp&security=reality#SecondNode_${i + 1}`,
    ).join("\n");

    let secondBotQueried = false;

    setBotHunterMockResponder(async (bot) => {
      if (bot === "rich_vpn_bot") {
        return {
          ok: true,
          bot_username: "rich_vpn_bot",
          subscription_url: richUris,
          trial_duration_human: "3 дня",
          expiry_date_str: "2026-11-20T23:59:59.000Z",
          raw_message: "Вам выдан тест на 3 дня",
        };
      }
      if (bot === "second_vpn_bot") {
        secondBotQueried = true;
        return {
          ok: true,
          bot_username: "second_vpn_bot",
          subscription_url: secondUris,
          trial_duration_human: "24 часа",
          raw_message: "Тест 24 часа",
        };
      }
      return { ok: false, bot_username: bot, error: "not found" };
    });

    const startRes = startBotHunterJob({
      customBots: ["rich_vpn_bot", "second_vpn_bot"],
    });
    expect(startRes.started).toBe(true);

    // Wait for the background task to complete
    let attempts = 0;
    while (attempts < 20) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results.length).toBe(1);
    expect(finalStatus.results[0].bot_username).toBe("rich_vpn_bot");
    expect(finalStatus.results[0].working_configs).toBe(25);
    // Crucial: second bot must NOT have been queried because the first bot had >= 20 working configs!
    expect(secondBotQueried).toBe(false);
  });

  it("Target Subscriptions Rule: stops immediately once max_subscriptions_target is reached (e.g. 2) even if stopping_rule_min_working (20) not met", async () => {
    updateBotHunterSettings({
      stopping_rule_min_working: 20,
      max_subscriptions_target: 2,
      auto_discover_bots: false,
    });

    let bot3Queried = false;

    const makeNodes = (prefix: string, count: number) =>
      Array.from(
        { length: count },
        (_, i) =>
          `vless://${prefix}0000-1111-1111-1111-1111111111${String(i).padStart(2, "0")}@198.51.100.${i + 10}:443?type=tcp#${prefix}_${i}`,
      ).join("\n");

    setBotHunterMockResponder(async (bot) => {
      if (bot === "bot1") {
        // 5 рабочих конфигов (меньше 20 — поиск должен продолжаться!)
        return {
          ok: true,
          bot_username: "bot1",
          subscription_url: makeNodes("aaaa", 5),
          trial_duration_human: "3 дня",
          raw_message: "Тест 3 дня",
        };
      }
      if (bot === "bot2") {
        // ещё 5 (итого 10 < 20)
        return {
          ok: true,
          bot_username: "bot2",
          subscription_url: makeNodes("bbbb", 5),
          trial_duration_human: "24 часа",
          raw_message: "Тест 24 часа",
        };
      }
      if (bot === "bot3") {
        bot3Queried = true;
        return {
          ok: true,
          bot_username: "bot3",
          subscription_url: makeNodes("cccc", 5),
          trial_duration_human: "7 дней",
          raw_message: "Тест 7 дней",
        };
      }
      return { ok: false, bot_username: bot };
    });

    startBotHunterJob({ customBots: ["bot1", "bot2", "bot3"] });

    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results.length).toBe(2);
    // Как только собрали 2 подписки (целевое число), bot3 не должен запрашиваться!
    expect(bot3Queried).toBe(false);
  });

  it("can add and delete harvested trial while search task is in-flight without 'Результат не найден'", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    updateBotHunterSettings({
      stopping_rule_min_working: 20,
      max_subscriptions_target: 2,
      auto_discover_bots: false,
    });

    const nodeStr =
      "vless://inflight-0000-1111-1111-111111111111@198.51.100.50:443?type=tcp#inflight_1";

    let releaseWait: (() => void) | null = null;

    setBotHunterMockResponder(async (bot) => {
      if (bot === "inflight_first_bot") {
        return {
          ok: true,
          bot_username: "inflight_first_bot",
          subscription_url: nodeStr,
          trial_duration_human: "3 дня",
          raw_message: "Тест",
        };
      }
      if (bot === "inflight_slow_bot") {
        // Зависаем, чтобы задача оставалась в активном состоянии (searching/testing)
        await new Promise<void>((r) => {
          releaseWait = r;
        });
        return { ok: false, bot_username: "inflight_slow_bot" };
      }
      return { ok: false, bot_username: bot };
    });

    startBotHunterJob({ customBots: ["inflight_first_bot", "inflight_slow_bot"] });

    // Ждём, пока первый бот найдётся и попадёт в currentTask.results
    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.results.length >= 1) break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }

    const inFlightStatus = getBotHunterStatus();
    expect(inFlightStatus.results.length).toBe(1);
    const item = inFlightStatus.results[0];
    expect(item.bot_username).toBe("inflight_first_bot");

    // Задача всё ещё выполняется (slow_bot ждёт releaseWait)
    expect(inFlightStatus.state === "searching" || inFlightStatus.state === "testing").toBe(true);

    // Добавляем в хранилище прямо во время выполнения задачи!
    const addRes = await agent
      .post("/api/config-vault/bot-hunter/add-to-vault")
      .send({ result_id: item.id })
      .expect(200);

    expect(addRes.body.ok).toBe(true);
    expect(addRes.body.group_id).toBeDefined();

    // Удаляем прямо во время выполнения задачи!
    const delRes = await agent
      .delete(`/api/config-vault/bot-hunter/results/${item.id}`)
      .expect(200);

    expect(delRes.body.ok).toBe(true);
    expect(delRes.body.removed_from_vault).toBe(true);

    // Отпускаем второй бот, чтобы задача завершилась
    if (releaseWait) releaseWait();

    attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }
  });

  it("adds trial result to config vault: creates group and imports configs into subscriptions", async () => {
    const uris = [
      "vless://99999999-9999-9999-9999-999999999991@198.51.100.99:443?type=tcp&security=reality#TestVault1",
      "vless://99999999-9999-9999-9999-999999999992@198.51.100.98:443?type=tcp&security=reality#TestVault2",
    ];

    setBotHunterMockResponder(async (bot) => ({
      ok: true,
      bot_username: "super_bot",
      subscription_url: uris.join("\n"),
      trial_duration_human: "3 дня",
      expiry_date_str: "2026-11-20T23:59:59.000Z",
      raw_message: "Тест 3 дня",
    }));

    updateBotHunterSettings({
      stopping_rule_min_working: 20,
      max_subscriptions_target: 1,
      auto_discover_bots: false,
    });

    startBotHunterJob({ customBots: ["super_bot"] });

    let attempts = 0;
    while (attempts < 20) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }

    const st = getBotHunterStatus();
    expect(st.results.length).toBe(1);
    const resultId = st.results[0].id;

    // Test addHarvestedTrialToConfigVault
    const addOutcome = addHarvestedTrialToConfigVault(resultId);
    expect(addOutcome.ok).toBe(true);
    expect(addOutcome.added_configs).toBe(2);

    // Verify group created
    const groups = listConfigVaultGroups();
    const createdGroup = groups.find((g) => g.id === addOutcome.group_id);
    expect(createdGroup).toBeDefined();
    expect(createdGroup?.name).toContain("@super_bot");
    expect(createdGroup?.notify_on_expiry).toBe(true);

    // Verify keys added to subscriptions
    const allKeys = listConfigVaultKeys();
    const addedKeys = allKeys.filter((k) => k.group_id === addOutcome.group_id);
    expect(addedKeys.length).toBe(2);
    expect(addedKeys.every((k) => k.added_to_subscriptions)).toBe(true);

    // Test API endpoint /api/config-vault/bot-hunter/add-to-vault
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    const apiRes = await agent
      .post("/api/config-vault/bot-hunter/add-to-vault")
      .send({ result_id: resultId })
      .expect(200);
    expect(apiRes.body.ok).toBe(true);
  });

  it("handles Telegram callback query bht_add:resultId and adds to vault", async () => {
    process.env.TELEGRAM_ADMIN_IDS = "999888";
    process.env.TELEGRAM_BOT_TOKEN = "123456:ABC-DEF";

    const uris = [
      "vless://77777777-7777-7777-7777-777777777771@198.51.100.77:443?type=tcp&security=reality#TgCbNode",
    ];

    setBotHunterMockResponder(async (bot) => ({
      ok: true,
      bot_username: "callback_bot",
      subscription_url: uris.join("\n"),
      trial_duration_human: "3 дня",
      expiry_date_str: "2026-11-20T23:59:59.000Z",
      raw_message: "Тест 3 дня",
    }));

    updateBotHunterSettings({
      stopping_rule_min_working: 20,
      max_subscriptions_target: 1,
      auto_discover_bots: false,
    });

    startBotHunterJob({ customBots: ["callback_bot"] });

    let attempts = 0;
    while (attempts < 20) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }

    const st = getBotHunterStatus();
    expect(st.results.length).toBe(1);
    const resultId = st.results[0].id;

    // Simulate Telegram Admin clicking the inline button "bht_add:<resultId>"
    await handleTelegramUpdate({
      update_id: 9999,
      callback_query: {
        id: "cb_trial_1",
        from: { id: 999888, is_bot: false, first_name: "Admin" },
        message: { message_id: 1001, chat: { id: 999888, type: "private" }, date: 12345 },
        chat_instance: "ci_bht_1",
        data: `bht_add:${resultId}`,
      },
    });

    // Check that vault group was created
    const groups = listConfigVaultGroups();
    const createdGroup = groups.find((g) => g.name.includes("@callback_bot"));
    expect(createdGroup).toBeDefined();

    const keys = listConfigVaultKeys().filter((k) => k.group_id === createdGroup?.id);
    expect(keys.length).toBe(1);
    expect(keys[0].added_to_subscriptions).toBe(true);
  });

  it("auto-discovers VPN bots via Telegram global search and harvests them", async () => {
    updateBotHunterSettings({
      auto_discover_bots: true,
      search_queries: ["vpn бот"],
      stopping_rule_min_working: 20,
      max_subscriptions_target: 3,
      bots: [],
    });

    let discoveryCalled = false;
    setBotHunterDiscoveryMock(async (queries) => {
      discoveryCalled = true;
      expect(queries).toContain("vpn бот");
      return { usernames: ["discovered_vpn_bot"], queries };
    });

    setBotHunterMockResponder(async (bot) => {
      if (bot === "discovered_vpn_bot") {
        return {
          ok: true,
          bot_username: bot,
          subscription_url:
            "vless://dddddddd-4444-4444-4444-444444444444@198.51.100.50:443?type=tcp#DiscoveredNode",
          trial_duration_human: "3 дня",
          expiry_date_str: "2026-11-20T23:59:59.000Z",
          raw_message: "Тест 3 дня",
        };
      }
      return { ok: false, bot_username: bot, error: "not found" };
    });

    const startRes = startBotHunterJob();
    expect(startRes.started).toBe(true);

    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
      attempts++;
    }

    expect(discoveryCalled).toBe(true);
    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results.some((r) => r.bot_username === "discovered_vpn_bot")).toBe(true);
  });

  it("Multi-Account Settings: saves 3 accounts, inherits shared API ID/Hash, preserves secrets and reports active count", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const patchRes = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({
        accounts: [
          {
            id: "acc-1",
            label: "Основной #1",
            tg_api_id: 777111,
            tg_api_hash: ("01234567" + "89abcdef").repeat(2),
            tg_session_string: "1BAA_SESSION_1",
            tg_phone: "+79990000001",
            enabled: true,
          },
          {
            id: "acc-2",
            label: "Второй #2",
            // tg_api_id & tg_api_hash omitted -> should inherit from acc-1
            tg_session_string: "1BAA_SESSION_2",
            tg_phone: "+79990000002",
            enabled: true,
          },
          {
            id: "acc-3",
            label: "Третий #3",
            tg_session_string: "1BAA_SESSION_3",
            tg_phone: "+79990000003",
            enabled: false, // disabled
          },
        ],
      })
      .expect(200);

    expect(patchRes.body.ok).toBe(true);
    expect(patchRes.body.settings.accounts).toHaveLength(3);
    expect(patchRes.body.settings.accounts[0].tg_session_configured).toBe(true);
    expect(patchRes.body.settings.accounts[1].tg_api_id).toBe(777111);
    expect(patchRes.body.settings.accounts[1].tg_api_hash_masked).toBe("••••••••");
    expect(patchRes.body.settings.accounts[1].tg_session_configured).toBe(true);
    expect(patchRes.body.settings.accounts[2].enabled).toBe(false);

    // Status endpoint reports 2 active configured accounts out of 3 total
    const statusRes = await agent.get("/api/config-vault/bot-hunter/status").expect(200);
    expect(statusRes.body.is_mtproto_configured).toBe(true);
    expect(statusRes.body.configured_accounts_count).toBe(2);
    expect(statusRes.body.total_accounts_count).toBe(3);

    // Partial update without re-sending session strings preserves existing sessions,
    // and enabling acc-3 increases active accounts to 3
    const patchRes2 = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({
        accounts: [
          { id: "acc-1", label: "Основной #1", tg_phone: "+79990000001", enabled: true },
          { id: "acc-2", label: "Второй #2", tg_phone: "+79990000002", enabled: true },
          { id: "acc-3", label: "Третий #3", tg_phone: "+79990000003", enabled: true },
        ],
      })
      .expect(200);

    expect(patchRes2.body.settings.accounts.every((a: any) => a.tg_session_configured)).toBe(true);

    const statusRes2 = await agent.get("/api/config-vault/bot-hunter/status").expect(200);
    expect(statusRes2.body.configured_accounts_count).toBe(3);

    // Clearing session on acc-2 via clear_session: true
    const patchRes3 = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({
        accounts: [
          { id: "acc-1", label: "Основной #1", enabled: true },
          { id: "acc-2", label: "Второй #2", enabled: true, clear_session: true },
          { id: "acc-3", label: "Третий #3", enabled: true },
        ],
      })
      .expect(200);
    expect(patchRes3.body.settings.accounts[1].tg_session_configured).toBe(false);
    const statusRes3 = await agent.get("/api/config-vault/bot-hunter/status").expect(200);
    expect(statusRes3.body.configured_accounts_count).toBe(2);
  });

  it("Parallel Multi-Account Search: harvests concurrently across 3 accounts and records account metadata", async () => {
    updateBotHunterSettings({
      auto_discover_bots: false,
      stopping_rule_min_working: 20,
      max_subscriptions_target: 3,
      accounts: [
        {
          id: "acc-1",
          label: "Акк 1",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess1",
          tg_phone: "+79001111111",
          enabled: true,
        },
        {
          id: "acc-2",
          label: "Акк 2",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess2",
          tg_phone: "+79002222222",
          enabled: true,
        },
        {
          id: "acc-3",
          label: "Акк 3",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess3",
          tg_phone: "+79003333333",
          enabled: true,
        },
      ],
    });

    const usedAccountIds = new Set<string>();
    let currentInFlight = 0;
    let maxInFlight = 0;

    setBotHunterMockResponder(async (bot, account) => {
      if (account?.id) usedAccountIds.add(account.id);
      currentInFlight++;
      if (currentInFlight > maxInFlight) maxInFlight = currentInFlight;
      await new Promise((r) => setTimeout(r, 80));
      currentInFlight--;

      const idx = bot.replace(/\D/g, "") || "1";
      return {
        ok: true,
        bot_username: bot,
        subscription_url: `vless://eeeeeeee-5555-5555-5555-55555555555${idx}@198.51.100.6${idx}:443?type=tcp#Parallel_${idx}`,
        trial_duration_human: "3 дня",
        expiry_date_str: "2026-11-20T23:59:59.000Z",
        raw_message: "Тест 3 дня",
      };
    });

    const startRes = startBotHunterJob({
      customBots: ["par_bot1", "par_bot2", "par_bot3"],
    });
    expect(startRes.started).toBe(true);
    expect(startRes.task.active_accounts).toBe(3);

    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 50));
      attempts++;
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results).toHaveLength(3);
    // All 3 accounts must have been used in parallel
    expect(usedAccountIds.size).toBe(3);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(finalStatus.results.every((r) => Boolean(r.account_id && r.account_label))).toBe(true);
  });

  it("Fault Tolerance: hands off bot from a revoked/flood-limited account to a healthy account", async () => {
    updateBotHunterSettings({
      auto_discover_bots: false,
      stopping_rule_min_working: 20,
      max_subscriptions_target: 2,
      accounts: [
        {
          id: "acc-dead",
          label: "Упавший Акк",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_dead",
          tg_phone: "+79000000000",
          enabled: true,
        },
        {
          id: "acc-healthy",
          label: "Рабочий Акк",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_ok",
          tg_phone: "+79009999999",
          enabled: true,
        },
      ],
    });

    setBotHunterMockResponder(async (bot, account) => {
      if (account?.id === "acc-dead") {
        return {
          ok: false,
          bot_username: bot,
          error: "Ошибка MTProto: SESSION_REVOKED",
        };
      }
      const suffix = bot === "handoff_bot1" ? "1" : "2";
      return {
        ok: true,
        bot_username: bot,
        subscription_url: `vless://ffffffff-6666-6666-6666-66666666666${suffix}@198.51.100.7${suffix}:443?type=tcp#Handoff_${suffix}`,
        trial_duration_human: "3 дня",
        raw_message: "Тест 3 дня",
      };
    });

    startBotHunterJob({
      customBots: ["handoff_bot1", "handoff_bot2"],
    });

    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 50));
      attempts++;
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    // Both bots should be harvested by the healthy account even though acc-dead initially took handoff_bot1
    expect(finalStatus.results).toHaveLength(2);
    expect(finalStatus.results.every((r) => r.account_id === "acc-healthy")).toBe(true);
  });

  it("Fault Tolerance (Single Custom Bot): hands off single bot when 1st account fails and 2nd idle account is available", async () => {
    updateBotHunterSettings({
      auto_discover_bots: false,
      stopping_rule_min_working: 20,
      max_subscriptions_target: 1,
      accounts: [
        {
          id: "acc-dead-1",
          label: "Сломанный #1",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_dead_1",
          tg_phone: "+79000000001",
          enabled: true,
        },
        {
          id: "acc-healthy-2",
          label: "Резервный #2",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_ok_2",
          tg_phone: "+79000000002",
          enabled: true,
        },
      ],
    });

    setBotHunterMockResponder(async (bot, account) => {
      if (account?.id === "acc-dead-1") {
        return {
          ok: false,
          bot_username: bot,
          error: "Ошибка MTProto: AUTH_KEY_UNREGISTERED",
        };
      }
      return {
        ok: true,
        bot_username: bot,
        subscription_url:
          "vless://abcdef12-3456-7890-abcd-ef1234567890@198.51.100.88:443?type=tcp#SingleHandoff",
        trial_duration_human: "3 дня",
        raw_message: "Тест 3 дня",
      };
    });

    startBotHunterJob({
      customBots: ["single_target_bot"],
    });

    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 50));
      attempts++;
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results).toHaveLength(1);
    expect(finalStatus.results[0].bot_username).toBe("single_target_bot");
    expect(finalStatus.results[0].account_id).toBe("acc-healthy-2");
    expect(finalStatus.results[0].account_label).toBe("Резервный #2");
  });

  it("Pause-on-Find & Stop-Everywhere: pauses other accounts during verification and stops all once threshold is met", async () => {
    updateBotHunterSettings({
      auto_discover_bots: false,
      stopping_rule_min_working: 20,
      max_subscriptions_target: 3,
      accounts: [
        {
          id: "acc-p1",
          label: "Акк 1",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_p1",
          tg_phone: "+37491123456",
          enabled: true,
        },
        {
          id: "acc-p2",
          label: "Акк 2",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_p2",
          tg_phone: "+37494123456",
          enabled: true,
        },
      ],
    });

    const richUris = Array.from(
      { length: 22 },
      (_, i) =>
        `vless://ee000000-1111-1111-1111-1111111111${String(i).padStart(2, "0")}@198.51.100.${i + 1}:443?type=tcp#Rich${i}`,
    ).join("\n");

    const queriedBots: string[] = [];

    setBotHunterMockResponder(async (bot) => {
      queriedBots.push(bot);
      if (bot === "winner_bot") {
        // Быстро находит богатый триал
        return {
          ok: true,
          bot_username: bot,
          subscription_url: richUris,
          trial_duration_human: "3 дня",
          raw_message: "Тест 3 дня",
        };
      }
      // Второй аккаунт отвечает на свой текущий бот, но к 3-му боту переходить не должен
      await new Promise((r) => setTimeout(r, 30));
      return { ok: false, bot_username: bot, error: "no trial" };
    });

    startBotHunterJob({
      customBots: ["winner_bot", "slow_bot", "should_not_be_queried_1", "should_not_be_queried_2"],
    });

    let attempts = 0;
    while (attempts < 30) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 50));
      attempts++;
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results).toHaveLength(1);
    expect(finalStatus.results[0].bot_username).toBe("winner_bot");
    expect(queriedBots).not.toContain("should_not_be_queried_1");
    expect(queriedBots).not.toContain("should_not_be_queried_2");
  });

  it("normalizeMtprotoPhone supports Armenian (+374, 0XXXXXXXX, 8-digit mobile) and Russian phone numbers", async () => {
    const { normalizeMtprotoPhone } = await import("../../src/botHunterMtprotoAuth.js");
    expect(normalizeMtprotoPhone("+374 91 123-456")).toBe("+37491123456");
    expect(normalizeMtprotoPhone("00374 94 654321")).toBe("+37494654321");
    expect(normalizeMtprotoPhone("091 12-34-56")).toBe("+37491123456");
    expect(normalizeMtprotoPhone("044 555666")).toBe("+37444555666");
    expect(normalizeMtprotoPhone("93 111222")).toBe("+37493111222");
    expect(normalizeMtprotoPhone("77 999888")).toBe("+37477999888");
    expect(normalizeMtprotoPhone("8 (999) 123-45-67")).toBe("+79991234567");
  });

  it("falls back to backup subscription_urls and extracts embedded subscription from HTML WebApp pages", async () => {
    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const originalFetch = globalThis.fetch;

    const vlessBackup =
      "vless://11111111-2222-3333-4444-555555555501@198.51.100.51:443?type=tcp&security=reality#BackupNode1";
    const vlessWebapp =
      "vless://22222222-3333-4444-5555-666666666602@198.51.100.52:443?type=tcp&security=reality#WebAppNode1";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://key.provider-a.example/rem/sub/FAIL1") {
        return new Response("Forbidden", { status: 403 });
      }
      if (url === "https://sub.provider-a.example/rem/sub/FAIL1") {
        return new Response(Buffer.from(vlessBackup).toString("base64"), { status: 200 });
      }
      if (url === "https://app.provider-b.example/u/trial48") {
        return new Response(
          `<!doctype html><html><body><a href="happ://add/https://sub.provider-b.example/sub/real48">Open</a></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url === "https://sub.provider-b.example/sub/real48") {
        return new Response(vlessWebapp, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    try {
      updateBotHunterSettings({
        stopping_rule_min_working: 20,
        max_subscriptions_target: 3,
        auto_discover_bots: false,
      });

      setBotHunterMockResponder(async (bot) => {
        if (bot === "vless_backup_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "https://key.provider-a.example/rem/sub/FAIL1",
            subscription_urls: [
              "https://key.provider-a.example/rem/sub/FAIL1",
              "https://sub.provider-a.example/rem/sub/FAIL1",
            ],
            trial_duration_human: "7 дн.",
            raw_message: "Ключ и запасной ключ",
          };
        }
        if (bot === "bnk_webapp_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "https://app.provider-b.example/u/trial48",
            subscription_urls: ["https://app.provider-b.example/u/trial48"],
            trial_duration_human: "2 дн.",
            raw_message: "Пробный доступ активирован",
          };
        }
        return { ok: false, bot_username: bot, error: "not found" };
      });

      startBotHunterJob({ customBots: ["vless_backup_bot", "bnk_webapp_bot"] });

      let attempts = 0;
      while (attempts < 30) {
        const st = getBotHunterStatus();
        if (st.state === "completed" || st.state === "failed") break;
        await new Promise((r) => setTimeout(r, 50));
        attempts++;
      }

      const finalStatus = getBotHunterStatus();
      expect(finalStatus.state).toBe("completed");
      expect(finalStatus.results).toHaveLength(2);
      const rBackup = finalStatus.results.find((r) => r.bot_username === "vless_backup_bot");
      const rWebapp = finalStatus.results.find((r) => r.bot_username === "bnk_webapp_bot");
      expect(rBackup?.subscription_url).toBe("https://sub.provider-a.example/rem/sub/FAIL1");
      expect(rBackup?.working_configs).toBe(1);
      expect(rWebapp?.subscription_url).toBe("https://sub.provider-b.example/sub/real48");
      expect(rWebapp?.working_configs).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("auto_hunt_on_outage setting defaults to false, updates via PATCH, and survives partial PATCH", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const initial = await agent.get("/api/config-vault/bot-hunter/settings").expect(200);
    expect(initial.body.auto_hunt_on_outage).toBe(false);

    const enabled = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({ auto_hunt_on_outage: true })
      .expect(200);
    expect(enabled.body.settings.auto_hunt_on_outage).toBe(true);

    // Partial PATCH without auto_hunt_on_outage must preserve true
    const partial = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({ stopping_rule_min_working: 12 })
      .expect(200);
    expect(partial.body.settings.auto_hunt_on_outage).toBe(true);
    expect(partial.body.settings.stopping_rule_min_working).toBe(12);

    const disabled = await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({ auto_hunt_on_outage: false })
      .expect(200);
    expect(disabled.body.settings.auto_hunt_on_outage).toBe(false);
  });

  it("Outage Auto-Hunt: respects disabled flag, MTProto check, parallel guard, and cooldown", async () => {
    // 1. Disabled by default
    expect(triggerOutageAutoHuntIfEnabled("all_configs_unavailable")).toEqual({
      triggered: false,
      reason: "disabled",
    });

    // 2. Enabled, but MTProto not configured
    updateBotHunterSettings({
      auto_hunt_on_outage: true,
      auto_discover_bots: false,
      accounts: [],
      tg_api_id: null,
      tg_api_hash: "",
      tg_session_string: "",
    });
    expect(triggerOutageAutoHuntIfEnabled("all_configs_unavailable")).toEqual({
      triggered: false,
      reason: "mtproto_not_configured",
    });

    // 3. Configure MTProto account + slow responder to test parallel guard and cooldown
    updateBotHunterSettings({
      auto_hunt_on_outage: true,
      auto_discover_bots: false,
      accounts: [
        {
          id: "acc-outage-1",
          label: "Outage Acc",
          tg_api_id: 12345,
          tg_api_hash: ("abcdef12" + "34567890").repeat(2),
          tg_session_string: "1BAA_OUTAGE_SESS",
          tg_phone: "+79001112233",
          enabled: true,
        },
      ],
      bots: [
        { username: "outage_slow_bot", title: "Slow Bot", enabled: true },
      ],
    });

    setBotHunterMockResponder(async (bot) => {
      await new Promise((r) => setTimeout(r, 80));
      return {
        ok: true,
        bot_username: bot,
        subscription_url:
          "vless://aa111111-1111-1111-1111-111111111111@198.51.100.11:443?type=tcp#OutageNode1",
        trial_duration_human: "3 дня",
        raw_message: "Тест 3 дня",
      };
    });

    const first = triggerOutageAutoHuntIfEnabled("all_configs_unavailable");
    expect(first.triggered).toBe(true);
    expect(first.reason).toBe("started");
    expect(first.task?.triggered_by).toBe("auto_outage");
    expect(first.task?.outage_reason).toBe("all_configs_unavailable");

    // 4. Parallel trigger while running must be rejected
    const second = triggerOutageAutoHuntIfEnabled("all_configs_unavailable");
    expect(second.triggered).toBe(false);
    expect(second.reason).toBe("already_running");

    // Wait for completion
    for (let i = 0; i < 40; i++) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 50));
    }

    // 5. Immediate re-trigger after completion must be blocked by cooldown
    const third = triggerOutageAutoHuntIfEnabled("all_configs_unavailable");
    expect(third.triggered).toBe(false);
    expect(third.reason).toBe("cooldown");
  });

  it("Outage Auto-Hunt: triggers when ALL configs become unavailable, stops on first working trial and auto-adds to subscriptions", async () => {
    // Очищаем остатки ключей и групп из предыдущих тестов
    for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
    for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);

    // Configure dead config in vault (closed local port -> probe fails as unavailable)
    saveConfigVaultSettings({
      attempts_per_check: 1,
      attempt_timeout_sec: 1,
      check_via_ru_server: false,
      notify_on_unavailable: false,
    });
    importConfigVaultUrisAsPanel(
      ["vless://dead0000-0000-0000-0000-000000000001@127.0.0.1:1?type=tcp#DeadNode"],
      { active: true, added_to_subscriptions: true },
    );

    let afterBotQueried = false;
    updateBotHunterSettings({
      auto_hunt_on_outage: true,
      auto_discover_bots: false,
      stopping_rule_min_working: 20, // Even with threshold 20, outage mode must stop after 1st working trial
      accounts: [
        {
          id: "acc-cfg-1",
          label: "Rescue Acc",
          tg_api_id: 12345,
          tg_api_hash: ("abcdef12" + "34567890").repeat(2),
          tg_session_string: "1BAA_RESCUE_1",
          tg_phone: "+79001112233",
          enabled: true,
        },
      ],
      bots: [
        { username: "dead_trial_bot", title: "Dead Trial Bot", enabled: true },
        { username: "rescue_trial_bot", title: "Rescue Trial Bot", enabled: true },
        { username: "never_queried_bot", title: "After Bot", enabled: true },
      ],
    });

    setBotHunterMockResponder(async (bot) => {
      if (bot === "dead_trial_bot") {
        return { ok: false, bot_username: bot, error: "no trial" };
      }
      if (bot === "rescue_trial_bot") {
        return {
          ok: true,
          bot_username: bot,
          subscription_url: [
            "vless://bb222222-2222-2222-2222-222222222201@198.51.100.21:443?type=tcp#RescueNode1",
            "vless://bb222222-2222-2222-2222-222222222202@198.51.100.22:443?type=tcp#RescueNode2",
          ].join("\n"),
          trial_duration_human: "3 дня",
          expiry_date_str: "2026-12-01T00:00:00.000Z",
          raw_message: "Пробный доступ на 3 дня",
        };
      }
      if (bot === "never_queried_bot") {
        afterBotQueried = true;
      }
      return { ok: false, bot_username: bot, error: "not found" };
    });

    await runConfigVaultCheckAll("auto");

    // Wait for background outage auto-hunt to finish
    for (let i = 0; i < 50; i++) {
      const st = getBotHunterStatus();
      if (st.triggered_by === "auto_outage" && (st.state === "completed" || st.state === "failed")) {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    const st = getBotHunterStatus();
    expect(st.triggered_by).toBe("auto_outage");
    expect(st.outage_reason).toBe("all_configs_unavailable");
    expect(st.state).toBe("completed");
    expect(st.results).toHaveLength(1);
    expect(st.results[0]!.bot_username).toBe("rescue_trial_bot");
    expect(st.results[0]!.added_to_vault).toBe(true);
    expect(st.results[0]!.vault_group_id).toBeTruthy();
    expect(afterBotQueried).toBe(false);

    // Verify group & keys were automatically added to Config Vault and marked available for subscriptions
    const groups = listConfigVaultGroups();
    const rescueGroup = groups.find((g) => g.id === st.results[0]!.vault_group_id);
    expect(rescueGroup).toBeDefined();
    expect(rescueGroup?.name).toContain("@rescue_trial_bot");
    expect(rescueGroup?.last_sync_status).toBe("ok");

    const rescueKeys = listConfigVaultKeys().filter((k) => k.group_id === rescueGroup?.id);
    expect(rescueKeys).toHaveLength(2);
    expect(rescueKeys.every((k) => k.added_to_subscriptions && k.last_check_status === "available")).toBe(true);
  });

  it("Outage Auto-Hunt: triggers when ALL subscription groups fail to sync, and does NOT trigger if another subscription is ok", async () => {
    for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
    for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);

    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const originalFetch = globalThis.fetch;

    const rescueUri =
      "vless://cc333333-3333-3333-3333-333333333301@198.51.100.31:443?type=tcp#SubRescueNode1";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://broken-sub-1.example/sub") {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url === "https://healthy-sub.example/sub") {
        return new Response(rescueUri, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    try {
      updateBotHunterSettings({
        auto_hunt_on_outage: true,
        auto_discover_bots: false,
        accounts: [
          {
            id: "acc-sync-1",
            label: "Sync Rescue Acc",
            tg_api_id: 12345,
            tg_api_hash: ("abcdef12" + "34567890").repeat(2),
            tg_session_string: "1BAA_SYNC_RESCUE",
            tg_phone: "+79001112233",
            enabled: true,
          },
        ],
        bots: [
          { username: "sync_rescue_bot", title: "Sync Rescue Bot", enabled: true },
        ],
      });

      setBotHunterMockResponder(async (bot) => ({
        ok: true,
        bot_username: bot,
        subscription_url: "https://healthy-sub.example/sub",
        trial_duration_human: "5 дней",
        raw_message: "Тест 5 дней",
      }));

      // Part A: 1 failing group + 1 healthy group (recently synced ok) -> must NOT trigger
      const failingGroup = createConfigVaultGroup("Broken Sub", [], "https://broken-sub-1.example/sub", true);
      const healthyGroup = createConfigVaultGroup("Healthy Sub", [], "https://healthy-sub.example/sub", true);
      updateConfigVaultGroup(healthyGroup.id, {
        last_synced_at: new Date().toISOString(),
        last_sync_status: "ok",
      });

      await runConfigVaultSyncLoopOnce();
      expect(getBotHunterStatus().triggered_by).not.toBe("auto_outage");

      // Part B: Now mark healthyGroup as also failed and make failingGroup due for sync again -> ALL fail -> MUST trigger
      updateConfigVaultGroup(healthyGroup.id, {
        last_sync_status: "fail",
        last_sync_error: "500",
      });
      updateConfigVaultGroup(failingGroup.id, {
        last_synced_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      });

      await runConfigVaultSyncLoopOnce();

      for (let i = 0; i < 50; i++) {
        const st = getBotHunterStatus();
        if (st.triggered_by === "auto_outage" && (st.state === "completed" || st.state === "failed")) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      const st = getBotHunterStatus();
      expect(st.triggered_by).toBe("auto_outage");
      expect(st.outage_reason).toBe("all_subscriptions_sync_failed");
      expect(st.state).toBe("completed");
      expect(st.results).toHaveLength(1);
      expect(st.results[0]!.bot_username).toBe("sync_rescue_bot");
      expect(st.results[0]!.added_to_vault).toBe(true);

      const addedGroup = listConfigVaultGroups().find((g) => g.id === st.results[0]!.vault_group_id);
      expect(addedGroup).toBeDefined();
      expect(addedGroup?.name).toContain("@sync_rescue_bot");
      const addedKeys = listConfigVaultKeys().filter((k) => k.group_id === addedGroup?.id);
      expect(addedKeys).toHaveLength(1);
      expect(addedKeys[0]!.added_to_subscriptions).toBe(true);
      expect(addedKeys[0]!.last_check_status).toBe("available");
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("Outage Auto-Hunt: does NOT trigger and preserves hunter groups when RU probe itself is down", async () => {
    for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
    for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);

    const prevHost = process.env.CONFIG_VAULT_RU_PROBE_HOST;
    const prevPort = process.env.CONFIG_VAULT_RU_PROBE_PORT;
    process.env.CONFIG_VAULT_RU_PROBE_HOST = "127.0.0.1";
    process.env.CONFIG_VAULT_RU_PROBE_PORT = "1";

    try {
      saveConfigVaultSettings({
        attempts_per_check: 1,
        attempt_timeout_sec: 1,
        check_via_ru_server: true,
        notify_on_unavailable: false,
      });

      const hunterGroup = createConfigVaultGroup(
        "Тест @keep_when_probe_down (3 дня)",
        [],
        "https://keep.example/sub",
        true,
      );
      importConfigVaultUrisAsPanel(
        ["vless://dd444444-4444-4444-4444-444444444401@198.51.100.41:443?type=tcp#KeepNode"],
        { active: true, added_to_subscriptions: true, group_id: hunterGroup.id },
      );

      updateBotHunterSettings({
        auto_hunt_on_outage: true,
        auto_discover_bots: false,
        accounts: [
          {
            id: "acc-probe-down",
            label: "Probe Down Acc",
            tg_api_id: 12345,
            tg_api_hash: ("abcdef12" + "34567890").repeat(2),
            tg_session_string: "1BAA_PROBE_DOWN",
            tg_phone: "+79001112233",
            enabled: true,
          },
        ],
        bots: [{ username: "should_not_run_bot", title: "Should Not Run", enabled: true }],
      });

      await runConfigVaultCheckAll("auto");

      // Must NOT trigger outage auto-hunt because failure was due to RU probe being unreachable
      expect(getBotHunterStatus().triggered_by).not.toBe("auto_outage");
      // Must NOT wipe the hunter group when RU probe itself is down
      expect(listConfigVaultGroups().some((g) => g.id === hunterGroup.id)).toBe(true);
    } finally {
      if (prevHost === undefined) delete process.env.CONFIG_VAULT_RU_PROBE_HOST;
      else process.env.CONFIG_VAULT_RU_PROBE_HOST = prevHost;
      if (prevPort === undefined) delete process.env.CONFIG_VAULT_RU_PROBE_PORT;
      else process.env.CONFIG_VAULT_RU_PROBE_PORT = prevPort;
    }
  });

  it("Outage Auto-Hunt: triggers when dead hunter group is swept leaving 0 active keys", async () => {
    for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
    for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);

    saveConfigVaultSettings({
      attempts_per_check: 1,
      attempt_timeout_sec: 1,
      check_via_ru_server: false,
      notify_on_unavailable: false,
    });

    const deadHunterGroup = createConfigVaultGroup(
      "Тест @old_dead_bot (3 дня)",
      [],
      "https://old-dead.example/sub",
      true,
    );
    importConfigVaultUrisAsPanel(
      ["vless://ee555555-5555-5555-5555-555555555501@127.0.0.1:1?type=tcp#OldDeadNode"],
      { active: true, added_to_subscriptions: true, group_id: deadHunterGroup.id },
    );

    updateBotHunterSettings({
      auto_hunt_on_outage: true,
      auto_discover_bots: false,
      accounts: [
        {
          id: "acc-sweep-1",
          label: "Sweep Acc",
          tg_api_id: 12345,
          tg_api_hash: ("abcdef12" + "34567890").repeat(2),
          tg_session_string: "1BAA_SWEEP_1",
          tg_phone: "+79001112233",
          enabled: true,
        },
      ],
      bots: [{ username: "fresh_after_sweep_bot", title: "Fresh Bot", enabled: true }],
    });

    setBotHunterMockResponder(async (bot) => ({
      ok: true,
      bot_username: bot,
      subscription_url:
        "vless://ff666666-6666-6666-6666-666666666601@198.51.100.61:443?type=tcp#FreshNode1",
      trial_duration_human: "3 дня",
      raw_message: "Тест 3 дня",
    }));

    await runConfigVaultCheckAll("auto");

    // Old dead hunter group must be swept
    expect(listConfigVaultGroups().some((g) => g.id === deadHunterGroup.id)).toBe(false);

    for (let i = 0; i < 50; i++) {
      const st = getBotHunterStatus();
      if (st.triggered_by === "auto_outage" && (st.state === "completed" || st.state === "failed")) {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    const st = getBotHunterStatus();
    expect(st.triggered_by).toBe("auto_outage");
    expect(st.outage_reason).toBe("all_configs_unavailable");
    expect(st.state).toBe("completed");
    expect(st.results).toHaveLength(1);
    expect(st.results[0]!.bot_username).toBe("fresh_after_sweep_bot");
    expect(st.results[0]!.added_to_vault).toBe(true);
  });

  it("Outage Auto-Hunt: manual POST /groups/:groupId/sync triggers on last-sub fail and on traffic_exhausted", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
    for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);

    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const originalFetch = globalThis.fetch;

    const rescueUri =
      "vless://aa777777-7777-7777-7777-777777777701@198.51.100.71:443?type=tcp#ManualSyncRescue";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://manual-fail.example/sub") {
        return new Response("Bad Gateway", { status: 502 });
      }
      if (url === "https://manual-rescue.example/sub") {
        return new Response(rescueUri, { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    try {
      updateBotHunterSettings({
        auto_hunt_on_outage: true,
        auto_discover_bots: false,
        accounts: [
          {
            id: "acc-manual-sync",
            label: "Manual Sync Acc",
            tg_api_id: 12345,
            tg_api_hash: ("abcdef12" + "34567890").repeat(2),
            tg_session_string: "1BAA_MANUAL_SYNC",
            tg_phone: "+79001112233",
            enabled: true,
          },
        ],
        bots: [{ username: "manual_sync_rescue_bot", title: "Manual Rescue", enabled: true }],
      });

      setBotHunterMockResponder(async (bot) => ({
        ok: true,
        bot_username: bot,
        subscription_url: "https://manual-rescue.example/sub",
        trial_duration_human: "3 дня",
        raw_message: "Тест 3 дня",
      }));

      // Part A: Manual sync fails on the only subscription group -> triggers outage auto-hunt
      const grpFail = createConfigVaultGroup("Manual Fail Sub", [], "https://manual-fail.example/sub", true);
      await agent.post(`/api/config-vault/groups/${grpFail.id}/sync`).expect(400);

      for (let i = 0; i < 50; i++) {
        const st = getBotHunterStatus();
        if (st.triggered_by === "auto_outage" && (st.state === "completed" || st.state === "failed")) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(getBotHunterStatus().triggered_by).toBe("auto_outage");
      expect(getBotHunterStatus().outage_reason).toBe("all_subscriptions_sync_failed");
      expect(getBotHunterStatus().state).toBe("completed");

      // Part B: Manual sync deletes the last subscription due to traffic_exhausted -> triggers outage auto-hunt
      resetOutageAutoHuntCooldownForTest();
      for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
      for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);

      updateBotHunterSettings({
        bots: [{ username: "exhausted_rescue_bot", title: "Exhausted Rescue", enabled: true }],
      });

      const grpExhausted = createConfigVaultGroup(
        "Exhausted Sub",
        [],
        "https://exhausted.example/sub",
        true,
        false,
        null,
        500,
        500,
        1000, // upload + download >= total -> immediately traffic_exhausted
        null,
      );
      const syncRes = await agent.post(`/api/config-vault/groups/${grpExhausted.id}/sync`).expect(200);
      expect(syncRes.body.result.group_deleted).toBe(true);
      expect(syncRes.body.result.reason).toBe("traffic_exhausted");

      for (let i = 0; i < 50; i++) {
        const st = getBotHunterStatus();
        if (st.triggered_by === "auto_outage" && (st.state === "completed" || st.state === "failed")) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      const st2 = getBotHunterStatus();
      expect(st2.triggered_by).toBe("auto_outage");
      expect(st2.outage_reason).toBe("all_subscriptions_sync_failed");
      expect(st2.state).toBe("completed");
      expect(st2.results[0]!.bot_username).toBe("exhausted_rescue_bot");
      expect(st2.results[0]!.added_to_vault).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("skips trial subscriptions with <= 50 GB remaining traffic and continues searching", async () => {
    const GB = 1024 * 1024 * 1024;
    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://sub40.example/")) {
        return new Response(
          "vless://dddd4444-4444-4444-4444-000000000004@198.51.100.14:443?type=tcp#Used40",
          {
            status: 200,
            headers: {
              "subscription-userinfo": `upload=0; download=${60 * GB}; total=${100 * GB}`,
            },
          },
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      updateBotHunterSettings({
        stopping_rule_min_working: 20,
        max_subscriptions_target: 3,
        auto_discover_bots: false,
      });

      const queriedBots: string[] = [];
      setBotHunterMockResponder(async (bot) => {
        queriedBots.push(bot);
        if (bot === "exact_50gb_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "vless://aaaa1111-1111-1111-1111-000000000001@198.51.100.11:443?type=tcp#Low50",
            trial_duration_human: "3 дня",
            traffic_bytes: 50 * GB, // ровно 50 ГБ -> скип (нужно > 50 ГБ)
            raw_message: "50 GB trial",
          };
        }
        if (bot === "used_down_to_40gb_bot") {
          // total=100GB, used=60GB -> remaining=40GB -> скип через subscription-userinfo
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "https://sub40.example/sub",
            trial_duration_human: "5 дней",
            raw_message: "40 GB left",
          };
        }
        if (bot === "good_100gb_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "vless://bbbb2222-2222-2222-2222-000000000002@198.51.100.12:443?type=tcp#Good100",
            trial_duration_human: "7 дней",
            traffic_bytes: 100 * GB, // > 50 ГБ -> принимается
            raw_message: "100 GB trial",
          };
        }
        return { ok: false, bot_username: bot, subscription_url: null, raw_message: "none" };
      });

      const startRes = startBotHunterJob({
        customBots: ["exact_50gb_bot", "used_down_to_40gb_bot", "good_100gb_bot"],
      });
      expect(startRes.started).toBe(true);

      for (let i = 0; i < 60; i++) {
        const st = getBotHunterStatus();
        if (st.state === "completed" || st.state === "failed") break;
        await new Promise((r) => setTimeout(r, 30));
      }

      const st = getBotHunterStatus();
      expect(st.state).toBe("completed");
      expect(queriedBots).toContain("exact_50gb_bot");
      expect(queriedBots).toContain("used_down_to_40gb_bot");
      expect(queriedBots).toContain("good_100gb_bot");
      expect(st.results.length).toBe(1);
      expect(st.results[0]!.bot_username).toBe("good_100gb_bot");
      expect(st.results[0]!.sub_total_bytes).toBe(100 * GB);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("formats remaining trial traffic in Telegram bot report", async () => {
    const { formatTrialRemainingTraffic, sendTrialResultsToTelegramAdmins } = await import(
      "../../src/botHunterNotificationsAndProbes.ts"
    );
    const GB = 1024 * 1024 * 1024;
    expect(formatTrialRemainingTraffic({ sub_total_bytes: 100 * GB })).toBe("100 ГБ");
    expect(
      formatTrialRemainingTraffic({
        sub_total_bytes: 100 * GB,
        sub_upload_bytes: 10 * GB,
        sub_download_bytes: 15 * GB,
      }),
    ).toBe("75 ГБ (из 100 ГБ)");
    expect(formatTrialRemainingTraffic({ sub_total_bytes: 0 })).toBe("Безлимит");
    expect(formatTrialRemainingTraffic({ sub_total_bytes: null })).toBe("не указан");

    const tgApi = await import("../../src/telegram/api.ts");
    const envMod = await import("../../src/telegram/env.ts");
    const origToken = process.env.TELEGRAM_BOT_TOKEN;
    const origAdmins = process.env.TELEGRAM_ADMIN_IDS;
    process.env.TELEGRAM_BOT_TOKEN = "test-token";
    process.env.TELEGRAM_ADMIN_IDS = "123456";
    const sentMessages: string[] = [];
    const spy = vi.spyOn(tgApi, "sendTelegramHtml").mockImplementation(async (_chatId, html) => {
      sentMessages.push(html);
      return { ok: true } as any;
    });
    try {
      await sendTrialResultsToTelegramAdmins(
        [
          {
            id: "r1",
            bot_username: "demo_trial_bot",
            subscription_url: "https://demo.example/sub",
            expiry_date_str: null,
            trial_duration_human: "3 дня",
            sub_upload_bytes: 5 * GB,
            sub_download_bytes: 15 * GB,
            sub_total_bytes: 100 * GB,
            total_configs: 5,
            working_configs: 5,
            avg_latency_ms: 42,
            working_uris: ["vless://1@1.1.1.1:443"],
            raw_message_excerpt: "test",
            created_at: new Date().toISOString(),
            added_to_vault: false,
          },
        ],
        "task-1",
      );
      expect(sentMessages.length).toBe(1);
      expect(sentMessages[0]).toContain("Доступно трафика:");
      expect(sentMessages[0]).toContain("80 ГБ (из 100 ГБ)");
    } finally {
      spy.mockRestore();
      if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = origToken;
      if (origAdmins === undefined) delete process.env.TELEGRAM_ADMIN_IDS;
      else process.env.TELEGRAM_ADMIN_IDS = origAdmins;
    }
  });

  it("automatically triggers Bot Hunter when an added trial group has < 2 GB remaining traffic", async () => {
    const GB = 1024 * 1024 * 1024;
    const { checkAndTriggerLowTrafficTrialHunt } = await import("../../src/configVaultSyncLoop.ts");

    updateBotHunterSettings({
      tg_api_id: 12345,
      tg_api_hash: ("01234567" + "89abcdef").repeat(2),
      tg_session_string: "1BAA_FAKE_SESSION_STRING",
      auto_discover_bots: false,
      auto_hunt_on_outage: false, // важно: должно срабатывать даже при выключенном auto_hunt_on_outage
      bots: [{ username: "refill_trial_bot", title: "Refill Trial", enabled: true }],
    });

    setBotHunterMockResponder(async (bot) => ({
      ok: true,
      bot_username: bot,
      subscription_url: "vless://cccc3333-3333-3333-3333-000000000003@198.51.100.13:443?type=tcp#Refill1",
      trial_duration_human: "3 дня",
      traffic_bytes: 100 * GB,
      raw_message: "100 GB",
    }));

    // 1. Обычная (не триальная) группа с < 2 ГБ не должна запускать поиск триала
    const regularGrp = createConfigVaultGroup(
      "Paid Subscription",
      [],
      "https://paid.example/sub",
      true,
      false,
      null,
      0,
      9 * GB,
      10 * GB, // 1 ГБ осталось, но это не триал
      null,
    );
    expect(checkAndTriggerLowTrafficTrialHunt({ skipMtprotoCheck: true })).toBeNull();

    // 2. Триальная группа с 2.5 ГБ оставшегося трафика (>= 2 ГБ) не должна запускать поиск
    const trialOkGrp = createConfigVaultGroup(
      "Тест @some_trial_bot (3 дня)",
      [],
      "https://trial-ok.example/sub",
      true,
      false,
      null,
      0,
      7.5 * GB,
      10 * GB,
      null,
    );
    expect(checkAndTriggerLowTrafficTrialHunt({ skipMtprotoCheck: true })).toBeNull();

    // 3. Триальная группа с 1.5 ГБ оставшегося трафика (< 2 ГБ) -> автозапуск поиска
    updateConfigVaultGroup(trialOkGrp.id, {
      sub_download_bytes: 8.5 * GB, // 10 - 8.5 = 1.5 ГБ < 2 ГБ
    });
    const trig = checkAndTriggerLowTrafficTrialHunt({ skipMtprotoCheck: true });
    expect(trig?.triggered).toBe(true);
    expect(trig?.reason).toBe("started");

    for (let i = 0; i < 60; i++) {
      const st = getBotHunterStatus();
      if (st.triggered_by === "auto_outage" && (st.state === "completed" || st.state === "failed")) {
        break;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    const st = getBotHunterStatus();
    expect(st.triggered_by).toBe("auto_outage");
    expect(st.outage_reason).toBe("trial_low_traffic");
    expect(st.state).toBe("completed");
    expect(st.results[0]!.bot_username).toBe("refill_trial_bot");
    expect(st.results[0]!.added_to_vault).toBe(true);

    // 4. Повторный вызов сразу блокируется cooldown
    const trigCooldown = checkAndTriggerLowTrafficTrialHunt({ skipMtprotoCheck: true });
    expect(trigCooldown?.triggered).toBe(false);
    expect(trigCooldown?.reason).toBe("cooldown");

    deleteConfigVaultGroupWithKeys(regularGrp.id);
  });

  it("Per-Account Memory & Expiring Trial Rotation: remembers which TG account received trial and re-fetches from another account on expiry", async () => {
    resetOutageAutoHuntCooldownForTest();

    updateBotHunterSettings({
      auto_discover_bots: false,
      stopping_rule_min_working: 20,
      max_subscriptions_target: 1,
      accounts: [
        {
          id: "acc-1",
          label: "Первый",
          tg_api_id: 111,
          tg_api_hash: "h1",
          tg_session_string: "s1",
          tg_phone: "+79001111111",
          enabled: true,
        },
        {
          id: "acc-2",
          label: "Второй",
          tg_api_id: 111,
          tg_api_hash: "h1",
          tg_session_string: "s2",
          tg_phone: "+79002222222",
          enabled: true,
        },
      ],
      bots: [{ username: "rotatable_vpn_bot", title: "@rotatable_vpn_bot", enabled: true }],
    });

    const calledByAccounts: string[] = [];
    const GB = 1024 * 1024 * 1024;
    setBotHunterMockResponder(async (bot, acc) => {
      const accId = acc?.id ?? "unknown";
      calledByAccounts.push(accId);
      return {
        ok: true,
        bot_username: bot,
        subscription_url: `vless://dddd4444-4444-4444-4444-00000000000${calledByAccounts.length}@198.51.100.14:443?type=tcp#Rot${calledByAccounts.length}`,
        trial_duration_human: "3 дня",
        traffic_bytes: 100 * GB,
        raw_message: "100 GB",
      };
    });

    // 1. Первый запуск получает триал с acc-1 и добавляется в хранилище
    startBotHunterJob({ customBots: ["rotatable_vpn_bot"] });
    for (let i = 0; i < 60; i++) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 30));
    }
    const firstStatus = getBotHunterStatus();
    expect(firstStatus.state).toBe("completed");
    expect(firstStatus.results).toHaveLength(1);
    const firstResult = firstStatus.results[0]!;
    expect(firstResult.account_id).toBe("acc-1");
    expect(getBotHunterUsedAccountIds("rotatable_vpn_bot")).toEqual(["acc-1"]);

    const added = addHarvestedTrialToConfigVault(firstResult.id);
    expect(added.ok).toBe(true);
    const grpId = added.group_id!;

    // 2. Пока срок не истекает (через 2 дня) — ротация не запускается
    updateConfigVaultGroup(grpId, {
      sub_expire_at: Date.now() + 48 * 60 * 60 * 1000,
    });
    expect(checkAndTriggerExpiringTrialHunt({ skipMtprotoCheck: true })).toBeNull();

    // 3. Когда срок истекает (< 2ч) — автоматически запрашивает триал у @rotatable_vpn_bot с acc-2
    updateConfigVaultGroup(grpId, {
      sub_expire_at: Date.now() + 30 * 60 * 1000,
    });
    const rotTrig = checkAndTriggerExpiringTrialHunt({ skipMtprotoCheck: true, cooldownMs: 0 });
    expect(rotTrig?.triggered).toBe(true);
    expect(rotTrig?.reason).toBe("started");
    expect(rotTrig?.accountId).toBe("acc-2");

    for (let i = 0; i < 60; i++) {
      const st = getBotHunterStatus();
      if (st.outage_reason === "trial_expiring" && (st.state === "completed" || st.state === "failed")) {
        break;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    const secondStatus = getBotHunterStatus();
    expect(secondStatus.state).toBe("completed");
    expect(secondStatus.outage_reason).toBe("trial_expiring");
    expect(secondStatus.results).toHaveLength(1);
    expect(secondStatus.results[0]!.bot_username).toBe("rotatable_vpn_bot");
    expect(secondStatus.results[0]!.account_id).toBe("acc-2");
    expect(secondStatus.results[0]!.added_to_vault).toBe(true);
    expect(calledByAccounts).toEqual(["acc-1", "acc-2"]);
    expect(getBotHunterUsedAccountIds("rotatable_vpn_bot").sort()).toEqual(["acc-1", "acc-2"]);

    // 4. Повторная проверка по старой группе не триггерит заново (already_rotated)
    expect(checkAndTriggerExpiringTrialHunt({ skipMtprotoCheck: true, cooldownMs: 0 })).toBeNull();

    // 5. Когда истекает и вторая группа, а свободных аккаунтов не осталось — no_unused_account
    const secondGrpId = secondStatus.results[0]!.vault_group_id!;
    updateConfigVaultGroup(secondGrpId, {
      sub_expire_at: Date.now() - 1000,
    });
    expect(checkAndTriggerExpiringTrialHunt({ skipMtprotoCheck: true, cooldownMs: 0 })).toBeNull();
  });

  it("Below-Limit Auto-Hunt: triggers when available configs < fastest_limit, auto-adds multiple trials until >= limit, and skips when >= limit or RU probe down", async () => {
    const net = await import("node:net");
    const viaConfigMod = await import("../../src/configVaultViaConfig.ts");
    const confirmSpy = vi.spyOn(viaConfigMod, "confirmProxyViaTunnel").mockResolvedValue({
      ok: true,
      latencyMs: 25,
      error: null,
      skipped: true,
    });

    for (const g of listConfigVaultGroups()) deleteConfigVaultGroupWithKeys(g.id);
    for (const k of listConfigVaultKeys()) deleteConfigVaultKey(k.id);
    resetOutageAutoHuntCooldownForTest();
    resetBelowLimitAutoHuntCooldown();

    // Локальный TCP-сервер для детерминированной проверки AliveBase без выхода в сеть
    const localAliveServer = net.createServer((sock) => {
      sock.on("error", () => {});
      sock.once("data", () => {
        sock.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK");
      });
    });
    await new Promise<void>((resolve) => localAliveServer.listen(0, "127.0.0.1", () => resolve()));
    const alivePort = (localAliveServer.address() as import("node:net").AddressInfo).port;

    try {
      // 1 alive config (localAliveServer) + 1 dead config (127.0.0.1:1 -> unavailable)
      saveConfigVaultSettings({
        attempts_per_check: 1,
        attempt_timeout_sec: 1,
        check_via_ru_server: false,
        notify_on_unavailable: false,
        fastest_limit: 4,
        auto_hunt_below_fastest_limit: true,
      });
      importConfigVaultUrisAsPanel(
        [
          `vless://aa111111-1111-1111-1111-111111111101@127.0.0.1:${alivePort}?type=tcp&security=none#AliveBase`,
          "vless://aa111111-1111-1111-1111-111111111102@127.0.0.1:1?type=tcp&security=none#DeadBase",
        ],
        { active: true, added_to_subscriptions: true },
      );

      let bot3Queried = false;
      updateBotHunterSettings({
        auto_hunt_on_outage: false, // важно: должно работать даже при выключенном auto_hunt_on_outage
        auto_discover_bots: false,
        max_subscriptions_target: 1, // в режиме лимита не должно обрывать на 1 подписке, пока < fastest_limit
        stopping_rule_min_working: 1, // и не должно обрывать на 1 конфиге
        accounts: [
          {
            id: "acc-limit-1",
            label: "Limit Acc",
            tg_api_id: 12345,
            tg_api_hash: ("abcdef12" + "34567890").repeat(2),
            tg_session_string: "1BAA_LIMIT_1",
            tg_phone: "+79001112233",
            enabled: true,
          },
        ],
        bots: [
          { username: "limit_bot_one", title: "Limit Bot 1", enabled: true },
          { username: "limit_bot_two", title: "Limit Bot 2", enabled: true },
          { username: "limit_bot_three", title: "Limit Bot 3", enabled: true },
        ],
      });

      setBotHunterMockResponder(async (bot) => {
        if (bot === "limit_bot_one") {
          // Даёт 2 конфига -> 1 + 2 = 3 < 4 -> поиск должен продолжиться!
          return {
            ok: true,
            bot_username: bot,
            subscription_url: [
              "vless://bb111111-1111-1111-1111-111111111101@198.51.100.81:443?type=tcp#Lim1A",
              "vless://bb111111-1111-1111-1111-111111111102@198.51.100.82:443?type=tcp#Lim1B",
            ].join("\n"),
            trial_duration_human: "3 дня",
            raw_message: "Trial 3 days",
          };
        }
        if (bot === "limit_bot_two") {
          // Даёт ещё 2 конфига -> 3 + 2 = 5 >= 4 -> цель достигнута, останавливаемся!
          return {
            ok: true,
            bot_username: bot,
            subscription_url: [
              "vless://cc111111-1111-1111-1111-111111111101@198.51.100.83:443?type=tcp#Lim2A",
              "vless://cc111111-1111-1111-1111-111111111102@198.51.100.84:443?type=tcp#Lim2B",
            ].join("\n"),
            trial_duration_human: "5 дней",
            raw_message: "Trial 5 days",
          };
        }
        if (bot === "limit_bot_three") {
          bot3Queried = true;
        }
        return { ok: false, bot_username: bot, error: "not needed" };
      });

      await runConfigVaultCheckAll("auto");

      for (let i = 0; i < 60; i++) {
        const st = getBotHunterStatus();
        if (st.outage_reason === "below_fastest_limit" && (st.state === "completed" || st.state === "failed")) {
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }

      const st = getBotHunterStatus();
      expect(st.triggered_by).toBe("auto_outage");
      expect(st.outage_reason).toBe("below_fastest_limit");
      expect(st.state).toBe("completed");
      expect(st.results).toHaveLength(2);
      expect(st.results.every((r) => r.added_to_vault)).toBe(true);
      expect(bot3Queried).toBe(false);
      expect(countAvailableSubscriptionVaultKeys().available).toBe(5);

      // Повторный вызов при available (5) >= fastest_limit (4) возвращает enough_configs
      const afterCheck = triggerBelowLimitAutoHuntIfNeeded({ skipMtprotoCheck: true, cooldownMs: 0 });
      expect(afterCheck.triggered).toBe(false);
      expect(afterCheck.reason).toBe("enough_configs");

      // Если RU-зонд сам упал -> ниже лимита НЕ должно триггерить автопоиск
      resetOutageAutoHuntCooldownForTest();
      const prevHost = process.env.CONFIG_VAULT_RU_PROBE_HOST;
      const prevPort = process.env.CONFIG_VAULT_RU_PROBE_PORT;
      process.env.CONFIG_VAULT_RU_PROBE_HOST = "127.0.0.1";
      process.env.CONFIG_VAULT_RU_PROBE_PORT = "1";
      try {
        saveConfigVaultSettings({ check_via_ru_server: true, fastest_limit: 40 });
        await runConfigVaultCheckAll("auto");
        expect(getBotHunterStatus().state).toBe("idle");
      } finally {
        if (prevHost === undefined) delete process.env.CONFIG_VAULT_RU_PROBE_HOST;
        else process.env.CONFIG_VAULT_RU_PROBE_HOST = prevHost;
        if (prevPort === undefined) delete process.env.CONFIG_VAULT_RU_PROBE_PORT;
        else process.env.CONFIG_VAULT_RU_PROBE_PORT = prevPort;
      }
    } finally {
      confirmSpy.mockRestore();
      await new Promise<void>((resolve) => localAliveServer.close(() => resolve()));
    }
  });

  it("Parallel Multi-Chat on Single Account: queries up to parallel_chats_per_account chats concurrently", async () => {
    updateBotHunterSettings({
      auto_discover_bots: false,
      stopping_rule_min_working: 20,
      max_subscriptions_target: 3,
      parallel_chats_per_account: 3,
      accounts: [
        {
          id: "acc-single",
          label: "Один Акк",
          tg_api_id: 111,
          tg_api_hash: "hash1",
          tg_session_string: "sess_single",
          tg_phone: "+79001112233",
          enabled: true,
        },
      ],
    });

    let currentInFlight = 0;
    let maxInFlight = 0;

    setBotHunterMockResponder(async (bot) => {
      currentInFlight++;
      if (currentInFlight > maxInFlight) maxInFlight = currentInFlight;
      await new Promise((r) => setTimeout(r, 90));
      currentInFlight--;

      const idx = bot.replace(/\D/g, "") || "1";
      return {
        ok: true,
        bot_username: bot,
        subscription_url: `vless://11223344-5555-5555-5555-55555555555${idx}@198.51.100.9${idx}:443?type=tcp#MultiChat_${idx}`,
        trial_duration_human: "3 дня",
        raw_message: "Тест 3 дня",
      };
    });

    const startRes = startBotHunterJob({
      customBots: ["mc_bot1", "mc_bot2", "mc_bot3"],
      parallelChatsPerAccount: 3,
    });
    expect(startRes.started).toBe(true);
    expect(startRes.task.parallel_chats_per_account).toBe(3);

    for (let i = 0; i < 40; i++) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const finalStatus = getBotHunterStatus();
    expect(finalStatus.state).toBe("completed");
    expect(finalStatus.results).toHaveLength(3);
    expect(maxInFlight).toBe(3);
  });

  it("Search Logs & Skip Reasons: records account, bot, link and skip reasons, exposed via GET /status and cleared via DELETE /logs", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    const GB = 1024 * 1024 * 1024;

    const prevSkip = process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
    process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = "1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://broken-trial.example/sub") {
        return new Response("Forbidden", { status: 403 });
      }
      if (url === "https://low-traffic.example/sub") {
        return new Response(
          "vless://aa111111-2222-3333-4444-555555555551@198.51.100.11:443?type=tcp#LowNode",
          {
            status: 200,
            headers: {
              "subscription-userinfo": `upload=0; download=${80 * GB}; total=${100 * GB}`,
            },
          },
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    try {
      await agent
        .patch("/api/config-vault/bot-hunter/settings")
        .send({
          auto_discover_bots: false,
          stopping_rule_min_working: 20,
          max_subscriptions_target: 3,
          parallel_chats_per_account: 2,
          excluded_bots: ["blocked_own_bot"],
          accounts: [
            {
              id: "acc-log-1",
              label: "Лог Акк 1",
              tg_api_id: 111,
              tg_api_hash: ("01234567" + "89abcdef").repeat(2),
              tg_session_string: "1BAA_LOG_1",
              tg_phone: "+79001110001",
              enabled: true,
            },
          ],
        })
        .expect(200);

      setBotHunterMockResponder(async (bot) => {
        if (bot === "card_required_bot") {
          return {
            ok: false,
            bot_username: bot,
            error: "Бот требует банковскую карту или прохождение капчи",
          };
        }
        if (bot === "broken_sub_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "https://broken-trial.example/sub",
            trial_duration_human: "3 дня",
          };
        }
        if (bot === "low_gb_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url: "https://low-traffic.example/sub",
            trial_duration_human: "5 дней",
          };
        }
        if (bot === "winner_log_bot") {
          return {
            ok: true,
            bot_username: bot,
            subscription_url:
              "vless://bb111111-2222-3333-4444-555555555552@198.51.100.12:443?type=tcp#WinNode",
            trial_duration_human: "7 дней",
            traffic_bytes: 120 * GB,
          };
        }
        return { ok: false, bot_username: bot, error: "not found" };
      });

      const startApi = await agent
        .post("/api/config-vault/bot-hunter/start")
        .send({
          custom_bots: [
            "blocked_own_bot",
            "card_required_bot",
            "broken_sub_bot",
            "low_gb_bot",
            "winner_log_bot",
          ],
          parallel_chats_per_account: 2,
        })
        .expect(200);
      expect(startApi.body.started).toBe(true);

      for (let i = 0; i < 60; i++) {
        const st = getBotHunterStatus();
        if (st.state === "completed" || st.state === "failed") break;
        await new Promise((r) => setTimeout(r, 40));
      }

      const statusRes = await agent.get("/api/config-vault/bot-hunter/status").expect(200);
      expect(statusRes.body.status.state).toBe("completed");
      expect(Array.isArray(statusRes.body.status.recent_events)).toBe(true);
      expect(statusRes.body.status.recent_events.length).toBeGreaterThanOrEqual(4);

      const logs = statusRes.body.search_logs as Array<{
        bot_username: string;
        account_label: string;
        status: string;
        reason: string;
        subscription_url?: string | null;
      }>;
      expect(Array.isArray(logs)).toBe(true);

      const blockedLog = logs.find((l) => l.bot_username === "blocked_own_bot");
      expect(blockedLog?.status).toBe("skipped");
      expect(blockedLog?.reason).toContain("чёрном списке");

      const cardLog = logs.find((l) => l.bot_username === "card_required_bot");
      expect(cardLog?.account_label).toBe("Лог Акк 1");
      expect(cardLog?.status).toBe("skipped");
      expect(cardLog?.reason).toContain("банковскую карту");

      const brokenLog = logs.find((l) => l.bot_username === "broken_sub_bot");
      expect(brokenLog?.status).toBe("skipped");
      expect(brokenLog?.subscription_url).toBe("https://broken-trial.example/sub");
      expect(brokenLog?.reason).toMatch(/ошибка|конфиг|403/i);

      const lowGbLog = logs.find((l) => l.bot_username === "low_gb_bot");
      expect(lowGbLog?.status).toBe("skipped");
      expect(lowGbLog?.subscription_url).toBe("https://low-traffic.example/sub");
      expect(lowGbLog?.reason).toContain("Мало трафика");

      const winLog = logs.find((l) => l.bot_username === "winner_log_bot");
      expect(winLog?.account_label).toBe("Лог Акк 1");
      expect(winLog?.status).toBe("success");
      expect(winLog?.subscription_url).toContain("vless://");
      expect(winLog?.reason).toContain("Получен триал");

      // Clear logs via DELETE /logs
      await agent.delete("/api/config-vault/bot-hunter/logs").expect(200);
      const afterClear = await agent.get("/api/config-vault/bot-hunter/status").expect(200);
      expect(afterClear.body.search_logs).toEqual([]);
      expect(afterClear.body.status.recent_events).toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevSkip === undefined) delete process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE;
      else process.env.CONFIG_VAULT_SKIP_KAZAN_PROBE = prevSkip;
    }
  });

  it("sanitizes stale in-progress search_logs on store reload, populates recent_events when all bots are seen-skipped, and retries transient MTProto disconnect", async () => {
    const {
      appendBotHunterSearchLogs,
      getBotHunterSearchLogs,
      markBotHunterSeen,
    } = await import("../../src/botHunterStore.ts");

    // 1. Stale in-progress log from crashed run must become 'error' after cache reload
    const staleTs = new Date(Date.now() - 60_000).toISOString();
    appendBotHunterSearchLogs([
      {
        id: "stale-log-1",
        task_id: "old-task",
        bot_username: "crashed_bot",
        account_label: "Акк 1",
        status: "testing",
        reason: "Проверка серверов РФ...",
        started_at: staleTs,
        updated_at: staleTs,
        finished_at: null,
      },
    ]);
    invalidateBotHunterCache();
    const reloaded = getBotHunterSearchLogs();
    const fixed = reloaded.find((l) => l.id === "stale-log-1");
    expect(fixed?.status).toBe("error");
    expect(fixed?.reason).toContain("Прервано");
    expect(fixed?.finished_at).toBeTruthy();

    // 2. When all bots are skipped by seen-memory (without customBots), recent_events still reports why
    updateBotHunterSettings({
      auto_discover_bots: false,
      accounts: [
        {
          id: "acc-seen-1",
          label: "Seen Acc",
          tg_api_id: 111,
          tg_api_hash: "h1",
          tg_session_string: "s1",
          tg_phone: "+79001112233",
          enabled: true,
        },
      ],
      bots: [
        { username: "already_got_trial_bot", title: "@already_got_trial_bot", enabled: true },
      ],
    });
    markBotHunterSeen("already_got_trial_bot", true, "acc-seen-1");

    startBotHunterJob();
    for (let i = 0; i < 40; i++) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const seenStatus = getBotHunterStatus();
    expect(seenStatus.state).toBe("completed");
    expect(seenStatus.recent_events?.some((e) => e.bot_username === "already_got_trial_bot")).toBe(true);
    expect(seenStatus.recent_events?.[0]?.reason).toContain("Пропущен");

    // 3. Transient MTProto disconnect error retries once cleanly
    let callCount = 0;
    setBotHunterMockResponder(async (bot) => {
      callCount++;
      if (callCount === 1) {
        return { ok: false, bot_username: bot, error: "Ошибка MTProto: Not connected" };
      }
      return {
        ok: true,
        bot_username: bot,
        subscription_url:
          "vless://aa111111-2222-3333-4444-555555555599@198.51.100.99:443?type=tcp#RetryOk",
        trial_duration_human: "3 дня",
      };
    });

    startBotHunterJob({ customBots: ["transient_drop_bot"] });
    for (let i = 0; i < 40; i++) {
      const st = getBotHunterStatus();
      if (st.state === "completed" || st.state === "failed") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const retryStatus = getBotHunterStatus();
    expect(retryStatus.state).toBe("completed");
    expect(callCount).toBe(2);
    expect(retryStatus.results).toHaveLength(1);
    expect(retryStatus.results[0]?.bot_username).toBe("transient_drop_bot");
  });

  it("PATCH /settings сохраняет health-поля аккаунтов (flood_wait / auth_dead) и сбрасывает их при замене сессии", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    const floodUntil = new Date(Date.now() + 600_000).toISOString();

    updateBotHunterSettings({
      accounts: [
        {
          id: "acc-health",
          label: "Main",
          tg_api_id: 123456,
          tg_api_hash: ("01234567" + "89abcdef").repeat(2),
          tg_session_string: "existing-session-value",
          tg_phone: "+79990000001",
          enabled: true,
          health_status: "flood_wait",
          flood_wait_until: floodUntil,
          last_error: "FLOOD_WAIT_600",
          consecutive_failures: 2,
          auth_dead_alerted_at: "2026-12-01T00:00:00.000Z",
        },
      ],
    });

    // Обычное сохранение настроек (без смены сессии) обязано сохранить health-поля
    await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({
        seen_fail_retry_days: 5,
        accounts: [
          {
            id: "acc-health",
            label: "Main Renamed",
            tg_phone: "+79990000001",
            enabled: true,
          },
        ],
      })
      .expect(200);

    const saved = getBotHunterSettings().accounts[0]!;
    expect(saved.label).toBe("Main Renamed");
    expect(saved.health_status).toBe("flood_wait");
    expect(saved.flood_wait_until).toBe(floodUntil);
    expect(saved.last_error).toBe("FLOOD_WAIT_600");
    expect(saved.consecutive_failures).toBe(2);
    expect(saved.auth_dead_alerted_at).toBe("2026-12-01T00:00:00.000Z");

    // Замена session string должна сбросить health-поля
    await agent
      .patch("/api/config-vault/bot-hunter/settings")
      .send({
        accounts: [
          {
            id: "acc-health",
            label: "Main Renamed",
            tg_phone: "+79990000001",
            tg_session_string: "new-relogged-session",
            enabled: true,
          },
        ],
      })
      .expect(200);

    const resetAcc = getBotHunterSettings().accounts[0]!;
    expect(resetAcc.health_status).toBe("ok");
    expect(resetAcc.flood_wait_until).toBeNull();
    expect(resetAcc.last_error).toBeNull();
    expect(resetAcc.consecutive_failures).toBe(0);
    expect(resetAcc.auth_dead_alerted_at).toBeNull();
  });
});
