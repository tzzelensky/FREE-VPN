import { describe, expect, it } from "vitest";
import { compareVersionTuples, parseVersionTag } from "../../src/routes/panelUpdates.js";

describe("panelUpdates tag semver", () => {
  it("parses v* tags", () => {
    expect(parseVersionTag("v4.13")).toEqual([4, 13, 0]);
    expect(parseVersionTag("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersionTag("main")).toBeNull();
  });

  it("orders versions", () => {
    expect(compareVersionTuples([4, 13, 0], [4, 12, 0])).toBeGreaterThan(0);
    expect(compareVersionTuples([4, 0, 0], [4, 0, 0])).toBe(0);
  });
});
