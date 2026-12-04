import { describe, expect, test } from "bun:test";
import {
  BUILDINGS,
  getBuildingProductionDiscountPct,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getLeadersForNation,
  getUnitProductionDiscountPct,
  LEADER_IDS,
  LEADERS,
  NATION_IDS,
  NATIONS,
  TRAIT_IDS,
  TRAITS,
  UNIT_TYPES,
} from "../src";

describe("Milestone 11 — Nations, Production Traits & Leaders", () => {
  test("defines 8 traits, 20 nations with unique 2-trait combos, 30 unique city names each, and 40 leaders (2 per nation)", () => {
    expect(TRAIT_IDS.length).toBe(8);
    expect(NATION_IDS.length).toBe(20);
    expect(LEADER_IDS.length).toBe(40);

    const seenPairs = new Set<string>();
    for (const nId of NATION_IDS) {
      const n = NATIONS[nId];
      expect(n.traits.length).toBe(2);
      expect(n.traits[0]).not.toBe(n.traits[1]);
      expect(TRAITS[n.traits[0]]).toBeDefined();
      expect(TRAITS[n.traits[1]]).toBeDefined();
      expect(n.cityNames.length).toBe(30);
      expect(new Set(n.cityNames).size).toBe(30);

      const pairKey = [...n.traits].sort().join("+");
      expect(seenPairs.has(pairKey)).toBe(false);
      seenPairs.add(pairKey);

      const leaders = getLeadersForNation(nId);
      expect(leaders.length).toBe(2);
      for (const l of leaders) {
        expect(LEADERS[l.id].nationId).toBe(nId);
        expect(l.personality.aggression).toBeGreaterThanOrEqual(0);
        expect(l.personality.aggression).toBeLessThanOrEqual(100);
        expect(l.personality.archetype.length).toBeGreaterThan(0);
      }
    }
  });

  test("applies exact -25% standard discounts and -15% Industrious Wonder discounts without affecting unrelated items", () => {
    // Rome = Aggressive + Industrious
    expect(getUnitProductionDiscountPct("legion", "rome")).toBe(25);
    expect(getEffectiveUnitBuildCost("legion", "rome")).toBe(Math.round(UNIT_TYPES.legion.buildCost * 0.75));
    expect(getBuildingProductionDiscountPct("barracks", "rome")).toBe(25);
    expect(getBuildingProductionDiscountPct("factory", "rome")).toBe(25);
    expect(getBuildingProductionDiscountPct("pyramids", "rome")).toBe(15);
    expect(getEffectiveBuildingBuildCost("pyramids", "rome")).toBe(Math.round(BUILDINGS.pyramids.buildCost * 0.85));
    // Unrelated items get 0% discount
    expect(getBuildingProductionDiscountPct("library", "rome")).toBe(0);
    expect(getUnitProductionDiscountPct("galleon", "rome")).toBe(0);

    // Greece = Philosophical + Seafaring
    expect(getBuildingProductionDiscountPct("library", "greece")).toBe(25);
    expect(getBuildingProductionDiscountPct("university", "greece")).toBe(25);
    expect(getUnitProductionDiscountPct("galleon", "greece")).toBe(25);
    expect(getBuildingProductionDiscountPct("harbor", "greece")).toBe(25);
    expect(getBuildingProductionDiscountPct("pyramids", "greece")).toBe(0);

    // Persia = Expansive + Financial
    expect(getUnitProductionDiscountPct("settlers", "persia")).toBe(25);
    expect(getUnitProductionDiscountPct("workers", "persia")).toBe(25);
    expect(getBuildingProductionDiscountPct("granary", "persia")).toBe(25);
    expect(getBuildingProductionDiscountPct("marketplace", "persia")).toBe(25);
    expect(getUnitProductionDiscountPct("caravan", "persia")).toBe(25);

    // Japan = Aggressive + Protective
    expect(getUnitProductionDiscountPct("phalanx", "japan")).toBe(25);
    expect(getBuildingProductionDiscountPct("city_walls", "japan")).toBe(25);

    // India = Expansive + Spiritual
    expect(getBuildingProductionDiscountPct("temple", "india")).toBe(25);
    expect(getBuildingProductionDiscountPct("courthouse", "india")).toBe(25);

    // Null/undefined nation gives 0% discount
    expect(getEffectiveUnitBuildCost("legion", null)).toBe(UNIT_TYPES.legion.buildCost);
    expect(getEffectiveBuildingBuildCost("library", undefined)).toBe(BUILDINGS.library.buildCost);
  });
});
