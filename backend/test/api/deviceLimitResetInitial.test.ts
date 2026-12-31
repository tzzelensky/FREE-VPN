import { describe, expect, it } from "vitest";
import { createUser, initDb, updateUserRow, setSubscriptionShop, getUser } from "../../src/db.js";
import { setDeviceLimitSettings } from "../../src/deviceLimitStore.js";
import { getTestApp } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";

describe("device limit reset to initial plan", () => {
  it("resets user device limit to plan initial values and clears extra slots", async () => {
    initDb();
    setDeviceLimitSettings({ enabled: true, limit_scope: "all", default_slots: 1 });
    setSubscriptionShop({
      plans: [
        { id: 1, title: "Тариф 1 (100 ГБ)", total_gb: 100, days: 30, price_rub: 100, device_limit_count: 1 },
        { id: 2, title: "Тариф 2 (250 ГБ)", total_gb: 250, days: 30, price_rub: 200, device_limit_count: 2 },
        { id: 3, title: "Тариф 3 (Безлимит)", total_gb: 0, days: 30, price_rub: 300, device_limit_count: 3 },
      ],
    });

    const user = createUser({
      name: "ResetTestUser",
      enable: 1,
      device_limit_count: 5,
      comment: "Оплата в боте, тариф #2: 250 ГБ",
    });

    // Add extra slots and mock a device
    updateUserRow(user.id, {
      device_extra_slots: 4,
      device_slots: [
        {
          id: "dev-1",
          label: "Phone",
          device_name: "iPhone",
          device_type: "ios",
          user_agent: "vpn/1.0",
          created_at: new Date().toISOString(),
          first_seen_at: new Date().toISOString(),
          last_seen_at: new Date().toISOString(),
          last_ip: "1.2.3.4",
          active: 1,
          blocked: 0,
          deleted_at: "",
        },
      ],
    });

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent
      .post("/api/device-limit/reset-initial")
      .send({ user_id: user.id })
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.initial_limit).toBe(2);
    expect(res.body.plan_title).toContain("Тариф 2");
    expect(res.body.row.device_default_limit).toBe(2);
    expect(res.body.row.device_extra_slots).toBe(0);
    expect(res.body.row.device_limit).toBe(2);
    expect(res.body.row.devices_used).toBe(0); // device_slots cleared

    const fresh = getUser(user.id)!;
    expect(fresh.device_limit_count).toBe(2);
    expect(fresh.device_extra_slots).toBe(0);
    expect(fresh.device_slots).toHaveLength(0);
  });

  it("handles test subscription reset", async () => {
    initDb();
    setDeviceLimitSettings({ enabled: true, limit_scope: "all", default_slots: 2 });

    const user = createUser({
      name: "TestSubUser",
      enable: 1,
      is_test_subscription: 1,
      device_limit_count: 3,
    });
    updateUserRow(user.id, { device_extra_slots: 2 });

    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent
      .post("/api/device-limit/reset-initial")
      .send({ user_id: user.id })
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.initial_limit).toBe(1);
    expect(res.body.plan_title).toContain("Тестов");
    expect(res.body.row.device_default_limit).toBe(1);
    expect(res.body.row.device_extra_slots).toBe(0);
  });

  it("returns 404 for non-existent user", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    await agent
      .post("/api/device-limit/reset-initial")
      .send({ user_id: 999999 })
      .expect(404);
  });
});
