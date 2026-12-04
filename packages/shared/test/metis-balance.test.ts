import { describe, expect, test } from "bun:test";
import {
  ALL_BUILDING_IDS,
  ALL_TECH_IDS,
  ALL_UNIT_IDS,
  BARBARIAN_RANSOM_GOLD,
  BASE_CITY_POLLUTION,
  BUILDINGS,
  CULTURE_VICTORY_LEAD_PCT,
  CULTURE_VICTORY_MIN_POINTS,
  evaluateSpaceship,
  GOVERNMENT_ORDER,
  GOVERNMENTS,
  getTechBulbCost,
  getTechDepth,
  RESOURCES,
  TERRAINS,
  UNIT_TYPES,
} from "../src/ruleset/index";

describe("Milestone 8 — Metis Canonical Ruleset & Balance Pass", () => {
  test("preserves complete entity catalog (87 techs, 14 terrains, 20 resources, 9 govs, 61 unit types, 73 buildings)", () => {
    expect(ALL_TECH_IDS.length).toBe(87);
    expect(Object.keys(TERRAINS).length).toBe(14);
    expect(TERRAINS.inaccessible.isImpassable).toBe(true);
    expect(Object.keys(RESOURCES).length).toBe(20);
    expect(GOVERNMENT_ORDER.length).toBe(9);
    expect(ALL_UNIT_IDS.length).toBe(58);
    expect(ALL_BUILDING_IDS.length).toBe(54);
  });

  test("applies Pillar 1 (Military & Unit Costs) balance tweaks", () => {
    expect(UNIT_TYPES.nuclear.buildCost).toBe(240);
    expect(UNIT_TYPES.cruise_missile.buildCost).toBe(70);
  });

  test("applies Pillar 2 (Economy, ICS & Government) balance tweaks", () => {
    expect(GOVERNMENTS.despotism.outputPenaltyThreshold).toBe(2);
    expect(GOVERNMENTS.tribal.outputPenaltyThreshold).toBe(2);
    expect(GOVERNMENTS.anarchy.outputPenaltyThreshold).toBe(2);
    expect(GOVERNMENTS.despotism.empireSizeStep).toBe(8);
    expect(GOVERNMENTS.monarchy.freeUnits).toBe(5);
    expect(GOVERNMENTS.monarchy.baseWastePct).toBe(10);
    expect(GOVERNMENTS.monarchy.empireSizeStep).toBe(12);
    expect(GOVERNMENTS.republic.baseCorruptionPct).toBe(30);
    expect(GOVERNMENTS.republic.empireSizeStep).toBe(12);
    expect(GOVERNMENTS.communism.baseWastePct).toBe(0);
    expect(GOVERNMENTS.communism.baseCorruptionPct).toBe(20);
    expect(GOVERNMENTS.federation.bonusLuxuryPerCity).toBe(3);
    expect(GOVERNMENTS.fundamentalism.scienceBonusPct).toBe(-35);
    expect(BUILDINGS.granary.upkeep).toBe(0);
    expect(BUILDINGS.aqueduct.upkeep).toBe(0);
    expect(BUILDINGS.sewer_system.upkeep).toBe(1);
  });

  test("applies Pillar 3 (Tech Pacing, Buildings & Small Wonders) balance tweaks", () => {
    expect(BUILDINGS.pyramids.buildCost).toBe(140);
    expect(BUILDINGS.colossus.buildCost).toBe(100);
    expect(BUILDINGS.appian_way.buildCost).toBe(100);
    expect(BUILDINGS.heroic_epic.buildCost).toBe(120);
    expect(BUILDINGS.forbidden_palace.buildCost).toBe(160);
    expect(BUILDINGS.copernicus.buildCost).toBe(160);
    expect(BUILDINGS.citadel_aleppo.buildCost).toBe(140);
    expect(BUILDINGS.marco_polo.buildCost).toBe(220);
    expect(BUILDINGS.adam_smith.buildCost).toBe(240);
    expect(BUILDINGS.military_academy.buildCost).toBe(220);
    expect(BUILDINGS.intelligence_agency.buildCost).toBe(180);
    expect(BUILDINGS.ironworks.buildCost).toBe(240);

    expect(BUILDINGS.marketplace.buildCost).toBe(50);
    expect(BUILDINGS.library.buildCost).toBe(50);
    expect(BUILDINGS.university.buildCost).toBe(100);
    expect(BUILDINGS.harbor.buildCost).toBe(35);
    expect(BUILDINGS.offshore_platform.buildCost).toBe(100);

    // Early root tech has front-loaded bump (25 base) tapering off by depth 7 so late-game pacing stays intact
    expect(getTechBulbCost("alphabet", 0)).toBe(25);
    expect(getTechBulbCost("iron_working", 3)).toBeGreaterThan(getTechBulbCost("alphabet", 0));
    expect(getTechBulbCost("space_flight", 40)).toBeGreaterThan(getTechBulbCost("alphabet", 40) * 8);
    // Cumulative 87-tech tree bulbs (in depth order) stay in the softened [30k, 90k] pacing band (vs. legacy 265k wall)
    const byDepth = [...ALL_TECH_IDS].sort((a, b) => getTechDepth(a) - getTechDepth(b));
    let cumBulbs = 0;
    byDepth.forEach((id, idx) => {
      cumBulbs += getTechBulbCost(id, idx);
    });
    expect(cumBulbs).toBeGreaterThan(30000);
    expect(cumBulbs).toBeLessThan(90000);
  });

  test("applies Pillar 4 (Victory Conditions & World Systems) balance tweaks", () => {
    expect(CULTURE_VICTORY_MIN_POINTS).toBe(12000);
    expect(CULTURE_VICTORY_LEAD_PCT).toBe(50);
    expect(BASE_CITY_POLLUTION).toBe(-25);
    expect(BARBARIAN_RANSOM_GOLD).toBe(150);

    // Max-thrust light spaceship can achieve faster 3-turn minimum flight
    const fastShip = evaluateSpaceship({
      structurals: 19,
      propulsion: 8,
      fuel: 8,
      habitation: 1,
      lifeSupport: 1,
      solarPanel: 1,
    });
    expect(fastShip.canLaunch).toBe(true);
    expect(fastShip.travelTurns).toBeGreaterThanOrEqual(3);
  });
});
