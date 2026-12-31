import type { Router } from "express";
import {
  ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
  exchangeRouletteGbPiggyForTicket,
  getRouletteGbPiggy,
  listRouletteSpinsForTgUser,
  listRouletteTicketPurchasesForTgUser,
  userHasUnlimitedTrafficForRoulette,
} from "../../db.js";
import { notifyRouletteSpinToUser, spinRouletteForUser } from "../../rouletteGame.js";
import { buyRouletteTicketsForUser } from "../../rouletteTicketShop.js";
import { parseTgId, verifyTelegramWebAppInitData } from "../../telegram/webAppInitData.js";
import { pushClientListToAllDeployedServers } from "../../userSync.js";

const ROULETTE_NODE_SYNC_DEBOUNCE_MS = 1500;
let rouletteNodeSyncTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Коалесцируем фоновую синхронизацию VPN-узлов после спинов/покупок билетов,
 * чтобы серия прокрутов не ставила в очередь N тяжёлых SSH-проходов и не тормозила API.
 */
export function scheduleRouletteNodeSync(): void {
  if (rouletteNodeSyncTimer) {
    clearTimeout(rouletteNodeSyncTimer);
  }
  rouletteNodeSyncTimer = setTimeout(() => {
    rouletteNodeSyncTimer = null;
    void pushClientListToAllDeployedServers().catch((e) => {
      console.error("[roulette] push after spin:", e);
    });
  }, ROULETTE_NODE_SYNC_DEBOUNCE_MS);
  rouletteNodeSyncTimer.unref?.();
}

export function shouldSyncServersAfterRouletteSpin(
  prizeType: string | undefined,
  spinStatus: string | undefined,
  wentToPiggy: boolean,
): boolean {
  if (spinStatus !== "success") return false;
  if (prizeType === "subscription_days" || prizeType === "tariff_upgrade") return true;
  if (prizeType === "traffic_gb" && !wentToPiggy) return true;
  return false;
}

export function buildRouletteHistoryDto(tgId: number) {
  return {
    history: listRouletteSpinsForTgUser(tgId, 20).map((s) => ({
      kind: "spin" as const,
      id: s.id,
      date: s.created_at,
      prize: s.prize_title,
      status: s.status,
      error_message: s.error_message,
    })),
    ticket_purchase_history: listRouletteTicketPurchasesForTgUser(tgId, 20).map((t) => ({
      kind: "ticket_purchase" as const,
      id: t.id,
      date: t.created_at,
      tickets: t.amount,
      payment_type: t.source === "purchase_for_days" ? ("subscription_days" as const) : ("traffic_gb" as const),
      cost: t.spent_resource_amount ?? 0,
    })),
  };
}

export function registerMySubRouletteRoutes(router: Router): void {
  router.post("/webapp/roulette/history", async (req, res) => {
    try {
      const initData = String((req.body as { init_data?: unknown })?.init_data ?? "").trim();
      const ver = verifyTelegramWebAppInitData(initData);
      if (!ver.ok) {
        res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
        return;
      }
      const tgId = parseTgId(String(ver.user.id ?? ""));
      if (!tgId) {
        res.status(401).json({ error: "tg_webapp_auth_required", reason: "bad_user_id" });
        return;
      }
      res.json({ ok: true, ...buildRouletteHistoryDto(tgId) });
    } catch (e) {
      console.error("[roulette] history error:", e);
      if (!res.headersSent) res.status(500).json({ error: "Не удалось загрузить историю рулетки." });
    }
  });

  router.post("/webapp/roulette/spin", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { init_data?: unknown; user_id?: unknown };
      const initData = String(body.init_data ?? "").trim();
      const ver = verifyTelegramWebAppInitData(initData);
      if (!ver.ok) {
        res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
        return;
      }
      const tgId = parseTgId(String(ver.user.id ?? ""));
      if (!tgId) {
        res.status(400).json({ error: "bad_payload" });
        return;
      }
      const userId = Math.floor(Number(body.user_id));
      const result = await spinRouletteForUser(tgId, {
        user_id: Number.isFinite(userId) && userId > 0 ? userId : undefined,
      });
      if (!result.ok) {
        const err = result.error ?? "spin_failed";
        if (err.includes("билет") || err.includes("ticket") || err === "no_tickets") {
          res.status(409).json({ error: err });
          return;
        }
        if (err.includes("выключ") || err.includes("disabled")) {
          res.status(403).json({ error: err });
          return;
        }
        res.status(400).json({ error: err });
        return;
      }
      const piggyUserId = result.spin?.user_id;
      const isUnlimitedTraffic = Boolean(piggyUserId && userHasUnlimitedTrafficForRoulette(piggyUserId));
      const piggyGb = isUnlimitedTraffic && piggyUserId ? getRouletteGbPiggy(piggyUserId) : null;

      res.json({
        ok: true,
        prize: result.prize,
        prize_index: result.prize_index,
        tickets_remaining: result.tickets_remaining,
        user_id: piggyUserId,
        spin: result.spin,
        ...(piggyGb != null
          ? {
              gb_piggy: {
                accumulated_gb: piggyGb,
                exchange_threshold: ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
                can_exchange: piggyGb >= ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
              },
            }
          : {}),
      });

      // Отправляем синхронизацию узлов строго после ответа клиенту и только если приз меняет доступ.
      if (shouldSyncServersAfterRouletteSpin(result.prize?.type, result.spin?.status, isUnlimitedTraffic)) {
        scheduleRouletteNodeSync();
      }
    } catch (e) {
      console.error("[roulette] spin error:", e);
      if (!res.headersSent) res.status(500).json({ error: "Ошибка прокрута рулетки. Попробуйте ещё раз." });
    }
  });

  router.post("/webapp/roulette/exchange-piggy", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { init_data?: unknown; user_id?: unknown };
      const initData = String(body.init_data ?? "").trim();
      const ver = verifyTelegramWebAppInitData(initData);
      if (!ver.ok) {
        res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
        return;
      }
      const tgId = parseTgId(String(ver.user.id ?? ""));
      const userId = Math.floor(Number(body.user_id));
      if (!tgId || !Number.isFinite(userId) || userId <= 0) {
        res.status(400).json({ error: "bad_payload" });
        return;
      }
      const result = exchangeRouletteGbPiggyForTicket(tgId, userId);
      if (!result.ok) {
        const code = result.error;
        if (code === "not_enough_gb") {
          res.status(409).json({ error: code });
          return;
        }
        if (code === "piggy_not_available") {
          res.status(403).json({ error: code });
          return;
        }
        res.status(400).json({ error: code });
        return;
      }
      res.json({
        ok: true,
        tickets_remaining: result.tickets_remaining,
        gb_piggy: {
          accumulated_gb: result.accumulated_gb,
          exchange_threshold: ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
          can_exchange: result.accumulated_gb >= ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
        },
      });
    } catch (e) {
      console.error("[roulette] exchange-piggy error:", e);
      if (!res.headersSent) res.status(500).json({ error: "Не удалось обменять копилку." });
    }
  });

  router.post("/webapp/roulette/notify", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { init_data?: unknown; spin_id?: unknown };
      const initData = String(body.init_data ?? "").trim();
      const ver = verifyTelegramWebAppInitData(initData);
      if (!ver.ok) {
        res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
        return;
      }
      const tgId = parseTgId(String(ver.user.id ?? ""));
      const spinId = Math.floor(Number(body.spin_id));
      if (!tgId || !Number.isFinite(spinId) || spinId <= 0) {
        res.status(400).json({ error: "bad_payload" });
        return;
      }
      const result = await notifyRouletteSpinToUser(tgId, spinId);
      if (!result.ok) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json({ ok: true });
    } catch (e) {
      console.error("[roulette] notify error:", e);
      if (!res.headersSent) res.status(500).json({ error: "Не удалось отправить уведомление." });
    }
  });

  router.post("/webapp/roulette/buy-tickets", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { init_data?: unknown; paymentType?: unknown; tickets?: unknown; user_id?: unknown };
      const initData = String(body.init_data ?? "").trim();
      const ver = verifyTelegramWebAppInitData(initData);
      if (!ver.ok) {
        res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
        return;
      }
      const tgId = parseTgId(String(ver.user.id ?? ""));
      if (!tgId) {
        res.status(400).json({ error: "bad_payload" });
        return;
      }
      const paymentRaw = String(body.paymentType ?? "").trim();
      if (paymentRaw !== "subscription_days" && paymentRaw !== "traffic_gb") {
        res.status(400).json({ error: "Некорректный способ оплаты." });
        return;
      }
      const tickets = Math.floor(Number(body.tickets) || 0);
      if (tickets <= 0) {
        res.status(400).json({ error: "Укажите количество билетов." });
        return;
      }

      const userId = Math.floor(Number(body.user_id));
      const result = await buyRouletteTicketsForUser(
        tgId,
        paymentRaw,
        tickets,
        Number.isFinite(userId) && userId > 0 ? userId : undefined,
      );
      if (!result.ok) {
        const err = result.error;
        if (err.includes("выключ") || err.includes("отключен")) {
          res.status(403).json({ error: err });
          return;
        }
        if (err.includes("Недостаточно") || err.includes("безлимит") || err.includes("Минималь") || err.includes("Максималь")) {
          res.status(409).json({ error: err });
          return;
        }
        res.status(400).json({ error: err });
        return;
      }

      res.json({
        ok: true,
        tickets_count: result.tickets_count,
        tickets_added: result.tickets_added,
        cost: result.cost,
        payment_type: result.payment_type,
        remaining_days: result.remaining_days,
        remaining_gb: result.remaining_gb,
      });

      // Не блокируем ответ WebApp синхронизацией узлов — коалесцируем фоновый sync.
      scheduleRouletteNodeSync();
    } catch (e) {
      console.error("[roulette] buy-tickets error:", e);
      if (!res.headersSent) res.status(500).json({ error: "Ошибка покупки билетов. Попробуйте ещё раз." });
    }
  });
}
