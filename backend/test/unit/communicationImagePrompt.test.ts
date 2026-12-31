import { describe, expect, it, vi } from "vitest";
import * as panelSettings from "../../src/panelSettings.js";
import {
  buildImagePromptUserMessage,
  MAIL_IMAGE_PROMPT_SYSTEM,
  parseImagePromptAiOutput,
  resolveWebAppAccentKey,
} from "../../src/communicationImagePrompt.js";

describe("communicationImagePrompt", () => {
  it("instructs commercial VPN promo banner layout with exact Russian copy instead of no-text render", () => {
    expect(MAIL_IMAGE_PROMPT_SYSTEM).not.toMatch(/Явно указывай 'no text, no words/i);
    expect(MAIL_IMAGE_PROMPT_SYSTEM).toContain("ЛЕВАЯ ЧАСТЬ");
    expect(MAIL_IMAGE_PROMPT_SYSTEM).toContain("ПРАВАЯ ЧАСТЬ");
    expect(MAIL_IMAGE_PROMPT_SYSTEM).toContain("3D-щит");
    expect(MAIL_IMAGE_PROMPT_SYSTEM).toContain("Cyrillic Russian typography");
  });

  it("uses ui.webAppAccent and strips HTML tags in user prompt context", () => {
    const spy = vi.spyOn(panelSettings, "getPanelSettings").mockReturnValue({
      ...panelSettings.getPanelSettings(),
      panel: {
        ...panelSettings.getPanelSettings().panel,
        brandName: "MyBrand VPN",
      },
      ui: {
        ...panelSettings.getPanelSettings().ui,
        accentColor: "blue",
        webAppAccent: "crimson",
      },
    });
    try {
      const msg = buildImagePromptUserMessage({
        title: "Новогодняя акция -20%",
        markText: "НГ26",
        text: "<b>Промокод НГ26</b> — скидка 20%!",
      });
      expect(msg).toContain("MyBrand VPN");
      expect(msg).toContain("crimson");
      expect(msg).toContain("#ff1e4a");
      expect(msg).not.toContain("<b>");
      expect(msg).toContain("Промокод НГ26");
    } finally {
      spy.mockRestore();
    }
  });

  it("maps fallback accent colors cleanly", () => {
    expect(resolveWebAppAccentKey("emerald", "blue")).toBe("emerald");
    expect(resolveWebAppAccentKey("", "green")).toBe("emerald");
    expect(resolveWebAppAccentKey("", "purple")).toBe("violet");
    expect(resolveWebAppAccentKey("", "orange")).toBe("amber");
    expect(resolveWebAppAccentKey("", "red")).toBe("crimson");
    expect(resolveWebAppAccentKey("", "unknown")).toBe("crimson");
  });

  it("parses JSON response and falls back on plain text", () => {
    expect(
      parseImagePromptAiOutput(
        '```json\n{"prompt":"Bold promo banner","aspectRatio":"2:1","tip":"Баннер 2:1"}\n```',
      ),
    ).toEqual({
      prompt: "Bold promo banner",
      aspectRatio: "2:1",
      tip: "Баннер 2:1",
    });

    expect(parseImagePromptAiOutput('"Clean promo banner"')).toEqual({
      prompt: "Clean promo banner",
      aspectRatio: "16:9",
      tip: "",
    });
  });
});
