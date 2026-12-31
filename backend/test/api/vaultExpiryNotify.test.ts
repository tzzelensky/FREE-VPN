import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../../src/createApp.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultGroup,
  getConfigVaultGroup,
  listConfigVaultKeys,
  updateConfigVaultGroup,
} from "../../src/configVaultDb.js";
import {
  checkAndNotifyVaultLinkExpirations,
  notifyAdminsLinkExpiry,
  parseSubscriptionUserInfo,
  extractSubscriptionUserInfoFromHeadersText,
  extractSubscriptionUserInfoFromBody,
  extractSubscriptionUserInfo,
  parseSubscriptionUrlMeta,
} from "../../src/configVaultSubscriptionImport.js";
import { getPanelSettings, savePanelSettings, setPanelBotToken } from "../../src/panelSettings.js";
import { sendTelegramHtml } from "../../src/telegram/api.js";
import { localYmdInTz } from "../../src/projectTime.js";

describe("Vault Link Expiry Notification", () => {
  const adminTgId = 777000111;

  beforeEach(() => {
    const settings = getPanelSettings();
    savePanelSettings({
      ...settings,
      ui: { ...settings.ui, timezone: "Europe/Moscow" },
      telegram: { ...settings.telegram, adminIds: [adminTgId] },
    });
    setPanelBotToken("123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11");
    vi.mocked(sendTelegramHtml).mockClear();
  });

  it("notifyAdminsLinkExpiry sends correctly formatted message to admin only", async () => {
    const ok = await notifyAdminsLinkExpiry({
      name: "Тестовая подписка Нидерланды",
      url: "https://provider.example/sub/secret-123",
      date: "2026-11-20",
    });

    expect(ok).toBe(true);
    expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
    const [chatId, text] = vi.mocked(sendTelegramHtml).mock.calls[0];
    expect(chatId).toBe(adminTgId);
    expect(text).toContain("⚠️ <b>Ссылка на подписку возможно истекла!</b>");
    expect(text).toContain("Тестовая подписка Нидерланды");
    expect(text).toContain("https://provider.example/sub/secret-123");
    expect(text).toContain("2026-11-20");
    expect(text).toContain("Пожалуйста, обновите конфигурацию или ссылку.");
  });

  it("import-from-url/confirm saves notify_on_expiry and expiry_notify_date", async () => {
    const app = createApp();
    const agent = await loginAsAdmin(app);
    const uri =
      "vless://aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee@198.51.100.99:443?type=tcp&security=reality#ExpiryTestNode";

    const res = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [uri],
        create_group: true,
        group_name: "Группа с уведомлением",
        source_url: "https://example.com/sub/test",
        notify_on_expiry: true,
        expiry_notify_date: "2026-11-15",
      });

    expect(res.status).toBe(200);
    expect(res.body.group).toBeDefined();
    expect(res.body.group.notify_on_expiry).toBe(true);
    expect(res.body.group.expiry_notify_date).toBe("2026-11-15");

    const savedGroup = getConfigVaultGroup(res.body.group.id);
    expect(savedGroup?.notify_on_expiry).toBe(true);
    expect(savedGroup?.expiry_notify_date).toBe("2026-11-15");
    expect(savedGroup?.expiry_notified_at).toBeNull();

    const keys = listConfigVaultKeys();
    const importedKey = keys.find((k) => k.group_id === res.body.group.id);
    expect(importedKey).toBeDefined();
    expect(importedKey?.notify_on_expiry).toBe(true);
    expect(importedKey?.expiry_notify_date).toBe("2026-11-15");
  });

  it("respects UTC when the instance switches timezone", async () => {
    const settings = getPanelSettings();
    savePanelSettings({ ...settings, ui: { ...settings.ui, timezone: "UTC" } });
    const date = new Date().toISOString().slice(0, 10);
    const group = createConfigVaultGroup("UTC", [], "https://vpn.example/sub/utc", true, true, date);
    const at = Date.parse(date + "T11:00:00Z");
    await checkAndNotifyVaultLinkExpirations(at - 60000);
    expect(getConfigVaultGroup(group.id)?.expiry_notified_at).toBeNull();
    await checkAndNotifyVaultLinkExpirations(at);
    expect(getConfigVaultGroup(group.id)?.expiry_notified_at).toBeTruthy();
  });

  it("checkAndNotifyVaultLinkExpirations triggers at 11:00 MSK on expiry date and marks notified", async () => {
    const today = localYmdInTz(Date.now(), "Europe/Moscow");

    const group = createConfigVaultGroup(
      "Срочная ссылка",
      [],
      "https://vpn.example/sub/urgent",
      true,
      true,
      today,
    );

    // 1) Test earlier hour (10:30 MSK) -> should NOT send
    // Construct MSK 10:30 timestamp
    const [y, m, d] = today.split("-").map(Number);
    // MSK is UTC+3, so 10:30 MSK = 07:30 UTC
    const msk1030 = Date.UTC(y, m - 1, d, 7, 30, 0);

    vi.mocked(sendTelegramHtml).mockClear();
    const earlyRes = await checkAndNotifyVaultLinkExpirations(msk1030);
    expect(earlyRes.notifiedCount).toBe(0);
    expect(sendTelegramHtml).not.toHaveBeenCalled();
    expect(getConfigVaultGroup(group.id)?.expiry_notified_at).toBeNull();

    // 2) Test 11:00 MSK -> should send notification
    // 11:00 MSK = 08:00 UTC
    const msk1100 = Date.UTC(y, m - 1, d, 8, 0, 0);

    const hitRes = await checkAndNotifyVaultLinkExpirations(msk1100);
    expect(hitRes.notifiedCount).toBeGreaterThanOrEqual(1);
    expect(sendTelegramHtml).toHaveBeenCalled();
    const lastCall = vi.mocked(sendTelegramHtml).mock.calls.at(-1);
    expect(lastCall?.[0]).toBe(adminTgId);
    expect(String(lastCall?.[1])).toContain("Срочная ссылка");
    expect(String(lastCall?.[1])).toContain(today);

    // Verify expiry_notified_at was set
    const updated = getConfigVaultGroup(group.id);
    expect(updated?.expiry_notified_at).toBeTruthy();

    // 3) Subsequent check at 11:05 MSK -> should NOT resend (anti-spam)
    vi.mocked(sendTelegramHtml).mockClear();
    const msk1105 = Date.UTC(y, m - 1, d, 8, 5, 0);
    const retryRes = await checkAndNotifyVaultLinkExpirations(msk1105);
    expect(retryRes.items.some((it) => it.id === group.id)).toBe(false);
    expect(sendTelegramHtml).not.toHaveBeenCalled();
  });

  it("parses subscription-userinfo header and url metadata correctly", () => {
    const info1 = parseSubscriptionUserInfo(
      "upload=1048576; download=104857600; total=10737418240; expire=1732000000",
    );
    expect(info1).toEqual({
      upload: 1048576,
      download: 104857600,
      total: 10737418240,
      expire: 1732000000000,
    });

    const headersText =
      "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nSubscription-UserInfo: upload=0; download=50000; total=21474836480; expire=1800000000\r\n\r\n";
    const info2 = extractSubscriptionUserInfoFromHeadersText(headersText);
    expect(info2).toBeDefined();
    expect(info2?.total).toBe(21474836480);
    expect(info2?.expire).toBe(1800000000000);

    const urlMeta = parseSubscriptionUrlMeta(
      "https://vpn.example/sub?traffic=10gb&expire=1732000000",
    );
    expect(urlMeta).toBeDefined();
    expect(urlMeta?.total).toBe(10 * 1024 * 1024 * 1024);
    expect(urlMeta?.expire).toBe(1732000000000);
  });

  it("saves and returns sub_upload_bytes, sub_download_bytes, sub_total_bytes, sub_expire_at on import confirm", async () => {
    const app = createApp();
    const agent = await loginAsAdmin(app);
    const uri =
      "vless://bbbbbbbb-cccc-dddd-eeee-ffffffffffff@198.51.100.98:443?type=tcp&security=reality#SubMetaNode";

    const res = await agent
      .post("/api/config-vault/import-from-url/confirm")
      .send({
        uris: [uri],
        create_group: true,
        group_name: "Группа с трафиком и сроком",
        source_url: "https://example.com/sub/metrics",
        sub_upload_bytes: 1048576,
        sub_download_bytes: 209715200,
        sub_total_bytes: 10737418240,
        sub_expire_at: 1764000000000,
      });

    expect(res.status).toBe(200);
    expect(res.body.group).toBeDefined();
    expect(res.body.group.sub_upload_bytes).toBe(1048576);
    expect(res.body.group.sub_download_bytes).toBe(209715200);
    expect(res.body.group.sub_total_bytes).toBe(10737418240);
    expect(res.body.group.sub_expire_at).toBe(1764000000000);

    const saved = getConfigVaultGroup(res.body.group.id);
    expect(saved?.sub_upload_bytes).toBe(1048576);
    expect(saved?.sub_download_bytes).toBe(209715200);
    expect(saved?.sub_total_bytes).toBe(10737418240);
    expect(saved?.sub_expire_at).toBe(1764000000000);
  });

  it("preserves null (does not coerce null to 0) for groups without metrics", () => {
    const emptyGroup = createConfigVaultGroup("Empty Group Without Metrics", [], null, true);
    expect(emptyGroup.sub_upload_bytes).toBeNull();
    expect(emptyGroup.sub_download_bytes).toBeNull();
    expect(emptyGroup.sub_total_bytes).toBeNull();
    expect(emptyGroup.sub_expire_at).toBeNull();

    const fetched = getConfigVaultGroup(emptyGroup.id);
    expect(fetched?.sub_upload_bytes).toBeNull();
    expect(fetched?.sub_download_bytes).toBeNull();
    expect(fetched?.sub_total_bytes).toBeNull();
    expect(fetched?.sub_expire_at).toBeNull();
  });

  it("extracts subscription-userinfo from body (Happ comment line and base64)", () => {
    const rawPlain =
      "#subscription-userinfo: upload=1048576; download=2097152; total=53687091200; expire=1790951622\n" +
      "vless://aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee@198.51.100.1:443?type=tcp#Node1";
    const fromPlain = extractSubscriptionUserInfoFromBody(rawPlain);
    expect(fromPlain).toEqual({
      upload: 1048576,
      download: 2097152,
      total: 53687091200,
      expire: 1790951622000,
    });

    const b64 = Buffer.from(rawPlain).toString("base64");
    const fromB64 = extractSubscriptionUserInfoFromBody(b64);
    expect(fromB64).toEqual({
      upload: 1048576,
      download: 2097152,
      total: 53687091200,
      expire: 1790951622000,
    });
  });

  it("parses units, quotes, and merges multiple sources via extractSubscriptionUserInfo", () => {
    const headerQuoted = 'upload="1048576"; download="500MB"; total="50GB"; expire="2026-11-25T12:00:00Z"';
    const parsed = parseSubscriptionUserInfo(headerQuoted);
    expect(parsed?.upload).toBe(1048576);
    expect(parsed?.download).toBe(500 * 1048576);
    expect(parsed?.total).toBe(50 * 1073741824);
    expect(parsed?.expire).toBe(Date.parse("2026-11-25T12:00:00Z"));

    // Merge: URL query days fills missing expire
    const merged = extractSubscriptionUserInfo({
      headerValue: "upload=100; download=200; total=1073741824",
      url: "https://example.com/sub?days=7",
    });
    expect(merged?.upload).toBe(100);
    expect(merged?.download).toBe(200);
    expect(merged?.total).toBe(1073741824);
    expect(merged?.expire).toBeGreaterThan(Date.now() + 6 * 86400000);
  });
});
