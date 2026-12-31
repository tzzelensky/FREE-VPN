import { describe, expect, it } from "vitest";
import {
  clientPaymentBrand,
  clientPaymentKind,
  cloneShopPaymentMethods,
  formatPaymentPhone,
  isHttpUrl,
  isValidPaymentPhone,
  newCustomPaymentMethod,
  normalizePaymentPhone,
} from "./shopPaymentMethods";

describe("shopPaymentMethods", () => {
  it("старый ответ API без флагов: встроенные способы включены, своих нет", () => {
    expect(cloneShopPaymentMethods({ enabled: true, sber_url: "https://s", qr_url: "" })).toEqual({
      enabled: true,
      sber_url: "https://s",
      qr_url: "",
      tbank_enabled: true,
      sber_enabled: true,
      qr_enabled: true,
      custom: [],
    });
    expect(cloneShopPaymentMethods(undefined).enabled).toBe(false);
  });

  it("клон не делит ссылки со своими способами исходника", () => {
    const src = cloneShopPaymentMethods({
      custom: [
        {
          id: "c1a",
          label: "ЮMoney",
          kind: "link",
          url: "https://y",
          phone: "",
          note: "",
          bank_apps_enabled: false,
          enabled: true,
        },
      ],
    });
    const copy = cloneShopPaymentMethods(src);
    copy.custom[0]!.label = "Другое";
    expect(src.custom[0]!.label).toBe("ЮMoney");
  });

  it("новый способ: уникальный id в формате бэкенда, тип «ссылка», включён", () => {
    const a = newCustomPaymentMethod();
    const b = newCustomPaymentMethod();
    expect(a.id).toMatch(/^c[a-z0-9]{2,23}$/);
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({
      label: "",
      kind: "link",
      url: "",
      phone: "",
      note: "",
      bank_apps_enabled: false,
      enabled: true,
    });
  });

  it("старые свои способы без phone/note/bank_apps получают дефолты, тип phone сохраняется", () => {
    const res = cloneShopPaymentMethods({
      custom: [
        { id: "c1a", label: "ЮMoney", kind: "link", url: "https://y", enabled: true } as never,
        {
          id: "c2b",
          label: "Перевод",
          kind: "phone",
          url: "",
          phone: "+79991234567",
          note: "Т-Банк",
          bank_apps_enabled: true,
          enabled: true,
        },
        { id: "c3c", label: "?", kind: "weird", url: "", phone: "", note: "", enabled: true } as never,
      ],
    });
    expect(res.custom[0]).toMatchObject({ phone: "", note: "", bank_apps_enabled: false });
    expect(res.custom[1]).toMatchObject({
      kind: "phone",
      phone: "+79991234567",
      note: "Т-Банк",
      bank_apps_enabled: true,
    });
    expect(res.custom[2]!.kind).toBe("link");
    expect(res.custom[2]!.bank_apps_enabled).toBe(false);
  });

  it("номер телефона: только РФ мобильный 9XX…", () => {
    expect(normalizePaymentPhone("8 (999) 123-45-67")).toBe("+79991234567");
    expect(normalizePaymentPhone("+7 999 123 45 67")).toBe("+79991234567");
    expect(normalizePaymentPhone("9991234567")).toBe("+79991234567");
    expect(normalizePaymentPhone("9091234567")).toBe("+79091234567");
    expect(normalizePaymentPhone("89091234567")).toBe("+79091234567");
    expect(normalizePaymentPhone("+375 29 123-45-67")).toBe("");
    expect(normalizePaymentPhone("4951234567")).toBe("");
    expect(normalizePaymentPhone("  ")).toBe("");
    expect(isValidPaymentPhone("8 999 123-45-67")).toBe(true);
    expect(isValidPaymentPhone("909 123-45-67")).toBe(true);
    expect(isValidPaymentPhone("12345")).toBe(false);
    expect(isValidPaymentPhone("+375291234567")).toBe(false);
    expect(formatPaymentPhone("89991234567")).toBe("+7 999 123-45-67");
    expect(formatPaymentPhone("9091234567")).toBe("+7 909 123-45-67");
  });

  it("brand/kind выводятся из id, если старый бэкенд их не прислал", () => {
    expect(clientPaymentBrand({ id: "tbank", label: "T-Банк", url: "" })).toBe("tbank");
    expect(clientPaymentBrand({ id: "cabc", label: "X", url: "" })).toBe("custom");
    expect(clientPaymentKind({ id: "qr", label: "QR-code", url: "" })).toBe("qr");
    expect(clientPaymentKind({ id: "cabc", label: "X", url: "", kind: "qr" })).toBe("qr");
    expect(clientPaymentKind({ id: "sber", label: "Сбер", url: "" })).toBe("link");
  });

  it("isHttpUrl принимает только http(s)", () => {
    expect(isHttpUrl(" https://pay.example/x ")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("pay.example")).toBe(false);
  });
});
