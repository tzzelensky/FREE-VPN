/** Имя cookie сессии админки (переопределяется через SESSION_COOKIE_NAME). */
export const SESSION_COOKIE_NAME =
  String(process.env.SESSION_COOKIE_NAME ?? "").trim() || "vpnpanel.sid";
