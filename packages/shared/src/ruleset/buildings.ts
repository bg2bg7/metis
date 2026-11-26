/**
 * Hardcoded Freeciv 3.2 `civ2civ3` city improvements (Ancient Era + Courthouse for Milestone 3A).
 * Exact values verified against `/usr/share/freeciv/civ2civ3/buildings.ruleset` & `effects.ruleset`.
 */

import type { TechId } from "./techs";

export type BuildingId =
  | "palace"
  | "granary"
  | "barracks"
  | "city_walls"
  | "library"
  | "marketplace"
  | "temple"
  | "courthouse";

export interface BuildingDef {
  readonly id: BuildingId;
  readonly name: string;
  readonly techReq: TechId | null;
  readonly buildCost: number;
  readonly upkeep: number;
  readonly isSmallWonder: boolean;
  /** Food retention percentage on growth (Granary = 50). */
  readonly growthFoodPct: number;
  /** Land defense bonus percentage (City Walls = 100 in civ2civ3, i.e. 2x). */
  readonly landDefenseBonusPct: number;
  readonly scienceBonusPct: number;
  readonly goldBonusPct: number;
  readonly luxuryBonusPct: number;
  readonly contentCitizens: number;
  readonly producesVeteranLand: boolean;
  /** Shield waste reduction percentage (Palace = 50, Courthouse = 50). */
  readonly wasteReductionPct: number;
  /** Trade corruption reduction percentage (Palace = 50, Courthouse = 50). */
  readonly corruptionReductionPct: number;
  /** Culture (History) accumulated per turn (Palace = 1, Temple = 1, Library = 1). */
  readonly culturePerTurn: number;
}

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  palace: {
    id: "palace",
    name: "Palace",
    techReq: "masonry",
    buildCost: 70,
    upkeep: 0,
    isSmallWonder: true,
    growthFoodPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 0,
    producesVeteranLand: false,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    culturePerTurn: 1,
  },
  granary: {
    id: "granary",
    name: "Granary",
    techReq: "pottery",
    buildCost: 40,
    upkeep: 1,
    isSmallWonder: false,
    growthFoodPct: 50,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 0,
    producesVeteranLand: false,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 0,
  },
  barracks: {
    id: "barracks",
    name: "Barracks",
    techReq: null,
    buildCost: 30,
    upkeep: 1,
    isSmallWonder: false,
    growthFoodPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 0,
    producesVeteranLand: true,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 0,
  },
  city_walls: {
    id: "city_walls",
    name: "City Walls",
    techReq: "masonry",
    buildCost: 60,
    upkeep: 0,
    isSmallWonder: false,
    growthFoodPct: 0,
    landDefenseBonusPct: 100,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 0,
    producesVeteranLand: false,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 0,
  },
  library: {
    id: "library",
    name: "Library",
    techReq: "writing",
    buildCost: 60,
    upkeep: 1,
    isSmallWonder: false,
    growthFoodPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 50,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 0,
    producesVeteranLand: false,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 1,
  },
  marketplace: {
    id: "marketplace",
    name: "Marketplace",
    techReq: "currency",
    buildCost: 60,
    upkeep: 0,
    isSmallWonder: false,
    growthFoodPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 50,
    luxuryBonusPct: 50,
    contentCitizens: 0,
    producesVeteranLand: false,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 0,
  },
  temple: {
    id: "temple",
    name: "Temple",
    techReq: "ceremonial_burial",
    buildCost: 30,
    upkeep: 1,
    isSmallWonder: false,
    growthFoodPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 1,
    producesVeteranLand: false,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 1,
  },
  courthouse: {
    id: "courthouse",
    name: "Courthouse",
    techReq: "code_of_laws",
    buildCost: 60,
    upkeep: 1,
    isSmallWonder: false,
    growthFoodPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 1,
    producesVeteranLand: false,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    culturePerTurn: 0,
  },
};
