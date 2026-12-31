import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin, type AuthedAgent } from "../helpers/auth.js";
import {
  buildOpenFluxConfig,
  decodeOpenFluxLink,
  encodeOpenFluxLink,
  generateCupsRooms,
  generateOpenFluxQrSvg,
  validateOpenFluxConfig,
} from "../../src/openflux/openfluxLink.js";
import { listOpenFluxChannels } from "../../src/openflux/openfluxDb.js";
import type { OpenFluxShareConfig } from "../../src/openflux/openfluxTypes.js";

describe("OpenFlux Link & Config Core", () => {
  it("generates 4 random room IDs for Cups.online", () => {
    const encoded = generateCupsRooms(4);
    expect(encoded).toBeTruthy();
    const json = Buffer.from(encoded, "base64url").toString("utf8");
    const rooms = JSON.parse(json);
    expect(Array.isArray(rooms)).toBe(true);
    expect(rooms).toHaveLength(4);
    expect(new Set(rooms).size).toBe(4);
    for (const r of rooms) {
      expect(typeof r).toBe("string");
      expect(r.length).toBeGreaterThanOrEqual(16);
    }
  });

  it("validates config requirements", () => {
    // Empty transports
    expect(() =>
      validateOpenFluxConfig({
        transports: [],
      }),
    ).toThrow("no transports");

    // Multiple transports without negotiate
    expect(() =>
      validateOpenFluxConfig({
        negotiate: false,
        transports: [
          { type: "direct", dial: "1.2.3.4:4490" },
          { type: "cupsonline", url: "test-rooms" },
        ],
      }),
    ).toThrow("several transports need a negotiated session");

    // Secret too short
    expect(() =>
      validateOpenFluxConfig({
        negotiate: true,
        secret: "short",
        transports: [{ type: "cupsonline", url: "test" }],
      }),
    ).toThrow("at least 16 characters");
  });

  it("encodes and decodes openflux://v1/... links accurately", () => {
    const config: OpenFluxShareConfig = {
      name: "Test Node NL",
      negotiate: true,
      codec: "batched",
      secret: ("01234567" + "89abcdef").repeat(4),
      context: "http://docs.yandex.ru/edit/d/test-doc-id",
      transports: [
        {
          type: "direct",
          name: "direct",
          priority: 100,
          dial: "203.0.113.50:4490",
        },
        {
          type: "vyandex",
          name: "vyandex",
          priority: 50,
          url: "https://docs.yandex.ru/edit/d/test-doc-id",
        },
      ],
    };

    const link = encodeOpenFluxLink(config);
    expect(link.startsWith("openflux://v1/")).toBe(true);

    const decoded = decodeOpenFluxLink(link);
    expect(decoded.name).toBe(config.name);
    expect(decoded.negotiate).toBe(true);
    expect(decoded.codec).toBe("batched");
    expect(decoded.secret).toBe(config.secret);
    expect(decoded.transports).toHaveLength(2);
    expect(decoded.transports[0].dial).toBe("203.0.113.50:4490");
    expect(decoded.transports[1].url).toBe("https://docs.yandex.ru/edit/d/test-doc-id");
  });

  it("generates valid SVG and PNG QR codes", async () => {
    const link = "openflux://v1/testpayload123";
    const svg = await generateOpenFluxQrSvg(link);
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");

    const { generateOpenFluxQrPng } = await import("../../src/openflux/openfluxLink.js");
    const png = await generateOpenFluxQrPng(link);
    expect(Buffer.isBuffer(png)).toBe(true);
    // PNG signature: 0x89, 'P', 'N', 'G'
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);
  });

  it("buildOpenFluxConfig builds complete multi-transport configuration with carrier first and context http://# for cupsonline", () => {
    const cfg = buildOpenFluxConfig({
      name: "Rescue NL",
      host: "1.2.3.4",
      directPort: 4490,
      carrierType: "cupsonline",
      carrierUrl: "sample-room-b64",
      secret: ("abcdef01" + "23456789").repeat(4),
    });

    expect(cfg.negotiate).toBe(true);
    expect(cfg.context).toBe("http://#");
    expect(cfg.transports).toHaveLength(2);
    // Carrier must be first with priority 70
    expect(cfg.transports[0].type).toBe("cupsonline");
    expect(cfg.transports[0].priority).toBe(70);
    expect(cfg.transports[0].url).toBe("sample-room-b64");
    // Direct must be second with priority 50
    expect(cfg.transports[1].type).toBe("direct");
    expect(cfg.transports[1].priority).toBe(50);
    expect(cfg.transports[1].dial).toBe("1.2.3.4:4490");
  });

  it("buildOpenFluxConfig sets document url as context for vyandex", () => {
    const cfg = buildOpenFluxConfig({
      name: "Rescue Yandex",
      host: "1.2.3.4",
      directPort: 4490,
      carrierType: "vyandex",
      carrierUrl: "https://docs.yandex.ru/edit/d/sample-doc-id",
      secret: ("abcdef01" + "23456789").repeat(4),
    });

    expect(cfg.context).toBe("https://docs.yandex.ru/edit/d/sample-doc-id");
    expect(cfg.transports[0].type).toBe("vyandex");
    expect(cfg.transports[0].priority).toBe(100);
    expect(cfg.transports[1].type).toBe("direct");
    expect(cfg.transports[1].priority).toBe(50);
  });

  it("extracts real cups rooms from journal output", async () => {
    const { extractCupsRooms } = await import("../../src/openflux/openfluxDeployService.js");
    const fakeLog = `
Oct 29 10:04:59 hostkey19139 openflux[9848]: [ERROR] Cups: не удалось зайти в комнату 21e0df04
Oct 29 10:05:01 hostkey19139 openflux[9848]: === COPY THIS TO CLIENT ===
Oct 29 10:05:01 hostkey19139 openflux[9848]: WyJlMDZkOWM3Ni00YmNjLTRkNDEtYTk3OS1mNTFiN2ZhMGY5YTMiLCJlNjk3ODE0NC1mYzM2LTQ0NTItYTljZC01ODNlNmU2NjY5ZWYiLCI3ZDk1OGJkNS1mNGE3LTQ0NDctYTA2OS05MWEzYzkxYjYyYmIiLCI2NTEyODJjYy01MzJhLTQ5MjMtYWExNC1lYmY1Yjc3MmQ2ZTAiXQ
Oct 29 10:05:01 hostkey19139 openflux[9848]: ===========================
Oct 29 10:05:01 hostkey19139 openflux[9848]: Save it and pass it back
    `;
    const rooms = extractCupsRooms(fakeLog);
    expect(rooms).toBe(
      "WyJlMDZkOWM3Ni00YmNjLTRkNDEtYTk3OS1mNTFiN2ZhMGY5YTMiLCJlNjk3ODE0NC1mYzM2LTQ0NTItYTljZC01ODNlNmU2NjY5ZWYiLCI3ZDk1OGJkNS1mNGE3LTQ0NDctYTA2OS05MWEzYzkxYjYyYmIiLCI2NTEyODJjYy01MzJhLTQ5MjMtYWExNC1lYmY1Yjc3MmQ2ZTAiXQ",
    );
  });
});

import { createServer, createUser } from "../../src/db.js";

describe("OpenFlux API Routes", () => {
  let agent: AuthedAgent;
  let testServerId: number;
  let activeSubToken: string;
  let expiredSubToken: string;

  beforeAll(async () => {
    resetTestData();
    const app = getTestApp();
    agent = await loginAsAdmin(app);

    activeSubToken = "active-sub-token-openflux-test";
    createUser({
      name: "Active OpenFlux User",
      sub_token: activeSubToken,
      enable: 1,
      expiry_time: Date.now() + 7 * 86_400_000,
    });

    expiredSubToken = "expired-sub-token-openflux-test";
    createUser({
      name: "Expired OpenFlux User",
      sub_token: expiredSubToken,
      enable: 1,
      expiry_time: Date.now() - 86_400_000,
    });

    testServerId = createServer({
      name: "Netherlands Exit",
      country_code: "NL",
      host: "203.0.113.50",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "",
      vless_port: 443,
      vless_uuid: null,
      xray_config_path: null,
      sub_port: 443,
      sub_network: "tcp",
      sub_security: "reality",
      sub_type: "",
      sub_host: "",
      sub_path: "",
      sub_sni: "example.com",
      sub_fp: "chrome",
      sub_alpn: "",
      sub_allow_insecure: 0,
      sub_reality_pbk: "test-pbk",
      sub_reality_sid: "test-sid",
      sub_reality_spx: "",
      subscription_settings: null,
      subscription_settings_custom: 0,
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });
  });

  it("GET /api/openflux/channels requires authentication", async () => {
    const app = getTestApp();
    const res = await request(app).get("/api/openflux/channels");
    expect(res.status).toBe(401);
  });

  it("GET /api/openflux/client-payload requires active subscription or admin auth", async () => {
    const app = getTestApp();

    // Unauthenticated -> 401
    const unauthRes = await request(app).get("/api/openflux/client-payload");
    expect(unauthRes.status).toBe(401);

    // Invalid sub_token -> 401
    const badTokenRes = await request(app)
      .get("/api/openflux/client-payload")
      .query({ sub_token: "non-existent-token" });
    expect(badTokenRes.status).toBe(401);

    // Expired subscription -> 403
    const expiredRes = await request(app)
      .get("/api/openflux/client-payload")
      .query({ sub_token: expiredSubToken });
    expect(expiredRes.status).toBe(403);
    expect(expiredRes.body.error).toBe("active_subscription_required");

    // Active subscription via sub_token -> 200
    const activeRes = await request(app)
      .get("/api/openflux/client-payload")
      .query({ sub_token: activeSubToken });
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.ok).toBe(true);
    expect(activeRes.body.apps).toBeDefined();
    expect(activeRes.body.apps.androidApk).toContain("github.com");
  });

  it("POST /api/openflux/deploy deploys channel in test mode", async () => {
    const res = await agent
      .post("/api/openflux/deploy")
      .send({
        server_id: testServerId,
        carrier_type: "cupsonline",
        mode: "l3",
        direct_port: 4490,
        is_rescue: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.channel).toBeDefined();
    expect(res.body.channel.server_id).toBe(testServerId);
    expect(res.body.channel.carrier_type).toBe("cupsonline");
    expect(res.body.channel.share_link).toMatch(/^openflux:\/\/v1\//);
    expect(res.body.channel.qr_svg).toContain("<svg");
    expect(res.body.channel.status).toBe("active");

    const channelId = res.body.channel.id;

    // Verify it is listed in channels
    const listRes = await agent.get("/api/openflux/channels");
    expect(listRes.status).toBe(200);
    expect(listRes.body.channels.some((c: { id: string }) => c.id === channelId)).toBe(true);

    // Verify client payload now serves the rescue channel only to active subscribers
    const app = getTestApp();
    const unauthPayloadRes = await request(app).get("/api/openflux/client-payload");
    expect(unauthPayloadRes.status).toBe(401);

    const payloadRes = await request(app)
      .get("/api/openflux/client-payload")
      .query({ sub_token: activeSubToken });
    expect(payloadRes.status).toBe(200);
    expect(payloadRes.body.available).toBe(true);
    expect(payloadRes.body.channel.share_link).toMatch(/^openflux:\/\/v1\//);

    // Test toggle
    const toggleRes = await agent.post(`/api/openflux/channels/${channelId}/toggle`);
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.channel.status).toBe("inactive");

    const toggleBack = await agent.post(`/api/openflux/channels/${channelId}/toggle`);
    expect(toggleBack.status).toBe(200);
    expect(toggleBack.body.channel.status).toBe("active");

    // Test delete
    const deleteRes = await agent.delete(`/api/openflux/channels/${channelId}`);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.ok).toBe(true);

    const listAfter = await agent.get("/api/openflux/channels");
    expect(listAfter.body.channels.some((c: { id: string }) => c.id === channelId)).toBe(false);

    // Test redeployment with same channel name succeeds cleanly
    const redeployRes = await agent
      .post("/api/openflux/deploy")
      .send({
        server_id: testServerId,
        channel_name: "redeploy-test",
        carrier_type: "cupsonline",
        mode: "l3",
        direct_port: 4491,
      });
    expect(redeployRes.status).toBe(200);
    expect(redeployRes.body.ok).toBe(true);
    const redeployId = redeployRes.body.channel.id;

    // Second deploy with same name replaces / updates cleanly
    const re2 = await agent
      .post("/api/openflux/deploy")
      .send({
        server_id: testServerId,
        channel_name: "redeploy-test",
        carrier_type: "cupsonline",
        mode: "l4",
        direct_port: 4492,
      });
    expect(re2.status).toBe(200);
    expect(re2.body.ok).toBe(true);
    expect(re2.body.channel.id).toBe(redeployId);
    expect(re2.body.channel.mode).toBe("l4");

    // Clean up
    await agent.delete(`/api/openflux/channels/${redeployId}`);
  });

  it("POST /api/openflux/generate-ai-config requires auth and generates config", async () => {
    const app = getTestApp();
    const unauth = await request(app).post("/api/openflux/generate-ai-config").send({});
    expect(unauth.status).toBe(401);

    const res = await agent.post("/api/openflux/generate-ai-config").send({
      prompt: "Быстрый аварийный туннель Cups",
      carrier_type: "cupsonline",
      mode: "l3",
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.config).toBeDefined();
    expect(res.body.share_link).toMatch(/^openflux:\/\/v1\//);
    expect(res.body.qr_svg).toContain("<svg");
    expect(res.body.explanation).toBeTruthy();
    expect(res.body.source).toBeDefined();
  });
});
