import {
  type CityGovernorFocus,
  type CityView,
  computeTileYield,
  findHexPath,
  type GameEvent,
  type OrderDraft,
  type PlayerView,
  type ProductionTarget,
  type TileState,
  type TileView,
  type TileYieldOptions,
  type UnitView,
} from "@metis/engine";
import {
  BUILDINGS,
  type BuildingId,
  GOVERNMENTS,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getRushBuyCost,
  getUnitUpgradeCost,
  getUpgradeTarget,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isLandClass,
  type LeaderPersonality,
  MAX_TRADE_ROUTES_PER_CITY,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  type TechId,
  type TileExtraId,
  UNIT_TYPES,
} from "@metis/shared";
import { slicePathByMoveBudget } from "./tactics";
import { type MilitaryRoleDeficit, pickDeficitMilitaryRole } from "./unit-groups";
import {
  type CityRole,
  type CityWaterProfile,
  canBuildBuildingInView,
  type EmpirePosture,
  getCitySizeCapFromBuildings,
  getCityWaterProfile,
  isUnitBuildable,
  personalityFactor,
  pickBestUnitForRole,
  scoreBuildingForCity,
  type UnitRole,
  type ValuationContext,
  type VictoryGoal,
} from "./valuation";
import type { NeighborAssessment, WarPlan } from "./war-planner";

/**
 * Persistent fog-safe memory maintained per `StrategicAgent` across turns.
 */
export interface StrategicMemory {
  warPlan: WarPlan | null;
  cityRoles: Map<number, CityRole>;
  hostilityByPlayer: Map<number, number>;
  lastWarCheckTurn: number;
}

export function createStrategicMemory(): StrategicMemory {
  return {
    warPlan: null,
    cityRoles: new Map(),
    hostilityByPlayer: new Map(),
    lastWarCheckTurn: 0,
  };
}

/**
 * Updates persistent memory from visible `GameEvent[]` (strictly fog-safe).
 */
export function updateMemoryFromEvents(memory: StrategicMemory, view: PlayerView, events: readonly GameEvent[]): void {
  const selfId = view.self.id;
  for (const ev of events) {
    if (ev.type === "city_captured" && ev.oldOwnerId === selfId) {
      const prev = memory.hostilityByPlayer.get(ev.newOwnerId) ?? 0;
      memory.hostilityByPlayer.set(ev.newOwnerId, prev + 3);
    } else if (ev.type === "diplomacy_changed" && ev.state === "war") {
      const other = ev.playerA === selfId ? ev.playerB : ev.playerB === selfId ? ev.playerA : null;
      if (other !== null) {
        const prev = memory.hostilityByPlayer.get(other) ?? 0;
        memory.hostilityByPlayer.set(other, prev + 1);
      }
    }
  }
}

/**
 * Computes the fraction of tiles still `unknown` in `PlayerView`.
 */
export function computeUnknownFraction(view: PlayerView): number {
  if (view.tiles.length === 0) return 0;
  let unknown = 0;
  for (const t of view.tiles) {
    if (t.visibility === "unknown") unknown++;
  }
  return unknown / view.tiles.length;
}

/**
 * Classifies each owned city dynamically into `core`, `fringe`, `frontier`, or `naval_hub`
 * based on waste/corruption, threat proximity, size/potential, and coastal access.
 */
export function classifyCityRoles(
  view: PlayerView,
  ownCities: readonly CityView[],
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  hasRemoteTargets: boolean,
  personality?: LeaderPersonality | null,
): Map<number, CityRole> {
  const roles = new Map<number, CityRole>();
  if (ownCities.length === 0) return roles;

  const capital = ownCities.find((c) => c.ownDetails?.buildings.includes("palace")) ?? ownCities[0]!;
  let assignedNavalHubs = 0;
  const highNaval = (personality?.navalAffinity ?? 50) >= 75;
  const wantsNavalHubs = hasRemoteTargets || (highNaval && ownCities.length >= 2);
  const maxNavalHubs = wantsNavalHubs ? Math.max(1, Math.min(2, Math.floor(ownCities.length / 2))) : 0;

  for (const city of ownCities) {
    const details = city.ownDetails;
    if (!details) {
      roles.set(city.id, "core");
      continue;
    }

    const sum = details.summary;
    const distCap = hexDistance(city, capital, view.topology);
    const enemyThreatNear =
      enemyUnits.some((e) => e.ownerId !== 0 && hexDistance(city, e, view.topology) <= 6) ||
      enemyCities.some((ec) => ec.ownerId !== 0 && hexDistance(city, ec, view.topology) <= 7);

    if (enemyThreatNear && city.id !== capital.id) {
      roles.set(city.id, "frontier");
      continue;
    }

    const wp = getCityWaterProfile(view, city);
    if (
      wantsNavalHubs &&
      wp.hasOcean &&
      assignedNavalHubs < maxNavalHubs &&
      (ownCities.length >= 2 || city.size >= 3)
    ) {
      roles.set(city.id, "naval_hub");
      assignedNavalHubs++;
      continue;
    }

    const wasteRatio = sum.shieldOutput > 0 ? sum.wasteShields / sum.shieldOutput : 0;
    const corrRatio = sum.tradeOutput > 0 ? sum.corruptionTrade / sum.tradeOutput : 0;
    const isHighCorruption = wasteRatio >= 0.35 || corrRatio >= 0.4 || distCap >= 10;

    if (city.id === capital.id || (!isHighCorruption && (city.size >= 3 || distCap <= 5))) {
      roles.set(city.id, "core");
    } else {
      roles.set(city.id, "fringe");
    }
  }

  return roles;
}

/**
 * Deterministically chooses the empire's primary victory focus from leader personality
 * and observable empire/diplomatic state (strictly fog-safe).
 */
export function chooseVictoryGoal(
  view: PlayerView,
  neighbors: readonly NeighborAssessment[],
  personality?: LeaderPersonality | null,
): VictoryGoal {
  const ss = view.self.spaceship;
  const hasSpaceParts = ss.structurals + ss.propulsion + ss.fuel + ss.habitation + ss.lifeSupport + ss.solarPanel > 0;
  const ownApollo = view.builtWonders.some((w) => w.id === "apollo_program" && w.ownerId === view.self.id);
  if (ownApollo || hasSpaceParts) return "space_race";

  const agg = personality?.aggression ?? 50;
  const sci = personality?.science ?? 50;
  const infra = personality?.infrastructure ?? 50;
  const wonder = personality?.wonderAffinity ?? 50;
  const trust = personality?.diplomacyTrust ?? 50;

  const avgPowerRatio =
    neighbors.length > 0 ? neighbors.reduce((acc, n) => acc + n.powerRatio, 0) / neighbors.length : 1.0;

  // High-aggression or militarily dominant empires pursue Conquest
  if (agg >= 65 || (agg >= 50 && avgPowerRatio >= 1.35)) {
    return "conquest";
  }

  // Strong wonder/culture leaders pursue Culture only if meaningfully accumulating culture
  if (wonder >= 70 && view.self.culture >= 2000) {
    return "culture";
  }

  // Very peaceful, high-trust leaders can pursue Allied Victory when no one is hostile
  if (
    trust >= 75 &&
    agg <= 35 &&
    neighbors.length > 0 &&
    neighbors.every((n) => n.relation !== "war" && n.attitudeTier !== "furious" && n.attitudeTier !== "annoyed")
  ) {
    return "allied";
  }

  // Science / builder leaders (and balanced leaders without military dominance) push Space Race
  if (sci >= 55 || infra >= 55) {
    return "space_race";
  }

  return avgPowerRatio >= 1.2 ? "conquest" : "space_race";
}

/**
 * Determines the empire's macro strategic posture ("nation as organism").
 */
export function computeEmpirePosture(
  view: PlayerView,
  ownCities: readonly CityView[],
  warPlan: WarPlan | null,
  unknownFraction: number,
  openSitesAvailable: boolean,
  personality?: LeaderPersonality | null,
  victoryGoal?: VictoryGoal,
): EmpirePosture {
  const activeWars = view.diplomacy.filter((d) => d.state === "war").length;
  if (activeWars > 0) return "war";

  // Victory push if Apollo Program is built, culture is high, or Space Race civ is in late-game tech push
  const apolloBuilt = view.builtWonders.some((w) => w.id === "apollo_program");
  if (apolloBuilt || view.self.culture >= 7500 || (victoryGoal === "space_race" && view.self.knownTechs.length >= 40)) {
    return "victory_push";
  }

  if (warPlan?.fronts.some((f) => f.phase === "mobilize")) {
    return "mobilize";
  }

  // Expand while fertile room exists and empire economy/happiness can sustain more cities
  const expandCityCap = Math.max(4, Math.min(8, Math.round(6 + ((personality?.expansion ?? 50) - 50) / 25)));
  const healthyEconomy = view.self.netGoldPerTurn >= 0 && !ownCities.some((c) => c.ownDetails?.summary.inDisorder);
  if (
    openSitesAvailable &&
    (ownCities.length < expandCityCap ||
      unknownFraction > 0.45 ||
      (healthyEconomy && ownCities.length < expandCityCap + 4))
  ) {
    return "expand";
  }

  return "develop";
}

/**
 * Chooses the optimal engine `CityGovernorFocus` for a city given its role, size cap, and empire posture.
 */
export function chooseCityGovernorFocus(
  view: PlayerView,
  city: CityView,
  role: CityRole,
  posture: EmpirePosture,
): CityGovernorFocus {
  const details = city.ownDetails;
  if (!details) return "balanced";
  const cap = getCitySizeCapFromBuildings(details.buildings);
  const gov = GOVERNMENTS[view.self.government];

  // Only use "celebrate" focus once a core city is already large/mature (at cap or size >= 10),
  // because the engine's celebrate solver converts working citizens into Entertainers (stalling growth & shields).
  if (
    gov.celebrateTradeBonus &&
    city.size >= Math.min(cap, 10) &&
    !details.summary.inDisorder &&
    posture !== "war" &&
    role === "core" &&
    view.self.luxuryRate >= 20
  ) {
    return "celebrate";
  }

  if (role === "frontier") {
    return city.size <= 3 ? "growth" : "production";
  }

  if (role === "fringe") {
    if (city.size >= cap) {
      return view.self.netGoldPerTurn < 5 ? "gold" : "science";
    }
    return city.size < 5 ? "growth" : "balanced";
  }

  if (role === "naval_hub") {
    return city.size <= 4 ? "growth" : posture === "war" || posture === "mobilize" ? "production" : "balanced";
  }

  // Core city: never starve growth during long wars — grow to size 5+, stay balanced until size 11 or cap
  if (city.size < 5) {
    return "growth";
  }
  if (
    (posture === "war" || posture === "mobilize" || posture === "victory_push") &&
    (city.size >= 11 || city.size >= cap)
  ) {
    return "production";
  }
  if (city.size >= cap) {
    return view.self.netGoldPerTurn < 5 ? "gold" : "science";
  }
  return "balanced";
}

const EMPTY_TILE_EXTRAS = new Set<import("@metis/shared").TileExtraId>();

/**
 * Evaluates a candidate city site using `computeTileYield()` over the 19-tile city radius,
 * blending raw yields with tech-unlocked improvement & coastal-building potential
 * (Irrigation/Mine/Road, Harbor, Offshore Platform, Railroad, Farmland + Supermarket, Super Highways).
 */
export function scoreCitySiteDynamic(view: PlayerView, coord: HexCoord, existingCities: readonly HexCoord[]): number {
  const center = view.tiles[hexToIndex(coord, view.topology)];
  if (!center?.terrain || !TERRAINS[center.terrain].canFoundCity) return -999;
  if (center.ownerId != null && center.ownerId !== view.self.id) return -999;

  // Enforce comfortable spacing (>= 3 hexes) and penalize overlap with existing cities
  let minCityDist = 99;
  for (const c of existingCities) {
    const d = hexDistance(coord, c, view.topology);
    if (d < 3) return -999;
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
): boolean {
  if (typeof searchRadiusOrLandmasses === "number") {
    const checked = new Set<number>();
    for (const c of ownCities) {
      for (const h of hexSpiral(c, searchRadiusOrLandmasses, view.topology)) {
        const idx = hexToIndex(h, view.topology);
        if (checked.has(idx)) continue;
        checked.add(idx);
        if (scoreCitySiteDynamic(view, h, existingCities) >= 20) {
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
    if (scoreCitySiteDynamic(view, { col: t.col, row: t.row }, existingCities) >= 20) {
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
): { coord: HexCoord; score: number; isOverseas?: boolean } | null {
  const fromLm = landmasses ? (landmasses[hexToIndex(from, view.topology)] ?? 0) : 0;

  const evalCandidate = (
    h: HexCoord,
    isOverseas: boolean,
  ): { coord: HexCoord; score: number; isOverseas: boolean } | null => {
    const rawScore = scoreCitySiteDynamic(view, h, existingCities);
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

/**
 * Counts how many workable land tiles in our cities still benefit from worker improvements.
 */
function countUnimprovedWorkedTiles(view: PlayerView, ownCities: readonly CityView[]): number {
  const knowsBridges = view.self.knownTechs.includes("bridge_building");
  let count = 0;
  for (const c of ownCities) {
    if (!c.ownDetails) continue;
    for (const idx of c.ownDetails.workedTileIndices) {
      const t = view.tiles[idx];
      if (!t?.terrain || TERRAINS[t.terrain].isWater) continue;
      const extras = t.extras ?? [];
      const canRoad =
        !extras.includes("road") &&
        !extras.includes("railroad") &&
        !extras.includes("maglev") &&
        (!extras.includes("river") || knowsBridges);
      const canIrrigate =
        TERRAINS[t.terrain].canIrrigate &&
        !extras.includes("irrigation") &&
        !extras.includes("farmland") &&
        !extras.includes("mine") &&
        (extras.includes("river") ||
          hexNeighbors(t, view.topology).some((n) => {
            const nt = view.tiles[hexToIndex(n, view.topology)];
            return nt?.terrain === "lake" || !!nt?.extras?.includes("irrigation") || !!nt?.extras?.includes("farmland");
          }));
      if (
        extras.includes("pollution") ||
        extras.includes("fallout") ||
        canRoad ||
        canIrrigate ||
        (TERRAINS[t.terrain].canMine && !extras.includes("mine") && !extras.includes("irrigation"))
      ) {
        count++;
      }
    }
  }
  return count;
}

export interface CityProductionTurnCache {
  readonly unimprovedWorkedTiles: number;
  readonly highLandMap: boolean;
  readonly ownBuiltSmallWonders: ReadonlySet<BuildingId>;
  readonly waterProfileByCity: ReadonlyMap<number, CityWaterProfile>;
  readonly bestUnitCache: Map<string, import("@metis/shared").UnitTypeId | null>;
}

/**
 * Precomputes empire-wide production lookup data once per turn for `chooseCityProductionDynamic`,
 * eliminating redundant per-city O(map) and O(buildings * neighbors) scans.
 */
export function buildCityProductionTurnCache(
  view: PlayerView,
  ownCities: readonly CityView[],
): CityProductionTurnCache {
  let knownTotal = 0;
  let knownLand = 0;
  for (const t of view.tiles) {
    if (t.terrain) {
      knownTotal++;
      if (!TERRAINS[t.terrain].isWater) knownLand++;
    }
  }
  const ownBuiltSmallWonders = new Set<BuildingId>();
  const waterProfileByCity = new Map<number, CityWaterProfile>();
  for (const c of ownCities) {
    waterProfileByCity.set(c.id, getCityWaterProfile(view, c));
    for (const bId of c.ownDetails?.buildings ?? []) {
      if (BUILDINGS[bId].isSmallWonder) ownBuiltSmallWonders.add(bId);
    }
  }
  return {
    unimprovedWorkedTiles: countUnimprovedWorkedTiles(view, ownCities),
    highLandMap: knownTotal > 0 && knownLand / knownTotal >= 0.65,
    ownBuiltSmallWonders,
    waterProfileByCity,
    bestUnitCache: new Map(),
  };
}

/**
 * Dynamically selects a city's production target using ruleset introspection (`valuation.ts`),
 * city role (`core` / `fringe` / `frontier` / `naval_hub`), empire posture, and military deficits.
 */
export function chooseCityProductionDynamic(
  view: PlayerView,
  city: CityView,
  role: CityRole,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  ctx: ValuationContext,
  deficit: MilitaryRoleDeficit,
  isTopProdCity: boolean,
  plannedWonders: ReadonlySet<BuildingId>,
  plannedSettlers: number,
  plannedWorkers: number,
  plannedExplorers: number,
  unknownFraction: number,
  openSitesAvailable: boolean,
  turnCache?: CityProductionTurnCache,
): ProductionTarget {
  const details = city.ownDetails!;
  const gov = view.self.government;
  const wp = turnCache?.waterProfileByCity.get(city.id) ?? getCityWaterProfile(view, city);
  const unitOpts = { isCoastal: wp.hasWater, manhattanBuilt: view.manhattanProjectBuilt, nationId: view.self.nationId };
  const pickUnitCached = (uRole: UnitRole) => {
    if (!turnCache) return pickBestUnitForRole(uRole, ctx.knownTechs, gov, unitOpts);
    const key = `${uRole}:${wp.hasWater ? 1 : 0}`;
    if (turnCache.bestUnitCache.has(key)) return turnCache.bestUnitCache.get(key) ?? null;
    const picked = pickBestUnitForRole(uRole, ctx.knownTechs, gov, unitOpts);
    turnCache.bestUnitCache.set(key, picked);
    return picked;
  };

  const bestDefender = pickUnitCached("defender") ?? "warriors";
  const bestAttacker = pickUnitCached("attacker") ?? bestDefender;

  // 1. Emergency local garrison if city has 0 defenders
  const garrisonHere = ownUnits.filter(
    (u) =>
      u.col === city.col &&
      u.row === city.row &&
      isLandClass(UNIT_TYPES[u.type].unitClass) &&
      UNIT_TYPES[u.type].defense >= 1 &&
      !UNIT_TYPES[u.type].canFoundCity &&
      !UNIT_TYPES[u.type].canWorkTiles,
  );
  const treasuryCrisis = view.self.netGoldPerTurn < 0 && view.self.gold < 60;
  const immediateThreat = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 4);

  if (garrisonHere.length === 0 && (!treasuryCrisis || immediateThreat)) {
    return { kind: "unit", id: bestDefender };
  }

  // 2. Frontier city under immediate enemy threat (or early barbarian/animal pressure) builds defender
  if (immediateThreat && garrisonHere.length < 2) {
    return { kind: "unit", id: bestDefender };
  }
  if (view.turn <= 35 && garrisonHere.length < 2) {
    const earlyPressure = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 6);
    const totalMil = ownUnits.filter((u) => UNIT_TYPES[u.type].attack > 0 && !UNIT_TYPES[u.type].canFoundCity).length;
    if (earlyPressure && totalMil < ownCities.length + 2) {
      return { kind: "unit", id: bestAttacker };
    }
  }

  // Compute sustainable empire unit cap so cities don't bankrupt the economy with unit spam
  const govDef = GOVERNMENTS[gov];
  const isGoldUpkeep = govDef.unitUpkeepType === "gold";
  const richTreasury = view.self.netGoldPerTurn >= ownCities.length * 2 && view.self.gold >= 150;
  const perCityUnitAllowance = isGoldUpkeep
    ? ctx.posture === "war" || ctx.posture === "mobilize"
      ? govDef.freeUnits + (richTreasury ? 2 : 1)
      : govDef.freeUnits + (richTreasury ? 1 : 0.5)
    : ctx.posture === "war" || ctx.posture === "mobilize"
      ? govDef.freeUnits + 3
      : ctx.victoryGoal === "conquest"
        ? govDef.freeUnits + 2
        : govDef.freeUnits + 1;
  const maxSustainableUnits = Math.max(8, Math.floor(ownCities.length * perCityUnitAllowance));
  const atUnitCap = ownUnits.length >= maxSustainableUnits;

  // 2b. Production commitment inertia: avoid thrashing mid-build once >= 25% shields are invested,
  //     but NEVER lock onto overflowing/fallback/obsolete units (e.g. `advanceCityQueue` falling back to `warriors`)
  //     or non-civilian units when over the sustainable unit cap!
  const curProd = details.production;
  const curCost =
    curProd.kind === "unit"
      ? getEffectiveUnitBuildCost(curProd.id, view.self.nationId)
      : getEffectiveBuildingBuildCost(curProd.id, view.self.nationId);
  const curIsCap = curProd.kind === "building" && BUILDINGS[curProd.id].isCapitalization;
  let curProdValidForInertia = !curIsCap && details.shieldStock < curCost;
  if (curProdValidForInertia && curProd.kind === "unit") {
    const uDef = UNIT_TYPES[curProd.id];
    const isCivilian =
      uDef.canFoundCity || uDef.canWorkTiles || uDef.canEstablishTradeRoute || uDef.isDiplomat || uDef.isSpy;
    if (!isUnitBuildable(curProd.id, ctx.knownTechs, gov, unitOpts)) {
      curProdValidForInertia = false;
    } else if (!isCivilian && atUnitCap) {
      curProdValidForInertia = false;
    } else if (
      !isCivilian &&
      isLandClass(uDef.unitClass) &&
      uDef.bombardRate === 0 &&
      curProd.id !== bestDefender &&
      curProd.id !== bestAttacker
    ) {
      // Obsolete/dominated land unit (such as default `warriors` fallback once Phalanx/Legion exist)
      curProdValidForInertia = false;
    }
  }
  if (curProdValidForInertia && details.shieldStock >= Math.max(8, Math.floor(curCost * 0.25))) {
    return curProd;
  }

  // 3. Expansion: Economic & ROI-gated Settlers (any safe non-frontier city can expand when economy/happiness sustain it)
  const bestSettler = pickUnitCached("settler");
  const anyCityInDisorder = ownCities.some((c) => c.ownDetails?.summary.inDisorder);
  const buildingMajorWonderHere =
    isTopProdCity && details.production.kind === "building" && BUILDINGS[details.production.id].isGreatWonder;
  if (
    bestSettler &&
    openSitesAvailable &&
    !immediateThreat &&
    !treasuryCrisis &&
    !anyCityInDisorder &&
    !buildingMajorWonderHere &&
    role !== "frontier"
  ) {
    const popCost = UNIT_TYPES[bestSettler].popCost;
    const curSettlers = ownUnits.filter((u) => UNIT_TYPES[u.type].canFoundCity).length + plannedSettlers;
    let highLandMap: boolean;
    if (turnCache) {
      highLandMap = turnCache.highLandMap;
    } else {
      let knownTotal = 0;
      let knownLand = 0;
      for (const t of view.tiles) {
        if (t.terrain) {
          knownTotal++;
          if (!TERRAINS[t.terrain].isWater) knownLand++;
        }
      }
      highLandMap = knownTotal > 0 && knownLand / knownTotal >= 0.65;
    }
    const expBonus = (ctx.personality?.expansion ?? 50) >= 75 ? 1 : 0;
    const desiredSettlers =
      ownCities.length < 5
        ? (highLandMap ? 3 : 2) + expBonus
        : ctx.posture === "expand"
          ? 2 + expBonus
          : ctx.posture === "war"
            ? 0
            : 1 + (ownCities.length < 16 && expBonus > 0 ? 1 : 0);
    const minSizeForRole = role === "core" && ownCities.length >= 6 ? popCost + 2 : popCost + 1;
    if (city.size >= minSizeForRole && curSettlers < desiredSettlers) {
      return { kind: "unit", id: bestSettler };
    }
  }

  // 4. Dedicated explorer only if we have zero explorers and map is still mostly unknown
  const curExplorers =
    ownUnits.filter(
      (u) =>
        u.standingOrder?.autoMode === "explore" ||
        (UNIT_TYPES[u.type].igTer && !UNIT_TYPES[u.type].canFoundCity && !UNIT_TYPES[u.type].canWorkTiles),
    ).length + plannedExplorers;
  if (curExplorers === 0 && unknownFraction > 0.5 && ownCities.length <= 3 && !immediateThreat && view.turn >= 8) {
    const expUnit = pickUnitCached("explorer");
    if (expUnit) return { kind: "unit", id: expUnit };
  }

  // 5. Workers / Engineers scaled dynamically to unimproved worked tiles
  const bestWorker = pickUnitCached("worker");
  if (bestWorker && !immediateThreat) {
    const curWorkers =
      ownUnits.filter((u) => UNIT_TYPES[u.type].canWorkTiles && !UNIT_TYPES[u.type].canFoundCity).length +
      plannedWorkers;
    const unimproved = turnCache ? turnCache.unimprovedWorkedTiles : countUnimprovedWorkedTiles(view, ownCities);
    const desiredConnect = ownCities.length >= 2 ? (ownCities.length >= 5 || wp !== null ? 2 : 1) : 0;
    const desiredReserve = unimproved > 0 ? 0 : ownCities.length >= 8 ? 2 : 1;
    const desiredWorkers = Math.min(
      Math.ceil(ownCities.length * 1.25),
      Math.ceil(unimproved / 3) + desiredConnect + desiredReserve,
    );
    if (curWorkers < desiredWorkers && (role === "fringe" || city.size >= 2)) {
      return { kind: "unit", id: bestWorker };
    }
  }

  // 6. Score all legal buildings & wonders dynamically from ruleset stats
  let bestBuilding: BuildingId | null = null;
  let bestBuildingScore = 0;
  for (const bId of Object.keys(BUILDINGS) as BuildingId[]) {
    const s = scoreBuildingForCity(
      bId,
      view,
      city,
      ownCities,
      role,
      ctx,
      isTopProdCity,
      plannedWonders,
      wp,
      turnCache?.ownBuiltSmallWonders,
    );
    if (s > bestBuildingScore) {
      bestBuildingScore = s;
      bestBuilding = bId;
    }
  }

  // 7. Score needed military / trade / diplomat unit (suppressed when over sustainable unit cap or in treasury crisis)
  const neededMilRole = pickDeficitMilitaryRole(deficit, role);
  let milScore = 0;
  let milUnit: ProductionTarget | null = null;
  if (neededMilRole && ((!atUnitCap && !treasuryCrisis) || immediateThreat || neededMilRole === "transport")) {
    const uId = pickUnitCached(neededMilRole);
    if (uId) {
      milUnit = { kind: "unit", id: uId };
      const urgency =
        ctx.posture === "war"
          ? 28
          : ctx.posture === "mobilize"
            ? 24
            : role === "frontier"
              ? 22
              : role === "naval_hub" &&
                  (neededMilRole === "transport" || neededMilRole === "naval_escort" || neededMilRole === "carrier")
                ? 20
                : 12;
      const turns = getEffectiveUnitBuildCost(uId, view.self.nationId) / Math.max(1, details.summary.shieldSurplus);
      const isNavalRole =
        neededMilRole === "transport" || neededMilRole === "naval_escort" || neededMilRole === "carrier";
      const milPersonalityMult = isNavalRole
        ? personalityFactor(ctx.personality?.navalAffinity, 0.28)
        : neededMilRole === "air_fighter" || neededMilRole === "air_bomber"
          ? personalityFactor(ctx.personality?.aggression, 0.2)
          : personalityFactor(ctx.personality?.aggression, 0.25);
      milScore = (urgency / Math.max(1, turns) ** 0.35) * milPersonalityMult;
    }
  }

  // 8. Consider Trade Caravan / Freight if peaceful foreign partners exist and city has free trade route slots
  const hasPeacefulForeign = view.diplomacy.some((d) => d.state === "peace" || d.state === "alliance");
  if (
    hasPeacefulForeign &&
    role === "core" &&
    ctx.posture === "develop" &&
    details.tradeRoutes.length < MAX_TRADE_ROUTES_PER_CITY
  ) {
    const tradeUnit = pickUnitCached("trade");
    const curTraders = ownUnits.filter((u) => UNIT_TYPES[u.type].canEstablishTradeRoute).length;
    if (tradeUnit && curTraders < 2 && bestBuildingScore < 24 && milScore < 16) {
      return { kind: "unit", id: tradeUnit };
    }
  }

  // Pick winner between top building/wonder and top military unit
  if (bestBuilding && bestBuildingScore >= milScore && bestBuildingScore >= 7) {
    return { kind: "building", id: bestBuilding };
  }
  if (milUnit) {
    return milUnit;
  }
  if (bestBuilding && bestBuildingScore > 0) {
    return { kind: "building", id: bestBuilding };
  }

  // Fallback: prefer Capitalization when at unit cap, running a deficit, or peaceful without deficit;
  // otherwise rotate into under-represented raiders/siege before building more line attackers.
  if (
    (atUnitCap ||
      treasuryCrisis ||
      view.self.netGoldPerTurn < 0 ||
      (!milUnit && ctx.posture !== "war" && ctx.posture !== "mobilize")) &&
    canBuildBuildingInView(view, city, ctx.knownTechs, "capitalization", ctx.builtWondersGlobal)
  ) {
    return { kind: "building", id: "capitalization" };
  }
  const landMil = ownUnits.filter(
    (u) =>
      isLandClass(UNIT_TYPES[u.type].unitClass) && !UNIT_TYPES[u.type].canFoundCity && !UNIT_TYPES[u.type].canWorkTiles,
  );
  const curRaiders = landMil.filter(
    (u) => UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].moveRate >= 4 && UNIT_TYPES[u.type].bombardRate === 0,
  ).length;
  const curSiege = landMil.filter((u) => UNIT_TYPES[u.type].bombardRate > 0).length;
  const bestRaider = pickUnitCached("raider");
  if (bestRaider && curRaiders < Math.max(2, Math.floor(landMil.length * 0.25))) {
    return { kind: "unit", id: bestRaider };
  }
  const bestSiege = pickUnitCached("siege");
  if (bestSiege && curSiege < Math.max(2, Math.floor(landMil.length * 0.18))) {
    return { kind: "unit", id: bestSiege };
  }
  return { kind: "unit", id: bestAttacker };
}

/**
 * Dynamic Tax / Luxury / Science optimizer driven by actual city disorder/celebration state and treasury health.
 */
export function planDynamicTaxRates(draft: OrderDraft, view: PlayerView, ownCities: readonly CityView[]): void {
  if (view.self.government === "anarchy") return;
  const gov = GOVERNMENTS[view.self.government];
  const maxRate = gov.maxRatePct;

  const disordered = ownCities.filter((c) => c.ownDetails?.summary.inDisorder).length;
  let totalEntertainers = 0;
  let effectiveUnhappyCities = 0;
  let citiesNeedingLux = 0;
  let celebratingCities = 0;
  for (const c of ownCities) {
    const d = c.ownDetails;
    if (!d) continue;
    // Entertainers in a deliberately celebrating city are voluntary; only count forced anti-disorder entertainers
    const ent = d.summary.celebrating ? 0 : d.specialists.entertainer;
    totalEntertainers += ent;
    if (d.summary.unhappyCitizens > 0 || ent > 0) {
      effectiveUnhappyCities++;
      citiesNeedingLux++;
    }
    if (d.summary.celebrating) {
      celebratingCities++;
    }
  }
  const celebratable = ownCities.filter((c) => c.size >= 3).length;

  let targetLux = 0;
  if (disordered >= 2) {
    targetLux = Math.min(maxRate, Math.max(view.self.luxuryRate + 10, 30));
  } else if (disordered === 1 || totalEntertainers >= Math.max(3, ownCities.length)) {
    targetLux = Math.min(maxRate, Math.max(view.self.luxuryRate + 10, 20));
  } else if (
    effectiveUnhappyCities >= Math.max(2, Math.ceil(ownCities.length * 0.4)) ||
    totalEntertainers >= Math.max(2, Math.ceil(ownCities.length * 0.35))
  ) {
    targetLux = Math.min(maxRate, Math.max(view.self.luxuryRate + 10, 20));
  } else if (effectiveUnhappyCities >= 1) {
    targetLux = Math.min(maxRate, 10);
  } else if (gov.celebrateTradeBonus && celebratable >= 3 && view.self.gold >= 160 && view.self.netGoldPerTurn >= 4) {
    targetLux = Math.min(maxRate, 20);
  } else if (view.self.luxuryRate > 0) {
    // Only hold luxury rate if cities still have unhappiness/forced entertainers or we are celebrating with a healthy treasury;
    // otherwise step down smoothly once Temples/Cathedrals/luxuries stabilize happiness.
    const keepForCelebration =
      gov.celebrateTradeBonus &&
      celebratingCities >= 2 &&
      view.self.gold >= 120 &&
      view.self.netGoldPerTurn >= 0 &&
      view.self.luxuryRate <= 20;
    targetLux =
      citiesNeedingLux > 0 || keepForCelebration
        ? Math.min(maxRate, view.self.luxuryRate)
        : Math.max(0, view.self.luxuryRate - 10);
  }
  // Cap luxury rate at 30% during normal operation and damp non-emergency shifts to +/-10%/turn
  if (disordered < 2) {
    targetLux = Math.min(targetLux, 30);
    targetLux = Math.max(view.self.luxuryRate - 10, Math.min(view.self.luxuryRate + 10, targetLux));
  }

  // Stateful hysteresis tax controller (deadband + max +/-10%/turn step) to prevent sawtooth science graphs.
  // Starts from current `taxRate` and only steps up/down when treasury crosses clear low/high watermarks.
  const allTechsResearched = view.self.knownTechs.length >= 87;
  const curTax = view.self.taxRate;
  const gold = view.self.gold;
  const net = view.self.netGoldPerTurn;
  let targetTax = curTax;
  if (allTechsResearched) {
    targetTax = Math.max(40, maxRate - targetLux);
  } else if (gold + net < 0) {
    // Immediate bankruptcy emergency: allow up to +20% jump
    targetTax = Math.min(maxRate, curTax + 20);
  } else if (gold + net < 20 || (net < 0 && gold < 120) || (net < -6 && gold < 240) || (gold < 60 && net < 2)) {
    targetTax = Math.min(maxRate, curTax + 10);
  } else if (
    (curTax >= 30 && gold >= 160 && net >= 18) ||
    (curTax >= 20 && gold >= 220 && net >= 10) ||
    (curTax >= 10 && gold >= 360 && net >= 14)
  ) {
    targetTax = Math.max(0, curTax - 10);
  }

  targetTax = Math.min(maxRate, Math.max(0, targetTax));
  if (targetTax + targetLux > 100) {
    targetTax = Math.max(0, 100 - targetLux);
  }

  let targetSci = Math.max(0, 100 - targetTax - targetLux);
  if (targetSci > maxRate) {
    const excess = targetSci - maxRate;
    targetSci = maxRate;
    const addTax = Math.min(excess, maxRate - targetTax);
    targetTax += addTax;
    const rem = excess - addTax;
    if (rem > 0) targetLux = Math.min(maxRate, targetLux + rem);
  }

  targetTax = Math.round(targetTax / 10) * 10;
  targetLux = Math.round(targetLux / 10) * 10;
  targetSci = 100 - targetTax - targetLux;

  if (
    targetTax >= 0 &&
    targetLux >= 0 &&
    targetSci >= 0 &&
    targetTax <= maxRate &&
    targetLux <= maxRate &&
    targetSci <= maxRate &&
    targetTax + targetLux + targetSci === 100 &&
    (targetTax !== view.self.taxRate || targetLux !== view.self.luxuryRate || targetSci !== view.self.scienceRate)
  ) {
    draft.patchEmpireOrder({ taxRates: { tax: targetTax, luxury: targetLux, science: targetSci } });
  }
}

/**
 * Rush-buy & unit upgrade budget allocator.
 */
export function planEconomySpending(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  known: ReadonlySet<TechId>,
  orderedUnits: Set<number>,
): void {
  let budgetGold = view.self.gold;

  // 1. Emergency defender rush-buy for threatened undefended (or heavily besieged) cities
  for (const city of ownCities) {
    if (!city.ownDetails || city.ownDetails.boughtThisTurn || city.ownDetails.summary.inDisorder) continue;
    const prod = city.ownDetails.production;
    if (prod.kind !== "unit") continue;
    const nearbyEnemies = enemyUnits.filter((e) => hexDistance(city, e, view.topology) <= 3).length;
    const garrison = ownUnits.filter(
      (u) =>
        u.col === city.col &&
        u.row === city.row &&
        UNIT_TYPES[u.type].defense >= 1 &&
        !UNIT_TYPES[u.type].canFoundCity &&
        !UNIT_TYPES[u.type].canWorkTiles,
    ).length;
    const needsEmergencyBuy = (nearbyEnemies >= 1 && garrison === 0) || (nearbyEnemies >= 2 && garrison < 2);
    if (!needsEmergencyBuy) continue;

    const cost = getRushBuyCost(
      Math.max(0, getEffectiveUnitBuildCost(prod.id, view.self.nationId) - city.ownDetails.shieldStock),
      city.ownDetails.shieldStock,
      "unit",
      Boolean(city.ownDetails.firstProductionTurn),
    );
    if (cost > 0 && budgetGold >= cost + 10) {
      draft.patchCityOrder(city.id, { buyProduction: true });
      budgetGold -= cost;
    }
  }

  // 2. Rush-buy high-ROI buildings & space parts BEFORE non-urgent unit upgrades
  //    (Avoid firstProductionTurn / 0-shield 2x cost penalty unless emergency)
  const atWar = view.diplomacy.some((d) => d.state === "war");
  const baseReserve = atWar ? 75 : 40;
  const buildingCandidates: { city: CityView; cost: number; priority: number }[] = [];
  for (const city of ownCities) {
    if (!city.ownDetails || city.ownDetails.boughtThisTurn || city.ownDetails.summary.inDisorder) continue;
    if (city.ownDetails.firstProductionTurn || city.ownDetails.shieldStock <= 0) continue;
    const prod = city.ownDetails.production;
    if (prod.kind !== "building") continue;
    const def = BUILDINGS[prod.id];
    if (def.isCapitalization) continue;
    const isWonder = def.isGreatWonder || def.isSmallWonder;

    const effCost = getEffectiveBuildingBuildCost(prod.id, view.self.nationId);
    const rem = Math.max(0, effCost - city.ownDetails.shieldStock);
    if (rem <= 0) continue;

    // Near-complete Great Wonders are worth rushing; other wonders/space parts keep their gates.
    const isRushWonder = Boolean(def.isGreatWonder) && prod.id !== "apollo_program";
    if (isWonder && prod.id !== "apollo_program") {
      if (!isRushWonder) continue;
      if (rem > city.ownDetails.summary.shieldSurplus * 2 || city.ownDetails.shieldStock < Math.floor(effCost * 0.5)) {
        continue;
      }
    }

    const isSpaceOrApollo = Boolean(def.isSpacePart) || prod.id === "apollo_program";
    const isHighLeverage =
      isSpaceOrApollo ||
      Boolean(def.sizeCapUnlock) ||
      def.scienceBonusPct > 0 ||
      def.goldBonusPct > 0 ||
      def.growthFoodPct > 0 ||
      (def.shieldBonusPct ?? 0) > 0 ||
      (def.contentCitizens > 0 &&
        (city.ownDetails.summary.unhappyCitizens > 0 || city.ownDetails.specialists.entertainer > 0));
    const minFrac = isSpaceOrApollo ? 0.1 : isHighLeverage ? 0.15 : 0.35;
    if (city.ownDetails.shieldStock < Math.floor(effCost * minFrac)) continue;

    const cost = getRushBuyCost(rem, city.ownDetails.shieldStock, isWonder ? "wonder" : "improvement", false);
    if (cost <= 0) continue;

    // Priority: Space/Apollo > high-leverage economic/science/growth buildings > standard improvements
    const turnsSaved = rem / Math.max(1, city.ownDetails.summary.shieldSurplus);
    const priority =
      (prod.id === "apollo_program" ? 500 : isRushWonder ? 600 : isHighLeverage ? 120 : 40) +
      turnsSaved * 4 -
      cost * 0.05;
    buildingCandidates.push({ city, cost, priority });
  }
  buildingCandidates.sort((a, b) => b.priority - a.priority || a.city.id - b.city.id);
  for (const cand of buildingCandidates) {
    if (budgetGold >= cand.cost + baseReserve) {
      draft.patchCityOrder(cand.city.id, { buyProduction: true });
      budgetGold -= cand.cost;
    }
  }

  // 3. Upgrade obsolete units stationed in owned cities, prioritized by combat-power ROI & front-line exposure
  const ownCitySet = new Set(ownCities.map((c) => hexToIndex(c, view.topology)));
  const upgradeReserve = Math.max(atWar ? 35 : 60, Math.max(0, -view.self.netGoldPerTurn) * 6);
  const upgradeCandidates: Array<{ unit: UnitView; cost: number; roi: number }> = [];
  for (const unit of ownUnits) {
    if (orderedUnits.has(unit.id) || unit.movesLeft <= 0 || unit.workerTask || unit.transportId !== null) continue;
    if (!ownCitySet.has(hexToIndex(unit, view.topology))) continue;
    const upgTarget = getUpgradeTarget(unit.type, known);
    if (!upgTarget) continue;
    const cost = getUnitUpgradeCost(unit.type, upgTarget, known.has("invention"));
    if (cost <= 0) continue;
    const curDef = UNIT_TYPES[unit.type];
    const nextDef = UNIT_TYPES[upgTarget];
    const curPow =
      Math.max(curDef.attack, curDef.defense) * Math.sqrt(Math.max(1, curDef.hitpoints * curDef.firepower));
    const nextPow =
      Math.max(nextDef.attack, nextDef.defense) * Math.sqrt(Math.max(1, nextDef.hitpoints * nextDef.firepower));
    const powerGain = Math.max(1, nextPow - curPow);
    const nearEnemy = enemyUnits.some((e) => hexDistance(unit, e, view.topology) <= 6);
    const frontMult = nearEnemy ? 1.6 : atWar ? 1.2 : 1.0;
    const roi = (powerGain * frontMult) / cost;
    upgradeCandidates.push({ unit, cost, roi });
  }
  upgradeCandidates.sort((a, b) => b.roi - a.roi || a.unit.id - b.unit.id);
  for (const cand of upgradeCandidates) {
    if (budgetGold >= cand.cost + upgradeReserve) {
      draft.setUnitOrder({ unitId: cand.unit.id, action: { kind: "upgrade" } });
      orderedUnits.add(cand.unit.id);
      budgetGold -= cand.cost;
    }
  }
}

export function planHomeCityRebalancing(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  orderedUnits: Set<number>,
): void {
  if (ownCities.length < 2) return;
  const gov = GOVERNMENTS[view.self.government];
  const cityById = new Map(ownCities.map((c) => [c.id, c]));
  const cityByIdx = new Map(ownCities.map((c) => [hexToIndex(c, view.topology), c]));

  // Count shield-upkeep units currently homed per city
  const homedCount = new Map<number, number>();
  for (const c of ownCities) homedCount.set(c.id, 0);
  for (const u of ownUnits) {
    if (u.homeCityId !== null && homedCount.has(u.homeCityId) && UNIT_TYPES[u.type].shieldUpkeep > 0) {
      homedCount.set(u.homeCityId, (homedCount.get(u.homeCityId) ?? 0) + 1);
    }
  }

  for (const unit of ownUnits) {
    if (orderedUnits.has(unit.id) || unit.transportId !== null || unit.workerTask !== null) continue;
    if (UNIT_TYPES[unit.type].shieldUpkeep <= 0) continue;
    const curCity = cityByIdx.get(hexToIndex(unit, view.topology));
    if (!curCity || unit.homeCityId === curCity.id) continue;

    const oldHome = unit.homeCityId !== null ? (cityById.get(unit.homeCityId) ?? null) : null;
    const oldCount = oldHome ? (homedCount.get(oldHome.id) ?? 0) : 0;
    const curCount = homedCount.get(curCity.id) ?? 0;

    const oldOverFree = oldHome !== null && oldCount > gov.freeUnits;
    const oldShieldTight = oldHome !== null && (oldHome.ownDetails?.summary.shieldSurplus ?? 2) <= 1;
    const curHasFreeSlot = curCount < gov.freeUnits;
    const curBetterSurplus =
      (curCity.ownDetails?.summary.shieldSurplus ?? 0) > (oldHome?.ownDetails?.summary.shieldSurplus ?? 0) + 1 &&
      curCount < oldCount;

    if ((oldOverFree || oldShieldTight) && (curHasFreeSlot || curBetterSurplus)) {
      draft.setUnitOrder({ unitId: unit.id, action: { kind: "set_home_city" } });
      orderedUnits.add(unit.id);
      if (oldHome) homedCount.set(oldHome.id, Math.max(0, oldCount - 1));
      homedCount.set(curCity.id, curCount + 1);
    }
  }
}

/**
 * When near or at sustainable unit cap, recycles excess non-veteran low-tier line defenders
 * sitting idle inside safe core cities (returning 25% base-cost shields) to free upkeep & cap
 * for modern raiders, siege, and air units.
 */
export function planSurplusDefenderRecycling(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  cityRoles: ReadonlyMap<number, CityRole>,
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  orderedUnits: Set<number>,
  explorerIds?: ReadonlySet<number>,
): void {
  if (ownCities.length === 0) return;
  const govDef = GOVERNMENTS[view.self.government];
  const isGoldUpkeep = govDef.unitUpkeepType === "gold";
  const richTreasury = view.self.netGoldPerTurn >= ownCities.length * 2 && view.self.gold >= 150;
  const perCityAllowance = isGoldUpkeep ? govDef.freeUnits + (richTreasury ? 1.5 : 0.75) : govDef.freeUnits + 2;
  const maxSustainableUnits = Math.max(8, Math.floor(ownCities.length * perCityAllowance));
  if (ownUnits.length < Math.floor(maxSustainableUnits * 0.85)) return;

  for (const city of ownCities) {
    const role = cityRoles.get(city.id) ?? "core";
    if (role === "frontier") continue;
    if (enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 4)) continue;
    const prod = city.ownDetails?.production;
    if (prod?.kind === "building" && (BUILDINGS[prod.id].isGreatWonder || BUILDINGS[prod.id].isSmallWonder)) {
      continue;
    }

    const minGarrison = 1;
    const defendersHere = ownUnits
      .filter(
        (u) =>
          !orderedUnits.has(u.id) &&
          !(explorerIds?.has(u.id) ?? false) &&
          u.transportId === null &&
          u.col === city.col &&
          u.row === city.row &&
          isLandClass(UNIT_TYPES[u.type].unitClass) &&
          UNIT_TYPES[u.type].moveRate <= 2 &&
          UNIT_TYPES[u.type].bombardRate === 0 &&
          UNIT_TYPES[u.type].attack > 0 &&
          UNIT_TYPES[u.type].defense >= 1 &&
          !UNIT_TYPES[u.type].canFoundCity &&
          !UNIT_TYPES[u.type].canWorkTiles,
      )
      .sort(
        (a, b) =>
          a.veteranLevel - b.veteranLevel ||
          UNIT_TYPES[a.type].defense +
            UNIT_TYPES[a.type].attack -
            (UNIT_TYPES[b.type].defense + UNIT_TYPES[b.type].attack) ||
          a.id - b.id,
      );

    if (defendersHere.length > minGarrison + 1) {
      const candidate = defendersHere[0]!;
      if (candidate.veteranLevel === 0) {
        draft.setUnitOrder({ unitId: candidate.id, action: { kind: "disband" } });
        orderedUnits.add(candidate.id);
      }
    }
  }
}

/**
 * Delegates Workers to engine `auto_worker`, Explorers to engine `auto_explore`,
 * and orders Settlers, Caravans/Freight, and Diplomats/Spies.
 */
export function planCivilianAndAutomationUnits(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  orderedUnits: Set<number>,
  explorerIds: ReadonlySet<number>,
  fortressTargets?: readonly HexCoord[],
  hasActiveWar = false,
  landmasses?: Int32Array,
  canSettleOverseas = false,
): void {
  const plannedCitySites: HexCoord[] = view.cities.map((c) => ({ col: c.col, row: c.row }));
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const ownCityIdxSet = new Set(ownCities.map((c) => hexToIndex(c, view.topology)));
  const ownUnitIdxSet = new Set(ownUnits.map((u) => hexToIndex(u, view.topology)));
  // Enemy Zone of Control (ZoC): tiles occupied by or adjacent to visible hostile land combat units
  const enemyZocSet = new Set<number>();
  for (const e of enemyUnits) {
    const eDef = UNIT_TYPES[e.type];
    if (!isLandClass(eDef.unitClass) || eDef.attack <= 0 || eDef.canFoundCity || eDef.canWorkTiles) continue;
    const eIdx = hexToIndex(e, view.topology);
    enemyZocSet.add(eIdx);
    for (const nb of hexNeighbors(e, view.topology)) {
      enemyZocSet.add(hexToIndex(nb, view.topology));
    }
  }

  const pathSafe = (unit: UnitView, goal: HexCoord): HexCoord[] | null => {
    const goalIdx = hexToIndex(goal, view.topology);
    const uDef = UNIT_TYPES[unit.type];
    const enforceZocStep = isLandClass(uDef.unitClass) && !uDef.igZoc;
    const canStepZoc = enforceZocStep
      ? (fromIdx: number, toIdx: number): boolean => {
          if (ownCityIdxSet.has(fromIdx) || ownCityIdxSet.has(toIdx) || ownUnitIdxSet.has(toIdx)) {
            return true;
          }
          return !(enemyZocSet.has(fromIdx) && enemyZocSet.has(toIdx));
        }
      : undefined;

    // First try a ZoC-safe route avoiding tiles adjacent to hostile combat units (friendly cities remain enterable)
    const zocPath = findHexPath(
      { col: unit.col, row: unit.row },
      goal,
      unit.type,
      view.topology,
      (idx) => {
        const t: TileView = view.tiles[idx]!;
        const blocked = idx !== goalIdx && (enemySet.has(idx) || (enemyZocSet.has(idx) && !ownCityIdxSet.has(idx)));
        return { terrain: t.terrain, extras: t.extras, blocked };
      },
      120,
      canStepZoc ? { canStep: canStepZoc } : undefined,
    );
    const path =
      zocPath ??
      findHexPath(
        { col: unit.col, row: unit.row },
        goal,
        unit.type,
        view.topology,
        (idx) => {
          const t: TileView = view.tiles[idx]!;
          return { terrain: t.terrain, extras: t.extras, blocked: idx !== goalIdx && enemySet.has(idx) };
        },
        120,
        canStepZoc ? { canStep: canStepZoc } : undefined,
      );
    if (!path || path.length === 0) return null;
    const sliced = slicePathByMoveBudget(view, unit, path, 0);
    return sliced.steps.length > 0 ? sliced.steps : path.slice(0, 1);
  };

  const allWorkers = ownUnits.filter(
    (u) =>
      !orderedUnits.has(u.id) &&
      u.transportId === null &&
      UNIT_TYPES[u.type].canWorkTiles &&
      !UNIT_TYPES[u.type].canFoundCity,
  );
  const unimprovedWorked = countUnimprovedWorkedTiles(view, ownCities);
  const desiredConnect = ownCities.length >= 2 ? (ownCities.length >= 5 || hasActiveWar ? 2 : 1) : 0;
  const desiredReserve = unimprovedWorked > 0 ? 0 : ownCities.length >= 8 ? 2 : 1;
  const desiredWorkers = Math.min(
    Math.ceil(ownCities.length * 1.25),
    Math.ceil(unimprovedWorked / 3) + desiredConnect + desiredReserve,
  );
  let surplusToDisband = unimprovedWorked === 0 ? Math.max(0, allWorkers.length - desiredWorkers) : 0;
  let connectAssigned = allWorkers.filter((w) => w.standingOrder?.autoMode === "connect").length;
  const canBuildFortress = view.self.knownTechs.includes("construction");
  const claimedFortressIdx = new Set<number>();

  for (const unit of ownUnits) {
    if (orderedUnits.has(unit.id) || unit.transportId !== null) continue;
    const def = UNIT_TYPES[unit.type];
    const here: HexCoord = { col: unit.col, row: unit.row };
    const adjEnemy = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 1);

    // 1. Workers & Engineers -> Escorted Fortresses, Auto-Connect, Auto-Worker, or Disband surplus
    if (def.canWorkTiles && !def.canFoundCity) {
      const hereIdx = hexToIndex(here, view.topology);
      const hasEscortHere = ownUnits.some(
        (o) =>
          o.id !== unit.id &&
          o.col === here.col &&
          o.row === here.row &&
          !UNIT_TYPES[o.type].canFoundCity &&
          !UNIT_TYPES[o.type].canWorkTiles &&
          (UNIT_TYPES[o.type].attack > 0 || UNIT_TYPES[o.type].defense >= 1),
      );
      const enemyNear3 = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 3);
      if (!ownCityIdxSet.has(hereIdx) && !hasEscortHere && enemyNear3 && unit.movesLeft > 0) {
        // Emergency flee toward nearest own city (via ZoC-safe path)
        const safeCity = [...ownCities].sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology),
        )[0];
        if (safeCity && (safeCity.col !== here.col || safeCity.row !== here.row)) {
          const flee = pathSafe(unit, { col: safeCity.col, row: safeCity.row });
          if (flee && flee.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: flee });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }

      // Disband idle surplus workers once land is developed to save shield/gold upkeep
      if (
        surplusToDisband > 0 &&
        !unit.workerTask &&
        !enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 4) &&
        (ownCityIdxSet.has(hexToIndex(here, view.topology)) || ownCities.length >= 3)
      ) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "disband" } });
        orderedUnits.add(unit.id);
        surplusToDisband--;
        continue;
      }

      // Escorted Fortress construction on top-scoring frontier/chokepoint outpost tiles
      if (canBuildFortress && fortressTargets && fortressTargets.length > 0 && !unit.workerTask) {
        const ftTarget = fortressTargets.find((ft) => {
          const ftIdx = hexToIndex(ft, view.topology);
          if (claimedFortressIdx.has(ftIdx)) return false;
          if (hexDistance(here, ft, view.topology) > 12) return false;
          const tile = view.tiles[ftIdx];
          if (!tile || tile.extras?.includes("fortress") || tile.extras?.includes("river")) return false;
          if (enemyUnits.some((e) => hexDistance(ft, e, view.topology) <= 1)) return false;
          // Require a friendly combat escort on or adjacent to the fortress site
          const hasEscort = ownUnits.some(
            (o) =>
              o.id !== unit.id &&
              !UNIT_TYPES[o.type].canFoundCity &&
              !UNIT_TYPES[o.type].canWorkTiles &&
              UNIT_TYPES[o.type].defense >= 1 &&
              hexDistance(o, ft, view.topology) <= 1,
          );
          if (!hasEscort) return false;
          const alreadyWorking = ownUnits.some(
            (o) => o.id !== unit.id && o.col === ft.col && o.row === ft.row && o.workerTask?.kind === "fortress",
          );
          return !alreadyWorking;
        });
        if (ftTarget) {
          claimedFortressIdx.add(hexToIndex(ftTarget, view.topology));
          if (here.col === ftTarget.col && here.row === ftTarget.row) {
            draft.setUnitOrder({ unitId: unit.id, action: { kind: "work_tile", task: "fortress" } });
            orderedUnits.add(unit.id);
            continue;
          }
          const ftPath = pathSafe(unit, ftTarget);
          if (ftPath && ftPath.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: ftPath });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }

      // Split between Auto-Connect (road/rail/fort/rally network) and Auto-Worker (tile improvements)
      if (unit.standingOrder?.autoMode === "connect") {
        orderedUnits.add(unit.id);
        continue;
      }
      if (connectAssigned < desiredConnect && !unit.workerTask) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_connect" } });
        connectAssigned++;
        orderedUnits.add(unit.id);
        continue;
      }
      if (unit.standingOrder?.autoMode !== "worker" && !unit.workerTask) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_worker" } });
      }
      orderedUnits.add(unit.id);
      continue;
    }

    // 2. Dedicated Explorers -> delegate to shared engine Auto-Explore!
    if (explorerIds.has(unit.id)) {
      if (adjEnemy && unit.movesLeft > 0) {
        // Step away from danger
        const safeNb = hexNeighbors(here, view.topology).find((n) => {
          const t = view.tiles[hexToIndex(n, view.topology)];
          if (!t?.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) return false;
          return !enemyUnits.some((e) => hexDistance(n, e, view.topology) <= 1);
        });
        if (safeNb) {
          draft.setUnitOrder({ unitId: unit.id, path: [safeNb] });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      if (unit.standingOrder?.autoMode !== "explore") {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_explore" } });
      }
      orderedUnits.add(unit.id);
      continue;
    }

    if (unit.movesLeft <= 0 || unit.workerTask) continue;

    // 3. Settlers -> retreat from nearby animals/barbarians if unescorted, else found city at best scored site
    if (def.canFoundCity) {
      const hasEscort = ownUnits.some(
        (o) =>
          o.id !== unit.id &&
          o.col === here.col &&
          o.row === here.row &&
          UNIT_TYPES[o.type].defense >= 1 &&
          !UNIT_TYPES[o.type].canFoundCity,
      );
      const nearThreat = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 2);
      const hereTile = view.tiles[hexToIndex(here, view.topology)];
      if (nearThreat && !hasEscort && hereTile?.ownerId !== view.self.id && ownCities.length > 0) {
        const safeCity = [...ownCities].sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology),
        )[0];
        if (safeCity && (safeCity.col !== here.col || safeCity.row !== here.row)) {
          const flee = pathSafe(unit, { col: safeCity.col, row: safeCity.row });
          if (flee && flee.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: flee });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }
      const hereScore = scoreCitySiteDynamic(view, here, plannedCitySites);
      const mustFoundCapital = ownCities.length === 0 && hereScore > 0;
      const threshold = ownCities.length < 4 ? 20 : 26;
      if ((mustFoundCapital || hereScore >= threshold) && !adjEnemy) {
        plannedCitySites.push(here);
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
        orderedUnits.add(unit.id);
        continue;
      }
      const best = findBestCitySiteDynamic(
        view,
        here,
        plannedCitySites,
        enemyUnits,
        undefined,
        landmasses,
        canSettleOverseas,
      );
      if (best) {
        if (best.isOverseas) {
          // Move toward nearest coastal own city so a naval transport can pick up this Settler
          const coastalCity = ownCities
            .filter((c) =>
              hexNeighbors(c, view.topology).some((n) => {
                const nt = view.tiles[hexToIndex(n, view.topology)];
                return nt?.terrain !== undefined && TERRAINS[nt.terrain].isWater;
              }),
            )
            .sort((a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology))[0];
          if (coastalCity && (coastalCity.col !== here.col || coastalCity.row !== here.row)) {
            const coastPath = pathSafe(unit, { col: coastalCity.col, row: coastalCity.row });
            if (coastPath && coastPath.length > 0) {
              draft.setUnitOrder({ unitId: unit.id, path: coastPath });
              orderedUnits.add(unit.id);
              continue;
            }
          }
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
          orderedUnits.add(unit.id);
          continue;
        }
        if (best.coord.col === here.col && best.coord.row === here.row) {
          plannedCitySites.push(here);
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
          orderedUnits.add(unit.id);
          continue;
        }
        const path = pathSafe(unit, best.coord);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      // Fallback: auto-explore to uncover fertile territory
      if (unit.standingOrder?.autoMode !== "explore") {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_explore" } });
      }
      orderedUnits.add(unit.id);
      continue;
    }

    // 4. Caravans / Freight -> establish foreign trade route with peaceful neighbor
    if (def.canEstablishTradeRoute) {
      const peacefulIds = new Set(
        view.diplomacy.filter((d) => d.state === "peace" || d.state === "alliance").map((d) => d.playerId),
      );
      const foreignCities = view.cities
        .filter((c) => peacefulIds.has(c.ownerId))
        .sort((a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology));
      const target = foreignCities[0];
      if (target) {
        if (hexDistance(here, target, view.topology) <= 1) {
          draft.setUnitOrder({
            unitId: unit.id,
            action: { kind: "establish_trade_route", targetCityId: target.id },
          });
          orderedUnits.add(unit.id);
          continue;
        }
        const path = pathSafe(unit, { col: target.col, row: target.row });
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      orderedUnits.add(unit.id);
      continue;
    }

    // 5. Diplomats / Spies -> establish embassies or steal tech / investigate war targets
    if (def.isDiplomat || def.isSpy) {
      const needsEmbassy = new Set(
        view.diplomacy.filter((d) => d.state !== "no_contact" && !d.hasEmbassy).map((d) => d.playerId),
      );
      const warIds = new Set(view.diplomacy.filter((d) => d.state === "war").map((d) => d.playerId));
      const targetCity = view.cities
        .filter((c) => needsEmbassy.has(c.ownerId) || warIds.has(c.ownerId))
        .sort((a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology))[0];
      if (targetCity) {
        if (hexDistance(here, targetCity, view.topology) <= 1) {
          if (needsEmbassy.has(targetCity.ownerId)) {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "establish_embassy", targetCityId: targetCity.id },
            });
          } else {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "diplomat_action", action: "steal_tech", targetCityId: targetCity.id },
            });
          }
          orderedUnits.add(unit.id);
          continue;
        }
        const path = pathSafe(unit, { col: targetCity.col, row: targetCity.row });
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      orderedUnits.add(unit.id);
    }
  }
}

/**
 * Proactive diplomacy driven by neighbor power assessments, Civ 4-style attitude tiers,
 * LeaderPersonality (`aggression` / `diplomacyTrust`), war plan readiness, and Senate rules.
 */
export function planSmartDiplomacy(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  enemyUnits: readonly UnitView[],
  neighbors: readonly NeighborAssessment[],
  warPlan: WarPlan | null,
  readyFronts: ReadonlySet<number>,
  personality?: LeaderPersonality | null,
  victoryGoal?: VictoryGoal,
): void {
  const selfScore = Math.max(1, view.self.score);
  const activeTargetIds = new Set(
    (warPlan?.fronts ?? []).filter((f) => f.phase === "active").map((f) => f.targetPlayerId),
  );
  const mobilizingTargetIds = new Set(
    (warPlan?.fronts ?? [])
      .filter((f) => f.role === "offensive" && f.phase === "mobilize")
      .map((f) => f.targetPlayerId),
  );
  const activeWarPartners = neighbors.filter((n) => n.relation === "war");
  const currentAllies = neighbors.filter((n) => n.relation === "alliance");
  const neighborById = new Map(neighbors.map((n) => [n.playerId, n]));
  const gov = GOVERNMENTS[view.self.government];
  const agg = personality?.aggression ?? 50;
  const trust = personality?.diplomacyTrust ?? 50;
  const ownThreatenedGlobal = ownCities.some((c) =>
    enemyUnits.some((e) => e.ownerId !== 0 && hexDistance(c, e, view.topology) <= 4),
  );

  // 1. Evaluate incoming treaty proposals
  for (const treaty of view.treaties) {
    if (treaty.toPlayerId !== view.self.id) continue;
    const nb = neighborById.get(treaty.fromPlayerId);
    const senderStronger = nb ? nb.powerRatio < 0.85 : false;
    const multiFrontWar = activeWarPartners.length >= 2;
    const attTier = nb?.attitudeTier ?? "cautious";

    let goldDemanded = 0;
    let goldOffered = 0;
    let techDemanded = 0;
    let techOffered = 0;
    let cityDemanded = false;
    let proposesPeace = false;
    let proposesAlliance = false;
    let hasPositive = false;

    for (const c of treaty.clauses) {
      if (c.kind === "cease_fire" || c.kind === "peace") {
        proposesPeace = true;
        hasPositive = true;
      } else if (c.kind === "alliance") {
        proposesAlliance = true;
        hasPositive = true;
      } else if (c.kind === "open_borders" || c.kind === "embassy" || c.kind === "map" || c.kind === "shared_vision") {
        hasPositive = true;
      } else if (c.kind === "gold") {
        if (c.fromPlayerId === view.self.id) goldDemanded += c.amount;
        else if (c.toPlayerId === view.self.id) goldOffered += c.amount;
      } else if (c.kind === "gold_per_turn") {
        if (c.fromPlayerId === view.self.id) goldDemanded += c.amountPerTurn * 15;
        else if (c.toPlayerId === view.self.id) goldOffered += c.amountPerTurn * 15;
      } else if (c.kind === "tech") {
        if (c.fromPlayerId === view.self.id) techDemanded++;
        else if (c.toPlayerId === view.self.id) techOffered++;
      } else if (c.kind === "city") {
        if (c.fromPlayerId === view.self.id) cityDemanded = true;
        else if (c.toPlayerId === view.self.id) hasPositive = true;
      }
    }

    // Never give away cities in treaties unless completely outmatched and negotiating peace
    if (cityDemanded) {
      draft.addRespondTreaty(treaty.id, false);
      continue;
    }

    // Civ 4 attitude gating + Anti-Gridlock 1-ally cap (unless pursuing Allied Victory)
    if (proposesAlliance) {
      const allianceCapReached = victoryGoal !== "allied" && currentAllies.length >= 1;
      const conquestRivalBlock = victoryGoal === "conquest" && nb !== undefined && nb.theirScore >= selfScore * 0.9;
      const canAlly =
        !allianceCapReached &&
        !conquestRivalBlock &&
        (attTier === "friendly" ||
          attTier === "pleased" ||
          (attTier === "cautious" && trust >= 75 && activeWarPartners.length > 0));
      if (!canAlly) {
        draft.addRespondTreaty(treaty.id, false);
        continue;
      }
    }

    // Refuse non-peace deals (maps/embassy) if Furious and not outmatched
    if (!proposesPeace && attTier === "furious" && !senderStronger && trust < 75) {
      draft.addRespondTreaty(treaty.id, false);
      continue;
    }

    const besiegingSender =
      proposesPeace &&
      !senderStronger &&
      !multiFrontWar &&
      enemyCities.some(
        (ec) =>
          ec.ownerId === treaty.fromPlayerId &&
          ownUnits.some((u) => UNIT_TYPES[u.type].attack > 0 && hexDistance(u, ec, view.topology) <= 2),
      );

    // Decisive war closing — leaders actively winning a war reject bare cease-fires/peace
    const winningRefusal =
      proposesPeace &&
      nb !== undefined &&
      nb.powerRatio >= (agg >= 70 ? 1.2 : 1.3) &&
      !multiFrontWar &&
      !ownThreatenedGlobal &&
      goldOffered === 0 &&
      techOffered === 0;

    const trustGoldFrac = (senderStronger || multiFrontWar ? 0.38 : 0.18) * personalityFactor(trust, 0.25);
    const maxGold = Math.floor(view.self.gold * trustGoldFrac);
    const fairGold = goldDemanded <= maxGold + goldOffered + techOffered * 45;
    const fairTech =
      techDemanded <= techOffered + Math.floor(goldOffered / 50) + (senderStronger && proposesPeace ? 1 : 0);

    const accept =
      !besiegingSender &&
      !winningRefusal &&
      fairGold &&
      fairTech &&
      (hasPositive || goldOffered > 0 || techOffered > 0);
    draft.addRespondTreaty(treaty.id, accept);
  }

  // 2. Proactive proposals & war declarations
  const pendingTo = new Set(view.treaties.filter((t) => t.fromPlayerId === view.self.id).map((t) => t.toPlayerId));
  const ownThreatened = ownThreatenedGlobal;
  const hasNonAlliedNeighbor = neighbors.some((n) => n.relation !== "alliance");

  for (const nb of neighbors) {
    if (pendingTo.has(nb.playerId)) continue;
    const rel = view.diplomacy.find((d) => d.playerId === nb.playerId);
    if (!rel) continue;

    // Mutual embassy with non-hostile neighbors (gated on not Furious)
    if (
      (rel.state === "peace" || rel.state === "alliance" || rel.state === "cease_fire") &&
      !rel.hasEmbassy &&
      nb.attitudeTier !== "furious" &&
      view.turn % 4 === view.self.id % 4
    ) {
      draft.addProposeTreaty(nb.playerId, [
        { kind: "embassy", fromPlayerId: view.self.id, toPlayerId: nb.playerId },
        { kind: "embassy", fromPlayerId: nb.playerId, toPlayerId: view.self.id },
      ]);
      continue;
    }

    // Peaceful / trusting leaders proactively seek Cease-Fire/Peace after first contact
    // when not actively targeting this neighbor with a war plan or besieging them
    const isWarTarget = activeTargetIds.has(nb.playerId);
    const besiegingNb = enemyCities.some(
      (ec) =>
        ec.ownerId === nb.playerId &&
        ownUnits.some((u) => UNIT_TYPES[u.type].attack > 0 && hexDistance(u, ec, view.topology) <= 2),
    );
    if (
      rel.state === "war" &&
      !besiegingNb &&
      (trust >= 60 || agg <= 45) &&
      (!isWarTarget || nb.powerRatio < 1.1) &&
      view.turn % 4 === (view.self.id + nb.playerId) % 4
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: trust >= 75 ? "peace" : "cease_fire" }]);
      continue;
    }

    // Seek cease-fire if outmatched or fighting multi-front wars while threatened
    const retreatRatio = 0.72 + ((50 - agg) / 50) * 0.1;
    if (
      rel.state === "war" &&
      (nb.powerRatio < retreatRatio || (activeWarPartners.length >= 2 && ownThreatened)) &&
      view.turn % 5 === 0
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: "cease_fire" }]);
      continue;
    }

    // Upgrade Cease-Fire to full Peace for trusting/peaceful leaders
    if (
      rel.state === "cease_fire" &&
      !activeTargetIds.has(nb.playerId) &&
      (trust >= 60 || nb.attitudeTier === "pleased" || nb.attitudeTier === "friendly") &&
      view.turn % 5 === view.self.id % 5
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: "peace" }]);
      continue;
    }

    // Propose alliance with a Pleased/Friendly peer (capped at 1 ally unless pursuing Allied Victory!)
    const allianceSlotOpen = victoryGoal === "allied" || currentAllies.length === 0;
    const conquestRivalBlock = victoryGoal === "conquest" && nb.theirScore >= selfScore * 0.85;
    if (
      allianceSlotOpen &&
      !conquestRivalBlock &&
      rel.state === "peace" &&
      (nb.attitudeTier === "pleased" || nb.attitudeTier === "friendly") &&
      (activeWarPartners.length >= 1 || (nb.attitudeTier === "friendly" && trust >= 65)) &&
      nb.theirScore >= selfScore * 0.75 &&
      view.turn % 6 === 0
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: "alliance" }]);
      continue;
    }

    // Declare war ONLY when our WarPlan is mobilized and the Assault Group is rallied and ready!
    const canBreakFinalAlliance =
      rel.state === "alliance" && victoryGoal === "conquest" && view.turn >= 80 && !hasNonAlliedNeighbor;
    const friendlyBlock = nb.attitudeTier === "friendly" && agg < 85 && !canBreakFinalAlliance;
    if (
      warPlan &&
      mobilizingTargetIds.has(nb.playerId) &&
      readyFronts.has(nb.playerId) &&
      !gov.hasSenate &&
      !friendlyBlock &&
      rel.state !== "war" &&
      (rel.state !== "alliance" || canBreakFinalAlliance) &&
      rel.turnsLeft === 0 &&
      !ownThreatened
    ) {
      draft.addDeclareWar(nb.playerId);
    }
  }
}
