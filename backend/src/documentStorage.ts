import { resolveDataPath } from "./runtimePaths.js";
import { spawn, type ChildProcess } from "node:child_process";
import { workerRegistry } from "./workerRegistry.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";


export type StorageMode = "json" | "dual" | "mysql";

export type DocumentSpec = {
  name: string;
  filePath: string;
};

type WorkerOk = {
  id: number;
  ok: true;
  text?: string | null;
  checksum?: string | null;
  checksums?: Record<string, string>;
};
type WorkerErr = { id: number; ok: false; error: string };

type WorkerHandle = {
  seq: number;
  proc: ChildProcess;
  ipcDir: string;
  reqPath: string;
  goPath: string;
  resPath: string;
};

const WORKER_TIMEOUT_MS = Math.max(5_000, Number(process.env.MYSQL_WORKER_TIMEOUT_MS) || 15_000);
const textCache = new Map<string, string | null>();
let workerSeq = 0;
let atomicWriteSeq = 0;
let helper: WorkerHandle | null = null;
const liveHelpers = new Set<WorkerHandle>();
let jobId = 0;
let sleepFlag: Int32Array | null = null;

export function storageMode(): StorageMode {
  const raw = String(process.env.STORAGE_MODE ?? "json").trim().toLowerCase();
  if (raw === "dual" || raw === "mysql") return raw;
  return "json";
}

export function dataDir(): string {
  const dataPath = resolveDataPath();
  return path.dirname(dataPath);
}

export function listDocuments(): DocumentSpec[] {
  const dir = dataDir();
  const file = (name: string, fallback: string, envKey?: string) => ({
    name,
    filePath: (envKey && process.env[envKey]) || path.join(dir, fallback),
  });
  return [
    file("data", "data.json", "DATA_PATH"),
    file("panel_settings", "panel_settings.json", "PANEL_SETTINGS_PATH"),
    file("daily_gift_store", "daily_gift_store.json", "DAILY_GIFT_STORE_PATH"),
    file("webapp_banners_store", "webapp_banners_store.json", "WEBAPP_BANNERS_STORE_PATH"),
    file("device_limit_store", "device_limit_store.json", "DEVICE_LIMIT_STORE_PATH"),
    file("surveys_store", "surveys_store.json", "SURVEYS_STORE_PATH"),
    file("test_feedback_store", "test_feedback_store.json", "TEST_FEEDBACK_STORE_PATH"),
    file("trigger_mailings_store", "trigger_mailings_store.json", "TRIGGER_MAILINGS_STORE_PATH"),
    file("scheduled_mailings", "scheduled_mailings.json", "SCHEDULED_MAILINGS_PATH"),
    file("auto_communications", "auto_communications_store.json", "AUTO_COMMUNICATIONS_STORE_PATH"),
    file("payment_session_log", "payment_session_logs.json", "PAYMENT_SESSION_LOG_PATH"),
    file("config_vault", "config_vault.json", "CONFIG_VAULT_PATH"),
    file("whitelist_vault", "whitelist_vault.json", "WHITELIST_VAULT_PATH"),
    file("communication_message_log", "communication_message_log.json"),
    file("trigger_mailings_history", "trigger_mailings_history.json", "TRIGGER_MAILINGS_HISTORY_PATH"),
    file("ai_chat_logs", "ai_chat_logs.json", "AI_LOGS_PATH"),
    file("panel_secrets", "panel_secrets.json", "PANEL_SECRETS_PATH"),
    file("statistics_store", "statistics_store.json", "STATISTICS_STORE_PATH"),
  ];
}

export function documentChecksum(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function atomicWrite(filePath: string, text: string, opts?: { fsync?: boolean }): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${++atomicWriteSeq}.tmp`;
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeFileSync(fd, text, { encoding: "utf8" });
    const shouldFsync = opts?.fsync !== false && process.env.NODE_ENV !== "test" && !process.env.VITEST;
    if (shouldFsync) {
      fs.fsyncSync(fd);
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

const mirrorWriteChains = new Map<string, Promise<void>>();

/** Неблокирующая атомарная запись резервного снимка файла (в режиме mysql основной источник — БД). */
function atomicWriteAsync(filePath: string, text: string): Promise<void> {
  const prev = mirrorWriteChains.get(filePath) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${++atomicWriteSeq}.tmp`;
      try {
        await fs.promises.writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
        await fs.promises.rename(tmp, filePath);
      } catch (e) {
        await fs.promises.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    });
  mirrorWriteChains.set(filePath, next);
  void next.finally(() => {
    if (mirrorWriteChains.get(filePath) === next) mirrorWriteChains.delete(filePath);
  });
  return next;
}

function sleepMs(ms: number): void {
  if (!sleepFlag) sleepFlag = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(sleepFlag, 0, 0, ms);
}

function cleanupWorkerFiles(w: WorkerHandle): void {
  fs.rmSync(w.ipcDir, { recursive: true, force: true });
}

function terminateWorker(w: WorkerHandle): void {
  if (helper === w) helper = null;
  try {
    w.proc.kill("SIGKILL");
  } catch {
    /* already exited */
  }
  cleanupWorkerFiles(w);
}

function ensureHelper(): WorkerHandle {
  if (helper && helper.proc.exitCode == null && helper.proc.signalCode == null) return helper;
  const seq = ++workerSeq;
  const ipcDir = fs.mkdtempSync(path.join(os.tmpdir(), `vpn-doc-${process.pid}-${seq}-`));
  try {
    fs.chmodSync(ipcDir, 0o700);
  } catch {
    /* ignore on platforms without chmod */
  }
  const reqPath = path.join(ipcDir, "req");
  const goPath = path.join(ipcDir, "go");
  const resPath = path.join(ipcDir, "res");
  const ext = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const script = fileURLToPath(new URL(`./documentStorageWorker.${ext}`, import.meta.url));
  const args = ext === "ts" ? ["--import", "tsx", script, "--serve", reqPath, goPath, resPath] : [script, "--serve", reqPath, goPath, resPath];
  const proc = spawn(process.execPath, args, {
    stdio: ["ignore", "ignore", "inherit"],
    env: process.env,
  });
  const handle: WorkerHandle = { seq, proc, ipcDir, reqPath, goPath, resPath };
  helper = handle;
  liveHelpers.add(handle);
  proc.on("exit", () => {
    liveHelpers.delete(handle);
    // Сбрасываем ссылку только если это всё ещё актуальный воркер — иначе
    // запоздалый exit убитого воркера сотрёт ссылку на уже запущенный новый.
    if (helper === handle) helper = null;
    cleanupWorkerFiles(handle);
  });
  return handle;
}

type AsyncWaiter = {
  resolve: () => void;
  reject: (err: Error) => void;
};

type PendingAsyncUpsert = {
  filePath: string;
  text: string;
  waiters: AsyncWaiter[];
};

type ActiveAsyncJob = {
  id: number;
  op: "upsert";
  name: string;
  deadline: number;
  worker: WorkerHandle;
  timer: ReturnType<typeof setTimeout> | null;
  onSuccess: (done: WorkerOk) => void;
  onError: (err: Error) => void;
};

let activeAsyncJob: ActiveAsyncJob | null = null;
const pendingAsyncUpserts = new Map<string, PendingAsyncUpsert>();

function startWorkerJob(
  worker: WorkerHandle,
  op: "upsert" | "read" | "delete" | "checksum" | "checksum-all",
  name: string,
  text?: string,
): number {
  const id = ++jobId;
  fs.rmSync(worker.resPath, { force: true });
  fs.rmSync(worker.goPath, { force: true });
  fs.writeFileSync(worker.reqPath, JSON.stringify({ id, op, name, text: text ?? "" }), { mode: 0o600 });
  fs.writeFileSync(worker.goPath, String(id), { mode: 0o600 });
  return id;
}

function tryConsumeWorkerReply(worker: WorkerHandle, id: number, op: string): WorkerOk | null {
  if (!fs.existsSync(worker.resPath)) return null;
  const done = JSON.parse(fs.readFileSync(worker.resPath, "utf8")) as WorkerOk | WorkerErr;
  fs.rmSync(worker.resPath, { force: true });
  if (done.id !== id) return null;
  if (!done.ok) throw new Error(done.error || `mysql ${op} failed`);
  return done;
}

function finishActiveAsyncJobSync(): void {
  const job = activeAsyncJob;
  if (!job) return;
  if (job.timer) {
    clearTimeout(job.timer);
    job.timer = null;
  }
  activeAsyncJob = null;
  try {
    for (;;) {
      const reply = tryConsumeWorkerReply(job.worker, job.id, job.op);
      if (reply) {
        job.onSuccess(reply);
        return;
      }
      if (job.worker.proc.exitCode != null || job.worker.proc.signalCode) {
        if (helper === job.worker) helper = null;
        throw new Error(`mysql helper exited (${job.worker.proc.exitCode ?? job.worker.proc.signalCode}) during ${job.op} ${job.name}`.trim());
      }
      if (Date.now() >= job.deadline) {
        terminateWorker(job.worker);
        throw new Error(`mysql ${job.op} timeout for ${job.name || "all"}`);
      }
      sleepMs(2);
    }
  } catch (e) {
    job.onError(e instanceof Error ? e : new Error(String(e)));
  }
}

function pollActiveAsyncJob(): void {
  const job = activeAsyncJob;
  if (!job) return;
  try {
    const reply = tryConsumeWorkerReply(job.worker, job.id, job.op);
    if (reply) {
      activeAsyncJob = null;
      job.onSuccess(reply);
      return;
    }
    if (job.worker.proc.exitCode != null || job.worker.proc.signalCode) {
      if (helper === job.worker) helper = null;
      activeAsyncJob = null;
      job.onError(new Error(`mysql helper exited (${job.worker.proc.exitCode ?? job.worker.proc.signalCode}) during ${job.op} ${job.name}`.trim()));
      return;
    }
    if (Date.now() >= job.deadline) {
      terminateWorker(job.worker);
      activeAsyncJob = null;
      job.onError(new Error(`mysql ${job.op} timeout for ${job.name || "all"}`));
      return;
    }
    job.timer = setTimeout(pollActiveAsyncJob, 5);
    job.timer.unref?.();
  } catch (e) {
    activeAsyncJob = null;
    job.onError(e instanceof Error ? e : new Error(String(e)));
  }
}

function pumpAsyncUpserts(): void {
  if (activeAsyncJob || pendingAsyncUpserts.size === 0) return;
  const first = pendingAsyncUpserts.entries().next();
  if (first.done) return;
  const [name, entry] = first.value;
  pendingAsyncUpserts.delete(name);

  const mode = storageMode();
  if (mode === "json") {
    for (const w of entry.waiters) w.resolve();
    queueMicrotask(pumpAsyncUpserts);
    return;
  }

  try {
    const worker = ensureHelper();
    const id = startWorkerJob(worker, "upsert", name, entry.text);
    const resolveWaiters = () => {
      for (const w of entry.waiters) w.resolve();
      queueMicrotask(pumpAsyncUpserts);
    };
    const rejectWaiters = (err: Error) => {
      for (const w of entry.waiters) w.reject(err);
      queueMicrotask(pumpAsyncUpserts);
    };
    activeAsyncJob = {
      id,
      op: "upsert",
      name,
      deadline: Date.now() + WORKER_TIMEOUT_MS,
      worker,
      timer: null,
      onSuccess: () => {
        if (mode === "mysql") {
          if (!pendingAsyncUpserts.has(name)) {
            textCache.set(name, entry.text);
          }
          // Резервный снимок на диск пишем асинхронно без fsyncSync, чтобы не блокировать event loop
          void atomicWriteAsync(entry.filePath, entry.text)
            .catch((err) => {
              console.error(`[documents] async mirror write failed (${name}):`, err instanceof Error ? err.message : err);
            })
            .finally(() => {
              resolveWaiters();
            });
          return;
        }
        resolveWaiters();
      },
      onError: (err) => {
        console.error(`[documents] mysql async write failed (${name}):`, err.message);
        if (mode === "mysql") {
          if (!pendingAsyncUpserts.has(name)) {
            textCache.delete(name);
          }
          rejectWaiters(err);
        } else {
          // В режиме dual локальный файл уже записан, не роняем вызывающего.
          resolveWaiters();
        }
      },
    };
    activeAsyncJob.timer = setTimeout(pollActiveAsyncJob, 5);
    activeAsyncJob.timer.unref?.();
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    console.error(`[documents] mysql async write failed (${name}):`, err.message);
    if (mode === "mysql") {
      if (!pendingAsyncUpserts.has(name)) {
        textCache.delete(name);
      }
      for (const w of entry.waiters) w.reject(err);
    } else {
      for (const w of entry.waiters) w.resolve();
    }
    queueMicrotask(pumpAsyncUpserts);
  }
}

function callWorker(
  op: "upsert" | "read" | "delete" | "checksum" | "checksum-all",
  name: string,
  text?: string,
): WorkerOk {
  finishActiveAsyncJobSync();
  const worker = ensureHelper();
  const id = startWorkerJob(worker, op, name, text);
  const deadline = Date.now() + WORKER_TIMEOUT_MS;
  for (;;) {
    const reply = tryConsumeWorkerReply(worker, id, op);
    if (reply) return reply;
    if (worker.proc.exitCode != null || worker.proc.signalCode) {
      if (helper === worker) helper = null;
      throw new Error(`mysql helper exited (${worker.proc.exitCode ?? worker.proc.signalCode}) during ${op} ${name}`.trim());
    }
    if (Date.now() >= deadline) {
      // Воркер мог зависнуть на запросе: убиваем его и не даём разделить файлы с новым.
      terminateWorker(worker);
      throw new Error(`mysql ${op} timeout for ${name || "all"}`);
    }
    sleepMs(2);
  }
}

process.on("exit", () => {
  for (const w of liveHelpers) terminateWorker(w);
  liveHelpers.clear();
});

/** Точный текст документа. В json/dual — файл. В mysql — строка MySQL, иначе файл. */
export function readDocumentText(name: string, filePath: string): string | null {
  if (storageMode() !== "mysql") {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, "utf8");
  }
  if (textCache.has(name)) return textCache.get(name) ?? null;
  try {
    const row = callWorker("read", name);
    if (typeof row.text === "string") {
      textCache.set(name, row.text);
      return row.text;
    }
  } catch (e) {
    console.error("[documents] mysql read failed:", name, e instanceof Error ? e.message : e);
    throw e;
  }
  const fromFile = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
  textCache.set(name, fromFile);
  return fromFile;
}

/**
 * json — только файл.
 * dual — сначала файл, затем MySQL (ошибка MySQL не роняет API).
 * mysql — сначала MySQL, затем снимок в файл.
 */
export function writeDocumentText(name: string, filePath: string, text: string): void {
  const superseded = pendingAsyncUpserts.get(name);
  pendingAsyncUpserts.delete(name);
  const mode = storageMode();
  if (mode !== "mysql") atomicWrite(filePath, text);
  if (mode === "json") {
    if (superseded) {
      for (const w of superseded.waiters) w.resolve();
    }
    return;
  }
  try {
    callWorker("upsert", name, text);
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    if (mode === "dual") {
      console.error("[documents] mysql write skipped:", name, err.message);
      if (superseded) {
        for (const w of superseded.waiters) w.resolve();
      }
      return;
    }
    if (superseded) {
      for (const w of superseded.waiters) w.reject(err);
    }
    throw e;
  }
  if (mode === "mysql") {
    textCache.set(name, text);
    // В режиме mysql данные уже зафиксированы в БД — локальный снимок пишем без блокирующего fsyncSync
    atomicWrite(filePath, text, { fsync: false });
  }
  if (superseded) {
    for (const w of superseded.waiters) w.resolve();
  }
}

/** Фоновая запись без блокировки event loop (`setTimeout` вместо `Atomics.wait`). */
export function writeDocumentTextAsync(name: string, filePath: string, text: string): Promise<void> {
  const mode = storageMode();
  if (mode !== "mysql") atomicWrite(filePath, text);
  if (mode === "json") return Promise.resolve();
  if (mode === "mysql") {
    // Синхронизируем кеш сразу, чтобы чтение во время фоновой записи не возвращало устаревшие данные.
    textCache.set(name, text);
  }
  return new Promise((resolve, reject) => {
    const existing = pendingAsyncUpserts.get(name);
    if (existing) {
      existing.filePath = filePath;
      existing.text = text;
      existing.waiters.push({ resolve, reject });
    } else {
      pendingAsyncUpserts.set(name, { filePath, text, waiters: [{ resolve, reject }] });
    }
    pumpAsyncUpserts();
  });
}

/** Только для PANEL_TEST_HOOKS: документ исчезает из файла, MySQL и кеша. */
export function removeDocumentForTests(name: string, filePath: string): void {
  const superseded = pendingAsyncUpserts.get(name);
  pendingAsyncUpserts.delete(name);
  if (superseded) {
    for (const w of superseded.waiters) w.resolve();
  }
  finishActiveAsyncJobSync();
  fs.rmSync(filePath, { force: true });
  textCache.delete(name);
  if (storageMode() !== "json") callWorker("delete", name);
}

export function importDocumentFiles(): { name: string; bytes: number; checksum: string }[] {
  const out: { name: string; bytes: number; checksum: string }[] = [];
  for (const doc of listDocuments()) {
    if (!fs.existsSync(doc.filePath)) continue;
    const text = fs.readFileSync(doc.filePath, "utf8");
    callWorker("upsert", doc.name, text);
    out.push({ name: doc.name, bytes: Buffer.byteLength(text), checksum: documentChecksum(text) });
  }
  return out;
}

export function verifyDocumentChecksums(): { name: string; ok: boolean; detail: string }[] {
  const rows: { name: string; ok: boolean; detail: string }[] = [];
  let checksums: Record<string, string> = {};
  try {
    checksums = callWorker("checksum-all", "").checksums ?? {};
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return listDocuments().map((doc) => ({ name: doc.name, ok: false, detail }));
  }
  for (const doc of listDocuments()) {
    if (!fs.existsSync(doc.filePath)) {
      rows.push({ name: doc.name, ok: true, detail: "no file" });
      continue;
    }
    const text = fs.readFileSync(doc.filePath, "utf8");
    const fileSum = documentChecksum(text);
    const dbSum = checksums[doc.name] ?? null;
    if (dbSum == null) {
      rows.push({ name: doc.name, ok: false, detail: "missing in mysql" });
      continue;
    }
    const ok = dbSum === fileSum;
    rows.push({ name: doc.name, ok, detail: ok ? "match" : `file ${fileSum.slice(0, 12)} != mysql ${dbSum.slice(0, 12)}` });
    if (!ok) console.error("[documents] checksum mismatch:", doc.name);
  }
  return rows;
}

export function startDocumentChecksumLoop(): void {
  if (storageMode() === "json") {
    workerRegistry.markStopped("documentChecksum");
    return;
  }
  if (storageMode() === "mysql") {
    for (const doc of listDocuments()) {
      try {
        readDocumentText(doc.name, doc.filePath);
      } catch (e) {
        console.error("[documents] warmup failed:", doc.name, e instanceof Error ? e.message : e);
      }
    }
  }
  const tick = () => {
    void workerRegistry
      .wrapTick("documentChecksum", async () => {
        const rows = verifyDocumentChecksums();
        const bad = rows.filter((r) => !r.ok);
        if (bad.length > 0) {
          throw new Error(`Checksum mismatch in ${bad.length} document(s): ${bad.map((b) => b.name).join(", ")}`);
        }
        console.log("[documents] checksum ok", rows.length);
      })
      .catch((e) => {
        console.error("[documents] checksum loop:", e instanceof Error ? e.message : e);
      });
  };
  // Однократная проверка целостности при старте вместо циклического хеширования каждые 60 с
  setTimeout(tick, 5_000);
}
