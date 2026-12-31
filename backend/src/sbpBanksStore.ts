import { resolveDataPath } from "./runtimePaths.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NSPK_URL = "https://qr.nspk.ru/proxyapp/c2bmembers.json";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export type SbpBank = {
  id: string;
  name: string;
  logoUrl: string;
  schema: string;
  packageName: string;
};

type CacheFile = {
  fetched_at: string;
  banks: SbpBank[];
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataPath = resolveDataPath();

function cachePath(): string {
  return process.env.SBP_BANKS_CACHE_PATH ?? path.join(path.dirname(dataPath), "sbp_banks_cache.json");
}

function readCacheFile(p: string): CacheFile | null {
  try {
    const raw = fs.readFileSync(p, "utf8");
    const parsed = JSON.parse(raw) as Partial<CacheFile>;
    if (!Array.isArray(parsed.banks) || parsed.banks.length === 0) return null;
    return {
      fetched_at: String(parsed.fetched_at ?? ""),
      banks: parsed.banks as SbpBank[],
    };
  } catch {
    return null;
  }
}

function readCache(): CacheFile | null {
  return readCacheFile(cachePath());
}

/** Встроенный снимок НСПК — если VPS не достучится до qr.nspk.ru. */
function readBundledFallback(): CacheFile | null {
  return readCacheFile(path.join(__dirname, "sbpBanksFallback.json"));
}

function writeCache(data: CacheFile): void {
  const p = cachePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

function parseNspk(json: unknown): SbpBank[] {
  const dict = (json as { dictionary?: unknown })?.dictionary;
  if (!Array.isArray(dict)) return [];
  const out: SbpBank[] = [];
  const seen = new Set<string>();
  for (const item of dict) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const schema = String(o.schema ?? "")
      .trim()
      .toLowerCase();
    const name = String(o.bankName ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (!schema || !name || seen.has(schema)) continue;
    seen.add(schema);
    out.push({
      id: schema,
      name,
      logoUrl: String(o.logoURL ?? "").trim(),
      schema,
      packageName: String(o.package_name ?? "").trim(),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return out;
}

async function fetchFromNspk(): Promise<SbpBank[]> {
  const res = await fetch(NSPK_URL, {
    headers: { Accept: "application/json", "User-Agent": "vpn-admin-panel/sbp-banks" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`nspk_http_${res.status}`);
  return parseNspk(await res.json());
}

const SBP_SCHEMA_RE = /^bank\d{6,20}$/;

export function isSbpBankSchema(raw: string): boolean {
  return SBP_SCHEMA_RE.test(String(raw ?? "").trim().toLowerCase());
}

export async function findSbpBank(schema: string): Promise<SbpBank | null> {
  const key = String(schema ?? "").trim().toLowerCase();
  if (!isSbpBankSchema(key)) return null;
  const { banks } = await listSbpBanks();
  return banks.find((b) => b.schema === key) ?? null;
}

/** Список банков СБП (кэш 12ч + stale fallback). */
export async function listSbpBanks(): Promise<{ banks: SbpBank[]; stale: boolean }> {
  const cached = readCache();
  const age = cached ? Date.now() - Date.parse(cached.fetched_at) : Number.POSITIVE_INFINITY;
  if (cached && Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS && cached.banks.length > 0) {
    return { banks: cached.banks, stale: false };
  }
  try {
    const banks = await fetchFromNspk();
    if (banks.length > 0) {
      writeCache({ fetched_at: new Date().toISOString(), banks });
      return { banks, stale: false };
    }
  } catch (e) {
    console.error("[sbp-banks] fetch failed:", e instanceof Error ? e.message : e);
  }
  if (cached?.banks?.length) return { banks: cached.banks, stale: true };
  const bundled = readBundledFallback();
  if (bundled?.banks?.length) {
    // Persist bundled list as cache so subsequent reads are fast.
    try {
      writeCache({ fetched_at: new Date().toISOString(), banks: bundled.banks });
    } catch {
      /* ignore */
    }
    return { banks: bundled.banks, stale: true };
  }
  return { banks: [], stale: true };
}
