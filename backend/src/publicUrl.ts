/**
 * Единый резолвер публичного базового URL панели (без завершающего «/»).
 * Корректно обрабатывает пустые строки в .env, поочерёдно проверяя:
 * PUBLIC_API_URL → origin TELEGRAM_WEBAPP_URL → origin FRONTEND_ORIGIN → http://localhost:<PORT>.
 */
export function resolvePublicBaseUrl(): string {
  const pub = String(process.env.PUBLIC_API_URL ?? "").trim().replace(/\/+$/, "");
  if (pub) return pub;

  for (const raw of [process.env.TELEGRAM_WEBAPP_URL, process.env.FRONTEND_ORIGIN]) {
    const candidate = String(raw ?? "").trim();
    if (!candidate) continue;
    try {
      const u = new URL(candidate);
      if (u.protocol === "http:" || u.protocol === "https:") {
        return u.origin.replace(/\/+$/, "");
      }
    } catch {
      /* ignore invalid URL */
    }
  }

  const port = Number(process.env.PORT);
  const effectivePort = Number.isFinite(port) && port > 0 ? Math.floor(port) : 4000;
  return `http://localhost:${effectivePort}`;
}
