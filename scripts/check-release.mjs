import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));

const json = new Set([
  "backend/src/openapi/adminOpenApi.json", "backend/src/openapi/endpointDescriptions.json",
  "backend/src/sbpBanksFallback.json",
]);
// Only reviewed screenshots of the isolated demo are allowed. Review replacements before updating hashes.
const demoScreenshots = new Map([
  ["docs/images/admin.png", "54cbdd18e2cb7649ef3202233ce7f43e4077712ceffb2df72b8e7069606a3974"],
  ["docs/images/pay.png", "085b19d72b071eca6f944b2ec4fe16d4edcb2b1062f115905c73a638573a253f"],
  ["docs/images/receipt.png", "efee7194216fd36609078154c0ea5925a79c50f88ee5b9fd609972bf2c922fc2"],
  ["docs/images/shop.png", "eaf7578599ce72ffe679bcd20ec6b57cbd1701dcdac109083208528306109133"],
  ["docs/images/users.png", "53c923668fc8a1786b74dcb1a3df9c3f8204ce98b72b20a0fa93462d5fd625a9"],
]);
function checkFile(file) {
  if (!lstatSync(file).isFile()) return "not a regular file";
  const bytes = readFileSync(file);
  const expected = demoScreenshots.get(file);
  if (expected) {
    if (createHash("sha256").update(bytes).digest("hex") !== expected) return "screenshot needs review";
    return;
  }
  return reason(file.replace(/^backend\/dist\//, "backend/src/"), bytes.toString("utf8"));
}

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
  const why = checkFile(file);
  if (why) {
    console.error(file, why);
    process.exitCode = 1;
  }
}
console.log("Checked", files.length, "files");
