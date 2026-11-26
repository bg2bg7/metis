import {
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
  type TerrainId,
  type TileExtraId,
} from "@arete/shared";
import { hasNonAlliedForeignUnitsAt } from "./actions";
import { computeTileYield, getGovernorWeights, type TileYieldOptions } from "./city";
import { canAttackPlayer } from "./diplomacy";
import type {
  CityState,
  GameState,
  PlayerState,
  TileState,
  UnitOrderAction,
  UnitState,
  WorkerTaskKind,
} from "./state";
import { cityHasActiveBuilding, getCityMaxSize, hasActiveWonder } from "./wonders";

export interface AutoPlanResult {
  readonly path: HexCoord[];
  readonly action?: UnitOrderAction;
}

export function isAutoWorkerCapable(unit: UnitState): boolean {
  return UNIT_TYPES[unit.type].canWorkTiles;
}

interface AutomationThreatCache {
  readonly enemyWithin1: ReadonlySet<number>;
  readonly enemyWithin2: ReadonlySet<number>;
  readonly foreignUnitTiles: ReadonlySet<number>;
  readonly foreignCityTiles: ReadonlySet<number>;
  readonly friendlyPortTiles: ReadonlySet<number>;
}

function buildThreatCache(state: GameState, player: PlayerState): AutomationThreatCache {
  const topo = state.topology;
  const enemyWithin1 = new Set<number>();
  const enemyWithin2 = new Set<number>();
  const foreignUnitTiles = new Set<number>();
  const foreignCityTiles = new Set<number>();
  const friendlyPortTiles = new Set<number>();

  for (const other of state.units.values()) {
    if (other.ownerId === player.id) continue;
    const idx = hexToIndex(other, topo);
    if (player.vision.levels[idx] !== 2) continue;
    if (canAttackPlayer(state, player.id, other.ownerId)) {
      for (const h of hexSpiral(other, 1, topo)) enemyWithin1.add(hexToIndex(h, topo));
      for (const h of hexSpiral(other, 2, topo)) enemyWithin2.add(hexToIndex(h, topo));
    }
    if (hasNonAlliedForeignUnitsAt(state, other, player.id)) {
      foreignUnitTiles.add(idx);
    }
  }

  for (const c of state.cities.values()) {
    const idx = hexToIndex(c, topo);
    if (c.ownerId === player.id) {
      friendlyPortTiles.add(idx);
    } else if (player.vision.levels[idx] === 2) {
      foreignCityTiles.add(idx);
    }
  }

  return { enemyWithin1, enemyWithin2, foreignUnitTiles, foreignCityTiles, friendlyPortTiles };
}

function getKnownTerrain(state: GameState, player: PlayerState, idx: number): TerrainId | null {
  const level = player.vision.levels[idx] ?? 0;
  if (level === 0) return null;
  if (level === 2) return state.tiles[idx]!.terrain;
  return player.vision.memory.get(idx)?.terrain ?? null;
}

function getKnownExtras(state: GameState, player: PlayerState, idx: number): readonly TileExtraId[] {
  const level = player.vision.levels[idx] ?? 0;
  if (level === 0) return [];
  if (level === 2) return [...state.tiles[idx]!.extras];
  return player.vision.memory.get(idx)?.extras ?? [];
}

function isExploredTilePassable(
  state: GameState,
  player: PlayerState,
  unit: UnitState,
  coord: HexCoord,
  cache: AutomationThreatCache,
  hasLighthouse: boolean,
): boolean {
  const idx = hexToIndex(coord, state.topology);
  const level = player.vision.levels[idx] ?? 0;
  if (level === 0) return false;

  const terrain = getKnownTerrain(state, player, idx);
  if (!terrain) return false;
  const uDef = UNIT_TYPES[unit.type];
  const tDef = TERRAINS[terrain];
  if (tDef.isImpassable) return false;

  if (isLandClass(uDef.unitClass)) {
    if (tDef.isWater) return false;
  } else if (isSeaClass(uDef.unitClass)) {
    const isFriendlyPort = cache.friendlyPortTiles.has(idx);
    if (!tDef.isWater && !isFriendlyPort) return false;
    if (uDef.unitClass === "trireme" && terrain === "deep_ocean" && !hasLighthouse) {
      return false;
    }
  } else if (!isAirClass(uDef.unitClass)) {
    return false;
  }

  // Never walk onto visible non-allied units or foreign cities
  if (level === 2) {
    if (cache.foreignUnitTiles.has(idx) || cache.foreignCityTiles.has(idx)) return false;
  }
  return true;
}

function stepMoveCost(
  state: GameState,
  player: PlayerState,
  unit: UnitState,
  fromIdx: number,
  toIdx: number,
): number {
  const uDef = UNIT_TYPES[unit.type];
  if (!isLandClass(uDef.unitClass)) return 1;
  const fromExtras = getKnownExtras(state, player, fromIdx);
  const toExtras = getKnownExtras(state, player, toIdx);
  if (fromExtras.includes("maglev") && toExtras.includes("maglev")) return 0.15;
  if (
    (fromExtras.includes("railroad") || fromExtras.includes("maglev")) &&
    (toExtras.includes("railroad") || toExtras.includes("maglev"))
  ) {
    return 0.25;
  }
  const hasFromRoad =
    fromExtras.includes("road") || fromExtras.includes("railroad") || fromExtras.includes("maglev");
  const hasToRoad = toExtras.includes("road") || toExtras.includes("railroad") || toExtras.includes("maglev");
  if (hasFromRoad && hasToRoad) return 0.35;
  if (uDef.igTer) return 1;
  const terrain = getKnownTerrain(state, player, toIdx);
  return terrain ? Math.max(1, TERRAINS[terrain].moveCost) : 1;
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
 * - Uses movement-cost-weighted search over explored passable tiles
 * - Prioritizes Goody Huts (for land units) and high-reveal frontier tiles based on `visionRadius`
 * - Spreads multiple explorers apart using `reservedTargets`
 * - Avoids visible hostile units
 */
export function planAutoExplore(
  state: GameState,
  unit: UnitState,
  reservedTargets?: Set<number>,
): AutoPlanResult | null {
  const player = state.players.get(unit.ownerId);
  if (!player || !player.alive || unit.transportId != null) return null;

  const topo = state.topology;
  const startIdx = hexToIndex(unit, topo);
  const cache = buildThreatCache(state, player);
  if (cache.enemyWithin1.has(startIdx)) return null;

  const hasLighthouse = hasActiveWonder(state, player.id, "lighthouse");
  const uDef = UNIT_TYPES[unit.type];
  const visionRadius = Math.max(1, uDef.visionRadius);

  const distMap = new Map<number, number>([[startIdx, 0]]);
  const cameFrom = new Map<number, number>();
  const open: number[] = [startIdx];
  const closed = new Set<number>();

  let bestIdx: number | null = null;
  let bestScore = -Infinity;
  const MAX_COST = 24;

  const reservedCoords: HexCoord[] = [];
  if (reservedTargets) {
    for (const rIdx of reservedTargets) {
      reservedCoords.push({ col: rIdx % topo.width, row: Math.floor(rIdx / topo.width) });
    }
  }

  while (open.length > 0) {
    // Deterministic min-cost pop (tie-break by tile index)
    let minPos = 0;
    let minCost = distMap.get(open[0]!)!;
    for (let i = 1; i < open.length; i++) {
      const idx = open[i]!;
      const c = distMap.get(idx)!;
      if (c < minCost || (c === minCost && idx < open[minPos]!)) {
        minCost = c;
        minPos = i;
      }
    }
    const curIdx = open.splice(minPos, 1)[0]!;
    if (closed.has(curIdx)) continue;
    closed.add(curIdx);

    const curCoord: HexCoord = { col: curIdx % topo.width, row: Math.floor(curIdx / topo.width) };

    if (curIdx !== startIdx && !cache.enemyWithin1.has(curIdx)) {
      let unknownCount = 0;
      for (const h of hexSpiral(curCoord, visionRadius, topo)) {
        const hIdx = hexToIndex(h, topo);
        if ((player.vision.levels[hIdx] ?? 0) === 0) {
          unknownCount++;
        }
      }
      const extras = getKnownExtras(state, player, curIdx);
      const hasHut = isLandClass(uDef.unitClass) && extras.includes("hut");

      if (unknownCount > 0 || hasHut) {
        let score = 500 - minCost * 14 + unknownCount * 11;
        if (hasHut) score += 185;
        if (reservedTargets?.has(curIdx)) score -= 240;

        // Spread multiple explorers toward distinct frontiers
        if (reservedCoords.length > 0) {
          let nearestReserved = Infinity;
          for (const rc of reservedCoords) {
            const d = hexDistance(curCoord, rc, topo);
            if (d < nearestReserved) nearestReserved = d;
          }
          if (nearestReserved <= 6) {
            score -= (7 - nearestReserved) * 28;
          }
        }

        if (score > bestScore || (score === bestScore && (bestIdx === null || curIdx < bestIdx))) {
          bestScore = score;
          bestIdx = curIdx;
        }
      }
    }

    if (minCost >= MAX_COST) continue;

    for (const n of hexNeighbors(curCoord, topo)) {
      const nIdx = hexToIndex(n, topo);
      if (closed.has(nIdx)) continue;
      if (cache.enemyWithin1.has(nIdx)) continue;
      if (!isExploredTilePassable(state, player, unit, n, cache, hasLighthouse)) continue;
      const nextCost = minCost + stepMoveCost(state, player, unit, curIdx, nIdx);
      if (nextCost > MAX_COST) continue;
      const prevBest = distMap.get(nIdx);
      if (prevBest === undefined || nextCost < prevBest) {
        distMap.set(nIdx, nextCost);
        cameFrom.set(nIdx, curIdx);
        open.push(nIdx);
      }
    }
  }

  if (bestIdx === null) return null;
  reservedTargets?.add(bestIdx);
  const path = reconstructPath(cameFrom, startIdx, bestIdx, topo.width);
  return path.length > 0 ? { path } : null;
}

function hasWaterAccess(state: GameState, player: PlayerState, coord: HexCoord): boolean {
  const idx = hexToIndex(coord, state.topology);
  const extras = getKnownExtras(state, player, idx);
  if (extras.includes("river") || extras.includes("irrigation") || extras.includes("farmland")) return true;
  for (const n of hexNeighbors(coord, state.topology)) {
    const nIdx = hexToIndex(n, state.topology);
    const nTerrain = getKnownTerrain(state, player, nIdx);
    if (nTerrain && TERRAINS[nTerrain].isWater) return true;
    const nExtras = getKnownExtras(state, player, nIdx);
    if (nExtras.includes("river") || nExtras.includes("irrigation") || nExtras.includes("farmland")) return true;
    for (const c of state.cities.values()) {
      if (c.col === n.col && c.row === n.row) return true;
    }
  }
  return false;
}

function buildCityYieldOptions(state: GameState, player: PlayerState, city: CityState | null): TileYieldOptions {
  return {
    celebrating: city?.celebrating ?? false,
    hasRailroad: player.knownTechs.has("railroad"),
    hasPyramids: hasActiveWonder(state, player.id, "pyramids"),
    hasSupermarket: city?.buildings.has("supermarket") ?? false,
    hasHarbor: city?.buildings.has("harbor") ?? false,
    hasOffshorePlatform: city?.buildings.has("offshore_platform") ?? false,
    hasSuperHighways: city?.buildings.has("super_highways") ?? false,
    hasColossus: city ? cityHasActiveBuilding(state, city, "colossus") : false,
  };
}

function simulateTileScore(
  tile: TileState,
  terrain: TerrainId,
  extras: Set<TileExtraId>,
  player: PlayerState,
  city: CityState | null,
  yieldOpts: TileYieldOptions,
): number {
  const simTile: TileState = {
    col: tile.col,
    row: tile.row,
    terrain,
    resource: tile.resource,
    extras,
    ownerId: tile.ownerId,
    fortressOwnerId: tile.fortressOwnerId,
    continentId: tile.continentId,
  };
  const y = computeTileYield(simTile, player.government, false, yieldOpts);
  const weights = city
    ? getGovernorWeights(city.governorFocus ?? "balanced", city.size, getCityMaxSize(city))
    : { food: 3.0, shields: 2.4, trade: 1.5 };
  return y.food * weights.food + y.shields * weights.shields + y.trade * weights.trade;
}

/**
 * Computes the set of tile indices along short inter-city corridors (for road/rail/maglev networking).
 */
function computeInterCityRoadCorridors(
  state: GameState,
  player: PlayerState,
  ownCities: readonly CityState[],
): Set<number> {
  const corridors = new Set<number>();
  if (ownCities.length < 2) return corridors;
  const topo = state.topology;

  for (let i = 0; i < ownCities.length; i++) {
    const a = ownCities[i]!;
    // Connect each city to its nearest 2 cities on the same landmass within distance 12
    const neighbors = ownCities
      .filter((b) => b.id !== a.id && hexDistance(a, b, topo) <= 12)
      .sort((x, y) => hexDistance(a, x, topo) - hexDistance(a, y, topo) || x.id - y.id)
      .slice(0, 2);

    for (const b of neighbors) {
      // Greedy explored land step from a toward b (fast, deterministic, fog-safe)
      let cur: HexCoord = { col: a.col, row: a.row };
      const visited = new Set<number>([hexToIndex(cur, topo)]);
      for (let step = 0; step < 16; step++) {
        if (cur.col === b.col && cur.row === b.row) break;
        let nextBest: HexCoord | null = null;
        let nextDist = Infinity;
        for (const nb of hexNeighbors(cur, topo)) {
          const nbIdx = hexToIndex(nb, topo);
          if (visited.has(nbIdx)) continue;
          const terr = getKnownTerrain(state, player, nbIdx);
          if (!terr || TERRAINS[terr].isWater || TERRAINS[terr].isImpassable) continue;
          const d = hexDistance(nb, b, topo);
          if (d < nextDist) {
            nextDist = d;
            nextBest = nb;
          }
        }
        if (!nextBest) break;
        const nIdx = hexToIndex(nextBest, topo);
        visited.add(nIdx);
        corridors.add(nIdx);
        cur = nextBest;
      }
    }
  }
  return corridors;
}

function pickBestWorkerTask(
  state: GameState,
  player: PlayerState,
  coord: HexCoord,
  owningCity: CityState | null,
  workedSet: ReadonlySet<number>,
  corridorSet: ReadonlySet<number>,
  isCityCenter: boolean,
): { task: WorkerTaskKind; score: number } | null {
  const idx = hexToIndex(coord, state.topology);
  const tile = state.tiles[idx]!;
  const terrain = getKnownTerrain(state, player, idx);
  if (!terrain) return null;
  const tDef = TERRAINS[terrain];
  if (tDef.isWater || tDef.isImpassable) return null;

  const extras = new Set<TileExtraId>(getKnownExtras(state, player, idx));

  // 1. Pollution & Fallout cleanup are always top priority
  if (extras.has("pollution")) return { task: "clean_pollution", score: 160 };
  if (extras.has("fallout")) return { task: "clean_fallout", score: 155 };

  const yieldOpts = buildCityYieldOptions(state, player, owningCity);
  const baseScore = simulateTileScore(tile, terrain, extras, player, owningCity, yieldOpts);
  const workedMult = workedSet.has(idx) ? 1.5 : 1.0;
  const isCorridor = corridorSet.has(idx);

  let bestTask: WorkerTaskKind | null = null;
  let bestScore = 0;

  const consider = (task: WorkerTaskKind, gain: number, turns: number) => {
    const score = (gain / Math.max(1, turns * 0.55)) * 18;
    if (score > bestScore) {
      bestScore = score;
      bestTask = task;
    }
  };

  // 2. Road / Railroad / Maglev (evaluates both exact yield delta AND logistics value)
  if (!extras.has("road") && !extras.has("railroad") && !extras.has("maglev")) {
    const nextExtras = new Set(extras);
    nextExtras.add("road");
    const yieldDelta =
      (simulateTileScore(tile, terrain, nextExtras, player, owningCity, yieldOpts) - baseScore) * workedMult;
    const logisticsBonus = isCorridor ? 3.8 : workedSet.has(idx) ? 1.6 : 0.7;
    consider("road", yieldDelta + logisticsBonus, Math.max(1, tDef.roadTurns));
  } else if (
    extras.has("road") &&
    !extras.has("railroad") &&
    !extras.has("maglev") &&
    player.knownTechs.has("railroad")
  ) {
    const nextExtras = new Set(extras);
    nextExtras.add("railroad");
    const yieldDelta =
      (simulateTileScore(tile, terrain, nextExtras, player, owningCity, yieldOpts) - baseScore) * workedMult;
    const logisticsBonus = isCorridor ? 4.4 : workedSet.has(idx) ? 2.2 : 0.9;
    consider("railroad", yieldDelta + logisticsBonus, Math.max(1, tDef.roadTurns));
  } else if (
    extras.has("railroad") &&
    !extras.has("maglev") &&
    player.knownTechs.has("superconductors")
  ) {
    const nextExtras = new Set(extras);
    nextExtras.add("maglev");
    const logisticsBonus = isCorridor ? 3.2 : 0.6;
    if (isCorridor) {
      consider("maglev", logisticsBonus, Math.max(1, tDef.roadTurns));
    }
  }

  // City center tiles don't take irrigation/mine/clear
  if (!isCityCenter && owningCity) {
    // 3. Irrigation (exact computeTileYield delta — automatically avoids Despotism-wasted 2->3 food unless city celebrates/Pyramids/Railroad!)
    if (
      tDef.canIrrigate &&
      !extras.has("irrigation") &&
      !extras.has("farmland") &&
      !extras.has("mine") &&
      hasWaterAccess(state, player, coord)
    ) {
      const nextExtras = new Set(extras);
      nextExtras.add("irrigation");
      const delta =
        (simulateTileScore(tile, terrain, nextExtras, player, owningCity, yieldOpts) - baseScore) * workedMult;
      if (delta > 0.25) {
        consider("irrigation", delta, Math.max(1, tDef.irrigationTurns));
      }
    }

    // 4. Farmland (when Refrigeration known & irrigation exists)
    if (
      extras.has("irrigation") &&
      !extras.has("farmland") &&
      player.knownTechs.has("refrigeration")
    ) {
      const nextExtras = new Set(extras);
      nextExtras.add("farmland");
      // Value farmland higher if city has Supermarket (or is large and likely to build it)
      const farmOpts: TileYieldOptions = { ...yieldOpts, hasSupermarket: true };
      const deltaWithMarket =
        (simulateTileScore(tile, terrain, nextExtras, player, owningCity, farmOpts) -
          simulateTileScore(tile, terrain, extras, player, owningCity, farmOpts)) *
        (owningCity.buildings.has("supermarket") ? workedMult : workedMult * 0.45);
      if (deltaWithMarket > 0.4) {
        consider("farmland", deltaWithMarket, Math.max(1, tDef.irrigationTurns));
      }
    }

    // 5. Mine (exact computeTileYield delta)
    if (
      tDef.canMine &&
      !extras.has("mine") &&
      !extras.has("irrigation") &&
      !extras.has("farmland")
    ) {
      const nextExtras = new Set(extras);
      nextExtras.add("mine");
      const delta =
        (simulateTileScore(tile, terrain, nextExtras, player, owningCity, yieldOpts) - baseScore) * workedMult;
      if (delta > 0.25) {
        consider("mine", delta, Math.max(1, tDef.miningTurns));
      }
    }

    // 6. Clear Jungle / Swamp / Forest when clearing produces a clear net yield gain
    const transform = TERRAIN_TRANSFORMS[terrain];
    if (transform.clearResult && transform.clearTurns > 0 && !tile.resource) {
      const clearedScore = simulateTileScore(tile, transform.clearResult, extras, player, owningCity, yieldOpts);
      const delta = (clearedScore - baseScore) * workedMult;
      if (delta > 1.2) {
        consider("clear_terrain", delta, transform.clearTurns);
      }
    }
  }

  return bestTask && bestScore > 0 ? { task: bestTask, score: bestScore } : null;
}

/**
 * Deterministic, strictly fog-safe Auto-Worker planner.
 * - Evaluates improvements via exact `computeTileYield()` deltas under current government & city governor focus
 * - Connects cities with road/railroad/maglev networks
 * - Coordinates across multiple workers via `reservedTargets` so workers don't clump
 * - Avoids tiles threatened by visible hostile units
 */
export function planAutoWorker(
  state: GameState,
  unit: UnitState,
  reservedTargets?: Set<number>,
): AutoPlanResult | null {
  if (!isAutoWorkerCapable(unit) || unit.transportId != null) return null;
  const player = state.players.get(unit.ownerId);
  if (!player || !player.alive) return null;

  const topo = state.topology;
  const startIdx = hexToIndex(unit, topo);
  const cache = buildThreatCache(state, player);
  if (cache.enemyWithin1.has(startIdx)) return null;

  const ownCities = [...state.cities.values()]
    .filter((c) => c.ownerId === player.id)
    .sort((a, b) => a.id - b.id);
  if (ownCities.length === 0) return null;

  const workedSet = new Set<number>();
  const cityCenterSet = new Set<number>();
  const cityByTile = new Map<number, CityState>();
  const candidateIndices = new Set<number>();

  for (const city of ownCities) {
    cityCenterSet.add(hexToIndex(city, topo));
    for (const wIdx of city.workedTileIndices) workedSet.add(wIdx);
    for (const coord of hexSpiral(city, 2, topo)) {
      const idx = hexToIndex(coord, topo);
      if ((player.vision.levels[idx] ?? 0) === 0) continue;
      if (!cityByTile.has(idx) || workedSet.has(idx)) {
        cityByTile.set(idx, city);
      }
      candidateIndices.add(idx);
    }
  }

  const corridorSet = computeInterCityRoadCorridors(state, player, ownCities);
  for (const idx of corridorSet) {
    if ((player.vision.levels[idx] ?? 0) > 0) {
      candidateIndices.add(idx);
    }
  }

  // Exclude tiles already reserved or where another owned worker is busy
  const busyTileIndices = new Set<number>(reservedTargets ?? []);
  for (const other of state.units.values()) {
    if (other.id !== unit.id && other.ownerId === player.id && other.workerTask !== null) {
      busyTileIndices.add(hexToIndex(other, topo));
    }
  }

  // Dijkstra over explored passable land tiles from unit's current tile
  const distMap = new Map<number, number>([[startIdx, 0]]);
  const cameFrom = new Map<number, number>();
  const open: number[] = [startIdx];
  const closed = new Set<number>();

  let bestIdx: number | null = null;
  let bestTask: WorkerTaskKind | null = null;
  let bestScore = -Infinity;
  const MAX_COST = 16;

  while (open.length > 0) {
    let minPos = 0;
    let minCost = distMap.get(open[0]!)!;
    for (let i = 1; i < open.length; i++) {
      const idx = open[i]!;
      const c = distMap.get(idx)!;
      if (c < minCost || (c === minCost && idx < open[minPos]!)) {
        minCost = c;
        minPos = i;
      }
    }
    const curIdx = open.splice(minPos, 1)[0]!;
    if (closed.has(curIdx)) continue;
    closed.add(curIdx);

    const curCoord: HexCoord = { col: curIdx % topo.width, row: Math.floor(curIdx / topo.width) };

    if (
      candidateIndices.has(curIdx) &&
      !busyTileIndices.has(curIdx) &&
      !cache.enemyWithin2.has(curIdx)
    ) {
      const picked = pickBestWorkerTask(
        state,
        player,
        curCoord,
        cityByTile.get(curIdx) ?? null,
        workedSet,
        corridorSet,
        cityCenterSet.has(curIdx),
      );
      if (picked) {
        const score = picked.score - minCost * 7;
        if (score > bestScore || (score === bestScore && (bestIdx === null || curIdx < bestIdx))) {
          bestScore = score;
          bestIdx = curIdx;
          bestTask = picked.task;
        }
      }
    }

    if (minCost >= MAX_COST) continue;
    for (const n of hexNeighbors(curCoord, topo)) {
      const nIdx = hexToIndex(n, topo);
      if (closed.has(nIdx)) continue;
      if (cache.enemyWithin1.has(nIdx)) continue;
      if (!isExploredTilePassable(state, player, unit, n, cache, false)) continue;
      const nextCost = minCost + stepMoveCost(state, player, unit, curIdx, nIdx);
      if (nextCost > MAX_COST) continue;
      const prevBest = distMap.get(nIdx);
      if (prevBest === undefined || nextCost < prevBest) {
        distMap.set(nIdx, nextCost);
        cameFrom.set(nIdx, curIdx);
        open.push(nIdx);
      }
    }
  }

  if (bestIdx === null || bestTask === null) return null;
  reservedTargets?.add(bestIdx);
  if (bestIdx === startIdx) {
    return { path: [], action: { kind: "work_tile", task: bestTask } };
  }
  const path = reconstructPath(cameFrom, startIdx, bestIdx, topo.width);
  return { path, action: { kind: "work_tile", task: bestTask } };
}
