import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "../../src/createApp.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultGroup,
  getConfigVaultGroup,
  listConfigVaultKeys,
  listConfigVaultGroups,
  importConfigVaultUrisAsPanel,
} from "../../src/configVaultDb.js";
import {
  createWhitelistVaultGroup,
  getWhitelistVaultGroup,
  listWhitelistVaultKeys,
  listWhitelistVaultGroups,
  importWhitelistVaultUris,
  deleteWhitelistVaultGroup,
  deleteWhitelistVaultGroupWithKeys,
} from "../../src/whitelistVaultDb.js";
import {
  formatVaultTrafficBytes,
  isSubscriptionTrafficExhausted,
  notifyAdminsSubscriptionTrafficExhausted,
  handleVaultGroupTrafficExhausted,
  syncConfigVaultGroupFromUrl,
  syncWhitelistVaultGroupFromUrl,
} from "../../src/configVaultSubscriptionImport.js";
import { runConfigVaultSyncLoopOnce } from "../../src/configVaultSyncLoop.js";
import { getPanelSettings, savePanelSettings, setPanelBotToken } from "../../src/panelSettings.js";
import { sendTelegramHtml } from "../../src/telegram/api.js";

describe("Vault Subscription Traffic Exhaustion & Auto-Deletion", () => {
  const adminTgId = 888111222;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    const settings = getPanelSettings();
    savePanelSettings({
      ...settings,
      security: {
        ...settings.security,
        panelDisabled: false,
      },
      telegram: { ...settings.telegram, adminIds: [adminTgId] },
    });
    setPanelBotToken("987654:TEST-BOT-TOKEN-XYZ");
    vi.mocked(sendTelegramHtml).mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("isSubscriptionTrafficExhausted", () => {
    it("returns false if total bytes is null, undefined, 0 or negative", () => {
      expect(isSubscriptionTrafficExhausted({})).toBe(false);
      expect(isSubscriptionTrafficExhausted({ sub_total_bytes: null })).toBe(false);
      expect(isSubscriptionTrafficExhausted({ sub_total_bytes: undefined })).toBe(false);
      expect(isSubscriptionTrafficExhausted({ sub_total_bytes: 0, sub_upload_bytes: 100 })).toBe(false);
      expect(isSubscriptionTrafficExhausted({ sub_total_bytes: -100, sub_upload_bytes: 100 })).toBe(false);
    });

    it("returns false when used traffic is strictly less than total bytes", () => {
      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 1000,
          sub_upload_bytes: 200,
          sub_download_bytes: 700,
        }),
      ).toBe(false);

      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 5368709120, // 5 GB
          sub_upload_bytes: 1048576,    // 1 MB
          sub_download_bytes: 146800640, // 140 MB
        }),
      ).toBe(false);
    });

    it("returns true when used traffic equals total bytes", () => {
      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 1000,
          sub_upload_bytes: 500,
          sub_download_bytes: 500,
        }),
      ).toBe(true);

      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 5000,
          sub_upload_bytes: 5000,
          sub_download_bytes: null,
        }),
      ).toBe(true);
    });

    it("returns true when used traffic exceeds total bytes", () => {
      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 1000,
          sub_upload_bytes: 600,
          sub_download_bytes: 700,
        }),
      ).toBe(true);
    });

    it("handles NaN and negative byte values safely without breaking comparisons", () => {
      // NaN should be treated as 0 instead of propagating and breaking >= comparison
      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 1000,
          sub_upload_bytes: NaN,
          sub_download_bytes: 1200,
        }),
      ).toBe(true);

      // Negative values should be clamped to 0 so they don't artificially reduce used bytes
      expect(
        isSubscriptionTrafficExhausted({
          sub_total_bytes: 1000,
          sub_upload_bytes: -500,
          sub_download_bytes: 1200,
        }),
      ).toBe(true);
    });
  });

  describe("formatVaultTrafficBytes", () => {
    it("formats different byte quantities into human-readable strings", () => {
      expect(formatVaultTrafficBytes(null)).toBe("0 Б");
      expect(formatVaultTrafficBytes(0)).toBe("0 Б");
      expect(formatVaultTrafficBytes(500)).toBe("500 Б");
      expect(formatVaultTrafficBytes(1024)).toBe("1 КБ");
      expect(formatVaultTrafficBytes(1536)).toBe("1.5 КБ");
      expect(formatVaultTrafficBytes(143 * 1024 * 1024)).toBe("143 МБ");
      expect(formatVaultTrafficBytes(5 * 1024 * 1024 * 1024)).toBe("5 ГБ");
      expect(formatVaultTrafficBytes(2.5 * 1024 * 1024 * 1024)).toBe("2.5 ГБ");
      expect(formatVaultTrafficBytes(10 * 1024 * 1024 * 1024)).toBe("10 ГБ");
    });
  });

  describe("notifyAdminsSubscriptionTrafficExhausted", () => {
    it("sends properly formatted HTML message to admin Telegram", async () => {
      const ok = await notifyAdminsSubscriptionTrafficExhausted({
        vaultLabel: "Config Vault",
        groupName: "Подписка Финляндия Fast",
        sourceUrl: "https://vpn.example/sub/secret-traffic",
        usedBytes: 5368709120,
        totalBytes: 5368709120,
      });

      expect(ok).toBe(true);
      expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
      const [chatId, text] = vi.mocked(sendTelegramHtml).mock.calls[0];
      expect(chatId).toBe(adminTgId);
      expect(text).toContain("🚫 <b>Трафик подписки закончился!</b>");
      expect(text).toContain("Config Vault");
      expect(text).toContain("Подписка Финляндия Fast");
      expect(text).toContain("https://vpn.example/sub/secret-traffic");
      expect(text).toContain("5 ГБ / 5 ГБ");
      expect(text).toContain("Подписка и все её ключи были автоматически удалены из хранилища.");
    });
  });

  describe("deleteWhitelistVaultGroup with deleteKeys option", () => {
    it("preserves keys if deleteKeys is false or not provided (dissolve behavior)", () => {
      const group = createWhitelistVaultGroup("WL Group to Dissolve", [], null, true);
      const uri = "vless://11111111-2222-3333-4444-555555555555@192.0.2.1:443?type=tcp#WLKey1";
      const imported = importWhitelistVaultUris([uri], { group_id: group.id });
      expect(imported.added).toBe(1);

      deleteWhitelistVaultGroup(group.id);

      expect(getWhitelistVaultGroup(group.id)).toBeUndefined();
      const keys = listWhitelistVaultKeys();
      const key = keys.find((k) => k.id === imported.key_ids[0]);
      expect(key).toBeDefined();
      expect(key?.group_id).toBeNull();
    });

    it("deletes all group keys and checks when deleteKeys is true or deleteWhitelistVaultGroupWithKeys is called", () => {
      const group = createWhitelistVaultGroup("WL Group to Delete With Keys", [], null, true);
      const uri1 = "vless://22222222-3333-4444-5555-666666666666@192.0.2.2:443?type=tcp#WLKey2";
      const uri2 = "vless://33333333-4444-5555-6666-777777777777@192.0.2.3:443?type=tcp#WLKey3";
      const imported = importWhitelistVaultUris([uri1, uri2], { group_id: group.id });
      expect(imported.added).toBe(2);

      const res = deleteWhitelistVaultGroupWithKeys(group.id);
      expect(res.deleted_keys).toBe(2);

      expect(getWhitelistVaultGroup(group.id)).toBeUndefined();
      const keys = listWhitelistVaultKeys();
      expect(keys.some((k) => k.group_id === group.id)).toBe(false);
      expect(keys.some((k) => imported.key_ids.includes(k.id))).toBe(false);
    });
  });

  describe("Config Vault Sync Traffic Exhaustion", () => {
    it("deletes group and keys and notifies admin when sync detects traffic limit reached", async () => {
      const sourceUrl = "https://provider.example/sub/exhausted-cfg";
      const group = createConfigVaultGroup("Лимитная подписка", [], sourceUrl, true);
      const uri = "vless://aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee@198.51.100.10:443?type=tcp#CfgKey1";
      const imported = importConfigVaultUrisAsPanel([uri], { group_id: group.id });
      expect(imported.added).toBe(1);

      // Mock fetch returning header where traffic is exhausted (5 GB out of 5 GB used)
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => `${uri}\n`,
        headers: new Headers({
          "subscription-userinfo": "upload=1073741824; download=4294967296; total=5368709120",
        }),
      });

      const res = await syncConfigVaultGroupFromUrl(group.id);
      expect(res.group_deleted).toBe(true);
      expect(res.reason).toBe("traffic_exhausted");

      // Verify group and keys were removed from database
      expect(getConfigVaultGroup(group.id)).toBeUndefined();
      const keys = listConfigVaultKeys();
      expect(keys.some((k) => k.group_id === group.id)).toBe(false);
      expect(keys.some((k) => imported.key_ids.includes(k.id))).toBe(false);

      // Verify Telegram push notification sent
      expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
      const [chatId, text] = vi.mocked(sendTelegramHtml).mock.calls[0];
      expect(chatId).toBe(adminTgId);
      expect(text).toContain("🚫 <b>Трафик подписки закончился!</b>");
      expect(text).toContain("Лимитная подписка");
      expect(text).toContain(sourceUrl);
      expect(text).toContain("5 ГБ / 5 ГБ");
    });
  });

  describe("Whitelist Vault Sync Traffic Exhaustion", () => {
    it("deletes group and keys and notifies admin when sync detects traffic limit reached", async () => {
      const sourceUrl = "https://provider.example/sub/exhausted-wl";
      const group = createWhitelistVaultGroup("Лимитная подписка БС", [], sourceUrl, true);
      const uri = "vless://bbbbbbbb-cccc-dddd-eeee-ffffffffffff@198.51.100.20:443?type=tcp#WlKey1";
      const imported = importWhitelistVaultUris([uri], { group_id: group.id });
      expect(imported.added).toBe(1);

      // Mock fetch returning body with userinfo comment line where upload+download >= total
      const body =
        `#subscription-userinfo: upload=2000000000; download=3000000000; total=5000000000\n` +
        `${uri}\n`;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => body,
        headers: new Headers(),
      });

      const res = await syncWhitelistVaultGroupFromUrl(group.id);
      expect(res.group_deleted).toBe(true);
      expect(res.reason).toBe("traffic_exhausted");

      // Verify group and keys were removed from database
      expect(getWhitelistVaultGroup(group.id)).toBeUndefined();
      const keys = listWhitelistVaultKeys();
      expect(keys.some((k) => k.group_id === group.id)).toBe(false);
      expect(keys.some((k) => imported.key_ids.includes(k.id))).toBe(false);

      // Verify Telegram notification
      expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
      const [chatId, text] = vi.mocked(sendTelegramHtml).mock.calls[0];
      expect(chatId).toBe(adminTgId);
      expect(text).toContain("🚫 <b>Трафик подписки закончился!</b>");
      expect(text).toContain("Whitelist Vault");
      expect(text).toContain("Лимитная подписка БС");
    });
  });

  describe("PATCH /groups/:groupId triggers deletion when traffic is exhausted", () => {
    it("Config Vault: PATCHing group with used bytes >= total deletes group and keys and notifies admin", async () => {
      const app = createApp();
      const agent = await loginAsAdmin(app);

      const group = createConfigVaultGroup("Config Папка с лимитом", [], "https://vpn.example/test-cfg", true);
      const uri = "vless://cccccccc-dddd-eeee-ffff-000000000000@198.51.100.30:443?type=tcp#PatchNode1";
      const imported = importConfigVaultUrisAsPanel([uri], { group_id: group.id });
      expect(imported.added).toBe(1);

      const total = 10 * 1073741824; // 10 GB
      const used = 10 * 1073741824;  // 10 GB

      const res = await agent
        .patch(`/api/config-vault/groups/${group.id}`)
        .send({
          sub_upload_bytes: 2 * 1073741824,
          sub_download_bytes: 8 * 1073741824,
          sub_total_bytes: total,
        });

      expect(res.status).toBe(200);
      expect(res.body.group_deleted).toBe(true);
      expect(res.body.reason).toBe("traffic_exhausted");
      expect(res.body.group).toBeNull();

      expect(getConfigVaultGroup(group.id)).toBeUndefined();
      expect(listConfigVaultKeys().some((k) => k.group_id === group.id)).toBe(false);

      expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
      const [, text] = vi.mocked(sendTelegramHtml).mock.calls[0];
      expect(text).toContain("🚫 <b>Трафик подписки закончился!</b>");
      expect(text).toContain("Config Папка с лимитом");
      expect(text).toContain("10 ГБ / 10 ГБ");
    });
  });

  describe("Periodic sync loop sweep", () => {
    it("automatically cleans up any existing exhausted groups on runConfigVaultSyncLoopOnce", async () => {
      const total = 5 * 1073741824;
      const cfgGroup = createConfigVaultGroup(
        "Exhausted in Loop Cfg",
        [],
        null,
        true,
        false,
        null,
        2 * 1073741824,
        3 * 1073741824,
        total,
      );

      const wlGroup = createWhitelistVaultGroup(
        "Exhausted in Loop WL",
        [],
        null,
        true,
        false,
        null,
        4 * 1073741824,
        2 * 1073741824,
        total,
      );

      await runConfigVaultSyncLoopOnce();

      expect(getConfigVaultGroup(cfgGroup.id)).toBeUndefined();
      expect(getWhitelistVaultGroup(wlGroup.id)).toBeUndefined();
      expect(sendTelegramHtml).toHaveBeenCalledTimes(2);
    });
  });

  describe("Robustness & Edge Cases", () => {
    it("handleVaultGroupTrafficExhausted skips notification if group does not exist (prevents duplicate pushes)", async () => {
      const res = await handleVaultGroupTrafficExhausted({
        vault: "config",
        groupId: 999999, // non-existent
        groupName: "Ghost Group",
        sourceUrl: null,
        usedBytes: 1000,
        totalBytes: 1000,
      });

      expect(res.deleted).toBe(false);
      expect(res.deletedKeys).toBe(0);
      expect(sendTelegramHtml).not.toHaveBeenCalled();
    });

    it("pre-check: deletes group and notifies admin even if network is completely broken/offline during sync", async () => {
      const total = 5 * 1073741824;
      const group = createConfigVaultGroup(
        "Offline Exhausted Group",
        [],
        "https://broken.provider.example/sub",
        true,
        false,
        null,
        3 * 1073741824,
        2 * 1073741824,
        total,
      );
      const uri = "vless://99999999-0000-1111-2222-333333333333@198.51.100.99:443?type=tcp#OfflineKey1";
      const imported = importConfigVaultUrisAsPanel([uri], { group_id: group.id });
      expect(imported.added).toBe(1);

      // Network fetch fails with network error
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("ENOTFOUND / DNS Failure"));

      const res = await syncConfigVaultGroupFromUrl(group.id);
      expect(res.group_deleted).toBe(true);
      expect(res.reason).toBe("traffic_exhausted");
      expect(getConfigVaultGroup(group.id)).toBeUndefined();
      expect(listConfigVaultKeys().some((k) => k.id === imported.key_ids[0])).toBe(false);
      expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
    });

    it("POST /import-from-url/confirm returns group_deleted: true when imported group has exhausted traffic", async () => {
      const app = createApp();
      const agent = await loginAsAdmin(app);

      const uri = "vless://44444444-5555-6666-7777-888888888888@198.51.100.55:443?type=tcp#ConfirmExhausted";
      const total = 5 * 1073741824;

      const res = await agent
        .post("/api/config-vault/import-from-url/confirm")
        .send({
          uris: [uri],
          create_group: true,
          group_name: "Imported Already Exhausted",
          source_url: "https://provider.example/sub/already-done",
          sub_upload_bytes: 3 * 1073741824,
          sub_download_bytes: 2 * 1073741824,
          sub_total_bytes: total,
        });

      expect(res.status).toBe(200);
      expect(res.body.group_deleted).toBe(true);
      expect(res.body.reason).toBe("traffic_exhausted");
      expect(res.body.group).toBeNull();
      expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
    });
  });
});
