import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createUser, getUser } from "../../src/db.ts";

describe("Roulette ticket admin endpoints (moved from dropperGame)", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("validates, grants, sets, and resets roulette tickets", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const u1 = createUser({ name: "Ticket User 1", tg_id: "1110001" });
    const u2 = createUser({ name: "Ticket User 2", tg_id: "1110002" });

    // Validation errors
    await agent.post("/api/roulette-game/grant-tickets").send({ user_ids: [], tickets: 3 }).expect(400);
    await agent.post("/api/roulette-game/grant-tickets").send({ user_ids: [u1.id], tickets: 0 }).expect(400);
    await agent.post("/api/roulette-game/set-user-tickets").send({ user_id: 0, tickets: 2 }).expect(400);
    await agent.post("/api/roulette-game/set-user-tickets").send({ user_id: 999999, tickets: 2 }).expect(404);

    // Grant tickets
    const grantRes = await agent
      .post("/api/roulette-game/grant-tickets")
      .send({ user_ids: [u1.id, u2.id], tickets: 4 })
      .expect(200);
    expect(grantRes.body).toMatchObject({
      ok: true,
      selected_rows: 2,
      unique_pools: 2,
      tickets_each: 4,
    });
    expect(getUser(u1.id)?.dropper_tickets).toBe(4);
    expect(getUser(u2.id)?.dropper_tickets).toBe(4);

    // Set user tickets
    const setRes = await agent
      .post("/api/roulette-game/set-user-tickets")
      .send({ user_id: u1.id, tickets: 7 })
      .expect(200);
    expect(setRes.body).toEqual({ ok: true, tickets: 7 });
    expect(getUser(u1.id)?.dropper_tickets).toBe(7);

    // Reset all tickets
    await agent.post("/api/roulette-game/reset-all-tickets").send({}).expect(200);
    expect(getUser(u1.id)?.dropper_tickets).toBe(0);
    expect(getUser(u2.id)?.dropper_tickets).toBe(0);
  });
});
