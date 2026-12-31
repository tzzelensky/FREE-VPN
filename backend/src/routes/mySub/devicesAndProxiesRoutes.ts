import type { Router } from "express";
import {
  addUserDeviceSlot,
  findUsersByTelegramChatId,
  removeUserDeviceSlot,
  renameUserDeviceSlot,
} from "../../db.js";
import { isDeviceLimitActiveForUser } from "../../deviceLimitEffective.js";
import { subscriptionDeviceInfoForWebApp } from "../../deviceLimitWebApp.js";
import { publicSubUrl } from "../../subscriptionUrl.js";
import { parseTgId, verifyTelegramWebAppInitData } from "../../telegram/webAppInitData.js";

export function registerMySubDevicesAndProxiesRoutes(router: Router): void {
  router.post("/webapp/devices/add", async (req, res) => {
    const initData = String((req.body as { init_data?: unknown })?.init_data ?? "").trim();
    const ver = verifyTelegramWebAppInitData(initData);
    if (!ver.ok) {
      res.status(401).json({ error: "tg_webapp_auth_required" });
      return;
    }
    const tgId = parseTgId(String(ver.user.id ?? ""));
    if (!tgId) {
      res.status(401).json({ error: "tg_webapp_auth_required" });
      return;
    }
    const userId = Math.floor(Number((req.body as { user_id?: unknown })?.user_id) || 0);
    const linked = findUsersByTelegramChatId(tgId);
    const u = linked.find((x) => x.id === userId);
    if (!u) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const label = String((req.body as { label?: unknown })?.label ?? "").trim();
    if (!isDeviceLimitActiveForUser(u)) {
      res.status(400).json({ error: "device_limit_disabled" });
      return;
    }
    const result = addUserDeviceSlot(u.id, label || undefined);
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      device: {
        id: result.slot!.id,
        device_name: result.slot!.device_name,
        subscription_url: publicSubUrl(result.user!.sub_token, result.slot!.id),
      },
      devices: subscriptionDeviceInfoForWebApp(result.user!),
    });
  });

  router.patch("/webapp/devices/rename", async (req, res) => {
    const initData = String((req.body as { init_data?: unknown })?.init_data ?? "").trim();
    const ver = verifyTelegramWebAppInitData(initData);
    if (!ver.ok) {
      res.status(401).json({ error: "tg_webapp_auth_required" });
      return;
    }
    const tgId = parseTgId(String(ver.user.id ?? ""));
    if (!tgId) {
      res.status(401).json({ error: "tg_webapp_auth_required" });
      return;
    }
    const userId = Math.floor(Number((req.body as { user_id?: unknown })?.user_id) || 0);
    const deviceId = String((req.body as { device_id?: unknown })?.device_id ?? "").trim();
    const name = String((req.body as { name?: unknown })?.name ?? "").trim();
    const linked = findUsersByTelegramChatId(tgId);
    if (!linked.some((x) => x.id === userId)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const next = renameUserDeviceSlot(userId, deviceId, name);
    if (!next) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ devices: subscriptionDeviceInfoForWebApp(next) });
  });

  router.delete("/webapp/devices/remove", async (req, res) => {
    const initData = String((req.body as { init_data?: unknown })?.init_data ?? "").trim();
    const ver = verifyTelegramWebAppInitData(initData);
    if (!ver.ok) {
      res.status(401).json({ error: "tg_webapp_auth_required" });
      return;
    }
    const tgId = parseTgId(String(ver.user.id ?? ""));
    if (!tgId) {
      res.status(401).json({ error: "tg_webapp_auth_required" });
      return;
    }
    const userId = Math.floor(Number((req.body as { user_id?: unknown })?.user_id) || 0);
    const deviceId = String((req.body as { device_id?: unknown })?.device_id ?? "").trim();
    const linked = findUsersByTelegramChatId(tgId);
    if (!linked.some((x) => x.id === userId)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const next = removeUserDeviceSlot(userId, deviceId);
    if (!next) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ devices: subscriptionDeviceInfoForWebApp(next) });
  });
}
