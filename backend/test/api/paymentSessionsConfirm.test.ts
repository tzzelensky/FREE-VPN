import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin, type AuthedAgent } from "../helpers/auth.js";
import {
  createUser,
  getPaymentSession,
  getSubscriptionShop,
  getUser,
  markPaymentSessionPendingAdmin,
  setSubscriptionShop,
  startPaymentAwaitingProof,
} from "../../src/db.ts";
import {
  trackPaymentSessionPendingAdmin,
  trackPaymentSessionStart,
} from "../../src/paymentSessionLogService.ts";
import { sendTelegramHtml } from "../../src/telegram/api.ts";

const htmlMock = vi.mocked(sendTelegramHtml);

describe("Подтверждение оплат из вкладки «Сессии оплаты»", () => {
  let agent: AuthedAgent;

  beforeEach(async () => {
    resetTestData();
    htmlMock.mockClear();
    const app = getTestApp();
    agent = await loginAsAdmin(app);
  });

  it("требует авторизацию для подтверждения сессии", async () => {
    const app = getTestApp();
    const res = await request(app).post("/api/subscription-shop/payment-sessions/nonexistent/confirm").send({});
    expect(res.status).toBe(401);
  });

  it("возвращает 404 для несуществующей сессии", async () => {
    const res = await agent.post("/api/subscription-shop/payment-sessions/missing-id-123/confirm").send({});
    expect(res.status).toBe(404);
    expect(res.body.ok).toBe(false);
    expect(res.body.error).toBe("session_not_found");
  });

  it("подтверждает сессию в статусе «Ждём чек» (awaiting_proof) и активирует подписку/докупку", async () => {
    const tgChatId = 7_111_001;
    const shop = getSubscriptionShop();
    setSubscriptionShop({
      ...shop,
      topup_plans: [{ id: 1, title: "Докупить 60 ГБ", add_gb: 60, price_rub: 80 }],
    });
    const user = createUser({
      name: "OlyaM",
      email: "olyam@tg.vpn",
      tg_id: String(tgChatId),
      total_gb: 100,
      expiry_time: Date.now() + 10 * 86_400_000,
      enable: 1,
    });

    const sessionId = startPaymentAwaitingProof(
      tgChatId,
      tgChatId,
      1,
      "topup",
      user.id,
      undefined,
      { username: "stanislav_makzavtrak" },
    );
    trackPaymentSessionStart(sessionId, "chat");

    const listBefore = await agent.get("/api/subscription-shop/payment-sessions?status=awaiting_proof");
    expect(listBefore.status).toBe(200);
    const listedBefore = (listBefore.body.sessions as Array<Record<string, unknown>>).find((s) => s.id === sessionId);
    expect(listedBefore).toBeDefined();
    expect(listedBefore?.status).toBe("awaiting_proof");
    expect(listedBefore?.can_confirm).toBe(true);

    const confirmRes = await agent.post(`/api/subscription-shop/payment-sessions/${sessionId}/confirm`).send({});
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.ok).toBe(true);
    expect(confirmRes.body.session.status).toBe("confirmed");
    expect(confirmRes.body.session.can_confirm).toBe(false);

    expect(getUser(user.id)?.total_gb).toBe(160);
    expect(getPaymentSession(sessionId)).toBeUndefined();
    expect(htmlMock).toHaveBeenCalled();

    const secondTry = await agent.post(`/api/subscription-shop/payment-sessions/${sessionId}/confirm`).send({});
    expect(secondTry.status).toBe(409);
    expect(secondTry.body.error).toBe("already_confirmed");
  });

  it("подтверждает сессию в статусе «На проверке» (pending_admin) и продлевает подписку", async () => {
    const tgChatId = 7_111_002;
    const shop = getSubscriptionShop();
    setSubscriptionShop({
      ...shop,
      plans: [{ id: 1, title: "Базовый", total_gb: 200, days: 30, price_rub: 199, device_limit_count: 2 }],
    });
    const baseExpiry = Date.now() + 5 * 86_400_000;
    const user = createUser({
      name: "SubUser",
      email: "sub@tg.vpn",
      tg_id: String(tgChatId),
      total_gb: 50,
      expiry_time: baseExpiry,
      enable: 1,
    });

    const sessionId = startPaymentAwaitingProof(
      tgChatId,
      tgChatId,
      1,
      "subscription",
      user.id,
      undefined,
      { username: "pending_user" },
    );
    trackPaymentSessionStart(sessionId, "webapp");
    expect(markPaymentSessionPendingAdmin(sessionId, "webapp")).toBe(true);
    trackPaymentSessionPendingAdmin(sessionId, "webapp", { text: "Чек из WebApp", hasPhoto: true });

    const listBefore = await agent.get("/api/subscription-shop/payment-sessions?status=pending_admin");
    expect(listBefore.status).toBe(200);
    const listedBefore = (listBefore.body.sessions as Array<Record<string, unknown>>).find((s) => s.id === sessionId);
    expect(listedBefore).toBeDefined();
    expect(listedBefore?.status).toBe("pending_admin");
    expect(listedBefore?.can_confirm).toBe(true);

    const confirmRes = await agent.post(`/api/subscription-shop/payment-sessions/${sessionId}/confirm`).send({});
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.ok).toBe(true);
    expect(confirmRes.body.session.status).toBe("confirmed");
    expect(confirmRes.body.session.can_confirm).toBe(false);

    const updated = getUser(user.id)!;
    expect(updated.total_gb).toBe(200);
    expect(updated.expiry_time).toBeGreaterThan(baseExpiry + 25 * 86_400_000);
    expect(getPaymentSession(sessionId)).toBeUndefined();
  });
});
