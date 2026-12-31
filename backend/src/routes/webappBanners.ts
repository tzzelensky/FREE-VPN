import { Router } from "express";
import { parseDataUrl } from "../lib/dataUrl.js";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  createWebappBanner,
  deleteWebappBanner,
  getWebappBanner,
  getWebappBannerIntervalSec,
  listWebappBanners,
  reorderWebappBanners,
  setWebappBannerIntervalSec,
  updateWebappBanner,
} from "../webappBannerStore.js";
import {
  mimeForWebappBannerFile,
  readWebappBannerFile,
  saveWebappBannerImage,
} from "../webappBannerFiles.js";
import {
  WEBAPP_BANNER_MAX,
  WEBAPP_BANNER_OPEN_TARGET_LABELS,
  WEBAPP_BANNER_OPEN_TARGETS,
  WEBAPP_BANNER_SIZE,
} from "../webappBannerTypes.js";
import {
  generateDeepseekMidjourneyBannerPrompt,
  isDeepseekApiKeyConfigured,
} from "../deepseekAi.js";

function parseDataUrlImage(input: string): Buffer | null {
  const raw = String(input ?? "").trim();
  const parsed = parseDataUrl(raw);
  if (parsed) {
    const mime = parsed.mime.toLowerCase();
    if (!mime.includes("png") && !mime.includes("jpeg") && !mime.includes("jpg")) return null;
    return parsed.bytes;
  }
  if (!raw || /^data:/i.test(raw)) return null;
  try {
    const buf = Buffer.from(raw, "base64");
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

const router = Router();

/** Публичная отдача PNG баннера (непредсказуемое имя файла). */
router.get("/image/:file", (req, res) => {
  const file = String(req.params.file ?? "").trim();
  const bytes = readWebappBannerFile(file);
  if (!bytes) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.setHeader("Content-Type", mimeForWebappBannerFile(file));
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(bytes);
});

router.use(requireAuth);

router.get("/", (_req, res) => {
  res.json({
    banners: listWebappBanners(),
    interval_sec: getWebappBannerIntervalSec(),
    max: WEBAPP_BANNER_MAX,
    recommended_size: WEBAPP_BANNER_SIZE,
    deepseek_configured: isDeepseekApiKeyConfigured(),
    open_targets: WEBAPP_BANNER_OPEN_TARGETS.map((id) => ({
      id,
      label: WEBAPP_BANNER_OPEN_TARGET_LABELS[id],
    })),
  });
});

router.put("/", (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      banners?: Array<{
        id?: unknown;
        enabled?: unknown;
        action_type?: unknown;
        action_value?: unknown;
        link_url?: unknown;
        sort_order?: unknown;
      }>;
      order?: unknown;
      interval_sec?: unknown;
    };
    if (typeof body.interval_sec === "number" || (typeof body.interval_sec === "string" && body.interval_sec !== "")) {
      setWebappBannerIntervalSec(Number(body.interval_sec));
    }
    if (Array.isArray(body.order)) {
      reorderWebappBanners(body.order.map((x) => String(x)));
    }
    if (Array.isArray(body.banners)) {
      for (const item of body.banners) {
        const id = String(item.id ?? "").trim();
        if (!id) continue;
        updateWebappBanner(id, {
          enabled: item.enabled !== undefined ? item.enabled === true : undefined,
          action_type: item.action_type !== undefined ? String(item.action_type) : undefined,
          action_value: item.action_value !== undefined ? (item.action_value as string | null) : undefined,
          link_url: item.link_url !== undefined ? (item.link_url as string | null) : undefined,
          sort_order: item.sort_order !== undefined ? Number(item.sort_order) : undefined,
        });
      }
    }
    res.json({ banners: listWebappBanners(), interval_sec: getWebappBannerIntervalSec() });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/upload", (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      image_base64?: unknown;
      action_type?: unknown;
      action_value?: unknown;
      link_url?: unknown;
      enabled?: unknown;
    };
    const bytes = parseDataUrlImage(String(body.image_base64 ?? ""));
    if (!bytes) {
      res.status(400).json({ error: "image_png_or_jpeg_required" });
      return;
    }
    const image_path = saveWebappBannerImage(bytes);
    const row = createWebappBanner({
      image_path,
      action_type: body.action_type != null ? String(body.action_type) : undefined,
      action_value: body.action_value != null ? String(body.action_value) : null,
      link_url: body.link_url != null ? String(body.link_url) : null,
      enabled: body.enabled !== false,
    });
    res.json(row);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: msg });
  }
});

router.put("/:id", (req, res) => {
  try {
    const id = String(req.params.id ?? "").trim();
    const body = (req.body ?? {}) as {
      enabled?: unknown;
      action_type?: unknown;
      action_value?: unknown;
      link_url?: unknown;
      sort_order?: unknown;
    };
    const row = updateWebappBanner(id, {
      enabled: body.enabled !== undefined ? body.enabled === true : undefined,
      action_type: body.action_type !== undefined ? String(body.action_type) : undefined,
      action_value: body.action_value !== undefined ? (body.action_value as string | null) : undefined,
      link_url: body.link_url !== undefined ? (body.link_url as string | null) : undefined,
      sort_order: body.sort_order !== undefined ? Number(body.sort_order) : undefined,
    });
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(row);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete("/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!getWebappBanner(id)) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  deleteWebappBanner(id);
  res.json({ ok: true });
});

router.post("/generate-prompt", async (req, res) => {
  try {
    if (!isDeepseekApiKeyConfigured()) {
      res.status(400).json({ error: "deepseek_not_configured" });
      return;
    }
    const brief = String((req.body as { brief?: unknown })?.brief ?? "").trim();
    if (!brief) {
      res.status(400).json({ error: "brief_required" });
      return;
    }
    const prompt = await generateDeepseekMidjourneyBannerPrompt(brief);
    res.json({ prompt });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
