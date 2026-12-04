import {
  BARBARIAN_RANSOM_GOLD,
  BUILDINGS,
  type BuildingId,
  FORTRESS_BUILD_TURNS,
  FORTRESS_TECH_REQ,
  getUnitUpgradeCost,
  getUpgradeTarget,
  type HexCoord,
  hexDistance,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  NATIONS,
  PALACE_WONDER_BIT,
  SINGLE_MOVE,
  TECHS,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  type TechId,
  TILE_EXTRAS,
  type TileExtraId,
  UNIT_TYPES,
} from "@metis/shared";
import { recomputeBorders } from "../borders";
import { assignCityWorkers, canFoundCityAt } from "../city";
import {
  canUnitAttackTarget,
  findCityAt,
  resolveBombard,
  resolveCombat,
  resolveNuclearStrike,
  selectBestDefender,
} from "../combat";
import {
  areAllied,
  areAtWar,
  canAttackPlayer,
  canEnterForeignTerritory,
  installTradeRoute,
  pruneInvalidTradeRoutesForCity,
} from "../diplomacy";
import { executeDiplomatAction } from "../espionage";
import { getStepMoveCost } from "../pathfinding";
import type { DiplomatActionKind, GameEvent, GameState, WorkerTaskKind } from "../state";
import { destroyCitySmallWondersOnCapture, hasSmallWonder } from "../wonders";
import { destroyPlayerSpaceship, ensureCityCenterInfra, resolveBarbarianCampCapture } from "../world-systems";
import {
  type ActionExecResult,
  detachFromTransport,
  getOwnedUnit,
  hasEnemyUnitsAt,
  hasIrrigationSource,
  hasNonAlliedForeignUnitsAt,
  isAirRefuelPoint,
  isMoveBlockedByZoc,
  removeUnitAndCargo,
  syncTransportCargo,
} from "./shared";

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

  if (!canEnterForeignTerritory(state, playerId, toTile.ownerId, unit.type)) {
    return { ok: false, reason: "Open Borders required to enter foreign territory" };
  }

  if (isMoveBlockedByZoc(state, playerId, unit, { col: unit.col, row: unit.row }, to)) {
    return { ok: false, reason: "Movement blocked by enemy Zone of Control" };
  }

  const player = state.players.get(playerId);
  const cityAtDest = findCityAt(state, to);
  const hasFriendlyCity =
    cityAtDest !== null && (cityAtDest.ownerId === playerId || areAllied(state, playerId, cityAtDest.ownerId));
  const cost = getStepMoveCost(
    unit.type,
    fromTile,
    {
      terrain: toTile.terrain,
      extras: toTile.extras,
      hasFriendlyCity,
    },
    player ? { knownTechs: player.knownTechs } : undefined,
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
        destroyPlayerSpaceship(state, oldOwnerId, "capital_lost", events);
      }
      destroyCitySmallWondersOnCapture(state, foreignCity, oldOwnerId, playerId, events);
      pruneInvalidTradeRoutesForCity(state, foreignCity, events);
      assignCityWorkers(state, foreignCity);
      recomputeBorders(state);
      events.push({
        type: "city_captured",
        cityId: foreignCity.id,
        oldOwnerId,
        newOwnerId: playerId,
        coord: { col: foreignCity.col, row: foreignCity.row },
      });
    }
  }

  const from = { col: unit.col, row: unit.row };
  const uDefMove = UNIT_TYPES[unit.type];
  const landWaterTransition =
    isLandClass(uDefMove.unitClass) && TERRAINS[fromTile.terrain].isWater !== TERRAINS[toTile.terrain].isWater;
  unit.col = to.col;
  unit.row = to.row;
  // Civ 5-style embarkation: stepping land <-> water ends the unit's movement for this turn
  unit.movesLeft = landWaterTransition ? 0 : Math.max(0, unit.movesLeft - cost);
  unit.fortified = false;
  unit.workerTask = null;
  unit.actedThisTurn = true;

  syncTransportCargo(state, unit);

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
            destroyPlayerSpaceship(state, oldOwnerId, "capital_lost", events);
          }
          destroyCitySmallWondersOnCapture(state, enemyCity, oldOwnerId, playerId, events);
          pruneInvalidTradeRoutesForCity(state, enemyCity, events);
          assignCityWorkers(state, enemyCity);
          recomputeBorders(state);
          events.push({
            type: "city_captured",
            cityId: enemyCity.id,
            oldOwnerId,
            newOwnerId: playerId,
            coord: { col: enemyCity.col, row: enemyCity.row },
          });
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
    smallWonderMask: isFirstCity ? PALACE_WONDER_BIT : 0,
    workedTileIndices: [],
    specialists: { entertainer: 0, taxman: 0, scientist: 0 },
    manualWorkers: false,
    culture: 0,
    celebrating: false,
    inDisorder: false,
    disorderTurns: 0,
    tradeRoutes: [],
  };
  if (isFirstCity) {
    player.smallWonderMask |= PALACE_WONDER_BIT;
  }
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
  if (!uDef.canWorkTiles) {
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
  let adjustedTurns = Math.max(1, Math.ceil(turns / speed));
  // Appian Way: workers build roads and forts 2x faster (-50% turns, min 1)
  if ((task === "road" || task === "fortress") && hasSmallWonder(player, "appian_way")) {
    adjustedTurns = Math.max(1, Math.floor(adjustedTurns / 2));
  }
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
    const isWonder = city.production.kind === "building" && BUILDINGS[city.production.id].isSmallWonder;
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

export const PILLAGEABLE_EXTRAS: readonly TileExtraId[] = [
  "farmland",
  "irrigation",
  "mine",
  "maglev",
  "railroad",
  "road",
  "fortress",
  "airbase",
];

export function getPillageGoldReward(extra: TileExtraId): number {
  switch (extra) {
    case "farmland":
      return 20;
    case "irrigation":
    case "mine":
    case "fortress":
    case "airbase":
      return 15;
    case "railroad":
    case "maglev":
      return 10;
    case "road":
      return 5;
    default:
      return 5;
  }
}

export function execPillageTile(
  state: GameState,
  playerId: number,
  unitId: number,
  events: GameEvent[],
): ActionExecResult {
  const unit = getOwnedUnit(state, playerId, unitId);
  if (!unit) return { ok: false, reason: "Unit not found" };
  if (unit.movesLeft <= 0) return { ok: false, reason: "No moves left" };
  const uDef = UNIT_TYPES[unit.type];
  if (!isLandClass(uDef.unitClass) || uDef.attack <= 0 || uDef.canFoundCity || uDef.canWorkTiles) {
    return { ok: false, reason: "Unit cannot pillage" };
  }
  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  if (TERRAINS[tile.terrain].isWater) return { ok: false, reason: "Cannot pillage water tile" };
  if (findCityAt(state, unit)) return { ok: false, reason: "Cannot pillage a city tile" };
  if (tile.ownerId === playerId) return { ok: false, reason: "Cannot pillage own tile" };
  if (tile.ownerId !== null && !areAtWar(state, playerId, tile.ownerId)) {
    return { ok: false, reason: "Must be at war to pillage foreign tile" };
  }
  let targetExtra: TileExtraId | null = null;
  for (const extra of PILLAGEABLE_EXTRAS) {
    if (tile.extras.has(extra)) {
      targetExtra = extra;
      break;
    }
  }
  if (!targetExtra) return { ok: false, reason: "No pillageable improvement on tile" };
  tile.extras.delete(targetExtra);
  const goldGained = tile.ownerId !== null ? getPillageGoldReward(targetExtra) : 0;
  if (goldGained > 0) {
    const player = state.players.get(playerId);
    if (player) player.gold += goldGained;
  }
  unit.movesLeft = Math.max(0, unit.movesLeft - 1);
  unit.fortified = false;
  unit.actedThisTurn = true;
  events.push({
    type: "tile_pillaged",
    coord: { col: unit.col, row: unit.row },
    extra: targetExtra,
    pillagerId: unit.id,
    goldGained,
  });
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

  events.push({ type: "unit_loaded", unitId: unit.id, transportId: transport.id, ownerId: playerId });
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
  let cost = getUnitUpgradeCost(unit.type, target, player.knownTechs.has("invention"));
  if (hasSmallWonder(player, "military_academy")) {
    cost = Math.floor(cost / 2);
  }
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
