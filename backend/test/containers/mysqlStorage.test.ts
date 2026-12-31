import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  documentChecksum,
  readDocumentText,
  removeDocumentForTests,
  verifyDocumentChecksums,
  writeDocumentText,
  writeDocumentTextAsync,
} from "../../src/documentStorage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL_DIR = path.resolve(__dirname, "../../sql");
const MIGRATIONS_DIR = path.join(SQL_DIR, "migrations");

const MYSQL_HOST = process.env.MYSQL_HOST?.trim() || "127.0.0.1";
const MYSQL_PORT = Number(process.env.MYSQL_PORT) || 3306;
const MYSQL_USER = process.env.MYSQL_USER?.trim() || "";
const MYSQL_PASSWORD = process.env.MYSQL_PASSWORD ?? "";
const MYSQL_DATABASE = process.env.MYSQL_DATABASE?.trim() || "";

const hasMysqlEnv = Boolean(MYSQL_USER && MYSQL_DATABASE && MYSQL_DATABASE.endsWith("_test"));

describe("SQL migrations MySQL 8.0 / MariaDB dialect compatibility", () => {
  it("contains sequential migrations starting from 001 without MariaDB-only ALTER TABLE IF [NOT] EXISTS syntax", () => {
    const migrationFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    expect(migrationFiles.length).toBeGreaterThanOrEqual(16);
    expect(migrationFiles[0]).toMatch(/^001_/);
    expect(migrationFiles).toContain("016_system_logs.sql");
    migrationFiles.forEach((file, idx) => {
      const expectedPrefix = `${String(idx + 1).padStart(3, "0")}_`;
      expect(file.startsWith(expectedPrefix), `${file} should start with ${expectedPrefix}`).toBe(true);
    });

    for (const file of migrationFiles) {
      const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      expect(
        sqlText,
        `${file} uses MariaDB-only ADD/DROP COLUMN IF [NOT] EXISTS syntax that fails on MySQL 8.0`,
      ).not.toMatch(/ALTER\s+TABLE[\s\S]*?\b(?:ADD|DROP)\s+COLUMN\s+IF\s+(?:NOT\s+)?EXISTS\b/i);
    }
  });
});

if (process.env.CI && !hasMysqlEnv) {
  throw new Error(
    "CI is set for mysqlStorage.test.ts, but MYSQL_USER / MYSQL_DATABASE (*_test) env vars are missing",
  );
}

describe.skipIf(!hasMysqlEnv)("MySQL migrations (001..015) and documentStorage CRUD (mysql & dual)", () => {
  let conn: mysql.Connection;
  let tempDir: string;
  const origStorageMode = process.env.STORAGE_MODE;
  const origDataPath = process.env.DATA_PATH;
  const origPanelSettingsPath = process.env.PANEL_SETTINGS_PATH;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vpn-mysql-storage-test-"));
    process.env.DATA_PATH = path.join(tempDir, "data.json");

    conn = await mysql.createConnection({
      host: MYSQL_HOST,
      port: MYSQL_PORT,
      user: MYSQL_USER,
      password: MYSQL_PASSWORD,
      database: MYSQL_DATABASE,
      allowPublicKeyRetrieval: true,
      multipleStatements: false,
    });

    // Drop all existing tables in the isolated _test database
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    const [tables] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?",
      [MYSQL_DATABASE],
    );
    for (const row of tables) {
      const name = String(row.TABLE_NAME ?? "");
      if (name) await conn.query(`DROP TABLE IF EXISTS \`${name.replace(/`/g, "``")}\``);
    }
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
  });

  afterAll(async () => {
    if (origStorageMode === undefined) delete process.env.STORAGE_MODE;
    else process.env.STORAGE_MODE = origStorageMode;
    if (origDataPath === undefined) delete process.env.DATA_PATH;
    else process.env.DATA_PATH = origDataPath;
    if (origPanelSettingsPath === undefined) delete process.env.PANEL_SETTINGS_PATH;
    else process.env.PANEL_SETTINGS_PATH = origPanelSettingsPath;
    if (conn) await conn.end();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("bootstraps documents table, applies all migrations 001..015 via documentStorageWorker, and supports dual/mysql CRUD", async () => {
    const docName = "panel_settings";
    const filePath = path.join(tempDir, "panel_settings.json");
    process.env.PANEL_SETTINGS_PATH = filePath;

    // 1. STORAGE_MODE=dual on a completely empty DB triggers documentStorageWorker -> applies 001..015.sql
    process.env.STORAGE_MODE = "dual";
    const dualBody = JSON.stringify({ ok: true, mode: "dual", v: 1 });
    writeDocumentText(docName, filePath, dualBody);
    expect(fs.existsSync(filePath)).toBe(true);
    expect(fs.readFileSync(filePath, "utf8")).toBe(dualBody);

    // Verify all 15 migrations were applied & recorded in schema_migrations
    const migrationFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const [appliedRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT name FROM schema_migrations ORDER BY name ASC",
    );
    expect(appliedRows.map((r) => String(r.name))).toEqual(migrationFiles);

    // Verify tables and 014_config_vault_sync columns exist
    const [tables] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?",
      [MYSQL_DATABASE],
    );
    const tableNames = tables.map((r) => String(r.TABLE_NAME));
    expect(tableNames).toContain("documents");
    expect(tableNames).toContain("schema_migrations");
    expect(tableNames).toContain("openflux_channels");
    expect(tableNames.length).toBeGreaterThanOrEqual(16);

    const [syncCols] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('config_vault_groups', 'whitelist_groups') AND COLUMN_NAME = 'source_url'`,
      [MYSQL_DATABASE],
    );
    expect(syncCols).toHaveLength(2);

    // Verify dual write + SHA-256 checksum
    const [dualRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT body_text, checksum FROM documents WHERE name = ?",
      [docName],
    );
    expect(dualRows).toHaveLength(1);
    expect(dualRows[0]!.body_text).toBe(dualBody);
    expect(dualRows[0]!.checksum).toBe(documentChecksum(dualBody));

    const checks = verifyDocumentChecksums();
    const psCheck = checks.find((c) => c.name === docName);
    expect(psCheck?.ok).toBe(true);

    // 2. STORAGE_MODE=mysql: writes via async queue (MySQL first, then snapshot file) and reads consistently
    process.env.STORAGE_MODE = "mysql";
    fs.rmSync(filePath, { force: true });
    const mysqlBody = JSON.stringify({ ok: true, mode: "mysql", v: 2 });
    await writeDocumentTextAsync(docName, filePath, mysqlBody);
    expect(fs.existsSync(filePath)).toBe(true);
    expect(fs.readFileSync(filePath, "utf8")).toBe(mysqlBody);
    expect(readDocumentText(docName, filePath)).toBe(mysqlBody);

    const [mysqlRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT body_text, checksum FROM documents WHERE name = ?",
      [docName],
    );
    expect(mysqlRows).toHaveLength(1);
    expect(mysqlRows[0]!.body_text).toBe(mysqlBody);
    expect(mysqlRows[0]!.checksum).toBe(documentChecksum(mysqlBody));

    // 3. Cleanup via removeDocumentForTests deletes row in MySQL
    removeDocumentForTests(docName, filePath);
    const [afterDel] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT name FROM documents WHERE name = ?",
      [docName],
    );
    expect(afterDel).toHaveLength(0);
  });
});
