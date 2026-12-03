/**
 * Centralized Small Wonder (12 + Palace), Building Requirement, and Unit Movement/Production helpers.
 * All Small Wonder ownership checks operate in O(1) against flat u16 `smallWonderMask` bitmasks.
 */

import {
  BUILDINGS,
  type BuildingId,
  getSmallWonderBit,
  hasSmallWonderBit,
  hexNeighbors,
  hexToIndex,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import { getDiplomaticRelation } from "./diplomacy";
import type { CityState, GameEvent, GameState, PlayerState } from "./state";

/**
 * Returns true if `player` currently owns Small Wonder `wonderId` (O(1) bitmask check).
 */
export function hasSmallWonder(player: PlayerState, wonderId: BuildingId): boolean {
  return hasSmallWonderBit(player.smallWonderMask, wonderId);
}

/**
 * Returns true if `city` itself currently houses Small Wonder `wonderId` (O(1) bitmask check).
 */
export function cityHasSmallWonder(city: CityState, wonderId: BuildingId): boolean {
  return hasSmallWonderBit(city.smallWonderMask, wonderId);
}

/**
 * Recomputes a player's `smallWonderMask` from their owned cities' `smallWonderMask` bits.
 */
export function recomputePlayerSmallWonderMask(state: GameState, playerId: number): number {
  let mask = 0;
  for (const city of state.cities.values()) {
    if (city.ownerId === playerId) {
      mask |= city.smallWonderMask;
    }
  }
  const player = state.players.get(playerId);
  if (player) {
    player.smallWonderMask = mask;
  }
  return mask;
}

/**
 * Computes a city's `smallWonderMask` from its `buildings` set (useful for deserialization/sync).
 */
export function computeCitySmallWonderMask(buildings: ReadonlySet<BuildingId> | readonly BuildingId[]): number {
  let mask = 0;
  for (const bId of buildings) {
    mask |= getSmallWonderBit(bId);
  }
  return mask;
}

/**
 * Returns true if `city` itself contains `buildingId` and it is not obsolete for its owner.
 */
export function cityHasActiveBuilding(state: GameState, city: CityState, buildingId: BuildingId): boolean {
  if (!city.buildings.has(buildingId)) return false;
  const bDef = BUILDINGS[buildingId];
  if (bDef.isSmallWonder) return true;
  const owner = state.players.get(city.ownerId);
  if (bDef.obsoleteBy && owner?.knownTechs.has(bDef.obsoleteBy)) return false;
  return true;
}

/**
 * Computes effective whole-move rate for a unit owned by `owner`, including:
 * - Nuclear: +8 with Advanced Flight, +8 with Rocketry (civ2civ3 effects.ruleset)
 * - Sea: +1 with Nuclear Power
 */
export function getEffectiveMoveRate(_state: GameState, owner: PlayerState, unitType: UnitTypeId): number {
  const def = UNIT_TYPES[unitType];
  let moves = def.moveRate;

  if (unitType === "nuclear") {
    if (owner.knownTechs.has("advanced_flight")) moves += 8;
    if (owner.knownTechs.has("rocketry")) moves += 8;
  }

  if (def.unitClass === "sea" && owner.knownTechs.has("nuclear_power")) {
    moves += 1;
  }

  return moves;
}

/**
 * Returns the maximum population `city` can grow to based on Aqueduct / Sewer System buildings.
 */
export function getCityMaxSize(city: CityState): number {
  const hasAqueduct =
    city.buildings.has("aqueduct") || city.buildings.has("aqueduct_lake") || city.buildings.has("aqueduct_river");
  if (!hasAqueduct) return 8;
  if (!city.buildings.has("sewer_system")) return 12;
  return 99;
}

export function isCityAdjacentToOcean(state: GameState, city: CityState): boolean {
  for (const n of hexNeighbors(city, state.topology)) {
    const t = state.tiles[hexToIndex(n, state.topology)]!;
    if (t.terrain === "ocean" || t.terrain === "deep_ocean") return true;
  }
  return false;
}

export function isCityAdjacentToLake(state: GameState, city: CityState): boolean {
  for (const n of hexNeighbors(city, state.topology)) {
    const t = state.tiles[hexToIndex(n, state.topology)]!;
    if (t.terrain === "lake") return true;
  }
  return false;
}

export function isCityAdjacentToRiver(state: GameState, city: CityState): boolean {
  const center = state.tiles[hexToIndex(city, state.topology)]!;
  if (center.extras.has("river")) return true;
  for (const n of hexNeighbors(city, state.topology)) {
    const t = state.tiles[hexToIndex(n, state.topology)]!;
    if (t.extras.has("river")) return true;
  }
  return false;
}

/**
 * Validates whether `city` (owned by `owner`) is legally allowed to build `buildingId`.
 */
export function canBuildBuildingInCity(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  buildingId: BuildingId,
): { ok: true } | { ok: false; reason: string } {
  const bDef = BUILDINGS[buildingId];
  if (bDef.isCapitalization) return { ok: true };

  if (city.buildings.has(buildingId)) {
    return { ok: false, reason: `${bDef.name} already built in this city` };
  }
  if (bDef.techReq && !owner.knownTechs.has(bDef.techReq)) {
    return { ok: false, reason: `Requires technology ${bDef.techReq}` };
  }
  if (bDef.buildingReq && !city.buildings.has(bDef.buildingReq)) {
    return { ok: false, reason: `Requires ${BUILDINGS[bDef.buildingReq].name}` };
  }
  if (bDef.obsoleteBy && !bDef.isSmallWonder && owner.knownTechs.has(bDef.obsoleteBy)) {
    return { ok: false, reason: `${bDef.name} is obsolete` };
  }
  if (bDef.isSmallWonder) {
    // Palace can be rebuilt in another city to relocate the capital; all other Small Wonders are max 1 per player.
    if (buildingId !== "palace" && hasSmallWonder(owner, buildingId)) {
      return { ok: false, reason: `You already own ${bDef.name}` };
    }
    for (const c of state.cities.values()) {
      if (
        c.id !== city.id &&
        c.ownerId === owner.id &&
        c.production.kind === "building" &&
        c.production.id === buildingId
      ) {
        return { ok: false, reason: `${bDef.name} is already being built in ${c.name}` };
      }
    }
  }
  if (bDef.requiresAdjacentOcean && !isCityAdjacentToOcean(state, city)) {
    return { ok: false, reason: `${bDef.name} requires adjacent ocean` };
  }
  if (bDef.requiresAdjacentLake && !isCityAdjacentToLake(state, city)) {
    return { ok: false, reason: `${bDef.name} requires adjacent lake` };
  }
  if (bDef.requiresAdjacentRiver && !isCityAdjacentToRiver(state, city)) {
    return { ok: false, reason: `${bDef.name} requires adjacent river` };
  }
  if (bDef.forbidsAdjacentRiverOrLake && (isCityAdjacentToRiver(state, city) || isCityAdjacentToLake(state, city))) {
    return { ok: false, reason: `Use Aqueduct (River/Lake) instead` };
  }
  if (bDef.minCitySize && city.size < bDef.minCitySize) {
    return { ok: false, reason: `${bDef.name} requires city size >= ${bDef.minCitySize}` };
  }
  // Aqueduct variants are mutually exclusive
  if (
    (buildingId === "aqueduct" || buildingId === "aqueduct_lake" || buildingId === "aqueduct_river") &&
    (city.buildings.has("aqueduct") || city.buildings.has("aqueduct_lake") || city.buildings.has("aqueduct_river"))
  ) {
    return { ok: false, reason: "City already has an Aqueduct" };
  }
  if (bDef.requiredBuildings) {
    for (const reqB of bDef.requiredBuildings) {
      if (!city.buildings.has(reqB)) {
        return { ok: false, reason: `${bDef.name} requires ${BUILDINGS[reqB].name}` };
      }
    }
  }
  // Space parts require Space Flight tech + their own techReq + requiredBuildings + available slots
  if (bDef.isSpacePart) {
    if (!owner.knownTechs.has("space_flight")) {
      return { ok: false, reason: "Requires Space Flight technology" };
    }
    const ss = owner.spaceship;
    if (ss.launched) {
      return { ok: false, reason: "Spaceship has already been launched" };
    }
    const hasSlot =
      bDef.isSpacePart === "structural"
        ? ss.structurals < 32
        : bDef.isSpacePart === "component"
          ? ss.propulsion < 8 || ss.fuel < 8
          : ss.habitation < 4 || ss.lifeSupport < 4 || ss.solarPanel < 4;
    if (!hasSlot) {
      return { ok: false, reason: `Maximum ${bDef.name}s already built` };
    }
  }

  return { ok: true };
}

/**
 * Validates whether `city` (owned by `owner`) is legally allowed to produce `unitType`.
 */
export function canBuildUnitInCity(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  unitType: UnitTypeId,
): { ok: true } | { ok: false; reason: string } {
  const uDef = UNIT_TYPES[unitType];
  if (uDef.unbuildable) {
    return { ok: false, reason: `${uDef.name} cannot be built` };
  }
  if (uDef.techReq && !owner.knownTechs.has(uDef.techReq)) {
    return { ok: false, reason: `Requires technology ${uDef.techReq}` };
  }
  if (uDef.govReq && owner.government !== uDef.govReq) {
    return { ok: false, reason: `${uDef.name} requires ${uDef.govReq}` };
  }
  if (uDef.isNuclear && !owner.knownTechs.has("nuclear_fission")) {
    return { ok: false, reason: "Nuclear requires Nuclear Fission technology" };
  }
  if (isSeaClass(uDef.unitClass) && !isCityAdjacentToOcean(state, city) && !isCityAdjacentToLake(state, city)) {
    return { ok: false, reason: `${uDef.name} requires a coastal city` };
  }
  // If obsoleted by a unit whose techReq the player already knows, cannot build obsolete unit
  if (uDef.obsoleteBy) {
    const obsDef = UNIT_TYPES[uDef.obsoleteBy];
    if (!obsDef.unbuildable && (!obsDef.techReq || owner.knownTechs.has(obsDef.techReq))) {
      return { ok: false, reason: `${uDef.name} is obsoleted by ${obsDef.name}` };
    }
  }
  return { ok: true };
}

/**
 * Immediate one-time hooks when a Small Wonder finishes in `city`.
 */
export function onSmallWonderCompleted(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  buildingId: BuildingId,
  events: GameEvent[],
): void {
  const bDef = BUILDINGS[buildingId];
  if (!bDef.isSmallWonder) return;

  const bit = getSmallWonderBit(buildingId);
  city.smallWonderMask |= bit;
  owner.smallWonderMask |= bit;

  if (buildingId !== "palace") {
    events.push({ type: "wonder_built", buildingId, cityId: city.id, ownerId: owner.id });
  }

  // Intelligence Agency: establish automatic embassies with all contacted alive players
  if (buildingId === "intelligence_agency") {
    for (const pid of state.playerOrder) {
      if (pid === owner.id) continue;
      const other = state.players.get(pid);
      if (!other?.alive || other.isBarbarian) continue;
      if (getDiplomaticRelation(state, owner.id, pid).state === "no_contact") continue;
      if (!owner.embassies.has(pid)) {
        owner.embassies.add(pid);
        events.push({ type: "embassy_established", viewerId: owner.id, targetId: pid });
      }
    }
  }
}

/**
 * Destroys all non-Palace Small Wonders housed in `city` when ownership changes (capture, revolt, or trade).
 * Clears their bits from both `city.smallWonderMask` and `previousOwner.smallWonderMask`, and emits `wonder_destroyed`.
 * The previous owner may subsequently rebuild any destroyed Small Wonder in another city.
 */
export function destroyCitySmallWondersOnCapture(
  state: GameState,
  city: CityState,
  previousOwnerId: number,
  conquerorId: number,
  events: GameEvent[],
): void {
  const prevOwner = state.players.get(previousOwnerId);
  const toDestroy: BuildingId[] = [];
  for (const bId of city.buildings) {
    if (BUILDINGS[bId].isSmallWonder && bId !== "palace") {
      toDestroy.push(bId);
    }
  }
  toDestroy.sort();
  for (const bId of toDestroy) {
    city.buildings.delete(bId);
    const bit = getSmallWonderBit(bId);
    city.smallWonderMask &= ~bit;
    if (prevOwner) {
      prevOwner.smallWonderMask &= ~bit;
    }
    events.push({
      type: "wonder_destroyed",
      buildingId: bId,
      cityId: city.id,
      previousOwnerId,
      conquerorId,
    });
  }
  // Ensure Palace is not transferred to the conqueror
  if (city.buildings.has("palace")) {
    city.buildings.delete("palace");
    city.smallWonderMask &= ~getSmallWonderBit("palace");
    if (prevOwner) {
      prevOwner.smallWonderMask &= ~getSmallWonderBit("palace");
      // Relocate Palace to the previous owner's highest-size remaining city (deterministic tie-break by lowest id)
      let nextCap: CityState | null = null;
      for (const c of state.cities.values()) {
        if (c.id !== city.id && c.ownerId === previousOwnerId) {
          if (!nextCap || c.size > nextCap.size || (c.size === nextCap.size && c.id < nextCap.id)) {
            nextCap = c;
          }
        }
      }
      if (nextCap) {
        nextCap.buildings.add("palace");
        nextCap.smallWonderMask |= getSmallWonderBit("palace");
        prevOwner.smallWonderMask |= getSmallWonderBit("palace");
      }
    }
  }
}

export function isCityOnWater(state: GameState, city: CityState): boolean {
  const tile = state.tiles[hexToIndex(city, state.topology)]!;
  return TERRAINS[tile.terrain].isWater || isCityAdjacentToOcean(state, city) || isCityAdjacentToLake(state, city);
}
