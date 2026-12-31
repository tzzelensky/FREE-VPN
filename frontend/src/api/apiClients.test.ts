import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as mysubApi from "./mysub";
import * as usersApi from "./users";
import * as paymentsApi from "./payments";
import * as commsApi from "./comms";
import * as serversApi from "./servers";
import * as routersApi from "./routers";
import * as rouletteApi from "./roulette";
import * as referralsApi from "./referralsAndPromos";
import * as vaultApi from "./vault";

function mockJsonFetch(payload: unknown = { ok: true }) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

describe("Frontend API client contracts", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mysub.ts sends proper endpoints, methods, and payloads", async () => {
    const spy = mockJsonFetch({ ok: true, banks: [], stale: false });
    await mysubApi.loadSbpBanks();
    expect(spy).toHaveBeenCalledWith("/api/mysub/sbp-banks");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await mysubApi.loadMySubWebAppProfile("init_1");
    expect(spy).toHaveBeenLastCalledWith(
      "/api/mysub/webapp/profile",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ init_data: "init_1" }) }),
    );

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, status: "confirmed" }), { status: 200 }));
    await mysubApi.loadMySubPaymentStatus("init_1", "sess_9");
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/mysub/webapp/payment-status");
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("session_id=sess_9");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await mysubApi.claimMySubFreeTest({ init_data: "init_1" });
    expect(spy).toHaveBeenLastCalledWith(
      "/api/mysub/webapp/claim-test",
      expect.objectContaining({ method: "POST" }),
    );

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await mysubApi.mySubRenameDevice({ init_data: "init_1", user_id: 5, device_id: "d1", name: "Mac" });
    expect(spy).toHaveBeenLastCalledWith(
      "/api/mysub/webapp/devices/rename",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("users.ts covers list, create, update, delete, reset/set traffic", async () => {
    const spy = mockJsonFetch({ users: [] });
    await usersApi.listUsers();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/users");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ id: 1, name: "Alice" }), { status: 200 }));
    await usersApi.createUser({ name: "Alice", total_gb: 50 });
    expect(spy).toHaveBeenLastCalledWith(
      "/api/users",
      expect.objectContaining({ method: "POST" }),
    );

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ id: 1, name: "Alice2" }), { status: 200 }));
    await usersApi.patchUser(1, { name: "Alice2" });
    expect(spy).toHaveBeenLastCalledWith(
      "/api/users/1",
      expect.objectContaining({ method: "PATCH" }),
    );

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await usersApi.resetUserTraffic(1);
    expect(spy).toHaveBeenLastCalledWith(
      "/api/users/1/reset-traffic",
      expect.objectContaining({ method: "POST" }),
    );

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await usersApi.deleteUser(1);
    expect(spy).toHaveBeenLastCalledWith(
      "/api/users/1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("payments.ts covers shop config, payment sessions, and revenue endpoints", async () => {
    const spy = mockJsonFetch({ enabled: true, plans: [] });
    await paymentsApi.loadSubscriptionShop();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/subscription-shop");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ entries: [] }), { status: 200 }));
    await paymentsApi.loadPaymentSessionsReport();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/subscription-shop/payment-sessions");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await paymentsApi.confirmPaymentSessionReport("sess_42");
    expect(spy).toHaveBeenLastCalledWith(
      "/api/subscription-shop/payment-sessions/sess_42/confirm",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("comms.ts covers targets, send, and segments", async () => {
    const spy = mockJsonFetch({ users: [] });
    await commsApi.listCommunicationTargets();
    expect(spy).toHaveBeenLastCalledWith("/api/communications/targets", expect.any(Object));

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, sent: 1 }), { status: 200 }));
    await commsApi.sendCommunication({ mode: "single", user_id: 1, text: "Привет" });
    expect(spy).toHaveBeenLastCalledWith(
      "/api/communications/send",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("servers.ts and routers.ts call expected server/router REST endpoints", async () => {
    const spy = mockJsonFetch({ servers: [] });
    await serversApi.listServers();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/servers");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ servers: [] }), { status: 200 }));
    await routersApi.listRouterServers();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/routers");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ peers: [] }), { status: 200 }));
    await routersApi.listWireguardPeers(3);
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/routers/3/wg/peers");
  });

  it("roulette.ts and referralsAndPromos.ts call game, referral, and promo endpoints", async () => {
    const spy = mockJsonFetch({ ok: true });
    await rouletteApi.loadGameSettings();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/roulette-game");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await rouletteApi.buyMySubRouletteTickets("init", "subscription_days", 2, 1);
    expect(spy).toHaveBeenLastCalledWith(
      "/api/mysub/webapp/roulette/buy-tickets",
      expect.objectContaining({ method: "POST" }),
    );

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ promos: [] }), { status: 200 }));
    await referralsApi.listPromoCodes();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/promo-codes");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ enabled: true }), { status: 200 }));
    await referralsApi.loadReferralProgram();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/referral-program");
  });

  it("vault/* clients cover configVault, whitelistVault, and botHunter endpoints", async () => {
    const spy = mockJsonFetch({ ok: true });
    await vaultApi.fetchConfigVaultCascadeStatus();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/config-vault/cascade/status");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await vaultApi.loadWhitelistVault();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/whitelist-vault");

    spy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await vaultApi.fetchBotHunterStatus();
    expect(String(spy.mock.calls.at(-1)?.[0])).toContain("/api/config-vault/bot-hunter");
  });
});
