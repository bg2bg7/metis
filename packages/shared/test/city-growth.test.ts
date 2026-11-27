import { describe, expect, it } from "bun:test";
import { getFoodBoxSize, getFoodWastePct, getGranarySavingsPct, getSavedFood } from "../src/ruleset/city-growth";

describe("civ2civ3 city growth tables", () => {
  it("uses granary_food_ini 20x5, 30x2, then 40", () => {
    expect([1, 2, 3, 4, 5].map(getFoodBoxSize)).toEqual([20, 20, 20, 20, 20]);
    expect([6, 7].map(getFoodBoxSize)).toEqual([30, 30]);
    expect([8, 9, 20].map(getFoodBoxSize)).toEqual([40, 40, 40]);
  });

  it("gives free 50% at size <=3 and Granary-gated 50/34/25 above", () => {
    expect([1, 2, 3].map((s) => getGranarySavingsPct(s, false))).toEqual([50, 50, 50]);
    expect([4, 5, 6, 7, 12].map((s) => getGranarySavingsPct(s, false))).toEqual([0, 0, 0, 0, 0]);
    expect([4, 5, 6, 7, 12].map((s) => getGranarySavingsPct(s, true))).toEqual([50, 34, 34, 25, 25]);
    expect(getSavedFood(6, 34)).toBe(10);
  });

  it("food waste: 1% per tile halved, Granary+Courthouse remove it, none in Anarchy", () => {
    expect(getFoodWastePct(10, 0, false)).toBe(5);
    expect(getFoodWastePct(10, 25, false)).toBe(2);
    expect(getFoodWastePct(20, 50, false)).toBe(0);
    expect(getFoodWastePct(10, 0, true)).toBe(0);
    expect(getFoodWastePct(0, 0, false)).toBe(0);
  });
});
