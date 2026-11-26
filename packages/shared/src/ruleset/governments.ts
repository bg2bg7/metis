/**
 * Hardcoded Freeciv 3.1/3.2 `civ2civ3` government definitions (Milestone 1 subset).
 */

import type { TechId } from "./techs";

export type GovernmentId = "anarchy" | "despotism" | "monarchy" | "republic";

export interface GovernmentDef {
  readonly id: GovernmentId;
  readonly name: string;
  readonly techReq: TechId | null;
  /**
   * If non-null, any tile producing strictly more than this value of food,
   * shields, or trade suffers a -1 penalty (Despotism/Anarchy = 2, i.e., >= 3 gets -1).
   */
  readonly outputPenaltyThreshold: number | null;
  /** Extra trade added to tiles that already produce >= 1 trade (Republic = 1). */
  readonly tileTradeBonus: number;
  /** Free shield upkeep per city. */
  readonly freeShieldUpkeep: number;
  /** Free food upkeep per city. */
  readonly freeFoodUpkeep: number;
  /** Max military units per city providing martial law (+1 content each). */
  readonly martialLawMax: number;
  /** Maximum percentage (0..100) for any single tax/luxury/science rate. */
  readonly maxRatePct: number;
}

export const GOVERNMENTS: Record<GovernmentId, GovernmentDef> = {
  anarchy: {
    id: "anarchy",
    name: "Anarchy",
    techReq: null,
    outputPenaltyThreshold: 2,
    tileTradeBonus: 0,
    freeShieldUpkeep: 2,
    freeFoodUpkeep: 2,
    martialLawMax: 3,
    maxRatePct: 100,
  },
  despotism: {
    id: "despotism",
    name: "Despotism",
    techReq: null,
    outputPenaltyThreshold: 2,
    tileTradeBonus: 0,
    freeShieldUpkeep: 2,
    freeFoodUpkeep: 2,
    martialLawMax: 3,
    maxRatePct: 60,
  },
  monarchy: {
    id: "monarchy",
    name: "Monarchy",
    techReq: "monarchy",
    outputPenaltyThreshold: null,
    tileTradeBonus: 0,
    freeShieldUpkeep: 3,
    freeFoodUpkeep: 2,
    martialLawMax: 3,
    maxRatePct: 70,
  },
  republic: {
    id: "republic",
    name: "Republic",
    techReq: "the_republic",
    outputPenaltyThreshold: null,
    tileTradeBonus: 1,
    freeShieldUpkeep: 1,
    freeFoodUpkeep: 1,
    martialLawMax: 0,
    maxRatePct: 80,
  },
};
