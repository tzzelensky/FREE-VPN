// Only the storage and identity modules are loaded. No listener or scheduled jobs.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { assertAppSecretConfigured } from "../dist/crypto.js";
import { readDocumentText, listDocuments } from "../dist/documentStorage.js";
import { verifyAdminLogin } from "../dist/adminCredentials.js";
import { readStore } from "../dist/db/store.js";
import { initPanelSettings } from "../dist/panelSettings.js";

try {
  assertAppSecretConfigured();
  const identity = await verifyAdminLogin(process.env.ADMIN_USER, readFileSync(0, "utf8"));
  if (!identity.ok) throw Error("credentials");
  for (const { name, filePath } of listDocuments()) {
    const raw = readDocumentText(name, filePath);
    if (!raw && name === "data") throw Error("missing main store");
    if (raw) JSON.parse(raw);
  }
  initPanelSettings();
  readStore();
  process.exit(0);
} catch {
  process.exit(1);
}
