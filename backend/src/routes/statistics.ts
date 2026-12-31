import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  getStatisticsOverview,
  listStatisticsVisitors,
  normalizeStatsPeriod,
  type VisitorsQuery,
} from "../statisticsService.js";

const router = Router();
router.use(requireAuth);

router.get("/overview", (req, res) => {
  const period = normalizeStatsPeriod(req.query.period);
  res.json(getStatisticsOverview(period));
});

router.get("/visitors", (req, res) => {
  const channelRaw = String(req.query.channel ?? "all").trim();
  const channel: VisitorsQuery["channel"] =
    channelRaw === "bot" || channelRaw === "webapp" || channelRaw === "both" ? channelRaw : "all";

  const statusRaw = String(req.query.status ?? "all").trim();
  const status: VisitorsQuery["status"] =
    statusRaw === "active" ||
    statusRaw === "expired" ||
    statusRaw === "disabled" ||
    statusRaw === "test" ||
    statusRaw === "none"
      ? statusRaw
      : "all";

  const sortRaw = String(req.query.sort ?? "last_seen").trim();
  const sort: VisitorsQuery["sort"] =
    sortRaw === "opens" || sortRaw === "paid" || sortRaw === "first_seen" ? sortRaw : "last_seen";

  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 50);
  const search = String(req.query.search ?? "").trim();

  res.json(
    listStatisticsVisitors({
      search,
      channel,
      status,
      sort,
      page,
      limit,
    }),
  );
});

export default router;
