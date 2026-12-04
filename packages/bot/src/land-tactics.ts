import { type CityView, findHexPath, type PlayerView, type TileView, type UnitView } from "@metis/engine";
import {
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";
import { slicePathByMoveBudget } from "./tactics";
import type { CityRole } from "./valuation";
import type { WarPlan } from "./war-planner";

export interface LandZocOptions {
  readonly avoidEnemyZoc?: boolean;
  readonly enemyZocSet?: ReadonlySet<number>;
  readonly ownCitySet?: ReadonlySet<number>;
  readonly ownUnitSet?: ReadonlySet<number>;
}

export function buildEnemyZocSet(view: PlayerView, enemyUnits: readonly UnitView[]): Set<number> {
  const zoc = new Set<number>();
  for (const e of enemyUnits) {
    const eDef = UNIT_TYPES[e.type];
    if (!isLandClass(eDef.unitClass) || eDef.attack <= 0 || eDef.canFoundCity || eDef.canWorkTiles) continue;
    zoc.add(hexToIndex(e, view.topology));
    for (const nb of hexNeighbors(e, view.topology)) {
      zoc.add(hexToIndex(nb, view.topology));
    }
  }
  return zoc;
}

export function pathLandToward(
  view: PlayerView,
  unit: UnitView,
  goal: HexCoord,
  enemyUnits: readonly UnitView[],
  opts?: LandZocOptions,
): HexCoord[] | null {
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const goalIdx = hexToIndex(goal, view.topology);
  const zoc = opts?.enemyZocSet ?? buildEnemyZocSet(view, enemyUnits);
  const friendlyCities = opts?.ownCitySet;
  const friendlyUnits = opts?.ownUnitSet;
  const uDef = UNIT_TYPES[unit.type];
  const enforceZocStep = isLandClass(uDef.unitClass) && !uDef.igZoc;
  const canStepZoc = enforceZocStep
    ? (fromIdx: number, toIdx: number): boolean => {
        if (friendlyCities?.has(fromIdx) || friendlyCities?.has(toIdx) || friendlyUnits?.has(toIdx)) {
          return true;
        }
        return !(zoc.has(fromIdx) && zoc.has(toIdx));
      }
    : undefined;
  const pathOpts = {
    ...(canStepZoc ? { canStep: canStepZoc } : {}),
    knownTechs: view.self.knownTechs,
  };
  // Identify water tiles threatened by visible enemy warships (within 3 hexes) unless covered by a friendly warship.
  // Safe lakes/straits with no nearby enemy warships remain completely open for fast embarkation.
  const enemyWarships = enemyUnits.filter((e) => {
    const ed = UNIT_TYPES[e.type];
    return isSeaClass(ed.unitClass) && ed.attack > 0;
  });
  const friendlyWarships =
    enemyWarships.length > 0
      ? view.units.filter((u) => {
          if (u.ownerId !== view.self.id) return false;
          const ud = UNIT_TYPES[u.type];
          return isSeaClass(ud.unitClass) && ud.attack > 0;
        })
      : [];
  const isUnescortedWaterThreat = (t: TileView): boolean => {
    if (enemyWarships.length === 0 || !t.terrain || !TERRAINS[t.terrain].isWater) return false;
    const threatened = enemyWarships.some((ew) => hexDistance(t, ew, view.topology) <= 3);
    if (!threatened) return false;
    return !friendlyWarships.some((fw) => hexDistance(t, fw, view.topology) <= 1);
  };

  let path: HexCoord[] | null = null;

  if (opts?.avoidEnemyZoc) {
    path = findHexPath(
      { col: unit.col, row: unit.row },
      goal,
      unit.type,
      view.topology,
      (idx) => {
        const t: TileView = view.tiles[idx]!;
        const blocked =
          idx !== goalIdx &&
          (enemySet.has(idx) || (zoc.has(idx) && !(friendlyCities?.has(idx) ?? false)) || isUnescortedWaterThreat(t));
        return { terrain: t.terrain, extras: t.extras, blocked };
      },
      120,
      pathOpts,
    );
  }

  if (!path) {
    path = findHexPath(
      { col: unit.col, row: unit.row },
      goal,
      unit.type,
      view.topology,
      (idx) => {
        const t: TileView = view.tiles[idx]!;
        return {
          terrain: t.terrain,
          extras: t.extras,
          blocked: idx !== goalIdx && enemySet.has(idx),
        };
      },
      120,
      pathOpts,
    );
  }
  if (!path || path.length === 0) return null;
  const sliced = slicePathByMoveBudget(view, unit, path, 0);
  return sliced.steps.length > 0 ? sliced.steps : path.slice(0, 1);
}

/**
 * Finds the shortest approach path to an adjacent hex of `target` that leaves `movesLeft > 0`
 * so `unit` can Move + Attack on the same turn. Returns `[]` if already adjacent, or `null` if unreachable this turn.
 */
export function findMoveAndAttackApproach(
  view: PlayerView,
  unit: UnitView,
  target: HexCoord,
  enemyUnits: readonly UnitView[],
  zocOpts?: LandZocOptions,
): HexCoord[] | null {
  if (unit.movesLeft <= 0) return null;
  const dist = hexDistance(unit, target, view.topology);
  if (dist === 1) return [];
  const uDef = UNIT_TYPES[unit.type];
  const maxReach = Math.min(8, uDef.moveRate * 2 + 2);
  if (dist > maxReach) return null;

  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const zoc = zocOpts?.enemyZocSet ?? buildEnemyZocSet(view, enemyUnits);
  const friendlyCities = zocOpts?.ownCitySet;
  const friendlyUnits = zocOpts?.ownUnitSet;
  const enforceZocStep = isLandClass(uDef.unitClass) && !uDef.igZoc;
  const canStepZoc = enforceZocStep
    ? (fromIdx: number, toIdx: number): boolean => {
        if (friendlyCities?.has(fromIdx) || friendlyCities?.has(toIdx) || friendlyUnits?.has(toIdx)) return true;
        return !(zoc.has(fromIdx) && zoc.has(toIdx));
      }
    : undefined;

  let bestPath: HexCoord[] | null = null;
  for (const adj of hexNeighbors(target, view.topology)) {
    const adjIdx = hexToIndex(adj, view.topology);
    if (enemySet.has(adjIdx)) continue;
    const t = view.tiles[adjIdx];
    if (!t?.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) continue;
    const fullPath = findHexPath(
      { col: unit.col, row: unit.row },
      adj,
      unit.type,
      view.topology,
      (idx) => {
        const tile = view.tiles[idx]!;
        return { terrain: tile.terrain, extras: tile.extras, blocked: enemySet.has(idx) };
      },
      80,
      canStepZoc ? { canStep: canStepZoc } : undefined,
    );
    if (!fullPath || fullPath.length === 0) continue;
    const sliced = slicePathByMoveBudget(view, unit, fullPath, 0.001);
    if (sliced.steps.length === fullPath.length && sliced.movesLeftAfter > 0) {
      if (!bestPath || sliced.steps.length < bestPath.length) {
        bestPath = sliced.steps;
      }
    }
  }
  return bestPath;
}

/**
 * Selects a retreat/reinforcement cutoff hex at distance 1..2 from `objective`
 * for fast mobile units (`moveRate >= 4`) to project Zone of Control behind the front.
 */
export function pickFlankZocCoord(
  view: PlayerView,
  unit: UnitView,
  objective: HexCoord,
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  claimedFlankIdx: ReadonlySet<number>,
): HexCoord | null {
  const topo = view.topology;
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, topo)));
  const objIdx = hexToIndex(objective, topo);

  const rearCity = enemyCities
    .filter((c) => hexToIndex(c, topo) !== objIdx)
    .sort((a, b) => hexDistance(objective, a, topo) - hexDistance(objective, b, topo))[0];

  const objToRear = rearCity ? hexDistance(objective, rearCity, topo) : 0;

  let bestCoord: HexCoord | null = null;
  let bestScore = -Infinity;

  const visited = new Set<number>([objIdx]);
  const ring1 = hexNeighbors(objective, topo);
  const candidates: HexCoord[] = [];
  for (const h1 of ring1) {
    const i1 = hexToIndex(h1, topo);
    if (!visited.has(i1)) {
      visited.add(i1);
      candidates.push(h1);
    }
    for (const h2 of hexNeighbors(h1, topo)) {
      const i2 = hexToIndex(h2, topo);
      if (!visited.has(i2)) {
        visited.add(i2);
        candidates.push(h2);
      }
    }
  }

  for (const coord of candidates) {
    const idx = hexToIndex(coord, topo);
    if (claimedFlankIdx.has(idx) || enemySet.has(idx)) continue;
    const t = view.tiles[idx];
    if (!t?.terrain) continue;
    const tDef = TERRAINS[t.terrain];
    if (tDef.isWater || tDef.isImpassable) continue;

    let score = tDef.defenseBonusPct * 0.15;
    if (t.extras?.includes("road") || t.extras?.includes("railroad")) score += 6;
    if (rearCity) {
      const dRear = hexDistance(coord, rearCity, topo);
      if (dRear < objToRear) {
        score += 18;
      }
    }
    const friendlyNear = ownUnits.some(
      (o) => o.id !== unit.id && hexDistance(o, coord, topo) <= 1 && UNIT_TYPES[o.type].attack > 0,
    );
    if (!friendlyNear) score += 10;

    score -= hexDistance(unit, coord, topo) * 1.8;

    if (score > bestScore) {
      bestScore = score;
      bestCoord = coord;
    }
  }

  return bestCoord;
}

export interface OutpostCandidate {
  readonly coord: HexCoord;
  readonly landmass: number;
  readonly score: number;
}

/**
 * Veteran-aware retreat HP threshold: higher-veterancy units rotate out to heal earlier
 * so hard-won combat multipliers (`VETERAN_MULTIPLIERS`) are preserved.
 */
export function getVeteranRetreatHpPct(veteranLevel: number): number {
  if (veteranLevel >= 2) return 0.6;
  if (veteranLevel >= 1) return 0.55;
  return 0.4;
}

/**
 * Finds the nearest friendly city or friendly fortress on the same landmass to rotate a damaged unit to heal.
 */
export function findNearestHealCoord(
  view: PlayerView,
  unit: UnitView,
  ownCities: readonly CityView[],
  landmasses?: Int32Array,
): HexCoord | null {
  const topo = view.topology;
  const uLm = landmasses ? (landmasses[hexToIndex(unit, topo)] ?? 0) : 0;
  let best: HexCoord | null = null;
  let bestScore = Infinity;

  for (const c of ownCities) {
    const cLm = landmasses ? (landmasses[hexToIndex(c, topo)] ?? 0) : 0;
    if (uLm > 0 && cLm > 0 && uLm !== cLm) continue;
    const d = hexDistance(unit, c, topo);
    if (d < bestScore) {
      bestScore = d;
      best = { col: c.col, row: c.row };
    }
  }

  for (let idx = 0; idx < view.tiles.length; idx++) {
    const t = view.tiles[idx]!;
    if (!t.extras?.includes("fortress")) continue;
    if (t.ownerId !== null && t.ownerId !== view.self.id) continue;
    const tLm = landmasses ? (landmasses[idx] ?? 0) : 0;
    if (uLm > 0 && tLm > 0 && uLm !== tLm) continue;
    // Slight +0.5 tie-breaker penalty vs cities (cities also protect against capture & provide Barracks heal)
    const d = hexDistance(unit, t, topo) + 0.5;
    if (d < bestScore) {
      bestScore = d;
      best = { col: t.col, row: t.row };
    }
  }

  return best;
}

/**
 * Selects a defensive ZoC screening hex at distance 1..2 from `city` that interposes
 * between `city` and `approachingEnemies`, prioritizing hills/forests/rivers/fortresses.
 */
export function pickCityScreenCoord(
  view: PlayerView,
  unit: UnitView,
  city: CityView,
  approachingEnemies: readonly UnitView[],
  ownUnits: readonly UnitView[],
  claimedScreenIdx: ReadonlySet<number>,
): HexCoord | null {
  if (approachingEnemies.length === 0) return null;
  const topo = view.topology;
  const cityIdx = hexToIndex(city, topo);
  const enemySet = new Set(approachingEnemies.map((e) => hexToIndex(e, topo)));

  const visited = new Set<number>([cityIdx]);
  const candidates: HexCoord[] = [];
  for (const h1 of hexNeighbors(city, topo)) {
    const i1 = hexToIndex(h1, topo);
    if (!visited.has(i1)) {
      visited.add(i1);
      candidates.push(h1);
    }
    for (const h2 of hexNeighbors(h1, topo)) {
      const i2 = hexToIndex(h2, topo);
      if (!visited.has(i2)) {
        visited.add(i2);
        candidates.push(h2);
      }
    }
  }

  let bestCoord: HexCoord | null = null;
  let bestScore = -Infinity;

  for (const coord of candidates) {
    const idx = hexToIndex(coord, topo);
    if (claimedScreenIdx.has(idx) || enemySet.has(idx)) continue;
    const t = view.tiles[idx];
    if (!t?.terrain) continue;
    const tDef = TERRAINS[t.terrain];
    if (tDef.isWater || tDef.isImpassable) continue;

    // Must interpose between the city and at least one approaching enemy
    let interposes = 0;
    let zocCovers = 0;
    for (const e of approachingEnemies) {
      const dCityEnemy = hexDistance(city, e, topo);
      const dTileEnemy = hexDistance(coord, e, topo);
      if (dTileEnemy < dCityEnemy) interposes++;
      if (dTileEnemy <= 2) zocCovers++;
    }
    if (interposes === 0) continue;

    let score = tDef.defenseBonusPct * 0.25 + interposes * 14 + zocCovers * 8;
    if (t.extras?.includes("river")) score += 10;
    if (t.extras?.includes("fortress")) score += 24;
    if (t.extras?.includes("road") || t.extras?.includes("railroad")) score += 5;

    const friendlyOnTile = ownUnits.some(
      (o) => o.id !== unit.id && o.col === coord.col && o.row === coord.row && UNIT_TYPES[o.type].defense >= 1,
    );
    if (friendlyOnTile) score -= 12;

    score -= hexDistance(unit, coord, topo) * 3.0;
    if (score > bestScore) {
      bestScore = score;
      bestCoord = coord;
    }
  }

  return bestCoord;
}

export function selectKeyTerrainOutposts(
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  cityRoles: ReadonlyMap<number, CityRole>,
  enemyCities: readonly CityView[],
  warPlan: WarPlan | null,
): OutpostCandidate[] {
  if (ownCities.length === 0) return [];
  const topo = view.topology;
  const ownCitySet = new Set(ownCities.map((c) => hexToIndex(c, topo)));
  const frontierCities = ownCities.filter((c) => cityRoles.get(c.id) === "frontier");
  const anchorCities = frontierCities.length > 0 ? frontierCities : ownCities.slice(0, 2);
  const candidates = new Map<number, OutpostCandidate>();

  for (const fc of anchorCities) {
    const fcLm = landmasses[hexToIndex(fc, topo)] ?? 0;
    const nearestEnemyCity = enemyCities
      .filter((ec) => (landmasses[hexToIndex(ec, topo)] ?? 0) === fcLm)
      .sort((a, b) => hexDistance(fc, a, topo) - hexDistance(fc, b, topo))[0];
    const focusCoord =
      warPlan?.fronts[0]?.rallyCoord ??
      (nearestEnemyCity ? { col: nearestEnemyCity.col, row: nearestEnemyCity.row } : null);

    for (let idx = 0; idx < view.tiles.length; idx++) {
      if (ownCitySet.has(idx)) continue;
      const t = view.tiles[idx]!;
      if (!t.terrain) continue;
      const tDef = TERRAINS[t.terrain];
      if (tDef.isWater || tDef.isImpassable) continue;
      const lm = landmasses[idx] ?? 0;
      if (fcLm > 0 && lm > 0 && lm !== fcLm) continue;

      const dCity = hexDistance(fc, t, topo);
      if (dCity < 2 || dCity > 4) continue;

      let passableNeighbors = 0;
      for (const nb of hexNeighbors(t, topo)) {
        const nbTile = view.tiles[hexToIndex(nb, topo)];
        if (nbTile?.terrain && !TERRAINS[nbTile.terrain].isWater && !TERRAINS[nbTile.terrain].isImpassable) {
          passableNeighbors++;
        }
      }

      let score = tDef.defenseBonusPct * 0.2;
      if (t.extras?.includes("river")) score += 8;
      if (t.extras?.includes("fortress")) score += 22;
      if (passableNeighbors <= 3) score += (4 - passableNeighbors) * 10;
      if (focusCoord) {
        const fcToFocus = hexDistance(fc, focusCoord, topo);
        const tToFocus = hexDistance(t, focusCoord, topo);
        if (tToFocus < fcToFocus) {
          score += 12;
        }
      }
      if (t.ownerId === view.self.id) score += 4;
      if (score >= 12) {
        const prev = candidates.get(idx);
        if (!prev || score > prev.score) {
          candidates.set(idx, { coord: { col: t.col, row: t.row }, landmass: lm, score });
        }
      }
    }
  }

  return [...candidates.values()]
    .sort((a, b) => b.score - a.score || a.coord.col - b.coord.col || a.coord.row - b.coord.row)
    .slice(0, 4);
}
