import path from "node:path";
import os from "node:os";

/** One deployment per state directory. Set DATA_PATH to run multiple instances. */
export function resolveDataPath(): string {
  const explicit = process.env.DATA_PATH?.trim();
  if (explicit) return path.resolve(explicit);
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  return path.join(state, "vpn-admin", "data.json");
}
