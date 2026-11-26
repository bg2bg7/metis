/**
 * Hardcoded Freeciv 3.1/3.2 `civ2civ3` Ancient Era unit definitions.
 * Movement uses SINGLE_MOVE = 3 fragments (so roads cost 1/3 move).
 */

import type { TechId } from "./techs";

export const SINGLE_MOVE = 3;
export const MAX_TRADE_ROUTES_PER_CITY = 2;
export const CEASE_FIRE_TURNS = 16;
export const ARMISTICE_TURNS = 5;

export type UnitTypeId =
  | "settlers"
  | "workers"
  | "explorer"
  | "warriors"
  | "phalanx"
  | "archers"
  | "horsemen"
  | "chariot"
  | "catapult"
  | "trireme"
  | "caravan"
  | "freight";

export type UnitClass = "land" | "sea";

export interface UnitTypeDef {
  readonly id: UnitTypeId;
  readonly name: string;
  readonly unitClass: UnitClass;
  readonly techReq: TechId | null;
  readonly obsoleteBy: UnitTypeId | null;
  readonly buildCost: number;
  /** Population deducted from city on completion (Settlers = 2 in civ2civ3). */
  readonly popCost: number;
  readonly attack: number;
  readonly defense: number;
  readonly hitpoints: number;
  readonly firepower: number;
  /** Whole moves per turn (multiplied by SINGLE_MOVE for fragments). */
  readonly moveRate: number;
  /** Vision radius in hex rings. */
  readonly visionRadius: number;
  readonly cargoCapacity: number;
  readonly canFoundCity: boolean;
  readonly canWorkTiles: boolean;
  /** civ2civ3 bombard: damages defenders down to min_hp=1 without risking attacker. */
  readonly bombardRate: number;
  readonly igTer: boolean;
  readonly noCityCapture: boolean;
  /** Upkeep in shields (before government free upkeep). */
  readonly shieldUpkeep: number;
  /** Upkeep in food (Settlers = 1 in civ2civ3). */
  readonly foodUpkeep: number;
  /** Caravan / Freight can establish inter-city trade routes. */
  readonly canEstablishTradeRoute?: boolean;
  /** Explorer (and later Diplomat/Spy) can establish embassies at foreign cities. */
  readonly canEstablishEmbassy?: boolean;
}

export const UNIT_TYPES: Record<UnitTypeId, UnitTypeDef> = {
  settlers: {
    id: "settlers",
    name: "Settlers",
    unitClass: "land",
    techReq: null,
    obsoleteBy: null,
    buildCost: 30,
    popCost: 2,
    attack: 0,
    defense: 1,
    hitpoints: 20,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: true,
    canWorkTiles: true,
    bombardRate: 0,
    igTer: false,
    noCityCapture: true,
    shieldUpkeep: 0,
    foodUpkeep: 1,
  },
  workers: {
    id: "workers",
    name: "Workers",
    unitClass: "land",
    techReq: null,
    obsoleteBy: null,
    buildCost: 20,
    popCost: 0,
    attack: 0,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: true,
    bombardRate: 0,
    igTer: false,
    noCityCapture: true,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  explorer: {
    id: "explorer",
    name: "Explorer",
    unitClass: "land",
    techReq: "map_making",
    obsoleteBy: null,
    buildCost: 20,
    popCost: 0,
    attack: 0,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: true,
    noCityCapture: true,
    shieldUpkeep: 0,
    foodUpkeep: 0,
    canEstablishEmbassy: true,
  },
  warriors: {
    id: "warriors",
    name: "Warriors",
    unitClass: "land",
    techReq: null,
    obsoleteBy: null,
    buildCost: 10,
    popCost: 0,
    attack: 1,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: false,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  phalanx: {
    id: "phalanx",
    name: "Phalanx",
    unitClass: "land",
    techReq: "bronze_working",
    obsoleteBy: null,
    buildCost: 20,
    popCost: 0,
    attack: 1,
    defense: 2,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: false,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  archers: {
    id: "archers",
    name: "Archers",
    unitClass: "land",
    techReq: "warrior_code",
    obsoleteBy: null,
    buildCost: 20,
    popCost: 0,
    attack: 3,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: false,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  horsemen: {
    id: "horsemen",
    name: "Horsemen",
    unitClass: "land",
    techReq: "horseback_riding",
    obsoleteBy: null,
    buildCost: 20,
    popCost: 0,
    attack: 2,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 2,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: false,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  chariot: {
    id: "chariot",
    name: "Chariot",
    unitClass: "land",
    techReq: "the_wheel",
    obsoleteBy: null,
    buildCost: 30,
    popCost: 0,
    attack: 4,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 2,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: false,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  catapult: {
    id: "catapult",
    name: "Catapult",
    unitClass: "land",
    techReq: "mathematics",
    obsoleteBy: null,
    buildCost: 30,
    popCost: 0,
    attack: 5,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 2,
    igTer: false,
    noCityCapture: true,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  trireme: {
    id: "trireme",
    name: "Trireme",
    unitClass: "sea",
    techReq: "map_making",
    obsoleteBy: null,
    buildCost: 30,
    popCost: 0,
    attack: 1,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 3,
    visionRadius: 2,
    cargoCapacity: 2,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: true,
    shieldUpkeep: 1,
    foodUpkeep: 0,
  },
  caravan: {
    id: "caravan",
    name: "Caravan",
    unitClass: "land",
    techReq: "trade",
    obsoleteBy: "freight",
    buildCost: 50,
    popCost: 0,
    attack: 0,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 1,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: true,
    shieldUpkeep: 1,
    foodUpkeep: 0,
    canEstablishTradeRoute: true,
  },
  freight: {
    id: "freight",
    name: "Freight",
    unitClass: "land",
    techReq: "the_corporation",
    obsoleteBy: null,
    buildCost: 50,
    popCost: 0,
    attack: 0,
    defense: 1,
    hitpoints: 10,
    firepower: 1,
    moveRate: 2,
    visionRadius: 2,
    cargoCapacity: 0,
    canFoundCity: false,
    canWorkTiles: false,
    bombardRate: 0,
    igTer: false,
    noCityCapture: true,
    shieldUpkeep: 1,
    foodUpkeep: 0,
    canEstablishTradeRoute: true,
  },
};
