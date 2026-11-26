import { FORTRESS_BORDER_RADIUS, hexDistance, hexSpiral, hexToIndex } from "@arete/shared";
import type { CityState, GameState } from "./state";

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
}
