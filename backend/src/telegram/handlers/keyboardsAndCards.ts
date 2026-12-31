import { findUsersByTelegramChatId } from "../../db.js";
import { getTelegramPaymentNotifyChatIds } from "../env.js";
import { subscriptionPublicName } from "../format.js";
import { inlineBtn } from "../inlineButtonStyles.js";

function linkedUsers(fromId: number) {
  return findUsersByTelegramChatId(fromId);
}

export function isAdminTg(id: number): boolean {
  return getTelegramPaymentNotifyChatIds().includes(id);
}

export function paymentTargetKeyboard(users: ReturnType<typeof linkedUsers>, kind: "pay" | "gb" | "device") {
  const rows = users.map((u) => [
    inlineBtn(
      subscriptionPublicName(u).slice(0, 58),
      kind === "pay" ? `psel:${u.id}` : kind === "gb" ? `gsel:${u.id}` : `dsel:${u.id}`,
      "pickSubscription",
    ),
  ]);
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function paySubscriptionPickerKeyboard(users: ReturnType<typeof linkedUsers>) {
  const rows: ReturnType<typeof inlineBtn>[][] = [];
  if (users.length > 1) {
    rows.push([
      inlineBtn(`💳 Продлить все подписки (${users.length} шт.)`, "pbulk_all", "menuPay"),
    ]);
  }
  for (const u of users) {
    rows.push([
      inlineBtn(subscriptionPublicName(u).slice(0, 58), `psel:${u.id}`, "pickSubscription"),
    ]);
  }
  rows.push([inlineBtn("🗑 Удалить подписку", "pdel_menu", "deleteSubscription")]);
  rows.push([inlineBtn("➕ Создать новую подписку", "pnew", "createNewSubscription")]);
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function payDeletePickerKeyboard(users: ReturnType<typeof linkedUsers>) {
  const rows = users.map((u) => [
    inlineBtn(`🗑 ${subscriptionPublicName(u)}`.slice(0, 58), `pdelq:${u.id}`, "deleteSubscription"),
  ]);
  rows.push([{ text: "« Назад", callback_data: "pay" }]);
  return { inline_keyboard: rows };
}

export function payDeleteConfirmKeyboard(userId: number) {
  return {
    inline_keyboard: [
      [
        inlineBtn("🟥 Да, удалить", `pdely:${userId}`, "deleteSubscription"),
        { text: "Отмена", callback_data: "pdel_menu" },
      ],
    ],
  };
}

export function cancelNewSubscriptionNameInline() {
  return {
    inline_keyboard: [
      [{ text: "Отмена", callback_data: "pnew_cancel" }],
      [inlineBtn("« В меню", "home", "menuHome")],
    ],
  };
}

export function referralMenuInline() {
  return {
    inline_keyboard: [
      [inlineBtn("Пригласить друга⚡", "ref_send", "inviteFriend")],
      [inlineBtn("« В меню", "home", "menuHome")],
    ],
  };
}

