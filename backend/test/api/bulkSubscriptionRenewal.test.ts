import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";
import {
  createUser,
  getPaymentSession,
  getSubscriptionShop,
  getUser,
  markPaymentSessionStars,
  setSubscriptionShop,
  startPaymentAwaitingProof,
} from "../../src/db.ts";
import {
  onStarsSuccessfulPayment,
  resolveStarsCheckoutForSession,
} from "../../src/telegramStars.ts";
import {
  applyConfirmedPaymentSession,
  onBulkRenewalChosen,
} from "../../src/telegram/paymentFlow.ts";
import {
  deleteTelegramMessage,
  sendTelegramHtml,
  sendTelegramInvoice,
} from "../../src/telegram/api.ts";

const sendHtmlMock = vi.mocked(sendTelegramHtml);
const deleteMsgMock = vi.mocked(deleteTelegramMessage);
const invoiceMock = vi.mocked(sendTelegramInvoice);

function enableStars(discountPercent = 0): void {
  const cur = getSubscriptionShop();
  setSubscriptionShop({
    ...cur,
    stars: { enabled: true, discount_percent: discountPercent, rub_per_star: 2.0 },
    plans: cur.plans.map((p) => ({
      ...p,
      price_stars: p.id === 1 ? 100 : p.price_stars,
    })),
  });
}

describe("массовая оплата подписок (bulk_subscription_renewal)", () => {
  beforeEach(() => {
    resetTestData();
    sendHtmlMock.mockClear();
    deleteMsgMock.mockClear();
    invoiceMock.mockClear();
  });

  it("корректно рассчитывает цену в Stars за несколько подписок и периоды (1/6/12 мес.)", () => {
    enableStars(0);
    const tgId = 777_100;
    const exp = Date.now() + 5 * 86400_000;
    const u1 = createUser({ name: "Sub 1", tg_id: String(tgId), total_gb: 50, expiry_time: exp });
    const u2 = createUser({ name: "Sub 2", tg_id: String(tgId), total_gb: 50, expiry_time: exp });
    const u3 = createUser({ name: "Sub 3", tg_id: String(tgId), total_gb: 50, expiry_time: exp });

    // 2 подписки * 100 * 1 мес = 200
    const s1 = startPaymentAwaitingProof(
      tgId, tgId, 1, "bulk_subscription_renewal",
      undefined, undefined, undefined, undefined, undefined, 1, false,
      [u1.id, u2.id],
    );
    expect(resolveStarsCheckoutForSession(getPaymentSession(s1)!)).toMatchObject({ stars: 200 });

    // 3 подписки * 100 * 6 мес * 0.9 = 1620
    const s6 = startPaymentAwaitingProof(
      tgId, tgId, 1, "bulk_subscription_renewal",
      undefined, undefined, undefined, undefined, undefined, 6, false,
      [u1.id, u2.id, u3.id],
    );
    expect(resolveStarsCheckoutForSession(getPaymentSession(s6)!)).toMatchObject({ stars: 1620 });

    // 2 подписки * 100 * 12 мес * 0.75 = 1800, плюс глобальная скидка Stars 10% -> 1620
    enableStars(10);
    const s12 = startPaymentAwaitingProof(
      tgId, tgId, 1, "bulk_subscription_renewal",
      undefined, undefined, undefined, undefined, undefined, 12, false,
      [u1.id, u2.id],
    );
    expect(resolveStarsCheckoutForSession(getPaymentSession(s12)!)).toMatchObject({ stars: 1620 });
  });

  it("атомарно продлевает только выбранные подписки при подтверждении платежа", async () => {
    const tgId = 777_200;
    const exp = Date.now() + 5 * 86400_000;
    const u1 = createUser({ name: "Телефон", tg_id: String(tgId), total_gb: 50, expiry_time: exp });
    const u2 = createUser({ name: "Ноутбук", tg_id: String(tgId), total_gb: 50, expiry_time: exp });
    const u3 = createUser({ name: "Планшет", tg_id: String(tgId), total_gb: 50, expiry_time: exp });

    const before1 = u1.expiry_time;
    const before2 = u2.expiry_time;
    const before3 = u3.expiry_time;

    // Выбрали только u1 и u2, u3 оставили без продления
    const sessionId = startPaymentAwaitingProof(
      tgId, tgId, 1, "bulk_subscription_renewal",
      undefined, undefined, { username: "bulkuser" }, undefined, undefined, 1, false,
      [u1.id, u2.id],
    );
    const sess = getPaymentSession(sessionId)!;

    sendHtmlMock.mockResolvedValueOnce(9001); // forming message id
    await applyConfirmedPaymentSession(sess, sessionId);

    const after1 = getUser(u1.id)!;
    const after2 = getUser(u2.id)!;
    const after3 = getUser(u3.id)!;

    expect(after1.expiry_time).toBeGreaterThan(before1);
    expect(after2.expiry_time).toBeGreaterThan(before2);
    expect(after3.expiry_time).toBe(before3);

    // Статус формирования был отправлен и удалён
    expect(deleteMsgMock).toHaveBeenCalledWith(tgId, 9001);
  });

  it("successful_payment для Stars продлевает все подписки и удаляет сообщение о формировании", async () => {
    enableStars(0);
    const tgId = 777_300;
    const exp = Date.now() + 2 * 86400_000;
    const u1 = createUser({ name: "Дом", tg_id: String(tgId), total_gb: 50, expiry_time: exp });
    const u2 = createUser({ name: "Работа", tg_id: String(tgId), total_gb: 50, expiry_time: exp });

    const before1 = u1.expiry_time;
    const before2 = u2.expiry_time;

    const sessionId = startPaymentAwaitingProof(
      tgId, tgId, 1, "bulk_subscription_renewal",
      undefined, undefined, { username: "starbulk" }, undefined, undefined, 1, false,
      [u1.id, u2.id],
    );
    markPaymentSessionStars(sessionId, 200);

    sendHtmlMock.mockResolvedValueOnce(9002);
    await onStarsSuccessfulPayment({
      message: {
        chat: { id: tgId },
        from: { id: tgId, username: "starbulk" },
        successful_payment: {
          currency: "XTR",
          total_amount: 200,
          invoice_payload: `stars:${sessionId}:200`,
          telegram_payment_charge_id: "tg_charge_bulk_1",
        },
      },
    });

    expect(getUser(u1.id)!.expiry_time).toBeGreaterThan(before1);
    expect(getUser(u2.id)!.expiry_time).toBeGreaterThan(before2);
    expect(deleteMsgMock).toHaveBeenCalledWith(tgId, 9002);
  });

  it("onBulkRenewalChosen в боте выставляет единый Stars-инвойс на все подписки пользователя", async () => {
    enableStars(0);
    const tgId = 777_400;
    const exp = Date.now() + 3 * 86400_000;
    createUser({ name: "Устройство 1", tg_id: String(tgId), total_gb: 50, expiry_time: exp });
    createUser({ name: "Устройство 2", tg_id: String(tgId), total_gb: 50, expiry_time: exp });

    invoiceMock.mockResolvedValueOnce({ ok: true, messageId: 1001 });
    await onBulkRenewalChosen(tgId, tgId, 1, 3, "stars", { username: "botbulk" });

    expect(invoiceMock).toHaveBeenCalledTimes(1);
    const [chatArg, invArg] = invoiceMock.mock.calls[0]!;
    expect(chatArg).toBe(tgId);
    // 2 подписки * 100 * 3 мес = 600
    expect(invArg.prices[0]?.amount).toBe(600);
    expect(invArg.title).toContain("2 шт.");
  });
});
