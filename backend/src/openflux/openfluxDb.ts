import { resolveDataPath } from "../runtimePaths.js";
import path from "node:path";
import { SplitStore } from "../splitStore.js";
import type {
  OpenFluxChannelRow,
  OpenFluxChannelStatus,
  OpenFluxStoreFile,
} from "./openfluxTypes.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return (
    process.env.OPENFLUX_STORE_PATH ??
    path.join(path.dirname(dataPath), "openflux_channels.json")
  );
}

function normalizeChannelRow(raw: unknown): OpenFluxChannelRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const serverId = Number(o.server_id);
  const channelName = String(o.channel_name ?? "").trim();
  if (!id || !Number.isFinite(serverId) || !channelName) return null;

  const carrierType = String(o.carrier_type ?? "cupsonline") as OpenFluxChannelRow["carrier_type"];
  const mode = String(o.mode ?? "l3") === "l4" ? "l4" : "l3";
  const statusRaw = String(o.status ?? "active").toLowerCase();
  const status: OpenFluxChannelStatus =
    statusRaw === "inactive" || statusRaw === "error" ? statusRaw : "active";

  return {
    id,
    server_id: serverId,
    channel_name: channelName,
    carrier_type: carrierType,
    carrier_url: String(o.carrier_url ?? ""),
    direct_port: Number(o.direct_port) || 4490,
    mode,
    key: String(o.key ?? ""),
    status,
    share_link: String(o.share_link ?? ""),
    qr_svg: o.qr_svg ? String(o.qr_svg) : undefined,
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? new Date().toISOString()),
    last_error: o.last_error != null ? String(o.last_error) : null,
    is_rescue: o.is_rescue === true || o.is_rescue === 1 || o.is_rescue === "true",
  };
}

function parseFile(raw: Record<string, unknown> | null): OpenFluxStoreFile {
  if (!raw) return { channels: [] };
  const channels: OpenFluxChannelRow[] = [];
  if (Array.isArray(raw.channels)) {
    for (const c of raw.channels) {
      const n = normalizeChannelRow(c);
      if (n) channels.push(n);
    }
  }
  return { channels };
}

const split = new SplitStore<OpenFluxStoreFile>({
  doc: "openflux_channels",
  filePath: storePath,
  parse: parseFile,
});

function readFile(): OpenFluxStoreFile {
  return split.read();
}

function writeFile(data: OpenFluxStoreFile): void {
  split.write(data);
}

function mutate(fn: (store: OpenFluxStoreFile) => void): void {
  const store = readFile();
  fn(store);
  writeFile(store);
}

export function listOpenFluxChannels(serverId?: number): OpenFluxChannelRow[] {
  const all = readFile().channels;
  if (serverId != null) {
    return all.filter((c) => c.server_id === serverId);
  }
  return all;
}

export function getOpenFluxChannel(id: string): OpenFluxChannelRow | null {
  const found = readFile().channels.find((c) => c.id === id);
  return found ? { ...found } : null;
}

export function getOpenFluxChannelByName(
  serverId: number,
  channelName: string,
): OpenFluxChannelRow | null {
  const found = readFile().channels.find(
    (c) => c.server_id === serverId && c.channel_name === channelName,
  );
  return found ? { ...found } : null;
}

export function getRescueChannel(): OpenFluxChannelRow | null {
  const channels = readFile().channels;
  // Prefer active rescue channel, or fallback to any active channel
  const rescue = channels.find((c) => c.is_rescue && c.status === "active");
  if (rescue) return { ...rescue };
  const anyActive = channels.find((c) => c.status === "active");
  return anyActive ? { ...anyActive } : null;
}

export function saveOpenFluxChannel(row: OpenFluxChannelRow): void {
  mutate((store) => {
    const idx = store.channels.findIndex((c) => c.id === row.id);
    const now = new Date().toISOString();
    const updated = { ...row, updated_at: now };
    if (idx >= 0) {
      store.channels[idx] = updated;
    } else {
      store.channels.push(updated);
    }
  });
}

export function deleteOpenFluxChannel(id: string): boolean {
  let deleted = false;
  mutate((store) => {
    const idx = store.channels.findIndex((c) => c.id === id);
    if (idx >= 0) {
      store.channels.splice(idx, 1);
      deleted = true;
    }
  });
  return deleted;
}

export function updateOpenFluxChannelStatus(
  id: string,
  status: OpenFluxChannelStatus,
  lastError?: string | null,
): void {
  mutate((store) => {
    const found = store.channels.find((c) => c.id === id);
    if (found) {
      found.status = status;
      found.updated_at = new Date().toISOString();
      if (lastError !== undefined) {
        found.last_error = lastError;
      }
    }
  });
}
