import { Router } from "express";
import {
  grantWhitelistAccessToUser,
  listWhitelistPurchases,
  listWhitelistVaultGroups,
  listWhitelistVaultKeys,
  resetAllWhitelistPurchases,
  revokeWhitelistAccessFromUser,
  saveWhitelistInstructionSettings,
  saveWhitelistPurchaseSettings,
  saveWhitelistVaultSettings,
  whitelistGroupForApi,
  whitelistKeyForApi,
} from "../whitelistVaultDb.js";
import { getWhitelistVaultOverview } from "../whitelistVaultService.js";
import { sendWhitelistInstructionTestToAdmin } from "../whitelistPurchaseService.js";
import {
  deleteWhitelistInstructionPhoto,
  readWhitelistInstructionPhoto,
  saveWhitelistInstructionPhoto,
} from "../whitelistInstructionFiles.js";
import { requireAuth } from "../middleware/requireAuth.js";

const router = Router();

router.get("/instruction/photo/:name", (req, res) => {
  const name = String(req.params.name ?? "").trim();
  const hit = readWhitelistInstructionPhoto(name);
  if (!hit) {
    res.status(404).send("not_found");
    return;
  }
  res.setHeader("Content-Type", hit.mime);
  res.setHeader("Cache-Control", "public, max-age=300");
  res.send(hit.bytes);
});

router.use(requireAuth);

function mapKeys(keys: ReturnType<typeof listWhitelistVaultKeys>) {
  const groupsById = new Map(listWhitelistVaultGroups().map((g) => [g.id, g]));
  // Список: без raw_uri/client_json — иначе мегабайты JSON на каждый refresh.
  return keys.map((k) => whitelistKeyForApi(k, false, groupsById));
}

function mapGroups(keys: ReturnType<typeof listWhitelistVaultKeys>) {
  return listWhitelistVaultGroups().map((g) => whitelistGroupForApi(g, keys));
}

function vaultPayload() {
  const keys = listWhitelistVaultKeys();
  return {
    ...getWhitelistVaultOverview(),
    keys: mapKeys(keys),
    groups: mapGroups(keys),
  };
}

router.get("/", (_req, res) => {
  res.json(vaultPayload());
});

router.get("/settings", (_req, res) => {
  res.json(getWhitelistVaultOverview());
});

router.patch("/settings", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const purchasePatch =
      b.purchase && typeof b.purchase === "object"
        ? (b.purchase as Record<string, unknown>)
        : undefined;
    const instructionPatch =
      b.instruction && typeof b.instruction === "object"
        ? (b.instruction as Record<string, unknown>)
        : undefined;
    const settings = saveWhitelistVaultSettings({
      enabled: b.enabled as boolean | undefined,
      auto_check_enabled: b.auto_check_enabled as boolean | undefined,
      interval_minutes: Number.isFinite(Number(b.interval_minutes)) ? Number(b.interval_minutes) : undefined,
      attempts_per_check: Number.isFinite(Number(b.attempts_per_check)) ? Number(b.attempts_per_check) : undefined,
      attempt_timeout_sec: Number.isFinite(Number(b.attempt_timeout_sec))
        ? Number(b.attempt_timeout_sec)
        : undefined,
      test_url: b.test_url != null ? String(b.test_url) : undefined,
      notify_on_unavailable: b.notify_on_unavailable as boolean | undefined,
      notify_cooldown_minutes: Number.isFinite(Number(b.notify_cooldown_minutes))
        ? Number(b.notify_cooldown_minutes)
        : undefined,
      purchase: purchasePatch
        ? {
            ...(purchasePatch.sale_enabled !== undefined ? { sale_enabled: purchasePatch.sale_enabled === true } : {}),
            ...(Number.isFinite(Number(purchasePatch.price_rub)) ? { price_rub: Number(purchasePatch.price_rub) } : {}),
            ...(purchasePatch.duration != null
              ? { duration: String(purchasePatch.duration) as "subscription_end" | "30_days" | "forever" }
              : {}),
            ...(purchasePatch.miniapp_description != null
              ? { miniapp_description: String(purchasePatch.miniapp_description) }
              : {}),
            ...(purchasePatch.bot_description != null ? { bot_description: String(purchasePatch.bot_description) } : {}),
            ...(purchasePatch.issue_unavailable_keys !== undefined
              ? { issue_unavailable_keys: purchasePatch.issue_unavailable_keys === true }
              : {}),
          }
        : undefined,
      instruction: instructionPatch
        ? {
            ...(instructionPatch.title != null ? { title: String(instructionPatch.title) } : {}),
            ...(instructionPatch.text != null ? { text: String(instructionPatch.text) } : {}),
          }
        : undefined,
    });
    res.json({ ...getWhitelistVaultOverview(), settings });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/purchases", (_req, res) => {
  res.json({ purchases: listWhitelistPurchases(200) });
});

/** Сброс всех покупок БС: пользователи снова могут купить белые списки. */
router.post("/purchases/reset-all", (_req, res) => {
  try {
    const result = resetAllWhitelistPurchases();
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** Включить БС пользователю (все активные ключи в подписке). */
router.post("/users/:userId/grant", (req, res) => {
  try {
    const userId = Math.floor(Number(req.params.userId));
    grantWhitelistAccessToUser(userId);
    res.json({ ok: true, user_id: userId });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** Снять БС у пользователя. */
router.post("/users/:userId/revoke", (req, res) => {
  try {
    const userId = Math.floor(Number(req.params.userId));
    revokeWhitelistAccessFromUser(userId);
    res.json({ ok: true, user_id: userId });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.patch("/purchase-settings", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const purchase = saveWhitelistPurchaseSettings({
      sale_enabled: b.sale_enabled as boolean | undefined,
      price_rub: Number.isFinite(Number(b.price_rub)) ? Number(b.price_rub) : undefined,
      price_stars: Number.isFinite(Number(b.price_stars)) ? Math.max(0, Math.floor(Number(b.price_stars))) : undefined,
      duration: b.duration != null ? (String(b.duration) as "subscription_end" | "30_days" | "forever") : undefined,
      miniapp_description: b.miniapp_description != null ? String(b.miniapp_description) : undefined,
      bot_description: b.bot_description != null ? String(b.bot_description) : undefined,
      issue_unavailable_keys: b.issue_unavailable_keys as boolean | undefined,
    });
    res.json({ purchase, ...getWhitelistVaultOverview() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.patch("/instruction", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const instruction = saveWhitelistInstructionSettings({
      title: b.title != null ? String(b.title) : undefined,
      text: b.text != null ? String(b.text) : undefined,
    });
    res.json({ instruction, ...getWhitelistVaultOverview() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/instruction/photo", (req, res) => {
  try {
    const b = (req.body ?? {}) as { photo_base64?: unknown; photo_mime?: unknown };
    const raw = String(b.photo_base64 ?? "").trim();
    const m = /^data:([^;]+);base64,(.+)$/i.exec(raw);
    const mime = m?.[1] ?? String(b.photo_mime ?? "image/jpeg");
    const b64 = m?.[2] ?? raw;
    if (!b64) {
      res.status(400).json({ error: "Фото не передано" });
      return;
    }
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length < 16) {
      res.status(400).json({ error: "Некорректное фото" });
      return;
    }
    const cur = getWhitelistVaultOverview().settings.instruction.photo_path;
    deleteWhitelistInstructionPhoto(cur);
    const rel = saveWhitelistInstructionPhoto(bytes, mime);
    const instruction = saveWhitelistInstructionSettings({ photo_path: rel });
    res.json({ instruction, ...getWhitelistVaultOverview() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete("/instruction/photo", (_req, res) => {
  const cur = getWhitelistVaultOverview().settings.instruction.photo_path;
  deleteWhitelistInstructionPhoto(cur);
  const instruction = saveWhitelistInstructionSettings({ photo_path: null });
  res.json({ instruction, ...getWhitelistVaultOverview() });
});

router.post("/instruction/test", async (req, res) => {
  try {
    const adminId = Math.floor(Number((req.body as { admin_chat_id?: unknown })?.admin_chat_id));
    if (!adminId) {
      res.status(400).json({ error: "Укажите admin_chat_id" });
      return;
    }
    await sendWhitelistInstructionTestToAdmin(adminId);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
