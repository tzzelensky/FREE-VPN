import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("webapp banners store", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webapp-banners-"));
    process.env.DATA_PATH = path.join(tmp, "data.json");
    process.env.WEBAPP_BANNERS_STORE_PATH = path.join(tmp, "webapp_banners_store.json");
    process.env.WEBAPP_BANNERS_FILES_DIR = path.join(tmp, "files");
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("limits to 5 banners and normalizes actions", async () => {
    const { createWebappBanner, listWebappBanners, listEnabledWebappBanners, reorderWebappBanners, updateWebappBanner } =
      await import("../../src/webappBannerStore.js");
    const { normalizeWebappBannerAction } = await import("../../src/webappBannerTypes.js");

    expect(normalizeWebappBannerAction("url", "https://example.com/x").action_value).toBe(
      "https://example.com/x",
    );
    expect(normalizeWebappBannerAction("url", "ftp://bad").action_value).toBeNull();
    expect(normalizeWebappBannerAction("open", "gift_subscription").action_value).toBe("gift_subscription");
    expect(normalizeWebappBannerAction("open", "nope").action_type).toBe("none");
    expect(normalizeWebappBannerAction(undefined, undefined, "https://legacy.test").action_type).toBe("url");

    for (let i = 0; i < 5; i++) {
      createWebappBanner({
        image_path: `${i}.png`,
        action_type: i === 0 ? "open" : "none",
        action_value: i === 0 ? "gift_subscription" : null,
        enabled: i < 3,
      });
    }
    expect(() => createWebappBanner({ image_path: "x.png" })).toThrow(/banner_limit/);
    expect(listWebappBanners()).toHaveLength(5);
    expect(listEnabledWebappBanners()).toHaveLength(3);
    expect(listEnabledWebappBanners()[0]?.action_value).toBe("gift_subscription");

    const first = listWebappBanners()[0]!;
    updateWebappBanner(first.id, { action_type: "url", action_value: "https://panel.example/promo" });
    expect(listWebappBanners()[0]?.action_type).toBe("url");

    const originalIds = listWebappBanners().map((banner) => banner.id);
    const reversedIds = originalIds.slice().reverse();
    reorderWebappBanners(reversedIds);
    expect(listWebappBanners().map((banner) => banner.id)).toEqual(reversedIds);
    expect(listWebappBanners().map((banner) => banner.sort_order)).toEqual([0, 1, 2, 3, 4]);
  });
});
