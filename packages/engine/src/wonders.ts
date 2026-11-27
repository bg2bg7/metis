/**
 * Centralized `civ2civ3` Wonder, Building Requirement, and Unit Movement/Production helpers.
 */

import {
  ALL_BUILDING_IDS,
  BUILDINGS,
  getAvailableTechs,
  getUpgradeTarget,
  hexNeighbors,
  hexToIndex,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
  type BuildingId,
  type TechId,
  type UnitTypeId,
} from "@arete/shared";
import { getDiplomaticRelation } from "./diplomacy";
import type { CityState, GameEvent, GameState, PlayerState } from "./state";

/**
 * Returns true if any alive player in the game has discovered `techId` (for Great Wonder obsolescence).
 */
export function isTechKnownByAnyPlayer(state: GameState, techId: TechId): boolean {
  for (const p of state.players.values()) {
    if (p.alive && p.knownTechs.has(techId)) return true;
  }
  return false;
}

/**
 * Returns true if `playerId` currently owns an active (non-obsolete) Great Wonder `wonderId`.
 */
export function hasActiveWonder(state: GameState, playerId: number, wonderId: BuildingId): boolean {
  const bDef = BUILDINGS[wonderId];
  if (!bDef.isGreatWonder) return false;
  const entry = state.builtWonders.get(wonderId);
  if (!entry || entry.ownerId !== playerId) return false;
  if (bDef.obsoleteBy && isTechKnownByAnyPlayer(state, bDef.obsoleteBy)) return false;
  return true;
}

/**
 * Returns true if `city` itself contains `buildingId` and it is not obsolete for its owner.
 */
export function cityHasActiveBuilding(state: GameState, city: CityState, buildingId: BuildingId): boolean {
  if (!city.buildings.has(buildingId)) return false;
  const bDef = BUILDINGS[buildingId];
  if (bDef.isGreatWonder) {
    return hasActiveWonder(state, city.ownerId, buildingId);
  }
  const owner = state.players.get(city.ownerId);
  if (bDef.obsoleteBy && owner?.knownTechs.has(bDef.obsoleteBy)) return false;
  return true;
}

/**
 * Returns true if the Manhattan Project has been built anywhere in the world.
 */
export function isManhattanProjectBuilt(state: GameState): boolean {
  return state.builtWonders.has("manhattan_project") || state.destroyedWonders.has("manhattan_project");
}

/**
 * Computes effective whole-move rate for a unit owned by `owner`, including:
 * - Nuclear: +8 with Advanced Flight, +8 with Rocketry (civ2civ3 effects.ruleset)
 * - Sea / Trireme: +1 with Lighthouse, +2 with Magellan's Expedition, +1 with Nuclear Power (Sea only)
 */
export function getEffectiveMoveRate(state: GameState, owner: PlayerState, unitType: UnitTypeId): number {
  const def = UNIT_TYPES[unitType];
  let moves = def.moveRate;

  if (unitType === "nuclear") {
    if (owner.knownTechs.has("advanced_flight")) moves += 8;
    if (owner.knownTechs.has("rocketry")) moves += 8;
  }

  if (isSeaClass(def.unitClass)) {
    if (hasActiveWonder(state, owner.id, "lighthouse")) moves += 1;
    if (hasActiveWonder(state, owner.id, "magellans_expedition")) moves += 2;
    if (def.unitClass === "sea" && owner.knownTechs.has("nuclear_power")) moves += 1;
  }

  return moves;
}

/**
 * Returns the maximum population `city` can grow to based on Aqueduct / Sewer System buildings.
 */
export function getCityMaxSize(city: CityState): number {
  const hasAqueduct =
    city.buildings.has("aqueduct") ||
    city.buildings.has("aqueduct_lake") ||
    city.buildings.has("aqueduct_river");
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
  if (bDef.obsoleteBy) {
    if (bDef.isGreatWonder && isTechKnownByAnyPlayer(state, bDef.obsoleteBy)) {
      return { ok: false, reason: `${bDef.name} is obsolete` };
    }
    if (!bDef.isGreatWonder && owner.knownTechs.has(bDef.obsoleteBy)) {
      return { ok: false, reason: `${bDef.name} is obsolete` };
    }
  }
  if (bDef.isGreatWonder) {
    if (state.builtWonders.has(buildingId) || state.destroyedWonders.has(buildingId)) {
      return { ok: false, reason: `${bDef.name} has already been built` };
    }
  }
  if (bDef.isSmallWonder) {
    for (const c of state.cities.values()) {
      if (c.ownerId === owner.id && c.buildings.has(buildingId)) {
        return { ok: false, reason: `You already own ${bDef.name}` };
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
  // Space parts require Apollo Program (built anywhere in world), all requiredBuildings, and available part slots
  if (bDef.requiredBuildings) {
    for (const reqB of bDef.requiredBuildings) {
      if (!city.buildings.has(reqB)) {
        return { ok: false, reason: `${bDef.name} requires ${BUILDINGS[reqB].name}` };
      }
    }
  }
  if (bDef.isSpacePart) {
    if (!state.builtWonders.has("apollo_program")) {
      return { ok: false, reason: "Requires Apollo Program" };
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
  if (uDef.isNuclear && !isManhattanProjectBuilt(state)) {
    return { ok: false, reason: "Nuclear requires the Manhattan Project" };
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
 * Immediate one-time hooks when a Great Wonder finishes in `city`.
 */
export function onWonderCompleted(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  buildingId: BuildingId,
  events: GameEvent[],
): void {
  const bDef = BUILDINGS[buildingId];
  if (!bDef.isGreatWonder) return;

  state.builtWonders.set(buildingId, { cityId: city.id, ownerId: owner.id });
  events.push({ type: "wonder_built", buildingId, cityId: city.id, ownerId: owner.id });

  // Darwin's Voyage: +2 immediate free technologies
  if (buildingId === "darwins_voyage") {
    for (let i = 0; i < 2; i++) {
      const avail = getAvailableTechs(owner.knownTechs);
      if (avail.length === 0) break;
      const chosen =
        owner.currentResearch && avail.includes(owner.currentResearch)
          ? owner.currentResearch
          : avail[0]!;
      owner.knownTechs.add(chosen);
      events.push({ type: "tech_researched", playerId: owner.id, techId: chosen });
      if (owner.currentResearch === chosen) {
        owner.currentResearch = null;
        owner.researchBulbs = 0;
      }
    }
  }

  // Marco Polo's Embassy: establish embassy with all alive players
  if (buildingId === "marco_polos_embassy") {
    for (const pid of state.playerOrder) {
      if (pid !== owner.id && state.players.get(pid)?.alive) {
        if (!owner.embassies.has(pid)) {
          owner.embassies.add(pid);
          events.push({ type: "embassy_established", viewerId: owner.id, targetId: pid });
        }
      }
    }
  }

  // Apollo Program: reveal entire map (fogged) to the owner
  if (buildingId === "apollo_program") {
    const { levels, memory } = owner.vision;
    for (let idx = 0; idx < state.tiles.length; idx++) {
      if (levels[idx] === 0) {
        levels[idx] = 1; // VIS_FOGGED
      }
      const tile = state.tiles[idx]!;
      if (!memory.has(idx)) {
        memory.set(idx, {
          terrain: tile.terrain,
          resource: tile.resource,
          extras: [...tile.extras],
          ownerId: tile.ownerId,
          citySummary: null,
        });
      }
    }
  }

  // Pivot other cities producing this now-claimed Great Wonder without losing their wonder category/shields
  for (const otherCity of state.cities.values()) {
    if (otherCity.id !== city.id && otherCity.production.kind === "building" && otherCity.production.id === buildingId) {
      const otherOwner = state.players.get(otherCity.ownerId);
      let nextProd: { kind: "building"; id: BuildingId } | null = null;

      if (otherOwner) {
        // 1. Prefer the first valid queued Great Wonder in buildQueue
        const qIdx = otherCity.buildQueue.findIndex(
          (q) =>
            q.kind === "building" &&
            BUILDINGS[q.id].isGreatWonder &&
            canBuildBuildingInCity(state, otherCity, otherOwner, q.id).ok,
        );
        if (qIdx !== -1) {
          const picked = otherCity.buildQueue.splice(qIdx, 1)[0]!;
          if (picked.kind === "building") nextProd = { kind: "building", id: picked.id };
        }

        // 2. Otherwise pick the highest-cost buildable Great Wonder so shields stay in the "wonder" category
        if (!nextProd) {
          let bestAlt: BuildingId | null = null;
          let bestCost = -1;
          for (const candId of ALL_BUILDING_IDS) {
            const candDef = BUILDINGS[candId];
            if (!candDef.isGreatWonder || candId === buildingId) continue;
            if (!canBuildBuildingInCity(state, otherCity, otherOwner, candId).ok) continue;
            if (candDef.buildCost > bestCost) {
              bestCost = candDef.buildCost;
              bestAlt = candId;
            }
          }
          if (bestAlt) {
            nextProd = { kind: "building", id: bestAlt };
          }
        }
      }

      // 3. Fallback to Coinage (capitalization) if no other Great Wonder is unlocked (never auto-building a Warrior)
      otherCity.production = nextProd ?? { kind: "building", id: "capitalization" };
      events.push({
        type: "wonder_race_lost",
        buildingId,
        cityId: otherCity.id,
        ownerId: otherCity.ownerId,
        newProduction: otherCity.production,
      });
    }
  }
}

/**
 * Per-turn start hooks for player wonders:
 * - Leonardo's Workshop: free upgrade of 1 obsolete unit per turn
 * - Great Library: gain any tech known by >= 2 other alive contacted players
 * - United Nations: heal all units +2 HP
 */
export function applyTurnStartWonderEffects(
  state: GameState,
  player: PlayerState,
  events: GameEvent[],
): void {
  // Leonardo's Workshop: upgrade 1 obsolete unit for free per turn
  if (hasActiveWonder(state, player.id, "leonardos_workshop")) {
    const ownUnits = [...state.units.values()]
      .filter((u) => u.ownerId === player.id)
      .sort((a, b) => a.id - b.id);
    for (const unit of ownUnits) {
      const target = getUpgradeTarget(unit.type, player.knownTechs);
      if (target) {
        const oldType = unit.type;
        const newDef = UNIT_TYPES[target];
        unit.type = target;
        unit.hp = Math.min(newDef.hitpoints, Math.max(unit.hp, newDef.hitpoints));
        unit.fuelLeft = newDef.fuel;
        events.push({
          type: "unit_upgraded",
          unitId: unit.id,
          ownerId: player.id,
          fromType: oldType,
          toType: target,
          costGold: 0,
        });
        break;
      }
    }
  }

  // Great Library: gain any tech known by >= 2 other contacted alive players
  if (hasActiveWonder(state, player.id, "great_library")) {
    const techCounts = new Map<TechId, number>();
    for (const pid of state.playerOrder) {
      if (pid === player.id) continue;
      const other = state.players.get(pid);
      if (!other || !other.alive) continue;
      if (getDiplomaticRelation(state, player.id, pid).state === "no_contact") continue;
      for (const t of other.knownTechs) {
        if (!player.knownTechs.has(t)) {
          techCounts.set(t, (techCounts.get(t) ?? 0) + 1);
        }
      }
    }
    const gained = [...techCounts.entries()]
      .filter(([, count]) => count >= 2)
      .map(([t]) => t)
      .sort();
    for (const techId of gained) {
      player.knownTechs.add(techId);
      events.push({ type: "tech_researched", playerId: player.id, techId });
      if (player.currentResearch === techId) {
        player.currentResearch = null;
        player.researchBulbs = 0;
      }
    }
  }

  // United Nations: +2 HP heal to all owned units
  if (hasActiveWonder(state, player.id, "united_nations")) {
    for (const unit of state.units.values()) {
      if (unit.ownerId === player.id) {
        const maxHp = UNIT_TYPES[unit.type].hitpoints;
        if (unit.hp < maxHp) {
          unit.hp = Math.min(maxHp, unit.hp + 2);
        }
      }
    }
  }
}

/**
 * Helper to check if a city has an active Hydro/Hoover Dam power source on its continent.
 */
export function cityHasHooverDam(state: GameState, city: CityState): boolean {
  if (!hasActiveWonder(state, city.ownerId, "hoover_dam")) return false;
  const entry = state.builtWonders.get("hoover_dam");
  if (!entry) return false;
  const hooverCity = state.cities.get(entry.cityId);
  if (!hooverCity) return false;
  const cTile = state.tiles[hexToIndex(city, state.topology)]!;
  const hTile = state.tiles[hexToIndex(hooverCity, state.topology)]!;
  return cTile.continentId !== 0 && cTile.continentId === hTile.continentId;
}

export function isCityOnWater(state: GameState, city: CityState): boolean {
  const tile = state.tiles[hexToIndex(city, state.topology)]!;
  return TERRAINS[tile.terrain].isWater || isCityAdjacentToOcean(state, city) || isCityAdjacentToLake(state, city);
}
