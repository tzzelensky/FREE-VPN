import { telegramDeleteWebhook, telegramGetUpdates } from "./api.js";
import { setTimeout as delay } from "node:timers/promises";
import { explicitTelegramPolling, getTelegramBotToken } from "./env.js";
import { handleTelegramUpdate } from "./handleUpdate.js";

type Update = { update_id: number };

function asUpdate(raw: unknown): Update | null {
  if (raw && typeof raw === "object" && "update_id" in raw) {
    const id = (raw as { update_id: unknown }).update_id;
    if (typeof id === "number" && Number.isFinite(id)) return { update_id: id };
  }
  return null;
}

/** Each receiver owns its offset. Never acknowledge one bot's updates on another bot. */
export async function startTelegramLongPolling(signal: AbortSignal): Promise<void> {
  const token = getTelegramBotToken();
  if (!token || signal.aborted) return;
  // Only an explicit polling configuration authorizes removing an existing webhook.
  if (explicitTelegramPolling()) {
    try {
      await telegramDeleteWebhook();
    } catch (e) {
      console.error("[telegram] deleteWebhook:", e instanceof Error ? e.message : e);
    }
  }
  const active = () => !signal.aborted && getTelegramBotToken() === token;
  let offset = 0;
  console.log("[telegram] Запущен приём сообщений через getUpdates.");
  while (active()) {
    try {
      const batch = await telegramGetUpdates(offset, signal);
      for (const raw of batch) {
        if (!active()) return;
        const u = asUpdate(raw);
        if (!u) continue;
        try {
          await handleTelegramUpdate(raw);
        } catch (err) {
          console.error("[telegram] handle update:", err instanceof Error ? err.message : err);
        }
        offset = u.update_id + 1;
      }
    } catch (e) {
      if (!active()) return;
      const message = e instanceof Error ? e.message : String(e);
      const conflict = /conflict|webhook|other getUpdates/i.test(message);
      console.error("[telegram] getUpdates:", conflict
        ? "Конфликт. Проверьте активный вебхук и другие запущенные экземпляры бота."
        : message);
      await delay(conflict ? 60000 : 3500, undefined, { signal }).catch(() => undefined);
    }
  }
}
