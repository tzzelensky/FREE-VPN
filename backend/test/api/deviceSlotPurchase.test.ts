import { describe, expect, it } from "vitest";
import { createUser, initDb, updateUserRow } from "../../src/db.ts";
import { checkDeviceSlotPurchaseAllowed } from "../../src/deviceLimitEffective.ts";
import { setDeviceLimitSettings } from "../../src/deviceLimitStore.ts";
import { deviceLimitSettingsForWebApp, subscriptionDeviceInfoForWebApp } from "../../src/deviceLimitWebApp.ts";

describe("докупка устройств", () => {
  it("не ограничена числом уже купленных мест", () => {
    initDb();
    setDeviceLimitSettings({ enabled: true, limit_scope: "all", purchase_enabled: true });
    const user = updateUserRow(createUser({ name: "slots", enable: 1 }).id, { device_extra_slots: 25 })!;

    expect(checkDeviceSlotPurchaseAllowed(user)).toEqual({ ok: true, message: "" });
    expect(subscriptionDeviceInfoForWebApp(user).can_buy_slot).toBe(true);
    expect(deviceLimitSettingsForWebApp()).not.toHaveProperty("purchase_max_extra");
  });
});
