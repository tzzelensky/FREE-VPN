import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-lifecycle-test-"));
process.env.CONFIG_VAULT_PATH = path.join(tmpDir, "config_vault.json");

import {
  createConfigVaultGroup,
  createConfigVaultKey,
  deleteConfigVaultGroupWithKeys,
  deleteConfigVaultKey,
  getConfigVaultGroup,
  getConfigVaultKey,
  listConfigVaultGroups,
  listConfigVaultKeys,
  updateConfigVaultGroup,
  updateConfigVaultKey,
} from "../../src/configVaultDb.js";
import { resetConfigVaultCacheForTests } from "../../src/vault/configVaultStore.js";
import {
  checkWhitelistVaultHealth,
  recordGroupSyncResult,
  resetVaultLifecycleStateForTest,
  runConfigVaultLifecycleSweep,
  VAULT_ARCHIVE_GRACE_MS,
} from "../../src/vault/configVaultLifecycle.js";

let uriSeq = 0;
function nextUri(): string {
  uriSeq += 1;
  return `vless://11111111-1111-1111-1111-${String(uriSeq).padStart(12, "0")}@example.com:443?encryption=none&security=tls#Test${uriSeq}`;
}

describe("configVaultLifecycle (автоархивация 72 ч + здоровье БС)", () => {
  beforeEach(() => {
    for (const g of listConfigVaultGroups()) {
      deleteConfigVaultGroupWithKeys(g.id);
    }
    for (const k of listConfigVaultKeys()) {
      deleteConfigVaultKey(k.id);
    }
    resetConfigVaultCacheForTests();
    resetVaultLifecycleStateForTest();
  });

  it("архивирует группу через 72 ч после sub_expire_at и выключает её ключи", async () => {
    const k = createConfigVaultKey({ raw_uri: nextUri(), name: "K1", added_to_subscriptions: true });
    const g = createConfigVaultGroup("TrialSub", [k.id], "https://example.com/sub");
    const nowMs = Date.parse("2026-12-10T12:00:00.000Z");

    // 71 ч после истечения — НЕ архивируем
    updateConfigVaultGroup(g.id, { sub_expire_at: Math.floor((nowMs - VAULT_ARCHIVE_GRACE_MS + 3600_000) / 1000) });
    const rEarly = await runConfigVaultLifecycleSweep({ nowMs, sendAlerts: false });
    expect(rEarly.archivedGroups).toHaveLength(0);
    expect(getConfigVaultKey(k.id)?.active).toBe(true);

    // 72 ч + 1 мс — архивируем
    updateConfigVaultGroup(g.id, { sub_expire_at: Math.floor((nowMs - VAULT_ARCHIVE_GRACE_MS - 1000) / 1000) });
    const r = await runConfigVaultLifecycleSweep({ nowMs, sendAlerts: false });
    expect(r.archivedGroups).toHaveLength(1);
    expect(r.archivedGroups[0]?.reason).toBe("sub_expired");
    expect(r.archivedGroups[0]?.disabledKeys).toBe(1);
    expect(getConfigVaultGroup(g.id)?.archived_at).toBeTruthy();
    expect(getConfigVaultKey(k.id)?.active).toBe(false);
    expect(getConfigVaultKey(k.id)?.added_to_subscriptions).toBe(false);
  });

  it("архивирует группу при хроническом last_sync_status=fail более 72 ч подряд", async () => {
    const k = createConfigVaultKey({ raw_uri: nextUri(), name: "K2" });
    const g = createConfigVaultGroup("BrokenSub", [k.id], "https://example.com/dead");
    const startMs = Date.parse("2026-12-01T00:00:00.000Z");

    recordGroupSyncResult(g.id, false, startMs);
    updateConfigVaultGroup(g.id, { last_sync_status: "fail" });
    recordGroupSyncResult(g.id, false, startMs + 3600_000);
    expect(getConfigVaultGroup(g.id)?.consecutive_sync_failures).toBe(2);

    const r = await runConfigVaultLifecycleSweep({
      nowMs: startMs + VAULT_ARCHIVE_GRACE_MS + 60_000,
      sendAlerts: false,
    });
    expect(r.archivedGroups).toHaveLength(1);
    expect(r.archivedGroups[0]?.reason).toBe("chronic_sync_fail");
  });

  it("checkWhitelistVaultHealth шлёт алерт при падении живых whitelist_only ключей", async () => {
    const k = createConfigVaultKey({ raw_uri: nextUri(), name: "WL-1", whitelist_only: true });
    updateConfigVaultKey(k.id, { active: false });
    const notifyFn = vi.fn(async () => {});

    const res = await checkWhitelistVaultHealth({ minLiveKeys: 1, sendAlerts: true, notifyFn });
    expect(res.totalWhitelistKeys).toBe(1);
    expect(res.liveWhitelistKeys).toBe(0);
    expect(res.alerted).toBe(true);
    expect(notifyFn).toHaveBeenCalledTimes(1);
  });

  it("НЕ архивирует продлённую группу с будущим sub_expire_at, даже если expiry_notify_date в прошлом", async () => {
    const k = createConfigVaultKey({ raw_uri: nextUri(), name: "K-Renewed", added_to_subscriptions: true });
    const g = createConfigVaultGroup("RenewedSub", [k.id], "https://example.com/renewed");
    const nowMs = Date.parse("2026-12-10T12:00:00.000Z");

    updateConfigVaultGroup(g.id, {
      sub_expire_at: Math.floor((nowMs + 30 * 24 * 3600_000) / 1000),
      expiry_notify_date: "2026-11-01",
    });
    const r = await runConfigVaultLifecycleSweep({ nowMs, sendAlerts: false });
    expect(r.archivedGroups).toHaveLength(0);
    expect(getConfigVaultGroup(g.id)?.archived_at).toBeFalsy();
    expect(getConfigVaultKey(k.id)?.active).toBe(true);
  });
});
