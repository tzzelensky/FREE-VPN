/** Зеркало текста из backend/src/referralRewardOffer.ts (adminGiftTelegramPlain). */
export function previewAdminGiftTelegramText(
  kind: "gb" | "days",
  amount: number,
  userLabel = "подписку",
): string {
  const n = Math.max(1, Math.floor(Number(amount) || 1));
  const name = userLabel.trim() || "подписку";
  return kind === "gb"
    ? `🎁 Подарок от администратора!\n\nВам начислено +${n} ГБ на подписку «${name}».`
    : `🎁 Подарок от администратора!\n\nСрок подписки «${name}» продлён на ${n} дн.`;
}
