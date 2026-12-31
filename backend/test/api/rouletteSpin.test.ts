import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { createUser, getUser, setDropperTicketsPoolForClientRow, setWebAppActiveGame } from "../../src/db.js";
import { pickWeightedPrize } from "../../src/rouletteGame.js";
import { shouldSyncServersAfterRouletteSpin } from "../../src/routes/mySub/rouletteRoutes.js";

describe("WebApp roulette spin endpoint & helpers", () => {
  const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
  const prevBotToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeAll(() => {
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    process.env.TELEGRAM_BOT_TOKEN = "";
  });

  afterAll(() => {
    if (prevBypass === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
    else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;
    if (prevBotToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevBotToken;
  });

  beforeEach(() => {
    resetTestData();
  });

  it("shouldSyncServersAfterRouletteSpin only syncs when access-affecting prize succeeds", () => {
    expect(shouldSyncServersAfterRouletteSpin("subscription_days", "success", false)).toBe(true);
    expect(shouldSyncServersAfterRouletteSpin("tariff_upgrade", "success", false)).toBe(true);
    expect(shouldSyncServersAfterRouletteSpin("traffic_gb", "success", false)).toBe(true);
    // Piggy-bank traffic on unlimited plan does not change server access
    expect(shouldSyncServersAfterRouletteSpin("traffic_gb", "success", true)).toBe(false);
    // Non-access prizes do not need SSH node push
    expect(shouldSyncServersAfterRouletteSpin("no_prize", "success", false)).toBe(false);
    expect(shouldSyncServersAfterRouletteSpin("extra_ticket", "success", false)).toBe(false);
    expect(shouldSyncServersAfterRouletteSpin("promo_discount", "success", false)).toBe(false);
    expect(shouldSyncServersAfterRouletteSpin("custom", "success", false)).toBe(false);
    // Pending/failed prizes do not need SSH node push
    expect(shouldSyncServersAfterRouletteSpin("subscription_days", "pending", false)).toBe(false);
    expect(shouldSyncServersAfterRouletteSpin("subscription_days", "failed", false)).toBe(false);
  });

  it("pickWeightedPrize handles tiny fractional chances without throwing RangeError", () => {
    const tiny = [
      {
        id: "rp_tiny",
        title: "Tiny",
        type: "no_prize",
        value: 0,
        chance_percent: 0.004,
        active: true,
        color: "#94a3b8",
        icon: "😔",
        win_text: "",
        sort_order: 0,
        archived: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];
    expect(pickWeightedPrize(tiny)?.id).toBe("rp_tiny");
    expect(pickWeightedPrize([])).toBeNull();
  });

  it("spins quickly without hanging and handles auth, disabled, and no-ticket errors", async () => {
    const app = getTestApp();
    const tgId = 5550101;
    const u = createUser({ name: "Spin User", tg_id: String(tgId) });
    setDropperTicketsPoolForClientRow(u.id, 3);

    // Invalid init_data -> 401 immediately
    await request(app)
      .post("/api/mysub/webapp/roulette/spin")
      .send({ init_data: "bad", user_id: u.id })
      .expect(401);

    // Disabled game -> 403 immediately
    setWebAppActiveGame("none");
    await request(app)
      .post("/api/mysub/webapp/roulette/spin")
      .send({ init_data: `local-dev:${tgId}`, user_id: u.id })
      .expect(403);

    // Enable roulette and perform 3 rapid consecutive spins
    setWebAppActiveGame("roulette");
    const t0 = Date.now();
    for (let expectedLeft = 2; expectedLeft >= 0; expectedLeft--) {
      const res = await request(app)
        .post("/api/mysub/webapp/roulette/spin")
        .send({ init_data: `local-dev:${tgId}`, user_id: u.id })
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(typeof res.body.prize_index).toBe("number");
      expect(res.body.prize).toBeTruthy();
      expect(res.body.tickets_remaining).toBe(expectedLeft);
    }
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(getUser(u.id)?.dropper_tickets).toBe(0);

    // Out of tickets -> 409 immediately
    await request(app)
      .post("/api/mysub/webapp/roulette/spin")
      .send({ init_data: `local-dev:${tgId}`, user_id: u.id })
      .expect(409);
  });
});
