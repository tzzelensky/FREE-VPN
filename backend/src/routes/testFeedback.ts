import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { backfillTestFeedbackSurveys } from "../testFeedbackService.js";
import {
  getTestFeedbackSettings,
  listTestFeedbackEvents,
  setTestFeedbackSettings,
} from "../testFeedbackStore.js";
import {
  defaultTestFeedbackConfig,
  normalizeFollowUpScores,
  normalizeTestFeedbackConfig,
  type TestFeedbackConfig,
} from "../testFeedbackTypes.js";

const router = Router();
router.use(requireAuth);

router.get("/settings", (_req, res) => {
  res.json({ settings: getTestFeedbackSettings() });
});

router.put("/settings", (req, res) => {
  const body = (req.body ?? {}) as Partial<TestFeedbackConfig>;
  const cur = getTestFeedbackSettings();
  const merged = normalizeTestFeedbackConfig({
    ...cur,
    ...body,
    follow_up_scores:
      body.follow_up_scores !== undefined
        ? normalizeFollowUpScores(body.follow_up_scores)
        : cur.follow_up_scores,
  });
  const settings = setTestFeedbackSettings(merged);
  res.json({ settings });
});

router.get("/events", (req, res) => {
  const q = req.query as {
    limit?: unknown;
    offset?: unknown;
    q?: unknown;
    rating?: unknown;
  };
  const ratingRaw = String(q.rating ?? "all").trim().toLowerCase();
  const rating =
    ratingRaw === "rated" || ratingRaw === "unrated" ? (ratingRaw as "rated" | "unrated") : "all";
  const page = listTestFeedbackEvents({
    limit: Math.floor(Number(q.limit) || 25),
    offset: Math.floor(Number(q.offset) || 0),
    q: String(q.q ?? ""),
    rating,
  });
  res.json({
    events: page.events,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    defaults: defaultTestFeedbackConfig(),
  });
});

/** Разослать опрос уже истёкшим тестовым (дедуп по user+expiry). */
router.post("/backfill", async (_req, res) => {
  try {
    const result = await backfillTestFeedbackSurveys();
    if (result.disabled) {
      res.status(400).json({ error: "event_disabled", message: "Сначала включите ивент." });
      return;
    }
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
