export * from "./db/types.js";
export {
  isDbTestEnv,
  normalizePaymentPhone,
  isValidPaymentPhone,
  defaultShopPaymentMethods,
  defaultPdfAutoCheck,
  normalizeSubscriptionShop,
  normalizeReferralProgram,
  normalizeShopPaymentMethods,
  normalizePdfAutoCheck,
  normalizeServer,
  getServerSubscriptionSettings,
  extendExpiryMs,
  paidExtendExpiryMs,
  snapExpiryTimeToNoonLocal,
  coerceExpiryTimeMs,
  normalizeShopStars,
  normalizeUser,
  readStore,
  writeStore,
  mutate,
  listServersOrdered,
  listDeployedServers,
  normalizeSupportAppealsConfig,
  defaultRouletteTicketShop,
  normalizeRouletteTicketShop,
  normalizeRouletteUiMode,
  resetStoreForTests,
} from "./db/store.js";
export * from "./db/servers.js";
export * from "./db/users.js";
export * from "./db/payments.js";
export * from "./db/referralsAndSupport.js";
export * from "./db/promos.js";
export * from "./db/comms.js";
export * from "./db/roulette.js";
export * from "./db/routers.js";

import fs from "node:fs";
import { storageMode } from "./documentStorage.js";
import { dataPath, emptyStore, migrateEmbeddedCommunicationLog, writeStore } from "./db/store.js";
import { repairBrokenSubTokens, repairUsersRealityFromPeers } from "./db/users.js";

export function initDb(): void {
  migrateEmbeddedCommunicationLog();
  if (storageMode() === "json" && !fs.existsSync(dataPath)) {
    writeStore(emptyStore());
    return;
  }
  repairBrokenSubTokens();
  repairUsersRealityFromPeers();
}
