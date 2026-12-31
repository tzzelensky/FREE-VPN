/** Часовой пояс по умолчанию (если не задан в настройках UI панели). */
export const DEFAULT_TIMEZONE =
  String(process.env.DEFAULT_TIMEZONE ?? "").trim() || "UTC";
