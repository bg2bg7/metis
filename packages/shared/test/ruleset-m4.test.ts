import { describe, expect, test } from "bun:test";
import {
  ALL_BUILDING_IDS,
  ALL_UNIT_IDS,
  BUILDINGS,
  getRushBuyCost,
  getTechUnlocks,
  getUnitUpgradeCost,
  getUpgradeTarget,
  TERRAIN_TRANSFORMS,
  type TechId,
  TILE_EXTRAS,
  UNIT_TYPES,
} from "../src";

describe("Milestone 4 civ2civ3 complete ruleset tables", () => {
  test("defines all 58 unit types (54 civ2civ3 + 4 Wild Animals) and all 54 buildings/small wonders", () => {
    expect(ALL_UNIT_IDS.length).toBe(58);
    expect(ALL_BUILDING_IDS.length).toBe(54);
    expect(Object.keys(TILE_EXTRAS).length).toBe(13);

    // Non-buildable special units flagged
    expect(UNIT_TYPES.leader.unbuildable).toBe(true);
    expect(UNIT_TYPES.barbarian_leader.unbuildable).toBe(true);
    expect(UNIT_TYPES.storm.unbuildable).toBe(true);

    // Key unit stats verified against civ2civ3/units.ruleset
    expect(UNIT_TYPES.legion.attack).toBe(4);
    expect(UNIT_TYPES.legion.marines).toBe(true);
    expect(UNIT_TYPES.pikemen.isPikemen).toBe(true);
    expect(UNIT_TYPES.paratroopers.paratroopersRange).toBe(10);
    expect(UNIT_TYPES.battleship.attack).toBe(12);
    expect(UNIT_TYPES.battleship.defense).toBe(12);
    expect(UNIT_TYPES.aegis_cruiser.isAegis).toBe(true);
    expect(UNIT_TYPES.carrier.cargoCapacity).toBe(8);
    expect(UNIT_TYPES.nuclear.isNuclear).toBe(true);
    expect(UNIT_TYPES.spy.isSpy).toBe(true);
    expect(UNIT_TYPES.engineers.canTransformTerrain).toBe(true);
    expect(UNIT_TYPES.engineers.workSpeedMultiplier).toBe(2);

    // Key building/wonder metadata
    expect(BUILDINGS.capitalization.isCapitalization).toBe(true);
    expect(BUILDINGS.aqueduct.sizeCapUnlock).toBe(8);
    expect(BUILDINGS.sewer_system.sizeCapUnlock).toBe(12);
    expect(BUILDINGS.pyramids.isSmallWonder).toBe(true);
    expect(BUILDINGS.space_structural.isSpacePart).toBe("structural");
    expect(BUILDINGS.mass_transit.pollutionPopPct).toBe(-50);
  });

  test("follows unit upgrade chains and computes civ2civ3 upgrade & rush-buy costs", () => {
    const known = new Set<TechId>(["feudalism", "gunpowder", "conscription"]);
    expect(getUpgradeTarget("phalanx", known)).toBe("riflemen");
    expect(getUpgradeTarget("warriors", new Set<TechId>())).toBeNull();

    const baseCost = getUnitUpgradeCost("warriors", "musketeers", false);
    const invCost = getUnitUpgradeCost("warriors", "musketeers", true);
    expect(baseCost).toBe((40 - 10) * 2 + 40); // 100
    expect(invCost).toBe(50); // halved by Invention

    // Rush-buy formula: 2x penalty when shieldStock === 0
    expect(getRushBuyCost(30, 10, "improvement")).toBe(60);
    expect(getRushBuyCost(30, 0, "improvement")).toBe(120);
    expect(getRushBuyCost(30, 10, "wonder")).toBe(120);
    expect(getRushBuyCost(20, 10, "unit")).toBe(2 * 20 + Math.floor((20 * 20) / 20)); // 60
  });

  test("exposes terrain transforms and tech unlocks for M4 content", () => {
    expect(TERRAIN_TRANSFORMS.forest.clearResult).toBe("plains");
    expect(TERRAIN_TRANSFORMS.grassland.plantResult).toBe("forest");
    expect(TERRAIN_TRANSFORMS.hills.transformResult).toBe("plains");
    expect(TERRAIN_TRANSFORMS.mountains.transformResult).toBe("hills");

    expect(getTechUnlocks("railroad").extras).toContain("railroad");
    expect(getTechUnlocks("superconductors").extras).toContain("maglev");
    expect(getTechUnlocks("refrigeration").extras).toContain("farmland");
    expect(getTechUnlocks("radio").extras).toContain("airbase");
    expect(getTechUnlocks("radio").extras).toContain("buoy");
    expect(getTechUnlocks("flight").units).toContain("fighter");
    expect(getTechUnlocks("steam_engine").buildings).toContain("ironworks");
  });
});
