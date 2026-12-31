import type { MySubRoulettePrizeDto, RouletteGbPiggyDto } from "../../api";
import type { PrizeDisplayInput } from "../../roulettePrizeDisplay";
import { pluralForm } from "../../i18n/translate";
import type { AppLanguage } from "../../i18n/types";

export const SPIN_MS = 3800;
export const SPIN_API_TIMEOUT_MS = 25_000;
export const BUY_API_TIMEOUT_MS = 25_000;
export const CASE_SPIN_CYCLES = 4;
export const WHEEL_SPIN_TURNS = 5;

export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      reject(new Error(message));
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    promise
      .then((value) => {
        window.clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      });
  });
}

function cubicBezierAxis(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

function cubicBezierAxisDeriv(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
}

/**
 * Плавная C∞-кривая прокрутки cubic-bezier(0.14, 0.86, 0.20, 1.0):
 * энергичный разгон без рывков и долгое кинематографичное торможение к призу.
 */
export function spinEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x1 = 0.14;
  const y1 = 0.86;
  const x2 = 0.2;
  const y2 = 1.0;

  let u = t;
  for (let i = 0; i < 6; i++) {
    const err = cubicBezierAxis(u, x1, x2) - t;
    if (Math.abs(err) < 1e-6) break;
    const d = cubicBezierAxisDeriv(u, x1, x2);
    if (d < 1e-6) break;
    u = Math.min(1, Math.max(0, u - err / d));
  }
  // Bisection fallback for extreme precision near boundaries
  if (Math.abs(cubicBezierAxis(u, x1, x2) - t) > 1e-5) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 16; i++) {
      u = (lo + hi) * 0.5;
      if (cubicBezierAxis(u, x1, x2) < t) lo = u;
      else hi = u;
    }
  }
  return cubicBezierAxis(u, y1, y2);
}

export type TicketPurchaseHistoryItem = {
  kind: "ticket_purchase";
  id: string;
  date: string;
  tickets: number;
  payment_type: "subscription_days" | "traffic_gb";
  cost: number;
};

export type RouletteSubscriptionDto = {
  id: number;
  name: string;
  tickets: number;
  total_gb: number;
  expiry_time: number;
  gb_piggy?: RouletteGbPiggyDto | null;
  stats?: {
    remaining_days: number | null;
    remaining_gb?: number | null;
    unlimited_traffic: boolean;
    unlimited_time: boolean;
  };
};

export type BuyPaymentType = "subscription_days" | "traffic_gb";

export type BuyModalStep = "quantity" | "confirm" | null;

export type BuySuccessState = {
  tickets: number;
  cost: number;
  paymentType: BuyPaymentType;
};

export type WinModalState = {
  prize: PrizeDisplayInput;
  lose: boolean;
  winText?: string;
  winSub?: string;
};

export type RouletteGameTab = "wheel" | "buy";

export function toDisplayPrize(p: MySubRoulettePrizeDto): PrizeDisplayInput {
  return {
    type: p.type,
    value: p.value,
    title: p.title,
    icon: p.icon,
    color: p.color,
  };
}

export function ticketsWord(n: number, lang?: AppLanguage): string {
  return pluralForm(lang ?? "ru", n, {
    ru: ["билет", "билета", "билетов"],
    en: ["ticket", "tickets"],
    de: ["Ticket", "Tickets"],
  });
}

export function daysWord(n: number, lang?: AppLanguage): string {
  return pluralForm(lang ?? "ru", n, {
    ru: ["день подписки", "дня подписки", "дней подписки"],
    en: ["day of subscription", "days of subscription"],
    de: ["Abo-Tag", "Abo-Tage"],
  });
}

export function triggerTgHaptic(kind: "light" | "tick" | "win" | "lose"): void {
  try {
    const hf = (
      window as unknown as {
        Telegram?: {
          WebApp?: {
            HapticFeedback?: {
              impactOccurred?: (style: "light" | "medium" | "heavy") => void;
              selectionChanged?: () => void;
              notificationOccurred?: (type: "success" | "warning" | "error") => void;
            };
          };
        };
      }
    ).Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    if (kind === "light") hf.impactOccurred?.("light");
    else if (kind === "tick") hf.selectionChanged?.();
    else if (kind === "win") hf.notificationOccurred?.("success");
    else if (kind === "lose") hf.notificationOccurred?.("warning");
  } catch {
    /* ignore */
  }
}
