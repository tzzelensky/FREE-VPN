export type AdminTheme = "dark" | "light";
export type AdminThemeSetting = AdminTheme | "system";

const STORAGE_KEY = "vpn-admin-theme";
const STORAGE_KEY_SETTING = "vpn-admin-theme-setting";

const CORNER_SURFACE: Record<AdminTheme, string> = {
  dark: "#151b26",
  light: "#e7eef7",
};

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
};

type ViewTransitionDocument = Document & {
  startViewTransition?: (cb: () => void | Promise<void>) => ViewTransitionLike;
};

export function getAdminThemeSetting(): AdminThemeSetting {
  try {
    const v = localStorage.getItem(STORAGE_KEY_SETTING);
    if (v === "system" || v === "light" || v === "dark") return v;
    const legacy = localStorage.getItem(STORAGE_KEY);
    if (legacy === "light" || legacy === "dark") return legacy;
  } catch {
    /* ignore */
  }
  return "system";
}

export function setAdminThemeSetting(setting: AdminThemeSetting): void {
  const resolved = resolveThemeSetting(setting);
  if (getAdminThemeSetting() === setting && getAdminTheme() === resolved) return;
  try {
    localStorage.setItem(STORAGE_KEY_SETTING, setting);
    localStorage.setItem(STORAGE_KEY, resolved);
  } catch {
    /* ignore */
  }
  applyAdminTheme(resolved);
  emitThemeChange(resolved);
}

export function resolveThemeSetting(setting: AdminThemeSetting): AdminTheme {
  if (setting === "system") {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    return "dark";
  }
  return setting;
}

export function getAdminTheme(): AdminTheme {
  return resolveThemeSetting(getAdminThemeSetting());
}

export function applyAdminTheme(theme: AdminTheme): void {
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.style.colorScheme = theme;
}

function cleanupThemeEffects(): void {
  document.documentElement.classList.remove(
    "admin-theme-animating",
    "theme-corner-transitioning",
    "theme-corner-fallback",
  );
  document
    .querySelectorAll(".admin-theme-fill, .admin-theme-reveal, .admin-theme-flash, .admin-theme-corner-reveal")
    .forEach((el) => el.remove());
}

/** Вызывать до первого рендера React (см. main.tsx и index.html). */
export function initAdminTheme(): void {
  cleanupThemeEffects();
  applyAdminTheme(getAdminTheme());
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function emitThemeChange(theme: AdminTheme): void {
  window.dispatchEvent(new CustomEvent("admin-theme-change", { detail: theme }));
}

function persist(theme: AdminTheme, setting?: AdminThemeSetting): void {
  applyAdminTheme(theme);
  const storedSetting: AdminThemeSetting = setting ?? theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
    localStorage.setItem(STORAGE_KEY_SETTING, storedSetting);
  } catch {
    /* ignore */
  }
  emitThemeChange(theme);
}

function resolveCornerOrigin(origin?: HTMLElement | null): { x: number; y: number; radius: number } {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  let x = 40;
  let y = Math.max(40, vh - 40);

  if (origin && typeof origin.getBoundingClientRect === "function") {
    const rect = origin.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
  }

  const maxX = Math.max(x, vw - x);
  const maxY = Math.max(y, vh - y);
  const radius = Math.hypot(maxX, maxY) + 16;
  return { x, y, radius };
}

function runCornerOverlayFallback(
  prev: AdminTheme,
  next: AdminTheme,
  origin: { x: number; y: number; radius: number },
  applyTheme: () => void,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const root = document.documentElement;
    root.classList.add("theme-corner-fallback");

    const overlay = document.createElement("div");
    overlay.className = "admin-theme-corner-reveal";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.setProperty("--corner-prev-bg", CORNER_SURFACE[prev]);

    const circle = document.createElement("div");
    circle.className = "admin-theme-corner-circle";
    const size = origin.radius * 2;
    circle.style.width = `${size}px`;
    circle.style.height = `${size}px`;
    circle.style.left = `${origin.x - origin.radius}px`;
    circle.style.top = `${origin.y - origin.radius}px`;
    circle.style.setProperty("--corner-bg", CORNER_SURFACE[next]);
    overlay.appendChild(circle);
    document.body.appendChild(overlay);

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      overlay.remove();
      root.classList.remove("theme-corner-fallback");
      resolve();
    };

    const startExpand = () => {
      // Принудительный reflow перед запуском scale(0 -> 1)
      void circle.offsetWidth;
      circle.classList.add("is-expanded");
      applyTheme();
    };

    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(startExpand);
    } else {
      startExpand();
    }

    window.setTimeout(() => {
      overlay.classList.add("is-dissolving");
      window.setTimeout(cleanup, 220);
    }, 540);
  });
}

/**
 * Плавное переключение темы волной из угла (View Transitions + радиальный фоллбэк).
 */
export async function transitionAdminTheme(
  next: AdminTheme,
  origin?: HTMLElement | null,
  onApply?: () => void,
): Promise<void> {
  const prev = getAdminTheme();
  if (prev === next) return;

  cleanupThemeEffects();

  const applyTheme = () => {
    if (onApply) {
      onApply();
    } else {
      persist(next, next);
    }
  };

  if (prefersReducedMotion()) {
    applyTheme();
    return;
  }

  const corner = resolveCornerOrigin(origin);
  const doc = document as ViewTransitionDocument;

  if (typeof doc.startViewTransition === "function") {
    const root = document.documentElement;
    root.classList.add("theme-corner-transitioning");
    let transition: ViewTransitionLike;
    try {
      transition = doc.startViewTransition(() => {
        applyTheme();
      });
    } catch {
      root.classList.remove("theme-corner-transitioning");
      await runCornerOverlayFallback(prev, next, corner, applyTheme);
      return;
    }

    try {
      await transition.ready;
      if (typeof root.animate === "function") {
        const anim = root.animate(
          {
            clipPath: [
              `circle(0px at ${corner.x}px ${corner.y}px)`,
              `circle(${corner.radius}px at ${corner.x}px ${corner.y}px)`,
            ],
          },
          {
            duration: 620,
            easing: "cubic-bezier(0.36, 0.06, 0.18, 1)",
            fill: "forwards",
            pseudoElement: "::view-transition-new(root)",
          },
        );
        await Promise.all([
          anim.finished.catch(() => undefined),
          transition.finished.catch(() => undefined),
        ]);
      } else {
        await transition.finished.catch(() => undefined);
      }
    } catch {
      await transition.finished.catch(() => undefined);
    } finally {
      root.classList.remove("theme-corner-transitioning");
    }
    return;
  }

  await runCornerOverlayFallback(prev, next, corner, applyTheme);
}

export function toggleAdminTheme(origin?: HTMLElement | null): Promise<void> {
  const next: AdminTheme = getAdminTheme() === "dark" ? "light" : "dark";
  return transitionAdminTheme(next, origin);
}

/** Синхронизация с настройками панели (без анимации). */
export function syncThemeFromPanelSetting(setting: AdminThemeSetting): void {
  setAdminThemeSetting(setting);
}
