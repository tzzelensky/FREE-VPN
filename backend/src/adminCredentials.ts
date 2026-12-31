import bcrypt from "bcryptjs";
import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { atomicWrite } from "./documentStorage.js";

const BCRYPT_ROUNDS = 10;

export function resolveEnvFilePath(): string {
  const fromEnv = (process.env.DOTENV_CONFIG_PATH ?? "").trim();
  if (fromEnv) return fromEnv;
  return path.join(process.cwd(), ".env");
}

export function upsertEnvKey(filePath: string, key: string, value: string): void {
  const line = `${key}=${value}`;
  let raw = "";
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    atomicWrite(filePath, `${line}\n`);
    return;
  }
  const re = new RegExp(`^${key}=.*$`, "m");
  const next = re.test(raw) ? raw.replace(re, () => line) : `${raw.replace(/\s*$/, "")}\n${line}\n`;
  atomicWrite(filePath, next);
}

export function removeEnvKey(filePath: string, key: string): void {
  let raw = "";
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  const re = new RegExp(`^${key}=.*\\n?`, "m");
  const next = raw.replace(re, "");
  if (next !== raw) atomicWrite(filePath, next);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const ba = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  if (ba.length !== bb.length) {
    // Still run a compare on equal-length buffers to reduce trivial timing leaks on length.
    const pad = Buffer.alloc(Math.max(ba.length, bb.length, 1));
    timingSafeEqual(pad, pad);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

export function hashAdminPasswordSync(plain: string): string {
  return bcrypt.hashSync(plain, BCRYPT_ROUNDS);
}

export async function hashAdminPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyAdminPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/**
 * If plaintext ADMIN_PASSWORD is set and ADMIN_PASSWORD_HASH is missing,
 * hash it into .env and remove the plaintext line. Sync so createApp can call before routes.
 */
export function migrateAdminPasswordToHash(): void {
  const user = String(process.env.ADMIN_USER ?? "").trim();
  const plain = String(process.env.ADMIN_PASSWORD ?? "").trim();
  const existingHash = String(process.env.ADMIN_PASSWORD_HASH ?? "").trim();
  if (!user) return;
  if (existingHash) {
    if (plain) {
      try {
        removeEnvKey(resolveEnvFilePath(), "ADMIN_PASSWORD");
      } catch {
        /* ignore */
      }
      delete process.env.ADMIN_PASSWORD;
    }
    return;
  }
  if (!plain) return;

  const hash = hashAdminPasswordSync(plain);
  const envPath = resolveEnvFilePath();
  try {
    upsertEnvKey(envPath, "ADMIN_PASSWORD_HASH", hash);
    removeEnvKey(envPath, "ADMIN_PASSWORD");
  } catch (e) {
    // Tests may use env without writable .env — still set process.env
    console.warn("[adminCredentials] .env write skipped:", e instanceof Error ? e.message : e);
  }
  process.env.ADMIN_PASSWORD_HASH = hash;
  delete process.env.ADMIN_PASSWORD;
  console.log("[adminCredentials] migrated ADMIN_PASSWORD → ADMIN_PASSWORD_HASH");
}

export type AdminIdentity = { user: string; passwordHash: string };

export function resolveAdminIdentity(): AdminIdentity | null {
  const user = String(process.env.ADMIN_USER ?? "").trim();
  const passwordHash = String(process.env.ADMIN_PASSWORD_HASH ?? "").trim();
  if (!user || !passwordHash) return null;
  return { user, passwordHash };
}

export async function verifyAdminLogin(
  username: string,
  password: string,
): Promise<{ ok: true; user: string } | { ok: false }> {
  const identity = resolveAdminIdentity();
  if (!identity) return { ok: false };
  const userOk = timingSafeStringEqual(String(username ?? "").trim(), identity.user);
  const passOk = await verifyAdminPassword(String(password ?? ""), identity.passwordHash);
  if (!userOk || !passOk) return { ok: false };
  return { ok: true, user: identity.user };
}
