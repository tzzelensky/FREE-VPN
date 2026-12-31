import { useEffect } from "react";
import { settingDomId } from "../../panelSettingsSearchCatalog";

const HIGHLIGHT_MS = 2500;

/** Scroll to and pulse a settings field after the tab (and collapsible card) has mounted. */
export function useSettingsSearchHighlight(focusSettingId: string | null | undefined) {
  useEffect(() => {
    if (!focusSettingId) return;

    let cancelled = false;
    let removeTimer: number | undefined;
    let retryTimer: number | undefined;
    let attempts = 0;

    const tryApply = () => {
      if (cancelled) return;
      const el = document.getElementById(settingDomId(focusSettingId));
      if (!el) {
        if (attempts++ < 50) {
          retryTimer = window.setTimeout(tryApply, 50);
        }
        return;
      }
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("is-settings-search-hit");
      window.clearTimeout(removeTimer);
      removeTimer = window.setTimeout(() => {
        el.classList.remove("is-settings-search-hit");
      }, HIGHLIGHT_MS);
    };

    // After collapsible cards open (sibling effects) and layout settles.
    retryTimer = window.setTimeout(tryApply, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(removeTimer);
      // Do not strip the class here: React Strict Mode remount would clear a
      // successful pulse before the user sees it. removeTimer handles expiry.
    };
  }, [focusSettingId]);
}
