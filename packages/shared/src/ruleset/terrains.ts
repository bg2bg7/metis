/**
 * Hardcoded Freeciv 3.1/3.2 `civ2civ3` terrain, resource, and tile extra tables.
 */

export type TerrainId =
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
  | "gems";

export type TileExtraId = "road" | "irrigation" | "mine" | "river" | "fortress";

export const FORTRESS_TECH_REQ = "construction" as const;
export const FORTRESS_BUILD_TURNS = 3;
export const FORTRESS_DEFENSE_BONUS_PCT = 50;
export const FORTRESS_HEAL_PCT = 25;
export const FORTRESS_BORDER_RADIUS = 1;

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
    // civ2civ3: Hills base is 1/1/0, defense +50%, mine +2 shields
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
    // civ2civ3: Mountains base 0/1/0, defense +100%, mine +2 shields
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
    // civ2civ3: Forest base 1/2/0, defense +25%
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
};
