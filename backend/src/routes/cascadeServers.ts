import { Router, type Response } from "express";
import { getConfigVaultSettings, saveConfigVaultSettings } from "../configVaultDb.js";
import { getCascadeStatusSummary, syncCascadeToBridgeServer } from "../configVaultCascade.js";
import { listServersOrdered } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  activateCascadeServer,
  cascadeServerForApi,
  CascadeServerError,
  checkCascadeServer,
  createCascadeServer,
  deleteCascadeServer,
  listCascadeServers,
  updateCascadeServer,
  type CascadeServerInput,
} from "../vault/cascadeServers.js";

const router = Router();
router.use(requireAuth);

function payload() {
  const { servers, active_id } = listCascadeServers();
  const settings = getConfigVaultSettings();
  return {
    servers: servers.map((p) => cascadeServerForApi(p, active_id)),
    active_id,
    cascade_enabled: settings.cascade.enabled,
    auto_failover_enabled: Boolean(settings.cascade_auto_failover_enabled),
    status: getCascadeStatusSummary(settings),
    // Серверы панели, которые можно выбрать мостом
    panel_servers: listServersOrdered().map((s) => ({ id: s.id, name: s.name || s.host, host: s.host, country_code: s.country_code ?? null })),
  };
}

function fail(res: Response, e: unknown) {
  const status = e instanceof CascadeServerError ? e.status : 500;
  res.status(status).json({ error: e instanceof Error ? e.message : String(e) });
}

function parseInput(body: unknown): CascadeServerInput {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const out: CascadeServerInput = {};
  const str = (k: keyof CascadeServerInput) => {
    if (b[k] !== undefined && b[k] !== null) (out as Record<string, unknown>)[k] = String(b[k]);
  };
  const num = (k: keyof CascadeServerInput) => {
    if (b[k] !== undefined && b[k] !== null && b[k] !== "") (out as Record<string, unknown>)[k] = Number(b[k]);
  };
  str("name");
  str("note");
  str("host");
  str("ssh_user");
  str("ssh_password");
  str("ssh_host_key_sha256");
  str("sni");
  str("fingerprint");
  num("ssh_port");
  num("auto_port");
  num("main_port");
  num("ai_port");
  num("api_port");
  num("memory_limit_mb");
  if (b.server_id !== undefined) out.server_id = b.server_id === null || b.server_id === "" ? null : Number(b.server_id);
  if (b.clear_ssh_password !== undefined) out.clear_ssh_password = Boolean(b.clear_ssh_password);
  return out;
}

function idParam(raw: string): number {
  const id = Math.floor(Number(raw));
  if (!Number.isFinite(id) || id <= 0) throw new CascadeServerError("Некорректный ID", 400);
  return id;
}

router.get("/", (_req, res) => {
  try {
    res.json(payload());
  } catch (e) {
    fail(res, e);
  }
});

router.post("/", (req, res) => {
  try {
    const profile = createCascadeServer(parseInput(req.body));
    res.json({ ...payload(), created_id: profile.id });
  } catch (e) {
    fail(res, e);
  }
});

router.patch("/settings", (req, res) => {
  try {
    const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    if (typeof b.auto_failover_enabled === "boolean") {
      saveConfigVaultSettings({ cascade_auto_failover_enabled: b.auto_failover_enabled });
    }
    res.json(payload());
  } catch (e) {
    fail(res, e);
  }
});

router.patch("/:id", async (req, res) => {
  try {
    const { needs_sync } = updateCascadeServer(idParam(req.params.id), parseInput(req.body));
    // Изменился активный мост — сразу переразворачиваем каскад, чтобы подписки не разошлись с мостом
    const sync = needs_sync && getConfigVaultSettings().cascade.enabled
      ? await syncCascadeToBridgeServer({ force: true })
      : null;
    res.json({ ...payload(), sync });
  } catch (e) {
    fail(res, e);
  }
});

router.delete("/:id", (req, res) => {
  try {
    deleteCascadeServer(idParam(req.params.id));
    res.json(payload());
  } catch (e) {
    fail(res, e);
  }
});

router.post("/:id/activate", async (req, res) => {
  try {
    const id = idParam(req.params.id);
    const { previous_id } = activateCascadeServer(id);
    const switched = previous_id !== id;
    const sync = getConfigVaultSettings().cascade.enabled ? await syncCascadeToBridgeServer({ force: true }) : null;
    res.status(sync && !sync.ok ? 400 : 200).json({ ...payload(), switched, previous_id, sync });
  } catch (e) {
    fail(res, e);
  }
});

router.post("/:id/check", async (req, res) => {
  try {
    await checkCascadeServer(idParam(req.params.id));
    res.json(payload());
  } catch (e) {
    fail(res, e);
  }
});

export default router;
