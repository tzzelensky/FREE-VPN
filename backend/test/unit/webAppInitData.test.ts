import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  allowLocalDevWebAppBypass,
  assertLocalDevWebAppSafe,
  parseTgId,
  verifyTelegramWebAppInitData,
} from "../../src/telegram/webAppInitData.js";
import { assertTestHooksSafe } from "../../src/testHooks.js";
import { savePanelSettings, getPanelSettings } from "../../src/panelSettings.js";

const TEST_BOT_TOKEN = "123456789:TEST_BOT_TOKEN_FOR_HMAC_UNIT";

function buildSignedInitData(
  params: Record<string, string>,
  botToken = TEST_BOT_TOKEN,
): string {
  const keys = Object.keys(params).sort();
  const dataCheckString = keys.map((k) => `${k}=${params[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const sp = new URLSearchParams({ ...params, hash });
  return sp.toString();
}

describe("verifyTelegramWebAppInitData & security guards", () => {
  const savedEnv = {
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    ALLOW_LOCAL_DEV_WEBAPP: process.env.ALLOW_LOCAL_DEV_WEBAPP,
    NODE_ENV: process.env.NODE_ENV,
    PANEL_TEST_HOOKS: process.env.PANEL_TEST_HOOKS,
    STORAGE_MODE: process.env.STORAGE_MODE,
    MYSQL_DATABASE: process.env.MYSQL_DATABASE,
    TABLES_LOGS: process.env.TABLES_LOGS,
  };

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    const cur = getPanelSettings();
    savePanelSettings({ ...cur, telegram: { ...cur.telegram, botToken: "" } });
  });

  it("verifies valid HMAC-SHA256 WebApp initData", () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    const nowSec = Math.floor(Date.now() / 1000);
    const initData = buildSignedInitData({
      auth_date: String(nowSec),
      query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
      user: JSON.stringify({ id: 777001, first_name: "Ivan", username: "ivan_vpn" }),
    });
    const res = verifyTelegramWebAppInitData(initData);
    expect(res).toEqual({
      ok: true,
      user: { id: 777001, first_name: "Ivan", username: "ivan_vpn" },
    });
  });

  it("rejects forged signature, wrong token, and missing hash/initData", () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(verifyTelegramWebAppInitData("foo=bar")).toEqual({
      ok: false,
      reason: "telegram_not_configured",
    });

    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    expect(verifyTelegramWebAppInitData("")).toEqual({
      ok: false,
      reason: "init_data_required",
    });
    expect(verifyTelegramWebAppInitData("auth_date=12345&user={}")).toEqual({
      ok: false,
      reason: "hash_missing",
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const signedWrongToken = buildSignedInitData(
      { auth_date: String(nowSec), user: JSON.stringify({ id: 100 }) },
      "999999:OTHER_TOKEN",
    );
    expect(verifyTelegramWebAppInitData(signedWrongToken)).toEqual({
      ok: false,
      reason: "bad_signature",
    });

    const valid = buildSignedInitData({
      auth_date: String(nowSec),
      user: JSON.stringify({ id: 100 }),
    });
    const tampered = valid.replace("100", "101");
    expect(verifyTelegramWebAppInitData(tampered)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects expired auth_date (> 86400s) and invalid auth_date", () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    const expiredSec = Math.floor(Date.now() / 1000) - 86405;
    const expiredInit = buildSignedInitData({
      auth_date: String(expiredSec),
      user: JSON.stringify({ id: 555 }),
    });
    expect(verifyTelegramWebAppInitData(expiredInit)).toEqual({
      ok: false,
      reason: "auth_expired",
    });

    const badDateInit = buildSignedInitData({
      auth_date: "not_a_number",
      user: JSON.stringify({ id: 555 }),
    });
    expect(verifyTelegramWebAppInitData(badDateInit)).toEqual({
      ok: false,
      reason: "bad_auth_date",
    });
  });

  it("rejects broken user JSON and missing/invalid user.id", () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    const nowSec = Math.floor(Date.now() / 1000);

    const brokenJson = buildSignedInitData({
      auth_date: String(nowSec),
      user: "{not-valid-json",
    });
    expect(verifyTelegramWebAppInitData(brokenJson)).toEqual({
      ok: false,
      reason: "bad_user_payload",
    });

    const zeroId = buildSignedInitData({
      auth_date: String(nowSec),
      user: JSON.stringify({ id: 0, first_name: "Bad" }),
    });
    expect(verifyTelegramWebAppInitData(zeroId)).toEqual({
      ok: false,
      reason: "bad_user_id",
    });
  });

  it("enforces local-dev bypass restriction in production", () => {
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    process.env.NODE_ENV = "development";
    expect(allowLocalDevWebAppBypass()).toBe(true);
    expect(() => assertLocalDevWebAppSafe()).not.toThrow();

    const localRes = verifyTelegramWebAppInitData("local-dev:424242");
    expect(localRes.ok).toBe(true);
    if (localRes.ok) expect(localRes.user.id).toBe(424242);

    process.env.NODE_ENV = "production";
    expect(allowLocalDevWebAppBypass()).toBe(false);
    expect(() => assertLocalDevWebAppSafe()).toThrow(/ALLOW_LOCAL_DEV_WEBAPP/);
    expect(parseTgId(" 12345 ")).toBe(12345);
    expect(parseTgId("-5")).toBeNull();
  });

  it("assertTestHooksSafe blocks production and non-_test MySQL databases", () => {
    delete process.env.PANEL_TEST_HOOKS;
    process.env.NODE_ENV = "production";
    expect(() => assertTestHooksSafe()).not.toThrow();

    process.env.PANEL_TEST_HOOKS = "1";
    expect(() => assertTestHooksSafe()).toThrow(/NODE_ENV=production/);

    process.env.NODE_ENV = "test";
    process.env.STORAGE_MODE = "mysql";
    process.env.MYSQL_DATABASE = "vpn_prod";
    expect(() => assertTestHooksSafe()).toThrow(/_test/);

    process.env.MYSQL_DATABASE = "vpn_prod_test";
    expect(() => assertTestHooksSafe()).not.toThrow();

    process.env.STORAGE_MODE = "json";
    process.env.TABLES_LOGS = "mysql";
    process.env.MYSQL_DATABASE = "vpn_live";
    expect(() => assertTestHooksSafe()).toThrow(/_test/);
  });
});
