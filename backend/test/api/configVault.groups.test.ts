import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultGroup,
  createConfigVaultKey,
  listConfigVaultKeys,
  setConfigVaultGroupInSubscriptions,
} from "../../src/configVaultDb.ts";

describe("config vault group subscriptions", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("toggles all configs in group in and out of subscriptions via API", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const k1 = createConfigVaultKey({
      name: "Node1",
      raw_uri: "vless://11111111-1111-1111-1111-111111111111@1.2.3.4:443?type=tcp&security=reality#Node1",
    });
    const k2 = createConfigVaultKey({
      name: "Node2",
      raw_uri: "vless://22222222-2222-2222-2222-222222222222@1.2.3.4:443?type=tcp&security=reality#Node2",
    });

    const group = createConfigVaultGroup("TestGroup", [k1.id, k2.id]);
    expect(group.id).toBeGreaterThan(0);

    // Initial state: both are not in subscriptions by default
    let keys = listConfigVaultKeys();
    expect(keys.find((k) => k.id === k1.id)?.added_to_subscriptions).toBe(false);
    expect(keys.find((k) => k.id === k2.id)?.added_to_subscriptions).toBe(false);

    // Call POST /api/config-vault/groups/:id/subscriptions with added: true
    const resOn = await agent
      .post(`/api/config-vault/groups/${group.id}/subscriptions`)
      .send({ added: true })
      .expect(200);

    expect(resOn.body.ok).toBe(true);
    expect(resOn.body.updated).toBe(2);

    keys = listConfigVaultKeys();
    expect(keys.find((k) => k.id === k1.id)?.added_to_subscriptions).toBe(true);
    expect(keys.find((k) => k.id === k2.id)?.added_to_subscriptions).toBe(true);

    // Call POST /api/config-vault/groups/:id/subscriptions with added: false
    const resOff = await agent
      .post(`/api/config-vault/groups/${group.id}/subscriptions`)
      .send({ added: false })
      .expect(200);

    expect(resOff.body.ok).toBe(true);
    expect(resOff.body.updated).toBe(2);

    keys = listConfigVaultKeys();
    expect(keys.find((k) => k.id === k1.id)?.added_to_subscriptions).toBe(false);
    expect(keys.find((k) => k.id === k2.id)?.added_to_subscriptions).toBe(false);
  });

  it("throws when group does not exist in setConfigVaultGroupInSubscriptions", () => {
    expect(() => setConfigVaultGroupInSubscriptions(99999, false)).toThrow(/Группа не найдена/);
  });
});
