import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import {
  defaultAutoCommunicationsConfig,
  normalizeAutoCommunicationsConfig,
  type AutoCommunicationsConfig,
} from "./autoCommunicationsTypes.js";
import { SplitStore } from "./splitStore.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return (
    process.env.AUTO_COMMUNICATIONS_STORE_PATH ??
    path.join(path.dirname(dataPath), "auto_communications_store.json")
  );
}

let cache: AutoCommunicationsConfig | null = null;

export function resetAutoCommunicationsCacheForTests(): void {
  cache = null;
}

const split = new SplitStore<AutoCommunicationsConfig>({
  doc: "auto_communications",
  filePath: storePath,
  parse: (raw) => (raw ? normalizeAutoCommunicationsConfig(raw) : defaultAutoCommunicationsConfig()),
});

export function initAutoCommunicationsStore(): void {
  cache = split.read();
}

export function getAutoCommunicationsConfig(): AutoCommunicationsConfig {
  cache ??= split.read();
  return cache;
}

export function setAutoCommunicationsConfig(patch: Partial<AutoCommunicationsConfig>): AutoCommunicationsConfig {
  const prev = getAutoCommunicationsConfig();
  const next = normalizeAutoCommunicationsConfig({
    ...prev,
    ...patch,
    traffic: patch.traffic ? { ...prev.traffic, ...patch.traffic } : prev.traffic,
    expiry: patch.expiry ? { ...prev.expiry, ...patch.expiry } : prev.expiry,
    updated_at: new Date().toISOString(),
  });
  split.write(next);
  cache = next;
  return next;
}
