/**
 * Hardcoded Freeciv 3.2 `civ2civ3` terrain, resource, tile extra, and transformation tables.
 */

import type { TechId } from "./techs";

export type TerrainId =
  | "inaccessible"
  | "ocean"
  | "deep_ocean"
  | "lake"
  | "grassland"
  | "plains"
  | "desert"
  | "hills"
  | "mountains"
  | "forest"
  | "jungle"
  | "swamp"
  | "tundra"
  | "glacier";

export type ResourceId =
  | "wheat"
  | "pheasant"
  | "gold"
  | "iron"
  | "coal"
  | "fish"
  | "whales"
  | "silk"
  | "oasis"
  | "gems"
  | "game"
  | "furs"
  | "fruit"
  | "buffalo"
  | "peat"
  | "bonus"
  | "icy_ivory"
  | "spice"
  | "wine"
  | "oil";

export type TileExtraId =
  | "road"
  | "railroad"
  | "maglev"
  | "irrigation"
  | "farmland"
  | "mine"
  | "river"
  | "fortress"
  | "airbase"
  | "buoy"
  | "pollution"
  | "fallout"
  | "barb_camp";

export const FORTRESS_TECH_REQ: TechId = "construction";
export const FORTRESS_BUILD_TURNS = 3;
export const FORTRESS_DEFENSE_BONUS_PCT = 50;
export const FORTRESS_HEAL_PCT = 25;
export const FORTRESS_BORDER_RADIUS = 1;

export interface TileExtraDef {
  readonly id: TileExtraId;
  readonly name: string;
  readonly techReq: TechId | null;
  readonly buildTurns: number;
  readonly defenseBonusPct: number;
  readonly requiresExtra?: TileExtraId;
  readonly waterOnly?: boolean;
  readonly landOnly?: boolean;
}

export const TILE_EXTRAS: Record<TileExtraId, TileExtraDef> = {
  road: {
    id: "road",
    name: "Road",
    techReq: null,
    buildTurns: 2,
    defenseBonusPct: 0,
    landOnly: true,
  },
  railroad: {
    id: "railroad",
    name: "Railroad",
    techReq: "railroad",
    buildTurns: 3,
    defenseBonusPct: 0,
    requiresExtra: "road",
    landOnly: true,
  },
  maglev: {
    id: "maglev",
    name: "Maglev",
    techReq: "superconductors",
    buildTurns: 3,
    defenseBonusPct: 0,
    requiresExtra: "railroad",
    landOnly: true,
  },
  irrigation: {
    id: "irrigation",
    name: "Irrigation",
    techReq: null,
    buildTurns: 5,
    defenseBonusPct: 0,
    landOnly: true,
  },
  farmland: {
    id: "farmland",
    name: "Farmland",
    techReq: "refrigeration",
    buildTurns: 5,
    defenseBonusPct: 0,
    requiresExtra: "irrigation",
    landOnly: true,
  },
  mine: {
    id: "mine",
    name: "Mine",
    techReq: null,
    buildTurns: 5,
    defenseBonusPct: 0,
    landOnly: true,
  },
  river: {
    id: "river",
    name: "River",
    techReq: null,
    buildTurns: 0,
    defenseBonusPct: 25,
    landOnly: true,
  },
  fortress: {
    id: "fortress",
    name: "Fortress",
    techReq: "construction",
    buildTurns: 3,
    defenseBonusPct: 50,
    landOnly: true,
  },
  airbase: {
    id: "airbase",
    name: "Airbase",
    techReq: "radio",
    buildTurns: 3,
    defenseBonusPct: 50,
    landOnly: true,
  },
  buoy: {
    id: "buoy",
    name: "Buoy",
    techReq: "radio",
    buildTurns: 3,
    defenseBonusPct: 0,
    waterOnly: true,
  },
  pollution: {
    id: "pollution",
    name: "Pollution",
    techReq: null,
    buildTurns: 3,
    defenseBonusPct: 0,
  },
  fallout: {
    id: "fallout",
    name: "Fallout",
    techReq: null,
    buildTurns: 3,
    defenseBonusPct: 0,
  },
  barb_camp: {
    id: "barb_camp",
    name: "Barbarian Camp",
    techReq: null,
    buildTurns: 0,
    defenseBonusPct: 25,
    landOnly: true,
  },
};

export interface ClimateTransformSpec {
  readonly warmerWetter: TerrainId | null;
  readonly warmerDrier: TerrainId | null;
  readonly coolerWetter: TerrainId | null;
  readonly coolerDrier: TerrainId | null;
}

/**
 * Exact Freeciv 3.2 `civ2civ3` Global Warming (`warmer_*`) and Nuclear Winter (`cooler_*`)
 * terrain degradation tables from `/usr/share/freeciv/civ2civ3/terrain.ruleset`.
 */
export const CLIMATE_TRANSFORMS: Record<TerrainId, ClimateTransformSpec> = {
  inaccessible: { warmerWetter: null, warmerDrier: null, coolerWetter: null, coolerDrier: null },
  ocean: { warmerWetter: null, warmerDrier: null, coolerWetter: "glacier", coolerDrier: null },
  deep_ocean: { warmerWetter: null, warmerDrier: null, coolerWetter: null, coolerDrier: null },
  lake: { warmerWetter: "swamp", warmerDrier: null, coolerWetter: "glacier", coolerDrier: null },
  grassland: { warmerWetter: "swamp", warmerDrier: "swamp", coolerWetter: "swamp", coolerDrier: "tundra" },
  plains: { warmerWetter: "swamp", warmerDrier: "desert", coolerWetter: "desert", coolerDrier: "desert" },
  desert: { warmerWetter: "swamp", warmerDrier: null, coolerWetter: "tundra", coolerDrier: "tundra" },
  hills: { warmerWetter: null, warmerDrier: null, coolerWetter: null, coolerDrier: null },
  mountains: { warmerWetter: null, warmerDrier: null, coolerWetter: null, coolerDrier: null },
  forest: { warmerWetter: "jungle", warmerDrier: null, coolerWetter: null, coolerDrier: null },
  jungle: { warmerWetter: null, warmerDrier: null, coolerWetter: null, coolerDrier: "forest" },
  swamp: { warmerWetter: "desert", warmerDrier: null, coolerWetter: "tundra", coolerDrier: "desert" },
  tundra: { warmerWetter: "swamp", warmerDrier: "swamp", coolerWetter: "glacier", coolerDrier: "desert" },
  glacier: { warmerWetter: "lake", warmerDrier: "tundra", coolerWetter: null, coolerDrier: null },
};

export interface TerrainTransformSpec {
  /** Worker/Engineer clear terrain (e.g. clear forest -> plains, jungle -> grassland, swamp -> grassland). */
  readonly clearResult: TerrainId | null;
  readonly clearTurns: number;
  /** Worker/Engineer plant forest (e.g. plains/grassland/tundra -> forest). */
  readonly plantResult: TerrainId | null;
  readonly plantTurns: number;
  /** Engineer-only terrain transform (civ2civ3 transform_result / transform_time). */
  readonly transformResult: TerrainId | null;
  readonly transformTurns: number;
}

export const TERRAIN_TRANSFORMS: Record<TerrainId, TerrainTransformSpec> = {
  inaccessible: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: null,
    transformTurns: 0,
  },
  ocean: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: "grassland",
    transformTurns: 36,
  },
  deep_ocean: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: null,
    transformTurns: 0,
  },
  lake: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: "grassland",
    transformTurns: 36,
  },
  grassland: {
    clearResult: null,
    clearTurns: 0,
    plantResult: "forest",
    plantTurns: 15,
    transformResult: "lake",
    transformTurns: 36,
  },
  plains: {
    clearResult: null,
    clearTurns: 0,
    plantResult: "forest",
    plantTurns: 15,
    transformResult: "lake",
    transformTurns: 36,
  },
  desert: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: "plains",
    transformTurns: 24,
  },
  hills: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: "plains",
    transformTurns: 24,
  },
  mountains: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: "hills",
    transformTurns: 36,
  },
  forest: {
    clearResult: "plains",
    clearTurns: 5,
    plantResult: null,
    plantTurns: 0,
    transformResult: "hills",
    transformTurns: 24,
  },
  jungle: {
    clearResult: "grassland",
    clearTurns: 15,
    plantResult: null,
    plantTurns: 0,
    transformResult: "forest",
    transformTurns: 24,
  },
  swamp: {
    clearResult: "grassland",
    clearTurns: 15,
    plantResult: null,
    plantTurns: 0,
    transformResult: "grassland",
    transformTurns: 24,
  },
  tundra: {
    clearResult: null,
    clearTurns: 0,
    plantResult: "forest",
    plantTurns: 15,
    transformResult: "plains",
    transformTurns: 24,
  },
  glacier: {
    clearResult: null,
    clearTurns: 0,
    plantResult: null,
    plantTurns: 0,
    transformResult: "lake",
    transformTurns: 24,
  },
};

export type SpecialistId = "entertainer" | "taxman" | "scientist";

export interface SpecialistDef {
  readonly id: SpecialistId;
  readonly name: string;
  readonly shortName: string;
  readonly luxuryBonus: number;
  readonly goldBonus: number;
  readonly scienceBonus: number;
}

export const SPECIALISTS: Record<SpecialistId, SpecialistDef> = {
  entertainer: {
    id: "entertainer",
    name: "Entertainer",
    shortName: "E",
    luxuryBonus: 2,
    goldBonus: 0,
    scienceBonus: 0,
  },
  taxman: {
    id: "taxman",
    name: "Taxman",
    shortName: "T",
    luxuryBonus: 0,
    goldBonus: 2,
    scienceBonus: 0,
  },
  scientist: {
    id: "scientist",
    name: "Scientist",
    shortName: "S",
    luxuryBonus: 0,
    goldBonus: 0,
    scienceBonus: 2,
  },
};

export interface YieldTriplet {
  readonly food: number;
  readonly shields: number;
  readonly trade: number;
}

export interface TerrainDef {
  readonly id: TerrainId;
  readonly name: string;
  readonly isWater: boolean;
  readonly isDeepWater: boolean;
  readonly isImpassable?: boolean;
  readonly canFoundCity: boolean;
  readonly baseYield: YieldTriplet;
  /** Movement cost in whole moves (multiplied by SINGLE_MOVE = 3). */
  readonly moveCost: number;
  /** Defense bonus percentage (e.g. 50 means +50% defense). */
  readonly defenseBonusPct: number;
  readonly roadTradeBonus: number;
  readonly irrigationFoodBonus: number;
  readonly miningShieldBonus: number;
  readonly canIrrigate: boolean;
  readonly canMine: boolean;
  readonly irrigationTurns: number;
  readonly miningTurns: number;
  readonly roadTurns: number;
}

export const TERRAINS: Record<TerrainId, TerrainDef> = {
  inaccessible: {
    id: "inaccessible",
    name: "Inaccessible",
    isWater: false,
    isDeepWater: false,
    isImpassable: true,
    canFoundCity: false,
    baseYield: { food: 0, shields: 0, trade: 0 },
    moveCost: 0,
    defenseBonusPct: 0,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 0,
  },
  ocean: {
    id: "ocean",
    name: "Ocean",
    isWater: true,
    isDeepWater: false,
    canFoundCity: false,
    baseYield: { food: 1, shields: 0, trade: 2 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 0,
  },
  deep_ocean: {
    id: "deep_ocean",
    name: "Deep Ocean",
    isWater: true,
    isDeepWater: true,
    canFoundCity: false,
    baseYield: { food: 1, shields: 0, trade: 2 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 0,
  },
  lake: {
    id: "lake",
    name: "Lake",
    isWater: true,
    isDeepWater: false,
    canFoundCity: false,
    baseYield: { food: 2, shields: 0, trade: 2 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 0,
  },
  grassland: {
    id: "grassland",
    name: "Grassland",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 2, shields: 0, trade: 0 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 1,
    irrigationFoodBonus: 1,
    miningShieldBonus: 0,
    canIrrigate: true,
    canMine: false,
    irrigationTurns: 5,
    miningTurns: 0,
    roadTurns: 2,
  },
  plains: {
    id: "plains",
    name: "Plains",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 1, shields: 1, trade: 0 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 1,
    irrigationFoodBonus: 1,
    miningShieldBonus: 0,
    canIrrigate: true,
    canMine: false,
    irrigationTurns: 5,
    miningTurns: 0,
    roadTurns: 2,
  },
  desert: {
    id: "desert",
    name: "Desert",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 0, shields: 1, trade: 0 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 1,
    irrigationFoodBonus: 1,
    miningShieldBonus: 1,
    canIrrigate: true,
    canMine: true,
    irrigationTurns: 5,
    miningTurns: 5,
    roadTurns: 2,
  },
  hills: {
    id: "hills",
    name: "Hills",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 1, shields: 1, trade: 0 },
    moveCost: 2,
    defenseBonusPct: 50,
    roadTradeBonus: 0,
    irrigationFoodBonus: 1,
    miningShieldBonus: 2,
    canIrrigate: true,
    canMine: true,
    irrigationTurns: 10,
    miningTurns: 10,
    roadTurns: 4,
  },
  mountains: {
    id: "mountains",
    name: "Mountains",
    isWater: false,
    isDeepWater: false,
    canFoundCity: false,
    baseYield: { food: 0, shields: 1, trade: 0 },
    moveCost: 3,
    defenseBonusPct: 100,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 2,
    canIrrigate: false,
    canMine: true,
    irrigationTurns: 0,
    miningTurns: 10,
    roadTurns: 6,
  },
  forest: {
    id: "forest",
    name: "Forest",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 1, shields: 2, trade: 0 },
    moveCost: 2,
    defenseBonusPct: 25,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 4,
  },
  jungle: {
    id: "jungle",
    name: "Jungle",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 1, shields: 1, trade: 0 },
    moveCost: 2,
    defenseBonusPct: 25,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 4,
  },
  swamp: {
    id: "swamp",
    name: "Swamp",
    isWater: false,
    isDeepWater: false,
    canFoundCity: false,
    baseYield: { food: 1, shields: 0, trade: 0 },
    moveCost: 2,
    defenseBonusPct: 25,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 0,
    canIrrigate: false,
    canMine: false,
    irrigationTurns: 0,
    miningTurns: 0,
    roadTurns: 4,
  },
  tundra: {
    id: "tundra",
    name: "Tundra",
    isWater: false,
    isDeepWater: false,
    canFoundCity: true,
    baseYield: { food: 1, shields: 0, trade: 0 },
    moveCost: 1,
    defenseBonusPct: 0,
    roadTradeBonus: 0,
    irrigationFoodBonus: 1,
    miningShieldBonus: 0,
    canIrrigate: true,
    canMine: false,
    irrigationTurns: 5,
    miningTurns: 0,
    roadTurns: 2,
  },
  glacier: {
    id: "glacier",
    name: "Glacier",
    isWater: false,
    isDeepWater: false,
    canFoundCity: false,
    baseYield: { food: 0, shields: 0, trade: 0 },
    moveCost: 2,
    defenseBonusPct: 0,
    roadTradeBonus: 0,
    irrigationFoodBonus: 0,
    miningShieldBonus: 1,
    canIrrigate: false,
    canMine: true,
    irrigationTurns: 0,
    miningTurns: 10,
    roadTurns: 4,
  },
};

export interface ResourceDef {
  readonly id: ResourceId;
  readonly name: string;
  readonly bonus: YieldTriplet;
  readonly terrains: readonly TerrainId[];
}

export const RESOURCES: Record<ResourceId, ResourceDef> = {
  wheat: { id: "wheat", name: "Wheat", bonus: { food: 2, shields: 0, trade: 0 }, terrains: ["plains"] },
  pheasant: { id: "pheasant", name: "Pheasant", bonus: { food: 2, shields: 0, trade: 0 }, terrains: ["forest"] },
  silk: { id: "silk", name: "Silk", bonus: { food: 0, shields: 0, trade: 3 }, terrains: ["forest"] },
  coal: { id: "coal", name: "Coal", bonus: { food: 0, shields: 2, trade: 0 }, terrains: ["hills"] },
  iron: { id: "iron", name: "Iron", bonus: { food: 0, shields: 3, trade: 0 }, terrains: ["mountains"] },
  gold: { id: "gold", name: "Gold", bonus: { food: 0, shields: 0, trade: 6 }, terrains: ["mountains"] },
  oasis: { id: "oasis", name: "Oasis", bonus: { food: 3, shields: 0, trade: 0 }, terrains: ["desert"] },
  gems: { id: "gems", name: "Gems", bonus: { food: 0, shields: 0, trade: 4 }, terrains: ["jungle"] },
  fish: { id: "fish", name: "Fish", bonus: { food: 2, shields: 0, trade: 0 }, terrains: ["ocean", "lake"] },
  whales: { id: "whales", name: "Whales", bonus: { food: 1, shields: 1, trade: 0 }, terrains: ["ocean"] },
  game: { id: "game", name: "Game", bonus: { food: 2, shields: 1, trade: 0 }, terrains: ["tundra"] },
  furs: { id: "furs", name: "Furs", bonus: { food: 1, shields: 0, trade: 3 }, terrains: ["tundra"] },
  fruit: { id: "fruit", name: "Fruit", bonus: { food: 3, shields: 0, trade: 1 }, terrains: ["jungle"] },
  buffalo: { id: "buffalo", name: "Buffalo", bonus: { food: 0, shields: 2, trade: 0 }, terrains: ["plains"] },
  peat: { id: "peat", name: "Peat", bonus: { food: 0, shields: 4, trade: 0 }, terrains: ["swamp"] },
  bonus: { id: "bonus", name: "Resources", bonus: { food: 0, shields: 1, trade: 0 }, terrains: ["grassland"] },
  icy_ivory: { id: "icy_ivory", name: "Ivory", bonus: { food: 1, shields: 1, trade: 4 }, terrains: ["glacier"] },
  spice: { id: "spice", name: "Spice", bonus: { food: 1, shields: 0, trade: 4 }, terrains: ["swamp"] },
  wine: { id: "wine", name: "Wine", bonus: { food: 0, shields: 0, trade: 4 }, terrains: ["hills"] },
  oil: { id: "oil", name: "Oil", bonus: { food: 0, shields: 3, trade: 0 }, terrains: ["desert", "glacier"] },
};
