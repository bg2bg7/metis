/**
 * Freeciv 3.2 `civ2civ3` city growth tables: foodbox size (`game.ruleset` granary_food_ini),
 * Granary carry-over (`effects.ruleset` Growth_Food / Shrink_Food) and food waste by distance.
 */

export const GRANARY_FOOD_INI = [20, 20, 20, 20, 20, 30, 30, 40] as const;
export const GRANARY_FOOD_INC = 0;

/** Food needed to grow from `size` to `size + 1`. */
export function getFoodBoxSize(size: number): number {
  const n = GRANARY_FOOD_INI.length;
  const s = Math.max(1, size);
  if (s <= n) return GRANARY_FOOD_INI[s - 1]!;
  return GRANARY_FOOD_INI[n - 1]! + GRANARY_FOOD_INC * (s - n);
}

/**
 * civ2civ3 Growth_Food / Shrink_Food percentage (identical values).
 * Sizes 1-3 get a free 50%; from size 4 a Granary gives 50% (4), 34% (5-6), 25% (7+).
 * `extraBonusPct` (e.g. +25% from Pyramids) stacks additively, capped at 75%.
 */
export function getGranarySavingsPct(size: number, hasGranary: boolean, extraBonusPct = 0): number {
  let base = 0;
  if (size <= 3) base = 50;
  else if (hasGranary) {
    if (size <= 4) base = 50;
    else if (size <= 6) base = 34;
    else base = 25;
  }
  return Math.min(75, base + extraBonusPct);
}

/** Food kept after a size change: `pct` of the NEW size's foodbox. */
export function getSavedFood(newSize: number, pct: number): number {
  return Math.floor((getFoodBoxSize(newSize) * pct) / 100);
}

/**
 * civ2civ3 food waste: 1% per tile of distance to the capital, halved by the base
 * Output_Waste_Pct 50, plus building reductions (Granary 25, Courthouse 25). None in Anarchy.
 */
export function getFoodWastePct(distToCapital: number, buildingReductionPct: number, anarchy: boolean): number {
  if (anarchy) return 0;
  const reduction = Math.min(100, 50 + buildingReductionPct);
  return Math.floor((distToCapital * (100 - reduction)) / 100);
}
