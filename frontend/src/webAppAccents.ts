import { cacheWebAppNewYearTheme, cachedWebAppNewYearTheme } from "./webAppNewYear";

/** Палитра акцентного цвета Telegram Mini App (настройка ui.webAppAccent). */
export type WebAppAccentId = "crimson" | "blue" | "violet" | "emerald" | "amber" | "cyan";

export type WebAppAccent = {
  id: WebAppAccentId;
  label: string;
  /** Начало градиента акцента. */
  from: string;
  /** Конец градиента акцента. */
  to: string;
  /** Сплошной цвет для текста, иконок и обводок. */
  solid: string;
  /** Фон страницы Mini App в светлой теме. */
  bgLight: string;
  /** Фон страницы Mini App в тёмной теме. */
  bgDark: string;
};

export const WEBAPP_ACCENTS: WebAppAccent[] = [
  {
    id: "crimson",
    label: "Алый",
    from: "#ff1e4a",
    to: "#ff5c7a",
    solid: "#ff1e4a",
    bgLight: "#fff1f4",
    bgDark: "#140b11",
  },
  {
    id: "blue",
    label: "Синий",
    from: "#2563eb",
    to: "#38bdf8",
    solid: "#2563eb",
    bgLight: "#eef4ff",
    bgDark: "#0b1220",
  },
  {
    id: "violet",
    label: "Фиолетовый",
    from: "#7c3aed",
    to: "#a78bfa",
    solid: "#7c3aed",
    bgLight: "#f4f0ff",
    bgDark: "#120e1f",
  },
  {
    id: "emerald",
    label: "Изумруд",
    from: "#059669",
    to: "#34d399",
    solid: "#059669",
    bgLight: "#ecfdf5",
    bgDark: "#07160f",
  },
  {
    id: "amber",
    label: "Янтарь",
    from: "#f97316",
    to: "#fbbf24",
    solid: "#ea580c",
    bgLight: "#fff7ed",
    bgDark: "#170f06",
  },
  {
    id: "cyan",
    label: "Бирюза",
    from: "#0891b2",
    to: "#22d3ee",
    solid: "#0891b2",
    bgLight: "#ecfeff",
    bgDark: "#07151a",
  },
];

export const DEFAULT_WEBAPP_ACCENT: WebAppAccentId = "crimson";

export function normalizeWebAppAccent(value: unknown): WebAppAccentId {
  return WEBAPP_ACCENTS.some((a) => a.id === value) ? (value as WebAppAccentId) : DEFAULT_WEBAPP_ACCENT;
}

export function webAppAccent(id: unknown): WebAppAccent {
  const normalized = normalizeWebAppAccent(id);
  return WEBAPP_ACCENTS.find((a) => a.id === normalized) ?? WEBAPP_ACCENTS[0]!;
}

const ACCENT_CACHE_KEY = "mn.webappAccent";

/** Запоминает акцент Mini App, чтобы стартовый лоадер совпал с палитрой до загрузки профиля. */
export function cacheWebAppAccent(id: unknown): void {
  const norm = normalizeWebAppAccent(id);
  try {
    sessionStorage.setItem(ACCENT_CACHE_KEY, norm);
  } catch {
    /* private mode */
  }
  try {
    localStorage.setItem(ACCENT_CACHE_KEY, norm);
  } catch {
    /* private mode */
  }
}

export function cachedWebAppAccent(): WebAppAccentId {
  try {
    const fromSession = sessionStorage.getItem(ACCENT_CACHE_KEY);
    if (fromSession && WEBAPP_ACCENTS.some((a) => a.id === fromSession)) {
      return fromSession as WebAppAccentId;
    }
  } catch {
    /* private mode */
  }
  try {
    const fromLocal = localStorage.getItem(ACCENT_CACHE_KEY);
    if (fromLocal && WEBAPP_ACCENTS.some((a) => a.id === fromLocal)) {
      return fromLocal as WebAppAccentId;
    }
  } catch {
    /* private mode */
  }
  return DEFAULT_WEBAPP_ACCENT;
}

/** Быстро подтягивает актуальную тему Mini App из публичных настроек панели без авторизации. */
export async function fetchPublicWebAppTheme(): Promise<{
  accent: WebAppAccentId;
  newYearTheme: boolean;
}> {
  try {
    const res = await fetch("/api/public/webapp-theme", { cache: "no-store" });
    if (!res.ok) {
      return { accent: cachedWebAppAccent(), newYearTheme: cachedWebAppNewYearTheme() };
    }
    const data = (await res.json()) as { accent?: unknown; new_year_theme?: unknown };
    const accent = data?.accent ? normalizeWebAppAccent(data.accent) : cachedWebAppAccent();
    if (data?.accent) cacheWebAppAccent(accent);
    const newYearTheme =
      typeof data?.new_year_theme === "boolean"
        ? data.new_year_theme
        : cachedWebAppNewYearTheme();
    if (typeof data?.new_year_theme === "boolean") {
      cacheWebAppNewYearTheme(newYearTheme);
    }
    return { accent, newYearTheme };
  } catch {
    /* offline / network error */
  }
  return { accent: cachedWebAppAccent(), newYearTheme: cachedWebAppNewYearTheme() };
}

/** Быстро подтягивает актуальный акцент из публичных настроек панели без авторизации. */
export async function fetchPublicWebAppAccent(): Promise<WebAppAccentId> {
  const { accent } = await fetchPublicWebAppTheme();
  return accent;
}
