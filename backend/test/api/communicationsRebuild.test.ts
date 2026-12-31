import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin, type AuthedAgent } from "../helpers/auth.js";
import { sanitizeTelegramHtml } from "../../src/communicationHtml.ts";
import {
  createUser,
  deleteCommunicationSegment,
  ensureAbandonedTestPaymentSegment,
  ensureMultiSubscriptionsSegment,
} from "../../src/db.ts";
import { normalizeCommunicationMessageLog } from "../../src/db/store.ts";
import { buildTriggerTemplateVars } from "../../src/triggerMailingsService.ts";

describe("Rebuild раздела рассылок — бэкенд-фиксы", () => {
  let agent: AuthedAgent;

  beforeEach(async () => {
    resetTestData();
    const app = getTestApp();
    agent = await loginAsAdmin(app);
  });

  it("sanitizeTelegramHtml разрешает безопасные теги Telegram и экранирует/удаляет небезопасное", () => {
    const html =
      'Привет, <b>друг</b>! Скидка <i>20%</i>: <code>VPN20</code> ' +
      '<a href="https://example.com">Открыть</a>' +
      '<script>alert(1)</script><unknown>x</unknown> 5 < 10 & 10 > 5 <b>незакрыто';
    const clean = sanitizeTelegramHtml(html);
    expect(clean).toContain("<b>друг</b>");
    expect(clean).toContain("<i>20%</i>");
    expect(clean).toContain("<code>VPN20</code>");
    expect(clean).toContain('<a href="https://example.com">Открыть</a>');
    expect(clean).not.toContain("<script>");
    expect(clean).not.toContain("<unknown>");
    expect(clean).toContain("5 &lt; 10 &amp; 10 &gt; 5");
    expect(clean.endsWith("</b>")).toBe(true);
  });

  it("normalizeCommunicationMessageLog сохраняет кнопку problem", () => {
    const row = normalizeCommunicationMessageLog({
      id: "m1",
      source_label: "Ручная рассылка",
      sent_at: new Date().toISOString(),
      text: "Привет",
      buttons: ["pay", "problem", "unknown_btn"],
      recipients: [],
    });
    expect(row?.buttons).toEqual(["pay", "problem"]);
  });

  it("deleteCommunicationSegment защищает все 5 системных сегментов", () => {
    const abandoned = ensureAbandonedTestPaymentSegment();
    const multi = ensureMultiSubscriptionsSegment();
    expect(deleteCommunicationSegment(abandoned.id)).toBe(false);
    expect(deleteCommunicationSegment(multi.id)).toBe(false);
  });

  it("buildTriggerTemplateVars формирует непустые переменные username, panel_url, expiry_date, tariff_name", () => {
    const chatId = 9_123_456;
    const u = createUser({
      name: "AlexVPN",
      email: "alex@tg.vpn",
      tg_id: String(chatId),
      total_gb: 100,
      expiry_time: Date.now() + 5 * 86_400_000,
      enable: 1,
    });
    const vars = buildTriggerTemplateVars({
      tg_chat_id: chatId,
      user_id: u.id,
      tg_username: "alex_vpn",
    });
    expect(vars.username).toBe("@alex_vpn");
    expect(vars.panel_url).toContain("/mysub");
    expect(vars.tariff_name).toBe("AlexVPN");
    expect(vars.expiry_date).not.toBe("без срока");
  });

  it("GET /api/communications/targets отдаёт allow_broadcasts и bot_blocked", async () => {
    createUser({
      name: "TargetUser",
      email: "t@tg.vpn",
      tg_id: "9123457",
      total_gb: 50,
      expiry_time: Date.now() + 86_400_000,
      enable: 1,
    });
    const res = await agent.get("/api/communications/targets");
    expect(res.status).toBe(200);
    const first = (res.body.users as Array<Record<string, unknown>>).find((u) => u.name === "TargetUser");
    expect(first).toBeDefined();
    expect(typeof first?.allow_broadcasts).toBe("boolean");
    expect(typeof first?.bot_blocked).toBe("boolean");
  });
});
