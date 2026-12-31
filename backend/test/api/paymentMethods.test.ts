import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createUser,
  getSubscriptionShop,
  normalizeSubscriptionShop,
  setSubscriptionShop,
  type ShopPaymentMethodsConfig,
} from "../../src/db.ts";
import { resolveClientPaymentMethods } from "../../src/paymentUrl.ts";
import { sendTelegramHtml, sendTelegramPhotoBinary } from "../../src/telegram/api.ts";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.ts";
import { onGbTopUpPlanChosen, onTestSubscriptionGet, onVpnPlanChosen } from "../../src/telegram/paymentFlow.ts";

const TBANK = "https://www.tbank.ru/cf/pay-vpn";
const SBER = "https://messenger.online.sberbank.ru/sl/pay-vpn";
const QR = "https://qr.nspk.ru/AS1A0000TEST?type=02&bank=100000000004";
const YOO = "https://yoomoney.ru/to/4100000000";
const SBP_QR = "https://qr.nspk.ru/BD2B0000SBP?type=01&bank=100000000111";
const PHONE = "+79991234567";

function phoneMethod(patch: Partial<ShopPaymentMethodsConfig["custom"][number]> = {}): ShopPaymentMethodsConfig["custom"][number] {
  return {
    id: "cphone1",
    label: "По номеру",
    kind: "phone",
    url: "",
    phone: PHONE,
    note: "Т-Банк · Иван И.",
    bank_apps_enabled: false,
    enabled: true,
    ...patch,
  };
}

type Button = { text: string; url?: string; callback_data?: string; style?: string };
type Markup = { inline_keyboard: Button[][] };

const htmlMock = vi.mocked(sendTelegramHtml);
const photoMock = vi.mocked(sendTelegramPhotoBinary);

const DEFAULT_METHODS: ShopPaymentMethodsConfig = {
  enabled: false,
  sber_url: "",
  qr_url: "",
  tbank_enabled: true,
  sber_enabled: true,
  qr_enabled: true,
  custom: [],
};

const ALL_ON = { ...DEFAULT_METHODS, enabled: true, sber_url: SBER, qr_url: QR };

function configureShop(patch: {
  payment_url?: string;
  methods?: Partial<ShopPaymentMethodsConfig>;
  test_plan?: Partial<ReturnType<typeof getSubscriptionShop>["test_plan"]>;
}): void {
  const cur = getSubscriptionShop();
  setSubscriptionShop({
    ...cur,
    payment_url: patch.payment_url ?? cur.payment_url,
    payment_methods: { ...cur.payment_methods, ...(patch.methods ?? {}) },
    test_plan: { ...cur.test_plan, ...(patch.test_plan ?? {}) },
  });
}

function lastHtmlCall(chatId: number): { html: string; markup: Markup } {
  const calls = htmlMock.mock.calls.filter((c) => c[0] === chatId);
  const last = calls[calls.length - 1];
  if (!last) throw new Error(`sendTelegramHtml не вызывался для чата ${chatId}`);
  return { html: String(last[1]), markup: last[2] as Markup };
}

function allButtons(markup: Markup): Button[] {
  return markup.inline_keyboard.flat();
}

async function pressCallback(tg: number, data: string, updateId: number): Promise<void> {
  await handleTelegramUpdate({
    update_id: updateId,
    callback_query: {
      id: `cq-${updateId}`,
      from: { id: tg, first_name: "Payer" },
      message: { message_id: 10 + updateId, chat: { id: tg } },
      data,
    },
  });
}

const OLD_BACK_HOME: Markup = { inline_keyboard: [[{ text: "« В меню", callback_data: "home", style: "primary" }]] };

let nextTg = 7_100_000;
const newTgId = () => ++nextTg;

describe("способы оплаты: конфигурация магазина", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("без поля payment_methods новые способы выключены, встроенные способы включены", () => {
    const shop = normalizeSubscriptionShop({ payment_url: TBANK });
    expect(shop.payment_methods).toEqual(DEFAULT_METHODS);
  });

  it("старый конфиг без флагов способов: все встроенные способы считаются включёнными", () => {
    const shop = normalizeSubscriptionShop({ payment_methods: { enabled: true, sber_url: SBER, qr_url: QR } });
    expect(shop.payment_methods).toEqual(ALL_ON);
  });

  it("нормализация чистит мусор и обрезает пробелы", () => {
    const shop = normalizeSubscriptionShop({
      payment_methods: { enabled: "1", sber_url: `  ${SBER}  `, qr_url: 42, sber_enabled: false, qr_enabled: 0 },
    });
    expect(shop.payment_methods).toEqual({
      ...DEFAULT_METHODS,
      enabled: true,
      sber_url: SBER,
      sber_enabled: false,
      qr_enabled: false,
    });
  });

  it("свои способы: валидные id сохраняются, мусор отбрасывается, максимум 8", () => {
    const shop = normalizeSubscriptionShop({
      payment_methods: {
        enabled: true,
        custom: [
          { id: "cyoo01", label: "  ЮMoney  ", kind: "link", url: ` ${YOO} ` },
          { id: "BAD ID", label: "СБП", kind: "qr", url: SBP_QR, enabled: false },
          { id: "cyoo01", label: "Дубль", kind: "weird", url: YOO },
          { label: "", url: "" },
          "мусор",
          { label: "Очень длинное название способа оплаты для клиента", url: YOO },
        ],
      },
    });
    const custom = shop.payment_methods.custom;
    expect(custom).toHaveLength(4);
    expect(custom[0]).toEqual({
      id: "cyoo01",
      label: "ЮMoney",
      kind: "link",
      url: YOO,
      phone: "",
      note: "",
      bank_apps_enabled: false,
      enabled: true,
    });
    expect(custom[1]).toMatchObject({ label: "СБП", kind: "qr", url: SBP_QR, enabled: false });
    expect(custom[1]!.id).toMatch(/^c[a-z0-9]+$/);
    expect(custom[2]).toMatchObject({ label: "Дубль", kind: "link" });
    expect(custom[2]!.id).not.toBe("cyoo01");
    expect(custom[3]!.label).toHaveLength(32);

    const many = normalizeSubscriptionShop({
      payment_methods: { custom: Array.from({ length: 12 }, (_, i) => ({ label: `Способ ${i}`, url: YOO })) },
    });
    expect(many.payment_methods.custom).toHaveLength(8);
  });

  it("способ «по номеру телефона»: только РФ мобильный 9XX…, bank_apps по умолчанию выкл", () => {
    const shop = normalizeSubscriptionShop({
      payment_methods: {
        custom: [
          {
            id: "cphone1",
            label: "По номеру",
            kind: "phone",
            phone: "8 (999) 123-45-67",
            note: "  Т-Банк   ·  Иван И. ",
            bank_apps_enabled: true,
          },
          { id: "cphone2", label: "Беларусь", kind: "phone", phone: "+375 29 123-45-67" },
          { id: "cphone3", label: "Без кода", kind: "phone", phone: "909 123 45 67" },
          { id: "cphone4", label: "Городской", kind: "phone", phone: "4951234567" },
        ],
      },
    });
    expect(shop.payment_methods.custom.map((c) => [c.kind, c.phone, c.note, c.bank_apps_enabled])).toEqual([
      ["phone", PHONE, "Т-Банк · Иван И.", true],
      ["phone", "", "", false],
      ["phone", "+79091234567", "", false],
      ["phone", "", "", false],
    ]);
  });

  it("resolveClientPaymentMethods: телефон отдаётся с номером и подписью в порядке своих способов, неверный номер скрыт", () => {
    const res = resolveClientPaymentMethods({
      payment_url: TBANK,
      payment_methods: {
        ...ALL_ON,
        sber_enabled: false,
        qr_enabled: false,
        custom: [
          phoneMethod(),
          { id: "cyoo01", label: "ЮMoney", kind: "link", url: YOO, phone: "", note: "", enabled: true },
          phoneMethod({ id: "cbad02", label: "Плохой", phone: "+123" }),
          phoneMethod({ id: "coff03", label: "Скрытый", enabled: false }),
        ],
      },
    });
    expect(res).toEqual([
      { id: "tbank", label: "T-Банк", url: TBANK, kind: "link", brand: "tbank" },
      {
        id: "cphone1",
        label: "По номеру",
        url: "",
        kind: "phone",
        brand: "custom",
        phone: PHONE,
        note: "Т-Банк · Иван И.",
        bank_apps_enabled: false,
      },
      { id: "cyoo01", label: "ЮMoney", url: YOO, kind: "link", brand: "custom" },
    ]);
  });

  it("resolveClientPaymentMethods: выключено — null", () => {
    expect(resolveClientPaymentMethods({ payment_url: TBANK, payment_methods: { ...ALL_ON, enabled: false } })).toBeNull();
  });

  it("resolveClientPaymentMethods: порядок T-Банк, Сбер, QR-code, затем свои", () => {
    const res = resolveClientPaymentMethods({
      payment_url: TBANK,
      payment_methods: {
        ...ALL_ON,
        custom: [
          { id: "cyoo01", label: "ЮMoney", kind: "link", url: YOO, enabled: true },
          { id: "csbp01", label: "СБП", kind: "qr", url: SBP_QR, enabled: true },
        ],
      },
    });
    expect(res).toEqual([
      { id: "tbank", label: "T-Банк", url: TBANK, kind: "link", brand: "tbank" },
      { id: "sber", label: "Сбер", url: SBER, kind: "link", brand: "sber" },
      { id: "qr", label: "QR-code", url: QR, kind: "qr", brand: "qr" },
      { id: "cyoo01", label: "ЮMoney", url: YOO, kind: "link", brand: "custom" },
      { id: "csbp01", label: "СБП", url: SBP_QR, kind: "qr", brand: "custom" },
    ]);
  });

  it("resolveClientPaymentMethods: выключенные админом способы скрыты", () => {
    const res = resolveClientPaymentMethods({
      payment_url: TBANK,
      payment_methods: {
        ...ALL_ON,
        sber_enabled: false,
        custom: [
          { id: "cyoo01", label: "ЮMoney", kind: "link", url: YOO, enabled: false },
          { id: "csbp01", label: "СБП", kind: "qr", url: SBP_QR, enabled: true },
        ],
      },
    });
    expect(res?.map((m) => m.id)).toEqual(["tbank", "qr", "csbp01"]);

    const onlyCustom = resolveClientPaymentMethods({
      payment_url: TBANK,
      payment_methods: {
        ...ALL_ON,
        tbank_enabled: false,
        sber_enabled: false,
        qr_enabled: false,
        custom: [{ id: "cyoo01", label: "ЮMoney", kind: "link", url: YOO, enabled: true }],
      },
    });
    expect(onlyCustom?.map((m) => m.id)).toEqual(["cyoo01"]);

    const allOff = resolveClientPaymentMethods({
      payment_url: TBANK,
      payment_methods: { ...ALL_ON, tbank_enabled: false, sber_enabled: false, qr_enabled: false },
    });
    expect(allOff).toBeNull();
  });

  it("resolveClientPaymentMethods: пустые, невалидные и ссылки на панель отбрасываются", () => {
    const res = resolveClientPaymentMethods({
      payment_url: "",
      payment_methods: {
        ...ALL_ON,
        sber_url: "ftp://bad.example/pay",
        qr_url: "http://127.0.0.1:5173/",
        custom: [{ id: "cbad01", label: "Плохой", kind: "link", url: "javascript:alert(1)", enabled: true }],
      },
    });
    expect(res).toBeNull();
    const onlySber = resolveClientPaymentMethods({
      payment_url: "not a url",
      payment_methods: { ...ALL_ON, qr_url: "" },
    });
    expect(onlySber?.map((m) => m.id)).toEqual(["sber"]);
  });
});

describe("способы оплаты: API панели", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("PUT/GET /api/subscription-shop сохраняет payment_methods со своими способами", async () => {
    const agent = await loginAsAdmin(getTestApp());
    const cur = (await agent.get("/api/subscription-shop").expect(200)).body;
    expect(cur.payment_methods).toEqual(DEFAULT_METHODS);

    const next = {
      ...ALL_ON,
      sber_enabled: false,
      custom: [
        {
          id: "cyoo01",
          label: "ЮMoney",
          kind: "link" as const,
          url: YOO,
          phone: "",
          note: "",
          bank_apps_enabled: false,
          enabled: true,
        },
        {
          id: "cphone1",
          label: "По номеру",
          kind: "phone" as const,
          url: "",
          phone: PHONE,
          note: "Т-Банк · Иван И.",
          bank_apps_enabled: true,
          enabled: true,
        },
      ],
    };
    await agent.put("/api/subscription-shop").send({ ...cur, payment_url: TBANK, payment_methods: next }).expect(200);
    const saved = (await agent.get("/api/subscription-shop").expect(200)).body;
    expect(saved.payment_url).toBe(TBANK);
    expect(saved.payment_methods).toEqual(next);
  });

  it("PUT без payment_methods (вкладка «Тестовая») не сбрасывает способы оплаты", async () => {
    const agent = await loginAsAdmin(getTestApp());
    const custom = [
      {
        id: "cyoo01",
        label: "ЮMoney",
        kind: "link" as const,
        url: YOO,
        phone: "",
        note: "",
        bank_apps_enabled: false,
        enabled: true,
      },
    ];
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, custom } });
    const { payment_methods: _drop, ...withoutMethods } = getSubscriptionShop();
    await agent.put("/api/subscription-shop").send(withoutMethods).expect(200);
    expect(getSubscriptionShop().payment_methods).toEqual({ ...ALL_ON, custom });
  });

  it("профиль WebApp отдаёт payment_methods только при включённом флаге и без скрытых способов", async () => {
    const agent = await loginAsAdmin(getTestApp());
    const tg = newTgId();
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, enabled: false } });
    const off = (await agent.get(`/api/mysub/admin/webapp-profile/${tg}`).expect(200)).body;
    expect(off.payment_url).toBe(TBANK);
    expect(off.payment_methods).toBeNull();

    configureShop({ methods: { enabled: true } });
    const on = (await agent.get(`/api/mysub/admin/webapp-profile/${tg}`).expect(200)).body;
    expect(on.payment_methods.map((m: { id: string }) => m.id)).toEqual(["tbank", "sber", "qr"]);

    configureShop({
      methods: { sber_enabled: false, custom: [{ id: "csbp01", label: "СБП", kind: "qr", url: SBP_QR, enabled: true }] },
    });
    const custom = (await agent.get(`/api/mysub/admin/webapp-profile/${tg}`).expect(200)).body;
    expect(custom.payment_methods).toEqual([
      { id: "tbank", label: "T-Банк", url: TBANK, kind: "link", brand: "tbank" },
      { id: "qr", label: "QR-code", url: QR, kind: "qr", brand: "qr" },
      { id: "csbp01", label: "СБП", url: SBP_QR, kind: "qr", brand: "custom" },
    ]);
  });
});

describe("способы оплаты: бот", () => {
  beforeEach(() => {
    resetTestData();
    htmlMock.mockClear();
    photoMock.mockClear();
  });

  it("флаг выключен — подписка: старая ссылка и кнопка «В меню»", async () => {
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, enabled: false } });
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 1);
    const { html, markup } = lastHtmlCall(tg);
    expect(html).toContain(`<b>Ссылка для оплаты:</b>\n<a href="${TBANK}">${TBANK}</a>\n\n`);
    expect(html).toContain("В комментарии к переводу укажите <b>только номер тарифа</b>");
    expect(html).not.toContain("Выберите способ оплаты");
    expect(markup).toEqual(OLD_BACK_HOME);
  });

  it("флаг выключен — тестовая подписка и докупка ГБ без изменений", async () => {
    configureShop({ payment_url: TBANK, methods: { enabled: false }, test_plan: { enabled: true, is_free: false, price_rub: 10 } });
    const guest = newTgId();
    await onTestSubscriptionGet(guest, guest);
    const test = lastHtmlCall(guest);
    expect(test.html).toContain(`<b>Ссылка для оплаты:</b>\n<a href="${TBANK}">${TBANK}</a>`);
    expect(test.html).toContain("укажите слово <b>тест</b>");
    expect(test.markup).toEqual(OLD_BACK_HOME);

    const owner = newTgId();
    createUser({ name: "gb-owner", tg_id: String(owner), total_gb: 100, enable: 1 });
    await onGbTopUpPlanChosen(owner, owner, 1);
    const topup = lastHtmlCall(owner);
    expect(topup.html).toContain(`<b>Ссылка для оплаты:</b>\n<a href="${TBANK}">${TBANK}</a>`);
    expect(topup.html).toContain("номер пакета докупки");
    expect(topup.markup).toEqual(OLD_BACK_HOME);
  });

  it("флаг выключен — выключенный T-Банк не ломает старую ссылку", async () => {
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, enabled: false, tbank_enabled: false } });
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 1);
    expect(lastHtmlCall(tg).html).toContain(`<a href="${TBANK}">${TBANK}</a>`);
  });

  it("флаг включён — кнопки T-Банк, Сбер и QR-code вместо ссылки", async () => {
    configureShop({ payment_url: TBANK, methods: ALL_ON });
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 2);
    const { html, markup } = lastHtmlCall(tg);
    expect(html).toContain("Выберите способ оплаты");
    expect(html).not.toContain("Ссылка для оплаты");
    expect(html).toContain("В комментарии к переводу укажите <b>только номер тарифа</b>");
    expect(markup.inline_keyboard.map((row) => row.map((b) => b.url ?? b.callback_data))).toEqual([
      [TBANK, SBER],
      ["payqr"],
      ["home"],
    ]);
  });

  it("выключенный Сбер не показывается в боте", async () => {
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, sber_enabled: false } });
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 1);
    const buttons = allButtons(lastHtmlCall(tg).markup);
    expect(buttons.some((b) => b.text.includes("Сбер"))).toBe(false);
    expect(buttons.map((b) => b.url ?? b.callback_data)).toEqual([TBANK, "payqr", "home"]);
  });

  it("свои способы: ссылка — url-кнопка с названием, QR — колбэк payqr:<id>", async () => {
    configureShop({
      payment_url: TBANK,
      methods: {
        ...ALL_ON,
        custom: [
          { id: "cyoo01", label: "ЮMoney", kind: "link", url: YOO, enabled: true },
          { id: "csbp01", label: "СБП", kind: "qr", url: SBP_QR, enabled: true },
          { id: "coff01", label: "Скрытый", kind: "link", url: YOO, enabled: false },
        ],
      },
    });
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 1);
    const { markup } = lastHtmlCall(tg);
    expect(markup.inline_keyboard.map((row) => row.map((b) => b.text))).toEqual([
      ["🟡 T-Банк", "🟢 Сбер"],
      ["🔗 ЮMoney"],
      ["📷 QR-code", "📷 СБП"],
      ["« В меню"],
    ]);
    const buttons = allButtons(markup);
    expect(buttons.find((b) => b.text === "🔗 ЮMoney")?.url).toBe(YOO);
    expect(buttons.find((b) => b.text === "📷 СБП")?.callback_data).toBe("payqr:csbp01");
  });

  it("флаг включён, но Сбер и QR не заданы — только кнопка T-Банк", async () => {
    configureShop({ payment_url: TBANK, methods: { ...DEFAULT_METHODS, enabled: true } });
    const owner = newTgId();
    createUser({ name: "gb-owner-2", tg_id: String(owner), total_gb: 50, enable: 1 });
    await onGbTopUpPlanChosen(owner, owner, 2);
    const buttons = allButtons(lastHtmlCall(owner).markup);
    expect(buttons.map((b) => b.url ?? b.callback_data)).toEqual([TBANK, "home"]);
  });

  it("кнопка QR-code присылает PNG с чистым QR и ссылкой в подписи", async () => {
    configureShop({ payment_url: TBANK, methods: ALL_ON });
    const tg = newTgId();
    await pressCallback(tg, "payqr", 1);
    expect(photoMock).toHaveBeenCalledTimes(1);
    const [chatId, bytes, opts] = photoMock.mock.calls[0]!;
    expect(chatId).toBe(tg);
    expect(Buffer.from(bytes).subarray(0, 4).toString("binary")).toBe("\x89PNG");
    expect(opts?.mimeType).toBe("image/png");
    expect(opts?.caption).toContain("Оплата по QR-коду");
    expect(opts?.caption).toContain(QR.replace(/&/g, "&amp;"));
    const markup = opts?.reply_markup as Markup;
    expect(markup.inline_keyboard[0]![0]!.url).toBe(QR);
  });

  it("свой QR-способ присылает PNG со своим названием и своей ссылкой", async () => {
    configureShop({
      payment_url: TBANK,
      methods: { ...ALL_ON, custom: [{ id: "csbp01", label: "СБП <Альфа>", kind: "qr", url: SBP_QR, enabled: true }] },
    });
    const tg = newTgId();
    await pressCallback(tg, "payqr:csbp01", 2);
    expect(photoMock).toHaveBeenCalledTimes(1);
    const opts = photoMock.mock.calls[0]![2];
    expect(opts?.caption).toContain("Оплата: СБП &lt;Альфа&gt;");
    expect(opts?.caption).toContain(SBP_QR.replace(/&/g, "&amp;"));
    expect((opts?.reply_markup as Markup).inline_keyboard[0]![0]!.url).toBe(SBP_QR);
  });

  it("QR выключенного или неизвестного способа — понятное сообщение без фото", async () => {
    configureShop({
      payment_url: TBANK,
      methods: { ...ALL_ON, qr_enabled: false, custom: [{ id: "csbp01", label: "СБП", kind: "qr", url: SBP_QR, enabled: false }] },
    });
    const tg = newTgId();
    await pressCallback(tg, "payqr", 3);
    await pressCallback(tg, "payqr:csbp01", 4);
    await pressCallback(tg, "payqr:cnope00", 5);
    expect(photoMock).not.toHaveBeenCalled();
    const texts = htmlMock.mock.calls.filter((c) => c[0] === tg).map((c) => String(c[1]));
    expect(texts.filter((t) => t.includes("QR-код для оплаты сейчас недоступен"))).toHaveLength(3);
  });

  it("телефон: кнопка 📱 в отдельном ряду после QR, по нажатию — номер и кнопка копирования", async () => {
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, custom: [phoneMethod()] } });
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 1);
    const { markup } = lastHtmlCall(tg);
    expect(markup.inline_keyboard.map((row) => row.map((b) => b.text))).toEqual([
      ["🟡 T-Банк", "🟢 Сбер"],
      ["📷 QR-code"],
      ["📱 По номеру"],
      ["« В меню"],
    ]);
    expect(allButtons(markup).find((b) => b.text === "📱 По номеру")?.callback_data).toBe("payphone:cphone1");

    await pressCallback(tg, "payphone:cphone1", 7);
    const { html, markup: phoneMarkup } = lastHtmlCall(tg);
    expect(html).toContain("<b>📱 По номеру</b>");
    expect(html).toContain("<code>+7 999 123-45-67</code>");
    expect(html).toContain("Т-Банк · Иван И.");
    expect(html).toContain("скриншот или фото чека");
    expect(phoneMarkup).toEqual({
      inline_keyboard: [
        [{ text: "📋 Скопировать номер", copy_text: { text: PHONE } }],
        [
          { text: "💰 Сумма: 100 ₽", copy_text: { text: "100" } },
          { text: "💬 Комментарий", copy_text: { text: "1" } },
        ],
      ],
    });
  });

  it("телефон выключенного или неизвестного способа — понятное сообщение", async () => {
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, custom: [phoneMethod({ enabled: false })] } });
    const tg = newTgId();
    await pressCallback(tg, "payphone:cphone1", 8);
    expect(lastHtmlCall(tg).html).toContain("Оплата по номеру телефона сейчас недоступна");
    await pressCallback(tg, "payphone:cnope00", 9);
    expect(lastHtmlCall(tg).html).toContain("Оплата по номеру телефона сейчас недоступна");
  });

  it("кнопка QR-code при выключенных способах — понятное сообщение без фото", async () => {
    configureShop({ payment_url: TBANK, methods: { ...ALL_ON, enabled: false } });
    const tg = newTgId();
    await pressCallback(tg, "payqr", 6);
    expect(photoMock).not.toHaveBeenCalled();
    expect(lastHtmlCall(tg).html).toContain("QR-код для оплаты сейчас недоступен");
  });
});
