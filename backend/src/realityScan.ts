import { randomBytes } from "node:crypto";
import { getServer, getServerSubscriptionSettings, updateServer, type ServerRow } from "./db.js";
import {
  emptyScanState,
  isIpv4,
  isValidSniDomain,
  parseScanCsv,
  parseScanStatus,
  parseVerifyOutput,
  SCAN_TOTAL_24,
  sortCandidates,
  type RealityScanJob,
  type RealityScanState,
  type RealityVerifyResult,
} from "./realityScanParse.js";
import { realityScanRemote } from "./realityScanRemote.js";
import { saveServerSubscriptionSettings, type ServerApplyOutcome } from "./serverSubscriptionSave.js";

export const SCAN_COOLDOWN_MS = 30 * 60_000;
const SCAN_STALE_MS = 20 * 60_000;

/** Ошибка подбора с HTTP-кодом и машинным кодом для UI. */
export class RealityScanError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function requireServer(id: number): ServerRow {
  const row = getServer(id);
  if (!row) throw new RealityScanError(404, "not_found", "Сервер не найден");
  return row;
}

export function scanStateOf(row: ServerRow): RealityScanState {
  return { ...emptyScanState(), ...(row.reality_scan ?? {}) };
}

function saveState(id: number, state: RealityScanState): RealityScanState {
  const next = { ...state, candidates: sortCandidates(state.candidates, state.verified) };
  updateServer(id, { reality_scan: next });
  return next;
}

function currentSni(row: ServerRow): string {
  return getServerSubscriptionSettings(row).reality.server_name;
}

export function scanView(row: ServerRow) {
  const state = scanStateOf(row);
  const settings = getServerSubscriptionSettings(row);
  const lastStart = state.job?.status === "done" && state.job.source === "node" ? Date.parse(state.job.started_at) : 0;
  const retryAt = lastStart ? lastStart + SCAN_COOLDOWN_MS : 0;
  return {
    ...state,
    current_sni: settings.reality.server_name,
    security: settings.security,
    vless_deployed: Boolean(row.vless_deployed),
    cooldown_until: retryAt > Date.now() ? new Date(retryAt).toISOString() : null,
  };
}

export async function startScan(id: number, opts: { threads?: unknown; timeout_sec?: unknown } = {}) {
  const row = requireServer(id);
  const state = scanStateOf(row);
  if (state.job?.status === "running") {
    throw new RealityScanError(409, "scan_running", "Сканирование уже идёт");
  }
  const view = scanView(row);
  if (view.cooldown_until) {
    throw new RealityScanError(429, "scan_cooldown", "Повторное сканирование узла — не чаще раза в 30 минут", {
      retry_at: view.cooldown_until,
    });
  }
  const threads = Math.min(3, Math.max(1, Math.floor(Number(opts.threads) || 2)));
  const timeoutSec = Math.min(10, Math.max(3, Math.floor(Number(opts.timeout_sec) || 5)));
  const jobId = `scan-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const started = await realityScanRemote()
    .start(row, { jobId, threads, timeoutSec })
    .catch((e: unknown) => {
      throw new RealityScanError(502, "scan_start_failed", e instanceof Error ? e.message : String(e));
    });
  const job: RealityScanJob = {
    id: jobId,
    source: "node",
    cidr: started.cidr,
    node_ip: started.node_ip,
    pid: started.pid,
    status: "running",
    progress: 0,
    total: SCAN_TOTAL_24,
    started_at: new Date().toISOString(),
    finished_at: null,
    error: null,
    log_tail: "",
  };
  saveState(id, { ...state, job });
  return scanView(requireServer(id));
}

/** Опрос узла по идущему заданию; ошибка SSH не роняет задание — вернётся в `poll_error`. */
export async function refreshScan(id: number) {
  const row = requireServer(id);
  const state = scanStateOf(row);
  const job = state.job;
  if (!job || job.status !== "running" || job.source !== "node") return { ...scanView(row), poll_error: null };
  let raw: string;
  try {
    raw = await realityScanRemote().status(row, job.id, job.pid);
  } catch (e) {
    return { ...scanView(row), poll_error: e instanceof Error ? e.message : String(e) };
  }
  const st = parseScanStatus(raw);
  const next: RealityScanJob = { ...job, progress: st.progress, log_tail: st.log_tail };
  let candidates = state.candidates;
  if (st.state === "exited") {
    next.finished_at = new Date().toISOString();
    if (st.exit_code === 0 || st.exit_code === 124) {
      next.status = "done";
      next.progress = SCAN_TOTAL_24;
      try {
        candidates = parseScanCsv(st.csv ?? "", job.node_ip || nodeIpOf(row, ""));
      } catch (e) {
        next.status = "failed";
        next.error = e instanceof Error ? e.message : String(e);
      }
    } else if (st.exit_code === 143) {
      next.status = "cancelled";
    } else {
      next.status = "failed";
      next.error = `Сканер завершился с кодом ${st.exit_code}: ${st.log_tail.slice(-300)}`;
    }
  } else if (st.state === "gone") {
    next.status = "failed";
    next.finished_at = new Date().toISOString();
    next.error = "Процесс сканера пропал на узле";
  } else if (Date.now() - Date.parse(job.started_at) > SCAN_STALE_MS) {
    next.status = "failed";
    next.finished_at = new Date().toISOString();
    next.error = "Сканирование идёт дольше 20 минут — остановлено";
    await realityScanRemote().cancel(row, job.id, job.pid).catch(() => undefined);
  }
  saveState(id, { ...state, job: next, candidates });
  return { ...scanView(requireServer(id)), poll_error: null };
}

function nodeIpOf(row: ServerRow, fallback: string): string {
  return isIpv4(row.host) ? row.host.trim() : fallback;
}

export async function cancelScan(id: number) {
  const row = requireServer(id);
  const state = scanStateOf(row);
  const job = state.job;
  if (!job || job.status !== "running") throw new RealityScanError(409, "no_running_scan", "Нет идущего сканирования");
  await realityScanRemote().cancel(row, job.id, job.pid).catch(() => undefined);
  saveState(id, { ...state, job: { ...job, status: "cancelled", finished_at: new Date().toISOString() } });
  return scanView(requireServer(id));
}

/** CSV от локального запуска сканера — запасной путь без сканирования с VPS. */
export function uploadScanCsv(id: number, csv: unknown) {
  const row = requireServer(id);
  const state = scanStateOf(row);
  if (state.job?.status === "running") throw new RealityScanError(409, "scan_running", "Сканирование уже идёт");
  let candidates;
  try {
    candidates = parseScanCsv(String(csv ?? ""), nodeIpOf(row, ""));
  } catch (e) {
    throw new RealityScanError(400, "bad_csv", e instanceof Error ? e.message : String(e));
  }
  if (candidates.length === 0) throw new RealityScanError(400, "empty_csv", "В CSV нет ни одной строки с IP");
  const now = new Date().toISOString();
  const job: RealityScanJob = {
    id: `csv-${Date.now()}`,
    source: "csv",
    cidr: "",
    node_ip: nodeIpOf(row, ""),
    pid: null,
    status: "done",
    progress: candidates.length,
    total: candidates.length,
    started_at: now,
    finished_at: now,
    error: null,
    log_tail: "",
  };
  saveState(id, { ...state, job, candidates });
  return scanView(requireServer(id));
}

function validateTarget(ip: unknown, domain: unknown): { ip: string; domain: string } {
  const i = String(ip ?? "").trim();
  const d = String(domain ?? "").trim().toLowerCase();
  if (!isIpv4(i)) throw new RealityScanError(400, "bad_ip", "Нужен IPv4 кандидата");
  if (!isValidSniDomain(d)) throw new RealityScanError(400, "bad_domain", "Домен не годится для SNI (wildcard, IP или некорректное имя)");
  return { ip: i, domain: d };
}

async function runVerify(row: ServerRow, ip: string, domain: string): Promise<RealityVerifyResult> {
  const raw = await realityScanRemote()
    .verify(row, ip, domain)
    .catch((e: unknown) => {
      throw new RealityScanError(502, "verify_failed", e instanceof Error ? e.message : String(e));
    });
  return parseVerifyOutput(ip, domain, raw);
}

export async function verifyCandidate(id: number, ip: unknown, domain: unknown) {
  const row = requireServer(id);
  const t = validateTarget(ip, domain);
  const result = await runVerify(row, t.ip, t.domain);
  const fresh = scanStateOf(requireServer(id));
  saveState(id, { ...fresh, verified: { ...fresh.verified, [t.domain]: result } });
  return { result, scan: scanView(requireServer(id)) };
}

async function applyServerName(row: ServerRow, sni: string): Promise<ServerApplyOutcome> {
  const before = getServerSubscriptionSettings(row);
  const next = { ...before, reality: { ...before.reality, server_name: sni } };
  const remote = realityScanRemote();
  const saved = await saveServerSubscriptionSettings(row.id, next, (server, opts) => remote.applySettings(server, opts));
  if (!saved.ok) {
    throw new RealityScanError(400, "validation_failed", saved.errors.map((e) => e.message).join("; "));
  }
  if (row.vless_deployed && !saved.server_apply.ok) {
    await saveServerSubscriptionSettings(row.id, before, async () => ({ ok: false, detail: "откат в панели" }));
    throw new RealityScanError(502, "apply_failed", `Узел не принял SNI: ${saved.server_apply.detail}`);
  }
  return saved.server_apply;
}

export async function applySni(id: number, domain: unknown, opts: { ip?: unknown; force?: unknown } = {}) {
  const row = requireServer(id);
  if (getServerSubscriptionSettings(row).security !== "reality") {
    throw new RealityScanError(409, "not_reality", "На сервере не Reality — SNI из подбора не применяется");
  }
  const state = scanStateOf(row);
  const d = String(domain ?? "").trim().toLowerCase();
  const ip = String(opts.ip ?? "").trim() || state.candidates.find((c) => c.domain === d)?.ip || "";
  const t = validateTarget(ip, d);
  const result = await runVerify(row, t.ip, t.domain);
  if (!result.ok && opts.force !== true) {
    saveState(id, { ...scanStateOf(requireServer(id)), verified: { ...state.verified, [t.domain]: result } });
    throw new RealityScanError(409, "verify_not_ok", `Кандидат не прошёл проверку: ${result.problems.join("; ")}`, { result });
  }
  const before = currentSni(row);
  const keepOriginal = state.previous_sni && state.applied_sni === before;
  const server_apply = await applyServerName(row, t.domain);
  const fresh = scanStateOf(requireServer(id));
  saveState(id, {
    ...fresh,
    verified: { ...fresh.verified, [t.domain]: result },
    previous_sni: keepOriginal ? state.previous_sni : before,
    applied_sni: t.domain,
    applied_at: new Date().toISOString(),
  });
  return { server_apply, result, scan: scanView(requireServer(id)) };
}

export async function rollbackSni(id: number) {
  const row = requireServer(id);
  const state = scanStateOf(row);
  if (!state.previous_sni) throw new RealityScanError(409, "nothing_to_rollback", "Нет прежнего SNI для отката");
  const server_apply = await applyServerName(row, state.previous_sni);
  const fresh = scanStateOf(requireServer(id));
  saveState(id, { ...fresh, previous_sni: null, applied_sni: null, applied_at: null });
  return { server_apply, scan: scanView(requireServer(id)) };
}
