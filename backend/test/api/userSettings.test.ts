import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { getTestApp } from "../helpers/app.js";
import { getUserSettings, updateUserSettings, resetUserSettingsCacheForTests } from "../../src/userSettingsStore.js";
import { executeCommunicationSend } from "../../src/communicationSend.js";
import { createUser } from "../../src/db.js";

describe("WebApp user settings & broadcast opt-out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "user-settings-test-"));
  const prevPath = process.env.USER_SETTINGS_STORE_PATH;
  const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
  const prevBotToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeAll(() => {
    process.env.USER_SETTINGS_STORE_PATH = path.join(dir, "user_settings_store.json");
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    process.env.TELEGRAM_BOT_TOKEN = "test_bot_token_12345:ABCDEF";
    resetUserSettingsCacheForTests();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 12345 } }),
      })),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    if (prevPath === undefined) delete process.env.USER_SETTINGS_STORE_PATH;
    else process.env.USER_SETTINGS_STORE_PATH = prevPath;

    if (prevBypass === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
    else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;

    if (prevBotToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevBotToken;

    fs.rmSync(dir, { recursive: true, force: true });
    resetUserSettingsCacheForTests();
  });

  it("returns default settings for user", () => {
    const s = getUserSettings(123456789);
    expect(s.tg_user_id).toBe(123456789);
    expect(s.allow_broadcasts).toBe(true);
    expect(s.notify_expiry).toBe(true);
    expect(s.notify_traffic).toBe(true);
  });

  it("updates user settings via store function", () => {
    const updated = updateUserSettings(123456789, {
      allow_broadcasts: false,
      accent: "emerald",
      theme: "dark",
    });
    expect(updated.allow_broadcasts).toBe(false);
    expect(updated.accent).toBe("emerald");
    expect(updated.theme).toBe("dark");

    const read = getUserSettings(123456789);
    expect(read.allow_broadcasts).toBe(false);
    expect(read.accent).toBe("emerald");
  });

  it("POST /api/mysub/webapp/settings updates settings via WebApp endpoint", async () => {
    const res = await request(getTestApp())
      .post("/api/mysub/webapp/settings")
      .send({
        init_data: "local-dev:987654321",
        allow_broadcasts: false,
        notify_expiry: false,
        accent: "violet",
      });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.settings.allow_broadcasts).toBe(false);
    expect(res.body.settings.notify_expiry).toBe(false);
    expect(res.body.settings.accent).toBe("violet");

    const current = getUserSettings(987654321);
    expect(current.allow_broadcasts).toBe(false);
    expect(current.accent).toBe("violet");
  });

  it("POST /api/mysub/webapp/profile includes user settings", async () => {
    const res = await request(getTestApp())
      .post("/api/mysub/webapp/profile")
      .send({ init_data: "local-dev:987654321" });

    expect(res.status).toBe(200);
    expect(res.body.settings).toBeDefined();
    expect(res.body.settings.allow_broadcasts).toBe(false);
  });

  it("communicationSend excludes users with allow_broadcasts = false in global mode", async () => {
    const tgActive = 111222333;
    const tgOptOut = 444555666;

    createUser({
      name: "User Active",
      tg_id: String(tgActive),
      enable: 1,
    });
    createUser({
      name: "User OptOut",
      tg_id: String(tgOptOut),
      enable: 1,
    });

    updateUserSettings(tgOptOut, { allow_broadcasts: false });
    updateUserSettings(tgActive, { allow_broadcasts: true });

    const result = await executeCommunicationSend({
      mode: "global",
      text: "Тестовая рассылка клиентам",
    });

    expect(result.ok).toBe(true);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    // User who opted out should not be among failures or targets
    expect(result.failures.some((f) => f.user_name === "User OptOut")).toBe(false);
  });
});
