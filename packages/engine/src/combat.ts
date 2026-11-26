import {
  BUILDINGS,
  FORTRESS_DEFENSE_BONUS_PCT,
  GOVERNMENTS,
  hexToIndex,
  SINGLE_MOVE,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
} from "@arete/shared";
import type { CityState, GameState, UnitState } from "./state";

const VETERAN_MULTIPLIERS = [1.0, 1.5, 1.75, 2.0] as const;

function getVeteranMultiplier(level: number): number {
  const clamped = Math.max(0, Math.min(VETERAN_MULTIPLIERS.length - 1, level));
  return VETERAN_MULTIPLIERS[clamped]!;
}

export function getAttackPower(unit: UnitState): number {
  const def = UNIT_TYPES[unit.type];
  let power = def.attack * 10 * getVeteranMultiplier(unit.veteranLevel);

  // Freeciv tired penalty when attacking with < SINGLE_MOVE fragments left
  if (unit.movesLeft < SINGLE_MOVE) {
    power = (power * unit.movesLeft) / SINGLE_MOVE;
  }

  return Math.max(0, power);
}

export function getDefensePower(
  state: GameState,
  defender: UnitState,
  cityOnTile: CityState | null,
): number {
  const uDef = UNIT_TYPES[defender.type];
  const tile = state.tiles[hexToIndex(defender, state.topology)]!;
  const tDef = TERRAINS[tile.terrain];

  let power = uDef.defense * 10 * getVeteranMultiplier(defender.veteranLevel);

  // Terrain defense bonus
  power *= 1 + tDef.defenseBonusPct / 100;

  // civ2civ3 river defense bonus (+25%)
  if (tile.extras.has("river")) {
    power *= 1.25;
  }

  // Fortified or inside a city (+50% for land units)
  if (uDef.unitClass === "land" && (defender.fortified || cityOnTile !== null)) {
    power *= 1.5;
  }

  // Fortress defense bonus (+50% in civ2civ3)
  if (tile.extras.has("fortress")) {
    power *= 1 + FORTRESS_DEFENSE_BONUS_PCT / 100;
  }

  // City Walls (+100% land defense in civ2civ3)
  if (uDef.unitClass === "land" && cityOnTile?.buildings.has("city_walls")) {
    power *= 1 + BUILDINGS.city_walls.landDefenseBonusPct / 100;
  }

  return Math.max(1, power);
}

/** Selects the strongest defender on a tile (Freeciv best-defender rule). */
export function selectBestDefender(
  state: GameState,
  coord: HexCoord,
  attackerOwnerId: number,
): UnitState | null {
  const cityOnTile = findCityAt(state, coord);
  let best: UnitState | null = null;
  let bestScore = -1;

  for (const unit of state.units.values()) {
    if (unit.ownerId === attackerOwnerId) continue;
    if (unit.col !== coord.col || unit.row !== coord.row) continue;
    const defPower = getDefensePower(state, unit, cityOnTile);
    const score = defPower * unit.hp;
    if (score > bestScore || (score === bestScore && best && unit.id < best.id)) {
      bestScore = score;
      best = unit;
    }
  }

  return best;
}

export function findCityAt(state: GameState, coord: HexCoord): CityState | null {
  for (const city of state.cities.values()) {
    if (city.col === coord.col && city.row === coord.row) {
      return city;
    }
  }
  return null;
}

export interface CombatOdds {
  readonly attackerWinProb: number;
  readonly expectedAttackerHp: number;
  readonly expectedDefenderHp: number;
  readonly attackPower: number;
  readonly defensePower: number;
}

/**
 * Exact analytical Freeciv HP/firepower combat odds via dynamic programming.
 * Exposed for both modern client tooltips and heuristic AI decision-making.
 */
export function predictCombatOdds(
  state: GameState,
  attacker: UnitState,
  defender: UnitState,
): CombatOdds {
  const aDef = UNIT_TYPES[attacker.type];
  const dDef = UNIT_TYPES[defender.type];
  const cityOnTile = findCityAt(state, defender);

  const attackPower = getAttackPower(attacker);
  const defensePower = getDefensePower(state, defender, cityOnTile);

  if (attackPower <= 0) {
    return {
      attackerWinProb: 0,
      expectedAttackerHp: 0,
      expectedDefenderHp: defender.hp,
      attackPower,
      defensePower,
    };
  }

  const pHit = attackPower / (attackPower + defensePower);
  const pMiss = 1 - pHit;

  const aSteps = Math.ceil(attacker.hp / Math.max(1, dDef.firepower));
  const dSteps = Math.ceil(defender.hp / Math.max(1, aDef.firepower));

  // DP table: prob[i][j] = probability attacker wins with i hits-to-die left, defender j hits-to-die left
  const winProb: number[][] = Array.from({ length: aSteps + 1 }, () => new Array<number>(dSteps + 1).fill(0));
  const expA: number[][] = Array.from({ length: aSteps + 1 }, () => new Array<number>(dSteps + 1).fill(0));
  const expD: number[][] = Array.from({ length: aSteps + 1 }, () => new Array<number>(dSteps + 1).fill(0));

  for (let i = 1; i <= aSteps; i++) {
    winProb[i]![0] = 1;
    expA[i]![0] = Math.min(attacker.hp, i * dDef.firepower);
    expD[i]![0] = 0;
  }
  for (let j = 1; j <= dSteps; j++) {
    winProb[0]![j] = 0;
    expA[0]![j] = 0;
    expD[0]![j] = Math.min(defender.hp, j * aDef.firepower);
  }

  for (let i = 1; i <= aSteps; i++) {
    for (let j = 1; j <= dSteps; j++) {
      winProb[i]![j] = pHit * winProb[i]![j - 1]! + pMiss * winProb[i - 1]![j]!;
      expA[i]![j] = pHit * expA[i]![j - 1]! + pMiss * expA[i - 1]![j]!;
      expD[i]![j] = pHit * expD[i]![j - 1]! + pMiss * expD[i - 1]![j]!;
    }
  }

  return {
    attackerWinProb: winProb[aSteps]![dSteps]!,
    expectedAttackerHp: expA[aSteps]![dSteps]!,
    expectedDefenderHp: expD[aSteps]![dSteps]!,
    attackPower,
    defensePower,
  };
}

export interface CombatResult {
  readonly attackerWon: boolean;
  readonly attackerHpLeft: number;
  readonly defenderHpLeft: number;
}

/**
 * Resolves a single Freeciv civ2civ3 combat engagement (`killstack = false`).
 * Only the losing unit dies; other units stacked on the defending hex survive.
 */
export function resolveCombat(
  state: GameState,
  attacker: UnitState,
  defender: UnitState,
): CombatResult {
  const aDef = UNIT_TYPES[attacker.type];
  const dDef = UNIT_TYPES[defender.type];
  const cityOnTile = findCityAt(state, defender);

  const attackPower = getAttackPower(attacker);
  const defensePower = getDefensePower(state, defender, cityOnTile);
  const pHit = attackPower > 0 ? attackPower / (attackPower + defensePower) : 0;

  while (attacker.hp > 0 && defender.hp > 0) {
    if (state.rng.chance(pHit)) {
      defender.hp = Math.max(0, defender.hp - aDef.firepower);
    } else {
      attacker.hp = Math.max(0, attacker.hp - dDef.firepower);
    }
  }

  const attackerWon = attacker.hp > 0;

  // Veteran promotion chance (50% base, +50% relative = 75% for land military under Tribal)
  const vetChanceFor = (u: UnitState): number => {
    const def = UNIT_TYPES[u.type];
    const owner = state.players.get(u.ownerId);
    const gov = owner ? GOVERNMENTS[owner.government] : null;
    let base = 0.5;
    if (gov && gov.landVeteranBonusPct > 0 && def.unitClass === "land" && def.attack > 0) {
      base *= 1 + gov.landVeteranBonusPct / 100;
    }
    return Math.min(1, base);
  };

  if (attackerWon && attacker.veteranLevel < 3 && state.rng.chance(vetChanceFor(attacker))) {
    attacker.veteranLevel++;
  } else if (!attackerWon && defender.veteranLevel < 3 && state.rng.chance(vetChanceFor(defender))) {
    defender.veteranLevel++;
  }

  return {
    attackerWon,
    attackerHpLeft: attacker.hp,
    defenderHpLeft: defender.hp,
  };
}

/**
 * Resolves civ2civ3 bombardment (e.g. Catapult):
 * Attacks every enemy unit on `coord` for `bombardRate` rounds, never killing
 * (clamped to min_hp = 1) and never risking the attacker's HP.
 */
export function resolveBombard(
  state: GameState,
  attacker: UnitState,
  coord: HexCoord,
): number[] {
  const aDef = UNIT_TYPES[attacker.type];
  const cityOnTile = findCityAt(state, coord);
  const attackPower = getAttackPower(attacker);
  const damagedUnitIds: number[] = [];

  const targets = [...state.units.values()]
    .filter((u) => u.ownerId !== attacker.ownerId && u.col === coord.col && u.row === coord.row)
    .sort((a, b) => a.id - b.id);

  for (const defender of targets) {
    const defensePower = getDefensePower(state, defender, cityOnTile);
    const pHit = attackPower / (attackPower + defensePower);
    let dealtDamage = false;

    for (let r = 0; r < aDef.bombardRate; r++) {
      if (defender.hp <= 1) break;
      if (state.rng.chance(pHit)) {
        defender.hp = Math.max(1, defender.hp - aDef.firepower);
        dealtDamage = true;
      }
    }

    if (dealtDamage) {
      damagedUnitIds.push(defender.id);
    }
  }

  attacker.movesLeft = 0;
  attacker.actedThisTurn = true;
  return damagedUnitIds;
}
