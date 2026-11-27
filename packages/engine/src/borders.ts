import {
  BARBARIAN_PLAYER_ID,
  FORTRESS_BORDER_RADIUS,
  hexDistance,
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
 * Cumulative city culture required to claim the `(claimedCount + 1)`-th individual outer tile.
 * Incremental costs: 10, 15, 20, 25, ... (cumulative: 10, 25, 45, 70, 100, ...).
 */
export function getNextCultureTileThreshold(claimedCount: number): number {
  const k = Math.max(0, claimedCount);
  return 10 * (k + 1) + (5 * k * (k + 1)) / 2;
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
 * one or more additional tiles. Uses the player's selected `cultureTargetTileIdx`
 * when valid, otherwise deterministically picks the highest-yield unowned tile in radius 2.
 */
export function processCityCultureExpansion(state: GameState, city: CityState): number | null {
  if (!city.claimedTileIndices) {
    city.claimedTileIndices = [];
  }
  let lastClaimed: number | null = null;
  let expanded = false;

  while (city.culture >= getNextCultureTileThreshold(city.claimedTileIndices.length)) {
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
    expanded = true;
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

  if (expanded) {
    recomputeBorders(state);
  }
  return lastClaimed;
}

/**
 * Computes a city's border projection radius in hex rings,
 * scaling with city size and accumulated culture per civ2civ3 `[borders]` rules.
 */
export function getCityBorderRadius(city: CityState): number {
  let radius = 1;
  if (city.size >= 3 || city.culture >= 20) radius = 2;
  if (city.size >= 8 || city.culture >= 100) radius = 3;
  if (city.size >= 14 || city.culture >= 400) radius = 4;
  return radius;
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
 * - Outer tiles up to each city's border radius are claimed by the highest
 *   `strength / (dist^2 + 1)` source, breaking ties deterministically by lowest source ID.
 * - Fortresses owned by a player project a 1-ring border (radius = FORTRESS_BORDER_RADIUS)
 *   with lower base strength (60) than cities so cities take precedence over frontier forts.
 */
export function recomputeBorders(state: GameState): void {
  const n = state.tiles.length;
  const bestOwner = new Array<number | null>(n).fill(null);
  const bestPriority = new Int8Array(n); // 2 = city permanent (dist <= 1), 1 = city outer, 0 = fortress
  const bestScore = new Float64Array(n);
  const bestSourceId = new Int32Array(n).fill(0x7fffffff);

  const claim = (
    idx: number,
    ownerId: number,
    priority: number,
    score: number,
    sourceId: number,
  ) => {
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
    if (!owner || !owner.alive) continue;

    const radius = getCityBorderRadius(city);
    const strength = getCityBorderStrength(city);
    for (const hex of hexSpiral(city, radius, state.topology)) {
      const idx = hexToIndex(hex, state.topology);
      const dist = hexDistance(city, hex, state.topology);
      const priority = dist <= 1 ? 2 : 1;
      const score = (strength * 100) / (dist * dist + 1);
      claim(idx, city.ownerId, priority, score, city.id);
    }

    // Individually culture-claimed outer tiles (dist >= 2)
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
    if (!owner || !owner.alive) continue;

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
