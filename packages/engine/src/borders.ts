import {
  BARBARIAN_PLAYER_ID,
  FORTRESS_BORDER_RADIUS,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  indexToHex,
  RESOURCES,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";
import type { CityState, GameState } from "./state";

const CULTURE_CLAIM_RADIUS = 2;

/**
 * Derived per-GameState border-contact matrix: maps `${ownerId}:${neighborOwnerId}` ->
 * count of tiles owned by `ownerId` that are adjacent to at least one tile owned by `neighborOwnerId`.
 * Recomputed in O(W*H) once per `recomputeBorders()` call instead of O(P^2*W*H) per attitude query.
 */
const borderContactCache = new WeakMap<GameState, Map<string, number>>();

function computeBorderContactMatrix(state: GameState): Map<string, number> {
  const contacts = new Map<string, number>();
  const seenNeighbors = new Set<number>();
  for (let i = 0; i < state.tiles.length; i++) {
    const tile = state.tiles[i]!;
    const ownerId = tile.ownerId;
    if (ownerId === null) continue;
    seenNeighbors.clear();
    for (const nb of hexNeighbors(tile, state.topology)) {
      const nbOwner = state.tiles[hexToIndex(nb, state.topology)]?.ownerId;
      if (nbOwner !== null && nbOwner !== undefined && nbOwner !== ownerId && !seenNeighbors.has(nbOwner)) {
        seenNeighbors.add(nbOwner);
        const key = `${ownerId}:${nbOwner}`;
        contacts.set(key, (contacts.get(key) ?? 0) + 1);
      }
    }
  }
  return contacts;
}

/**
 * Returns the cached count of tiles owned by `observerId` adjacent to tiles owned by `subjectId`.
 * Lazily populates the cache if `recomputeBorders()` has not yet run on this `GameState` instance.
 */
export function getSharedBorderTileCount(state: GameState, observerId: number, subjectId: number): number {
  if (observerId === subjectId) return 0;
  let contacts = borderContactCache.get(state);
  if (!contacts) {
    contacts = computeBorderContactMatrix(state);
    borderContactCache.set(state, contacts);
  }
  return contacts.get(`${observerId}:${subjectId}`) ?? 0;
}

/**
 * Invalidates the derived border-contact cache for `state` (call if `tile.ownerId` is mutated directly).
 */
export function invalidateBorderContactCache(state: GameState): void {
  borderContactCache.delete(state);
}

/**
 * Incremental culture required to claim the next outer tile:
 * 5, 10, 15, 20, 20, 20, ... (capped at 20).
 */
export function getNextCultureTileCost(claimedCount: number): number {
  return 5 + 5 * Math.min(Math.max(0, claimedCount), 3);
}

/**
 * Cumulative lifetime culture required to have claimed `claimedCount` outer tiles:
 * 0, 5, 15, 30, 50, 70, 90, ..., 210 at 12 tiles.
 */
export function getCultureTileThreshold(claimedCount: number): number {
  const k = Math.max(0, claimedCount);
  const ramp = Math.min(k, 4);
  // Sum of 5, 10, 15, 20 for the ramped part, then 20 per tile.
  return 5 * ramp + (5 * ramp * (ramp - 1)) / 2 + 20 * (k - ramp);
}

/**
 * Returns all tile indices within the city's 2-ring workable radius that are NOT currently
 * covered by the city owner's cultural borders and are not impassable (eligible as next culture target).
 */
export function getCultureExpandableTileIndices(state: GameState, city: CityState): number[] {
  const alreadyClaimed = new Set(city.claimedTileIndices ?? []);
  const result: number[] = [];
  for (const hex of hexSpiral(city, CULTURE_CLAIM_RADIUS, state.topology)) {
    const idx = hexToIndex(hex, state.topology);
    if (alreadyClaimed.has(idx)) continue;
    const tile = state.tiles[idx]!;
    if (tile.ownerId === city.ownerId) continue;
    if (TERRAINS[tile.terrain].isImpassable) continue;
    result.push(idx);
  }
  return result;
}

/**
 * Checks whether a city has accumulated enough culture to expand its borders onto
 * one or more additional tiles. Next tile costs 5/10/15/20 culture, stopping once the
 * second ring is exhausted. Uses the player's selected `cultureTargetTileIdx`
 * when valid, otherwise deterministically picks the highest-yield unowned tile in radius 2.
 */
export function processCityCultureExpansion(state: GameState, city: CityState): number | null {
  if (!city.claimedTileIndices) {
    city.claimedTileIndices = [];
  }
  let lastClaimed: number | null = null;

  while (city.culture >= getCultureTileThreshold(city.claimedTileIndices.length + 1)) {
    const expandable = getCultureExpandableTileIndices(state, city);
    if (expandable.length === 0) break;

    let chosen: number | null = null;
    if (
      city.cultureTargetTileIdx !== undefined &&
      city.cultureTargetTileIdx !== null &&
      expandable.includes(city.cultureTargetTileIdx)
    ) {
      chosen = city.cultureTargetTileIdx;
    } else {
      // Deterministically pick highest raw-yield unowned tile (tie-break by lowest index)
      let bestScore = -1;
      for (const idx of expandable) {
        const t = state.tiles[idx]!;
        const tDef = TERRAINS[t.terrain];
        const rDef = t.resource ? RESOURCES[t.resource] : null;
        const score =
          tDef.baseYield.food +
          tDef.baseYield.shields +
          tDef.baseYield.trade +
          (rDef ? rDef.bonus.food + rDef.bonus.shields + rDef.bonus.trade + 2 : 0);
        if (score > bestScore || (score === bestScore && (chosen === null || idx < chosen))) {
          bestScore = score;
          chosen = idx;
        }
      }
    }

    if (chosen === null || city.claimedTileIndices.includes(chosen)) break;
    city.claimedTileIndices.push(chosen);
    if (city.cultureTargetTileIdx === chosen) {
      city.cultureTargetTileIdx = null;
    }
    lastClaimed = chosen;
    recomputeBorders(state);
  }

  // Clear stale target if it became owned by another source (e.g. ring growth or neighbor city)
  if (
    city.cultureTargetTileIdx !== undefined &&
    city.cultureTargetTileIdx !== null &&
    state.tiles[city.cultureTargetTileIdx]?.ownerId === city.ownerId
  ) {
    city.cultureTargetTileIdx = null;
  }

  return lastClaimed;
}

/**
 * Computes a city's border strength score for resolving contested tiles.
 */
export function getCityBorderStrength(city: CityState): number {
  return 100 + city.size * 25 + Math.floor(city.culture * 2);
}

/**
 * Deterministically recomputes `tile.ownerId` across the entire map from all
 * cities and fortresses.
 *
 * Rules:
 * - City centers and their immediate ring-1 tiles are permanently claimed by the city
 *   (unless another city is directly adjacent, resolved by strength then lowest city ID).
 * - Culture-claimed outer tiles are claimed by the highest `strength / (dist^2 + 1)` source,
 *   breaking ties deterministically by lowest source ID.
 * - Fortresses owned by a player project a 1-ring border (radius = FORTRESS_BORDER_RADIUS)
 *   with lower base strength (60) than cities so cities take precedence over frontier forts.
 */
export function recomputeBorders(state: GameState): void {
  const n = state.tiles.length;
  const bestOwner = new Array<number | null>(n).fill(null);
  const bestPriority = new Int8Array(n); // 2 = city permanent (dist <= 1), 1 = city outer, 0 = fortress
  const bestScore = new Float64Array(n);
  const bestSourceId = new Int32Array(n).fill(0x7fffffff);

  const claim = (idx: number, ownerId: number, priority: number, score: number, sourceId: number) => {
    const curOwner = bestOwner[idx];
    if (curOwner === null) {
      bestOwner[idx] = ownerId;
      bestPriority[idx] = priority;
      bestScore[idx] = score;
      bestSourceId[idx] = sourceId;
      return;
    }
    const curPrio = bestPriority[idx]!;
    if (priority > curPrio) {
      bestOwner[idx] = ownerId;
      bestPriority[idx] = priority;
      bestScore[idx] = score;
      bestSourceId[idx] = sourceId;
      return;
    }
    if (priority < curPrio) return;

    const curScore = bestScore[idx]!;
    if (score > curScore || (score === curScore && sourceId < bestSourceId[idx]!)) {
      bestOwner[idx] = ownerId;
      bestScore[idx] = score;
      bestSourceId[idx] = sourceId;
    }
  };

  // 1. Cities (sorted by numeric id for strict determinism)
  const cities = [...state.cities.values()].sort((a, b) => a.id - b.id);
  for (const city of cities) {
    const owner = state.players.get(city.ownerId);
    if (!owner?.alive) continue;

    const strength = getCityBorderStrength(city);
    // City center + immediate ring are permanently claimed; outer tiles only via culture.
    for (const hex of hexSpiral(city, 1, state.topology)) {
      const idx = hexToIndex(hex, state.topology);
      const dist = hexDistance(city, hex, state.topology);
      const score = (strength * 100) / (dist * dist + 1);
      claim(idx, city.ownerId, 2, score, city.id);
    }

    // Individually culture-claimed outer tiles (second ring only)
    for (const idx of city.claimedTileIndices ?? []) {
      if (idx < 0 || idx >= n) continue;
      const hex = indexToHex(idx, state.topology);
      const dist = hexDistance(city, hex, state.topology);
      const score = (strength * 100) / (dist * dist + 1);
      claim(idx, city.ownerId, 1, score, city.id);
    }
  }

  // 2. Fortresses (deterministic tile-index order)
  for (let tileIdx = 0; tileIdx < n; tileIdx++) {
    const tile = state.tiles[tileIdx]!;
    if (!tile.extras.has("fortress") || tile.fortressOwnerId === null) continue;
    const owner = state.players.get(tile.fortressOwnerId);
    if (!owner?.alive) continue;

    for (const hex of hexSpiral(tile, FORTRESS_BORDER_RADIUS, state.topology)) {
      const idx = hexToIndex(hex, state.topology);
      const dist = hexDistance(tile, hex, state.topology);
      const score = (60 * 100) / (dist * dist + 1);
      // Use 1_000_000 + tileIdx so fortress sourceIds never collide with city IDs
      claim(idx, tile.fortressOwnerId, 0, score, 1_000_000 + tileIdx);
    }
  }

  for (let i = 0; i < n; i++) {
    state.tiles[i]!.ownerId = bestOwner[i]!;
  }
  borderContactCache.set(state, computeBorderContactMatrix(state));

  // Eject any wild animals whose tile was just enveloped by expanding cultural borders (Civ 4 invariant)
  const animals = [...state.units.values()]
    .filter((u) => u.ownerId === BARBARIAN_PLAYER_ID && UNIT_TYPES[u.type].isAnimal)
    .sort((a, b) => a.id - b.id);
  for (const animal of animals) {
    const curTile = state.tiles[hexToIndex(animal, state.topology)];
    if (!curTile || curTile.ownerId === null) continue;
    let relocated = false;
    for (const h of hexSpiral(animal, 3, state.topology)) {
      if (h.col === animal.col && h.row === animal.row) continue;
      const nt = state.tiles[hexToIndex(h, state.topology)]!;
      const ntDef = TERRAINS[nt.terrain];
      if (nt.ownerId !== null || ntDef.isWater || ntDef.isImpassable) continue;
      let occupied = false;
      for (const other of state.units.values()) {
        if (other.ownerId !== BARBARIAN_PLAYER_ID && other.col === h.col && other.row === h.row) {
          occupied = true;
          break;
        }
      }
      if (occupied) continue;
      animal.col = h.col;
      animal.row = h.row;
      relocated = true;
      break;
    }
    if (!relocated) {
      state.units.delete(animal.id);
    }
  }
}
