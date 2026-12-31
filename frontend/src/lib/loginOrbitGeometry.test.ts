import { describe, expect, it } from "vitest";
import {
  buildOrbitPerimeterPath,
  createDefaultOrbitMetrics,
  getOrbitEntryX,
  getOrbitPerimeterLength,
  pointsToSvgPath,
  sampleLaunchCurve,
  sampleOrbitPerimeter,
  sampleReturnCurve,
  sampleVortexSpiral,
} from "./loginOrbitGeometry";

describe("loginOrbitGeometry — single-arrow continuous trajectory", () => {
  it("launch curve starts at exact resting button position (0°) and meets orbit entry tangentially (0°)", () => {
    const m = createDefaultOrbitMetrics(340, 122, 14, 52);
    const start = sampleLaunchCurve(m, 0);
    const end = sampleLaunchCurve(m, 1);
    const orbitStart = sampleOrbitPerimeter(m, 0);

    expect(start.x).toBeCloseTo(m.restX, 3);
    expect(start.y).toBeCloseTo(m.restY, 3);
    expect(start.angleDeg).toBeCloseTo(0, 3);

    expect(end.x).toBeCloseTo(orbitStart.x, 3);
    expect(end.y).toBeCloseTo(orbitStart.y, 3);
    expect(end.angleDeg).toBeCloseTo(orbitStart.angleDeg, 2);
    expect(getOrbitEntryX(m)).toBeGreaterThan(m.restX);
  });

  it("orbit perimeter encloses both inputs without clipping on desktop (340px) and narrow mobile (288px)", () => {
    for (const fieldsWidth of [340, 288]) {
      const pad = 14;
      const m = createDefaultOrbitMetrics(fieldsWidth, 122, pad, 52);
      const inputLeft = pad;
      const inputRight = pad + fieldsWidth;
      const inputTop = pad;
      const inputBottom = pad + 122;

      expect(getOrbitPerimeterLength(m)).toBeGreaterThan(2 * (fieldsWidth + 122));
      expect(buildOrbitPerimeterPath(m)).toContain("Z");

      // Sample 120 points around the entire perimeter: none may intrude into the input bounding box interior
      for (let i = 0; i < 120; i++) {
        const pt = sampleOrbitPerimeter(m, i / 120);
        const strictlyInsideInputs =
          pt.x > inputLeft + 2 &&
          pt.x < inputRight - 2 &&
          pt.y > inputTop + 2 &&
          pt.y < inputBottom - 2;
        expect(strictlyInsideInputs).toBe(false);
      }
    }
  });

  it("vortex spiral starts at exact current orbit position and contracts monotonically to center", () => {
    const m = createDefaultOrbitMetrics(340, 122, 14, 52);
    const cx = m.width / 2;
    const cy = m.height / 2;
    const midOrbit = sampleOrbitPerimeter(m, 0.37);

    const s0 = sampleVortexSpiral(m, midOrbit, 0);
    expect(s0.x).toBeCloseTo(midOrbit.x, 2);
    expect(s0.y).toBeCloseTo(midOrbit.y, 2);
    expect(s0.scale).toBeCloseTo(1, 3);
    expect(s0.opacity).toBe(1);

    let prevR = Math.hypot(s0.x - cx, s0.y - cy);
    for (let i = 1; i <= 20; i++) {
      const s = sampleVortexSpiral(m, midOrbit, i / 20);
      const r = Math.hypot(s.x - cx, s.y - cy);
      expect(r).toBeLessThanOrEqual(prevR + 1e-6);
      prevR = r;
    }

    const sEnd = sampleVortexSpiral(m, midOrbit, 1);
    expect(Math.hypot(sEnd.x - cx, sEnd.y - cy)).toBeCloseTo(0, 2);
    expect(sEnd.opacity).toBe(0);
  });

  it("return curve starts at any orbit point and lands at exact resting position (0°)", () => {
    const m = createDefaultOrbitMetrics(340, 122, 14, 52);
    for (const u of [0.1, 0.35, 0.62, 0.88]) {
      const from = sampleOrbitPerimeter(m, u);
      const r0 = sampleReturnCurve(m, from, 0);
      const r1 = sampleReturnCurve(m, from, 1);

      expect(r0.x).toBeCloseTo(from.x, 3);
      expect(r0.y).toBeCloseTo(from.y, 3);

      expect(r1.x).toBeCloseTo(m.restX, 3);
      expect(r1.y).toBeCloseTo(m.restY, 3);
      expect(r1.angleDeg).toBeCloseTo(0, 3);
    }
  });

  it("formats SVG trail paths cleanly", () => {
    expect(pointsToSvgPath([])).toBe("");
    expect(pointsToSvgPath([{ x: 1, y: 2 }])).toBe("");
    expect(
      pointsToSvgPath([
        { x: 10, y: 20 },
        { x: 30.25, y: 40.75 },
      ]),
    ).toBe("M 10.0 20.0 L 30.3 40.8");
  });
});
