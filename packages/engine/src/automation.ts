import {
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
  type TerrainId,
  type TileExtraId,
} from "@arete/shared";
import { hasNonAlliedForeignUnitsAt } from "./actions";
import { canAttackPlayer } from "./diplomacy";
import type { GameState, PlayerState, UnitOrderAction, UnitState, WorkerTaskKind } from "./state";

export interface AutoPlanResult {
  readonly path: HexCoord[];
  readonly action?: UnitOrderAction;
}

export function isAutoWorkerCapable(unit: UnitState): boolean {
  return unit.type === "settlers" || unit.type === "workers" || unit.type === "engineers";
}

function hasVisibleAdjacentEnemy(state: GameState, player: PlayerState, coord: HexCoord): boolean {
  for (const other of state.units.values()) {
    if (other.ownerId === player.id) continue;
    if (!canAttackPlayer(state, player.id, other.ownerId)) continue;
    if (hexDistance(coord, other, state.topology) !== 1) continue;
    const idx = hexToIndex(other, state.topology);
    if (player.vision.levels[idx] === 2) {
      return true;
    }
  }
  return false;
}

function getKnownTerrain(state: GameState, player: PlayerState, idx: number): TerrainId | null {
  const level = player.vision.levels[idx] ?? 0;
  if (level === 0) return null;
  if (level === 2) return state.tiles[idx]!.terrain;
  return player.vision.memory.get(idx)?.terrain ?? null;
}

function isExploredTilePassable(state: GameState, player: PlayerState, unit: UnitState, coord: HexCoord): boolean {
  const idx = hexToIndex(coord, state.topology);
  const level = player.vision.levels[idx] ?? 0;
  if (level === 0) return false;

  const terrain = getKnownTerrain(state, player, idx);
  if (!terrain) return false;
  const uDef = UNIT_TYPES[unit.type];
  const tDef = TERRAINS[terrain];

  if (isLandClass(uDef.unitClass)) {
    if (tDef.isWater) return false;
  } else if (isSeaClass(uDef.unitClass)) {
    const cityAt = [...state.cities.values()].find((c) => c.col === coord.col && c.row === coord.row);
    const isFriendlyPort = cityAt !== undefined && cityAt.ownerId === player.id;
    if (!tDef.isWater && !isFriendlyPort) return false;
    if (unit.type === "trireme" && terrain === "deep_ocean") {
      const hasLighthouse = [...state.cities.values()].some(
        (c) => c.ownerId === player.id && c.buildings.has("lighthouse"),
      );
      if (!hasLighthouse) return false;
    }
  } else if (!isAirClass(uDef.unitClass)) {
    return false;
  }

  // Never walk onto visible non-allied units or foreign cities
  if (level === 2) {
    if (hasNonAlliedForeignUnitsAt(state, coord, player.id)) return false;
    for (const c of state.cities.values()) {
      if (c.col === coord.col && c.row === coord.row && c.ownerId !== player.id) {
        return false;
      }
    }
  }
  return true;
}

function reconstructPath(
  cameFrom: Map<number, number>,
  startIdx: number,
  goalIdx: number,
  width: number,
): HexCoord[] {
  const rev: HexCoord[] = [];
  let cur = goalIdx;
  while (cur !== startIdx) {
    rev.push({ col: cur % width, row: Math.floor(cur / width) });
    const prev = cameFrom.get(cur);
    if (prev === undefined) break;
    cur = prev;
  }
  rev.reverse();
  return rev;
}

/**
 * Deterministic, strictly fog-safe Auto-Explore planner.
 * Finds the nearest reachable explored tile adjacent to at least one `unknown` tile.
 * Returns `null` if an enemy is adjacent or no unexplored reachable frontier remains.
 */
export function planAutoExplore(state: GameState, unit: UnitState): AutoPlanResult | null {
  const player = state.players.get(unit.ownerId);
  if (!player || !player.alive || unit.transportId != null) return null;
  if (hasVisibleAdjacentEnemy(state, player, unit)) return null;

  const topo = state.topology;
  const startIdx = hexToIndex(unit, topo);
  const visited = new Set<number>([startIdx]);
  const cameFrom = new Map<number, number>();
  const distMap = new Map<number, number>([[startIdx, 0]]);
  const queue: number[] = [startIdx];

  let bestIdx: number | null = null;
  let bestScore = -Infinity;
  const MAX_DIST = 24;

  let head = 0;
  while (head < queue.length) {
    const curIdx = queue[head++]!;
    const d = distMap.get(curIdx)!;
    const curCoord: HexCoord = { col: curIdx % topo.width, row: Math.floor(curIdx / topo.width) };

    if (curIdx !== startIdx) {
      let unknownNeighbors = 0;
      for (const n of hexNeighbors(curCoord, topo)) {
        const nIdx = hexToIndex(n, topo);
        if ((player.vision.levels[nIdx] ?? 0) === 0) {
          unknownNeighbors++;
        }
      }
      if (unknownNeighbors > 0) {
        // Prefer closest frontier; break ties by more unknown neighbors, then deterministic index
        const score = 1000 - d * 20 + unknownNeighbors * 3;
        if (score > bestScore || (score === bestScore && (bestIdx === null || curIdx < bestIdx))) {
          bestScore = score;
          bestIdx = curIdx;
        }
      }
    }

    if (d >= MAX_DIST) continue;

    for (const n of hexNeighbors(curCoord, topo)) {
      const nIdx = hexToIndex(n, topo);
      if (visited.has(nIdx)) continue;
      if (!isExploredTilePassable(state, player, unit, n)) continue;
      visited.add(nIdx);
      cameFrom.set(nIdx, curIdx);
      distMap.set(nIdx, d + 1);
      queue.push(nIdx);
    }
  }

  if (bestIdx === null) return null;
  const path = reconstructPath(cameFrom, startIdx, bestIdx, topo.width);
  return path.length > 0 ? { path } : null;
}

function hasWaterAccess(state: GameState, coord: HexCoord): boolean {
  const tile = state.tiles[hexToIndex(coord, state.topology)]!;
  if (tile.extras.has("river") || tile.extras.has("irrigation") || tile.extras.has("farmland")) return true;
  for (const n of hexNeighbors(coord, state.topology)) {
    const nt = state.tiles[hexToIndex(n, state.topology)]!;
    if (TERRAINS[nt.terrain].isWater || nt.extras.has("river") || nt.extras.has("irrigation") || nt.extras.has("farmland")) {
      return true;
    }
    for (const c of state.cities.values()) {
      if (c.col === n.col && c.row === n.row) return true;
    }
  }
  return false;
}

function pickBestWorkerTask(
  state: GameState,
  player: PlayerState,
  coord: HexCoord,
  workedSet: ReadonlySet<number>,
): { task: WorkerTaskKind; score: number } | null {
  const idx = hexToIndex(coord, state.topology);
  const tile = state.tiles[idx]!;
  if (TERRAINS[tile.terrain].isWater) return null;
  const extras: ReadonlySet<TileExtraId> = tile.extras;

  if (extras.has("pollution")) return { task: "clean_pollution", score: 120 };
  if (extras.has("fallout")) return { task: "clean_fallout", score: 115 };

  const workedBonus = workedSet.has(idx) ? 14 : 0;
  const resBonus = tile.resource ? 10 : 0;

  if (extras.has("road") && !extras.has("railroad") && !extras.has("maglev") && player.knownTechs.has("railroad")) {
    return { task: "railroad", score: 65 + workedBonus + resBonus };
  }

  if (!extras.has("road") && !extras.has("railroad") && !extras.has("maglev")) {
    return { task: "road", score: 55 + workedBonus + resBonus };
  }

  if (
    (tile.terrain === "grassland" || tile.terrain === "plains" || tile.terrain === "desert") &&
    !extras.has("irrigation") &&
    !extras.has("farmland") &&
    !extras.has("mine") &&
    hasWaterAccess(state, coord)
  ) {
    return { task: "irrigation", score: 52 + workedBonus + resBonus };
  }

  if ((tile.terrain === "hills" || tile.terrain === "mountains") && !extras.has("mine") && !extras.has("irrigation")) {
    return { task: "mine", score: 52 + workedBonus + resBonus };
  }

  if (extras.has("irrigation") && !extras.has("farmland") && player.knownTechs.has("refrigeration")) {
    return { task: "farmland", score: 45 + workedBonus + resBonus };
  }

  return null;
}

/**
 * Deterministic, strictly fog-safe Auto-Worker planner.
 * Evaluates improvable land tiles in owned city radii and either starts a worker task
 * on the current tile or paths toward the highest-priority tile.
 */
export function planAutoWorker(state: GameState, unit: UnitState): AutoPlanResult | null {
  if (!isAutoWorkerCapable(unit) || unit.transportId != null) return null;
  const player = state.players.get(unit.ownerId);
  if (!player || !player.alive) return null;
  if (hasVisibleAdjacentEnemy(state, player, unit)) return null;

  const topo = state.topology;
  const ownCities = [...state.cities.values()]
    .filter((c) => c.ownerId === player.id)
    .sort((a, b) => a.id - b.id);
  if (ownCities.length === 0) return null;

  const workedSet = new Set<number>();
  const candidateIndices = new Set<number>();
  for (const city of ownCities) {
    for (const wIdx of city.workedTileIndices) workedSet.add(wIdx);
    for (const coord of hexSpiral(city, 2, topo)) {
      const idx = hexToIndex(coord, topo);
      if ((player.vision.levels[idx] ?? 0) === 0) continue;
      // Skip tiles with another owned worker already busy
      const busyHere = [...state.units.values()].some(
        (u) => u.id !== unit.id && u.ownerId === player.id && u.col === coord.col && u.row === coord.row && u.workerTask !== null,
      );
      if (busyHere) continue;
      candidateIndices.add(idx);
    }
  }

  // BFS over explored passable land tiles from unit's current tile
  const startIdx = hexToIndex(unit, topo);
  const visited = new Set<number>([startIdx]);
  const cameFrom = new Map<number, number>();
  const distMap = new Map<number, number>([[startIdx, 0]]);
  const queue: number[] = [startIdx];

  let bestIdx: number | null = null;
  let bestTask: WorkerTaskKind | null = null;
  let bestScore = -Infinity;
  const MAX_DIST = 18;

  let head = 0;
  while (head < queue.length) {
    const curIdx = queue[head++]!;
    const d = distMap.get(curIdx)!;
    const curCoord: HexCoord = { col: curIdx % topo.width, row: Math.floor(curIdx / topo.width) };

    if (candidateIndices.has(curIdx)) {
      const picked = pickBestWorkerTask(state, player, curCoord, workedSet);
      if (picked) {
        const score = picked.score - d * 6;
        if (score > bestScore || (score === bestScore && (bestIdx === null || curIdx < bestIdx))) {
          bestScore = score;
          bestIdx = curIdx;
          bestTask = picked.task;
        }
      }
    }

    if (d >= MAX_DIST) continue;
    for (const n of hexNeighbors(curCoord, topo)) {
      const nIdx = hexToIndex(n, topo);
      if (visited.has(nIdx)) continue;
      if (!isExploredTilePassable(state, player, unit, n)) continue;
      visited.add(nIdx);
      cameFrom.set(nIdx, curIdx);
      distMap.set(nIdx, d + 1);
      queue.push(nIdx);
    }
  }

  if (bestIdx === null || bestTask === null) return null;
  if (bestIdx === startIdx) {
    return { path: [], action: { kind: "work_tile", task: bestTask } };
  }
  const path = reconstructPath(cameFrom, startIdx, bestIdx, topo.width);
  return { path, action: { kind: "work_tile", task: bestTask } };
}
