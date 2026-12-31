import { getSubscriptionShop, isValidPaymentPhone } from "./db.js";

function panelHostnames(): Set<string> {
  const out = new Set<string>();
  for (const raw of [process.env.PUBLIC_API_URL, process.env.FRONTEND_ORIGIN]) {
    const s = String(raw ?? "").trim();
    if (!s) continue;
    try {
      out.add(new URL(s).hostname.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  return out;
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Корень панели / типичные SPA-маршруты — не страница оплаты. */
function isPanelSiteUrl(candidate: string, panelHosts: Set<string>): boolean {
  try {
    const u = new URL(candidate);
    if (!panelHosts.has(u.hostname.toLowerCase())) return false;
    const path = (u.pathname || "/").replace(/\/+$/, "") || "/";
    if (path === "/") return true;
    const panelPrefixes = [
      "/login",
      "/mysub",
      "/users",
      "/servers",
      "/subscription-shop",
      "/communications",
      "/settings",
      "/panel-updates",
    ];
    return panelPrefixes.some((p) => path === p || path.startsWith(`${p}/`));
  } catch {
    return false;
  }
}

function pickClientPaymentUrl(candidate: string, panelHosts: Set<string>): string {
  if (!candidate || !isHttpUrl(candidate)) return "";
  if (isPanelSiteUrl(candidate, panelHosts)) return "";
  return candidate;
}

export type ClientPaymentMethodBrand = "tbank" | "sber" | "qr" | "custom";

export type ClientPaymentMethodKind = "link" | "qr" | "phone";

export type ClientPaymentMethod = {
  /** `tbank` / `sber` / `qr` или id своего способа (`c…`). */
  id: string;
  label: string;
  /** Для `phone` — пусто. */
  url: string;
  kind: ClientPaymentMethodKind;
  brand: ClientPaymentMethodBrand;
  phone?: string;
  note?: string;
  /** Для `phone`: кнопка выбора банка СБП. */
  bank_apps_enabled?: boolean;
};

type PaymentMethodsShopInput = {
  payment_url?: string;
  payment_methods?: {
    enabled?: boolean;
    sber_url?: string;
    qr_url?: string;
    tbank_enabled?: boolean;
    sber_enabled?: boolean;
    qr_enabled?: boolean;
    custom?: Array<{
      id: string;
      label: string;
      kind: ClientPaymentMethodKind;
      url: string;
      phone?: string;
      note?: string;
      bank_apps_enabled?: boolean;
      enabled?: boolean;
    }>;
  };
};

/** `+79991234567` → `+7 999 123-45-67`; прочие номера — как есть. */
export function formatPaymentPhone(phone: string): string {
  const m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : phone;
}

/**
 * Способы оплаты для клиента. `null` — новые способы выключены (показываем одну ссылку `payment_url`).
 * Выключенные админом способы и способы без валидной ссылки / номера отбрасываются.
 */
export function resolveClientPaymentMethods(shop: PaymentMethodsShopInput = getSubscriptionShop()): ClientPaymentMethod[] | null {
  const cfg = shop.payment_methods;
  if (!cfg?.enabled) return null;
  const panelHosts = panelHostnames();
  const out: ClientPaymentMethod[] = [];
  const pushLinked = (m: ClientPaymentMethod) => {
    const url = pickClientPaymentUrl(m.url.trim(), panelHosts);
    if (url) out.push({ ...m, url });
  };
  if (cfg.tbank_enabled !== false) {
    pushLinked({ id: "tbank", label: "T-Банк", url: String(shop.payment_url ?? ""), kind: "link", brand: "tbank" });
  }
  if (cfg.sber_enabled !== false) {
    pushLinked({ id: "sber", label: "Сбер", url: String(cfg.sber_url ?? ""), kind: "link", brand: "sber" });
  }
  if (cfg.qr_enabled !== false) {
    pushLinked({ id: "qr", label: "QR-code", url: String(cfg.qr_url ?? ""), kind: "qr", brand: "qr" });
  }
  for (const c of cfg.custom ?? []) {
    const label = String(c.label ?? "").trim();
    if (c.enabled === false || !label) continue;
    if (c.kind === "phone") {
      const phone = String(c.phone ?? "");
      if (isValidPaymentPhone(phone)) {
        out.push({
          id: c.id,
          label,
          url: "",
          kind: "phone",
          brand: "custom",
          phone,
          note: String(c.note ?? "").trim(),
          bank_apps_enabled: c.bank_apps_enabled === true,
        });
      }
      continue;
    }
    pushLinked({ id: c.id, label, url: String(c.url ?? ""), kind: c.kind === "qr" ? "qr" : "link", brand: "custom" });
  }
  return out.length > 0 ? out : null;
}

/** URL страницы оплаты для клиента (WebApp / бот). Не отдаём URL панели. */
export function resolveClientPaymentUrl(shopPaymentUrl?: string): string {
  const fromShop = String(shopPaymentUrl ?? getSubscriptionShop().payment_url ?? "").trim();
  const panelHosts = panelHostnames();
  // Важно: бот/вебапп должны использовать ТОЛЬКО вставленную ссылку из магазина.
  // Если поле пустое — возвращаем пусто, чтобы кнопка оплаты была отключена.
  return pickClientPaymentUrl(fromShop, panelHosts);
}
