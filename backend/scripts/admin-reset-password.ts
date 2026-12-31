#!/usr/bin/env tsx
/**
 * Admin password helpers.
 *
 * Reset (interactive / stdin):
 *   npm run admin:reset-password
 *   npm run admin:reset-password -- --password-stdin   # read password from stdin
 *
 * Migrate plaintext ADMIN_PASSWORD → ADMIN_PASSWORD_HASH (install / bootstrap):
 *   npm run admin:reset-password -- --migrate-only
 *
 * Do not pass secrets on the command line (--password= ends up in shell history / ps).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  hashAdminPasswordSync,
  migrateAdminPasswordToHash,
  removeEnvKey,
  resolveEnvFilePath,
  upsertEnvKey,
} from "../src/adminCredentials.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv: string[]): {
  migrateOnly: boolean;
  passwordStdin: boolean;
  envPath?: string;
} {
  let migrateOnly = false;
  let passwordStdin = false;
  let envPath: string | undefined;
  for (const a of argv) {
    if (a === "--migrate-only") migrateOnly = true;
    else if (a === "--password-stdin") passwordStdin = true;
    else if (a.startsWith("--env=")) envPath = a.slice("--env=".length);
    else if (a.startsWith("--password=") || a === "--password" || a === "-p") {
      console.error(
        "Refusing --password on the command line (leaks via shell history / ps). Use interactive prompt or --password-stdin.",
      );
      process.exit(2);
    }
  }
  return { migrateOnly, passwordStdin, envPath };
}

async function readStdinPassword(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function promptPassword(): Promise<{ password: string; generated: boolean }> {
  if (!process.stdin.isTTY) {
    throw new Error("No TTY: use --password-stdin or --migrate-only");
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q: string) =>
    new Promise<string>((resolve) => {
      rl.question(q, (ans) => resolve(ans));
    });
  const a = await ask("New admin password (empty = generate): ");
  const b = a.trim() ? await ask("Repeat password: ") : "";
  rl.close();
  if (!a.trim()) {
    return { password: crypto.randomBytes(18).toString("base64url"), generated: true };
  }
  if (a !== b) {
    throw new Error("Passwords do not match");
  }
  if (a.length < 8) {
    throw new Error("Password must be at least 8 characters");
  }
  return { password: a, generated: false };
}

function ensureAdminUser(envPath: string): void {
  let raw = "";
  try {
    raw = fs.readFileSync(envPath, "utf8");
  } catch {
    fs.writeFileSync(envPath, "ADMIN_USER=admin\n", { mode: 0o600 });
    return;
  }
  if (!/^ADMIN_USER=/m.test(raw)) {
    upsertEnvKey(envPath, "ADMIN_USER", "admin");
  }
}

function loadEnvFileIntoProcess(envPath: string): void {
  let raw = "";
  try {
    raw = fs.readFileSync(envPath, "utf8");
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    if (process.env[key] !== undefined) continue;
    process.env[key] = m[2]!;
  }
}

async function main(): Promise<void> {
  const { migrateOnly, passwordStdin, envPath: argEnv } = parseArgs(process.argv.slice(2));
  if (argEnv) process.env.DOTENV_CONFIG_PATH = path.resolve(argEnv);
  const defaultEnv = path.resolve(__dirname, "../.env");
  if (!process.env.DOTENV_CONFIG_PATH && fs.existsSync(defaultEnv)) {
    process.env.DOTENV_CONFIG_PATH = defaultEnv;
  }

  const envPath = resolveEnvFilePath();
  ensureAdminUser(envPath);
  loadEnvFileIntoProcess(envPath);

  if (migrateOnly) {
    migrateAdminPasswordToHash();
    // migrate may only touch process.env if write failed; force drop leftover plaintext line
    if (/^ADMIN_PASSWORD=/m.test(fs.readFileSync(envPath, "utf8"))) {
      removeEnvKey(envPath, "ADMIN_PASSWORD");
    }
    try {
      fs.chmodSync(envPath, 0o600);
    } catch {
      /* ignore */
    }
    console.log("migrate-only: ADMIN_PASSWORD_HASH ensured; ADMIN_PASSWORD removed (if present).");
    return;
  }

  let password: string;
  let printPassword = false;
  if (passwordStdin) {
    password = (await readStdinPassword()).trim();
    printPassword = false;
  } else {
    const r = await promptPassword();
    password = r.password;
    printPassword = r.generated;
  }
  if (password.length < 8) {
    throw new Error("Password must be at least 8 characters");
  }

  const hash = hashAdminPasswordSync(password);
  upsertEnvKey(envPath, "ADMIN_PASSWORD_HASH", hash);
  removeEnvKey(envPath, "ADMIN_PASSWORD");
  try {
    fs.chmodSync(envPath, 0o600);
  } catch {
    /* ignore */
  }

  console.log("Updated", envPath);
  console.log("ADMIN_PASSWORD_HASH written; ADMIN_PASSWORD removed (if present).");
  if (printPassword) {
    console.log("Generated password (save now, shown once):");
    console.log(password);
  } else {
    console.log("Password updated (not echoed).");
  }
  console.log("Restart the API: systemctl restart vpn-admin-api");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
