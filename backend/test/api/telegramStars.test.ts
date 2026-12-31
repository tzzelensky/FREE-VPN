import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { getWhitelistPurchaseSettings } from "../../src/whitelistPurchaseService.js";
import { saveWhitelistPurchaseSettings } from "../../src/whitelistVaultDb.js";
import {
  claimStarsPaymentSession,
  createPromoCode,
  getPaymentSession,
  getSubscriptionShop,
  listPaymentSessions,
  listPromoCodeUsages,
  markPaymentSessionStars,
  markPromoCodeUsageAppliedBySessionId,
  mutate,
  normalizeSubscriptionShop,
  registerPromoCodeUsage,
  setSubscriptionShop,
  startPaymentAwaitingProof,
  updatePromoCode,
  type PaymentSessionRow,
} from "../../src/db.ts";
import {
  onStarsPreCheckout,
  onStarsSuccessfulPayment,
  resolveStarsCheckoutForSession,
} from "../../src/telegramStars.ts";
import {
  answerPreCheckoutQuery,
  deleteTelegramMessage,
  sendTelegramHtml,
  sendTelegramInvoice,
} from "../../src/telegram/api.ts";

const invoiceMock = vi.mocked(sendTelegramInvoice);
const preCheckoutMock = vi.mocked(answerPreCheckoutQuery);
const sendHtmlMock = vi.mocked(sendTelegramHtml);
const deleteMsgMock = vi.mocked(deleteTelegramMessage);

function enableStars(discountPercent = 0): void {
  const cur = getSubscriptionShop();
  setSubscriptionShop({
    ...cur,
    stars: { enabled: true, discount_percent: discountPercent },
    plans: cur.plans.map((p) => ({ ...p, price_stars: p.id === 1 ? 100 : p.price_stars })),
  });
}

function sessionForStars(
  kind: PaymentSessionRow["kind"],
  patch: Partial<PaymentSessionRow> = {},
): PaymentSessionRow {
  const id = startPaymentAwaitingProof(555_001, 555_001, 1, kind, undefined, undefined, {
    username: "staruser",
  });
  markPaymentSessionStars(id, 100);
  const sess = getPaymentSession(id)!;
  // применяем patch через прямой доступ к store нельзя — создаём с нужными полями при создании
  void patch;
  return sess;
}

describe("telegram stars: конфиг и нормализация", () => {
  beforeEach(() => resetTestData());

  it("stars выключены по умолчанию", () => {
    const shop = normalizeSubscriptionShop({});
    expect(shop.stars).toEqual({ enabled: false, discount_percent: 0, rub_per_star: 2.0 });
  });

  it("клэмпит discount_percent и enabled", () => {
    const shop = normalizeSubscriptionShop({
      stars: { enabled: true, discount_percent: 250 },
    });
    expect(shop.stars.enabled).toBe(true);
    expect(shop.stars.discount_percent).toBeLessThanOrEqual(90);
  });
});

describe("telegram stars: расчёт цены", () => {
  beforeEach(() => {
    resetTestData();
    invoiceMock.mockClear();
    preCheckoutMock.mockClear();
  });

  it("null когда stars выключены", () => {
    const sess = sessionForStars("subscription");
    expect(resolveStarsCheckoutForSession(sess)).toBeNull();
  });

  it("базовая цена тарифа за 1 месяц", () => {
    enableStars();
    const sess = sessionForStars("subscription");
    const r = resolveStarsCheckoutForSession(sess);
    expect(r).toMatchObject({ stars: 100 });
  });

  it("6 месяцев: 100×6−10% = 540", () => {
    enableStars();
    const id = startPaymentAwaitingProof(555_002, 555_002, 1, "subscription", undefined, undefined, undefined, undefined, undefined, 6);
    markPaymentSessionStars(id, 540);
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).toMatchObject({ stars: 540 });
  });

  it("12 месяцев: 100×12−25% = 900", () => {
    enableStars();
    const id = startPaymentAwaitingProof(555_003, 555_003, 1, "subscription", undefined, undefined, undefined, undefined, undefined, 12);
    markPaymentSessionStars(id, 900);
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).toMatchObject({ stars: 900 });
  });

  it("скидка рулетки применяется", () => {
    enableStars();
    const id = startPaymentAwaitingProof(555_004, 555_004, 1, "subscription", undefined, undefined, undefined, {
      roulette_discount_percent: 10,
    });
    markPaymentSessionStars(id, 90);
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).toMatchObject({ stars: 90 });
  });

  it("скидка реферала применяется, когда рулетки нет", () => {
    enableStars();
    const id = startPaymentAwaitingProof(555_005, 555_005, 1, "subscription", undefined, undefined, undefined, {
      discount_percent: 20,
    });
    markPaymentSessionStars(id, 80);
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).toMatchObject({ stars: 80 });
  });

  it("percent-промокод применяется к Stars", () => {
    enableStars();
    createPromoCode({
      name: "Stars promo",
      code: "STARSP20",
      type: "percent",
      discount_percent: 20,
      max_uses_total: 100,
      one_time_per_user: false,
      active: true,
    });
    const id = startPaymentAwaitingProof(555_006, 555_006, 1, "subscription");
    const promo = getSubscriptionShop(); // ensure store init
    void promo;
    registerPromoCodeUsage({
      code: "STARSP20",
      tg_user_id: 555_006,
      session_id: id,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 240,
      discount_rub: 60,
    });
    markPaymentSessionStars(id, 80);
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).toMatchObject({ stars: 80 });
  });

  it("глобальная скидка stars.discount_percent применяется последней", () => {
    enableStars(10);
    const sess = sessionForStars("subscription");
    const r = resolveStarsCheckoutForSession(sess);
    expect(r).toMatchObject({ stars: 90 });
  });

  it("price_stars=0 → ошибка «не настроена»", () => {
    const cur = getSubscriptionShop();
    setSubscriptionShop({
      ...cur,
      stars: { enabled: true, discount_percent: 0 },
      plans: cur.plans.map((p) => ({ ...p, price_stars: 0 })),
    });
    const sess = sessionForStars("subscription");
    const r = resolveStarsCheckoutForSession(sess);
    expect(r).toHaveProperty("error");
  });

  it("скидка 98% и 99% формирует минимум 1 ⭐, не падает в 0 или ошибку", () => {
    enableStars(10);
    createPromoCode({
      name: "Huge Promo 99",
      code: "PROMO99",
      type: "percent",
      discount_percent: 99,
      max_uses_total: 100,
      one_time_per_user: false,
      active: true,
    });
    const id = startPaymentAwaitingProof(555_010, 555_010, 1, "subscription");
    registerPromoCodeUsage({
      code: "PROMO99",
      tg_user_id: 555_010,
      session_id: id,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 3,
      discount_rub: 297,
    });
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).not.toHaveProperty("error");
    expect(r).toMatchObject({ stars: 1 });
  });

  it("скидка 100% формирует минимум 1 ⭐", () => {
    enableStars(0);
    createPromoCode({
      name: "Free Promo 100",
      code: "FREE100",
      type: "percent",
      discount_percent: 100,
      max_uses_total: 100,
      one_time_per_user: false,
      active: true,
    });
    const id = startPaymentAwaitingProof(555_011, 555_011, 1, "subscription");
    registerPromoCodeUsage({
      code: "FREE100",
      tg_user_id: 555_011,
      session_id: id,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 0,
      discount_rub: 300,
    });
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).not.toHaveProperty("error");
    expect(r).toMatchObject({ stars: 1 });
  });

  it("комбинация скидки промокода и глобальной скидки считается без промежуточного округления в 0", () => {
    enableStars(10); // 10% global discount
    createPromoCode({
      name: "Promo 50",
      code: "PROMO50",
      type: "percent",
      discount_percent: 50,
      active: true,
    });
    // plan 1 base = 3 stars
    const cur = getSubscriptionShop();
    setSubscriptionShop({
      ...cur,
      plans: cur.plans.map((p) => (p.id === 1 ? { ...p, price_stars: 3 } : p)),
    });
    const id = startPaymentAwaitingProof(555_012, 555_012, 1, "subscription");
    registerPromoCodeUsage({
      code: "PROMO50",
      tg_user_id: 555_012,
      session_id: id,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 150,
      discount_rub: 150,
    });
    // 3 - 50% = 1.5; 1.5 - 10% = 1.35; Math.ceil(1.35) = 2
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).not.toHaveProperty("error");
    expect(r).toMatchObject({ stars: 2 });
  });

  it("topup берёт price_stars пакета", () => {
    const cur = getSubscriptionShop();
    setSubscriptionShop({
      ...cur,
      stars: { enabled: true, discount_percent: 0 },
      topup_plans: cur.topup_plans.map((p) => ({ ...p, price_stars: p.id === 1 ? 50 : 0 })),
    });
    const id = startPaymentAwaitingProof(555_007, 555_007, 1, "topup", 1);
    markPaymentSessionStars(id, 50);
    const r = resolveStarsCheckoutForSession(getPaymentSession(id)!);
    expect(r).toMatchObject({ stars: 50 });
  });
});

describe("telegram stars: жизненный цикл платежа", () => {
  beforeEach(() => {
    resetTestData();
    invoiceMock.mockClear();
    preCheckoutMock.mockClear();
  });

  it("markPaymentSessionStars ставит provider/amount, claim атомарен", () => {
    enableStars();
    const sess = sessionForStars("subscription");
    expect(sess.provider).toBe("stars");
    expect(sess.stars_amount).toBe(100);
    const claimed = claimStarsPaymentSession(sess.id);
    expect(claimed?.status).toBe("confirming");
    // повторный claim — undefined (идемпотентность)
    expect(claimStarsPaymentSession(sess.id)).toBeUndefined();
  });

  it("pre_checkout подтверждает валидный инвойс", async () => {
    enableStars();
    const sess = sessionForStars("subscription");
    await onStarsPreCheckout({
      pre_checkout_query: {
        id: "pcq1",
        from: { id: 555_001 },
        invoice_payload: `stars:${sess.id}:100`,
        currency: "XTR",
        total_amount: 100,
      },
    });
    expect(preCheckoutMock).toHaveBeenCalledWith("pcq1", true, undefined);
  });

  it("pre_checkout отклоняет неверную сумму", async () => {
    enableStars();
    const sess = sessionForStars("subscription");
    await onStarsPreCheckout({
      pre_checkout_query: {
        id: "pcq2",
        from: { id: 555_001 },
        invoice_payload: `stars:${sess.id}:999`,
        currency: "XTR",
        total_amount: 999,
      },
    });
    expect(preCheckoutMock).toHaveBeenCalledWith("pcq2", false, expect.any(String));
  });

  it("successful_payment активирует покупку один раз", async () => {
    enableStars();
    const id = startPaymentAwaitingProof(555_008, 555_008, 1, "subscription", undefined, undefined, {
      username: "starbuyer",
    });
    markPaymentSessionStars(id, 100);
    const upd = {
      message: {
        chat: { id: 555_008 },
        from: { id: 555_008 },
        successful_payment: {
          invoice_payload: `stars:${id}:100`,
          total_amount: 100,
          currency: "XTR",
        },
      },
    };
    await onStarsSuccessfulPayment(upd);
    expect(getPaymentSession(id)).toBeUndefined(); // архивирована после активации
    // повторная доставка update — ничего не делает
    await onStarsSuccessfulPayment(upd);
    expect(preCheckoutMock).not.toHaveBeenCalled();
  });

  it("requirement 4: мгновенно шлёт сообщение 'формируется', удаляет его и присылает подписку", async () => {
    enableStars();
    sendHtmlMock.mockClear();
    deleteMsgMock.mockClear();

    const id = startPaymentAwaitingProof(555_009, 555_009, 1, "subscription", undefined, undefined, {
      username: "starbuyer2",
    });
    markPaymentSessionStars(id, 100);

    const upd = {
      message: {
        chat: { id: 555_009 },
        from: { id: 555_009 },
        successful_payment: {
          invoice_payload: `stars:${id}:100`,
          total_amount: 100,
          currency: "XTR",
        },
      },
    };

    await onStarsSuccessfulPayment(upd);

    // 1. sendHtmlMock должен быть вызван минимум 2 раза:
    //    1) "⏳ Оплата Stars получена! Формируем вашу подписку..."
    //    2) Финальное сообщение с подпиской
    expect(sendHtmlMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    const firstCallText = String(sendHtmlMock.mock.calls[0]?.[1] ?? "");
    expect(firstCallText).toContain("Формируем вашу подписку");

    // 2. deleteMsgMock должен быть вызван для удаления формирующегося сообщения
    expect(deleteMsgMock).toHaveBeenCalledWith(555_009, 12345);

    // 3. Последнее сообщение — подтверждение подписки
    const lastCallText = String(sendHtmlMock.mock.calls[sendHtmlMock.mock.calls.length - 1]?.[1] ?? "");
    expect(lastCallText).toContain("Оплата подтверждена");
  });

  it("pre_checkout отклоняет платеж, если одноразовый промокод уже был использован", async () => {
    enableStars();
    const promo = createPromoCode({
      name: "One-time promo",
      code: "ONETIME1",
      type: "percent",
      discount_percent: 50,
      one_time_per_user: false,
      max_uses_per_user: 2,
      active: true,
    });
    // Сессия 1: инвойс выписан
    const prevId = startPaymentAwaitingProof(555_999, 555_020, 1, "subscription");
    registerPromoCodeUsage({
      code: "ONETIME1",
      tg_user_id: 555_020,
      session_id: prevId,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 150,
      discount_rub: 150,
    });

    // Сессия 2: параллельный инвойс выписан до оплаты первого
    const newId = startPaymentAwaitingProof(555_020, 555_020, 1, "subscription");
    registerPromoCodeUsage({
      code: "ONETIME1",
      tg_user_id: 555_020,
      session_id: newId,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 150,
      discount_rub: 150,
    });
    markPaymentSessionStars(newId, 50);

    // Теперь промокод переведен в one_time_per_user, а Сессия 1 оплачена и applied
    updatePromoCode(promo.id, { one_time_per_user: true });
    markPromoCodeUsageAppliedBySessionId(prevId);

    // Пользователь пытается оплатить Сессию 2 через Telegram Stars
    preCheckoutMock.mockClear();
    await onStarsPreCheckout({
      pre_checkout_query: {
        id: "pcq_reject_promo",
        from: { id: 555_020 },
        invoice_payload: `stars:${newId}:50`,
        currency: "XTR",
        total_amount: 50,
      },
    });

    expect(preCheckoutMock).toHaveBeenCalledWith(
      "pcq_reject_promo",
      false,
      expect.stringContaining("Промокод уже был использован"),
    );
  });
});

describe("telegram stars webapp: защита от повторного использования одноразового промокода", () => {
  beforeEach(() => {
    resetTestData();
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    invoiceMock.mockClear();
    preCheckoutMock.mockClear();
  });

  it("при создании нового счёта по одноразовому промокоду предыдущая незавершённая сессия аннулируется", async () => {
    enableStars();
    createPromoCode({
      name: "Once 80",
      code: "ONCE80",
      type: "percent",
      discount_percent: 80,
      one_time_per_user: true,
      max_uses_per_user: 1,
      active: true,
    });
    const app = getTestApp();
    const req = request(app);

    // 1-й запрос инвойса
    const res1 = await req.post("/api/mysub/webapp/stars-checkout").send({
      init_data: "local-dev:777001",
      plan_id: 1,
      promo_code: "ONCE80",
      duration_months: 1,
    });
    expect(res1.status).toBe(200);
    expect(res1.body.ok).toBe(true);
    expect(res1.body.promo_consumed).toBe(true);

    const sessionsAfterFirst = listPaymentSessions().filter((s) => s.tg_user_id === 777001);
    expect(sessionsAfterFirst.length).toBe(1);
    const firstSessionId = sessionsAfterFirst[0]!.id;

    // 2-й запрос инвойса (пользователь нажал снова, не оплатив первый)
    const res2 = await req.post("/api/mysub/webapp/stars-checkout").send({
      init_data: "local-dev:777001",
      plan_id: 1,
      promo_code: "ONCE80",
      duration_months: 1,
    });
    expect(res2.status).toBe(200);
    expect(res2.body.ok).toBe(true);

    const sessionsAfterSecond = listPaymentSessions().filter((s) => s.tg_user_id === 777001);
    // Предыдущая сессия должна быть аннулирована (удалена из активных сессий)
    expect(sessionsAfterSecond.some((s) => s.id === firstSessionId)).toBe(false);
    expect(sessionsAfterSecond.length).toBe(1);
  });

  it("после оплаты счёта с одноразовым промокодом нельзя создать новый платёж", async () => {
    enableStars();
    createPromoCode({
      name: "Once 80",
      code: "ONCE80",
      type: "percent",
      discount_percent: 80,
      one_time_per_user: true,
      max_uses_per_user: 1,
      active: true,
    });
    const app = getTestApp();
    const req = request(app);

    const res1 = await req.post("/api/mysub/webapp/stars-checkout").send({
      init_data: "local-dev:777002",
      plan_id: 1,
      promo_code: "ONCE80",
      duration_months: 1,
    });
    expect(res1.status).toBe(200);

    const sess = listPaymentSessions().find((s) => s.tg_user_id === 777002)!;
    expect(sess).toBeDefined();

    // Симулируем успешную оплату в Telegram
    await onStarsSuccessfulPayment({
      message: {
        chat: { id: 777002 },
        from: { id: 777002 },
        successful_payment: {
          invoice_payload: `stars:${sess.id}:${sess.stars_amount}`,
          total_amount: sess.stars_amount!,
          currency: "XTR",
        },
      },
    });

    // Пытаемся создать новый инвойс с тем же одноразовым промокодом
    const res2 = await req.post("/api/mysub/webapp/stars-checkout").send({
      init_data: "local-dev:777002",
      plan_id: 1,
      promo_code: "ONCE80",
      duration_months: 1,
    });
    expect(res2.status).toBe(409);
    expect(res2.body.error).toBe("promo_already_used");
  });

  it("повторный preview промокода при наличии незавершённого счёта аннулирует старый счёт и отдаёт расчёт", async () => {
    enableStars();
    createPromoCode({
      name: "Once 80",
      code: "ONCE80",
      type: "percent",
      discount_percent: 80,
      one_time_per_user: true,
      max_uses_per_user: 1,
      active: true,
    });
    const app = getTestApp();
    const req = request(app);

    // 1-й запрос инвойса
    const res1 = await req.post("/api/mysub/webapp/stars-checkout").send({
      init_data: "local-dev:777003",
      plan_id: 1,
      promo_code: "ONCE80",
      duration_months: 1,
    });
    expect(res1.status).toBe(200);

    // Пользователь вернулся в WebApp и ввёл промокод заново (preview)
    const resPrev = await req.post("/api/mysub/webapp/promo/preview").send({
      init_data: "local-dev:777003",
      code: "ONCE80",
      original_price_rub: 300,
      plan_id: 1,
      purchase_kind: "subscription",
    });
    expect(resPrev.status).toBe(200);
    expect(resPrev.body.discount_percent).toBe(80);

    // Старый незавершённый счёт должен быть аннулирован
    const sessions = listPaymentSessions().filter((s) => s.tg_user_id === 777003);
    expect(sessions.length).toBe(0);
  });

  it("pre_checkout_query при подтверждении одного счёта аннулирует другие ожидающие сессии этого промокода", async () => {
    enableStars();
    const promo = createPromoCode({
      name: "Once 80",
      code: "ONCE80",
      type: "percent",
      discount_percent: 80,
      one_time_per_user: true,
      max_uses_per_user: 1,
      active: true,
    });
    // Сессия 1 (в chat1) и сессия 2 (в chat2)
    const id1 = startPaymentAwaitingProof(777004, 777004, 1, "subscription");
    markPaymentSessionStars(id1, 20);
    registerPromoCodeUsage({
      code: promo.code,
      tg_user_id: 777004,
      session_id: id1,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 60,
      discount_rub: 240,
    });

    const id2 = startPaymentAwaitingProof(888004, 777004, 1, "subscription");
    markPaymentSessionStars(id2, 20);
    mutate((store) => {
      store.promo_code_usages = store.promo_code_usages ?? [];
      store.promo_code_usages.push({
        id: "usage_test_s2",
        promo_id: promo.id,
        promo_code: promo.code,
        tg_user_id: 777004,
        session_id: id2,
        plan_id: 1,
        plan_title: "Тариф 1",
        original_price_rub: 300,
        final_price_rub: 60,
        discount_rub: 240,
        status: "reserved",
        applied_at: new Date().toISOString(),
      });
    });

    // Пользователь нажал оплатить сессию 1
    preCheckoutMock.mockClear();
    await onStarsPreCheckout({
      pre_checkout_query: {
        id: "pcq_s1",
        from: { id: 777004 },
        invoice_payload: `stars:${id1}:20`,
        currency: "XTR",
        total_amount: 20,
      },
    });
    expect(preCheckoutMock).toHaveBeenCalledWith("pcq_s1", true, undefined);

    // Сессия 2 должна быть аннулирована прямо на этапе pre_checkout_query сессии 1!
    expect(getPaymentSession(id2)).toBeUndefined();
  });

  it("pre_checkout_query отклоняет оплату, если другая сессия по промокоду уже в процессе подтверждения (confirming)", async () => {
    enableStars();
    const promo = createPromoCode({
      name: "Once 80",
      code: "ONCE80",
      type: "percent",
      discount_percent: 80,
      one_time_per_user: true,
      max_uses_per_user: 1,
      active: true,
    });
    // Сессия 1 уже переведена в confirming
    const id1 = startPaymentAwaitingProof(777005, 777005, 1, "subscription");
    markPaymentSessionStars(id1, 20);
    registerPromoCodeUsage({
      code: promo.code,
      tg_user_id: 777005,
      session_id: id1,
      plan_id: 1,
      plan_title: "Тариф 1",
      original_price_rub: 300,
      final_price_rub: 60,
      discount_rub: 240,
    });
    claimStarsPaymentSession(id1); // статус стал confirming

    // Сессия 2 (симулируем открытый инвойс у пользователя)
    const id2 = startPaymentAwaitingProof(888005, 777005, 1, "subscription");
    markPaymentSessionStars(id2, 20);
    mutate((store) => {
      store.promo_code_usages = store.promo_code_usages ?? [];
      store.promo_code_usages.push({
        id: "usage_test_2",
        promo_id: promo.id,
        promo_code: promo.code,
        tg_user_id: 777005,
        session_id: id2,
        plan_id: 1,
        plan_title: "Тариф 1",
        original_price_rub: 300,
        final_price_rub: 60,
        discount_rub: 240,
        status: "reserved",
        applied_at: new Date().toISOString(),
      });
    });

    preCheckoutMock.mockClear();
    await onStarsPreCheckout({
      pre_checkout_query: {
        id: "pcq_s2",
        from: { id: 777005 },
        invoice_payload: `stars:${id2}:20`,
        currency: "XTR",
        total_amount: 20,
      },
    });
    expect(preCheckoutMock).toHaveBeenCalledWith(
      "pcq_s2",
      false,
      expect.stringContaining("уже обрабатывается"),
    );
  });
});

describe("telegram stars: пересчёт цен по курсу и скидке", () => {
  beforeEach(() => resetTestData());

  it("POST /api/subscription-shop/recalculate-stars пересчитывает подписки, докупки ГБ и БС", async () => {
    const app = getTestApp();
    const admin = await loginAsAdmin(app);

    // Устанавливаем цену БС в рублях
    saveWhitelistPurchaseSettings({ price_rub: 150 });

    // Курс 1 ⭐ = 2.0 ₽, скидка 10%
    const res = await admin
      .post("/api/subscription-shop/recalculate-stars")
      .send({ rub_per_star: 2.0, discount_percent: 10, mode: "dynamic" })
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.shop.stars.enabled).toBe(true);
    expect(res.body.shop.stars.rub_per_star).toBe(2.0);
    expect(res.body.shop.stars.discount_percent).toBe(10);

    // Подписки пересчитаны
    const shop = getSubscriptionShop();
    const plan1 = shop.plans.find((p) => p.id === 1)!;
    expect(plan1.price_stars).toBe(Math.max(1, Math.round(plan1.price_rub / 2.0)));

    // БС пересчитан: 150 / 2 = 75
    const wl = getWhitelistPurchaseSettings();
    expect(wl.price_stars).toBe(75);
  });
});
