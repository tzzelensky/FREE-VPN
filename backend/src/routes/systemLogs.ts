import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { createRateLimiter } from "../rateLimiter.js";
import { explainSystemLogWithDeepseek } from "../systemLogAiExplain.js";
import {
  clearSystemLogs,
  getSystemLogById,
  getSystemLogsStats,
  querySystemLogs,
  recordSystemLog,
  saveSystemLogAiExplanation,
  type SystemLogsFilter,
} from "../systemLogsStore.js";

const router = Router();
router.use(requireAuth);

const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

const explainRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: isTestEnv ? 1000 : 15,
  message: "Слишком много запросов к ИИ. Попробуйте через минуту.",
});

function parseFilter(query: Record<string, unknown>): SystemLogsFilter {
  const str = (key: string): string | undefined => {
    const v = query[key];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const num = (key: string): number | undefined => {
    const v = query[key];
    if (v == null || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    q: str("q"),
    level: str("level"),
    category: str("category"),
    source: str("source"),
    method: str("method"),
    status: str("status"),
    actorId: str("actor_id") ?? str("actor"),
    pathPrefix: str("path"),
    from: str("from"),
    to: str("to"),
    beforeId: num("before_id"),
    limit: num("limit"),
  };
}

router.get("/", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const filter = parseFilter(req.query as Record<string, unknown>);
    const data = await querySystemLogs(filter);
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
});

router.get("/stats", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const filter = parseFilter(req.query as Record<string, unknown>);
    const stats = await getSystemLogsStats(filter);
    res.json({ ok: true, ...stats });
  } catch (err) {
    next(err);
  }
});

router.get("/:id(\\d+)", async (req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    const id = Number(req.params.id);
    const row = await getSystemLogById(id);
    if (!row) {
      res.status(404).json({ ok: false, error: "Запись лога не найдена" });
      return;
    }
    res.json({ ok: true, item: row });
  } catch (err) {
    next(err);
  }
});

router.post("/:id(\\d+)/explain", explainRateLimiter, async (req, res) => {
  const id = Number(req.params.id);
  const force = Boolean((req.body as { force?: unknown } | undefined)?.force);
  const row = await getSystemLogById(id);
  if (!row) {
    res.status(404).json({ ok: false, error: "Запись лога не найдена" });
    return;
  }
  if (!force && row.aiExplanation && row.aiExplainedAt) {
    res.json({
      ok: true,
      explanation: row.aiExplanation,
      model: row.aiExplanationModel ?? "deepseek",
      explainedAt: row.aiExplainedAt,
      cached: true,
    });
    return;
  }
  try {
    const { explanation, model } = await explainSystemLogWithDeepseek(row);
    const { explainedAt } = await saveSystemLogAiExplanation(row.id, explanation, model);
    res.json({
      ok: true,
      explanation,
      model,
      explainedAt,
      cached: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "deepseek_not_configured" || msg === "deepseek_api_key_not_configured") {
      res.status(400).json({
        ok: false,
        code: "deepseek_not_configured",
        error: "Не настроен API-ключ DeepSeek в настройках панели (AI-агенты).",
      });
      return;
    }
    res.status(502).json({
      ok: false,
      code: "deepseek_failed",
      error: `Не удалось получить объяснение от DeepSeek: ${msg.slice(0, 240)}`,
    });
  }
});

router.delete("/", async (req, res, next) => {
  try {
    const { deleted } = await clearSystemLogs();
    recordSystemLog({
      level: "warn",
      category: "system",
      source: "api",
      action: "system_logs.cleared",
      actorType: "admin",
      actorId: "admin",
      method: "DELETE",
      path: "/api/system-logs",
      statusCode: 200,
      ip: req.ip || null,
      message: `Журнал системных логов очищен (удалено записей: ${deleted})`,
      meta: { deleted },
    });
    res.json({ ok: true, deleted });
  } catch (err) {
    next(err);
  }
});

export default router;
