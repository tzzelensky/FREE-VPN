import { afterEach, describe, expect, it, vi } from "vitest";
import { managedUpdateCheck } from "../../src/managedUpdates.js";

const sha = "a".repeat(40);
const check = () => managedUpdateCheck("/unused", "7.08");

describe("managed GitHub updates without .git", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("detects branch changes without a new release tag", async () => {
    const fetcher = vi.fn(async () => Response.json({ sha }));
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("FREE_VPN_SOURCE", "owner/fork@feature/test");
    vi.stubEnv("FREE_VPN_REVISION", "b".repeat(40));
    expect((await check()).payload).toMatchObject({ managed: true, updateAvailable: true, branch: "feature/test" });
    expect(fetcher).toHaveBeenCalledWith("https://api.github.com/repos/owner/fork/commits/feature%2Ftest", expect.anything());
    vi.stubEnv("FREE_VPN_REVISION", sha);
    expect((await check()).payload.updateAvailable).toBe(false);
  });

  it("checks legacy managed archives by tracked contents", async () => {
    vi.stubEnv("FREE_VPN_SOURCE", undefined);
    vi.stubEnv("FREE_VPN_REVISION", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ sha }))
      .mockResolvedValueOnce(Response.json({ tree: [{ type: "blob", path: "new.ts", sha }] })));
    expect((await check()).payload).toMatchObject({ ok: true, updateAvailable: true, branch: "main" });
  });

  it("does not claim the panel is current on a failed check", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, {status: 403})));
    expect((await check()).payload).toMatchObject({ ok: false, updateAvailable: false });
  });
});
