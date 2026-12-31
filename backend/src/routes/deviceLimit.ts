import { Router } from "express";
import {
  activeDeviceSlots,
  normalizeDeviceSlots,
  userDeviceTotalLimit,
} from "../userDeviceSlots.js";
import {
  addAdminDeviceExtraSlots,
  addUserDeviceSlot,
  syncAllUsersDeviceLimitFromGlobal,
  getSubscriptionShop,
  getUser,
  listUsers,
  removeUserDeviceSlot,
  renameUserDeviceSlot,
  reconcileAllUsersDeviceSlots,
  resetUserDeviceSlots,
  resetUserDeviceLimitToInitial,
  setAdminDeviceLimitTotal,
  updateUserRow,
  userAllowedOnServers,
  type UserRow,
} from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  getDeviceLimitSettings,
  listDeviceLimitEvents,
  listDeviceSlotPurchases,
  setDeviceLimitSettings,
  type DeviceLimitSettings,
} from "../deviceLimitStore.js";
import { deviceTypeIcon, maskDeviceId } from "../deviceNameFromUa.js";
import { publicSubUrl } from "../subscriptionUrl.js";
import { migrateOnlineUsersWithDeviceLimit, migrateUserDeviceSlotsFromOnline, refreshPlaceholderDeviceSlots } from "../deviceLimitMigration.js";
import { scanAllUsersConnectionSnapshot } from "../deviceLimitConnectionsScan.js";
import { isDeviceLimitActiveForUser } from "../deviceLimitEffective.js";
import { pushClientListToAllDeployedServers } from "../userSync.js";
import { getTestPlanRuntimeMeta } from "../testSubscription.js";
import { listPaymentSessionLogs } from "../paymentSessionLogStore.js";

const router = Router();
router.use(requireAuth);

export function resolveUserPlanDeviceLimit(user: UserRow): {
  plan_id?: number;
  plan_title: string;
  device_limit_count: number;
} {
  const shop = getSubscriptionShop();
  const settings = getDeviceLimitSettings();
  const defaultSlots = Math.max(1, Math.floor(Number(settings.default_slots) || 1));

  if (user.is_test_subscription === 1) {
    const testMeta = getTestPlanRuntimeMeta();
    return {
      plan_id: 0,
      plan_title: testMeta.title || "Тестовая подписка",
      device_limit_count: Math.max(1, Math.floor(Number(testMeta.device_limit_count) || 1)),
    };
  }

  // 1. Попытка определить по комментарию пользователя (например, "Оплата в боте, тариф #2: ...")
  const comment = String(user.comment ?? "");
  const commentMatch = comment.match(/(?:тариф|комбо-подписка,?\s*тариф)\s*(?:#|№)?\s*(\d+)/i);
  if (commentMatch) {
    const planId = Number(commentMatch[1]);
    const plan = shop.plans.find((p) => p.id === planId);
    if (plan) {
      return {
        plan_id: plan.id,
        plan_title: plan.title,
        device_limit_count: Math.max(1, Math.floor(Number(plan.device_limit_count) || defaultSlots)),
      };
    }
  }

  // 2. Попытка определить по последней подтверждённой оплате в логе сессий
  try {
    const logs = listPaymentSessionLogs({ limit: 500 });
    const userLog = logs.find(
      (l) =>
        (l.target_user_id === user.id || (user.tg_id && String(l.tg_chat_id) === String(user.tg_id))) &&
        l.status === "confirmed" &&
        l.plan_id > 0,
    );
    if (userLog) {
      const plan = shop.plans.find((p) => p.id === userLog.plan_id);
      if (plan) {
        return {
          plan_id: plan.id,
          plan_title: plan.title,
          device_limit_count: Math.max(1, Math.floor(Number(plan.device_limit_count) || defaultSlots)),
        };
      }
    }
  } catch {
    // ignore
  }

  // 3. Попытка определить по total_gb пользователя (если соответствует тарифу)
  if (user.total_gb != null) {
    const matchingPlan = shop.plans.find((p) => p.total_gb === user.total_gb);
    if (matchingPlan) {
      return {
        plan_id: matchingPlan.id,
        plan_title: matchingPlan.title,
        device_limit_count: Math.max(1, Math.floor(Number(matchingPlan.device_limit_count) || defaultSlots)),
      };
    }
  }

  // 4. По умолчанию: первый тариф магазина или дефолт настроек
  const fallbackPlan = shop.plans[0];
  const fallbackLimit = fallbackPlan?.device_limit_count
    ? Math.max(1, Math.floor(Number(fallbackPlan.device_limit_count)))
    : defaultSlots;

  return {
    plan_title: fallbackPlan?.title || "Базовый тариф",
    device_limit_count: fallbackLimit,
  };
}

function deviceSlotDto(u: UserRow, slot: UserRow["device_slots"][number]) {
  return {
    id: slot.id,
    device_id: slot.id,
    device_id_masked: maskDeviceId(slot.id),
    label: slot.label,
    device_name: slot.device_name || slot.label,
    device_type: slot.device_type,
    device_icon: deviceTypeIcon(slot.device_type),
    user_agent: slot.user_agent,
    created_at: slot.created_at,
    first_seen_at: slot.first_seen_at,
    last_seen_at: slot.last_seen_at,
    last_ip: slot.last_ip,
    active: slot.active === 1 && !slot.deleted_at,
    blocked: slot.blocked === 1,
    deleted_at: slot.deleted_at,
    subscription_url: publicSubUrl(u.sub_token, slot.id),
  };
}

function subscriptionRowDto(u: UserRow) {
  const active = activeDeviceSlots(u.device_slots ?? []);
  const limitActive = isDeviceLimitActiveForUser(u);
  const limit = limitActive ? userDeviceTotalLimit(u) : null;
  const last = [...active].sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at))[0];
  const planInfo = resolveUserPlanDeviceLimit(u);
  return {
    user_id: u.id,
    user_name: u.name,
    tg_id: u.tg_id,
    subscription_id: u.id,
    subscription_name: u.name,
    expiry_time: u.expiry_time,
    allowed: userAllowedOnServers(u),
    device_limit_enabled: u.device_limit_enabled === 1,
    devices_used: active.length,
    device_limit: limit,
    device_default_limit: Math.max(1, Math.floor(Number(u.device_limit_count) || 1)),
    device_extra_slots: u.device_extra_slots,
    last_device_name: last?.device_name || last?.label || "",
    plan_title: planInfo.plan_title,
    plan_initial_limit: planInfo.device_limit_count,
    devices: active.map((s) => deviceSlotDto(u, s)),
  };
}

function userAtDeviceLimit(u: UserRow): boolean {
  if (!isDeviceLimitActiveForUser(u)) return false;
  const limit = userDeviceTotalLimit(u);
  const used = activeDeviceSlots(u.device_slots ?? []).length;
  return used >= limit;
}

function usersAtDeviceLimitRows() {
  return listUsers()
    .filter((u) => u.is_test_subscription !== 1)
    .filter(userAtDeviceLimit)
    .map(subscriptionRowDto)
    .sort((a, b) => b.devices_used - a.devices_used || a.user_id - b.user_id);
}

function overviewStats() {
  const users = listUsers().filter((u) => u.is_test_subscription !== 1);
  const limited = users.filter((u) => isDeviceLimitActiveForUser(u));
  let totalDevices = 0;
  let activeDevices = 0;
  let purchasedExtra = 0;
  for (const u of users) {
    const slots = normalizeDeviceSlots(u.device_slots);
    totalDevices += slots.length;
    activeDevices += activeDeviceSlots(slots).length;
    purchasedExtra += Math.max(0, Math.floor(Number(u.device_extra_slots) || 0));
  }
  const purchases = listDeviceSlotPurchases(5000).filter((p) => p.status === "paid");
  const revenue = purchases.reduce((s, p) => s + Math.max(0, p.amount_total), 0);
  return {
    users_with_limit: limited.length,
    total_devices: totalDevices,
    active_devices: activeDevices,
    users_at_limit: usersAtDeviceLimitRows().length,
    purchased_extra_slots: purchasedExtra,
    purchase_revenue_rub: revenue,
  };
}

router.get("/", (_req, res) => {
  res.json({
    settings: getDeviceLimitSettings(),
    stats: overviewStats(),
  });
});

router.put("/settings", async (req, res) => {
  const prev = getDeviceLimitSettings();
  const body = (req.body ?? {}) as Partial<DeviceLimitSettings>;
  const settings = setDeviceLimitSettings(body);
  const becameEnabled = !prev.enabled && settings.enabled;
  const scopeBecameAll = prev.limit_scope !== "all" && settings.limit_scope === "all";
  if (settings.enabled && settings.limit_scope === "all") {
    syncAllUsersDeviceLimitFromGlobal(settings.default_slots);
  }
  reconcileAllUsersDeviceSlots();
  if (settings.enabled && (becameEnabled || scopeBecameAll)) {
    try {
      await migrateOnlineUsersWithDeviceLimit();
      await pushClientListToAllDeployedServers();
    } catch (e) {
      console.error("[device-limit] bulk migration after settings:", e instanceof Error ? e.message : e);
    }
  }
  res.json({ settings: getDeviceLimitSettings() });
});

router.put("/subscriptions/:id(\\d+)/limit", async (req, res) => {
  const id = Number(req.params.id);
  const u0 = getUser(id);
  if (!u0) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const settings = getDeviceLimitSettings();
  if (!settings.enabled) {
    res.status(400).json({ error: "device_limit_globally_disabled", message: "Сначала включите лимит устройств в настройках." });
    return;
  }
  if (settings.limit_scope !== "selected") {
    res.status(400).json({
      error: "limit_scope_all",
      message: "При охвате «все подписки» отдельный выбор не нужен.",
    });
    return;
  }
  const enabled = (req.body as { enabled?: unknown })?.enabled === true || (req.body as { enabled?: unknown })?.enabled === 1;
  const wasEnabled = u0.device_limit_enabled === 1;
  const defaultBase = Math.max(1, Math.floor(Number(settings.default_slots) || 1));
  const existingBase = Math.floor(Number(u0.device_limit_count) || 0);
  const next = updateUserRow(id, {
    device_limit_enabled: enabled ? 1 : 0,
    // Базу из default ставим только при первом включении; при повторном — сохраняем свою.
    device_limit_count:
      enabled && !wasEnabled
        ? existingBase >= 1
          ? existingBase
          : defaultBase
        : u0.device_limit_count,
  });
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  reconcileAllUsersDeviceSlots();
  let rowUser = next;
  if (enabled && !wasEnabled) {
    try {
      const migrated = await migrateUserDeviceSlotsFromOnline(id);
      if (migrated.user) rowUser = migrated.user;
      const refreshed = refreshPlaceholderDeviceSlots(id);
      if (refreshed) rowUser = refreshed;
      await pushClientListToAllDeployedServers();
    } catch (e) {
      console.error("[device-limit] migration after enable:", e instanceof Error ? e.message : e);
    }
  } else {
    void pushClientListToAllDeployedServers().catch(() => {});
  }
  res.json({ row: subscriptionRowDto(rowUser) });
});

router.put("/subscriptions/limit-all", async (req, res) => {
  const settings = getDeviceLimitSettings();
  if (!settings.enabled) {
    res.status(400).json({ error: "device_limit_globally_disabled", message: "Сначала включите лимит устройств в настройках." });
    return;
  }
  if (settings.limit_scope !== "selected") {
    res.status(400).json({
      error: "limit_scope_all",
      message: "При охвате «все подписки» отдельное управление подписками не нужно.",
    });
    return;
  }
  const enabled = (req.body as { enabled?: unknown })?.enabled === true || (req.body as { enabled?: unknown })?.enabled === 1;
  let changed = 0;
  const users = listUsers().filter((u) => u.is_test_subscription !== 1);
  const defaultBase = Math.max(1, Math.floor(Number(settings.default_slots) || 1));
  for (const u of users) {
    const currentlyEnabled = u.device_limit_enabled === 1;
    if (currentlyEnabled === enabled) continue;
    const existingBase = Math.floor(Number(u.device_limit_count) || 0);
    const next = updateUserRow(u.id, {
      device_limit_enabled: enabled ? 1 : 0,
      device_limit_count:
        enabled && !currentlyEnabled
          ? existingBase >= 1
            ? existingBase
            : defaultBase
          : u.device_limit_count,
    });
    if (next) changed++;
  }

  reconcileAllUsersDeviceSlots();
  if (enabled) {
    try {
      await migrateOnlineUsersWithDeviceLimit();
      await pushClientListToAllDeployedServers();
    } catch (e) {
      console.error("[device-limit] bulk migration after subscriptions enable-all:", e instanceof Error ? e.message : e);
    }
  } else {
    void pushClientListToAllDeployedServers().catch(() => {});
  }
  const rows = listUsers()
    .filter((u) => u.is_test_subscription !== 1)
    .map(subscriptionRowDto);
  res.json({ changed, rows });
});

router.get("/subscriptions", (_req, res) => {
  const rows = listUsers()
    .filter((u) => u.is_test_subscription !== 1)
    .map(subscriptionRowDto);
  res.json({ rows });
});

router.get("/subscriptions/:id(\\d+)/devices", (req, res) => {
  const u = getUser(Number(req.params.id));
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json(subscriptionRowDto(u));
});

router.post("/subscriptions/:id(\\d+)/devices", (req, res) => {
  const id = Number(req.params.id);
  const label = String((req.body as { label?: unknown })?.label ?? "").trim();
  const result = addUserDeviceSlot(id, label || undefined);
  if (result.error === "not_found") {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (result.error === "device_limit_disabled") {
    res.status(400).json({ error: "device_limit_disabled" });
    return;
  }
  if (result.error === "device_limit_full") {
    res.status(409).json({ error: "device_limit_full" });
    return;
  }
  res.status(201).json({
    slot: deviceSlotDto(result.user!, result.slot!),
    row: subscriptionRowDto(result.user!),
  });
});

router.patch("/subscriptions/:id(\\d+)/devices/:deviceId/rename", (req, res) => {
  const id = Number(req.params.id);
  const deviceId = decodeURIComponent(String(req.params.deviceId ?? ""));
  const name = String((req.body as { name?: unknown })?.name ?? "").trim();
  const next = renameUserDeviceSlot(id, deviceId, name);
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ row: subscriptionRowDto(next) });
});

router.delete("/subscriptions/:id(\\d+)/devices/:deviceId", (req, res) => {
  const id = Number(req.params.id);
  const deviceId = decodeURIComponent(String(req.params.deviceId ?? ""));
  const next = removeUserDeviceSlot(id, deviceId);
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ row: subscriptionRowDto(next) });
});

router.post("/subscriptions/:id(\\d+)/add-slots", (req, res) => {
  const id = Number(req.params.id);
  const slots = Math.max(1, Math.floor(Number((req.body as { slots?: unknown })?.slots) || 1));
  const comment = String((req.body as { comment?: unknown })?.comment ?? "").trim();
  const next = addAdminDeviceExtraSlots(id, slots, comment);
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ row: subscriptionRowDto(next) });
});

/** Задать базовый лимит мест подписки (докупка не меняется). */
router.put("/subscriptions/:id(\\d+)/limit-total", (req, res) => {
  const id = Number(req.params.id);
  const body = (req.body ?? {}) as { total?: unknown; comment?: unknown };
  const total = Math.floor(Number(body.total));
  if (!Number.isFinite(total) || total < 1 || total > 50) {
    res.status(400).json({ error: "invalid_total" });
    return;
  }
  const comment = String(body.comment ?? "").trim();
  const next = setAdminDeviceLimitTotal(id, total, comment || undefined);
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ row: subscriptionRowDto(next) });
});

router.post("/subscriptions/:id(\\d+)/reset-devices", (req, res) => {
  const id = Number(req.params.id);
  const next = resetUserDeviceSlots(id);
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ row: subscriptionRowDto(next) });
});

/** Сбросить количество устройств пользователя к начальному значению по тарифу */
router.post("/reset-initial", async (req, res) => {
  const body = (req.body ?? {}) as {
    user_id?: unknown;
    clear_devices?: unknown;
    comment?: unknown;
  };
  const userId = Math.floor(Number(body.user_id) || 0);
  const u = getUser(userId);
  if (!u) {
    res.status(404).json({ error: "not_found", message: "Пользователь не найден" });
    return;
  }
  const planInfo = resolveUserPlanDeviceLimit(u);
  const clearDevices = body.clear_devices !== false;
  const comment = String(body.comment ?? "").trim();

  const next = resetUserDeviceLimitToInitial(userId, planInfo.device_limit_count, {
    planTitle: planInfo.plan_title,
    clearDevices,
    comment: comment || undefined,
  });

  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }

  void pushClientListToAllDeployedServers().catch(() => {});

  res.json({
    ok: true,
    user_id: next.id,
    plan_title: planInfo.plan_title,
    initial_limit: planInfo.device_limit_count,
    row: subscriptionRowDto(next),
    message: `Количество устройств пользователя «${next.name}» сброшено к начальному значению по тарифу (${planInfo.device_limit_count} устр.)`,
  });
});

router.get("/purchases", (_req, res) => {
  const purchases = listDeviceSlotPurchases(1000).map((p) => {
    const u = getUser(p.subscription_id);
    return {
      ...p,
      user_name: u?.name ?? "",
      subscription_name: u?.name ?? "",
    };
  });
  res.json({ purchases });
});

router.get("/events", (req, res) => {
  const limit = Math.max(1, Math.min(1000, Math.floor(Number(req.query.limit) || 200)));
  res.json({ events: listDeviceLimitEvents(limit) });
});

/** Живой опрос Xray: с каких IP/устройств сейчас подключены подписки (только чтение). */
router.post("/diagnose/connections-scan", async (_req, res) => {
  try {
    const result = await scanAllUsersConnectionSnapshot();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
