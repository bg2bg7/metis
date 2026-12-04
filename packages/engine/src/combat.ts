import {
  BUILDINGS,
  FORTRESS_DEFENSE_BONUS_PCT,
  GOVERNMENTS,
  type HexCoord,
  hexDistance,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";
import type { CityState, GameEvent, GameState, UnitState } from "./state";
import { cityHasSmallWonder } from "./wonders";

export const VETERAN_MULTIPLIERS = [1.0, 1.25, 1.5, 1.75] as const;

function getVeteranMultiplier(level: number): number {
  const clamped = Math.max(0, Math.min(VETERAN_MULTIPLIERS.length - 1, level));
  return VETERAN_MULTIPLIERS[clamped]!;
}

export function getAttackPower(unit: UnitState): number {
  const def = UNIT_TYPES[unit.type];
  const power = def.attack * 10 * getVeteranMultiplier(unit.veteranLevel);
  return Math.max(0, power);
}

export function getDefensePower(
  state: GameState,
  defender: UnitState,
  cityOnTile: CityState | null,
  attacker?: UnitState,
): number {
  const uDef = UNIT_TYPES[defender.type];
  const aDef = attacker ? UNIT_TYPES[attacker.type] : null;
  const tile = state.tiles[hexToIndex(defender, state.topology)]!;
  const tDef = TERRAINS[tile.terrain];
  // Civ 5-style embarked land units on water are fragile (flat defense = 1, no terrain/fortify bonuses)
  if (isLandClass(uDef.unitClass) && tDef.isWater) {
    return 10;
  }

  let power = uDef.defense * 10 * getVeteranMultiplier(defender.veteranLevel);

  // Terrain defense bonus (for land units)
  if (isLandClass(uDef.unitClass)) {
    power *= 1 + tDef.defenseBonusPct / 100;
    // civ2civ3 river defense bonus (+25%)
    if (tile.extras.has("river")) {
      power *= 1.25;
    }
  }

  // Field fortify (+50%) or inside a city (+25% in Metis so cities without walls aren't overly brick-walled)
  if (isLandClass(uDef.unitClass)) {
    if (defender.fortified) {
      power *= 1.5;
    } else if (cityOnTile !== null) {
      power *= 1.25;
    }
  }

  // Fortress or Airbase defense bonus (+50% in civ2civ3); Barbarian Camp palisade (+25%)
  if (tile.extras.has("fortress") || tile.extras.has("airbase")) {
    power *= 1 + FORTRESS_DEFENSE_BONUS_PCT / 100;
  } else if (tile.extras.has("barb_camp")) {
    power *= 1.25;
  }

  // Pikemen 2x defense vs mounted units
  if (uDef.isPikemen && aDef?.isMounted) {
    power *= 2.0;
  }

  // AEGIS Cruiser 5x defense vs air & missiles
  if (uDef.isAegis && aDef && isAirClass(aDef.unitClass)) {
    power *= 5.0;
  }

  // Fighter / Stealth Fighter 2x defense vs air/heli
  if (uDef.isFighter && aDef && isAirClass(aDef.unitClass)) {
    power *= 2.0;
  }

  // Citadel of Aleppo (+200% = 3x land defense) or City Walls (+100% = 2x land defense),
  // taking max (not stacked to 6x); bypassed by igWall / Sea / Air / Missiles.
  const hasCitadel = cityOnTile !== null && cityHasSmallWonder(cityOnTile, "citadel_aleppo");
  const hasWalls = cityOnTile?.buildings.has("city_walls");
  if (
    isLandClass(uDef.unitClass) &&
    (hasCitadel || hasWalls) &&
    (!aDef || (isLandClass(aDef.unitClass) && !aDef.igWall))
  ) {
    const bonusPct = hasCitadel
      ? BUILDINGS.citadel_aleppo.landDefenseBonusPct
      : BUILDINGS.city_walls.landDefenseBonusPct;
    power *= 1 + bonusPct / 100;
  }

  // Coastal Defense (+100% defense vs sea attackers)
  if (cityOnTile?.buildings.has("coastal_defense") && aDef && isSeaClass(aDef.unitClass)) {
    power *= 2.0;
  }

  // SAM Battery (+100% defense vs air/heli attackers)
  if (cityOnTile?.buildings.has("sam_battery") && aDef && (aDef.unitClass === "air" || aDef.unitClass === "heli")) {
    power *= 2.0;
  }

  return Math.max(1, power);
}

/**
 * Checks whether `attacker` is legally allowed to attack `defender` based on unit classes & embarkation.
 */
export function canUnitAttackTarget(
  state: GameState,
  attacker: UnitState,
  defender: UnitState,
): { ok: true } | { ok: false; reason: string } {
  const aDef = UNIT_TYPES[attacker.type];
  const dDef = UNIT_TYPES[defender.type];

  if (aDef.attack <= 0) {
    return { ok: false, reason: "Non-combat unit cannot attack" };
  }

  // Only Air, Missile, or AEGIS units can attack airborne Air units outside a city
  const defCity = findCityAt(state, defender);
  if (dDef.unitClass === "air" && !defCity && !isAirClass(aDef.unitClass) && !aDef.isAegis) {
    return { ok: false, reason: "Ground/naval units cannot attack airborne aircraft" };
  }

  // Embarked land units cannot attack sea targets, and attacking land from water requires Marines/amphibious flag
  const attackerTile = state.tiles[hexToIndex(attacker, state.topology)]!;
  const isEmbarkedLand =
    isLandClass(aDef.unitClass) && (attacker.transportId != null || TERRAINS[attackerTile.terrain].isWater);
  if (isEmbarkedLand) {
    const targetTile = state.tiles[hexToIndex(defender, state.topology)]!;
    if (TERRAINS[targetTile.terrain].isWater) {
      return { ok: false, reason: "Embarked land units cannot attack at sea" };
    }
    if (!aDef.marines) {
      return { ok: false, reason: `${aDef.name} cannot perform amphibious assaults (requires Marines)` };
    }
  }

  return { ok: true };
}

/** Selects the strongest defender on a tile (Freeciv best-defender rule, including air interception). */
export function selectBestDefender(
  state: GameState,
  coord: HexCoord,
  attackerOwnerId: number,
  attacker?: UnitState,
): UnitState | null {
  const cityOnTile = findCityAt(state, coord);
  const aDef = attacker ? UNIT_TYPES[attacker.type] : null;
  let best: UnitState | null = null;
  let bestScore = -1;

  for (const unit of state.units.values()) {
    if (unit.ownerId === attackerOwnerId) continue;
    if (unit.col !== coord.col || unit.row !== coord.row) continue;

    // Air-to-air interception: if an Air attacker strikes a tile with an enemy Fighter,
    // Fighters get priority bonus to scramble and intercept.
    const uDef = UNIT_TYPES[unit.type];
    let defPower = getDefensePower(state, unit, cityOnTile, attacker);
    if (aDef && isAirClass(aDef.unitClass) && uDef.isFighter) {
      defPower *= 1.5;
    }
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
export function predictCombatOdds(state: GameState, attacker: UnitState, defender: UnitState): CombatOdds {
  const aDef = UNIT_TYPES[attacker.type];
  const dDef = UNIT_TYPES[defender.type];
  const cityOnTile = findCityAt(state, defender);

  const attackPower = getAttackPower(attacker);
  const defensePower = getDefensePower(state, defender, cityOnTile, attacker);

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
export function resolveCombat(state: GameState, attacker: UnitState, defender: UnitState): CombatResult {
  const aDef = UNIT_TYPES[attacker.type];
  const dDef = UNIT_TYPES[defender.type];
  const cityOnTile = findCityAt(state, defender);

  const attackPower = getAttackPower(attacker);
  const defensePower = getDefensePower(state, defender, cityOnTile, attacker);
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
    if (gov && gov.landVeteranBonusPct > 0 && isLandClass(def.unitClass) && def.attack > 0) {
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
 * Resolves civ2civ3 bombardment (Catapult, Cannon, Artillery, Howitzer, Bomber, Stealth Bomber, Helicopter):
 * Attacks every enemy unit on `coord` for `bombardRate` rounds, never killing
 * (clamped to min_hp = 1) and never risking the attacker's HP.
 */
export function resolveBombard(state: GameState, attacker: UnitState, coord: HexCoord): number[] {
  const aDef = UNIT_TYPES[attacker.type];
  const cityOnTile = findCityAt(state, coord);
  const attackPower = getAttackPower(attacker) * 1.2;
  const damagedUnitIds: number[] = [];

  // Citadel of Aleppo: garrisoned units are immune to siege bombardment collateral damage
  if (cityOnTile && cityHasSmallWonder(cityOnTile, "citadel_aleppo")) {
    attacker.movesLeft = 0;
    attacker.actedThisTurn = true;
    return damagedUnitIds;
  }

  const targets = [...state.units.values()]
    .filter((u) => u.ownerId !== attacker.ownerId && u.col === coord.col && u.row === coord.row)
    .sort((a, b) => a.id - b.id);

  for (const defender of targets) {
    const defensePower = getDefensePower(state, defender, cityOnTile, attacker);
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

/**
 * Resolves a Nuclear detonation at `targetCoord`:
 * - Checks for enemy SDI Defense within 2 hexes of `targetCoord`.
 * - If not intercepted: destroys all units in 7-hex blast radius (target + 6 neighbors),
 *   halves city populations (min 1), and places `fallout` on affected land tiles.
 * - Always consumes the Nuclear unit.
 */
export function resolveNuclearStrike(
  state: GameState,
  nuke: UnitState,
  targetCoord: HexCoord,
  events: GameEvent[],
): { intercepted: boolean; destroyedUnitIds: number[] } {
  // Check enemy SDI Defense within 2 hexes
  for (const city of state.cities.values()) {
    if (city.ownerId !== nuke.ownerId && city.buildings.has("sdi_defense")) {
      if (hexDistance(city, targetCoord, state.topology) <= 2) {
        state.units.delete(nuke.id);
        events.push({
          type: "nuke_detonated",
          attackerId: nuke.id,
          coord: targetCoord,
          interceptedBySdi: true,
          destroyedUnitIds: [],
        });
        return { intercepted: true, destroyedUnitIds: [] };
      }
    }
  }

  const blastHexes = hexSpiral(targetCoord, 1, state.topology);
  const blastIndices = new Set(blastHexes.map((h) => hexToIndex(h, state.topology)));

  // Destroy all units in blast radius (including the nuke itself)
  const destroyedUnitIds: number[] = [];
  const unitsToDelete = [...state.units.values()]
    .filter((u) => u.id === nuke.id || blastIndices.has(hexToIndex(u, state.topology)))
    .sort((a, b) => a.id - b.id);

  for (const u of unitsToDelete) {
    state.units.delete(u.id);
    if (u.id !== nuke.id) {
      destroyedUnitIds.push(u.id);
    }
  }

  // Halve city sizes in blast radius
  for (const city of state.cities.values()) {
    if (blastIndices.has(hexToIndex(city, state.topology))) {
      city.size = Math.max(1, Math.floor(city.size / 2));
      city.foodStock = 0;
    }
  }

  // Place nuclear fallout on affected land tiles
  for (const idx of blastIndices) {
    const tile = state.tiles[idx]!;
    if (!TERRAINS[tile.terrain].isWater) {
      tile.extras.add("fallout");
    }
  }

  events.push({
    type: "nuke_detonated",
    attackerId: nuke.id,
    coord: targetCoord,
    interceptedBySdi: false,
    destroyedUnitIds,
  });

  return { intercepted: false, destroyedUnitIds };
}
