import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PdfAutoCheckSettings from "./PdfAutoCheckSettings";
import { searchHomeIndex } from "../homeSearchIndex";
import type { ShopPaymentMethodsDto } from "../api";

const emptyMethods: ShopPaymentMethodsDto = {
  enabled: true,
  sber_url: "",
  qr_url: "",
  tbank_enabled: true,
  sber_enabled: true,
  qr_enabled: true,
  custom: [],
};

describe("PdfAutoCheckSettings & home search", () => {
  it("renders disabled state cleanly", () => {
    const html = renderToStaticMarkup(
      <PdfAutoCheckSettings
        value={{ enabled: false, recipients: [], max_age_minutes: 120, notify_admin_on_auto_confirm: true }}
        paymentMethods={emptyMethods}
        onChange={() => {}}
      />,
    );
    expect(html).toContain("Автопроверка чеков (PDF и скриншоты)");
    expect(html).toContain("Выключено");
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain("Не настроен получатель");
    expect(html).toContain("Проверить распознавание чека (скриншот или PDF)");
    expect(html).toContain("Показать журнал авто-чеков");
  });

  it("renders warning when enabled without recipients or phone methods and shows screenshot vision toggle", () => {
    const html = renderToStaticMarkup(
      <PdfAutoCheckSettings
        value={{ enabled: true, screenshots_enabled: true, recipients: [], max_age_minutes: 120, notify_admin_on_auto_confirm: true }}
        paymentMethods={emptyMethods}
        onChange={() => {}}
      />,
    );
    expect(html).toContain("Включено");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Не настроен получатель");
    expect(html).toContain("Распознавать скриншоты и фото");
  });

  it("renders configured recipients and auto-picked phone from payment methods", () => {
    const html = renderToStaticMarkup(
      <PdfAutoCheckSettings
        value={{
          enabled: true,
          recipients: ["Иван И."],
          max_age_minutes: 60,
          notify_admin_on_auto_confirm: true,
        }}
        paymentMethods={{
          ...emptyMethods,
          custom: [
            {
              id: "cphone01",
              label: "По номеру",
              kind: "phone",
              url: "",
              phone: "+79991234567",
              note: "Т-Банк или СберБанк",
              bank_apps_enabled: true,
              enabled: true,
            },
          ],
        }}
        onChange={() => {}}
      />,
    );
    expect(html).not.toContain("Не настроен получатель");
    expect(html).toContain("+7 999 123-45-67");
    expect(html).toContain("Иван И.");
    expect(html).toContain("из способов оплаты");
  });

  it("is discoverable via home search index", () => {
    const hits = searchHomeIndex({
      query: "скриншот чека",
      visibleKeys: new Set(["subscription_shop"]),
      users: [],
      servers: [],
    });
    expect(
      hits.some(
        (h) =>
          h.path === "/subscription-shop/settings#shop-pdf-auto-check" &&
          h.title === "Автопроверка чеков (PDF и скриншоты)",
      ),
    ).toBe(true);
  });
});
