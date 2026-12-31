/** Медиа-запрос мобильной/планшетной (портрет) оболочки админ-панели. */
export const ADMIN_MOBILE_SHELL_MEDIA = "(max-width: 960px)";

/** Узкий экран — мобильная/планшетная оболочка админ-панели в браузере. */
export function isAdminMobileShell(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(ADMIN_MOBILE_SHELL_MEDIA).matches;
}

/** Зоны со своим скроллом или перетаскиванием — жесты не перехватывает свайп меню. */
export const ADMIN_MOBILE_SCROLL_AREA_SELECTOR = [
  ".admin-mobile-scroll-x",
  ".admin-mobile-scroll-y",
  ".table-wrap",
  ".users-dash-wrap",
  ".routers-table-wrap",
  ".proxy-table-wrap",
  ".device-limit-table-wrap",
  ".device-limit-main-tabs",
  ".daily-gift-table-wrap",
  ".vault-history-table",
  ".vault-toolbar-group",
  ".trigger-steps-pipeline-row",
  ".report-table-scroll",
  ".reality-scan__table",
  ".appeals-table-wrap",
  ".servers-filter-chips",
  ".server-sub-tabs",
  ".stats-page__chart-scroll",
  ".stats-page__table-wrap",
  ".roulette-tickets-admin-scroll-wrap",
  ".roulette-grant-users-wrap",
  "select[multiple]",
  'input[type="range"]',
  ".wab-banner-row__handle",
  ".comms-history-list",
  ".ref-ios-wheel-scroll",
  ".promos-list-scroll",
  ".live-log-body",
  ".appeals-mobile-list",
  ".admin-stats-popover",
  ".admin-stats-popover-list",
  ".admin-header-search__dropdown",
  ".modal-backdrop",
  ".modal",
  ".user-modal-body",
  ".home-results",
  ".home-servers__list",
  ".panel-tabs",
  ".referral-main-tabs",
  ".panel-settings-nav-mobile",
  ".table-pagination-ctrl__pages",
  ".xray-terminal-body",
].join(", ");

export function isAdminMobileScrollArea(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(ADMIN_MOBILE_SCROLL_AREA_SELECTOR)) return true;

  // Динамическая защита для любых новых контейнеров с горизонтальным скроллом.
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    let cur: Element | null = target;
    while (cur && !cur.classList?.contains("admin-shell")) {
      const style = window.getComputedStyle(cur);
      const ox = style?.overflowX;
      if (
        (ox === "auto" || ox === "scroll") &&
        typeof cur.scrollWidth === "number" &&
        typeof cur.clientWidth === "number" &&
        cur.scrollWidth > cur.clientWidth + 2
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
  }
  return false;
}
