import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { resetUserSyncMocks } from "../helpers/stubs.js";
import { createUser, getUser, updateUserRow } from "../../src/db.ts";
import {
  applyConfigVaultCheckResult,
  filterAndSortConfigVaultKeysForUser,
  getConfigVaultKey,
  listConfigVaultGroups,
  listConfigVaultKeys,
} from "../../src/configVaultDb.ts";
import {
  applyWhitelistVaultCheckResult,
  countSaleWhitelistKeys,
  createWhitelistVaultGroup,
  createWhitelistVaultKey,
  listWhitelistVaultGroups,
  listWhitelistVaultKeys,
  migrateWhitelistVaultToConfigVault,
  saveWhitelistVaultSettings,
  subscriptionWhitelistEntriesForUser,
} from "../../src/whitelistVaultDb.ts";
import { subscriptionVlessLinksForUser } from "../../src/subscriptionLinks.ts";
import { listGlobalVpnDisplayAvailableKeys } from "../../src/vpnDisplayCatalog.ts";

describe("Unified Сторонние Конфиги (config_vault + whitelist_only)", () => {
  beforeEach(() => {
    resetTestData();
    resetUserSyncMocks();
  });

  it("isolates whitelist_only configs from regular users and delivers them only to active BS users", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    saveWhitelistVaultSettings({ enabled: true, issue_unavailable_keys: true });

    const future = Date.now() + 30 * 86400_000;
    const regularUser = createUser({
      name: "RegularUser",
      tg_id: "900111222",
      expiry_time: future,
      subscription_server_ids: [],
    });
    const bsUser = createUser({
      name: "WhitelistUser",
      tg_id: "900333444",
      expiry_time: future,
      subscription_server_ids: [],
    });
    updateUserRow(bsUser.id, { whitelist_happ_enabled: 1 });

    // Create 1 regular key + add to subscriptions
    const normalRes = await agent
      .post("/api/config-vault")
      .send({
        name: "NormalNode",
        raw_uri: "vless://aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@198.51.100.11:443?type=tcp&security=reality#NormalNode",
        active: true,
        whitelist_only: false,
      })
      .expect(201);
    const normalKeyId = normalRes.body.key.id as number;
    expect(normalRes.body.key.whitelist_only).toBe(false);
    await agent.post(`/api/config-vault/${normalKeyId}/subscriptions`).send({ added: true }).expect(200);

    // Create 1 whitelist_only key + add to subscriptions
    const wlRes = await agent
      .post("/api/config-vault")
      .send({
        name: "BSOnlyNode",
        raw_uri: "vless://bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb@198.51.100.12:443?type=tcp&security=reality#BSOnlyNode",
        active: true,
        whitelist_only: true,
      })
      .expect(201);
    const wlKeyId = wlRes.body.key.id as number;
    expect(wlRes.body.key.whitelist_only).toBe(true);
    const wlAddSubRes = await agent
      .post(`/api/config-vault/${wlKeyId}/subscriptions`)
      .send({ added: true })
      .expect(200);
    expect(wlAddSubRes.body.key.is_in_whitelist_subscriptions).toBe(true);
    const listRes = await agent.get("/api/config-vault").expect(200);
    expect(listRes.body.stats.whitelist_only).toBe(1);

    const okCheck = {
      status: "available" as const,
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 40,
      min_latency_ms: 40,
      max_latency_ms: 40,
      error_message: null,
      triggered_by: "manual" as const,
      notification_sent: false,
    };
    applyConfigVaultCheckResult(normalKeyId, okCheck);
    applyConfigVaultCheckResult(wlKeyId, okCheck);

    expect(countSaleWhitelistKeys()).toBe(1);

    // Regular user must see NormalNode, NEVER BSOnlyNode
    const regRow = getUser(regularUser.id)!;
    const bsRow = getUser(bsUser.id)!;
    const regVaultKeys = filterAndSortConfigVaultKeysForUser(regRow);
    expect(regVaultKeys.map((k) => k.id)).toEqual([normalKeyId]);
    expect(subscriptionWhitelistEntriesForUser(regRow)).toHaveLength(0);

    const regLinks = subscriptionVlessLinksForUser(regRow).join("\n");
    expect(regLinks).toContain("198.51.100.11");
    expect(regLinks).not.toContain("198.51.100.12");

    // BS user sees both NormalNode (regular vault) and BSOnlyNode (whitelist)
    const bsWhitelistEntries = subscriptionWhitelistEntriesForUser(bsRow);
    expect(bsWhitelistEntries).toHaveLength(1);
    expect(bsWhitelistEntries[0]?.key_id).toBe(1_000_000 + wlKeyId);

    const bsLinks = subscriptionVlessLinksForUser(bsRow).join("\n");
    expect(bsLinks).toContain("198.51.100.11");
    expect(bsLinks).toContain("198.51.100.12");

    // Verify GET /api/users subscription_nodes_count reflects NormalNode vs BSOnlyNode + Happ line
    const usersRes = await agent.get("/api/users").expect(200);
    const usersBody = usersRes.body as Array<{ id: number; subscription_nodes_count?: number }>;
    const regDto = usersBody.find((u) => u.id === regularUser.id);
    const bsDto = usersBody.find((u) => u.id === bsUser.id);
    expect(regDto?.subscription_nodes_count).toBe(1);
    expect(bsDto?.subscription_nodes_count).toBeGreaterThanOrEqual(2);

    // Global VPN display catalog exposes unified whitelist entry under whitelist:<1_000_000+id>
    const catalogKeys = listGlobalVpnDisplayAvailableKeys();
    expect(catalogKeys.includes(`whitelist:${1_000_000 + wlKeyId}`)).toBe(true);
    expect(catalogKeys.includes(`vault:${wlKeyId}`)).toBe(false);

    // Turning off whitelist_only via PATCH moves it back out of БС and into regular pool
    const patchRes = await agent
      .patch(`/api/config-vault/${wlKeyId}`)
      .send({ whitelist_only: false })
      .expect(200);
    expect(patchRes.body.key.whitelist_only).toBe(false);
    expect(countSaleWhitelistKeys()).toBe(0);
    expect(subscriptionWhitelistEntriesForUser(bsRow)).toHaveLength(0);

    // Bulk toggle back to whitelist_only: true
    const bulkRes = await agent
      .post("/api/config-vault/bulk/whitelist")
      .send({ ids: [wlKeyId], whitelist_only: true })
      .expect(200);
    expect(bulkRes.body.updated).toBe(1);
    expect(getConfigVaultKey(wlKeyId)?.whitelist_only).toBe(true);
    expect(countSaleWhitelistKeys()).toBe(1);
    expect(subscriptionWhitelistEntriesForUser(bsRow)).toHaveLength(1);
  });

  it("migrates legacy whitelist_vault groups and keys into config_vault idempotently", () => {
    const k = createWhitelistVaultKey({
      name: "Legacy BS Node",
      raw_uri: "vless://cccccccc-cccc-cccc-cccc-cccccccccccc@198.51.100.55:443?type=tcp&security=reality#LegacyBS",
      active: true,
      include_in_sale: true,
    });
    createWhitelistVaultGroup("Legacy BS Group", [k.id], null);
    applyWhitelistVaultCheckResult(k.id, {
      status: "available",
      attempts_total: 1,
      attempts_success: 1,
      attempts_failed: 0,
      avg_latency_ms: 42,
      min_latency_ms: 42,
      max_latency_ms: 42,
      error_message: null,
      triggered_by: "manual",
      notification_sent: false,
    });

    const first = migrateWhitelistVaultToConfigVault();
    expect(first.migratedKeys).toBe(1);
    expect(first.migratedGroups).toBe(1);

    // Legacy store is cleared
    expect(listWhitelistVaultKeys()).toHaveLength(0);
    expect(listWhitelistVaultGroups()).toHaveLength(0);

    // Config Vault now owns the key with whitelist_only = true and the migrated group
    const vaultGroups = listConfigVaultGroups();
    const migratedGroup = vaultGroups.find((g) => g.name === "Legacy BS Group");
    expect(migratedGroup).toBeTruthy();

    const vaultKeys = listConfigVaultKeys();
    const migratedKey = vaultKeys.find((x) => x.name === "Legacy BS Node");
    expect(migratedKey).toBeTruthy();
    expect(migratedKey?.whitelist_only).toBe(true);
    expect(migratedKey?.added_to_subscriptions).toBe(true);
    expect(migratedKey?.group_id).toBe(migratedGroup?.id);
    expect(migratedKey?.last_check_status).toBe("available");

    // Second call is a no-op
    const second = migrateWhitelistVaultToConfigVault();
    expect(second.migratedKeys).toBe(0);
    expect(second.migratedGroups).toBe(0);
  });
});
