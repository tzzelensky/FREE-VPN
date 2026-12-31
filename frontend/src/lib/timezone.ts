/** Часовой пояс по умолчанию (если не задан в настройках UI панели). */
export const DEFAULT_TIMEZONE =
  String(import.meta.env.VITE_DEFAULT_TIMEZONE ?? "").trim() || "UTC";
