import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

type Job = {
  id: number;
  op: "upsert" | "read" | "delete" | "checksum" | "checksum-all";
  name: string;
  text?: string;
};
type Reply =
  | {
      id: number;
      ok: true;
      text?: string | null;
      checksum?: string | null;
      checksums?: Record<string, string>;
    }
  | { id: number; ok: false; error: string };

const reqPath = process.argv[3] ?? "";
const goPath = process.argv[4] ?? "";
const resPath = process.argv[5] ?? "";
if (process.argv[2] !== "--serve" || !reqPath || !goPath || !resPath) {
  throw new Error("document storage helper expects --serve <req> <go> <res>");
}

function checksum(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function publish(payload: Reply): void {
  const tmp = `${resPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
  fs.renameSync(tmp, resPath);
}

const sslEnabled = ["1", "true", "yes", "on"].includes((process.env.MYSQL_SSL ?? "").trim().toLowerCase());
const mysqlHost = String(process.env.MYSQL_HOST ?? "").trim() || "127.0.0.1";
const isLoopbackHost = mysqlHost === "127.0.0.1" || mysqlHost === "localhost" || mysqlHost === "::1";
const allowPublicKeyRetrieval =
  !sslEnabled &&
  (isLoopbackHost ||
    ["1", "true", "yes", "on"].includes((process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL ?? "").trim().toLowerCase()));
const mysqlUser = String(process.env.MYSQL_USER ?? "").trim();
const mysqlDatabase = String(process.env.MYSQL_DATABASE ?? "").trim();
if (!mysqlUser || !mysqlDatabase) {
  throw new Error("MYSQL_USER and MYSQL_DATABASE env variables are required when STORAGE_MODE=mysql");
}
const pool = mysql.createPool({
  host: mysqlHost,
  port: Number(process.env.MYSQL_PORT) || 3306,
  user: mysqlUser,
  password: process.env.MYSQL_PASSWORD || "",
  database: mysqlDatabase,
  charset: "utf8mb4",
  connectTimeout: 5_000,
  waitForConnections: true,
  connectionLimit: 2,
  enableKeepAlive: true,
  multipleStatements: false,
  ...(allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
  ...(sslEnabled
    ? { ssl: { rejectUnauthorized: (process.env.MYSQL_SSL_REJECT_UNAUTHORIZED ?? "1").trim() !== "0" } }
    : {}),
});

await pool.query(
  `CREATE TABLE IF NOT EXISTS documents (
    name VARCHAR(64) NOT NULL PRIMARY KEY,
    body_text LONGTEXT NOT NULL,
    checksum CHAR(64) NOT NULL,
    updated_at DATETIME(3) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
);

function splitSqlStatements(sqlText: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i]!;
    const next = sqlText[i + 1] ?? "";
    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        cur += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (!inSingle && !inDouble && !inBacktick) {
      if (ch === "-" && next === "-") {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === ";") {
        const trimmed = cur.trim();
        if (trimmed) out.push(trimmed);
        cur = "";
        continue;
      }
    }
    if (ch === "'" && !inDouble && !inBacktick) {
      if (inSingle && next === "'") {
        cur += "''";
        i++;
        continue;
      }
      if (sqlText[i - 1] !== "\\") inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && !inBacktick) {
      if (sqlText[i - 1] !== "\\") inDouble = !inDouble;
    } else if (ch === "`" && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
    }
    cur += ch;
  }
  const tail = cur.trim();
  if (tail) out.push(tail);
  return out;
}

async function applyMigrations(): Promise<void> {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "sql", "migrations");
  if (!fs.existsSync(dir)) return;
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(128) NOT NULL PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  );
  const [doneRows] = await pool.query<mysql.RowDataPacket[]>("SELECT name FROM schema_migrations");
  const done = new Set(doneRows.map((r) => String(r.name)));
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && !f.startsWith("."))
    .sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    const statements = splitSqlStatements(text);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const sql of statements) {
        try {
          await conn.query(sql);
        } catch (err) {
          const sqlErr = err as { errno?: number; code?: string };
          const isDupCol =
            (sqlErr.errno === 1060 || sqlErr.code === "ER_DUP_FIELDNAME") &&
            /^\s*ALTER\s+TABLE\b/i.test(sql) &&
            /\bADD\s+COLUMN\b/i.test(sql);
          if (!isDupCol) throw err;
        }
      }
      await conn.query("INSERT IGNORE INTO schema_migrations (name, applied_at) VALUES (?, NOW(3))", [file]);
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  }
}

await applyMigrations();

async function handle(job: Job): Promise<Reply> {
  if (job.op === "upsert") {
    const text = String(job.text ?? "");
    const sum = checksum(text);
    await pool.query(
      `INSERT INTO documents (name, body_text, checksum, updated_at)
       VALUES (?, ?, ?, NOW(3))
       ON DUPLICATE KEY UPDATE body_text = VALUES(body_text), checksum = VALUES(checksum), updated_at = NOW(3)`,
      [job.name, text, sum],
    );
    return { id: job.id, ok: true, checksum: sum };
  }
  if (job.op === "delete") {
    await pool.query("DELETE FROM documents WHERE name = ?", [job.name]);
    return { id: job.id, ok: true };
  }
  if (job.op === "read") {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT body_text FROM documents WHERE name = ? LIMIT 1",
      [job.name],
    );
    const text = rows[0] ? String(rows[0].body_text ?? "") : null;
    return { id: job.id, ok: true, text };
  }
  if (job.op === "checksum") {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT checksum FROM documents WHERE name = ? LIMIT 1",
      [job.name],
    );
    const sum = rows[0] ? String(rows[0].checksum ?? "") : null;
    return { id: job.id, ok: true, checksum: sum };
  }
  const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT name, checksum FROM documents");
  const checksums: Record<string, string> = {};
  for (const row of rows) checksums[String(row.name)] = String(row.checksum ?? "");
  return { id: job.id, ok: true, checksums };
}

const initialParentPid = process.ppid;
let busy = false;
let ticks = 0;

function pollGo(): void {
  if (busy || !fs.existsSync(goPath)) return;
  busy = true;
  void (async () => {
    let jobId = 0;
    try {
      const job = JSON.parse(fs.readFileSync(reqPath, "utf8")) as Job;
      jobId = job.id;
      fs.rmSync(goPath, { force: true });
      publish(await handle(job));
    } catch (e) {
      fs.rmSync(goPath, { force: true });
      publish({ id: jobId, ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      busy = false;
      if (fs.existsSync(goPath)) queueMicrotask(pollGo);
    }
  })();
}

try {
  const watcher = fs.watch(path.dirname(goPath), (_event, filename) => {
    if (!filename || filename === path.basename(goPath)) pollGo();
  });
  watcher.unref?.();
} catch {
  /* fallback to interval only */
}

setInterval(() => {
  if (++ticks % 4 === 0 && (process.ppid !== initialParentPid || process.ppid === 1)) {
    process.exit(0);
  }
  pollGo();
}, 250);
