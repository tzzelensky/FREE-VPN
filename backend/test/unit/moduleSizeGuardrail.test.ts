import { describe, expect, it } from "vitest";
import { checkModuleSizes } from "../../../scripts/check-module-sizes.mjs";

describe("Module size guardrail", () => {
  it("keeps all new modules <= 1200 lines and prevents re-growth of legacy files", () => {
    const { checkedCount, violations } = checkModuleSizes();
    expect(checkedCount).toBeGreaterThan(50);
    expect(violations).toEqual([]);
  });
});
