import {
  type CityView,
  findHexPath,
  getStepMoveCost,
  type OrderDraft,
  type PlayerView,
  type TileView,
  type UnitView,
  VETERAN_MULTIPLIERS,
} from "@metis/engine";
import {
  BUILDINGS,
  FORTRESS_DEFENSE_BONUS_PCT,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";
import type { WarPlan } from "./war-planner";

/**
 * Fog-safe analytical combat win probability estimator operating strictly on `PlayerView`.
 * Never accesses server `GameState`.
 */
export function estimateViewCombatWinProb(view: PlayerView, attacker: UnitView, defender: UnitView): number {
  const aDef = UNIT_TYPES[attacker.type];
  const dDef = UNIT_TYPES[defender.type];
  if (aDef.attack <= 0) return 0;

  const aVet = VETERAN_MULTIPLIERS[Math.max(0, Math.min(VETERAN_MULTIPLIERS.length - 1, attacker.veteranLevel))]!;
  const dVet = VETERAN_MULTIPLIERS[Math.max(0, Math.min(VETERAN_MULTIPLIERS.length - 1, defender.veteranLevel))]!;

  const atkPower = aDef.attack * 10 * aVet;

  const tile = view.tiles[hexToIndex(defender, view.topology)];
  const tDef = tile?.terrain ? TERRAINS[tile.terrain] : TERRAINS.grassland;
  const extras = tile?.extras ?? [];
  const cityOnTile = view.cities.find((c) => c.col === defender.col && c.row === defender.row) ?? null;

  let defPower = dDef.defense * 10 * dVet;
  if (isLandClass(dDef.unitClass)) {
    defPower *= 1 + tDef.defenseBonusPct / 100;
    if (extras.includes("river")) defPower *= 1.25;
    if (defender.fortified) defPower *= 1.5;
    else if (cityOnTile !== null) defPower *= 1.25;
  }
  if (extras.includes("fortress") || extras.includes("airbase")) {
    defPower *= 1 + FORTRESS_DEFENSE_BONUS_PCT / 100;
  } else if (extras.includes("barb_camp")) {
    defPower *= 1.25;
  }
  if (dDef.isPikemen && aDef.isMounted) defPower *= 2.0;
  if (dDef.isAegis && isAirClass(aDef.unitClass)) defPower *= 5.0;
  if (dDef.isFighter && isAirClass(aDef.unitClass)) defPower *= 2.0;

  if (cityOnTile !== null && isLandClass(dDef.unitClass) && isLandClass(aDef.unitClass) && !aDef.igWall) {
    if (cityOnTile.hasCitadel) {
      defPower *= 1 + BUILDINGS.citadel_aleppo.landDefenseBonusPct / 100;
    } else if (cityOnTile.hasWalls) {
      defPower *= 1 + BUILDINGS.city_walls.landDefenseBonusPct / 100;
    }
  }

  defPower = Math.max(1, defPower);
  const pHit = atkPower / (atkPower + defPower);
  const pMiss = 1 - pHit;

  const aSteps = Math.ceil(attacker.hp / Math.max(1, dDef.firepower));
  const dSteps = Math.ceil(defender.hp / Math.max(1, aDef.firepower));

  const dp: number[][] = Array.from({ length: aSteps + 1 }, () => new Array<number>(dSteps + 1).fill(0));
  for (let i = 1; i <= aSteps; i++) dp[i]![0] = 1;
  for (let i = 1; i <= aSteps; i++) {
    for (let j = 1; j <= dSteps; j++) {
      dp[i]![j] = pHit * dp[i]![j - 1]! + pMiss * dp[i - 1]![j]!;
    }
  }
  return dp[aSteps]![dSteps]!;
}

/**
 * Selects the strongest enemy defender on `coord` against `attacker` (fog-safe mirror of engine `selectBestDefender`).
 */
export function selectViewBestDefender(
  view: PlayerView,
  coord: HexCoord,
  attacker: UnitView,
  enemyUnits: readonly UnitView[],
): UnitView | null {
  let best: UnitView | null = null;
  let lowestAttackerProb = Infinity;
  for (const e of enemyUnits) {
    if (e.col !== coord.col || e.row !== coord.row) continue;
    const p = estimateViewCombatWinProb(view, attacker, e);
    if (p < lowestAttackerProb || (p === lowestAttackerProb && best && e.hp > best.hp)) {
      lowestAttackerProb = p;
      best = e;
    }
  }
  return best;
}

/**
 * Slices a computed path to the exact prefix reachable within `unit.movesLeft` fragments
 * using real `getStepMoveCost()` (unlocking full road/railroad/maglev movement range).
 * When `mustLeaveMoves > 0`, stops before consuming all movement so a trailing action
 * (e.g. attack or bombard) can execute on the same turn.
 */
export function slicePathByMoveBudget(
  view: PlayerView,
  unit: UnitView,
  path: readonly HexCoord[],
  mustLeaveMoves = 0,
): { steps: HexCoord[]; movesLeftAfter: number } {
  let rem = unit.movesLeft;
  const steps: HexCoord[] = [];
  let prevCoord: HexCoord = { col: unit.col, row: unit.row };

  const uDef = UNIT_TYPES[unit.type];
  const pathOpts = { knownTechs: view.self.knownTechs };
  for (const next of path) {
    if (rem <= mustLeaveMoves) break;
    const fromTile = view.tiles[hexToIndex(prevCoord, view.topology)]!;
    const toTile = view.tiles[hexToIndex(next, view.topology)]!;
    const cost = getStepMoveCost(unit.type, fromTile, toTile, pathOpts);
    if (!Number.isFinite(cost)) break;
    const landWaterTransition =
      isLandClass(uDef.unitClass) &&
      fromTile.terrain !== undefined &&
      toTile.terrain !== undefined &&
      TERRAINS[fromTile.terrain].isWater !== TERRAINS[toTile.terrain].isWater;
    const after = landWaterTransition ? 0 : Math.max(0, rem - cost);
    if (mustLeaveMoves > 0 && after <= 0) break;
    steps.push(next);
    rem = after;
    prevCoord = next;
    if (rem <= 0) break;
  }

  return { steps, movesLeftAfter: rem };
}

export interface LandmassCache {
  readonly knownLandCount: number;
  readonly knownLandChecksum: number;
  readonly tileCount: number;
  readonly landmasses: Int32Array;
}

/**
 * Returns cached connected known-landmass IDs when no new land tiles have been revealed since
 * the previous turn; otherwise recomputes via `computeKnownLandmasses(view)`.
 */
export function getOrComputeKnownLandmasses(
  view: PlayerView,
  cache?: LandmassCache | null,
): { readonly landmasses: Int32Array; readonly cache: LandmassCache } {
  const n = view.tiles.length;
  let knownLandCount = 0;
  let knownLandChecksum = 0;
  for (let i = 0; i < n; i++) {
    const t = view.tiles[i]!;
    if (t.terrain && !TERRAINS[t.terrain].isWater) {
      knownLandCount++;
      knownLandChecksum = (knownLandChecksum + (i + 1) * 2654435761) | 0;
    }
  }
  if (
    cache &&
    cache.tileCount === n &&
    cache.knownLandCount === knownLandCount &&
    cache.knownLandChecksum === knownLandChecksum
  ) {
    return { landmasses: cache.landmasses, cache };
  }
  const landmasses = computeKnownLandmasses(view);
  return {
    landmasses,
    cache: { knownLandCount, knownLandChecksum, tileCount: n, landmasses },
  };
}

/**
 * Computes connected known-landmass IDs strictly from `PlayerView.tiles` (fog-safe).
 * Water or unknown tiles have landmassId = 0.
 */
export function computeKnownLandmasses(view: PlayerView): Int32Array {
  const n = view.tiles.length;
  const ids = new Int32Array(n);
  let nextId = 1;

  for (let i = 0; i < n; i++) {
    if (ids[i] !== 0) continue;
    const t = view.tiles[i]!;
    if (!t.terrain || TERRAINS[t.terrain].isWater) continue;

    const compId = nextId++;
    const queue: number[] = [i];
    ids[i] = compId;
    let head = 0;
    while (head < queue.length) {
      const curIdx = queue[head++]!;
      const curTile = view.tiles[curIdx]!;
      for (const nb of hexNeighbors(curTile, view.topology)) {
        const nbIdx = hexToIndex(nb, view.topology);
        if (ids[nbIdx] !== 0) continue;
        const nt = view.tiles[nbIdx]!;
        if (nt.terrain && !TERRAINS[nt.terrain].isWater) {
          ids[nbIdx] = compId;
          queue.push(nbIdx);
        }
      }
    }
  }
  return ids;
}

export function hasRemoteOverseasTargets(
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  enemyCities: readonly CityView[],
): boolean {
  const ownLandIds = new Set<number>();
  for (const c of ownCities) {
    const id = landmasses[hexToIndex(c, view.topology)] ?? 0;
    if (id > 0) ownLandIds.add(id);
  }
  if (ownLandIds.size === 0) return false;

  // Any visible enemy city on a different landmass?
  for (const ec of enemyCities) {
    const id = landmasses[hexToIndex(ec, view.topology)] ?? 0;
    if (id > 0 && !ownLandIds.has(id)) return true;
  }

  // Or any other known landmass with unsettled fertile tiles?
  for (let i = 0; i < landmasses.length; i++) {
    const id = landmasses[i]!;
    if (id > 0 && !ownLandIds.has(id)) {
      const t = view.tiles[i]!;
      if (t.terrain && TERRAINS[t.terrain].canFoundCity) return true;
    }
  }

  // Naval exploration fallback ONLY if we actually have a coastal city on open ocean/deep_ocean
  // AND there are still unexplored tiles bordering known ocean/deep_ocean.
  if (view.turn < 20 || ownCities.length < 2) return false;
  const hasOceanCoastalCity = ownCities.some((c) =>
    hexNeighbors(c, view.topology).some((n) => {
      const nt = view.tiles[hexToIndex(n, view.topology)];
      return nt?.terrain === "ocean" || nt?.terrain === "deep_ocean";
    }),
  );
  if (!hasOceanCoastalCity) return false;

  for (let i = 0; i < view.tiles.length; i++) {
    const t = view.tiles[i]!;
    if (t.terrain !== "ocean" && t.terrain !== "deep_ocean") continue;
    for (const nb of hexNeighbors(t, view.topology)) {
      const nt = view.tiles[hexToIndex(nb, view.topology)];
      if (nt?.visibility === "unknown") return true;
    }
  }
  return false;
}

function isSafeSeaTileForUnit(view: PlayerView, unit: UnitView, idx: number): boolean {
  const t = view.tiles[idx];
  if (!t?.terrain) return false;
  if (!TERRAINS[t.terrain].isWater) return false;
  const uDef = UNIT_TYPES[unit.type];
  if (uDef.unitClass === "trireme" && t.terrain === "deep_ocean") {
    return false;
  }
  return true;
}

export function pathSeaToward(
  view: PlayerView,
  unit: UnitView,
  goal: HexCoord,
  enemyUnits: readonly UnitView[],
): HexCoord[] | null {
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const goalIdx = hexToIndex(goal, view.topology);
  const path = findHexPath(
    { col: unit.col, row: unit.row },
    goal,
    unit.type,
    view.topology,
    (idx) => {
      const t: TileView = view.tiles[idx]!;
      const blocked =
        (idx !== goalIdx && enemySet.has(idx)) || (t.terrain !== undefined && !isSafeSeaTileForUnit(view, unit, idx));
      return {
        terrain: t.terrain,
        extras: t.extras,
        blocked,
      };
    },
    140,
  );
  if (!path || path.length === 0) return null;
  const maxSteps = Math.max(1, UNIT_TYPES[unit.type].moveRate);
  return path.slice(0, maxSteps);
}

export interface SeaFleet {
  readonly troopTransports: readonly UnitView[];
  readonly carriers: readonly UnitView[];
  readonly missileSubs: readonly UnitView[];
  readonly escorts: readonly UnitView[];
}

/** Buckets own sea units by cargo role. Every ship lands in exactly one bucket. */
export function classifySeaFleet(ownUnits: readonly UnitView[]): SeaFleet {
  const sea = ownUnits.filter((u) => isSeaClass(UNIT_TYPES[u.type].unitClass));
  const hasLandCargo = (u: UnitView): boolean => UNIT_TYPES[u.type].cargoClasses?.some(isLandClass) ?? false;
  const missileSubs = sea.filter((u) => {
    const classes = UNIT_TYPES[u.type].cargoClasses ?? [];
    return (
      UNIT_TYPES[u.type].cargoCapacity > 0 &&
      classes.includes("missile") &&
      !classes.some(isLandClass) &&
      !classes.includes("air") &&
      !classes.includes("heli")
    );
  });
  const missileIds = new Set(missileSubs.map((u) => u.id));
  const troopTransports = sea.filter(
    (u) => UNIT_TYPES[u.type].cargoCapacity > 0 && hasLandCargo(u) && !missileIds.has(u.id),
  );
  const carriers = sea.filter(
    (u) =>
      UNIT_TYPES[u.type].cargoCapacity > 0 &&
      !hasLandCargo(u) &&
      !missileIds.has(u.id) &&
      (UNIT_TYPES[u.type].cargoClasses?.some(isAirClass) ?? false),
  );
  const escorts = sea.filter((u) => UNIT_TYPES[u.type].cargoCapacity === 0 && UNIT_TYPES[u.type].attack > 0);
  return { troopTransports, carriers, missileSubs, escorts };
}

/** Picks a deterministic landing beach within 2 hexes of `objective`. */
export function pickLandingBeach(
  view: PlayerView,
  ship: UnitView,
  objective: HexCoord,
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
): { readonly water: HexCoord; readonly land: HexCoord } | null {
  let best: { water: HexCoord; land: HexCoord; score: number } | null = null;
  for (const land of hexSpiral(objective, 2, view.topology)) {
    const landIdx = hexToIndex(land, view.topology);
    const t = view.tiles[landIdx];
    if (!t?.terrain) continue;
    const tDef = TERRAINS[t.terrain];
    if (tDef.isWater || tDef.isImpassable) continue;
    const water = hexNeighbors(land, view.topology).find((n) =>
      isSafeSeaTileForUnit(view, ship, hexToIndex(n, view.topology)),
    );
    if (!water) continue;
    const enemiesWithin1 = enemyUnits.filter((e) => hexDistance(e, land, view.topology) <= 1).length;
    const enemyCityOnLand = enemyCities.some((c) => c.col === land.col && c.row === land.row);
    const score =
      -hexDistance(ship, water, view.topology) -
      6 * enemiesWithin1 -
      3 * (enemyCityOnLand ? 1 : 0) +
      tDef.defenseBonusPct * 0.05;
    if (
      !best ||
      score > best.score ||
      (score === best.score &&
        (water.col < best.water.col ||
          (water.col === best.water.col &&
            (water.row < best.water.row ||
              (water.row === best.water.row &&
                (land.col < best.land.col || (land.col === best.land.col && land.row < best.land.row)))))))
    ) {
      best = { water, land: { col: land.col, row: land.row }, score };
    }
  }
  return best ? { water: best.water, land: best.land } : null;
}

/** Picks the own coastal city closest to `objective` (tie: city id). */
export function pickNavalPickupCity(
  view: PlayerView,
  ownCities: readonly CityView[],
  objective: HexCoord,
): CityView | null {
  let best: CityView | null = null;
  let bestDist = Infinity;
  for (const city of [...ownCities].sort((a, b) => a.id - b.id)) {
    const coastal = hexNeighbors(city, view.topology).some((n) => {
      const t = view.tiles[hexToIndex(n, view.topology)];
      return t?.terrain !== undefined && TERRAINS[t.terrain].isWater;
    });
    if (!coastal) continue;
    const d = hexDistance(city, objective, view.topology);
    if (d < bestDist) {
      bestDist = d;
      best = city;
    }
  }
  return best;
}

/**
 * Coordinates naval transports, embarked cargo unloading, naval escorts, carriers, and land embarkation.
 * Returns the set of unit IDs that have already been issued naval/embarkation orders this turn.
 */
export function planNavalOperations(
  draft: OrderDraft,
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  warPlan: WarPlan | null,
): Set<number> {
  const ordered = new Set<number>();
  const fleet = classifySeaFleet(ownUnits);
  if (
    fleet.troopTransports.length === 0 &&
    fleet.carriers.length === 0 &&
    fleet.missileSubs.length === 0 &&
    fleet.escorts.length === 0
  ) {
    return ordered;
  }

  const ownLandIds = new Set<number>();
  for (const c of ownCities) {
    const id = landmasses[hexToIndex(c, view.topology)] ?? 0;
    if (id > 0) ownLandIds.add(id);
  }

  const remoteEnemyCities = enemyCities.filter((ec) => {
    const id = landmasses[hexToIndex(ec, view.topology)] ?? 0;
    return id > 0 && !ownLandIds.has(id);
  });

  // Helper: find a water tile adjacent to a target land hex
  const findAdjacentWater = (landCoord: HexCoord, ship: UnitView): HexCoord | null => {
    for (const n of hexNeighbors(landCoord, view.topology)) {
      const idx = hexToIndex(n, view.topology);
      if (isSafeSeaTileForUnit(view, ship, idx)) return n;
    }
    return null;
  };

  // Peaceful overseas colonization keeps its "any remote landmass" landing path.
  const findRemoteLandingCoast = (ship: UnitView): { water: HexCoord; land: HexCoord } | null => {
    const candidates: HexCoord[] = [];
    for (const ec of remoteEnemyCities) {
      for (const h of hexSpiral(ec, 2, view.topology)) {
        const idx = hexToIndex(h, view.topology);
        const t = view.tiles[idx];
        if (t?.terrain && !TERRAINS[t.terrain].isWater) {
          candidates.push(h);
        }
      }
    }
    if (candidates.length === 0) {
      for (let i = 0; i < landmasses.length; i++) {
        const id = landmasses[i]!;
        if (id > 0 && !ownLandIds.has(id)) {
          const t = view.tiles[i]!;
          if (t.terrain && TERRAINS[t.terrain].canFoundCity) {
            candidates.push({ col: t.col, row: t.row });
          }
        }
      }
    }

    let best: { water: HexCoord; land: HexCoord } | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const land of candidates) {
      const water = findAdjacentWater(land, ship);
      if (!water) continue;
      const d = hexDistance(ship, water, view.topology);
      if (d < bestDist) {
        bestDist = d;
        best = { water, land };
      }
    }
    return best;
  };

  // Remote active front drives a coordinated amphibious landing.
  const remoteFront =
    (warPlan?.fronts ?? [])
      .filter((f) => f.role === "offensive" && f.phase === "active" && f.requiresNaval)
      .sort((a, b) => a.targetPlayerId - b.targetPlayerId)[0] ?? null;
  const objective = remoteFront?.objective.coord ?? null;
  const beachShip = fleet.troopTransports[0] ?? fleet.escorts[0] ?? fleet.carriers[0] ?? null;
  const beach = objective && beachShip ? pickLandingBeach(view, beachShip, objective, enemyUnits, enemyCities) : null;

  // 1. Loaded troop transports: unload on the beach, else sail toward it (repeat-wave ferry).
  const unitById = new Map(ownUnits.map((u) => [u.id, u]));
  for (const ship of fleet.troopTransports) {
    if (ordered.has(ship.id)) continue;
    const cargo = ship.cargoIds.map((cid) => unitById.get(cid)).filter((u): u is UnitView => Boolean(u));
    if (cargo.length === 0) continue;

    if (beach && hexDistance(ship, beach.land, view.topology) === 1) {
      for (const cUnit of cargo) {
        draft.setUnitOrder({ unitId: cUnit.id, action: { kind: "unload", to: beach.land } });
        ordered.add(cUnit.id);
      }
      draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
      ordered.add(ship.id);
      continue;
    }

    if (beach) {
      const path = pathSeaToward(view, ship, beach.water, enemyUnits);
      if (path && path.length > 0) {
        draft.setUnitOrder({ unitId: ship.id, path });
        ordered.add(ship.id);
        continue;
      }
    }

    // Peaceful overseas colonization accepts a remote landmass of any kind.
    const unloadLand = hexNeighbors(ship, view.topology).find((n) => {
      const idx = hexToIndex(n, view.topology);
      const t = view.tiles[idx];
      if (!t?.terrain || TERRAINS[t.terrain].isWater) return false;
      const lm = landmasses[idx] ?? 0;
      const occupiedByEnemy = enemyUnits.some((e) => e.col === n.col && e.row === n.row);
      return !occupiedByEnemy && lm > 0 && !ownLandIds.has(lm);
    });
    if (unloadLand) {
      for (const cUnit of cargo) {
        draft.setUnitOrder({ unitId: cUnit.id, action: { kind: "unload", to: unloadLand } });
        ordered.add(cUnit.id);
      }
      draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
      ordered.add(ship.id);
      continue;
    }
    const landing = findRemoteLandingCoast(ship);
    if (landing) {
      const path = pathSeaToward(view, ship, landing.water, enemyUnits);
      if (path && path.length > 0) {
        draft.setUnitOrder({ unitId: ship.id, path });
        ordered.add(ship.id);
      }
    }
  }

  // 2. Empty transports: hold offshore for reinforcements, else stage at a pickup city and embark.
  const ownCityCoords = new Set(ownCities.map((c) => hexToIndex(c, view.topology)));
  const candidatesForEmbark = ownUnits
    .filter((u) => {
      if (ordered.has(u.id) || u.transportId !== null || u.workerTask) return false;
      const def = UNIT_TYPES[u.type];
      if (!isLandClass(def.unitClass)) return false;
      if (def.attack <= 0 && !def.canFoundCity) return false;
      // Don't pull the sole garrison out of an own city
      if (ownCityCoords.has(hexToIndex(u, view.topology))) {
        const defendersHere = ownUnits.filter(
          (o) => o.col === u.col && o.row === u.row && UNIT_TYPES[o.type].attack > 0,
        );
        if (defendersHere.length <= 1 && !def.canFoundCity) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (remoteEnemyCities.length === 0) {
        const aSet = UNIT_TYPES[a.type].canFoundCity ? 0 : 1;
        const bSet = UNIT_TYPES[b.type].canFoundCity ? 0 : 1;
        if (aSet !== bSet) return aSet - bSet;
      }
      return a.id - b.id;
    });

  const enemySetForEmbark = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const pickupObjective =
    objective ?? (remoteEnemyCities[0] ? { col: remoteEnemyCities[0].col, row: remoteEnemyCities[0].row } : null);
  const pickupCity = pickupObjective ? pickNavalPickupCity(view, ownCities, pickupObjective) : null;
  const pickupShip = fleet.troopTransports[0];
  const pickupWater = pickupCity && pickupShip ? findAdjacentWater(pickupCity, pickupShip) : null;

  for (const ship of fleet.troopTransports) {
    if (ordered.has(ship.id)) continue;
    const cap = UNIT_TYPES[ship.type].cargoCapacity;
    const freeSlots = cap - ship.cargoIds.length;
    if (freeSlots <= 0) continue;

    // Repeat wave: stay at the beach while land reinforcements walk to the shore.
    if (remoteFront && beach) {
      const reinforcementsNear = ownUnits.some(
        (u) =>
          u.transportId === null &&
          isLandClass(UNIT_TYPES[u.type].unitClass) &&
          UNIT_TYPES[u.type].attack > 0 &&
          !UNIT_TYPES[u.type].canFoundCity &&
          hexDistance(u, beach.land, view.topology) <= 8,
      );
      if (reinforcementsNear) {
        if (ship.col !== beach.water.col || ship.row !== beach.water.row) {
          const path = pathSeaToward(view, ship, beach.water, enemyUnits);
          if (path && path.length > 0) {
            draft.setUnitOrder({ unitId: ship.id, path });
            ordered.add(ship.id);
            continue;
          }
        }
        draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
        ordered.add(ship.id);
        continue;
      }
    }

    // Load any land candidate on the same or adjacent tile.
    let loadedAny = false;
    let remaining = freeSlots;
    for (const cand of candidatesForEmbark) {
      if (remaining <= 0 || ordered.has(cand.id)) continue;
      const dist = hexDistance(cand, ship, view.topology);
      if (dist <= 1) {
        if (dist === 0) {
          draft.setUnitOrder({ unitId: cand.id, action: { kind: "load", transportId: ship.id } });
        } else {
          draft.setUnitOrder({
            unitId: cand.id,
            path: [{ col: ship.col, row: ship.row }],
            action: { kind: "load", transportId: ship.id },
          });
        }
        ordered.add(cand.id);
        remaining--;
        loadedAny = true;
      }
    }

    if (loadedAny) {
      draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
      ordered.add(ship.id);
      continue;
    }

    // Call nearby land troops to walk to the pickup coast.
    const adjLand = hexNeighbors(ship, view.topology).find((n) => {
      const idx = hexToIndex(n, view.topology);
      const t = view.tiles[idx];
      return (
        t?.terrain !== undefined &&
        !TERRAINS[t.terrain].isWater &&
        !TERRAINS[t.terrain].isImpassable &&
        !enemySetForEmbark.has(idx)
      );
    });
    if (adjLand) {
      const adjLm = landmasses[hexToIndex(adjLand, view.topology)] ?? 0;
      const caller = candidatesForEmbark.find((cand) => {
        if (ordered.has(cand.id)) return false;
        const cLm = landmasses[hexToIndex(cand, view.topology)] ?? 0;
        if (adjLm > 0 && cLm > 0 && adjLm !== cLm) return false;
        const d = hexDistance(cand, adjLand, view.topology);
        return d >= 1 && d <= 14;
      });
      if (caller) {
        const walkPath = findHexPath(
          { col: caller.col, row: caller.row },
          adjLand,
          caller.type,
          view.topology,
          (idx) => {
            const tile = view.tiles[idx]!;
            return { terrain: tile.terrain, extras: tile.extras, blocked: enemySetForEmbark.has(idx) };
          },
          120,
        );
        if (walkPath && walkPath.length > 0) {
          const sliced = slicePathByMoveBudget(view, caller, walkPath, 0);
          if (sliced.steps.length > 0) {
            draft.setUnitOrder({ unitId: caller.id, path: sliced.steps });
            ordered.add(caller.id);
            draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
            ordered.add(ship.id);
            continue;
          }
        }
      }
    }

    // Sail to the pickup water (front objective first, else nearest coastal city).
    if (pickupWater && (pickupWater.col !== ship.col || pickupWater.row !== ship.row)) {
      const path = pathSeaToward(view, ship, pickupWater, enemyUnits);
      if (path && path.length > 0) {
        draft.setUnitOrder({ unitId: ship.id, path });
        ordered.add(ship.id);
        continue;
      }
    }
    if (!pickupCity) {
      const coastalCity = ownCities.find((c) => findAdjacentWater(c, ship) !== null);
      if (coastalCity) {
        const water = findAdjacentWater(coastalCity, ship);
        if (water && (water.col !== ship.col || water.row !== ship.row)) {
          const path = pathSeaToward(view, ship, water, enemyUnits);
          if (path && path.length > 0) {
            draft.setUnitOrder({ unitId: ship.id, path });
            ordered.add(ship.id);
            continue;
          }
        }
      }
    }

    exploreSeaStep(draft, view, ship, enemyUnits);
    ordered.add(ship.id);
  }

  // 3. Escorts: screen embarked friendly land units on water, then loaded carriers, hunt enemy ships/embarked units, else explore.
  const escortPool = [...fleet.escorts, ...fleet.missileSubs].sort((a, b) => a.id - b.id);
  const assignedEscorts = new Set<number>();
  const embarkedFriendlies = ownUnits
    .filter((u) => {
      if (u.transportId !== null || !isLandClass(UNIT_TYPES[u.type].unitClass)) return false;
      const t = view.tiles[hexToIndex(u, view.topology)];
      return t?.terrain !== undefined && TERRAINS[t.terrain].isWater;
    })
    .sort((a, b) => a.id - b.id);
  const loadedTransports = fleet.troopTransports.filter((t) => t.cargoIds.length > 0).sort((a, b) => a.id - b.id);
  const loadedCarriers = fleet.carriers.filter((c) => c.cargoIds.length > 0);

  const orderEscort = (ship: UnitView, escorted: UnitView): void => {
    const adjEnemy = enemyUnits.find((e) => {
      if (hexDistance(ship, e, view.topology) !== 1) return false;
      const eTile = view.tiles[hexToIndex(e, view.topology)];
      const onWater = eTile?.terrain !== undefined && TERRAINS[eTile.terrain].isWater;
      const canHit = isSeaClass(UNIT_TYPES[e.type].unitClass) || (isLandClass(UNIT_TYPES[e.type].unitClass) && onWater);
      return canHit && estimateViewCombatWinProb(view, ship, e) >= 0.5;
    });
    if (adjEnemy) {
      draft.setUnitOrder({
        unitId: ship.id,
        action: { kind: "attack", target: { col: adjEnemy.col, row: adjEnemy.row } },
      });
      ordered.add(ship.id);
      return;
    }
    if (hexDistance(ship, escorted, view.topology) > 0) {
      const path = pathSeaToward(view, ship, { col: escorted.col, row: escorted.row }, enemyUnits);
      if (path && path.length > 0) {
        draft.setUnitOrder({ unitId: ship.id, path });
        ordered.add(ship.id);
        return;
      }
    }
    draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
    ordered.add(ship.id);
  };

  for (const embarked of [...embarkedFriendlies, ...loadedTransports]) {
    const escort = escortPool
      .filter((e) => !assignedEscorts.has(e.id) && !ordered.has(e.id))
      .sort(
        (a, b) => hexDistance(a, embarked, view.topology) - hexDistance(b, embarked, view.topology) || a.id - b.id,
      )[0];
    if (!escort) continue;
    assignedEscorts.add(escort.id);
    orderEscort(escort, embarked);
  }
  for (const escort of escortPool) {
    if (assignedEscorts.has(escort.id) || ordered.has(escort.id)) continue;
    const carrierTarget = loadedCarriers.sort(
      (a, b) => hexDistance(escort, a, view.topology) - hexDistance(escort, b, view.topology) || a.id - b.id,
    )[0];
    const emptyTransport = fleet.troopTransports
      .filter((t) => t.cargoIds.length === 0)
      .sort((a, b) => hexDistance(escort, a, view.topology) - hexDistance(escort, b, view.topology) || a.id - b.id)[0];
    const target = carrierTarget ?? emptyTransport;
    if (target) {
      orderEscort(escort, target);
      continue;
    }
    const adjEnemy = enemyUnits.find(
      (e) =>
        hexDistance(escort, e, view.topology) === 1 &&
        isSeaClass(UNIT_TYPES[e.type].unitClass) &&
        estimateViewCombatWinProb(view, escort, e) >= 0.5,
    );
    if (adjEnemy) {
      draft.setUnitOrder({
        unitId: escort.id,
        action: { kind: "attack", target: { col: adjEnemy.col, row: adjEnemy.row } },
      });
      ordered.add(escort.id);
      continue;
    }
    exploreSeaStep(draft, view, escort, enemyUnits);
    ordered.add(escort.id);
  }

  // 4. Carriers: hold as refuel stations when aircraft are airborne, else stage near the front.
  const airUnits = ownUnits.filter((u) => isAirClass(UNIT_TYPES[u.type].unitClass));
  const maxAirFuel = airUnits.reduce((acc, u) => Math.max(acc, UNIT_TYPES[u.type].fuel), 0);
  for (const carrier of fleet.carriers) {
    if (ordered.has(carrier.id)) continue;
    const refueling = airUnits.some(
      (u) =>
        u.transportId === null &&
        !ownCities.some((c) => c.col === u.col && c.row === u.row) &&
        hexDistance(u, carrier, view.topology) <= UNIT_TYPES[u.type].fuel + 1,
    );
    if (refueling) {
      draft.setUnitOrder({ unitId: carrier.id, action: { kind: "skip" } });
      ordered.add(carrier.id);
      continue;
    }

    if (objective) {
      const radius = 2 + maxAirFuel * 2;
      const staging = hexSpiral(objective, radius, view.topology)
        .filter((h) => isSafeSeaTileForUnit(view, carrier, hexToIndex(h, view.topology)))
        .sort(
          (a, b) =>
            hexDistance(carrier, a, view.topology) - hexDistance(carrier, b, view.topology) ||
            a.col - b.col ||
            a.row - b.row,
        )[0];
      if (staging) {
        const path = pathSeaToward(view, carrier, staging, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: carrier.id, path });
          ordered.add(carrier.id);
          continue;
        }
      }
      draft.setUnitOrder({ unitId: carrier.id, action: { kind: "skip" } });
      ordered.add(carrier.id);
      continue;
    }

    const homedAir = airUnits.filter((u) => u.transportId === null).sort((a, b) => a.id - b.id)[0];
    const homeCity = homedAir
      ? [...ownCities].sort(
          (a, b) => hexDistance(a, homedAir, view.topology) - hexDistance(b, homedAir, view.topology) || a.id - b.id,
        )[0]
      : null;
    const homeWater = homeCity ? findAdjacentWater(homeCity, carrier) : null;
    if (homeWater && (homeWater.col !== carrier.col || homeWater.row !== carrier.row)) {
      const path = pathSeaToward(view, carrier, homeWater, enemyUnits);
      if (path && path.length > 0) {
        draft.setUnitOrder({ unitId: carrier.id, path });
        ordered.add(carrier.id);
        continue;
      }
    }
    exploreSeaStep(draft, view, carrier, enemyUnits);
    ordered.add(carrier.id);
  }

  return ordered;
}

function exploreSeaStep(draft: OrderDraft, view: PlayerView, ship: UnitView, enemyUnits: readonly UnitView[]): void {
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  let bestNeighbor: HexCoord | null = null;
  let bestScore = -1;

  for (const n of hexNeighbors(ship, view.topology)) {
    const idx = hexToIndex(n, view.topology);
    if (enemySet.has(idx)) continue;
    if (!isSafeSeaTileForUnit(view, ship, idx)) continue;
    let unknownCount = 0;
    for (const h of hexSpiral(n, 2, view.topology)) {
      if (view.tiles[hexToIndex(h, view.topology)]!.visibility === "unknown") unknownCount++;
    }
    if (unknownCount > bestScore) {
      bestScore = unknownCount;
      bestNeighbor = n;
    }
  }

  if (bestNeighbor) {
    draft.setUnitOrder({ unitId: ship.id, path: [bestNeighbor] });
  } else {
    draft.setUnitOrder({ unitId: ship.id, action: { kind: "skip" } });
  }
}

/**
 * Combined-arms siege coordination:
 * 1. Siege units (`bombardRate > 0`) bombard adjacent enemy stacks/cities first.
 * 2. Records which enemy tiles are being bombarded this turn.
 * 3. Assault units check `estimateViewCombatWinProb`: if a target is fortified/strong (winProb < 0.55)
 *    and a friendly siege unit is nearby (<= 2 hexes), the assault unit stages/fortifies instead of suiciding.
 */
export function planSiegeBombardments(
  draft: OrderDraft,
  view: PlayerView,
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  alreadyOrdered: Set<number>,
): Set<number> {
  const bombardedTileIndices = new Set<number>();
  const siegeUnits = ownUnits.filter(
    (u) => !alreadyOrdered.has(u.id) && u.movesLeft > 0 && u.transportId === null && UNIT_TYPES[u.type].bombardRate > 0,
  );

  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const ownCitySet = new Set(
    view.cities.filter((c) => c.ownerId === view.self.id).map((c) => hexToIndex(c, view.topology)),
  );
  const ownUnitSet = new Set(ownUnits.map((u) => hexToIndex(u, view.topology)));
  const enemyZoc = new Set<number>();
  for (const e of enemyUnits) {
    const eDef = UNIT_TYPES[e.type];
    if (!isLandClass(eDef.unitClass) || eDef.attack <= 0 || eDef.canFoundCity || eDef.canWorkTiles) continue;
    enemyZoc.add(hexToIndex(e, view.topology));
    for (const nb of hexNeighbors(e, view.topology)) enemyZoc.add(hexToIndex(nb, view.topology));
  }

  for (const siege of siegeUnits) {
    // 1. Prefer bombarding an adjacent enemy city garrison, else any adjacent enemy stack with highest HP
    const adjacentEnemies = enemyUnits.filter((e) => hexDistance(siege, e, view.topology) === 1);
    if (adjacentEnemies.length > 0) {
      adjacentEnemies.sort((a, b) => {
        const aInCity = enemyCities.some((c) => c.col === a.col && c.row === a.row) ? 1 : 0;
        const bInCity = enemyCities.some((c) => c.col === b.col && c.row === b.row) ? 1 : 0;
        if (bInCity !== aInCity) return bInCity - aInCity;
        return b.hp - a.hp || a.id - b.id;
      });
      const target = adjacentEnemies[0]!;
      draft.setUnitOrder({
        unitId: siege.id,
        action: { kind: "bombard", target: { col: target.col, row: target.row } },
      });
      alreadyOrdered.add(siege.id);
      bombardedTileIndices.add(hexToIndex(target, view.topology));
      continue;
    }

    // 2. Move + Bombard in the same turn if an enemy stack/city is reachable with moves left to fire
    const maxSearchDist = Math.min(6, UNIT_TYPES[siege.type].moveRate * 2 + 1);
    const nearbyTargets = enemyUnits
      .filter((e) => {
        const d = hexDistance(siege, e, view.topology);
        return d >= 2 && d <= maxSearchDist;
      })
      .sort((a, b) => {
        const aInCity = enemyCities.some((c) => c.col === a.col && c.row === a.row) ? 1 : 0;
        const bInCity = enemyCities.some((c) => c.col === b.col && c.row === b.row) ? 1 : 0;
        if (bInCity !== aInCity) return bInCity - aInCity;
        return hexDistance(siege, a, view.topology) - hexDistance(siege, b, view.topology) || b.hp - a.hp;
      });

    const canStepZoc = (fromIdx: number, toIdx: number): boolean => {
      if (ownCitySet.has(fromIdx) || ownCitySet.has(toIdx) || ownUnitSet.has(toIdx)) return true;
      return !(enemyZoc.has(fromIdx) && enemyZoc.has(toIdx));
    };

    for (const target of nearbyTargets.slice(0, 3)) {
      let bestApproach: HexCoord[] | null = null;
      for (const adj of hexNeighbors(target, view.topology)) {
        const adjIdx = hexToIndex(adj, view.topology);
        if (enemySet.has(adjIdx)) continue;
        const t = view.tiles[adjIdx];
        if (!t?.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) continue;
        const fullPath = findHexPath(
          { col: siege.col, row: siege.row },
          adj,
          siege.type,
          view.topology,
          (idx) => {
            const tile = view.tiles[idx]!;
            return { terrain: tile.terrain, extras: tile.extras, blocked: enemySet.has(idx) };
          },
          80,
          { canStep: canStepZoc },
        );
        if (!fullPath || fullPath.length === 0) continue;
        const sliced = slicePathByMoveBudget(view, siege, fullPath, 0.001);
        if (sliced.steps.length === fullPath.length && sliced.movesLeftAfter > 0) {
          if (!bestApproach || sliced.steps.length < bestApproach.length) {
            bestApproach = sliced.steps;
          }
        }
      }
      if (bestApproach) {
        draft.setUnitOrder({
          unitId: siege.id,
          path: bestApproach,
          action: { kind: "bombard", target: { col: target.col, row: target.row } },
        });
        alreadyOrdered.add(siege.id);
        bombardedTileIndices.add(hexToIndex(target, view.topology));
        break;
      }
    }
  }

  return bombardedTileIndices;
}

export function shouldHoldForSiegeSupport(
  view: PlayerView,
  attacker: UnitView,
  targetEnemy: UnitView,
  ownUnits: readonly UnitView[],
  bombardedTileIndices: ReadonlySet<number>,
): boolean {
  const winProb = estimateViewCombatWinProb(view, attacker, targetEnemy);
  if (winProb >= 0.55) return false;
  // If a siege unit is already bombarding this tile this turn or is within 2 hexes, wait to strike after softening!
  const targetIdx = hexToIndex(targetEnemy, view.topology);
  if (bombardedTileIndices.has(targetIdx)) return true;
  const nearbySiege = ownUnits.some(
    (u) =>
      UNIT_TYPES[u.type].bombardRate > 0 && u.transportId === null && hexDistance(u, targetEnemy, view.topology) <= 2,
  );
  return nearbySiege && winProb < 0.45;
}
