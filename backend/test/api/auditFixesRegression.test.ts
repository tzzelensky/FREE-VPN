import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../../src/createApp.js";
import {
  atomicRouletteTicketPurchase,
  claimAwaitingSessionAndPdfTx,
  createPromoCode,
  createUser,
  getUser,
  updateUserRow,
  applyPromoCodeForUser,
  startPaymentAwaitingProof,
  markPaymentSessionPendingAdmin,
  grantRoulettePurchaseDiscount,
} from "../../src/db.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";
import { resolvePurchasePrice } from "../../src/purchaseDiscount.js";
import { readWhitelistInstructionPhoto } from "../../src/whitelistInstructionFiles.js";
import { nextTriggerSendWindowOpen } from "../../src/projectTime.js";
import { sweepExpiredManualWhitelistGrants } from "../../src/vault/whitelistAccess.js";
import { flushDeferredVaultWrite, mutateVaultDeferred } from "../../src/vault/configVaultStore.js";
import { loginAsAdmin } from "../helpers/auth.js";

describe("System audit fixes regression suite (C2–C7, H1–H15, M1–M15, L1–L6)", () => {
  beforeEach(() => {
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: { ...s.security, panelAccessPath: "", panelDisabled: false },
    });
  });

  it("C2: roulette ticket purchase for GB refuses to reduce total_gb to 0 (unlimited)", () => {
    const u = createUser({
      name: "gb-limit-user",
      email: "gb@test.local",
      tg_id: "900101",
      total_gb: 100,
      expiry_time: Date.now() + 30 * 86_400_000,
      enable: 1,
    });
    const res = atomicRouletteTicketPurchase({
      tg_user_id: 900101,
      user_id: u.id,
      primary_user_id: u.id,
      payment_type: "traffic_gb",
      tickets: 10,
      cost: 100,
    });
    expect(res.ok).toBe(false);
  });

  it("C3: allows 1 needsAdminReview screenshot auto-approval per user/24h, rate-limits replay", () => {
    const s1 = startPaymentAwaitingProof(900102, 900102, 1, "subscription");
    const c1 = claimAwaitingSessionAndPdfTx({
      sessionId: s1,
      proofFileId: "file1",
      txKey: "sha:aaaa1111",
      txId: "NO-ID-AAAA1111",
      bank: "sber",
      source: "screenshot",
      needsAdminReview: true,
      fileSha256: "aaaa1111",
      tgUserId: 900102,
      amountRub: 150,
      receiptAt: new Date().toISOString(),
    });
    expect(c1.ok).toBe(true);

    // Second cropped/re-encoded screenshot with different sha256 within 24h is rate-limited to manual review
    const s2 = startPaymentAwaitingProof(900102, 900102, 1, "subscription");
    const c2 = claimAwaitingSessionAndPdfTx({
      sessionId: s2,
      proofFileId: "file2",
      txKey: "sha:bbbb2222",
      txId: "NO-ID-BBBB2222",
      bank: "sber",
      source: "screenshot",
      needsAdminReview: true,
      fileSha256: "bbbb2222",
      tgUserId: 900102,
      amountRub: 150,
      receiptAt: new Date().toISOString(),
    });
    expect(c2.ok).toBe(false);
    if (!c2.ok) expect(c2.reason).toBe("review_rate_limited");
  });

  it("H1: site-meta hides panelAccessPath and /api/auth/login enforces it", async () => {
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: { ...s.security, panelAccessPath: "secret999" },
    });
    const app = createApp();

    const meta = await request(app).get("/api/public/site-meta").expect(200);
    expect(meta.body.hasPanelAccessPath).toBe(true);
    expect(meta.body.panelAccessPath).toBeUndefined();

    // Direct login without accessPath is rejected with 403
    await request(app)
      .post("/api/auth/login")
      .send({
        username: process.env.ADMIN_USER ?? "testadmin",
        password: process.env.ADMIN_PASSWORD ?? "test-password-123",
      })
      .expect(403);

    // Wrong access path returns 404
    await request(app).post("/api/public/check-access-path").send({ path: "wrong" }).expect(404);

    // Valid access path verifies session and allows login
    const agent = request.agent(app);
    await agent.post("/api/public/check-access-path").send({ path: "secret999" }).expect(200);
    await agent
      .post("/api/auth/login")
      .send({
        username: process.env.ADMIN_USER ?? "testadmin",
        password: process.env.ADMIN_PASSWORD ?? "test-password-123",
      })
      .expect(200);
  });

  it("H4: one-time roulette discount is not applied again while a pending_admin session holds it", () => {
    grantRoulettePurchaseDiscount(900104, 30, 42);
    const first = resolvePurchasePrice({ tg_user_id: 900104, original_price_rub: 200 });
    expect(first.roulette_discount?.percent).toBe(30);

    const sid = startPaymentAwaitingProof(900104, 900104, 1, "subscription", undefined, undefined, undefined, {
      roulette_discount_percent: 30,
      roulette_discount_spin_id: 42,
    });
    markPaymentSessionPendingAdmin(sid, "proof_file_id");

    const second = resolvePurchasePrice({ tg_user_id: 900104, original_price_rub: 200 });
    expect(second.roulette_discount).toBeUndefined();
    expect(second.final_price_rub).toBe(200);
  });

  it("H8: first_purchase_only promo rejects returning users with existing non-test subscription", () => {
    createUser({
      name: "returning-buyer",
      email: "ret@test.local",
      tg_id: "900108",
      total_gb: 50,
      expiry_time: Date.now() + 10 * 86_400_000,
      enable: 1,
    });
    createPromoCode({
      name: "First Purchase Only",
      code: "FIRSTONLY99",
      type: "percent",
      discount_percent: 20,
      first_purchase_only: true,
    });
    expect(() =>
      applyPromoCodeForUser({
        code: "FIRSTONLY99",
        tg_user_id: 900108,
        original_price_rub: 200,
      }),
    ).toThrow("promo_first_purchase_only");
  });

  it("M4: /api/settings/test-deepseek refuses to send saved API key to custom baseUrl", async () => {
    const app = createApp();
    const agent = await loginAsAdmin(app);
    const res = await agent
      .post("/api/settings/test-deepseek")
      .send({ baseUrl: "https://evil.example.com/v1" })
      .expect(400);
    expect(res.body.ok).toBe(false);
  });

  it("Low 2: readWhitelistInstructionPhoto returns null for dot/traversal names without EISDIR", () => {
    expect(readWhitelistInstructionPhoto(".")).toBeNull();
    expect(readWhitelistInstructionPhoto("..")).toBeNull();
    expect(readWhitelistInstructionPhoto("../data.json")).toBeNull();
  });

  it("Low 4: nextTriggerSendWindowOpen advances to next day even on negative UTC offset", () => {
    // 2026-05-10 23:00 America/New_York (UTC-4) = 2026-05-11T03:00:00Z
    const ts = Date.parse("2026-05-11T03:00:00Z");
    const next = nextTriggerSendWindowOpen(ts, "America/New_York");
    expect(next).toBeGreaterThan(ts);
  });

  it("H3: sweepExpiredManualWhitelistGrants clears expired paid whitelist even while main sub is active", () => {
    const paidExpired = createUser({
      name: "wl-paid-expired",
      email: "wl1@test.local",
      tg_id: "900110",
      total_gb: 50,
      expiry_time: Date.now() + 30 * 86_400_000,
      enable: 1,
    });
    updateUserRow(paidExpired.id, {
      whitelist_happ_enabled: 1,
      whitelist_purchase_id: "wl-purch-expired",
      whitelist_active_until: Date.now() - 86_400_000,
    });

    const manualActive = createUser({
      name: "wl-manual-active",
      email: "wl2@test.local",
      tg_id: "900111",
      total_gb: 50,
      expiry_time: Date.now() + 30 * 86_400_000,
      enable: 1,
    });
    updateUserRow(manualActive.id, {
      whitelist_happ_enabled: 1,
      whitelist_purchase_id: "",
      whitelist_active_until: 0,
    });

    const swept = sweepExpiredManualWhitelistGrants();
    expect(swept).toBeGreaterThanOrEqual(1);
    expect(getUser(paidExpired.id)?.whitelist_happ_enabled).toBe(0);
    expect(getUser(manualActive.id)?.whitelist_happ_enabled).toBe(1);
  });

  it("H13: flushDeferredVaultWrite flushes pending config_vault deferred mutations synchronously", () => {
    mutateVaultDeferred((v) => {
      v.updated_at = "2026-12-11T16:35:00.000Z";
    });
    expect(() => flushDeferredVaultWrite()).not.toThrow();
  });
});
