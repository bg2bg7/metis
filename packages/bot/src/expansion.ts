import { computeTileYield, type PlayerView, type TileState, type TileYieldOptions, type UnitView } from "@metis/engine";
import {
  type HexCoord,
  hexDistance,
  hexSpiral,
  hexToIndex,
  MIN_CITY_DISTANCE,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  type TechId,
  type TileExtraId,
} from "@metis/shared";

const EMPTY_TILE_EXTRAS = new Set<TileExtraId>();

/**
 * Per-turn cache of raw `scoreCitySiteDynamic()` values keyed by tile index.
 * Shared across `hasOpenCitySiteDynamic()` and all Settler `findBestCitySiteDynamic()` calls
 * in the same turn, avoiding repeated O(map × 19) `computeTileYield()` scans.
 */
export interface CitySiteTurnCache {
  readonly baseCityCount: number;
  readonly rawScores: Map<number, number>;
}

export function createCitySiteTurnCache(existingCities: readonly HexCoord[]): CitySiteTurnCache {
  return {
    baseCityCount: existingCities.length,
    rawScores: new Map(),
  };
}

/**
 * Evaluates a candidate city site using `computeTileYield()` over the 19-tile city radius,
 * blending raw yields with tech-unlocked improvement & coastal-building potential
 * (Irrigation/Mine/Road, Harbor, Offshore Platform, Railroad, Farmland + Supermarket, Super Highways).
 */
export function scoreCitySiteDynamic(
  view: PlayerView,
  coord: HexCoord,
  existingCities: readonly HexCoord[],
  cache?: CitySiteTurnCache,
): number {
  const idx = hexToIndex(coord, view.topology);
  const useCache = cache !== undefined && existingCities.length === cache.baseCityCount;
  if (useCache) {
    const cached = cache.rawScores.get(idx);
    if (cached !== undefined) return cached;
  }

  const center = view.tiles[idx];
  if (!center?.terrain || !TERRAINS[center.terrain].canFoundCity) {
    if (useCache) cache.rawScores.set(idx, -999);
    return -999;
  }
  if (center.ownerId != null && center.ownerId !== view.self.id) {
    if (useCache) cache.rawScores.set(idx, -999);
    return -999;
  }

  // Enforce minimum city spacing (>= MIN_CITY_DISTANCE) and penalize overlap with existing cities
  let minCityDist = 99;
  for (const c of existingCities) {
    const d = hexDistance(coord, c, view.topology);
    if (d < MIN_CITY_DISTANCE) {
      if (useCache) cache.rawScores.set(idx, -999);
      return -999;
    }
    if (d < minCityDist) minCityDist = d;
  }

  let hasFreshWater = false;
  let hasOcean = false;
  const ring = hexSpiral(coord, 2, view.topology);
  for (const h of ring) {
    const t = view.tiles[hexToIndex(h, view.topology)];
    if (!t?.terrain) continue;
    const dist = hexDistance(coord, h, view.topology);
    const extras = t.extras;
    if (dist <= 1 && (extras?.includes("river") || t.terrain === "lake")) hasFreshWater = true;
    if (dist === 1 && (t.terrain === "ocean" || t.terrain === "deep_ocean")) hasOcean = true;
  }

  const gov = view.self.government;
  const known = new Set<TechId>(view.self.knownTechs);
  const knowsBridges = known.has("bridge_building");
  const knowsRailroad = known.has("railroad");
  const knowsRefrig = known.has("refrigeration");
  const knowsSeafaring = known.has("seafaring");
  const knowsMiniaturization = known.has("miniaturization");
  const knowsAuto = known.has("automobile");
  const hasPyramids = view.builtWonders.some((w) => w.id === "pyramids" && w.ownerId === view.self.id);

  const rawOpts: TileYieldOptions = { hasRailroad: knowsRailroad, hasPyramids };
  const projOpts: TileYieldOptions = {
    hasRailroad: knowsRailroad,
    hasPyramids,
    hasHarbor: hasOcean && knowsSeafaring,
    hasOffshorePlatform: hasOcean && knowsMiniaturization,
    hasSupermarket: knowsRefrig,
    hasSuperHighways: knowsAuto,
  };
  // Early game favors immediately strong raw tiles; mid/late game weights tech-unlocked potential more heavily
  const projWeight = known.size >= 15 ? 0.65 : 0.35;

  let score = 0;
  for (const h of ring) {
    const t = view.tiles[hexToIndex(h, view.topology)];
    if (!t?.terrain) continue;
    const isCenter = h.col === coord.col && h.row === coord.row;
    const dist = hexDistance(coord, h, view.topology);
    const baseExtras = t.extras && t.extras.length > 0 ? new Set<TileExtraId>(t.extras) : EMPTY_TILE_EXTRAS;

    const simTileRaw: TileState = {
      col: h.col,
      row: h.row,
      terrain: t.terrain,
      resource: t.resource ?? null,
      extras: baseExtras,
      ownerId: t.ownerId ?? null,
      fortressOwnerId: null,
      continentId: 0,
    };
    const yRaw = computeTileYield(simTileRaw, gov, isCenter, rawOpts);
    const rawVal = yRaw.food * 3.2 + yRaw.shields * 2.5 + yRaw.trade * 1.4;

    // Project best tech-unlocked tile improvement (road/rail + best of irrigation/farmland vs mine)
    const tDef = TERRAINS[t.terrain];
    let projVal = rawVal;
    if (!tDef.isWater && !tDef.isImpassable && !isCenter) {
      const roadSet = new Set<TileExtraId>(baseExtras);
      const canRoad = !baseExtras.has("river") || knowsBridges;
      if (canRoad) {
        roadSet.add("road");
        if (knowsRailroad) roadSet.add("railroad");
      }
      const evalExtras = (ex: Set<TileExtraId>) => {
        const y = computeTileYield({ ...simTileRaw, extras: ex }, gov, false, projOpts);
        return y.food * 3.2 + y.shields * 2.5 + y.trade * 1.4;
      };
      projVal = evalExtras(roadSet);
      if (tDef.canIrrigate) {
        const irrSet = new Set<TileExtraId>(roadSet);
        irrSet.add("irrigation");
        if (knowsRefrig) irrSet.add("farmland");
        projVal = Math.max(projVal, evalExtras(irrSet));
      }
      if (tDef.canMine) {
        const mineSet = new Set<TileExtraId>(roadSet);
        mineSet.add("mine");
        projVal = Math.max(projVal, evalExtras(mineSet));
      }
      // Project terrain clearing potential (e.g., draining Swamp -> Grassland, clearing Jungle -> Grassland)
      // discounted for worker clearing labor (less discount once Explosives/Engineers halve work time)
      const clearSpec = TERRAIN_TRANSFORMS[t.terrain];
      if (clearSpec.clearResult && clearSpec.clearTurns > 0 && !t.resource && !tDef.canIrrigate && !tDef.canMine) {
        const clearedTerrain = clearSpec.clearResult;
        const clearedDef = TERRAINS[clearedTerrain];
        const clearDiscount = known.has("explosives") ? 0.9 : 0.72;
        const evalCleared = (ex: Set<TileExtraId>) => {
          const y = computeTileYield({ ...simTileRaw, terrain: clearedTerrain, extras: ex }, gov, false, projOpts);
          return (y.food * 3.2 + y.shields * 2.5 + y.trade * 1.4) * clearDiscount;
        };
        projVal = Math.max(projVal, evalCleared(roadSet));
        if (clearedDef.canIrrigate) {
          const irrSet = new Set<TileExtraId>(roadSet);
          irrSet.add("irrigation");
          if (knowsRefrig) irrSet.add("farmland");
          projVal = Math.max(projVal, evalCleared(irrSet));
        }
      }
    } else {
      const yProj = computeTileYield(simTileRaw, gov, isCenter, projOpts);
      projVal = yProj.food * 3.2 + yProj.shields * 2.5 + yProj.trade * 1.4;
    }

    const tileVal = rawVal * (1 - projWeight) + projVal * projWeight;
    score += isCenter ? tileVal * 1.4 : dist === 1 ? tileVal * 1.1 : tileVal * 0.85;
  }

  if (hasFreshWater) score += 14;
  if (hasOcean) score += knowsSeafaring ? 10 : 6;
  // Prefer compact-yet-non-overlapping expansion (distance 4–6), with a gentle capped penalty for far/overseas regions
  if (existingCities.length > 0) {
    if (minCityDist >= 4 && minCityDist <= 6) score += 8;
    else if (minCityDist > 8) score -= Math.min(10, (minCityDist - 8) * 0.5);
  }

  if (useCache) cache.rawScores.set(idx, score);
  return score;
}

/**
 * Fast short-circuiting check for whether any viable city site (`rawScore >= 20`) exists
 * across the known map (on own landmasses, plus overseas landmasses if `canSettleOverseas` is true).
 * Accepts either a legacy numeric `searchRadius` or a `landmasses` array for full-map scanning.
 */
export function hasOpenCitySiteDynamic(
  view: PlayerView,
  ownCities: readonly HexCoord[],
  existingCities: readonly HexCoord[],
  searchRadiusOrLandmasses: number | Int32Array = 7,
  canSettleOverseas = false,
  siteCache?: CitySiteTurnCache,
): boolean {
  if (typeof searchRadiusOrLandmasses === "number") {
    const checked = new Set<number>();
    for (const c of ownCities) {
      for (const h of hexSpiral(c, searchRadiusOrLandmasses, view.topology)) {
        const idx = hexToIndex(h, view.topology);
        if (checked.has(idx)) continue;
        checked.add(idx);
        if (scoreCitySiteDynamic(view, h, existingCities, siteCache) >= 20) {
          return true;
        }
      }
    }
    return false;
  }

  const landmasses = searchRadiusOrLandmasses;
  const ownLandIds = new Set<number>();
  for (const c of ownCities) {
    const lm = landmasses[hexToIndex(c, view.topology)] ?? 0;
    if (lm > 0) ownLandIds.add(lm);
  }

  for (let idx = 0; idx < view.tiles.length; idx++) {
    const t = view.tiles[idx]!;
    if (!t.terrain || !TERRAINS[t.terrain].canFoundCity) continue;
    if (t.ownerId != null && t.ownerId !== view.self.id) continue;
    if (!canSettleOverseas && ownLandIds.size > 0) {
      const lm = landmasses[idx] ?? 0;
      if (lm > 0 && !ownLandIds.has(lm)) continue;
    }
    if (scoreCitySiteDynamic(view, { col: t.col, row: t.row }, existingCities, siteCache) >= 20) {
      return true;
    }
  }
  return false;
}

export function findBestCitySiteDynamic(
  view: PlayerView,
  from: HexCoord,
  existingCities: readonly HexCoord[],
  enemyUnits: readonly UnitView[],
  searchRadius?: number,
  landmasses?: Int32Array,
  allowOverseas = false,
  siteCache?: CitySiteTurnCache,
): { coord: HexCoord; score: number; isOverseas?: boolean } | null {
  const fromLm = landmasses ? (landmasses[hexToIndex(from, view.topology)] ?? 0) : 0;

  const evalCandidate = (
    h: HexCoord,
    isOverseas: boolean,
  ): { coord: HexCoord; score: number; isOverseas: boolean } | null => {
    const rawScore = scoreCitySiteDynamic(view, h, existingCities, siteCache);
    if (rawScore < 20) return null;
    const nearEnemy = enemyUnits.some((e) => hexDistance(h, e, view.topology) <= 3);
    const dist = hexDistance(from, h, view.topology);
    const adjScore = rawScore - dist * 1.2 - (nearEnemy ? 40 : 0) - (isOverseas ? 12 : 0);
    return { coord: h, score: adjScore, isOverseas };
  };

  if (searchRadius !== undefined && Number.isFinite(searchRadius) && searchRadius > 0) {
    let best: { coord: HexCoord; score: number; isOverseas: boolean } | null = null;
    for (const h of hexSpiral(from, searchRadius, view.topology)) {
      const cand = evalCandidate(h, false);
      if (cand && (!best || cand.score > best.score)) best = cand;
    }
    return best;
  }

  let bestLocal: { coord: HexCoord; score: number; isOverseas: boolean } | null = null;
  let bestOverseas: { coord: HexCoord; score: number; isOverseas: boolean } | null = null;

  for (let idx = 0; idx < view.tiles.length; idx++) {
    const t = view.tiles[idx]!;
    if (!t.terrain || !TERRAINS[t.terrain].canFoundCity) continue;
    if (t.ownerId != null && t.ownerId !== view.self.id) continue;
    const lm = landmasses ? (landmasses[idx] ?? 0) : 0;
    const isOverseas = fromLm > 0 && lm > 0 && lm !== fromLm;
    if (isOverseas && !allowOverseas) continue;
    const cand = evalCandidate({ col: t.col, row: t.row }, isOverseas);
    if (!cand) continue;
    if (!isOverseas) {
      if (!bestLocal || cand.score > bestLocal.score) bestLocal = cand;
    } else {
      if (!bestOverseas || cand.score > bestOverseas.score) bestOverseas = cand;
    }
  }

  return bestLocal ?? bestOverseas;
}
