import { describe, expect, it } from "vitest";
import { calculatePagination, slicePageRows } from "./paginationHelper";

describe("calculatePagination", () => {
  it("handles empty list", () => {
    const res = calculatePagination(1, 10, 0);
    expect(res.safePage).toBe(1);
    expect(res.safePageSize).toBe(10);
    expect(res.totalPages).toBe(0);
    expect(res.startIndex).toBe(0);
    expect(res.endIndex).toBe(0);
    expect(res.startDisplay).toBe(0);
    expect(res.endDisplay).toBe(0);
    expect(res.pageNumbers).toEqual([]);
  });

  it("clamps pageSize to range 1..50", () => {
    expect(calculatePagination(1, 0, 100).safePageSize).toBe(1);
    expect(calculatePagination(1, -5, 100).safePageSize).toBe(1);
    expect(calculatePagination(1, 51, 100).safePageSize).toBe(50);
    expect(calculatePagination(1, 200, 100).safePageSize).toBe(50);
    expect(calculatePagination(1, 25, 100).safePageSize).toBe(25);
  });

  it("calculates correct pages and slices", () => {
    const res = calculatePagination(2, 25, 95);
    expect(res.safePage).toBe(2);
    expect(res.safePageSize).toBe(25);
    expect(res.totalPages).toBe(4);
    expect(res.startIndex).toBe(25);
    expect(res.endIndex).toBe(50);
    expect(res.startDisplay).toBe(26);
    expect(res.endDisplay).toBe(50);
    expect(res.pageNumbers).toEqual([1, 2, 3, 4]);
  });

  it("clamps page when exceeding totalPages", () => {
    const res = calculatePagination(99, 10, 35);
    expect(res.safePage).toBe(4);
    expect(res.totalPages).toBe(4);
    expect(res.startIndex).toBe(30);
    expect(res.endIndex).toBe(35);
    expect(res.startDisplay).toBe(31);
    expect(res.endDisplay).toBe(35);
  });

  it("generates sliding page window for large totalPages", () => {
    const res = calculatePagination(6, 10, 200, 5);
    expect(res.totalPages).toBe(20);
    expect(res.safePage).toBe(6);
    expect(res.pageNumbers).toEqual([4, 5, 6, 7, 8]);
  });
  it("handles total = 1 correctly", () => {
    const res = calculatePagination(1, 10, 1);
    expect(res.safePage).toBe(1);
    expect(res.totalPages).toBe(1);
    expect(res.startIndex).toBe(0);
    expect(res.endIndex).toBe(1);
    expect(res.startDisplay).toBe(1);
    expect(res.endDisplay).toBe(1);
    expect(res.pageNumbers).toEqual([1]);
  });

  it("handles NaN, negative, and float page values gracefully", () => {
    expect(calculatePagination(NaN as unknown as number, 10, 20).safePage).toBe(1);
    expect(calculatePagination(-5, 10, 20).safePage).toBe(1);
    expect(calculatePagination(2.8, 10, 20).safePage).toBe(2);
  });
});

describe("slicePageRows", () => {
  it("slices correctly", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(slicePageRows(items, 1, 3)).toEqual([1, 2, 3]);
    expect(slicePageRows(items, 2, 3)).toEqual([4, 5, 6]);
    expect(slicePageRows(items, 4, 3)).toEqual([10]);
    expect(slicePageRows(items, 10, 3)).toEqual([10]);
  });

  it("handles empty array slice", () => {
    expect(slicePageRows([], 1, 10)).toEqual([]);
    expect(slicePageRows([], 5, 25)).toEqual([]);
  });

  it("handles 1-row page size limit", () => {
    const items = ["a", "b", "c"];
    expect(slicePageRows(items, 1, 1)).toEqual(["a"]);
    expect(slicePageRows(items, 2, 1)).toEqual(["b"]);
    expect(slicePageRows(items, 3, 1)).toEqual(["c"]);
  });
});
