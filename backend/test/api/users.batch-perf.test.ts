import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { resetUserSyncMocks } from "../helpers/stubs.js";
import { createServer, createUser, getServerSubscriptionCoverage, updateUserRow } from "../../src/db.ts";
import { saveWhitelistVaultSettings } from "../../src/whitelistVaultDb.ts";

describe("users batch DTO parity, server coverage map, and gzip compression", () => {
  beforeEach(() => {
    resetTestData();
    resetUserSyncMocks();
  });

  it("matches single-user userDto parity in GET /api/users and compresses large JSON responses", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    saveWhitelistVaultSettings({ enabled: true });

    const srvId = createServer({
      name: "Edge NL",
      host: "198.51.100.20",
      ssh_user: "root",
      ssh_port: 22,
      auth_type: "password",
      encrypted_secret: "x",
      vless_deployed: 1,
      vless_in_subscriptions: 1,
      vless_uuid: "srv-uuid-1",
      subscription_server_count: undefined,
    } as never);

    const future = Date.now() + 30 * 86400_000;
    const u1 = createUser({
      name: "BatchOne",
      tg_id: "555001122",
      expiry_time: future,
      subscription_server_ids: [srvId],
    });
    updateUserRow(u1.id, { whitelist_happ_enabled: 1 });

    // Create enough users to exceed 1KB response threshold for gzip compression
    for (let i = 0; i < 6; i++) {
      createUser({
        name: `FillerUser_${i}`,
        expiry_time: future,
        subscription_server_ids: [],
      });
    }

    const listRes = await agent
      .get("/api/users")
      .set("Accept-Encoding", "gzip")
      .expect(200);
    expect(listRes.headers["content-encoding"]).toBe("gzip");

    const singleRes = await agent.patch(`/api/users/${u1.id}`).send({}).expect(200);
    const listedU1 = (listRes.body as Array<Record<string, unknown>>).find((x) => x.id === u1.id);
    expect(listedU1).toBeTruthy();
    expect({ ...listedU1, updated_at: undefined }).toEqual({
      ...(singleRes.body.user as Record<string, unknown>),
      updated_at: undefined,
    });

    const serversRes = await agent.get("/api/servers").expect(200);
    const listedSrv = (serversRes.body as Array<Record<string, unknown>>).find((x) => x.id === srvId);
    const directCov = getServerSubscriptionCoverage(srvId);
    expect(listedSrv?.in_all_subscriptions).toBe(directCov.in_all_subscriptions);
    expect(listedSrv?.subscription_users_total).toBe(directCov.users_total);
    expect(listedSrv?.subscription_users_missing).toBe(directCov.users_missing);
  });
});
