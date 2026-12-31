import type {
  ClientPaymentMethodBrand,
  ClientPaymentMethodDto,
  PaymentMethodKind,
  ShopCustomPaymentMethodDto,
  ShopPaymentMethodsDto,
} from "../api";

export const CUSTOM_PAYMENT_METHODS_MAX = 8;
export const CUSTOM_PAYMENT_LABEL_MAX = 32;
export const CUSTOM_PAYMENT_NOTE_MAX = 80;

function normalizeKind(kind: unknown): PaymentMethodKind {
  return kind === "qr" || kind === "phone" ? kind : "link";
}

export function cloneShopPaymentMethods(raw: Partial<ShopPaymentMethodsDto> | null | undefined): ShopPaymentMethodsDto {
  return {
    enabled: raw?.enabled === true,
    sber_url: raw?.sber_url ?? "",
    qr_url: raw?.qr_url ?? "",
    tbank_enabled: raw?.tbank_enabled !== false,
    sber_enabled: raw?.sber_enabled !== false,
    qr_enabled: raw?.qr_enabled !== false,
    custom: (raw?.custom ?? []).map((c) => {
      const kind = normalizeKind(c.kind);
      return {
        ...c,
        phone: c.phone ?? "",
        note: c.note ?? "",
        bank_apps_enabled: kind === "phone" && c.bank_apps_enabled === true,
        enabled: c.enabled !== false,
        kind,
      };
    }),
  };
}

export function newCustomPaymentMethod(): ShopCustomPaymentMethodDto {
  return {
    id: `c${Math.random().toString(36).slice(2, 10)}`,
    label: "",
    kind: "link",
    url: "",
    phone: "",
    note: "",
    bank_apps_enabled: false,
    enabled: true,
  };
}

export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Нормализация РФ мобильного: `909…` / `8909…` / `+7909…` → `+79XXXXXXXXX`.
 * Прочие номера → пустая строка.
 */
export function normalizePaymentPhone(raw: string): string {
  const digits = raw.trim().replace(/\D/g, "").slice(0, 15);
  if (!digits) return "";
  if (digits.length === 10 && digits.startsWith("9")) return `+7${digits}`;
  if (digits.length === 11 && (digits.startsWith("89") || digits.startsWith("79"))) {
    return `+7${digits.slice(1)}`;
  }
  return "";
}

export function isValidPaymentPhone(raw: string): boolean {
  return /^\+79\d{9}$/.test(normalizePaymentPhone(raw));
}

/** `+79991234567` → `+7 999 123-45-67`. */
export function formatPaymentPhone(raw: string): string {
  const phone = normalizePaymentPhone(raw);
  const m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : phone;
}

export function clientPaymentBrand(m: ClientPaymentMethodDto): ClientPaymentMethodBrand {
  if (m.brand) return m.brand;
  return m.id === "tbank" || m.id === "sber" || m.id === "qr" ? m.id : "custom";
}

export function clientPaymentKind(m: ClientPaymentMethodDto): PaymentMethodKind {
  if (m.kind) return m.kind;
  return m.id === "qr" ? "qr" : "link";
}
