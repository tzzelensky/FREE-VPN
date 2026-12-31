import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import { SplitStore } from "./splitStore.js";
import { deleteWebappBannerFile } from "./webappBannerFiles.js";
import {
  WEBAPP_BANNER_MAX,
  normalizeWebappBanner,
  normalizeWebappBannerAction,
  newWebappBannerId,
  type WebappBannerActionType,
  type WebappBannerRow,
  type WebappBannerStoreFile,
} from "./webappBannerTypes.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return process.env.WEBAPP_BANNERS_STORE_PATH ?? path.join(path.dirname(dataPath), "webapp_banners_store.json");
}

function emptyFile(): WebappBannerStoreFile {
  return { banners: [] };
}

function parseFile(raw: Record<string, unknown> | null): WebappBannerStoreFile {
  if (!raw) return emptyFile();
  const list = Array.isArray(raw.banners) ? raw.banners : [];
  const banners = list
    .map((b) => normalizeWebappBanner(b))
    .filter((b): b is WebappBannerRow => b != null)
    .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))
    .slice(0, WEBAPP_BANNER_MAX);
  const secRaw = Number(raw.interval_sec);
  const interval_sec = Number.isFinite(secRaw) && secRaw >= 2 && secRaw <= 120 ? Math.round(secRaw) : 10;
  return { banners, interval_sec };
}

const store = new SplitStore<WebappBannerStoreFile>({
  doc: "webapp_banners_store",
  filePath: storePath,
  parse: parseFile,
});

function mutate(fn: (s: WebappBannerStoreFile) => void): void {
  store.mutate((s) => {
    fn(s);
  });
}

function reindex(banners: WebappBannerRow[]): WebappBannerRow[] {
  return banners
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))
    .map((b, i) => ({ ...b, sort_order: i }));
}

export function listWebappBanners(): WebappBannerRow[] {
  return reindex(store.read().banners);
}

export function listEnabledWebappBanners(): WebappBannerRow[] {
  return listWebappBanners().filter((b) => b.enabled && b.image_path);
}

export function getWebappBannerIntervalSec(): number {
  const sec = store.read().interval_sec;
  return typeof sec === "number" && Number.isFinite(sec) && sec >= 2 && sec <= 120 ? Math.round(sec) : 10;
}

export function setWebappBannerIntervalSec(sec: number): number {
  const val = Math.max(2, Math.min(120, Math.round(Number(sec) || 10)));
  mutate((s) => {
    s.interval_sec = val;
  });
  return val;
}

export function getWebappBanner(id: string): WebappBannerRow | undefined {
  const key = String(id ?? "").trim();
  return listWebappBanners().find((b) => b.id === key);
}

export function createWebappBanner(input: {
  image_path: string;
  action_type?: WebappBannerActionType | string;
  action_value?: string | null;
  /** @deprecated use action_type/action_value */
  link_url?: string | null;
  enabled?: boolean;
}): WebappBannerRow {
  const image_path = String(input.image_path ?? "").trim().replace(/\\/g, "/");
  if (!image_path || image_path.includes("..") || image_path.includes("/")) {
    throw new Error("bad_image_path");
  }
  const action = normalizeWebappBannerAction(
    input.action_type ?? (input.link_url ? "url" : "none"),
    input.action_value ?? input.link_url ?? null,
    input.link_url,
  );
  let created!: WebappBannerRow;
  mutate((s) => {
    if (s.banners.length >= WEBAPP_BANNER_MAX) throw new Error("banner_limit");
    const now = new Date().toISOString();
    created = {
      id: newWebappBannerId(),
      enabled: input.enabled !== false,
      sort_order: s.banners.length,
      image_path,
      action_type: action.action_type,
      action_value: action.action_value,
      created_at: now,
      updated_at: now,
    };
    s.banners = reindex([...s.banners, created]);
  });
  return created;
}

export function updateWebappBanner(
  id: string,
  patch: {
    enabled?: boolean;
    action_type?: WebappBannerActionType | string;
    action_value?: string | null;
    link_url?: string | null;
    sort_order?: number;
  },
): WebappBannerRow | undefined {
  const key = String(id ?? "").trim();
  let out: WebappBannerRow | undefined;
  mutate((s) => {
    const i = s.banners.findIndex((b) => b.id === key);
    if (i < 0) return;
    const cur = s.banners[i]!;
    const hasActionPatch =
      patch.action_type !== undefined || patch.action_value !== undefined || patch.link_url !== undefined;
    const action = hasActionPatch
      ? normalizeWebappBannerAction(
          patch.action_type ?? cur.action_type,
          patch.action_value !== undefined ? patch.action_value : cur.action_value,
          patch.link_url,
        )
      : { action_type: cur.action_type, action_value: cur.action_value };
    const next: WebappBannerRow = {
      ...cur,
      enabled: patch.enabled !== undefined ? patch.enabled === true : cur.enabled,
      action_type: action.action_type,
      action_value: action.action_value,
      sort_order:
        patch.sort_order !== undefined
          ? Math.max(0, Math.floor(Number(patch.sort_order) || 0))
          : cur.sort_order,
      updated_at: new Date().toISOString(),
    };
    s.banners[i] = next;
    s.banners = reindex(s.banners);
    out = s.banners.find((b) => b.id === key);
  });
  return out;
}

export function reorderWebappBanners(ids: string[]): WebappBannerRow[] {
  const order = ids.map((x) => String(x ?? "").trim()).filter(Boolean);
  mutate((s) => {
    const byId = new Map(s.banners.map((b) => [b.id, b]));
    const next: WebappBannerRow[] = [];
    for (const id of order) {
      const row = byId.get(id);
      if (!row) continue;
      next.push(row);
      byId.delete(id);
    }
    for (const row of byId.values()) next.push(row);
    s.banners = next.slice(0, WEBAPP_BANNER_MAX).map((row, index) => ({ ...row, sort_order: index }));
  });
  return listWebappBanners();
}

export function deleteWebappBanner(id: string): boolean {
  const key = String(id ?? "").trim();
  let removed: WebappBannerRow | undefined;
  mutate((s) => {
    const i = s.banners.findIndex((b) => b.id === key);
    if (i < 0) return;
    removed = s.banners[i];
    s.banners.splice(i, 1);
    s.banners = reindex(s.banners);
  });
  if (removed?.image_path) deleteWebappBannerFile(removed.image_path);
  return Boolean(removed);
}
