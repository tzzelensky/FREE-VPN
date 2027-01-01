import { readFileSync } from "node:fs";

export function resolveMiniAppUrl(): string {
  const explicit = process.env.TELEGRAM_WEBAPP_URL?.trim();
  const managed = process.env.FREE_VPN_RUNTIME;
  let candidate = explicit || "";
  if (!candidate && managed) {
    const base = process.env.PUBLIC_API_URL?.trim();
    if (base?.startsWith("https://")) candidate = base.replace(/\/+$/, "") + "/mysub";
    else if (Number(process.env.FREE_VPN_MINI_PORT) > 0) {
      try {
        const origin = readFileSync("/run/free-vpn-mini/origin", "utf8").trim();
        if (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)) candidate = origin + "/mysub";
      } catch {
        return "";
      }
    }
  }
  if (!candidate) return "";
  try {
    const u = new URL(candidate);
    if (u.protocol !== "https:" || u.username || u.password ||
        /^(localhost|127\.|0\.0\.0\.0$|\[::1\]$)/i.test(u.hostname)) return "";
    return u.href;
  } catch {
    return "";
  }
}
