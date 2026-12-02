import { type HexCoord, hexDistance, hexNeighbors, hexToIndex, isLandClass, UNIT_TYPES } from "@metis/shared";
import { findCityAt } from "../combat";
import { areAllied, canAttackPlayer } from "../diplomacy";
import type { GameEvent, GameState, UnitState } from "../state";
import { evaluateVictoryConditions } from "../world-systems";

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

export function transferCityWonders(state: GameState, cityId: number, newOwnerId: number): void {
  for (const [bId, info] of state.builtWonders.entries()) {
    if (info.cityId === cityId) {
      state.builtWonders.set(bId, { cityId, ownerId: newOwnerId });
    }
  }
}

export function checkEliminationAndVictory(state: GameState, events: GameEvent[]): void {
  evaluateVictoryConditions(state, events);
}
