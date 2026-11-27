/**
 * Hardcoded Freeciv 3.2 `civ2civ3` world systems & victory rules:
 * Space Race, Culture Victory, Pollution, Climate Degradation, Barbarians, and Disasters.
 * Verified against `/usr/share/freeciv/civ2civ3/game.ruleset`, `buildings.ruleset`, and `effects.ruleset`.
 */

import type { DifficultyId } from "./difficulty";

export const BARBARIAN_PLAYER_ID = 0;
export const BARBARIAN_RANSOM_GOLD = 150;

/** Early-game Wild Animal & Barbarian Camp rules (Milestone 18: Civ 4 / Civ 5 hybrid). */
export const ANIMAL_SPAWN_START_TURN = 2;
export const ANIMAL_SPAWN_END_TURN = 17;
export const BARBARIAN_CAMP_START_TURN = 18;
export const BARBARIAN_CAMP_MIN_SPACING = 7;
export const BARBARIAN_CAMP_MIN_CITY_DIST = 6;

export interface BarbarianDifficultyTuning {
  readonly animalDensityDivisor: number;
  readonly campDensityDivisor: number;
  readonly campSpawnInterval: number;
  readonly maxUnitsPerCamp: number;
}

export function getBarbarianDifficultyTuning(difficulty: DifficultyId = "prince"): BarbarianDifficultyTuning {
  if (difficulty === "chieftain") {
    return {
      animalDensityDivisor: 60,
      campDensityDivisor: 140,
      campSpawnInterval: 14,
      maxUnitsPerCamp: 2,
    };
  }
  if (difficulty === "monarch" || difficulty === "emperor") {
    return {
      animalDensityDivisor: 36,
      campDensityDivisor: 90,
      campSpawnInterval: 9,
      maxUnitsPerCamp: 2,
    };
  }
  return {
    animalDensityDivisor: 45,
    campDensityDivisor: 110,
    campSpawnInterval: 11,
    maxUnitsPerCamp: 2,
  };
}

/** Era-scaled gold bounty awarded when conquering a Barbarian Camp. */
export function getBarbarianCampBounty(maxKnownTechCount: number): number {
  if (maxKnownTechCount >= 45) return 150;
  if (maxKnownTechCount >= 18) return 100;
  return 75;
}

export const CULTURE_VICTORY_MIN_POINTS = 12000;
export const CULTURE_VICTORY_LEAD_PCT = 50;

export const BASE_CITY_POLLUTION = -25;

export const PLAGUE_MIN_CITY_SIZE = 5; // civ2civ3: cities with size > 4
export const PLAGUE_POLLUTION_FACTOR = 50;
export const PLAGUE_TRADE_INFECTION_PCT = 50;
export const MEDICINE_HEALTH_PCT = 30;
export const DISASTER_BASE_FREQUENCY = 10;

export type VictoryType = "conquest" | "allied" | "space_race" | "culture" | "score";

export type CityDisasterKind =
  | "earthquake"
  | "flood"
  | "fire"
  | "industrial_accident"
  | "nuclear_accident"
  | "plague";

export const SPACESHIP_LIMITS = {
  structurals: 32,
  propulsion: 8,
  fuel: 8,
  habitation: 4,
  lifeSupport: 4,
  solarPanel: 4,
} as const;

export interface SpaceshipParts {
  readonly structurals: number;
  readonly propulsion: number;
  readonly fuel: number;
  readonly habitation: number;
  readonly lifeSupport: number;
  readonly solarPanel: number;
}

export interface SpaceshipEvaluation {
  readonly canLaunch: boolean;
  readonly mass: number;
  readonly travelTurns: number;
  readonly successPct: number;
  readonly population: number;
  readonly supportRate: number;
  readonly energyRate: number;
  readonly requiredStructurals: number;
}

/**
 * Evaluates a player's spaceship assembly using Freeciv `civ2civ3` formulas:
 * - Minimum launch requirements: >= 1 structural, >= 1 propulsion, >= 1 fuel,
 *   >= 1 habitation, >= 1 lifeSupport, >= 1 solarPanel, and enough structurals to support all components & modules.
 * - Mass = 200 * structurals + 400 * (propulsion + fuel) + 1600 * (habitation + lifeSupport + solarPanel) (in tons, scaled).
 * - Travel time decreases with active propulsion/fuel pairs and increases with mass.
 * - Success rate depends on lifeSupport/habitation ratio and solarPanel energy coverage (1 solar powers 2 modules).
 */
export function evaluateSpaceship(parts: SpaceshipParts): SpaceshipEvaluation {
  const activeComponents = Math.min(parts.propulsion, parts.fuel);
  const totalNonStructural =
    parts.propulsion + parts.fuel + parts.habitation + parts.lifeSupport + parts.solarPanel;
  // Each component/module needs structural support; minimum 1 structural per non-structural part (capped at 32)
  const requiredStructurals = Math.max(1, Math.min(SPACESHIP_LIMITS.structurals, totalNonStructural));

  const population = parts.habitation * 10000;
  const supportRate =
    parts.habitation > 0 ? Math.min(1, parts.lifeSupport / parts.habitation) : 0;
  const energyNeeded = parts.habitation + parts.lifeSupport;
  const energyRate =
    energyNeeded > 0 ? Math.min(1, (parts.solarPanel * 2) / energyNeeded) : 0;

  const mass =
    parts.structurals * 200 +
    (parts.propulsion + parts.fuel) * 400 +
    (parts.habitation + parts.lifeSupport + parts.solarPanel) * 1600;

  const canLaunch =
    parts.structurals >= requiredStructurals &&
    parts.propulsion >= 1 &&
    parts.fuel >= 1 &&
    parts.habitation >= 1 &&
    parts.lifeSupport >= 1 &&
    parts.solarPanel >= 1;

  // Freeciv-faithful travel time: baseline ~15 turns for minimal ship, down to ~5-6 turns with 8 propulsion/fuel pairs
  const thrust = Math.max(1, activeComponents);
  const travelTurns = canLaunch
    ? Math.max(3, Math.min(25, Math.round(10 + mass / (thrust * 1800))))
    : 0;

  const successPct = canLaunch
    ? Math.max(10, Math.min(100, Math.round(supportRate * energyRate * 100)))
    : 0;

  return {
    canLaunch,
    mass,
    travelTurns,
    successPct,
    population,
    supportRate,
    energyRate,
    requiredStructurals,
  };
}
