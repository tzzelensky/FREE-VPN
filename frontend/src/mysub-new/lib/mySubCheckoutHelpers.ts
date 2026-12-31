import type { MySubProfileDto } from "../../api";
import type { MySubWebAppController } from "../types";

const PAY_DRAFT_STORAGE_KEY = "mn_pay_draft";

export type PayDraft = {
  payProduct?: "subscription" | "topup" | "white_lists" | "device_slot" | "combo";
  payPlanId?: number;
  payDurationMonths?: 1 | 3 | 6 | 12;
  promoCodeInput?: string;
  payIsTest?: boolean;
  payIsGift?: boolean;
};

export function readPayDraft(): PayDraft {
  try {
    const raw = window.sessionStorage.getItem(PAY_DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PayDraft;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writePayDraft(draft: PayDraft): void {
  try {
    window.sessionStorage.setItem(PAY_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    /* ignore */
  }
}

export type MySubCheckoutValidationParams = {
  mode: "proof" | "stars";
  data: MySubProfileDto | null;
  payPhoto: File | null;
  salesDisabledForNew: boolean;
  payProduct: MySubWebAppController["payProduct"];
  payIsTest: boolean;
  payIsGift: boolean;
  payTargetId: number;
  payTargetSub: MySubWebAppController["payTargetSub"];
  selectedPlan: MySubWebAppController["selectedPlan"];
  selectedTopUpPlan: MySubWebAppController["selectedTopUpPlan"];
  selectedComboOffer: MySubWebAppController["selectedComboOffer"];
  testPlanAvailable: boolean;
  bulkPayMode: boolean;
  selectedBulkSubIds: number[];
};

export type MySubCheckoutValidationResult =
  | { ok: true }
  | { ok: false; action: "claim_free_test" }
  | { ok: false; message: string };

export function validateMySubCheckout(p: MySubCheckoutValidationParams): MySubCheckoutValidationResult {
  if (!p.data) {
    return {
      ok: false,
      message: p.mode === "proof" ? "Выберите тариф или пакет ГБ и фото чека." : "Выберите тариф или пакет ГБ.",
    };
  }
  if (p.payIsTest && p.data.test_plan?.is_free === true) {
    if (p.mode === "proof") {
      return { ok: false, action: "claim_free_test" };
    }
    return { ok: false, message: "Тестовая подписка бесплатная — она оформляется без оплаты." };
  }
  if (p.mode === "proof" && !p.payPhoto) {
    return { ok: false, message: "Выберите тариф или пакет ГБ и фото чека." };
  }
  if (p.salesDisabledForNew && p.data.subscriptions.length === 0) {
    return { ok: false, message: "Оформление новых подписок временно недоступно." };
  }
  if (p.payProduct === "combo") {
    if (!p.selectedComboOffer) return { ok: false, message: "Выберите комбо-предложение." };
    if (!p.selectedComboOffer.eligible) {
      return { ok: false, message: p.selectedComboOffer.block_reason || "Комбо-предложение недоступно." };
    }
  } else if (p.payProduct === "device_slot") {
    if (!p.payTargetId) return { ok: false, message: "Выберите подписку для докупки места." };
    if (p.mode === "proof" && !p.payPhoto) return { ok: false, message: "Прикрепите фото чека об оплате." };
  } else if (p.payProduct === "white_lists") {
    if (!p.payTargetSub?.whitelist?.can_buy) {
      return {
        ok: false,
        message:
          p.payTargetSub?.whitelist?.status === "active"
            ? "Белые списки уже подключены к этой подписке."
            : p.payTargetSub?.whitelist?.block_reason || p.data.whitelist?.block_reason || "Покупка белых списков недоступна.",
      };
    }
    if (!p.data.subscriptions.length || p.payTargetId <= 0 || !p.payTargetSub) {
      return { ok: false, message: "Выберите активную подписку для подключения белых списков." };
    }
  } else if (p.payProduct === "topup") {
    if (!p.data.subscriptions.length) {
      return { ok: false, message: "Докупка ГБ доступна только при привязанной подписке." };
    }
    if (p.payTargetId <= 0 || !p.payTargetSub) {
      return { ok: false, message: "Выберите подписку, к которой докупаете ГБ." };
    }
    if (p.payTargetSub.total_gb <= 0 || p.payTargetSub.stats.unlimited_traffic) {
      return { ok: false, message: "Докупка ГБ недоступна для безлимитной подписки." };
    }
    if (!p.selectedTopUpPlan) {
      return { ok: false, message: "Выберите пакет докупки." };
    }
  } else if (p.payIsTest) {
    if (!p.testPlanAvailable || !p.data.test_plan) {
      return { ok: false, message: "Тестовая подписка недоступна." };
    }
    if (p.mode === "proof" && p.data.test_plan.is_free === true) {
      return { ok: false, action: "claim_free_test" };
    }
  } else if (!p.selectedPlan) {
    return { ok: false, message: "Выберите тариф." };
  } else if (p.bulkPayMode && p.payProduct === "subscription" && !p.payIsTest && !p.payIsGift && p.data.subscriptions.length >= 2) {
    if (p.selectedBulkSubIds.length === 0) {
      return { ok: false, message: "Выберите хотя бы одну подписку для продления." };
    }
  } else if (p.mode === "proof" && !p.payIsGift && p.payTargetId > 0 && !p.payTargetSub) {
    return { ok: false, message: "Выберите подписку для продления." };
  } else if (p.mode === "proof" && p.payIsGift && p.payProduct === "subscription") {
    if (!p.data.gift_subscription_enabled) {
      return { ok: false, message: "Подарки подписки временно недоступны." };
    }
  }
  return { ok: true };
}

export function buildMySubCheckoutBasePayload(params: {
  initData: string;
  data: MySubProfileDto;
  payProduct: MySubWebAppController["payProduct"];
  payPlanId: number;
  payIsTest: boolean;
  payIsGift: boolean;
  payTargetId: number;
  bulkPayMode: boolean;
  selectedBulkSubIds: number[];
  selectedComboOffer: MySubWebAppController["selectedComboOffer"];
  payComboOfferId: string;
  payDurationMonths: 1 | 3 | 6 | 12;
  promoCode?: string;
}) {
  const {
    initData,
    data,
    payProduct,
    payPlanId,
    payIsTest,
    payIsGift,
    payTargetId,
    bulkPayMode,
    selectedBulkSubIds,
    selectedComboOffer,
    payComboOfferId,
    payDurationMonths,
    promoCode,
  } = params;
  const isBulk = bulkPayMode && payProduct === "subscription" && !payIsTest && !payIsGift && data.subscriptions.length >= 2;
  const giftMode = payIsGift && payProduct === "subscription" && !payIsTest;
  return {
    isBulk,
    giftMode,
    payload: {
      init_data: initData,
      pay_kind: (isBulk ? "bulk_subscription_renewal" : (payIsTest ? "test" : payProduct)) as
        | "subscription"
        | "topup"
        | "test"
        | "white_lists"
        | "device_slot"
        | "combo"
        | "bulk_subscription_renewal",
      user_id:
        isBulk || giftMode
          ? undefined
          : payProduct === "device_slot"
            ? payTargetId
            : payTargetId > 0
              ? payTargetId
              : payProduct === "white_lists"
                ? data.subscriptions[0]?.id
                : undefined,
      user_ids: isBulk ? selectedBulkSubIds : undefined,
      plan_id:
        payIsTest || payProduct === "white_lists" || payProduct === "device_slot"
          ? 1
          : payProduct === "combo"
            ? selectedComboOffer?.plan_id ?? 1
            : payPlanId,
      new_subscription_name:
        giftMode || isBulk
          ? undefined
          : (payProduct === "subscription" || payProduct === "combo") && !payIsTest && payTargetId === 0
            ? ""
            : undefined,
      promo_code: payIsTest || payProduct === "combo" ? undefined : promoCode,
      combo_offer_id: payProduct === "combo" ? payComboOfferId : undefined,
      duration_months: payProduct === "subscription" ? payDurationMonths : undefined,
      is_gift: giftMode || undefined,
    },
  };
}
