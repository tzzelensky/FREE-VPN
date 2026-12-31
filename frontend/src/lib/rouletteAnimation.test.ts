import { describe, expect, it } from "vitest";
import {
  CASE_SPIN_CYCLES,
  SPIN_API_TIMEOUT_MS,
  SPIN_MS,
  WHEEL_SPIN_TURNS,
  spinEase,
} from "../components/roulette/rouletteGameHelpers";
import {
  CASE_STRIDE,
  caseIdleOffset,
  caseSlotAtOffset,
  caseSpinTargetOffset,
  caseStripRepeats,
  wrapCaseOffsetToIdle,
} from "./rouletteCaseReel";
import { rotationForPrizeIndex, sectorCenterDeg } from "./rouletteWheel";

describe("roulette animation timing & easing", () => {
  it("uses fixed consistent duration and generous API timeout", () => {
    expect(SPIN_MS).toBe(3800);
    expect(SPIN_API_TIMEOUT_MS).toBeGreaterThanOrEqual(20_000);
    expect(CASE_SPIN_CYCLES).toBeGreaterThanOrEqual(4);
    expect(WHEEL_SPIN_TURNS).toBeGreaterThanOrEqual(4);
  });

  it("spinEase is bounded, strictly monotonic, and C1-smooth without velocity jumps", () => {
    expect(spinEase(-0.5)).toBe(0);
    expect(spinEase(0)).toBe(0);
    expect(spinEase(1)).toBe(1);
    expect(spinEase(1.5)).toBe(1);

    const steps = 200;
    let prev = spinEase(0);
    let prevSlope: number | null = null;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const cur = spinEase(t);
      expect(cur).toBeGreaterThanOrEqual(prev);
      const slope = (cur - prev) * steps;
      if (prevSlope != null && i > 2 && i < steps - 2) {
        // No abrupt 2x discontinuity like the old piecewise curve at t=0.62
        const ratio = prevSlope > 1e-4 ? slope / prevSlope : 1;
        expect(ratio).toBeLessThan(1.35);
      }
      prev = cur;
      prevSlope = slope;
    }
    // Decelerates significantly in the final quarter
    expect(spinEase(0.75)).toBeGreaterThan(0.9);
  });

  it("caseSpinTargetOffset lands on exact target prize with consistent travel and right-edge reserve across prize counts", () => {
    const viewportW = 360;
    for (const prizeCount of [1, 2, 3, 5, 7, 11]) {
      const totalSlots = caseStripRepeats(prizeCount) * prizeCount;
      for (let targetIdx = 0; targetIdx < prizeCount; targetIdx++) {
        const start = wrapCaseOffsetToIdle(caseIdleOffset(prizeCount, viewportW, 0), prizeCount, viewportW);
        const finalOff = caseSpinTargetOffset(start, targetIdx, prizeCount, viewportW, CASE_SPIN_CYCLES, 0.08);
        // Must scroll left (decreasing offset) by at least 24 cards
        expect(start - finalOff).toBeGreaterThanOrEqual(CASE_STRIDE * 24 - CASE_STRIDE);
        // Landed slot modulo prizeCount must equal targetIdx
        const landedSlot = caseSlotAtOffset(finalOff, viewportW);
        expect(((landedSlot % prizeCount) + prizeCount) % prizeCount).toBe(targetIdx);
        // Must leave at least 4 cards to the right of landed slot so viewport never shows an empty gap
        expect(totalSlots - 1 - landedSlot).toBeGreaterThanOrEqual(4);
        // Wrapping back to idle preserves the exact prize under the center pointer
        const settled = wrapCaseOffsetToIdle(finalOff, prizeCount, viewportW);
        const settledSlot = caseSlotAtOffset(settled, viewportW);
        expect(((settledSlot % prizeCount) + prizeCount) % prizeCount).toBe(targetIdx);
      }
    }
  });

  it("rotationForPrizeIndex rotates forward by fixed turns and aligns target sector under top pointer", () => {
    const count = 8;
    for (let idx = 0; idx < count; idx++) {
      const finalRot = rotationForPrizeIndex(37, idx, count, WHEEL_SPIN_TURNS);
      expect(finalRot - 37).toBeGreaterThanOrEqual(WHEEL_SPIN_TURNS * 360);
      const center = sectorCenterDeg(idx, count);
      const expectedMod = (360 - center) % 360;
      const actualMod = ((finalRot % 360) + 360) % 360;
      expect(Math.abs(actualMod - expectedMod)).toBeLessThan(1e-6);
    }
  });
});
