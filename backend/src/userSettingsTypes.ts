export type UserThemePreference = "dark" | "light" | "system";
export type UserAccentPreference = "crimson" | "blue" | "violet" | "emerald" | "amber" | "cyan";
export type UserLanguagePreference = "ru" | "en" | "de";

export type UserSettings = {
  tg_user_id: number;
  allow_broadcasts: boolean;
  notify_expiry: boolean;
  notify_traffic: boolean;
  theme?: UserThemePreference;
  accent?: UserAccentPreference;
  language?: UserLanguagePreference;
  updated_at: string;
};

export type UserSettingsPatch = Partial<
  Omit<UserSettings, "tg_user_id" | "updated_at">
>;

export type UserSettingsStoreFile = {
  users: Record<string, UserSettings>;
};

export function defaultUserSettings(tgUserId: number): UserSettings {
  return {
    tg_user_id: Math.floor(tgUserId),
    allow_broadcasts: true,
    notify_expiry: true,
    notify_traffic: true,
    theme: "system",
    accent: "blue",
    language: "ru",
    updated_at: new Date().toISOString(),
  };
}

export function normalizeUserSettings(raw: unknown, fallbackTgUserId = 0): UserSettings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const tg = Number(o.tg_user_id ?? fallbackTgUserId);
  const tgUserId = Number.isFinite(tg) && tg > 0 ? Math.floor(tg) : fallbackTgUserId;

  const themeRaw = String(o.theme ?? "").trim().toLowerCase();
  const theme: UserThemePreference =
    themeRaw === "dark" || themeRaw === "light" || themeRaw === "system" ? themeRaw : "system";

  const accentRaw = String(o.accent ?? "").trim().toLowerCase();
  const accent: UserAccentPreference =
    accentRaw === "crimson" ||
    accentRaw === "blue" ||
    accentRaw === "violet" ||
    accentRaw === "emerald" ||
    accentRaw === "amber" ||
    accentRaw === "cyan"
      ? accentRaw
      : "blue";

  const langRaw = String(o.language ?? "").trim().toLowerCase();
  const language: UserLanguagePreference =
    langRaw === "en" || langRaw === "de" || langRaw === "ru" ? langRaw : "ru";

  return {
    tg_user_id: tgUserId,
    allow_broadcasts: o.allow_broadcasts !== false && o.allow_broadcasts !== 0 && o.allow_broadcasts !== "0",
    notify_expiry: o.notify_expiry !== false && o.notify_expiry !== 0 && o.notify_expiry !== "0",
    notify_traffic: o.notify_traffic !== false && o.notify_traffic !== 0 && o.notify_traffic !== "0",
    theme,
    accent,
    language,
    updated_at: typeof o.updated_at === "string" && o.updated_at ? o.updated_at : new Date().toISOString(),
  };
}

export function normalizeUserSettingsStore(raw: unknown): UserSettingsStoreFile {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const usersRaw = o.users && typeof o.users === "object" ? (o.users as Record<string, unknown>) : {};
  const users: Record<string, UserSettings> = {};

  for (const [key, val] of Object.entries(usersRaw)) {
    const tgId = Number(key);
    if (!Number.isFinite(tgId) || tgId <= 0) continue;
    users[String(tgId)] = normalizeUserSettings(val, tgId);
  }

  return { users };
}
