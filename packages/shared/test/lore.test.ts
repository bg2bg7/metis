import { describe, expect, test } from "bun:test";
import {
  BUILDING_LORE,
  BUILDINGS,
  CIVILOPEDIA_CATEGORIES,
  GOVERNMENT_LORE,
  GOVERNMENTS,
  getLoreEntry,
  LEADER_LORE,
  LEADERS,
  listCivilopediaItems,
  NATION_LORE,
  NATIONS,
  searchCivilopedia,
  TECH_LORE,
  TECHS,
  TERRAIN_LORE,
  TERRAINS,
  TRAIT_LORE,
  TRAITS,
  UNIT_LORE,
  UNIT_TYPES,
} from "../src/index";

describe("Milestone 14 — Structured Lore & Civilopedia Index (@metis/shared)", () => {
  test("provides 100% lore coverage across all 284 ruleset entities with non-empty tagline and history", () => {
    const checks: Array<{
      name: string;
      expectedCount: number;
      rulesetKeys: string[];
      loreRecord: Record<string, { tagline: string; history: string; tip?: string }>;
    }> = [
      { name: "Techs", expectedCount: 87, rulesetKeys: Object.keys(TECHS), loreRecord: TECH_LORE },
      {
        name: "Buildings & Wonders",
        expectedCount: 54,
        rulesetKeys: Object.keys(BUILDINGS),
        loreRecord: BUILDING_LORE,
      },
      { name: "Units", expectedCount: 61, rulesetKeys: Object.keys(UNIT_TYPES), loreRecord: UNIT_LORE },
      { name: "Nations", expectedCount: 20, rulesetKeys: Object.keys(NATIONS), loreRecord: NATION_LORE },
      { name: "Leaders", expectedCount: 40, rulesetKeys: Object.keys(LEADERS), loreRecord: LEADER_LORE },
      { name: "Traits", expectedCount: 8, rulesetKeys: Object.keys(TRAITS), loreRecord: TRAIT_LORE },
      { name: "Terrains", expectedCount: 14, rulesetKeys: Object.keys(TERRAINS), loreRecord: TERRAIN_LORE },
      { name: "Governments", expectedCount: 9, rulesetKeys: Object.keys(GOVERNMENTS), loreRecord: GOVERNMENT_LORE },
    ];

    let total = 0;
    for (const c of checks) {
      expect(c.rulesetKeys.length).toBe(c.expectedCount);
      expect(Object.keys(c.loreRecord).length).toBe(c.expectedCount);
      for (const id of c.rulesetKeys) {
        const entry = c.loreRecord[id];
        expect(entry).toBeDefined();
        expect(entry!.tagline.trim().length).toBeGreaterThan(8);
        expect(entry!.history.trim().length).toBeGreaterThan(24);
      }
      total += c.expectedCount;
    }
    expect(total).toBe(293);
  });

  test("listCivilopediaItems and getLoreEntry cover all 8 categories", () => {
    expect(CIVILOPEDIA_CATEGORIES.length).toBe(8);
    let totalItems = 0;
    for (const cat of CIVILOPEDIA_CATEGORIES) {
      const items = listCivilopediaItems(cat.id);
      expect(items.length).toBeGreaterThan(0);
      for (const it of items) {
        const lore = getLoreEntry(it.category, it.id);
        expect(lore).not.toBeNull();
      }
      totalItems += items.length;
    }
    expect(totalItems).toBe(293);
    expect(getLoreEntry("techs", "nonexistent_tech")).toBeNull();
  });

  test("searchCivilopedia ranks exact/prefix matches ahead of lore matches and works cross-category", () => {
    const romeResults = searchCivilopedia("rome");
    expect(romeResults.length).toBeGreaterThan(0);
    expect(romeResults[0]!.category).toBe("nations");
    expect(romeResults[0]!.id).toBe("rome");

    // Cross-category search by lore/history keyword
    const legionResults = searchCivilopedia("legion");
    expect(legionResults.some((r) => r.category === "units" && r.id === "legion")).toBe(true);
    expect(legionResults.some((r) => r.category === "techs" && r.id === "iron_working")).toBe(true);

    // Category-scoped search
    const unitOnly = searchCivilopedia("iron", "units");
    expect(unitOnly.every((r) => r.category === "units")).toBe(true);

    // Empty query returns full category list
    expect(searchCivilopedia("", "governments").length).toBe(9);
  });
});
