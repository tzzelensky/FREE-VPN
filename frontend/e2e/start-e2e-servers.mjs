import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const repoDir = path.resolve(frontendDir, "..");
const backendDir = path.join(repoDir, "backend");

const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT || 4177);
const FRONTEND_PORT = Number(process.env.E2E_FRONTEND_PORT || 4178);
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const FRONTEND_URL = `http://127.0.0.1:${FRONTEND_PORT}`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vpn-e2e-pw-"));
fs.writeFileSync(path.join(tmpDir, ".env"), "ADMIN_USER=admin\nADMIN_PASSWORD=e2e-admin-pass\n", "utf8");

const backendDist = path.join(backendDir, "dist", "index.js");
if (!fs.existsSync(backendDist)) {
  console.error(`[e2e] Missing ${backendDist}. Run 'cd backend && npm run build' first.`);
  process.exit(1);
}
const frontendDist = path.join(frontendDir, "dist", "index.html");
if (!fs.existsSync(frontendDist)) {
  console.error(`[e2e] Missing ${frontendDist}. Run 'cd frontend && npm run build' first.`);
  process.exit(1);
}

// Local fake Telegram Bot API so E2E never hits api.telegram.org
const tgMockServer = http.createServer((req, res) => {
  req.resume();
  const method = String(req.url ?? "").split("/").pop() ?? "";
  let result = { message_id: 1, chat: { id: 1 } };
  if (method === "getMe") {
    result = { id: 123456, is_bot: true, first_name: "E2EBot", username: "e2e_vpn_bot" };
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: true, result }));
});
await new Promise((resolve) => tgMockServer.listen(0, "127.0.0.1", resolve));
const tgMockPort = tgMockServer.address().port;
const tgMockBaseUrl = `http://127.0.0.1:${tgMockPort}`;

const backendEnv = {
  ...process.env,
  NODE_ENV: "test",
  RKN_CHECK_ENABLED: "0",
  PORT: String(BACKEND_PORT),
  STORAGE_MODE: "json",
  DATA_PATH: path.join(tmpDir, "data.json"),
  PANEL_SETTINGS_PATH: path.join(tmpDir, "panel_settings.json"),
  DOTENV_CONFIG_PATH: path.join(tmpDir, ".env"),
  STATISTICS_STORE_PATH: path.join(tmpDir, "statistics.json"),
  SURVEYS_STORE_PATH: path.join(tmpDir, "surveys.json"),
  DAILY_GIFT_STORE_PATH: path.join(tmpDir, "daily_gift.json"),
  AUTO_COMMUNICATIONS_STORE_PATH: path.join(tmpDir, "auto_comms.json"),
  TRIGGER_MAILINGS_STORE_PATH: path.join(tmpDir, "trigger_mailings.json"),
  TRIGGER_MAILINGS_HISTORY_PATH: path.join(tmpDir, "trigger_mailings_history.json"),
  SCHEDULED_MAILINGS_PATH: path.join(tmpDir, "scheduled_mailings.json"),
  DEVICE_LIMIT_STORE_PATH: path.join(tmpDir, "device_limit.json"),
  SESSION_STORE_PATH: path.join(tmpDir, "sessions"),
  APP_SECRET: "e2e-playwright-app-secret-at-least-32-chars!!",
  SESSION_SECRET: "e2e-playwright-session-secret-at-least-32-chars!!",
  ADMIN_USER: "admin",
  ADMIN_PASSWORD: "e2e-admin-pass",
  ADMIN_PASSWORD_HASH: "",
  PANEL_TEST_HOOKS: "1",
  ALLOW_LOCAL_DEV_WEBAPP: "1",
  LOGIN_2FA_DISABLED: "1",
  COOKIE_SECURE: "0",
  FRONTEND_ORIGIN: FRONTEND_URL,
  PUBLIC_API_URL: FRONTEND_URL,
  TELEGRAM_API_BASE: tgMockBaseUrl,
  TELEGRAM_BOT_TOKEN: "123456:E2E_PLAYWRIGHT_BOT_TOKEN",
  TELEGRAM_ADMIN_IDS: "7770001",
  TELEGRAM_POLLING: "0",
  TELEGRAM_WEBHOOK_SECRET: "",
};

const children = [];

function shutdown(code = 0) {
  try {
    tgMockServer.close();
  } catch {
    /* ignore */
  }
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const backend = spawn(process.execPath, [backendDist], {
  cwd: backendDir,
  env: backendEnv,
  stdio: ["ignore", "pipe", "pipe"],
});
children.push(backend);
backend.stdout.on("data", (d) => process.stdout.write(`[e2e-backend] ${d}`));
backend.stderr.on("data", (d) => process.stderr.write(`[e2e-backend] ${d}`));
backend.on("exit", (code) => {
  if (code && code !== 0) {
    console.error(`[e2e] backend exited with ${code}`);
    shutdown(code);
  }
});

async function waitForHttp(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status > 0) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

await waitForHttp(`${BACKEND_URL}/api/public/site-meta`);
console.log(`[e2e] backend ready at ${BACKEND_URL}`);

const viteBin = path.join(frontendDir, "node_modules", ".bin", "vite");
const frontend = spawn(
  viteBin,
  ["preview", "--host", "127.0.0.1", "--port", String(FRONTEND_PORT), "--strictPort"],
  {
    cwd: frontendDir,
    env: {
      ...process.env,
      VITE_API_TARGET: BACKEND_URL,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
children.push(frontend);
frontend.stdout.on("data", (d) => process.stdout.write(`[e2e-frontend] ${d}`));
frontend.stderr.on("data", (d) => process.stderr.write(`[e2e-frontend] ${d}`));
frontend.on("exit", (code) => {
  if (code && code !== 0) {
    console.error(`[e2e] frontend exited with ${code}`);
    shutdown(code);
  }
});

await waitForHttp(`${FRONTEND_URL}/`);
console.log(`[e2e] frontend ready at ${FRONTEND_URL}`);
