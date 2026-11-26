/**
 * Hardcoded Freeciv 3.2 `civ2civ3` government definitions (all 9 governments).
 * Exact values verified against `/usr/share/freeciv/civ2civ3/governments.ruleset`,
 * `effects.ruleset`, and `README.civ2civ3`.
 */

import type { TechId } from "./techs";

export type GovernmentId =
  | "anarchy"
  | "tribal"
  | "despotism"
  | "monarchy"
  | "communism"
  | "fundamentalism"
  | "federation"
  | "republic"
  | "democracy";

export const GOVERNMENT_ORDER: readonly GovernmentId[] = [
  "anarchy",
  "tribal",
  "despotism",
  "monarchy",
  "communism",
  "fundamentalism",
  "federation",
  "republic",
  "democracy",
];

export type UnitUpkeepType = "shield" | "gold";

export interface GovernmentDef {
  readonly id: GovernmentId;
  readonly name: string;
  readonly techReq: TechId | null;
  /**
   * If non-null, any tile producing strictly more than this value of food,
   * shields, or trade suffers a -1 penalty (Anarchy/Tribal/Despotism = 2),
   * unless the city is celebrating or the player knows Railroad.
   */
  readonly outputPenaltyThreshold: number | null;
  /** Extra trade added to worked land tiles that already produce >= 1 trade (Republic/Democracy = 1). */
  readonly tileTradeBonus: number;
  /** If true, celebrating cities gain +1 trade on every worked tile producing >= 1 trade. */
  readonly celebrateTradeBonus: boolean;
  /** Whether non-food unit upkeep is paid in shields or gold. */
  readonly unitUpkeepType: UnitUpkeepType;
  /** Multiplier for unit upkeep (1 for ancient/shield govs, 2 for Fundamentalism/Federation/Democracy). */
  readonly unitUpkeepFactor: number;
  /** Free units per city (in units; multiplied by unitUpkeepFactor for free gold/shields). */
  readonly freeUnits: number;
  /** Free shield upkeep per city (0 when unitUpkeepType is "gold"). */
  readonly freeShieldUpkeep: number;
  /** Free gold upkeep per city (0 when unitUpkeepType is "shield"). */
  readonly freeGoldUpkeep: number;
  /** Base free food upkeep per city (4 in civ2civ3 +1 per city size above 4). */
  readonly freeFoodUpkeep: number;
  /** Unhappy citizens caused by each aggressively deployed military unit beyond freeAggressiveUnits. */
  readonly warUnhappyPerUnit: number;
  /** Number of aggressively deployed military units tolerated per city without war unhappiness. */
  readonly freeAggressiveUnits: number;
  /** Max military units per city providing martial law. */
  readonly martialLawMax: number;
  /** Unhappy citizens pacified per martial law unit (1 in Anarchy/Despotism/Monarchy, 2 in Communism). */
  readonly martialLawEach: number;
  /** Maximum percentage (0..100) for any single tax/luxury/science rate. */
  readonly maxRatePct: number;
  /** Number of cities before empire size unhappiness begins (0 = disabled, e.g. Anarchy). */
  readonly empireSizeBase: number;
  /** Additional cities per extra empire-size unhappy citizen. */
  readonly empireSizeStep: number;
  /** Base trade corruption percentage before distance. */
  readonly baseCorruptionPct: number;
  /** Trade corruption % per tile distance to capital AFTER The Corporation (0 for Communism/Federation). */
  readonly corruptionDistPctAfterCorp: number;
  /** Trade corruption % per tile distance to capital BEFORE The Corporation. */
  readonly corruptionDistPctBeforeCorp: number;
  /** Base shield waste percentage before distance. */
  readonly baseWastePct: number;
  /** Shield waste % per tile distance to capital AFTER Trade (0 for Communism/Federation). */
  readonly wasteDistPctAfterTrade: number;
  /** Shield waste % per tile distance to capital BEFORE Trade. */
  readonly wasteDistPctBeforeTrade: number;
  /** Buildings with upkeep <= this value have 0 upkeep (99 in Anarchy, 1 in Communism). */
  readonly buildingUpkeepFreeUpTo: number;
  /** Extra gold % in the Palace city (Despotism = 75, Monarchy = 50). */
  readonly palaceGoldBonusPct: number;
  /** Flat science multiplier modifier % (Fundamentalism = -50). */
  readonly scienceBonusPct: number;
  /** Extra content citizens per city (Tribal = 1). */
  readonly bonusContentCitizens: number;
  /** Extra luxury points per city (Federation = 2). */
  readonly bonusLuxuryPerCity: number;
  /** Extra % chance of land military units promoting to veteran after combat (Tribal = 50). */
  readonly landVeteranBonusPct: number;
  /** Fundamentalism: happiness buildings (Temple, Courthouse) pay 0 upkeep and produce Tithes gold. */
  readonly happinessToGold: boolean;
  /** Communism: cancels Mysticism's +1 content bonus to Temples. */
  readonly cancelsMysticism: boolean;
  /** Federation & Democracy: has a Senate that may block war declarations (used in Diplomacy). */
  readonly hasSenate: boolean;
  /** Consecutive turns of Civil Disorder in any city that trigger revolution into Anarchy (0 = never, 2 for Republic/Democracy). */
  readonly revolutionUnhappyTurns: number;
}

export const GOVERNMENTS: Record<GovernmentId, GovernmentDef> = {
  anarchy: {
    id: "anarchy",
    name: "Anarchy",
    techReq: null,
    outputPenaltyThreshold: 2,
    tileTradeBonus: 0,
    celebrateTradeBonus: false,
    unitUpkeepType: "shield",
    unitUpkeepFactor: 1,
    freeUnits: 2,
    freeShieldUpkeep: 2,
    freeGoldUpkeep: 0,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 0,
    freeAggressiveUnits: 99,
    martialLawMax: 3,
    martialLawEach: 1,
    maxRatePct: 100,
    empireSizeBase: 0,
    empireSizeStep: 0,
    baseCorruptionPct: 0,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 30,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 99,
    palaceGoldBonusPct: 0,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: false,
    revolutionUnhappyTurns: 0,
  },
  tribal: {
    id: "tribal",
    name: "Tribal",
    techReq: null,
    outputPenaltyThreshold: 2,
    tileTradeBonus: 0,
    celebrateTradeBonus: false,
    unitUpkeepType: "shield",
    unitUpkeepFactor: 1,
    freeUnits: 2,
    freeShieldUpkeep: 2,
    freeGoldUpkeep: 0,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 0,
    freeAggressiveUnits: 99,
    martialLawMax: 0,
    martialLawEach: 0,
    maxRatePct: 60,
    empireSizeBase: 12,
    empireSizeStep: 12,
    baseCorruptionPct: 30,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 0,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 0,
    scienceBonusPct: 0,
    bonusContentCitizens: 1,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 50,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: false,
    revolutionUnhappyTurns: 0,
  },
  despotism: {
    id: "despotism",
    name: "Despotism",
    techReq: null,
    outputPenaltyThreshold: 2,
    tileTradeBonus: 0,
    celebrateTradeBonus: false,
    unitUpkeepType: "gold",
    unitUpkeepFactor: 1,
    freeUnits: 2,
    freeShieldUpkeep: 0,
    freeGoldUpkeep: 2,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 0,
    freeAggressiveUnits: 99,
    martialLawMax: 3,
    martialLawEach: 1,
    maxRatePct: 60,
    empireSizeBase: 10,
    empireSizeStep: 10,
    baseCorruptionPct: 20,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 10,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 75,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: false,
    revolutionUnhappyTurns: 0,
  },
  monarchy: {
    id: "monarchy",
    name: "Monarchy",
    techReq: "monarchy",
    outputPenaltyThreshold: null,
    tileTradeBonus: 0,
    celebrateTradeBonus: true,
    unitUpkeepType: "gold",
    unitUpkeepFactor: 1,
    freeUnits: 3,
    freeShieldUpkeep: 0,
    freeGoldUpkeep: 3,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 1,
    freeAggressiveUnits: 3,
    martialLawMax: 3,
    martialLawEach: 1,
    maxRatePct: 70,
    empireSizeBase: 14,
    empireSizeStep: 14,
    baseCorruptionPct: 10,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 20,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 50,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: false,
    revolutionUnhappyTurns: 0,
  },
  communism: {
    id: "communism",
    name: "Communism",
    techReq: "communism",
    outputPenaltyThreshold: null,
    tileTradeBonus: 0,
    celebrateTradeBonus: false,
    unitUpkeepType: "shield",
    unitUpkeepFactor: 1,
    freeUnits: 3,
    freeShieldUpkeep: 3,
    freeGoldUpkeep: 0,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 1,
    freeAggressiveUnits: 3,
    martialLawMax: 3,
    martialLawEach: 2,
    maxRatePct: 80,
    empireSizeBase: 28,
    empireSizeStep: 28,
    baseCorruptionPct: 30,
    corruptionDistPctAfterCorp: 0,
    corruptionDistPctBeforeCorp: 0,
    baseWastePct: 0,
    wasteDistPctAfterTrade: 0,
    wasteDistPctBeforeTrade: 0,
    buildingUpkeepFreeUpTo: 1,
    palaceGoldBonusPct: 0,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: true,
    hasSenate: false,
    revolutionUnhappyTurns: 0,
  },
  fundamentalism: {
    id: "fundamentalism",
    name: "Fundamentalism",
    techReq: "theology",
    outputPenaltyThreshold: null,
    tileTradeBonus: 0,
    celebrateTradeBonus: false,
    unitUpkeepType: "gold",
    unitUpkeepFactor: 2,
    freeUnits: 2,
    freeShieldUpkeep: 0,
    freeGoldUpkeep: 4,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 1,
    freeAggressiveUnits: 2,
    martialLawMax: 0,
    martialLawEach: 0,
    maxRatePct: 70,
    empireSizeBase: 20,
    empireSizeStep: 20,
    baseCorruptionPct: 15,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 15,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 0,
    scienceBonusPct: -50,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: true,
    cancelsMysticism: false,
    hasSenate: false,
    revolutionUnhappyTurns: 0,
  },
  federation: {
    id: "federation",
    name: "Federation",
    techReq: "economics",
    outputPenaltyThreshold: null,
    tileTradeBonus: 0,
    celebrateTradeBonus: true,
    unitUpkeepType: "gold",
    unitUpkeepFactor: 2,
    freeUnits: 2,
    freeShieldUpkeep: 0,
    freeGoldUpkeep: 4,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 1,
    freeAggressiveUnits: 2,
    martialLawMax: 0,
    martialLawEach: 0,
    maxRatePct: 90,
    empireSizeBase: 24,
    empireSizeStep: 24,
    baseCorruptionPct: 0,
    corruptionDistPctAfterCorp: 0,
    corruptionDistPctBeforeCorp: 1,
    baseWastePct: 30,
    wasteDistPctAfterTrade: 0,
    wasteDistPctBeforeTrade: 0,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 0,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 2,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: true,
    revolutionUnhappyTurns: 0,
  },
  republic: {
    id: "republic",
    name: "Republic",
    techReq: "the_republic",
    outputPenaltyThreshold: null,
    tileTradeBonus: 1,
    celebrateTradeBonus: true,
    unitUpkeepType: "shield",
    unitUpkeepFactor: 1,
    freeUnits: 1,
    freeShieldUpkeep: 1,
    freeGoldUpkeep: 0,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 1,
    freeAggressiveUnits: 1,
    martialLawMax: 0,
    martialLawEach: 0,
    maxRatePct: 80,
    empireSizeBase: 16,
    empireSizeStep: 16,
    baseCorruptionPct: 25,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 5,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 0,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: false,
    revolutionUnhappyTurns: 2,
  },
  democracy: {
    id: "democracy",
    name: "Democracy",
    techReq: "democracy",
    outputPenaltyThreshold: null,
    tileTradeBonus: 1,
    celebrateTradeBonus: true,
    unitUpkeepType: "gold",
    unitUpkeepFactor: 2,
    freeUnits: 1,
    freeShieldUpkeep: 0,
    freeGoldUpkeep: 2,
    freeFoodUpkeep: 4,
    warUnhappyPerUnit: 2,
    freeAggressiveUnits: 1,
    martialLawMax: 0,
    martialLawEach: 0,
    maxRatePct: 90,
    empireSizeBase: 32,
    empireSizeStep: 32,
    baseCorruptionPct: 5,
    corruptionDistPctAfterCorp: 1,
    corruptionDistPctBeforeCorp: 2,
    baseWastePct: 25,
    wasteDistPctAfterTrade: 1,
    wasteDistPctBeforeTrade: 2,
    buildingUpkeepFreeUpTo: 0,
    palaceGoldBonusPct: 0,
    scienceBonusPct: 0,
    bonusContentCitizens: 0,
    bonusLuxuryPerCity: 0,
    landVeteranBonusPct: 0,
    happinessToGold: false,
    cancelsMysticism: false,
    hasSenate: true,
    revolutionUnhappyTurns: 2,
  },
};
