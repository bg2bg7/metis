import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import {
  ALL_BUILDING_IDS,
  ALL_TECH_IDS,
  ALL_UNIT_IDS,
  BUILDINGS,
  GOVERNMENT_ORDER,
  RESOURCES,
  TECHS,
  TERRAINS,
  UNIT_TYPES,
  type BuildingId,
  type ResourceId,
  type TerrainId,
  type UnitTypeId,
} from "../src/ruleset/index";

const FREECIV_DIR = "/usr/share/freeciv/civ2civ3";
const HAS_FREECIV = existsSync(FREECIV_DIR);

function parseSections(filePath: string, prefix: string): Map<string, Record<string, string>> {
  const raw = readFileSync(filePath, "utf8");
  const sections = new Map<string, Record<string, string>>();
  let curName: string | null = null;
  let curFields: Record<string, string> = {};

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/;.*$/, "").trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([a-z0-9_]+)\]$/i);
    if (secMatch) {
      if (curName) sections.set(curName, curFields);
      const name = secMatch[1]!;
      curName = name.startsWith(prefix) ? name.slice(prefix.length) : null;
      curFields = {};
      continue;
    }
    if (!curName) continue;
    const kv = line.match(/^([a-z0-9_]+)\s*=\s*(.+)$/i);
    if (kv) {
      curFields[kv[1]!] = kv[2]!.trim();
    }
  }
  if (curName) sections.set(curName, curFields);
  return sections;
}

function num(fields: Record<string, string>, key: string, fallback = 0): number {
  const v = fields[key];
  if (v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

describe("Freeciv 3.2 civ2civ3 baseline parity audit", () => {
  test("exact entity counts: 87 techs, 14 terrains, 20 resources, 9 governments, 57 units, 73 buildings", () => {
    expect(ALL_TECH_IDS.length).toBe(87);
    expect(Object.keys(TERRAINS).length).toBe(14);
    expect(Object.keys(RESOURCES).length).toBe(20);
    expect(GOVERNMENT_ORDER.length).toBe(9);
    expect(ALL_UNIT_IDS.length).toBe(57);
    expect(ALL_BUILDING_IDS.length).toBe(73);
  });

  test("matches /usr/share/freeciv/civ2civ3/*.ruleset tables", () => {
    if (!HAS_FREECIV) return;

    // 1. Technologies (87)
    const fcTechs = parseSections(`${FREECIV_DIR}/techs.ruleset`, "advance_");
    expect(fcTechs.size).toBe(87);
    for (const id of ALL_TECH_IDS) {
      expect(fcTechs.has(id)).toBe(true);
      expect(TECHS[id]).toBeDefined();
    }

    // 2. Terrains (14) — note Freeciv spells section `[terrain_inaccesible]` with one 's'
    const fcTerrains = parseSections(`${FREECIV_DIR}/terrain.ruleset`, "terrain_");
    expect(fcTerrains.size).toBe(14);
    for (const [fcKey, fields] of fcTerrains.entries()) {
      const id = (fcKey === "inaccesible" ? "inaccessible" : fcKey) as TerrainId;
      const t = TERRAINS[id];
      expect(t).toBeDefined();
      expect(t.baseYield.food).toBe(num(fields, "food"));
      expect(t.baseYield.shields).toBe(num(fields, "shield"));
      expect(t.baseYield.trade).toBe(num(fields, "trade"));
      expect(t.moveCost).toBe(num(fields, "movement_cost"));
      expect(t.defenseBonusPct).toBe(num(fields, "defense_bonus"));
    }

    // 3. Resources (20)
    const fcResources = parseSections(`${FREECIV_DIR}/terrain.ruleset`, "resource_");
    expect(fcResources.size).toBe(20);
    for (const [fcKey, fields] of fcResources.entries()) {
      const id = fcKey as ResourceId;
      const r = RESOURCES[id];
      expect(r).toBeDefined();
      expect(r.bonus.food).toBe(num(fields, "food"));
      expect(r.bonus.shields).toBe(num(fields, "shield"));
      expect(r.bonus.trade).toBe(num(fields, "trade"));
    }

    // 4. Governments (9)
    const fcGovs = parseSections(`${FREECIV_DIR}/governments.ruleset`, "government_");
    expect(fcGovs.size).toBe(9);
    for (const id of GOVERNMENT_ORDER) {
      expect(fcGovs.has(id)).toBe(true);
    }

    // 5. Units (57)
    const fcUnits = parseSections(`${FREECIV_DIR}/units.ruleset`, "unit_");
    expect(fcUnits.size).toBe(57);
    const unitKeyMap: Record<string, UnitTypeId> = {
      worker: "workers",
      awacs: "awacs",
    };
    for (const [fcKey, fields] of fcUnits.entries()) {
      const id = (unitKeyMap[fcKey] ?? fcKey) as UnitTypeId;
      const u = UNIT_TYPES[id];
      expect(u).toBeDefined();
      expect(u.buildCost).toBe(num(fields, "build_cost"));
      expect(u.attack).toBe(num(fields, "attack"));
      expect(u.defense).toBe(num(fields, "defense"));
      expect(u.hitpoints).toBe(num(fields, "hitpoints"));
      expect(u.firepower).toBe(num(fields, "firepower"));
      expect(u.moveRate).toBe(num(fields, "move_rate"));
    }

    // 6. Buildings & Wonders (73)
    const fcBuildings = parseSections(`${FREECIV_DIR}/buildings.ruleset`, "building_");
    expect(fcBuildings.size).toBe(73);
    for (const [fcKey, fields] of fcBuildings.entries()) {
      const id = fcKey as BuildingId;
      const b = BUILDINGS[id];
      expect(b).toBeDefined();
      expect(b.buildCost).toBe(num(fields, "build_cost"));
      expect(b.upkeep).toBe(num(fields, "upkeep"));
    }
  });
});
