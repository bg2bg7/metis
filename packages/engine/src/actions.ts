import {
  BARBARIAN_RANSOM_GOLD,
  BUILDINGS,
  type BuildingId,
  canResearchTech,
  FORTRESS_BUILD_TURNS,
  FORTRESS_TECH_REQ,
  GOVERNMENTS,
  type GovernmentId,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getMissingPrereqChain,
  getNextTechForGoal,
  getRushBuyCost,
  getUnitUpgradeCost,
  getUpgradeTarget,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  NATIONS,
  SINGLE_MOVE,
  TECHS,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  type TechId,
  TILE_EXTRAS,
  UNIT_TYPES,
} from "@metis/shared";
import { getCultureExpandableTileIndices, recomputeBorders } from "./borders";
import {
  assignCityWorkers,
  canFoundCityAt,
  clampRatesForGovernment,
  getWorkableTileIndices,
  reconcileCityCitizens,
} from "./city";
import {
  canUnitAttackTarget,
  findCityAt,
  resolveBombard,
  resolveCombat,
  resolveNuclearStrike,
  selectBestDefender,
} from "./combat";
import {
  areAllied,
  canAttackPlayer,
  cancelTradeRoutesBetween,
  executeTreaty,
  getDiplomaticRelation,
  installTradeRoute,
  mutateDirectedDiploMemory,
  pruneInvalidTradeRoutesForCity,
  setDiplomaticRelation,
  validateTreatyClauses,
} from "./diplomacy";
import { executeDiplomatAction } from "./espionage";
import { getStepMoveCost } from "./pathfinding";
import type {
  CityGovernorFocus,
  CitySpecialists,
  DiplomatActionKind,
  GameEvent,
  GameState,
  ProductionTarget,
  TreatyClause,
  UnitState,
  WorkerTaskKind,
} from "./state";
import { recomputePlayerVision } from "./visibility";
import { canBuildBuildingInCity, canBuildUnitInCity, hasActiveWonder } from "./wonders";
import {
  destroyPlayerSpaceship,
  ensureCityCenterInfra,
  evaluateVictoryConditions,
  resolveBarbarianCampCapture,
} from "./world-systems";

export type ActionExecResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * Irrigation water-source rule: the tile has a river, or a neighbor is a lake,
 * or a neighbor is irrigated. A neighboring river alone does not count, and
 * city centers are not a source for their neighbors.
 */
export function hasIrrigationSource(state: GameState, coord: HexCoord): boolean {
  if (state.tiles[hexToIndex(coord, state.topology)]!.extras.has("river")) return true;
  for (const n of hexNeighbors(coord, state.topology)) {
    const nt = state.tiles[hexToIndex(n, state.topology)]!;
    if (nt.terrain === "lake" || nt.extras.has("irrigation") || nt.extras.has("farmland")) return true;
  }
  return false;
}

export function hasNonAlliedForeignUnitsAt(state: GameState, coord: HexCoord, playerId: number): boolean {
  for (const u of state.units.values()) {
    if (
      u.ownerId !== playerId &&
      !areAllied(state, playerId, u.ownerId) &&
      u.col === coord.col &&
      u.row === coord.row
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if `coord` is adjacent to any non-allied land military unit that projects ZoC.
 */
export function isTileInEnemyZoc(state: GameState, playerId: number, coord: HexCoord): boolean {
  for (const u of state.units.values()) {
    if (u.ownerId === playerId || areAllied(state, playerId, u.ownerId)) continue;
    const uDef = UNIT_TYPES[u.type];
    if (!isLandClass(uDef.unitClass) || uDef.attack <= 0 || uDef.canFoundCity || uDef.canWorkTiles) continue;
    if (hexDistance(coord, u, state.topology) === 1) {
      return true;
    }
  }
  return false;
}

/**
 * Enforces Freeciv 3.2 `civ2civ3` land Zone of Control (ZoC):
 * A land unit without `igZoc` cannot move directly from one enemy-ZoC hex to another
 * enemy-ZoC hex unless `from` is a friendly/allied city, `to` is a friendly/allied city,
 * or `to` already contains a friendly/allied unit.
 */
export function isMoveBlockedByZoc(
  state: GameState,
  playerId: number,
  unit: UnitState,
  from: HexCoord,
  to: HexCoord,
): boolean {
  const uDef = UNIT_TYPES[unit.type];
  if (!isLandClass(uDef.unitClass) || uDef.igZoc) return false;

  const fromCity = findCityAt(state, from);
  if (fromCity && (fromCity.ownerId === playerId || areAllied(state, playerId, fromCity.ownerId))) {
    return false;
  }
  const toCity = findCityAt(state, to);
  if (toCity && (toCity.ownerId === playerId || areAllied(state, playerId, toCity.ownerId))) {
    return false;
  }
  for (const u of state.units.values()) {
    if (u.col === to.col && u.row === to.row && (u.ownerId === playerId || areAllied(state, playerId, u.ownerId))) {
      return false;
    }
  }

  return isTileInEnemyZoc(state, playerId, from) && isTileInEnemyZoc(state, playerId, to);
}

export function hasEnemyUnitsAt(state: GameState, coord: HexCoord, playerId: number): boolean {
  for (const u of state.units.values()) {
    if (
      u.ownerId !== playerId &&
      canAttackPlayer(state, playerId, u.ownerId) &&
      u.col === coord.col &&
      u.row === coord.row
    ) {
      return true;
    }
  }
  return false;
}

export function getOwnedUnit(state: GameState, playerId: number, unitId: number): UnitState | null {
  const unit = state.units.get(unitId);
  if (!unit || unit.ownerId !== playerId) return null;
  return unit;
}

export function detachFromTransport(state: GameState, unit: UnitState): void {
  if (unit.transportId != null) {
    const tr = state.units.get(unit.transportId);
    if (tr?.cargoIds) {
      tr.cargoIds = tr.cargoIds.filter((id) => id !== unit.id);
    }
    unit.transportId = null;
  }
}

export function removeUnitAndCargo(state: GameState, unitId: number): void {
  const unit = state.units.get(unitId);
  if (!unit) return;
  detachFromTransport(state, unit);
  if (unit.cargoIds && unit.cargoIds.length > 0) {
    for (const cid of [...unit.cargoIds]) {
      state.units.delete(cid);
    }
    unit.cargoIds = [];
  }
  state.units.delete(unitId);
}

export function syncTransportCargo(state: GameState, transport: UnitState): void {
  if (!transport.cargoIds || transport.cargoIds.length === 0) return;
  for (const cid of transport.cargoIds) {
    const cargo = state.units.get(cid);
    if (cargo) {
      cargo.col = transport.col;
      cargo.row = transport.row;
    }
  }
}

export function isAirRefuelPoint(state: GameState, unit: UnitState): boolean {
  const city = findCityAt(state, unit);
  if (city && (city.ownerId === unit.ownerId || areAllied(state, unit.ownerId, city.ownerId))) {
    return true;
  }
  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  if (tile.extras.has("airbase")) return true;
  for (const other of state.units.values()) {
    if (
      other.id !== unit.id &&
      other.col === unit.col &&
      other.row === unit.row &&
      (other.ownerId === unit.ownerId || areAllied(state, unit.ownerId, other.ownerId))
    ) {
      const oDef = UNIT_TYPES[other.type];
      if (oDef.cargoCapacity > 0 && oDef.cargoClasses?.includes(UNIT_TYPES[unit.type].unitClass)) {
        return true;
      }
    }
  }
  return false;
}

function transferCityWonders(state: GameState, cityId: number, newOwnerId: number): void {
  for (const [bId, info] of state.builtWonders.entries()) {
    if (info.cityId === cityId) {
      state.builtWonders.set(bId, { cityId, ownerId: newOwnerId });
    }
  }
}

export function checkEliminationAndVictory(state: GameState, events: GameEvent[]): void {
  evaluateVictoryConditions(state, events);
}

export function execMoveUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  to: HexCoord,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };
  if (hexDistance(unit, to, state.topology) !== 1) {
    return { ok: false, reason: "Destination must be an adjacent hex" };
  }
  if (unit.transportId != null) {
    return { ok: false, reason: "Unit is embarked; use unload_unit to disembark" };
  }

  const fromIdx = hexToIndex(unit, state.topology);
  const toIdx = hexToIndex(to, state.topology);
  const fromTile = state.tiles[fromIdx];
  const toTile = state.tiles[toIdx];
  if (!fromTile || !toTile) return { ok: false, reason: "Out of bounds" };

  if (hasNonAlliedForeignUnitsAt(state, to, playerId)) {
    return { ok: false, reason: "Tile occupied by foreign unit" };
  }

  if (isMoveBlockedByZoc(state, playerId, unit, { col: unit.col, row: unit.row }, to)) {
    return { ok: false, reason: "Movement blocked by enemy Zone of Control" };
  }

  const cityAtDest = findCityAt(state, to);
  const hasFriendlyCity =
    cityAtDest !== null && (cityAtDest.ownerId === playerId || areAllied(state, playerId, cityAtDest.ownerId));
  const cost = getStepMoveCost(
    unit.type,
    fromTile,
    { terrain: toTile.terrain, extras: toTile.extras, hasFriendlyCity },
    { hasLighthouse: hasActiveWonder(state, playerId, "lighthouse") },
  );
  if (!Number.isFinite(cost)) {
    return { ok: false, reason: `Terrain ${toTile.terrain} is impassable for ${unit.type}` };
  }

  const foreignCity = cityAtDest;
  if (foreignCity && foreignCity.ownerId !== playerId) {
    if (!areAllied(state, playerId, foreignCity.ownerId)) {
      if (!canAttackPlayer(state, playerId, foreignCity.ownerId)) {
        return { ok: false, reason: "Cannot enter a non-allied foreign city during peace/cease-fire" };
      }
      const uDef = UNIT_TYPES[unit.type];
      if (uDef.noCityCapture || uDef.attack <= 0) {
        return { ok: false, reason: `${unit.type} cannot capture cities` };
      }
      const oldOwnerId = foreignCity.ownerId;
      const hadPalace = foreignCity.buildings.has("palace");
      foreignCity.ownerId = playerId;
      foreignCity.size = Math.max(1, foreignCity.size - 1);
      foreignCity.manualWorkers = false;
      foreignCity.disorderTurns = 0;
      if (hadPalace) {
        foreignCity.buildings.delete("palace");
        destroyPlayerSpaceship(state, oldOwnerId, "capital_lost", events);
      }
      transferCityWonders(state, foreignCity.id, playerId);
      pruneInvalidTradeRoutesForCity(state, foreignCity, events);
      assignCityWorkers(state, foreignCity);
      recomputeBorders(state);
      events.push({ type: "city_captured", cityId: foreignCity.id, oldOwnerId, newOwnerId: playerId });
    }
  }

  const from = { col: unit.col, row: unit.row };
  unit.col = to.col;
  unit.row = to.row;
  unit.movesLeft = Math.max(0, unit.movesLeft - cost);
  unit.fortified = false;
  unit.workerTask = null;
  unit.actedThisTurn = true;

  syncTransportCargo(state, unit);

  const uDefMove = UNIT_TYPES[unit.type];
  if (uDefMove.fuel > 0 && isAirRefuelPoint(state, unit)) {
    unit.fuelLeft = uDefMove.fuel;
  }

  if ((toTile.extras.has("fortress") || toTile.extras.has("airbase")) && toTile.fortressOwnerId !== playerId) {
    toTile.fortressOwnerId = playerId;
    recomputeBorders(state);
  }

  events.push({ type: "unit_moved", unitId: unit.id, from, to });
  if (toTile.extras.has("barb_camp")) {
    resolveBarbarianCampCapture(state, unit, events);
  }
  return { ok: true };
}

export function execAttackUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  target: HexCoord,
  events: GameEvent[],
): ActionExecResult {
  const attacker = getOwnedUnit(state, playerId, unitId);
  if (!attacker) return { ok: false, reason: "Unit not found" };
  if (attacker.movesLeft <= 0) return { ok: false, reason: "No movement points left" };
  if (hexDistance(attacker, target, state.topology) !== 1) {
    return { ok: false, reason: "Target must be an adjacent hex" };
  }

  const aDef = UNIT_TYPES[attacker.type];
  if (aDef.attack <= 0) return { ok: false, reason: `${attacker.type} cannot attack` };

  if (aDef.isNuclear) {
    resolveNuclearStrike(state, attacker, target, events);
    return { ok: true };
  }

  const defender = selectBestDefender(state, target, playerId, attacker);
  if (!defender) return { ok: false, reason: "No enemy unit on target hex" };
  if (!canAttackPlayer(state, playerId, defender.ownerId)) {
    return { ok: false, reason: "Cannot attack a nation you are not at war with" };
  }
  const legalAttack = canUnitAttackTarget(state, attacker, defender);
  if (!legalAttack.ok) return legalAttack;

  attacker.fortified = false;
  attacker.workerTask = null;
  attacker.actedThisTurn = true;

  const result = resolveCombat(state, attacker, defender);
  // Hardcode one attack per turn: attacking consumes all remaining movement
  attacker.movesLeft = 0;

  events.push({
    type: "combat_resolved",
    attackerId: attacker.id,
    defenderId: defender.id,
    attackerWon: result.attackerWon,
    attackerHpLeft: result.attackerHpLeft,
    defenderHpLeft: result.defenderHpLeft,
    coord: target,
  });

  if (result.attackerWon) {
    const killedBarbLeader = defender.type === "barbarian_leader";
    removeUnitAndCargo(state, defender.id);
    if (killedBarbLeader) {
      const attackerOwner = state.players.get(playerId);
      if (attackerOwner && !attackerOwner.isBarbarian) {
        attackerOwner.gold += BARBARIAN_RANSOM_GOLD;
        events.push({
          type: "barbarian_ransom",
          playerId,
          gold: BARBARIAN_RANSOM_GOLD,
          coord: target,
        });
      }
    }
    if (aDef.isMissile) {
      removeUnitAndCargo(state, attacker.id);
    } else if (!hasEnemyUnitsAt(state, target, playerId)) {
      const enemyCity = findCityAt(state, target);
      const targetTile = state.tiles[hexToIndex(target, state.topology)]!;
      const canAdvanceOntoTile =
        isAirClass(aDef.unitClass) ||
        (isLandClass(aDef.unitClass) && !TERRAINS[targetTile.terrain].isWater) ||
        (isSeaClass(aDef.unitClass) && TERRAINS[targetTile.terrain].isWater);

      if (canAdvanceOntoTile && (!enemyCity || !aDef.noCityCapture)) {
        detachFromTransport(state, attacker);
        const from = { col: attacker.col, row: attacker.row };
        attacker.col = target.col;
        attacker.row = target.row;
        syncTransportCargo(state, attacker);
        events.push({ type: "unit_moved", unitId: attacker.id, from, to: target });
        if (enemyCity && enemyCity.ownerId !== playerId) {
          const oldOwnerId = enemyCity.ownerId;
          const hadPalace = enemyCity.buildings.has("palace");
          enemyCity.ownerId = playerId;
          enemyCity.size = Math.max(1, enemyCity.size - 1);
          enemyCity.manualWorkers = false;
          enemyCity.disorderTurns = 0;
          if (hadPalace) {
            enemyCity.buildings.delete("palace");
            destroyPlayerSpaceship(state, oldOwnerId, "capital_lost", events);
          }
          transferCityWonders(state, enemyCity.id, playerId);
          pruneInvalidTradeRoutesForCity(state, enemyCity, events);
          assignCityWorkers(state, enemyCity);
          recomputeBorders(state);
          events.push({ type: "city_captured", cityId: enemyCity.id, oldOwnerId, newOwnerId: playerId });
        }
        if (
          (targetTile.extras.has("fortress") || targetTile.extras.has("airbase")) &&
          targetTile.fortressOwnerId !== playerId
        ) {
          targetTile.fortressOwnerId = playerId;
          recomputeBorders(state);
        }
        if (targetTile.extras.has("barb_camp")) {
          resolveBarbarianCampCapture(state, attacker, events);
        }
      }
    }
  } else {
    removeUnitAndCargo(state, attacker.id);
  }

  return { ok: true };
}

export function execBombardTile(
  state: GameState,
  playerId: number,
  unitId: number,
  target: HexCoord,
  events: GameEvent[],
): ActionExecResult {
  const attacker = getOwnedUnit(state, playerId, unitId);
  if (!attacker) return { ok: false, reason: "Unit not found" };
  if (attacker.movesLeft <= 0) return { ok: false, reason: "No movement points left" };
  if (hexDistance(attacker, target, state.topology) !== 1) {
    return { ok: false, reason: "Bombard target must be an adjacent hex" };
  }
  const aDef = UNIT_TYPES[attacker.type];
  if (aDef.bombardRate <= 0) return { ok: false, reason: `${attacker.type} cannot bombard` };
  if (!hasEnemyUnitsAt(state, target, playerId)) {
    return { ok: false, reason: "No enemy units to bombard" };
  }

  const damagedUnitIds = resolveBombard(state, attacker, target);
  // Hardcode one bombard per turn: bombarding consumes all remaining movement
  attacker.movesLeft = 0;
  attacker.actedThisTurn = true;
  events.push({ type: "tile_bombarded", attackerId: attacker.id, coord: target, damagedUnitIds });
  return { ok: true };
}

export function execFortifyUnit(state: GameState, playerId: number, unitId: number): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  if (!isLandClass(UNIT_TYPES[unit.type].unitClass)) {
    return { ok: false, reason: "Only land units can fortify" };
  }
  unit.fortified = true;
  unit.workerTask = null;
  unit.movesLeft = 0;
  return { ok: true };
}

export function execFoundCity(
  state: GameState,
  playerId: number,
  unitId: number,
  name: string | undefined,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!player || !unit) return { ok: false, reason: "Unit not found" };
  if (!UNIT_TYPES[unit.type].canFoundCity) {
    return { ok: false, reason: `${unit.type} cannot found cities` };
  }
  if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

  const coord = { col: unit.col, row: unit.row };
  const valid = canFoundCityAt(state, coord);
  if (!valid.ok) return valid;

  player.cityNameCounter += 1;
  const nationCityName = player.nationId ? NATIONS[player.nationId].cityNames[player.cityNameCounter - 1] : undefined;
  const cityName = name ?? nationCityName ?? `${player.name} City ${player.cityNameCounter}`;
  const isFirstCity = ![...state.cities.values()].some((c) => c.ownerId === playerId);

  const city = {
    id: state.nextCityId++,
    name: cityName,
    ownerId: playerId,
    col: coord.col,
    row: coord.row,
    size: 1,
    foodStock: 0,
    shieldStock: 0,
    firstProductionTurn: true,
    production: { kind: "unit" as const, id: "warriors" as const },
    buildQueue: [],
    buildings: new Set(isFirstCity ? (["palace"] as const) : []),
    workedTileIndices: [],
    specialists: { entertainer: 0, taxman: 0, scientist: 0 },
    manualWorkers: false,
    culture: 0,
    celebrating: false,
    inDisorder: false,
    disorderTurns: 0,
    tradeRoutes: [],
  };
  state.cities.set(city.id, city);
  state.units.delete(unit.id);
  ensureCityCenterInfra(state);
  assignCityWorkers(state, city);
  recomputeBorders(state);

  events.push({ type: "city_founded", cityId: city.id, ownerId: playerId, name: cityName, coord });
  return { ok: true };
}

export function execWorkTile(
  state: GameState,
  playerId: number,
  unitId: number,
  task: WorkerTaskKind,
): ActionExecResult {
  const player = state.players.get(playerId);
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!player || !unit) return { ok: false, reason: "Unit not found" };
  const uDef = UNIT_TYPES[unit.type];
  const isTransportOceanClean = unit.type === "transport" && task === "clean_pollution";
  if (!uDef.canWorkTiles && !isTransportOceanClean) {
    return { ok: false, reason: `${unit.type} cannot improve tiles` };
  }
  if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  const tDef = TERRAINS[tile.terrain];
  let turns = 0;

  if (task === "road") {
    if (tile.extras.has("road")) return { ok: false, reason: "Tile already has road" };
    if (tDef.isWater) return { ok: false, reason: "Cannot build road on water" };
    if (tile.extras.has("river") && !player.knownTechs.has("bridge_building")) {
      return { ok: false, reason: "Roads on river tiles require Bridge Building" };
    }
    turns = tDef.roadTurns;
  } else if (task === "railroad") {
    if (tile.extras.has("railroad")) return { ok: false, reason: "Tile already has railroad" };
    if (!player.knownTechs.has("railroad")) return { ok: false, reason: "Requires tech railroad" };
    if (!tile.extras.has("road")) return { ok: false, reason: "Railroad requires an existing road" };
    turns = TILE_EXTRAS.railroad.buildTurns;
  } else if (task === "maglev") {
    if (tile.extras.has("maglev")) return { ok: false, reason: "Tile already has maglev" };
    if (!player.knownTechs.has("superconductors")) return { ok: false, reason: "Requires tech superconductors" };
    if (!tile.extras.has("railroad")) return { ok: false, reason: "Maglev requires an existing railroad" };
    turns = TILE_EXTRAS.maglev.buildTurns;
  } else if (task === "irrigation") {
    if (tile.extras.has("irrigation")) return { ok: false, reason: "Tile already has irrigation" };
    if (!tDef.canIrrigate) return { ok: false, reason: `Cannot irrigate ${tile.terrain}` };
    if (!hasIrrigationSource(state, unit)) {
      return {
        ok: false,
        reason: "Irrigation needs a river on the tile, an adjacent lake, or an adjacent irrigated tile",
      };
    }
    turns = tDef.irrigationTurns;
  } else if (task === "farmland") {
    if (tile.extras.has("farmland")) return { ok: false, reason: "Tile already has farmland" };
    if (!player.knownTechs.has("refrigeration")) return { ok: false, reason: "Requires tech refrigeration" };
    if (!tile.extras.has("irrigation")) return { ok: false, reason: "Farmland requires existing irrigation" };
    turns = TILE_EXTRAS.farmland.buildTurns;
  } else if (task === "mine") {
    if (tile.extras.has("mine")) return { ok: false, reason: "Tile already has mine" };
    if (!tDef.canMine) return { ok: false, reason: `Cannot mine ${tile.terrain}` };
    turns = tDef.miningTurns;
  } else if (task === "fortress") {
    if (tile.extras.has("fortress")) return { ok: false, reason: "Tile already has fortress" };
    if (!player.knownTechs.has(FORTRESS_TECH_REQ)) return { ok: false, reason: `Requires tech ${FORTRESS_TECH_REQ}` };
    if (tDef.isWater) return { ok: false, reason: "Cannot build fortress on water" };
    if (tile.extras.has("river")) return { ok: false, reason: "Cannot build fortress on a river" };
    if (findCityAt(state, unit)) return { ok: false, reason: "Cannot build fortress inside a city" };
    turns = FORTRESS_BUILD_TURNS;
  } else if (task === "airbase") {
    if (tile.extras.has("airbase")) return { ok: false, reason: "Tile already has airbase" };
    if (!player.knownTechs.has("radio")) return { ok: false, reason: "Requires tech radio" };
    if (tDef.isWater) return { ok: false, reason: "Cannot build airbase on water" };
    if (findCityAt(state, unit)) return { ok: false, reason: "Cannot build airbase inside a city" };
    turns = TILE_EXTRAS.airbase.buildTurns;
  } else if (task === "buoy") {
    if (tile.extras.has("buoy")) return { ok: false, reason: "Tile already has buoy" };
    if (!player.knownTechs.has("radio")) return { ok: false, reason: "Requires tech radio" };
    if (!tDef.isWater) return { ok: false, reason: "Buoy can only be built on water" };
    turns = TILE_EXTRAS.buoy.buildTurns;
  } else if (task === "clear_terrain") {
    const spec = TERRAIN_TRANSFORMS[tile.terrain];
    if (!spec.clearResult) return { ok: false, reason: `Cannot clear ${tile.terrain}` };
    turns = spec.clearTurns;
  } else if (task === "plant_forest") {
    const spec = TERRAIN_TRANSFORMS[tile.terrain];
    if (!spec.plantResult) return { ok: false, reason: `Cannot plant forest on ${tile.terrain}` };
    turns = spec.plantTurns;
  } else if (task === "transform_terrain") {
    if (!uDef.canTransformTerrain) return { ok: false, reason: "Only Engineers can transform terrain" };
    const spec = TERRAIN_TRANSFORMS[tile.terrain];
    if (!spec.transformResult) return { ok: false, reason: `Cannot transform ${tile.terrain}` };
    turns = spec.transformTurns;
  } else if (task === "clean_pollution") {
    if (!tile.extras.has("pollution")) return { ok: false, reason: "No pollution on this tile" };
    turns = TILE_EXTRAS.pollution.buildTurns;
  } else if (task === "clean_fallout") {
    if (!tile.extras.has("fallout")) return { ok: false, reason: "No fallout on this tile" };
    turns = TILE_EXTRAS.fallout.buildTurns;
  }

  const speed = uDef.workSpeedMultiplier ?? 1;
  const adjustedTurns = Math.max(1, Math.ceil(turns / speed));
  // Sync with any co-located friendly worker already performing the same task
  let syncedTurns = adjustedTurns;
  for (const other of state.units.values()) {
    if (
      other.id !== unit.id &&
      other.ownerId === playerId &&
      other.col === unit.col &&
      other.row === unit.row &&
      other.workerTask?.kind === task
    ) {
      syncedTurns = Math.min(syncedTurns, other.workerTask.turnsRemaining);
    }
  }
  unit.workerTask = { kind: task, turnsRemaining: syncedTurns };
  unit.movesLeft = 0;
  unit.actedThisTurn = true;
  return { ok: true };
}

export function execDisbandUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  const unitType = unit.type;
  const city = findCityAt(state, unit);
  if (city && city.ownerId === playerId) {
    const isWonder =
      city.production.kind === "building" &&
      (BUILDINGS[city.production.id].genus === "great_wonder" ||
        BUILDINGS[city.production.id].genus === "small_wonder");
    if (!isWonder) {
      const refund = Math.floor(UNIT_TYPES[unitType].buildCost / 4);
      city.shieldStock += refund;
    }
  }
  removeUnitAndCargo(state, unit.id);
  events.push({ type: "unit_disbanded", unitId, ownerId: playerId, unitType });
  return { ok: true };
}

export function execSetHomeCity(
  state: GameState,
  playerId: number,
  unitId: number,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  const city = findCityAt(state, unit);
  if (!city || city.ownerId !== playerId) {
    return { ok: false, reason: "Unit must be inside a friendly city to change home city" };
  }
  unit.homeCityId = city.id;
  events.push({ type: "unit_home_changed", unitId, ownerId: playerId, cityId: city.id });
  return { ok: true };
}

export function execLoadUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  transportId: number,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  const transport = getOwnedUnit(state, playerId, transportId);
  if (!unit || !transport) return { ok: false, reason: "Unit or transport not found" };
  if (unit.id === transport.id) return { ok: false, reason: "Cannot load a unit into itself" };
  if (unit.transportId != null) return { ok: false, reason: "Unit is already embarked" };
  if (unit.movesLeft <= 0) return { ok: false, reason: "Unit has no moves left" };

  const uDef = UNIT_TYPES[unit.type];
  const tDef = UNIT_TYPES[transport.type];
  if (tDef.cargoCapacity <= 0 || !tDef.cargoClasses?.includes(uDef.unitClass)) {
    return { ok: false, reason: `${tDef.name} cannot carry ${uDef.name}` };
  }
  const cargo = transport.cargoIds ?? [];
  if (cargo.length >= tDef.cargoCapacity) {
    return { ok: false, reason: `${tDef.name} is at full cargo capacity` };
  }
  if (hexDistance(unit, transport, state.topology) > 1) {
    return { ok: false, reason: "Unit must be on or adjacent to the transport" };
  }

  unit.col = transport.col;
  unit.row = transport.row;
  unit.transportId = transport.id;
  unit.fortified = false;
  unit.workerTask = null;
  unit.movesLeft = Math.max(0, unit.movesLeft - SINGLE_MOVE);
  transport.cargoIds = [...cargo, unit.id];
  if (uDef.fuel > 0) unit.fuelLeft = uDef.fuel;

  events.push({ type: "unit_loaded", unitId: unit.id, transportId: transport.id });
  return { ok: true };
}

export function execUnloadUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  to: HexCoord,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  if (unit.transportId == null) return { ok: false, reason: "Unit is not embarked" };
  if (unit.movesLeft <= 0) return { ok: false, reason: "Unit has no moves left" };
  if (hexDistance(unit, to, state.topology) !== 1) {
    return { ok: false, reason: "Unload target must be an adjacent hex" };
  }

  const toTile = state.tiles[hexToIndex(to, state.topology)];
  if (!toTile) return { ok: false, reason: "Out of bounds" };
  const uDef = UNIT_TYPES[unit.type];
  if (isLandClass(uDef.unitClass) && TERRAINS[toTile.terrain].isWater) {
    return { ok: false, reason: "Cannot unload land unit onto water" };
  }
  if (hasNonAlliedForeignUnitsAt(state, to, playerId)) {
    return { ok: false, reason: "Destination occupied by foreign units" };
  }

  const transportId = unit.transportId;
  detachFromTransport(state, unit);
  unit.col = to.col;
  unit.row = to.row;
  unit.movesLeft = 0;
  unit.actedThisTurn = true;

  events.push({ type: "unit_unloaded", unitId: unit.id, transportId, to });
  return { ok: true };
}

export function execParadropUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  to: HexCoord,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  const uDef = UNIT_TYPES[unit.type];
  if (!uDef.paratroopersRange || uDef.paratroopersRange <= 0) {
    return { ok: false, reason: `${uDef.name} cannot paradrop` };
  }
  if (unit.paradroppedThisTurn) return { ok: false, reason: "Unit already paradropped this turn" };
  if (unit.movesLeft < SINGLE_MOVE) return { ok: false, reason: "Requires full movement to paradrop" };

  const startCity = findCityAt(state, unit);
  const startTile = state.tiles[hexToIndex(unit, state.topology)]!;
  if ((!startCity || startCity.ownerId !== playerId) && !startTile.extras.has("airbase")) {
    return { ok: false, reason: "Must paradrop from a friendly city or airbase" };
  }

  const dist = hexDistance(unit, to, state.topology);
  if (dist < 1 || dist > uDef.paratroopersRange) {
    return { ok: false, reason: `Paradrop target out of range (max ${uDef.paratroopersRange})` };
  }
  const toTile = state.tiles[hexToIndex(to, state.topology)];
  if (!toTile || TERRAINS[toTile.terrain].isWater) {
    return { ok: false, reason: "Cannot paradrop onto water" };
  }
  if (hasNonAlliedForeignUnitsAt(state, to, playerId)) {
    return { ok: false, reason: "Cannot paradrop onto occupied enemy tile" };
  }

  const from = { col: unit.col, row: unit.row };
  unit.col = to.col;
  unit.row = to.row;
  unit.movesLeft = 0;
  unit.actedThisTurn = true;
  unit.paradroppedThisTurn = true;

  events.push({ type: "unit_paradropped", unitId: unit.id, from, to });
  if (toTile.extras.has("barb_camp")) {
    resolveBarbarianCampCapture(state, unit, events);
  }
  return { ok: true };
}

export function execDetonateNuke(
  state: GameState,
  playerId: number,
  unitId: number,
  target: HexCoord,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  const uDef = UNIT_TYPES[unit.type];
  if (!uDef.isNuclear) return { ok: false, reason: `${uDef.name} is not a nuclear weapon` };
  if (hexDistance(unit, target, state.topology) > 1) {
    return { ok: false, reason: "Nuclear target must be on or adjacent to the missile" };
  }
  resolveNuclearStrike(state, unit, target, events);
  return { ok: true };
}

export function execUpgradeUnit(
  state: GameState,
  playerId: number,
  unitId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!player || !unit) return { ok: false, reason: "Unit not found" };
  const city = findCityAt(state, unit);
  if (!city || city.ownerId !== playerId) {
    return { ok: false, reason: "Unit must be inside an owned city to upgrade" };
  }
  const target = getUpgradeTarget(unit.type, player.knownTechs);
  if (!target) return { ok: false, reason: `No available upgrade for ${UNIT_TYPES[unit.type].name}` };
  const cost = getUnitUpgradeCost(unit.type, target, player.knownTechs.has("invention"));
  if (player.gold < cost) return { ok: false, reason: `Insufficient gold to upgrade (need ${cost}g)` };

  const oldType = unit.type;
  const newDef = UNIT_TYPES[target];
  player.gold -= cost;
  unit.type = target;
  unit.hp = newDef.hitpoints;
  unit.movesLeft = 0;
  unit.actedThisTurn = true;
  unit.fuelLeft = newDef.fuel;

  events.push({
    type: "unit_upgraded",
    unitId: unit.id,
    ownerId: playerId,
    fromType: oldType,
    toType: target,
    costGold: cost,
  });
  return { ok: true };
}

export function getProductionCategory(target: ProductionTarget): "unit" | "improvement" | "wonder" {
  if (target.kind === "unit") return "unit";
  const bDef = BUILDINGS[target.id];
  return bDef.isGreatWonder || bDef.isSmallWonder ? "wonder" : "improvement";
}

export function execBuyProduction(
  state: GameState,
  playerId: number,
  cityId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const city = state.cities.get(cityId);
  if (!player || !city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };
  if (city.boughtThisTurn) return { ok: false, reason: "City already rush-bought production this turn" };
  if (city.inDisorder) return { ok: false, reason: "Cannot rush-buy while city is in Civil Disorder" };
  if (city.production.kind === "building" && BUILDINGS[city.production.id].isCapitalization) {
    return { ok: false, reason: "Cannot rush-buy Coinage" };
  }

  const targetCost =
    city.production.kind === "unit"
      ? getEffectiveUnitBuildCost(city.production.id, player.nationId)
      : getEffectiveBuildingBuildCost(city.production.id, player.nationId);
  const remaining = Math.max(0, targetCost - city.shieldStock);
  if (remaining === 0) return { ok: false, reason: "Production is already funded" };

  const buyKind = getProductionCategory(city.production);
  const goldCost = getRushBuyCost(remaining, city.shieldStock, buyKind, Boolean(city.firstProductionTurn));
  if (player.gold < goldCost) return { ok: false, reason: `Insufficient gold (need ${goldCost}g)` };

  player.gold -= goldCost;
  city.shieldStock = targetCost;
  city.boughtThisTurn = true;
  events.push({
    type: "production_bought",
    cityId: city.id,
    ownerId: playerId,
    target: city.production,
    costGold: goldCost,
  });
  return { ok: true };
}

export function execDiplomatAction(
  state: GameState,
  playerId: number,
  unitId: number,
  action: DiplomatActionKind,
  opts: { targetCityId?: number; targetUnitId?: number; targetTechId?: TechId; targetBuildingId?: BuildingId },
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  if (opts.targetTechId !== undefined && !(opts.targetTechId in TECHS)) {
    return { ok: false, reason: "Unknown target technology" };
  }
  if (opts.targetBuildingId !== undefined && !(opts.targetBuildingId in BUILDINGS)) {
    return { ok: false, reason: "Unknown target building" };
  }
  return executeDiplomatAction(
    state,
    {
      unit,
      action,
      targetCityId: opts.targetCityId,
      targetUnitId: opts.targetUnitId,
      targetTechId: opts.targetTechId,
      targetBuildingId: opts.targetBuildingId,
    },
    events,
  );
}

export function execEstablishTradeRoute(
  state: GameState,
  playerId: number,
  unitId: number,
  targetCityId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!player || !unit) return { ok: false, reason: "Unit not found" };
  const uDef = UNIT_TYPES[unit.type];
  if (!uDef.canEstablishTradeRoute) return { ok: false, reason: `${uDef.name} cannot establish trade routes` };
  if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

  const targetCity = state.cities.get(targetCityId);
  if (!targetCity) return { ok: false, reason: "Target city not found" };
  if (hexDistance(unit, targetCity, state.topology) > 1) {
    return { ok: false, reason: "Must be adjacent to or inside the target city" };
  }

  let homeCity = unit.homeCityId !== null ? (state.cities.get(unit.homeCityId) ?? null) : null;
  if (!homeCity || homeCity.ownerId !== playerId) {
    const ownCities = [...state.cities.values()].filter((c) => c.ownerId === playerId).sort((a, b) => a.id - b.id);
    homeCity = ownCities[0] ?? null;
  }
  if (!homeCity) return { ok: false, reason: "You must own a home city to establish a trade route" };

  const installed = installTradeRoute(state, homeCity, targetCity, events);
  if (!installed.ok) return installed;

  player.gold += installed.oneTimeGold;
  state.units.delete(unit.id);
  events.push({
    type: "trade_route_established",
    cityAId: homeCity.id,
    cityBId: targetCity.id,
    ownerAId: homeCity.ownerId,
    ownerBId: targetCity.ownerId,
    tradePerTurn: installed.tradePerTurn,
    oneTimeGold: installed.oneTimeGold,
  });
  return { ok: true };
}

export function execEstablishEmbassy(
  state: GameState,
  playerId: number,
  unitId: number,
  targetCityId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!player || !unit) return { ok: false, reason: "Unit not found" };
  const uDef = UNIT_TYPES[unit.type];
  if (!uDef.canEstablishEmbassy) return { ok: false, reason: `${uDef.name} cannot establish embassies` };
  if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

  const targetCity = state.cities.get(targetCityId);
  if (!targetCity || targetCity.ownerId === playerId) return { ok: false, reason: "Target must be a foreign city" };
  if (hexDistance(unit, targetCity, state.topology) > 1) {
    return { ok: false, reason: "Must be adjacent to the target city" };
  }
  if (player.embassies.has(targetCity.ownerId)) {
    return { ok: false, reason: "Embassy already established with this nation" };
  }

  player.embassies.add(targetCity.ownerId);
  unit.movesLeft = 0;
  unit.actedThisTurn = true;
  events.push({ type: "embassy_established", viewerId: playerId, targetId: targetCity.ownerId });
  return { ok: true };
}

export function execProposeTreaty(
  state: GameState,
  playerId: number,
  toPlayerId: number,
  clauses: readonly TreatyClause[],
  events: GameEvent[],
): ActionExecResult {
  const target = state.players.get(toPlayerId);
  if (!target?.alive || target.id === playerId) return { ok: false, reason: "Invalid treaty recipient" };
  if (getDiplomaticRelation(state, playerId, target.id).state === "no_contact") {
    return { ok: false, reason: "Have not yet made contact with this nation" };
  }
  const clauseCheck = validateTreatyClauses(playerId, target.id, clauses);
  if (!clauseCheck.ok) return clauseCheck;
  const proposal = {
    id: state.nextTreatyId++,
    fromPlayerId: playerId,
    toPlayerId: target.id,
    clauses: [...clauses],
    createdTurn: state.turn,
  };
  state.treaties.set(proposal.id, proposal);
  events.push({ type: "treaty_proposed", treatyId: proposal.id, fromPlayerId: playerId, toPlayerId: target.id });
  return { ok: true };
}

export function execRespondTreaty(
  state: GameState,
  playerId: number,
  treatyId: number,
  accept: boolean,
  events: GameEvent[],
): ActionExecResult {
  const proposal = state.treaties.get(treatyId);
  if (!proposal) return { ok: false, reason: "Treaty proposal not found" };

  if (!accept) {
    if (proposal.fromPlayerId !== playerId && proposal.toPlayerId !== playerId) {
      return { ok: false, reason: "Not a party to this treaty" };
    }
    state.treaties.delete(proposal.id);
    if (playerId === proposal.toPlayerId) {
      mutateDirectedDiploMemory(state, proposal.fromPlayerId, proposal.toPlayerId, (m) => {
        m.treatiesRejected += 1;
      });
    }
    events.push({
      type: "treaty_rejected",
      treatyId: proposal.id,
      fromPlayerId: proposal.fromPlayerId,
      toPlayerId: proposal.toPlayerId,
    });
    return { ok: true };
  }

  if (proposal.toPlayerId !== playerId) {
    return { ok: false, reason: "Only the recipient can accept a treaty proposal" };
  }
  const execRes = executeTreaty(state, proposal, events);
  if (!execRes.ok) return execRes;

  state.treaties.delete(proposal.id);
  mutateDirectedDiploMemory(state, proposal.fromPlayerId, proposal.toPlayerId, (m) => {
    m.treatiesAccepted += 1;
  });
  mutateDirectedDiploMemory(state, proposal.toPlayerId, proposal.fromPlayerId, (m) => {
    m.treatiesAccepted += 1;
  });
  events.push({
    type: "treaty_accepted",
    treatyId: proposal.id,
    fromPlayerId: proposal.fromPlayerId,
    toPlayerId: proposal.toPlayerId,
  });
  recomputePlayerVision(state, proposal.fromPlayerId);
  recomputePlayerVision(state, proposal.toPlayerId);
  return { ok: true };
}

export function execDeclareWar(
  state: GameState,
  playerId: number,
  targetPlayerId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const target = state.players.get(targetPlayerId);
  if (!player || !target?.alive || target.id === playerId) {
    return { ok: false, reason: "Invalid target nation" };
  }
  const rel = getDiplomaticRelation(state, playerId, target.id).state;
  if (rel === "no_contact") return { ok: false, reason: "Have not yet made contact with this nation" };
  if (rel === "war") return { ok: false, reason: "Already at war with this nation" };
  const gov = GOVERNMENTS[player.government];
  if (gov.hasSenate && (rel === "cease_fire" || rel === "armistice" || rel === "peace")) {
    return { ok: false, reason: `The Senate blocks declaring war under ${gov.name}` };
  }

  const a = Math.min(playerId, target.id);
  const b = Math.max(playerId, target.id);
  const brokeTruce = rel === "cease_fire" || rel === "armistice";
  setDiplomaticRelation(state, a, b, "war", 0);
  mutateDirectedDiploMemory(state, target.id, playerId, (m) => {
    m.warDeclarations += 1;
    if (brokeTruce) m.brokenCeaseFires += 1;
    m.peaceTurns = 0;
  });
  mutateDirectedDiploMemory(state, playerId, target.id, (m) => {
    m.peaceTurns = 0;
  });
  player.sharedVisionTo.delete(target.id);
  target.sharedVisionTo.delete(playerId);
  cancelTradeRoutesBetween(state, a, b, events);
  events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "war" });
  return { ok: true };
}

export function execSetCityProduction(
  state: GameState,
  playerId: number,
  cityId: number,
  production: ProductionTarget,
  buildQueue?: readonly ProductionTarget[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const city = state.cities.get(cityId);
  if (!player || !city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  const applyProductionChange = () => {
    const changed = city.production.kind !== production.kind || city.production.id !== production.id;
    if (changed && getProductionCategory(city.production) !== getProductionCategory(production)) {
      city.shieldStock = Math.floor(city.shieldStock / 2);
    }
    city.production = production;
  };

  if (buildQueue !== undefined) {
    const allItems: ProductionTarget[] = [production, ...buildQueue];
    const seenBuildings = new Set<string>(city.buildings);
    for (const item of allItems) {
      if (item.kind === "unit") {
        const check = canBuildUnitInCity(state, city, player, item.id);
        if (!check.ok) return check;
      } else {
        const bDef = BUILDINGS[item.id];
        if (!bDef.isCapitalization && seenBuildings.has(bDef.id)) {
          return { ok: false, reason: `Duplicate or already built ${bDef.name}` };
        }
        const check = canBuildBuildingInCity(state, city, player, item.id);
        if (!check.ok) return check;
        if (!bDef.isCapitalization) seenBuildings.add(bDef.id);
      }
    }
    applyProductionChange();
    city.buildQueue = [...buildQueue];
    return { ok: true };
  }

  if (production.kind === "unit") {
    const check = canBuildUnitInCity(state, city, player, production.id);
    if (!check.ok) return check;
  } else {
    const check = canBuildBuildingInCity(state, city, player, production.id);
    if (!check.ok) return check;
  }
  applyProductionChange();
  return { ok: true };
}

export function execSetCityCultureTarget(
  state: GameState,
  playerId: number,
  cityId: number,
  tileIdx: number | null,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  if (tileIdx === null) {
    city.cultureTargetTileIdx = null;
    return { ok: true };
  }
  const expandable = getCultureExpandableTileIndices(state, city);
  if (!expandable.includes(tileIdx)) {
    return { ok: false, reason: `Tile ${tileIdx} is not eligible for cultural expansion` };
  }
  city.cultureTargetTileIdx = tileIdx;
  return { ok: true };
}

export function execSetCityGovernorFocus(
  state: GameState,
  playerId: number,
  cityId: number,
  focus: CityGovernorFocus,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };
  city.governorFocus = focus;
  city.manualWorkers = false;
  assignCityWorkers(state, city);
  return { ok: true };
}

export function execSetCityWorkers(
  state: GameState,
  playerId: number,
  cityId: number,
  tileIndices: readonly number[] | null,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  if (tileIndices === null) {
    city.manualWorkers = false;
    assignCityWorkers(state, city);
    return { ok: true };
  }
  if (tileIndices.length > city.size) return { ok: false, reason: "Too many citizens assigned" };
  const workable = new Set(getWorkableTileIndices(state, city));
  const unique = new Set<number>();
  for (const idx of tileIndices) {
    if (!workable.has(idx) || unique.has(idx)) return { ok: false, reason: `Tile ${idx} is not workable` };
    unique.add(idx);
  }
  city.manualWorkers = true;
  city.workedTileIndices = [...unique];
  reconcileCityCitizens(state, city);
  return { ok: true };
}

export function execSetCitySpecialists(
  state: GameState,
  playerId: number,
  cityId: number,
  specialists: Readonly<CitySpecialists>,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  const { entertainer, taxman, scientist } = specialists;
  if (entertainer < 0 || taxman < 0 || scientist < 0) {
    return { ok: false, reason: "Specialist counts cannot be negative" };
  }
  const totalSpec = entertainer + taxman + scientist;
  if (totalSpec > city.size) return { ok: false, reason: "Too many specialists for city size" };

  city.manualWorkers = true;
  city.specialists = {
    entertainer: Math.floor(entertainer),
    taxman: Math.floor(taxman),
    scientist: Math.floor(scientist),
  };
  while (city.workedTileIndices.length + totalSpec > city.size && city.workedTileIndices.length > 0) {
    city.workedTileIndices.pop();
  }
  return { ok: true };
}

export function execSetResearch(state: GameState, playerId: number, techId: TechId): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if (!(techId in TECHS)) return { ok: false, reason: `Unknown technology ${String(techId)}` };
  if (!canResearchTech(techId, player.knownTechs)) return { ok: false, reason: `Cannot research ${techId}` };
  player.currentResearch = techId;
  if (player.researchGoal === techId) player.researchGoal = null;
  return { ok: true };
}

export function execSetResearchGoal(state: GameState, playerId: number, techId: TechId | null): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if (techId === null) {
    player.researchGoal = null;
    return { ok: true };
  }
  if (!(techId in TECHS)) return { ok: false, reason: `Unknown technology ${String(techId)}` };
  if (player.knownTechs.has(techId)) return { ok: false, reason: `${techId} is already researched` };
  player.researchGoal = techId;
  const chain = getMissingPrereqChain(techId, player.knownTechs);
  if (!player.currentResearch || !chain.includes(player.currentResearch)) {
    const next = getNextTechForGoal(techId, player.knownTechs);
    if (next) player.currentResearch = next;
  }
  return { ok: true };
}

export function execSetTaxRates(
  state: GameState,
  playerId: number,
  tax: number,
  luxury: number,
  science: number,
): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if (player.government === "anarchy") return { ok: false, reason: "Cannot change tax rates during Anarchy" };
  const gov = GOVERNMENTS[player.government];
  if (tax + luxury + science !== 100) return { ok: false, reason: "Rates must sum to 100" };
  if (
    tax < 0 ||
    luxury < 0 ||
    science < 0 ||
    tax > gov.maxRatePct ||
    luxury > gov.maxRatePct ||
    science > gov.maxRatePct
  ) {
    return { ok: false, reason: `Rates must be between 0 and ${gov.maxRatePct}` };
  }
  player.taxRate = tax;
  player.luxuryRate = luxury;
  player.scienceRate = science;
  return { ok: true };
}

export function execStartRevolution(
  state: GameState,
  playerId: number,
  targetGovernment: Exclude<GovernmentId, "anarchy">,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if ((targetGovernment as string) === "anarchy" || !(targetGovernment in GOVERNMENTS)) {
    return { ok: false, reason: `Invalid target government ${String(targetGovernment)}` };
  }
  const targetGov = GOVERNMENTS[targetGovernment];
  const hasLiberty = hasActiveWonder(state, playerId, "statue_of_liberty");
  if (!hasLiberty && targetGov.techReq && !player.knownTechs.has(targetGov.techReq)) {
    return { ok: false, reason: `Requires tech ${targetGov.techReq}` };
  }
  if (player.government === targetGovernment) return { ok: false, reason: "Already in this government" };
  if (hasLiberty) {
    player.government = targetGovernment;
    player.targetGovernment = null;
    player.anarchyTurnsLeft = 0;
    clampRatesForGovernment(player);
    events.push({ type: "government_changed", playerId, government: player.government });
    return { ok: true };
  }
  if (player.government === "anarchy") {
    player.targetGovernment = targetGovernment;
    return { ok: true };
  }
  player.government = "anarchy";
  player.targetGovernment = targetGovernment;
  player.anarchyTurnsLeft = 1;
  events.push({ type: "government_changed", playerId, government: "anarchy" });
  return { ok: true };
}
