import { describe, expect, it, vi } from "vitest";
import {
  DEEPSEEK_SUPPORT_GUARDRAILS,
  DEFAULT_DEEPSEEK_SUPPORT_PROMPT,
  generateDeepseekSupportReply,
} from "../../src/deepseekAi.js";
import * as panelSettings from "../../src/panelSettings.js";

describe("Support Chat AI Guardrails & Rational Response", () => {
  it("enforces physical reality guardrails forbidding panic on sparks / electric impossible claims", () => {
    expect(DEEPSEEK_SUPPORT_GUARDRAILS).toContain("искры");
    expect(DEEPSEEK_SUPPORT_GUARDRAILS).toContain("VPN — это исключительно программное обеспечение");
    expect(DEEPSEEK_SUPPORT_GUARDRAILS).toContain("ЗАПРЕЩЕНО подыгрывать небылицам и устраивать панику");
    expect(DEEPSEEK_SUPPORT_GUARDRAILS).toContain("аппаратный дефект");
  });

  it("default system prompt instructs simple, calm and rational communication", () => {
    expect(DEFAULT_DEEPSEEK_SUPPORT_PROMPT).not.toContain("PrivateBrand");
    expect(DEFAULT_DEEPSEEK_SUPPORT_PROMPT).toContain("VPN-сервиса");
    expect(DEFAULT_DEEPSEEK_SUPPORT_PROMPT).toContain("спокойный");
  });

  it("appends DEEPSEEK_SUPPORT_GUARDRAILS even when customPrompt is provided", async () => {
    const keySpy = vi.spyOn(panelSettings, "getPanelDeepseekApiKey").mockReturnValue("test-key");
    const settingsSpy = vi.spyOn(panelSettings, "getPanelSettings").mockReturnValue({
      ...panelSettings.getPanelSettings(),
      aiAgents: {
        ...panelSettings.getPanelSettings().aiAgents,
        deepseekModel: "deepseek-chat",
        deepseekBaseUrl: "https://api.deepseek.com",
        deepseekPrompt: DEFAULT_DEEPSEEK_SUPPORT_PROMPT,
      },
    } as ReturnType<typeof panelSettings.getPanelSettings>);

    let capturedBody: { messages?: Array<{ role: string; content: string }> } | null = null;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Обычный ответ" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    try {
      await generateDeepseekSupportReply({
        userMessage: "Из телефона летят искры!",
        customPrompt: "Кастомный промпт первой линии.",
      });
      const sysPrompt = capturedBody?.messages?.[0]?.content ?? "";
      expect(sysPrompt).toContain("Кастомный промпт первой линии.");
      expect(sysPrompt).toContain("ТЕХНИЧЕСКИЕ ПРАВИЛА");
      expect(sysPrompt).toContain("искры");
    } finally {
      fetchSpy.mockRestore();
      settingsSpy.mockRestore();
      keySpy.mockRestore();
    }
  });
});
