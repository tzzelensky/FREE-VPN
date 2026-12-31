import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  getAdminTheme,
  setAdminThemeSetting,
  transitionAdminTheme,
  type AdminTheme,
} from "../adminTheme";

type Props = {
  onThemeResolved?: (theme: AdminTheme) => void | Promise<void>;
  hidden?: boolean;
};

function IconSun() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function IconMoon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

export default function AmbientThemeDock({ onThemeResolved, hidden = false }: Props) {
  const [resolvedTheme, setResolvedTheme] = useState<AdminTheme>(() => getAdminTheme());
  const [busy, setBusy] = useState(false);
  const fabRef = useRef<HTMLButtonElement>(null);

  const sync = useCallback(() => {
    setResolvedTheme(getAdminTheme());
  }, []);

  useEffect(() => {
    sync();
    const onTheme = () => sync();
    window.addEventListener("admin-theme-change", onTheme);
    window.addEventListener("storage", onTheme);
    return () => {
      window.removeEventListener("admin-theme-change", onTheme);
      window.removeEventListener("storage", onTheme);
    };
  }, [sync]);

  async function toggleTheme() {
    if (busy) return;
    const next: AdminTheme = resolvedTheme === "dark" ? "light" : "dark";
    setBusy(true);
    try {
      await transitionAdminTheme(next, fabRef.current, () => {
        flushSync(() => {
          setAdminThemeSetting(next);
          setResolvedTheme(next);
        });
      });
      await onThemeResolved?.(next);
      sync();
    } finally {
      setBusy(false);
    }
  }

  const nextLabel = resolvedTheme === "dark" ? "Включить светлую тему" : "Включить тёмную тему";

  return createPortal(
    <div
      className={`ambient-theme-dock${hidden ? " ambient-theme-dock--hidden" : ""}${busy ? " ambient-theme-dock--switching" : ""}`}
      aria-hidden={hidden || undefined}
    >
      <button
        ref={fabRef}
        type="button"
        className="ambient-theme-dock__fab"
        aria-label={nextLabel}
        title={nextLabel}
        aria-busy={busy || undefined}
        onClick={() => void toggleTheme()}
      >
        <span key={resolvedTheme} className="ambient-theme-dock__icon">
          {resolvedTheme === "dark" ? <IconMoon /> : <IconSun />}
        </span>
      </button>
    </div>,
    document.body,
  );
}
