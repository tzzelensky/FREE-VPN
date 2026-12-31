import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, mkdirSync, copyFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { createServer } from "node:net";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "panel-smoke-"));
const children = [];
const marker = () => randomBytes(18).toString("hex");

async function start(id) {
  const cwd = join(dir, id);
  const backend = join(cwd, "backend");
  mkdirSync(backend, { recursive: true });
  mkdirSync(join(cwd, "scripts"));
  copyFileSync(join(root, "scripts/setup-local.mjs"), join(cwd, "scripts/setup-local.mjs"));
  copyFileSync(join(root, "backend/.env.example"), join(backend, ".env.example"));
  const setup = () => spawnSync(process.execPath, ["scripts/setup-local.mjs"], { cwd });
  assert.equal(setup().status, 0);
  const secret = readFileSync(join(backend, ".env"), "utf8");
  assert.notEqual(setup().status, 0);
  assert.equal(readFileSync(join(backend, ".env"), "utf8"), secret);
  const sock = createServer().listen(0, "127.0.0.1");
  await once(sock, "listening");
  const port = sock.address().port;
  await new Promise(resolve => sock.close(resolve));
  const password = marker();
  const brand = marker().slice(0, 16);
  const env = {
    PATH: process.env.PATH, HOME: cwd, PORT: String(port), NODE_ENV: "production",
    PUBLIC_API_URL: "https://" + id + ".example", COOKIE_SECURE: "0",
    ADMIN_PASSWORD: password, XDG_STATE_HOME: join(cwd, "state"),
  };
  const proc = spawn(process.execPath, [join(root, "backend/dist/index.js")], { cwd: backend, env, stdio: "ignore" });
  children.push(proc);
  const url = "http://127.0.0.1:" + port + "/api/";
  const request = (path, opts = {}) => fetch(url + path, { signal: AbortSignal.timeout(5000), ...opts });
  for (let i = 0; i < 120; i++) {
    if ((await request("health").catch(() => null))?.ok) break;
    assert.equal(proc.exitCode, null, "startup failed");
    await wait(100);
  }
  assert.equal((await request("settings")).status, 401);
  const json = (method, body) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const login = await request("auth/login", json("POST", { username: "admin", password }));
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const auth = async (path, opts = {}) => {
    const res = await request(path, { ...opts, headers: { ...opts.headers, cookie } });
    assert.equal(res.status, 200, path);
    return res.json();
  };
  for (const key of ["users", "servers"]) {
    const body = await auth(key);
    assert.deepEqual(Array.isArray(body) ? body : body[key], [], key);
  }
  await auth("settings", json("PATCH", { panel: { brandName: brand } }));
  return { request, auth, cookie, brand, password, cwd };
}
try {
  const a = await start("alpha");
  const b = await start("beta");
  for (const [own, other] of [[a, b], [b, a]]) {
    assert.equal((await own.request("settings", { headers: { cookie: other.cookie } })).status, 401);
    const settings = JSON.stringify(await own.auth("settings"));
    assert.ok(settings.includes(own.brand));
    assert.ok(!settings.includes(other.brand) && !settings.includes(own.password));
    const state = join(own.cwd, "state/vpn-admin");
    const saved = readFileSync(join(state, "panel_settings.json"), "utf8");
    assert.ok(saved.includes(own.brand) && !saved.includes(other.brand));
    for (const file of readdirSync(state).filter(f => f.endsWith(".json"))) {
      assert.ok(!readFileSync(join(state, file), "utf8").includes(other.brand));
    }
  }
  console.log("OK: two clean instances, empty users and servers, separate storage, brands and sessions");
} finally {
  for (const proc of children) {
    if (proc.exitCode === null && !proc.signalCode) {
      proc.kill("SIGKILL");
      await once(proc, "exit");
    }
  }
  rmSync(dir, { recursive: true, force: true });
}
