import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import {
  defaultUserSettings,
  normalizeUserSettings,
  normalizeUserSettingsStore,
  type UserSettings,
  type UserSettingsPatch,
  type UserSettingsStoreFile,
} from "./userSettingsTypes.js";
import { SplitStore } from "./splitStore.js";

export { defaultUserSettings } from "./userSettingsTypes.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return (
    process.env.USER_SETTINGS_STORE_PATH ??
    path.join(path.dirname(dataPath), "user_settings_store.json")
  );
}

let cache: UserSettingsStoreFile | null = null;

const split = new SplitStore<UserSettingsStoreFile>({
  doc: "user_settings",
  filePath: storePath,
  parse: (raw) => (raw ? normalizeUserSettingsStore(raw) : { users: {} }),
});

export function resetUserSettingsCacheForTests(): void {
  cache = null;
}

function readStore(): UserSettingsStoreFile {
  cache ??= split.read();
  return cache;
}

export function getUserSettings(tgUserId: number): UserSettings {
  const tgId = Math.floor(Number(tgUserId) || 0);
  if (tgId <= 0) return defaultUserSettings(0);
  try {
    const file = readStore();
    const found = file?.users?.[String(tgId)];
    if (found) return found;
  } catch (e) {
    console.error("[user-settings] read error:", e);
  }
  return defaultUserSettings(tgId);
}

export function updateUserSettings(tgUserId: number, patch: UserSettingsPatch): UserSettings {
  const tgId = Math.floor(Number(tgUserId) || 0);
  if (tgId <= 0) return defaultUserSettings(0);

  try {
    const file = readStore();
    const current = file?.users?.[String(tgId)] ?? defaultUserSettings(tgId);
    const updated: UserSettings = normalizeUserSettings(
      {
        ...current,
        ...patch,
        tg_user_id: tgId,
        updated_at: new Date().toISOString(),
      },
      tgId,
    );

    const next: UserSettingsStoreFile = {
      ...file,
      users: {
        ...(file?.users ?? {}),
        [String(tgId)]: updated,
      },
    };

    split.write(next);
    cache = next;
    return updated;
  } catch (e) {
    console.error("[user-settings] update error:", e);
    return defaultUserSettings(tgId);
  }
}
