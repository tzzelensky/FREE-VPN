import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import { SplitStore } from "./splitStore.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return process.env.TRAFFIC_FILL_STORE_PATH ?? path.join(path.dirname(dataPath), "traffic_fill_store.json");
}

export type UserTrafficFillState = {
  day: string;
  target_bytes: number;
  added_bytes: number;
  last_added_at: number;
};

export type TrafficFillStoreShape = {
  users: Record<string, UserTrafficFillState>;
};

function normalizeUserFillState(raw: unknown): UserTrafficFillState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const day = String(o.day ?? "").trim();
  const target = Math.max(0, Math.floor(Number(o.target_bytes) || 0));
  const added = Math.max(0, Math.floor(Number(o.added_bytes) || 0));
  const lastAt = Math.max(0, Math.floor(Number(o.last_added_at) || 0));
  return {
    day,
    target_bytes: target,
    added_bytes: added,
    last_added_at: lastAt,
  };
}

const split = new SplitStore<TrafficFillStoreShape>({
  doc: "traffic_fill_store",
  filePath: storePath,
  parse: (raw) => {
    const users: Record<string, UserTrafficFillState> = {};
    if (raw && typeof raw === "object" && raw.users && typeof raw.users === "object") {
      const uMap = raw.users as Record<string, unknown>;
      for (const [k, v] of Object.entries(uMap)) {
        const norm = normalizeUserFillState(v);
        if (norm) users[k] = norm;
      }
    }
    return { users };
  },
});

export function readTrafficFillStore(): TrafficFillStoreShape {
  return split.read();
}

export function writeTrafficFillStore(data: TrafficFillStoreShape): void {
  split.write(data);
}

export function getUserTrafficFillState(userId: number | string): UserTrafficFillState | undefined {
  const store = readTrafficFillStore();
  return store.users[String(userId)];
}

export function setUserTrafficFillState(userId: number | string, state: UserTrafficFillState): void {
  const store = readTrafficFillStore();
  store.users[String(userId)] = state;
  writeTrafficFillStore(store);
}

export function resetTrafficFillStoreForTests(): void {
  writeTrafficFillStore({ users: {} });
}
