import { afterEach, describe, expect, it, vi } from "vitest";
import * as panelSettings from "../../src/panelSettings.js";
import * as geminiSshHop from "../../src/telegram/geminiSshHop.js";
import { generateGeminiVisionJson } from "../../src/telegram/geminiAi.js";

describe("geminiFetch fallback and undici compatibility", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("imports undici with ProxyAgent and fetch without crashing", async () => {
    const undici = await import("undici");
    expect(typeof undici.ProxyAgent).toBe("function");
    expect(typeof undici.fetch).toBe("function");
  });

  it("calls SSH hop only once when direct fetch returns location blocked", async () => {
    vi.spyOn(panelSettings, "getPanelGeminiApiKey").mockReturnValue("test-key");
    vi.spyOn(panelSettings, "getPanelSettings").mockReturnValue({
      telegram: {
        geminiModel: "gemini-3.1-flash-lite-preview",
        geminiHttpsProxy: "",
        geminiSshHost: "203.0.113.10",
      },
    } as ReturnType<typeof panelSettings.getPanelSettings>);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: { message: "User location is not supported for the API use." } }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const hopSpy = vi
      .spyOn(geminiSshHop, "geminiFetchViaSshHop")
      .mockRejectedValue(new Error("gemini_ssh_hop_not_found"));

    await expect(
      generateGeminiVisionJson("sys", "prompt", { mimeType: "image/png", dataBase64: "AAAA" }),
    ).rejects.toThrow("gemini_ssh_hop_not_found");

    expect(hopSpy).toHaveBeenCalledTimes(1);
  });
});
