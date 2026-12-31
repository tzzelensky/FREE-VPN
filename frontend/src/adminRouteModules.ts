export const adminRouteLoaders = {
  home: () => import("./pages/HomePage"),
  login: () => import("./pages/LoginPage"),
  servers: () => import("./pages/ServersPage"),
  users: () => import("./pages/UsersPage"),
  statistics: () => import("./pages/StatisticsPage"),
  subscriptionShop: () => import("./pages/SubscriptionShopPage"),
  communications: () => import("./pages/CommunicationsPage"),
  referralProgram: () => import("./pages/ReferralProgramPage"),
  promoCodes: () => import("./pages/PromoCodesPage"),
  configVault: () => import("./pages/ConfigVaultPage"),
  supportAppeals: () => import("./pages/SupportAppealsPage"),
  logs: () => import("./pages/LogsPage"),
  deviceLimit: () => import("./pages/DeviceLimitPage"),
  webapp: () => import("./pages/WebAppPage"),
};

const ROUTE_PREFIX_TO_KEY: Array<[string, keyof typeof adminRouteLoaders]> = [
  ["/home", "home"],
  ["/servers", "servers"],
  ["/users", "users"],
  ["/statistics", "statistics"],
  ["/subscription-shop", "subscriptionShop"],
  ["/communications", "communications"],
  ["/support-appeals", "supportAppeals"],
  ["/referral-program", "referralProgram"],
  ["/promo-codes", "promoCodes"],
  ["/config-vault", "configVault"],
  ["/logs", "logs"],
  ["/device-limit", "deviceLimit"],
  ["/webapp", "webapp"],
];

const prefetchedKeys = new Set<keyof typeof adminRouteLoaders>();

export function prefetchAdminRouteByKey(key: keyof typeof adminRouteLoaders): void {
  if (prefetchedKeys.has(key)) return;
  prefetchedKeys.add(key);
  void adminRouteLoaders[key]().catch(() => {
    prefetchedKeys.delete(key);
  });
}

export function prefetchAdminRouteChunk(toPath: string): void {
  const normalized = toPath.split("?")[0]?.replace(/\/+$/, "") || "/";
  for (const [prefix, key] of ROUTE_PREFIX_TO_KEY) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      prefetchAdminRouteByKey(key);
      return;
    }
  }
}
