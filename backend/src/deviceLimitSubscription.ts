/** Утилиты IP для подписки (метаданные устройств, не для лимита). */

export function normalizeClientIp(raw: string | undefined | null): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (s.startsWith("::ffff:")) return s.slice(7);
  return s;
}

/**
 * Client IP for rate-limits / metadata.
 * Prefer Express `req.ip` (requires `trust proxy` + nginx setting
 * `X-Forwarded-For $remote_addr`). Do not read XFF/X-Real-IP directly —
 * clients can spoof those headers and bypass login rate limits.
 */
export function getRequestClientIp(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}): string {
  if (req.ip) return normalizeClientIp(req.ip);
  return normalizeClientIp(req.socket?.remoteAddress);
}
