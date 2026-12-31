#!/usr/bin/env node
/**
 * Безопасный осмотр и закрытие зависших payment_sessions (dry-run по умолчанию).
 * Запуск:
 *   node backend/scripts/sanitize-stuck-sessions.mjs --data /path/to/data.json
 *   node backend/scripts/sanitize-stuck-sessions.mjs --data /path/to/data.json --apply --ids id1,id2
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dataIdx = args.indexOf("--data");
const idsIdx = args.indexOf("--ids");
const dataPath = dataIdx >= 0 ? args[dataIdx + 1] : process.env.DATA_PATH;
if (!dataPath) throw new Error("Specify --data or DATA_PATH");
const targetIds =
  idsIdx >= 0 && args[idsIdx + 1]
    ? new Set(args[idsIdx + 1].split(",").map((s) => s.trim()).filter(Boolean))
    : null;

const raw = JSON.parse(fs.readFileSync(dataPath, "utf8"));
const sessions = Array.isArray(raw.payment_sessions) ? raw.payment_sessions : [];
const now = Date.now();

const candidates = sessions.filter((s) => {
  if (!s || typeof s !== "object") return false;
  if (targetIds) return targetIds.has(String(s.id));
  const ageH = (now - Date.parse(s.created_at || "")) / 3_600_000;
  return (s.status === "confirming" && ageH > 1) || (s.status === "pending_admin" && ageH > 72) || (s.status === "awaiting_proof" && ageH > 24);
});

console.log(`Found ${candidates.length} stuck payment session(s) in ${dataPath}:`);
for (const s of candidates) {
  console.log(
    `  - ${s.id} | status=${s.status} | kind=${s.kind} | tg_user_id=${s.tg_user_id} | created_at=${s.created_at}`,
  );
}

if (!apply) {
  console.log("Dry-run mode. Pass --apply to archive & remove listed sessions (backup created automatically).");
  process.exit(0);
}

const backupPath = `${dataPath}.bak.${Date.now()}`;
fs.copyFileSync(dataPath, backupPath);
const removeIds = new Set(candidates.map((s) => s.id));
raw.payment_sessions = sessions.filter((s) => !removeIds.has(s.id));
fs.writeFileSync(`${dataPath}.tmp`, JSON.stringify(raw, null, 2));
fs.renameSync(`${dataPath}.tmp`, dataPath);
console.log(`Backup written to ${backupPath}. Removed ${removeIds.size} session(s).`);
