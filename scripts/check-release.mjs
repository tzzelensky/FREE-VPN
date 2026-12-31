import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));

const json = new Set([
  "backend/src/openapi/adminOpenApi.json", "backend/src/openapi/endpointDescriptions.json",
  "backend/src/sbpBanksFallback.json",
]);
function reason(file, text) {
  if (/(^|\/)(\.env(?!\.example$)|\.claude|\.cursor|\.agents|data|uploads|receipts|backups|node_modules|coverage|artifacts|\.venv|\.ssh)(\/|$|\.)/i.test(file)
    || /\.(log|bak|dump|sqlite\d*|db|ovpn|key|pem|p12|zip|gz|tgz|har|session|png|jpe?g|pdf|map)$/i.test(file)
    || (/\.json$/i.test(file) && !json.has(file) && !/^(backend\/|frontend\/)?(package(-lock)?|tsconfig)\.json$/.test(file))
    || (/\.sql$/i.test(file) && !file.startsWith("backend/sql/"))) return "unexpected file";
  if (text.includes("\0")) return "binary";
  if (/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s+[A-Za-z0-9+/=\s]{60,}/.test(text)
    || /^(?:APP_SECRET|SESSION_SECRET|TELEGRAM_BOT_TOKEN|ADMIN_PASSWORD(?:_HASH)?|MYSQL_PASSWORD)=(?!\$\{\w+\}$)\S+/m.test(text)
    || /(?:github_pat_|ghp_)[a-zA-Z0-9_]{32,}/.test(text)
    || /\/(?:Users|home)\/[\w.-]+\/(?:Desktop|Downloads|git_clone|\.ssh)\//.test(text)) return "possible private data";
}
for (const file of ["backend/.env", "backend/src/data.json", "frontend/public/receipt.pdf", "backup.sql", "a.key", ".env.local"])
  assert.ok(reason(file, ""));
assert.ok(reason("a.ts", "SESSION_SECRET=" + "X".repeat(32)));
assert.ok(reason("b.ts", "ghp_" + "Z".repeat(36)));
assert.equal(reason("backend/.env.example", "SESSION_SECRET="), undefined);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = (dir === "." ? "" : dir + "/") + entry.name;
    return entry.isDirectory() ? walk(file) : [file];
  });
}
const files = process.argv.includes("--archive") ? walk(".") :
  execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
if (process.argv.includes("--dist")) files.push(...walk("backend/dist"), ...walk("frontend/dist"));
assert.ok(files.includes("backend/package.json") && files.includes("frontend/package.json"));
for (const file of files) {
  const why = !lstatSync(file).isFile() ? "not a regular file" :
    reason(file.replace(/^backend\/dist\//, "backend/src/"), readFileSync(file, "utf8"));
  if (why) {
    console.error(file, why);
    process.exitCode = 1;
  }
}
console.log("Checked", files.length, "files");
