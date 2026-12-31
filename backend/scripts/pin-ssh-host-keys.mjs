/**
 * One-shot: for servers with empty ssh_host_key_sha256, open SSH once,
 * capture observed fingerprint into pending, then persist pin.
 *
 * Usage (on panel host, from backend/):
 *   node scripts/pin-ssh-host-keys.mjs           # dry-run
 *   node scripts/pin-ssh-host-keys.mjs --yes     # write pins
 */
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distRoot = path.resolve(__dirname, "../dist");

async function load(mod) {
  return import(pathToFileURL(path.join(distRoot, mod)).href);
}

const yes = process.argv.includes("--yes");

const { initDb, listServersOrdered, updateServer, getServer } = await load("db.js");
const { testSshConnection } = await load("ssh.js");
const { getPendingHostKey, clearPendingHostKey } = await load("pendingHostKeys.js");
const { normalizeHostKeySha256 } = await load("sshHostKey.js");

initDb();

const rows = listServersOrdered().filter((s) => !normalizeHostKeySha256(s.ssh_host_key_sha256));
console.log(`Servers without pin: ${rows.length}`);
if (rows.length === 0) process.exit(0);

const results = [];
for (const row of rows) {
  process.stdout.write(`#${row.id} ${row.host} … `);
  try {
    const r = await testSshConnection({
      host: row.host,
      port: row.ssh_port,
      username: row.ssh_user,
      passwordEnc: row.ssh_password_enc,
      hostKeySha256: "",
      serverId: row.id,
    });
    const sha = normalizeHostKeySha256(r.host_key_unconfirmed || getPendingHostKey(row.id) || "");
    if (!sha || sha.length !== 64) {
      console.log(`no fingerprint (${r.detail || "fail"})`);
      results.push({ id: row.id, ok: false, detail: r.detail });
      continue;
    }
    console.log(`sha=${sha.slice(0, 16)}… ok=${r.ok}`);
    if (yes) {
      updateServer(row.id, { ssh_host_key_sha256: sha });
      clearPendingHostKey(row.id);
      const next = getServer(row.id);
      results.push({ id: row.id, ok: true, pinned: Boolean(next?.ssh_host_key_sha256) });
    } else {
      results.push({ id: row.id, ok: true, dry_run: true, sha256: sha });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.log(`error: ${msg}`);
    results.push({ id: row.id, ok: false, error: msg });
  }
}

console.log(yes ? "DONE (pins written)" : "DRY-RUN (pass --yes to write pins)");
console.log(JSON.stringify(results, null, 2));
