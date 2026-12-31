import type { FileStore } from "./types.js";

const SESSION_ABANDONED_MS = 7 * 86_400_000;
const MAX_SUPPORT_APPEALS = 2000;
const MAX_DEVICE_TOUCH_ENTRIES = 5000;

/** Периодическая очистка брошенных сессий, старых обращений и кэша касаний устройств. */
export function pruneStoreBeforeWrite(
  store: FileStore,
  lastDeviceTouchPersistAt: Map<string, number>,
  deviceTouchIntervalMs: number,
): void {
  if (Array.isArray(store.payment_sessions) && store.payment_sessions.length > 50) {
    const cutoffMs = Date.now() - SESSION_ABANDONED_MS;
    store.payment_sessions = store.payment_sessions.filter((s) => {
      if (s.status !== "awaiting_proof") return true;
      const ts = Date.parse(s.created_at);
      return !Number.isFinite(ts) || ts >= cutoffMs;
    });
  }
  if (Array.isArray(store.support_appeals) && store.support_appeals.length > MAX_SUPPORT_APPEALS) {
    store.support_appeals = store.support_appeals.slice(-MAX_SUPPORT_APPEALS);
  }
  if (lastDeviceTouchPersistAt.size > MAX_DEVICE_TOUCH_ENTRIES) {
    const staleBefore = Date.now() - deviceTouchIntervalMs * 2;
    for (const [k, ts] of lastDeviceTouchPersistAt) {
      if (ts < staleBefore) lastDeviceTouchPersistAt.delete(k);
    }
  }
}
