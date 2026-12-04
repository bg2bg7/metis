import {
  BUILDINGS,
  type BuildingId,
  CITY_RADIUS,
  GOVERNMENTS,
  type GovernmentId,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getFoodBoxSize,
  getFoodWastePct,
  getGranarySavingsPct,
  getSavedFood,
  type HexCoord,
  hexDistance,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  MIN_CITY_DISTANCE,
  PALACE_WONDER_BIT,
  RESOURCES,
  SINGLE_MOVE,
  SPECIALISTS,
  TERRAINS,
  UNIT_TYPES,
  type YieldTriplet,
} from "@metis/shared";
import { processCityCultureExpansion, recomputeBorders } from "./borders";
import type {
  CityEconomySummary,
  CityGovernorFocus,
  CityState,
  GameEvent,
  GameState,
  PlayerState,
  TileState,
  UnitState,
} from "./state";
import {
  canBuildBuildingInCity,
  canBuildUnitInCity,
  cityHasActiveBuilding,
  cityHasSmallWonder,
  getCityMaxSize,
  getEffectiveMoveRate,
  hasSmallWonder,
  onSmallWonderCompleted,
} from "./wonders";
import { addSpaceshipPart, computeCityPollution, processCityPollution } from "./world-systems";

export { CITY_RADIUS, MIN_CITY_DISTANCE };

/**
 * Per-turn / per-view spatial and ownership index eliminating O(C^2*U) scans across
 * `getWorkableTileIndices`, `assignCityWorkers`, `evaluateCity`, and `processEmpireUnitGoldUpkeep`.
 */
export interface CityTurnContext {
  readonly cityCenterTiles: Set<number>;
  readonly workedTileOwnerCity: Map<number, number>;
  readonly unitOwnerCountsByTile: Map<number, Map<number, number>>;
  readonly garrisonMilitaryByTile: Map<number, Map<number, number>>;
  readonly unitsByHomeCity: Map<number, UnitState[]>;
  readonly capitalByOwner: Map<number, CityState>;
  readonly forbiddenPalaceByOwner: Map<number, CityState>;
  readonly cityCountByOwner: Map<number, number>;
  readonly cityTileByOwner: Map<number, Set<number>>;
}

export function createCityTurnContext(state: GameState): CityTurnContext {
  const cityCenterTiles = new Set<number>();
  const workedTileOwnerCity = new Map<number, number>();
  const capitalByOwner = new Map<number, CityState>();
  const forbiddenPalaceByOwner = new Map<number, CityState>();
  const cityCountByOwner = new Map<number, number>();
  const cityTileByOwner = new Map<number, Set<number>>();

  for (const city of state.cities.values()) {
    const centerIdx = hexToIndex(city, state.topology);
    cityCenterTiles.add(centerIdx);
    for (const idx of city.workedTileIndices) {
      workedTileOwnerCity.set(idx, city.id);
    }
    cityCountByOwner.set(city.ownerId, (cityCountByOwner.get(city.ownerId) ?? 0) + 1);
    let ownedTiles = cityTileByOwner.get(city.ownerId);
    if (!ownedTiles) {
      ownedTiles = new Set<number>();
      cityTileByOwner.set(city.ownerId, ownedTiles);
    }
    ownedTiles.add(centerIdx);
    if (city.buildings.has("palace") && !capitalByOwner.has(city.ownerId)) {
      capitalByOwner.set(city.ownerId, city);
    }
    if (cityHasSmallWonder(city, "forbidden_palace") && !forbiddenPalaceByOwner.has(city.ownerId)) {
      forbiddenPalaceByOwner.set(city.ownerId, city);
    }
  }

  const unitOwnerCountsByTile = new Map<number, Map<number, number>>();
  const garrisonMilitaryByTile = new Map<number, Map<number, number>>();
  const unitsByHomeCity = new Map<number, UnitState[]>();

  const ctx: CityTurnContext = {
    cityCenterTiles,
    workedTileOwnerCity,
    unitOwnerCountsByTile,
    garrisonMilitaryByTile,
    unitsByHomeCity,
    capitalByOwner,
    forbiddenPalaceByOwner,
    cityCountByOwner,
    cityTileByOwner,
  };

  for (const unit of state.units.values()) {
    indexUnitInCityContext(ctx, state, unit);
  }

  return ctx;
}

export function indexUnitInCityContext(ctx: CityTurnContext, state: GameState, unit: UnitState): void {
  const tileIdx = hexToIndex(unit, state.topology);
  let tileOwners = ctx.unitOwnerCountsByTile.get(tileIdx);
  if (!tileOwners) {
    tileOwners = new Map<number, number>();
    ctx.unitOwnerCountsByTile.set(tileIdx, tileOwners);
  }
  tileOwners.set(unit.ownerId, (tileOwners.get(unit.ownerId) ?? 0) + 1);

  if (UNIT_TYPES[unit.type].attack > 0) {
    let garrisons = ctx.garrisonMilitaryByTile.get(tileIdx);
    if (!garrisons) {
      garrisons = new Map<number, number>();
      ctx.garrisonMilitaryByTile.set(tileIdx, garrisons);
    }
    garrisons.set(unit.ownerId, (garrisons.get(unit.ownerId) ?? 0) + 1);
  }

  if (unit.homeCityId !== null) {
    let list = ctx.unitsByHomeCity.get(unit.homeCityId);
    if (!list) {
      list = [];
      ctx.unitsByHomeCity.set(unit.homeCityId, list);
    }
    list.push(unit);
  }
}

export function removeUnitFromCityContext(ctx: CityTurnContext, state: GameState, unit: UnitState): void {
  const tileIdx = hexToIndex(unit, state.topology);
  const tileOwners = ctx.unitOwnerCountsByTile.get(tileIdx);
  if (tileOwners) {
    const next = (tileOwners.get(unit.ownerId) ?? 0) - 1;
    if (next <= 0) {
      tileOwners.delete(unit.ownerId);
      if (tileOwners.size === 0) ctx.unitOwnerCountsByTile.delete(tileIdx);
    } else {
      tileOwners.set(unit.ownerId, next);
    }
  }

  if (UNIT_TYPES[unit.type].attack > 0) {
    const garrisons = ctx.garrisonMilitaryByTile.get(tileIdx);
    if (garrisons) {
      const next = (garrisons.get(unit.ownerId) ?? 0) - 1;
      if (next <= 0) {
        garrisons.delete(unit.ownerId);
        if (garrisons.size === 0) ctx.garrisonMilitaryByTile.delete(tileIdx);
      } else {
        garrisons.set(unit.ownerId, next);
      }
    }
  }

  if (unit.homeCityId !== null) {
    const list = ctx.unitsByHomeCity.get(unit.homeCityId);
    if (list) {
      const idx = list.indexOf(unit);
      if (idx !== -1) list.splice(idx, 1);
      if (list.length === 0) ctx.unitsByHomeCity.delete(unit.homeCityId);
    }
  }
}

function syncCityWorkedTilesInContext(ctx: CityTurnContext, city: CityState, prevWorked: readonly number[]): void {
  for (const idx of prevWorked) {
    if (ctx.workedTileOwnerCity.get(idx) === city.id) {
      ctx.workedTileOwnerCity.delete(idx);
    }
  }
  for (const idx of city.workedTileIndices) {
    ctx.workedTileOwnerCity.set(idx, city.id);
  }
}

/** civ2civ3 foodbox (`granary_food_ini`): 20 x5, 30 x2, then 40. Defined in `@metis/shared`. */
export { getFoodBoxSize } from "@metis/shared";

export interface TileYieldOptions {
  readonly celebrating?: boolean;
  readonly hasRailroad?: boolean;
  readonly hasSupermarket?: boolean;
  readonly hasHarbor?: boolean;
  readonly hasOffshorePlatform?: boolean;
  readonly hasSuperHighways?: boolean;
  readonly hasColossus?: boolean;
  readonly hasAppianWayHome?: boolean;
}

/**
 * Computes exact civ2civ3 tile yields under a given government and city bonuses.
 */
export function computeTileYield(
  tile: TileState,
  governmentId: GovernmentId,
  isCityCenter: boolean,
  options?: TileYieldOptions,
): YieldTriplet {
  const tDef = TERRAINS[tile.terrain];
  const gov = GOVERNMENTS[governmentId];
  const celebrating = options?.celebrating ?? false;
  const hasRailroad = options?.hasRailroad ?? false;

  let food = tDef.baseYield.food;
  let shields = tDef.baseYield.shields;
  let trade = tDef.baseYield.trade;

  if (tile.resource) {
    const rDef = RESOURCES[tile.resource];
    food += rDef.bonus.food;
    shields += rDef.bonus.shields;
    trade += rDef.bonus.trade;
  }

  // civ2civ3 [effect_irrigation_center]: unmined irrigable city centers receive automatic irrigation food
  // without adding the `irrigation` extra (so spreading irrigation still requires manual worker irrigation).
  const effectiveIrrigation =
    tDef.canIrrigate && (tile.extras.has("irrigation") || (isCityCenter && !tile.extras.has("mine")));
  if (effectiveIrrigation) {
    food += tDef.irrigationFoodBonus;
    // civ2civ3 [effect_irrigation_2] & [effect_irrigation_3] ("Nile floods"):
    // Desert with river (and no Oasis) gets +1 extra food from irrigation (total +2).
    if (tile.terrain === "desert" && tile.extras.has("river") && tile.resource !== "oasis") {
      food += tDef.irrigationFoodBonus;
    }
  }
  if (tile.extras.has("mine") && tDef.canMine) {
    shields += tDef.miningShieldBonus;
  }
  const hasRoadLike =
    tile.extras.has("road") || tile.extras.has("railroad") || tile.extras.has("maglev") || isCityCenter;
  if (hasRoadLike) {
    trade += tDef.roadTradeBonus;
  }
  if (tile.extras.has("river")) {
    trade += 1;
  }

  // Harbor (+1 food on ocean/deep_ocean) & Offshore Platform (+1 shield on ocean/deep_ocean)
  if (tile.terrain === "ocean" || tile.terrain === "deep_ocean") {
    if (options?.hasHarbor) food += 1;
    if (options?.hasOffshorePlatform) shields += 1;
  }

  // Farmland (+50% food if city has Supermarket; civ2civ3 [effect_supermarket_center] also applies
  // automatically to unmined irrigable city centers even without a manual farmland extra)
  const effectiveFarmland =
    tile.extras.has("farmland") || (isCityCenter && tDef.canIrrigate && !tile.extras.has("mine"));
  if (effectiveFarmland && options?.hasSupermarket) {
    food = Math.floor((food * 3) / 2);
  }

  // Railroad / Maglev (+50% shields on tile)
  if (tile.extras.has("railroad") || tile.extras.has("maglev")) {
    shields = Math.floor((shields * 3) / 2);
  }

  // Super Highways (+50% trade on tiles with road/railroad/maglev)
  if (options?.hasSuperHighways && hasRoadLike && trade > 0) {
    trade = Math.floor((trade * 3) / 2);
  }

  // Appian Way (+1 trade on roaded tiles in its home city)
  if (options?.hasAppianWayHome && hasRoadLike) {
    trade += 1;
  }

  // Colossus (+1 trade on tiles already producing >= 1 trade)
  if (options?.hasColossus && trade >= 1) {
    trade += 1;
  }

  // City center automatically gets at least 1 food and 1 shield in civ2civ3
  if (isCityCenter) {
    food = Math.max(1, food);
    shields = Math.max(1, shields);
  }

  // Republic / Democracy: +1 trade on worked land tiles already producing >= 1 trade
  if (gov.tileTradeBonus > 0 && !tDef.isWater && trade >= 1) {
    trade += gov.tileTradeBonus;
  }

  // Celebrating cities in Monarchy / Federation / Republic / Democracy: +1 trade on any tile >= 1 trade
  if (celebrating && gov.celebrateTradeBonus && trade >= 1) {
    trade += 1;
  }

  // Anarchy / Tribal / Despotism: -1 penalty on any output > 2 unless celebrating or Railroad known
  if (gov.outputPenaltyThreshold !== null && !celebrating && !hasRailroad) {
    if (food > gov.outputPenaltyThreshold) food -= 1;
    if (shields > gov.outputPenaltyThreshold) shields -= 1;
    if (trade > gov.outputPenaltyThreshold) trade -= 1;
  }

  // Pollution or Nuclear Fallout halves tile outputs in civ2civ3
  if (tile.extras.has("pollution") || tile.extras.has("fallout")) {
    food = Math.floor(food / 2);
    shields = Math.floor(shields / 2);
    trade = Math.floor(trade / 2);
  }

  return { food, shields, trade };
}

export function canFoundCityAt(state: GameState, coord: HexCoord): { ok: true } | { ok: false; reason: string } {
  const tile = state.tiles[hexToIndex(coord, state.topology)];
  if (!tile) return { ok: false, reason: "Invalid coordinate" };
  if (!TERRAINS[tile.terrain].canFoundCity) {
    return { ok: false, reason: `Cannot found city on ${tile.terrain}` };
  }

  for (const city of state.cities.values()) {
    if (hexDistance(coord, city, state.topology) < MIN_CITY_DISTANCE) {
      return { ok: false, reason: "Too close to an existing city" };
    }
  }

  return { ok: true };
}

/**
 * Returns tile indices in a city's 19-tile hex radius (excluding the center tile)
 * that are not worked by another city and not occupied by enemy units.
 */
export function getWorkableTileIndices(state: GameState, city: CityState, ctx?: CityTurnContext): number[] {
  const centerIdx = hexToIndex(city, state.topology);

  if (ctx) {
    const result: number[] = [];
    for (const hex of hexSpiral(city, CITY_RADIUS, state.topology)) {
      const idx = hexToIndex(hex, state.topology);
      if (idx === centerIdx) continue;
      const tile = state.tiles[idx]!;
      if (tile.ownerId !== city.ownerId) continue;
      if (TERRAINS[tile.terrain].isImpassable) continue;
      if (ctx.cityCenterTiles.has(idx)) continue;
      const workedBy = ctx.workedTileOwnerCity.get(idx);
      if (workedBy !== undefined && workedBy !== city.id) continue;
      const tileOwners = ctx.unitOwnerCountsByTile.get(idx);
      if (
        tileOwners !== undefined &&
        (tileOwners.size > 1 || (tileOwners.size === 1 && !tileOwners.has(city.ownerId)))
      ) {
        continue;
      }
      result.push(idx);
    }
    return result;
  }

  const usedByOtherCities = new Set<number>();

  for (const other of state.cities.values()) {
    usedByOtherCities.add(hexToIndex(other, state.topology));
    if (other.id !== city.id) {
      for (const idx of other.workedTileIndices) {
        usedByOtherCities.add(idx);
      }
    }
  }

  const enemyTiles = new Set<number>();
  for (const unit of state.units.values()) {
    if (unit.ownerId !== city.ownerId) {
      enemyTiles.add(hexToIndex(unit, state.topology));
    }
  }

  const result: number[] = [];
  for (const hex of hexSpiral(city, CITY_RADIUS, state.topology)) {
    const idx = hexToIndex(hex, state.topology);
    if (idx === centerIdx) continue;
    const tile = state.tiles[idx]!;
    if (tile.ownerId !== city.ownerId) continue;
    if (TERRAINS[tile.terrain].isImpassable) continue;
    if (usedByOtherCities.has(idx)) continue;
    if (enemyTiles.has(idx)) continue;
    result.push(idx);
  }
  return result;
}

export function getSpecialistCount(city: CityState): number {
  return city.specialists.entertainer + city.specialists.taxman + city.specialists.scientist;
}

/**
 * Ensures `workedTileIndices.length + totalSpecialists <= city.size` and non-negative counts.
 * Excess unassigned citizens (e.g., if no tiles workable) become entertainers.
 */
export function reconcileCityCitizens(state: GameState, city: CityState, ctx?: CityTurnContext): void {
  const prevWorked = ctx ? [...city.workedTileIndices] : null;
  const workable = new Set(getWorkableTileIndices(state, city, ctx));
  city.workedTileIndices = city.workedTileIndices.filter((idx) => workable.has(idx));

  city.specialists.entertainer = Math.max(0, Math.floor(city.specialists.entertainer));
  city.specialists.taxman = Math.max(0, Math.floor(city.specialists.taxman));
  city.specialists.scientist = Math.max(0, Math.floor(city.specialists.scientist));

  // If total > city.size, trim specialists first, then worked tiles
  let total = city.workedTileIndices.length + getSpecialistCount(city);
  while (total > city.size) {
    if (city.specialists.scientist > 0) {
      city.specialists.scientist--;
    } else if (city.specialists.taxman > 0) {
      city.specialists.taxman--;
    } else if (city.specialists.entertainer > 0) {
      city.specialists.entertainer--;
    } else if (city.workedTileIndices.length > 0) {
      city.workedTileIndices.pop();
    } else {
      break;
    }
    total--;
  }
  // Auto-governor cities assign any leftover citizens as entertainers; manual cities leave them unassigned
  if (!city.manualWorkers && total < city.size) {
    city.specialists.entertainer += city.size - total;
  }
  if (ctx && prevWorked) {
    syncCityWorkedTilesInContext(ctx, city, prevWorked);
  }
}

export interface GovernorWeights {
  readonly food: number;
  readonly shields: number;
  readonly trade: number;
}

/**
 * Returns deterministic yield weights for a city's Auto-Governor focus preset,
 * automatically softening food weight when the city is at its growth size cap.
 */
export function getGovernorWeights(focus: CityGovernorFocus, citySize: number, maxSize: number): GovernorWeights {
  const atCap = citySize >= maxSize;
  switch (focus) {
    case "growth":
      return atCap ? { food: 1.5, shields: 2.6, trade: 1.8 } : { food: 5.5, shields: 2.0, trade: 1.1 };
    case "production":
      return { food: atCap ? 1.0 : 2.1, shields: 5.2, trade: 1.0 };
    case "trade":
      return { food: atCap ? 1.0 : 2.2, shields: 1.6, trade: 4.5 };
    case "science":
      return { food: atCap ? 1.0 : 2.0, shields: 1.5, trade: 4.8 };
    case "gold":
      return { food: atCap ? 1.0 : 2.0, shields: 1.6, trade: 4.6 };
    case "celebrate":
      return { food: atCap ? 1.2 : 2.8, shields: 1.8, trade: 3.4 };
    default:
      return atCap ? { food: 1.2, shields: 3.0, trade: 2.2 } : { food: 3.2, shields: 2.5, trade: 1.4 };
  }
}

/**
 * Auto-governor: assigns up to `city.size` citizens according to `city.governorFocus`,
 * enforces a no-starvation guard, converts weak tiles to Science/Tax specialists when
 * beneficial, prevents Civil Disorder, and can optimize for Celebration.
 */
export function assignCityWorkers(state: GameState, city: CityState, ctx?: CityTurnContext): CitySummary | null {
  const prevWorked = ctx ? [...city.workedTileIndices] : null;
  const owner = state.players.get(city.ownerId)!;
  const focus: CityGovernorFocus = city.governorFocus ?? "balanced";
  const maxSize = getCityMaxSize(city);
  const weights = getGovernorWeights(focus, city.size, maxSize);
  const workable = getWorkableTileIndices(state, city, ctx);
  const yieldOpts: TileYieldOptions = {
    celebrating: city.celebrating,
    hasRailroad: owner.knownTechs.has("railroad"),
    hasSupermarket: city.buildings.has("supermarket"),
    hasHarbor: city.buildings.has("harbor"),
    hasOffshorePlatform: city.buildings.has("offshore_platform"),
    hasSuperHighways: city.buildings.has("super_highways"),
    hasColossus: cityHasSmallWonder(city, "colossus"),
    hasAppianWayHome: cityHasSmallWonder(city, "appian_way"),
  };

  const scored = workable.map((idx) => {
    const tile = state.tiles[idx]!;
    const y = computeTileYield(tile, owner.government, false, yieldOpts);
    return {
      idx,
      yield: y,
      score: y.food * weights.food + y.shields * weights.shields + y.trade * weights.trade,
    };
  });

  // Sort deterministically by score desc, then index asc
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const chosen = scored.slice(0, city.size);
  const remaining = scored.slice(city.size);

  city.workedTileIndices = chosen.map((s) => s.idx);
  const unassigned = Math.max(0, city.size - city.workedTileIndices.length);
  city.specialists = {
    entertainer: focus === "science" || focus === "gold" ? 0 : unassigned,
    taxman: focus === "gold" ? unassigned : 0,
    scientist: focus === "science" ? unassigned : 0,
  };

  // Lazy summary cache invalidated only when workedTileIndices or specialists mutate
  let cachedSummary: CitySummary | null = null;
  const getSummary = (): CitySummary => {
    if (!cachedSummary) {
      cachedSummary = evaluateCity(state, city, ctx);
    }
    return cachedSummary;
  };

  // 1. No-starve guard: swap lowest-food worked tile for higher-food unworked tile if starving
  if (remaining.length > 0 && chosen.length > 0) {
    let starveGuard = 0;
    while (starveGuard++ < chosen.length) {
      const summary = getSummary();
      if (summary.foodSurplus >= 0) break;

      // Pick best unworked food tile
      let bestRemIdx = -1;
      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i]!;
        if (
          bestRemIdx === -1 ||
          cand.yield.food > remaining[bestRemIdx]!.yield.food ||
          (cand.yield.food === remaining[bestRemIdx]!.yield.food && cand.score > remaining[bestRemIdx]!.score)
        ) {
          bestRemIdx = i;
        }
      }
      if (bestRemIdx === -1) break;
      const bestRem = remaining[bestRemIdx]!;

      // Pick lowest-food worked tile (tie-break by lowest score)
      let worstChosenIdx = -1;
      for (let i = 0; i < chosen.length; i++) {
        const cur = chosen[i]!;
        if (cur.yield.food >= bestRem.yield.food) continue;
        if (
          worstChosenIdx === -1 ||
          cur.yield.food < chosen[worstChosenIdx]!.yield.food ||
          (cur.yield.food === chosen[worstChosenIdx]!.yield.food && cur.score < chosen[worstChosenIdx]!.score)
        ) {
          worstChosenIdx = i;
        }
      }
      if (worstChosenIdx === -1) break;

      const swappedOut = chosen[worstChosenIdx]!;
      chosen[worstChosenIdx] = bestRem;
      remaining[bestRemIdx] = swappedOut;
      chosen.sort((a, b) => b.score - a.score || a.idx - b.idx);
      city.workedTileIndices = chosen.map((s) => s.idx);
      cachedSummary = null;
    }
  }

  // 2. Specialist optimization for science/gold focus or growth-capped cities (when not starving)
  const preferSpec: "scientist" | "taxman" | null =
    focus === "science"
      ? "scientist"
      : focus === "gold"
        ? "taxman"
        : city.size >= maxSize
          ? owner.scienceRate >= owner.taxRate
            ? "scientist"
            : "taxman"
          : null;

  if (preferSpec && chosen.length > 0) {
    const specOutput = preferSpec === "scientist" ? SPECIALISTS.scientist.scienceBonus : SPECIALISTS.taxman.goldBonus;
    const specScore = specOutput * (focus === "science" || focus === "gold" ? 3.2 : 1.8);

    let specGuard = 0;
    while (specGuard++ < chosen.length && chosen.length > 0) {
      const summary = getSummary();
      const weakest = chosen[chosen.length - 1]!;
      // Only replace a worked tile if removing it won't cause starvation and the specialist beats it
      if (summary.foodSurplus - weakest.yield.food < 0) break;
      if (weakest.score >= specScore) break;
      chosen.pop();
      city.workedTileIndices = chosen.map((s) => s.idx);
      city.specialists[preferSpec] += 1;
      cachedSummary = null;
    }
  }

  // 3. Prevent Civil Disorder automatically by converting lowest-yield workers (or non-entertainer specialists) into Entertainers
  let guard = 0;
  while (guard++ < city.size) {
    const summary = getSummary();
    if (!summary.inDisorder) break;
    if (city.specialists.scientist > 0) {
      city.specialists.scientist -= 1;
      city.specialists.entertainer += 1;
      cachedSummary = null;
    } else if (city.specialists.taxman > 0) {
      city.specialists.taxman -= 1;
      city.specialists.entertainer += 1;
      cachedSummary = null;
    } else if (chosen.length > 0) {
      // Prefer converting the lowest-scoring worked tile that does not cause starvation
      let pickIdx = chosen.length - 1;
      for (let i = chosen.length - 1; i >= 0; i--) {
        if (summary.foodSurplus - chosen[i]!.yield.food >= 0) {
          pickIdx = i;
          break;
        }
      }
      chosen.splice(pickIdx, 1);
      city.workedTileIndices = chosen.map((s) => s.idx);
      city.specialists.entertainer += 1;
      cachedSummary = null;
    } else {
      break;
    }
  }

  // 4. Celebration solver: under "celebrate" focus (size >= 3), test up to 2 entertainers if it triggers celebration without starving
  if (focus === "celebrate" && city.size >= 3) {
    const baseSummary = getSummary();
    if (!baseSummary.celebrating && !baseSummary.inDisorder && city.workedTileIndices.length > 0) {
      const savedWorked = [...city.workedTileIndices];
      const savedSpec = { ...city.specialists };
      let achieved = false;
      for (let extra = 1; extra <= Math.min(2, savedWorked.length); extra++) {
        city.workedTileIndices.pop();
        city.specialists.entertainer += 1;
        const testSummary = evaluateCity(state, city, ctx);
        if (testSummary.foodSurplus < 0) break;
        if (testSummary.celebrating) {
          achieved = true;
          cachedSummary = testSummary;
          break;
        }
      }
      if (!achieved) {
        city.workedTileIndices = savedWorked;
        city.specialists = savedSpec;
        cachedSummary = baseSummary;
      }
    }
  }

  if (ctx && prevWorked) {
    syncCityWorkedTilesInContext(ctx, city, prevWorked);
  }
  return cachedSummary;
}

export type CitySummary = CityEconomySummary;

/**
 * Famine: city loses 1 size and, per civ2civ3 Shrink_Food, keeps a % (by the size before shrinking)
 * of the new size's foodbox (free 50% at size <= 3, Granary-dependent above).
 */
function shrinkCityFromFamine(city: CityState, owner?: PlayerState): void {
  const pyramidsBonus = owner && hasSmallWonder(owner, "pyramids") ? 25 : 0;
  const pct = getGranarySavingsPct(city.size, city.buildings.has("granary"), pyramidsBonus);
  city.size -= 1;
  city.foodStock = getSavedFood(city.size, pct);
}

function findCapitalDistance(state: GameState, city: CityState, ctx?: CityTurnContext): number {
  let capital: CityState | null = null;
  let forbiddenPalace: CityState | null = null;
  if (ctx) {
    capital = ctx.capitalByOwner.get(city.ownerId) ?? null;
    forbiddenPalace = ctx.forbiddenPalaceByOwner.get(city.ownerId) ?? null;
  } else {
    for (const c of state.cities.values()) {
      if (c.ownerId !== city.ownerId) continue;
      if (c.buildings.has("palace") && !capital) capital = c;
      if (cityHasSmallWonder(c, "forbidden_palace") && !forbiddenPalace) forbiddenPalace = c;
      if (capital && forbiddenPalace) break;
    }
  }
  let bestDist = Infinity;
  if (capital) {
    bestDist = capital.id === city.id ? 0 : hexDistance(city, capital, state.topology);
  }
  if (forbiddenPalace) {
    const fpDist = forbiddenPalace.id === city.id ? 0 : hexDistance(city, forbiddenPalace, state.topology);
    if (fpDist < bestDist) bestDist = fpDist;
  }
  return bestDist === Infinity ? 16 : bestDist;
}

/**
 * Clamps a player's tax/luxury/science rates to the current government's `maxRatePct`
 * while keeping their sum equal to 100 (multiples of 10).
 */
export function clampRatesForGovernment(player: PlayerState): void {
  const gov = GOVERNMENTS[player.government];
  const max = gov.maxRatePct;
  if (player.government === "anarchy") return;

  let tax = Math.min(max, Math.max(0, player.taxRate));
  let lux = Math.min(max, Math.max(0, player.luxuryRate));
  let sci = Math.min(max, Math.max(0, player.scienceRate));

  let rem = 100 - (tax + lux + sci);
  // Distribute remainder into science -> tax -> luxury up to max
  while (rem > 0) {
    if (sci + 10 <= max) {
      sci += 10;
      rem -= 10;
    } else if (tax + 10 <= max) {
      tax += 10;
      rem -= 10;
    } else if (lux + 10 <= max) {
      lux += 10;
      rem -= 10;
    } else {
      break;
    }
  }
  while (rem < 0) {
    if (lux >= 10) {
      lux -= 10;
      rem += 10;
    } else if (sci >= 10) {
      sci -= 10;
      rem += 10;
    } else if (tax >= 10) {
      tax -= 10;
      rem += 10;
    } else {
      break;
    }
  }

  player.taxRate = tax;
  player.luxuryRate = lux;
  player.scienceRate = sci;
}

export function evaluateCity(state: GameState, city: CityState, ctx?: CityTurnContext): CitySummary {
  const owner = state.players.get(city.ownerId)!;
  const gov = GOVERNMENTS[owner.government];
  const yieldOpts: TileYieldOptions = {
    celebrating: city.celebrating,
    hasRailroad: owner.knownTechs.has("railroad"),
    hasSupermarket: city.buildings.has("supermarket"),
    hasHarbor: city.buildings.has("harbor"),
    hasOffshorePlatform: city.buildings.has("offshore_platform"),
    hasSuperHighways: city.buildings.has("super_highways"),
    hasColossus: cityHasSmallWonder(city, "colossus"),
    hasAppianWayHome: cityHasSmallWonder(city, "appian_way"),
  };

  const centerIdx = hexToIndex(city, state.topology);
  const centerTile = state.tiles[centerIdx]!;
  const centerYield = computeTileYield(centerTile, owner.government, true, yieldOpts);

  let food = centerYield.food;
  let shields = centerYield.shields;
  let trade = centerYield.trade;

  for (const idx of city.workedTileIndices) {
    const tile = state.tiles[idx];
    if (!tile) continue;
    const y = computeTileYield(tile, owner.government, false, yieldOpts);
    food += y.food;
    shields += y.shields;
    trade += y.trade;
  }

  // Ongoing trade from active inter-city trade routes
  let tradeRouteBonus = 0;
  for (const route of city.tradeRoutes) {
    tradeRouteBonus += route.tradePerTurn;
  }
  trade += tradeRouteBonus;

  // Marco Polo's Embassy: +25% Trade in all owned cities
  if (hasSmallWonder(owner, "marco_polo")) {
    trade = Math.floor((trade * 125) / 100);
  }

  // Distance to capital for Corruption & Waste
  const distToCap = findCapitalDistance(state, city, ctx);
  const hasCorp = owner.knownTechs.has("the_corporation");
  const hasTrade = owner.knownTechs.has("trade");

  let corruptionPct =
    gov.baseCorruptionPct + distToCap * (hasCorp ? gov.corruptionDistPctAfterCorp : gov.corruptionDistPctBeforeCorp);
  let wastePct = gov.baseWastePct + distToCap * (hasTrade ? gov.wasteDistPctAfterTrade : gov.wasteDistPctBeforeTrade);

  // Palace & Courthouse halve waste/corruption
  let wasteRedPct = 0;
  let corruptRedPct = 0;
  for (const bId of city.buildings) {
    const bDef = BUILDINGS[bId];
    if (bDef.wasteReductionPct > 0) wasteRedPct = Math.min(100, wasteRedPct + bDef.wasteReductionPct);
    if (bDef.corruptionReductionPct > 0) corruptRedPct = Math.min(100, corruptRedPct + bDef.corruptionReductionPct);
  }
  if (wasteRedPct > 0) wastePct = Math.floor((wastePct * (100 - wasteRedPct)) / 100);
  if (corruptRedPct > 0) corruptionPct = Math.floor((corruptionPct * (100 - corruptRedPct)) / 100);

  corruptionPct = Math.max(0, Math.min(95, corruptionPct));
  wastePct = Math.max(0, Math.min(95, wastePct));

  const corruptionTrade = Math.floor((trade * corruptionPct) / 100);
  const netTrade = Math.max(0, trade - corruptionTrade);

  // civ2civ3 food waste: 1% per tile to capital, halved, further reduced by Granary / Courthouse; none in Anarchy
  let foodWasteRedPct = 0;
  for (const bId of city.buildings) foodWasteRedPct += BUILDINGS[bId].foodWasteReductionPct;
  const foodWastePct = getFoodWastePct(distToCap, foodWasteRedPct, owner.government === "anarchy");
  const wasteFood = Math.floor((food * foodWastePct) / 100);

  const wasteShields = Math.floor((shields * wastePct) / 100);
  let netShields = Math.max(0, shields - wasteShields);

  // Factory (+25%), Mfg. Plant (+25%), Power Plant (+25% if Factory present),
  // Ironworks (+100% base shields), Heroic Epic (+50% when producing military units)
  let shieldBonusPct = 0;
  if (city.buildings.has("factory")) {
    shieldBonusPct += 25;
    if (city.buildings.has("mfg_plant")) shieldBonusPct += 25;
    const hasPower =
      city.buildings.has("power_plant") ||
      city.buildings.has("hydro_plant") ||
      city.buildings.has("nuclear_plant") ||
      city.buildings.has("solar_plant");
    if (hasPower) shieldBonusPct += 25;
  }
  if (cityHasSmallWonder(city, "ironworks")) {
    shieldBonusPct += 100;
  }
  if (
    cityHasSmallWonder(city, "heroic_epic") &&
    city.production.kind === "unit" &&
    UNIT_TYPES[city.production.id].attack > 0
  ) {
    shieldBonusPct += 50;
  }
  if (shieldBonusPct > 0) {
    netShields = Math.floor((netShields * (100 + shieldBonusPct)) / 100);
  }

  // Unit upkeep & military presence
  let rawShieldUpkeep = 0;
  let rawGoldUpkeep = 0;
  let rawFoodUpkeep = 0;
  let garrisonMilitary = 0;
  let aggressiveUnits = 0;

  if (ctx) {
    garrisonMilitary = ctx.garrisonMilitaryByTile.get(centerIdx)?.get(city.ownerId) ?? 0;
    const ownerCityTiles = ctx.cityTileByOwner.get(city.ownerId);
    const homed = ctx.unitsByHomeCity.get(city.id);
    if (homed) {
      for (const unit of homed) {
        if (unit.ownerId !== city.ownerId) continue;
        const uDef = UNIT_TYPES[unit.type];
        if (gov.unitUpkeepType === "shield") {
          rawShieldUpkeep += uDef.shieldUpkeep * gov.unitUpkeepFactor;
        } else {
          rawGoldUpkeep += uDef.shieldUpkeep * gov.unitUpkeepFactor;
        }
        rawFoodUpkeep += uDef.foodUpkeep;

        if (uDef.attack > 0) {
          const uIdx = hexToIndex(unit, state.topology);
          const uTile = state.tiles[uIdx]!;
          const inOwnBorders = uTile.ownerId === city.ownerId;
          const inOwnFortress = uTile.extras.has("fortress") && uTile.fortressOwnerId === city.ownerId;
          const inOwnCity = ownerCityTiles?.has(uIdx) ?? false;
          if (!inOwnBorders && !inOwnCity && !inOwnFortress) {
            aggressiveUnits++;
          }
        }
      }
    }
  } else {
    for (const unit of state.units.values()) {
      if (unit.ownerId !== city.ownerId) continue;
      const uDef = UNIT_TYPES[unit.type];
      if (unit.homeCityId === city.id) {
        if (gov.unitUpkeepType === "shield") {
          rawShieldUpkeep += uDef.shieldUpkeep * gov.unitUpkeepFactor;
        } else {
          rawGoldUpkeep += uDef.shieldUpkeep * gov.unitUpkeepFactor;
        }
        rawFoodUpkeep += uDef.foodUpkeep;

        // Aggressive military unit check for war weariness:
        // Military unit (attack > 0) outside national borders and not inside a friendly city/fortress
        if (uDef.attack > 0) {
          const uTile = state.tiles[hexToIndex(unit, state.topology)]!;
          const inOwnBorders = uTile.ownerId === city.ownerId;
          const inOwnFortress = uTile.extras.has("fortress") && uTile.fortressOwnerId === city.ownerId;
          let inOwnCity = false;
          for (const c of state.cities.values()) {
            if (c.ownerId === city.ownerId && c.col === unit.col && c.row === unit.row) {
              inOwnCity = true;
              break;
            }
          }
          if (!inOwnBorders && !inOwnCity && !inOwnFortress) {
            aggressiveUnits++;
          }
        }
      }
      if (unit.col === city.col && unit.row === city.row && uDef.attack > 0) {
        garrisonMilitary++;
      }
    }
  }

  const freeFood = gov.freeFoodUpkeep + Math.max(0, city.size - 4);
  const unitShieldUpkeep = Math.max(0, rawShieldUpkeep - gov.freeShieldUpkeep);
  const unitGoldUpkeep = Math.max(0, rawGoldUpkeep - gov.freeGoldUpkeep);
  const unitFoodUpkeep = Math.max(0, rawFoodUpkeep - freeFood);

  const foodSurplus = food - wasteFood - city.size * 2 - unitFoodUpkeep;
  const shieldSurplus = netShields - unitShieldUpkeep;

  // Trade split into gold / luxury / science
  let rawGold = 0;
  let rawLuxury = 0;
  let rawScience = 0;
  if (owner.government === "anarchy") {
    // Anarchy: all trade goes to luxuries, half wasted
    rawLuxury = Math.floor(netTrade / 2);
  } else {
    rawGold = Math.round((netTrade * owner.taxRate) / 100);
    rawLuxury = Math.round((netTrade * owner.luxuryRate) / 100);
    rawScience = Math.max(0, netTrade - rawGold - rawLuxury);
  }

  // Specialists add directly after trade split (before building multipliers)
  rawLuxury += city.specialists.entertainer * SPECIALISTS.entertainer.luxuryBonus + gov.bonusLuxuryPerCity;
  rawGold += city.specialists.taxman * SPECIALISTS.taxman.goldBonus;
  rawScience += city.specialists.scientist * SPECIALISTS.scientist.scienceBonus;

  let goldMult = 100;
  let luxMult = 100;
  let sciMult = 100 + gov.scienceBonusPct; // Fundamentalism = -50
  let buildingUpkeep = 0;
  let buildingContent = 0;
  let tithesGold = 0;
  let culturePerTurn = 0;

  const hasMysticism = owner.knownTechs.has("mysticism");
  const hasTheology = owner.knownTechs.has("theology");
  const hasAdamSmith = hasSmallWonder(owner, "adam_smith");

  for (const bId of city.buildings) {
    const bDef = BUILDINGS[bId];
    const active = cityHasActiveBuilding(state, city, bId);
    if (active) {
      goldMult += bDef.goldBonusPct;
      luxMult += bDef.luxuryBonusPct;
      sciMult += bDef.scienceBonusPct;
    }
    culturePerTurn += bDef.culturePerTurn;

    if (bId === "palace" && gov.palaceGoldBonusPct > 0) {
      goldMult += gov.palaceGoldBonusPct;
    }

    let contentFromBuilding = active ? bDef.contentCitizens : 0;
    if (bId === "temple" && hasMysticism && !gov.cancelsMysticism) {
      contentFromBuilding += 1;
    }
    if (bId === "cathedral" && hasTheology) {
      contentFromBuilding += 1;
    }

    // Adam Smith's Trading Co.: eliminates 1 gold/turn upkeep on all buildings empire-wide
    const effectiveUpkeep = hasAdamSmith ? Math.max(0, bDef.upkeep - 1) : bDef.upkeep;

    if (gov.happinessToGold && contentFromBuilding > 0) {
      // Fundamentalism Tithes: happiness buildings cost 0 upkeep and generate gold = contentCitizens
      tithesGold += contentFromBuilding;
    } else {
      buildingContent += contentFromBuilding;
      if (effectiveUpkeep > gov.buildingUpkeepFreeUpTo) {
        buildingUpkeep += effectiveUpkeep;
      }
    }
  }

  const goldOutput = Math.floor((rawGold * Math.max(0, goldMult)) / 100) + tithesGold;
  const luxuryOutput = Math.floor((rawLuxury * Math.max(0, luxMult)) / 100);
  const scienceOutput = owner.government === "anarchy" ? 0 : Math.floor((rawScience * Math.max(0, sciMult)) / 100);

  // Full civ2civ3 Happiness pipeline:
  // 1. Base: first 4 citizens content (City_Unhappy_Size = 4), rest start unhappy
  const specialistCount = getSpecialistCount(city);
  const workingCitizens = Math.max(0, city.size - specialistCount);

  let ownerCityCount = 0;
  if (ctx) {
    ownerCityCount = ctx.cityCountByOwner.get(city.ownerId) ?? 0;
  } else {
    for (const c of state.cities.values()) {
      if (c.ownerId === city.ownerId) ownerCityCount++;
    }
  }
  let empireSizeUnhappy = 0;
  if (gov.empireSizeBase > 0 && ownerCityCount > gov.empireSizeBase) {
    empireSizeUnhappy = 1 + Math.floor((ownerCityCount - gov.empireSizeBase - 1) / Math.max(1, gov.empireSizeStep));
  }

  const baseContentCap = Math.max(0, 4 - empireSizeUnhappy);
  let content = Math.min(workingCitizens, baseContentCap);
  let unhappy = Math.max(0, workingCitizens - content);
  let happy = 0;

  // 2. Luxury points (2 lux = 1 step: unhappy -> content, or content -> happy)
  let luxSteps = Math.floor(luxuryOutput / 2);
  const luxFromUnhappy = Math.min(unhappy, luxSteps);
  unhappy -= luxFromUnhappy;
  content += luxFromUnhappy;
  luxSteps -= luxFromUnhappy;

  const luxToHappy = Math.min(content, luxSteps);
  content -= luxToHappy;
  happy += luxToHappy;

  // 3. Buildings & government content bonuses (Temple, Courthouse, Tribal +1)
  const totalMakeContent = buildingContent + gov.bonusContentCitizens;
  const pacifiedByBldgs = Math.min(unhappy, totalMakeContent);
  unhappy -= pacifiedByBldgs;
  content += pacifiedByBldgs;

  // 4. Martial law
  const martialUnits = Math.min(garrisonMilitary, gov.martialLawMax);
  const martialLawPacified = Math.min(unhappy, martialUnits * gov.martialLawEach);
  unhappy -= martialLawPacified;
  content += martialLawPacified;

  // 5. War weariness (aggressive military units outside national borders/cities)
  const excessAggr = Math.max(0, aggressiveUnits - gov.freeAggressiveUnits);
  let warWearinessUnhappy = excessAggr * gov.warUnhappyPerUnit;
  if (city.buildings.has("police_station")) {
    warWearinessUnhappy = Math.max(0, warWearinessUnhappy - 2);
  }
  if (warWearinessUnhappy > 0) {
    let toMakeUnhappy = warWearinessUnhappy;
    const fromContent = Math.min(content, toMakeUnhappy);
    content -= fromContent;
    unhappy += fromContent;
    toMakeUnhappy -= fromContent;

    const fromHappy = Math.min(happy, toMakeUnhappy);
    happy -= fromHappy;
    unhappy += fromHappy;
  }

  const inDisorder = unhappy > happy;
  const celebrating = !inDisorder && city.size >= 3 && unhappy === 0 && happy >= Math.ceil(city.size / 2);
  const pollution = computeCityPollution(state, city, owner, shields);

  return {
    foodOutput: food,
    foodSurplus,
    wasteFood,
    shieldOutput: shields,
    wasteShields,
    shieldSurplus,
    tradeOutput: trade,
    tradeRouteBonus,
    corruptionTrade,
    netTrade,
    goldOutput,
    luxuryOutput,
    scienceOutput,
    tithesGold,
    buildingUpkeep,
    unitGoldUpkeep,
    unitShieldUpkeep,
    unitFoodUpkeep,
    culturePerTurn,
    happyCitizens: happy,
    contentCitizens: content,
    unhappyCitizens: unhappy,
    empireSizeUnhappy,
    warWearinessUnhappy,
    martialLawPacified,
    celebrating,
    inDisorder,
    pollution,
  };
}

function advanceCityQueue(state: GameState, city: CityState, owner: PlayerState, fallbackToWarriors: boolean): void {
  while (city.buildQueue.length > 0) {
    const next = city.buildQueue.shift()!;
    if (next.kind === "building") {
      if (!canBuildBuildingInCity(state, city, owner, next.id).ok) continue;
      city.production = next;
      return;
    } else {
      if (!canBuildUnitInCity(state, city, owner, next.id).ok) continue;
      city.production = next;
      return;
    }
  }
  if (fallbackToWarriors) {
    // Pick warriors or musketeers if warriors is obsolete
    city.production = canBuildUnitInCity(state, city, owner, "warriors").ok
      ? { kind: "unit", id: "warriors" }
      : { kind: "building", id: "capitalization" };
  }
}

export function processCityTurn(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  ctx?: CityTurnContext,
  options?: { readonly deferBorderRecompute?: boolean },
): GameEvent[] {
  const events: GameEvent[] = [];

  let summary: CitySummary | null = null;
  if (!city.manualWorkers) {
    summary = assignCityWorkers(state, city, ctx);
  } else {
    reconcileCityCitizens(state, city, ctx);
  }

  if (!summary) {
    summary = evaluateCity(state, city, ctx);
  }
  city.celebrating = summary.celebrating;
  city.inDisorder = summary.inDisorder;

  // Culture accumulation (History) & tile-by-tile cultural border expansion
  if (summary.culturePerTurn > 0) {
    city.culture += summary.culturePerTurn;
    owner.culture += summary.culturePerTurn;
    processCityCultureExpansion(state, city);
  }

  if (summary.celebrating) {
    events.push({ type: "city_celebrating", cityId: city.id, ownerId: owner.id });
  }

  // Civil Disorder: halts production, gold, science, and growth
  if (summary.inDisorder) {
    city.disorderTurns += 1;
    events.push({ type: "city_disorder", cityId: city.id, ownerId: owner.id });

    // Still must pay building upkeep (Mixed gold upkeep style)
    owner.gold -= summary.buildingUpkeep;
    if (owner.gold < 0) {
      sellBuildingsForBankruptcy(city, owner, events);
    }

    // Still handle starvation if foodSurplus < 0
    if (summary.foodSurplus < 0) {
      city.foodStock += summary.foodSurplus;
      if (city.foodStock < 0) {
        city.foodStock = 0;
        if (city.size > 1) {
          shrinkCityFromFamine(city, owner);
          if (!city.manualWorkers) assignCityWorkers(state, city, ctx);
          else reconcileCityCitizens(state, city, ctx);
        }
      }
    }

    // Republic / Democracy fall into Anarchy after 2 consecutive turns of Civil Disorder
    const gov = GOVERNMENTS[owner.government];
    if (gov.revolutionUnhappyTurns > 0 && city.disorderTurns >= gov.revolutionUnhappyTurns) {
      owner.government = "anarchy";
      owner.targetGovernment = null;
      owner.anarchyTurnsLeft = 1;
      events.push({ type: "government_changed", playerId: owner.id, government: "anarchy" });
    }

    return events;
  }

  city.disorderTurns = 0;

  // Treasury & science
  owner.gold += summary.goldOutput - summary.buildingUpkeep;
  if (owner.gold < 0) {
    sellBuildingsForBankruptcy(city, owner, events);
  }
  if (owner.government !== "anarchy") {
    owner.researchBulbs += summary.scienceOutput;
  }

  // Food & growth (respecting Aqueduct / Sewer System size caps)
  city.foodStock += summary.foodSurplus;
  const foodBox = getFoodBoxSize(city.size);
  const maxCitySize = getCityMaxSize(city);
  if (city.foodStock >= foodBox) {
    if (city.size < maxCitySize) {
      const overflow = city.foodStock - foodBox;
      city.size += 1;
      // civ2civ3 Growth_Food: keep a % (by the size before growth) of the NEW size's foodbox, plus surplus
      // Pyramids adds +25% food retention empire-wide (capped at 75% total).
      const pyramidsBonus = hasSmallWonder(owner, "pyramids") ? 25 : 0;
      const pct = getGranarySavingsPct(city.size - 1, city.buildings.has("granary"), pyramidsBonus);
      city.foodStock = getSavedFood(city.size, pct) + overflow;
      events.push({ type: "city_grew", cityId: city.id, newSize: city.size });
      if (!city.manualWorkers) assignCityWorkers(state, city, ctx);
      else reconcileCityCitizens(state, city, ctx);
      if (!options?.deferBorderRecompute) recomputeBorders(state);
    } else {
      // Capped until Aqueduct / Sewer System is built
      city.foodStock = foodBox;
    }
  } else if (city.foodStock < 0) {
    city.foodStock = 0;
    if (city.size > 1) {
      shrinkCityFromFamine(city, owner);
      if (!city.manualWorkers) assignCityWorkers(state, city, ctx);
      else reconcileCityCitizens(state, city, ctx);
      if (!options?.deferBorderRecompute) recomputeBorders(state);
    }
  }

  // Unpaid shield upkeep: disband lowest-id shield-upkeep unit homed here until solvent
  let effectiveShieldSurplus = summary.shieldSurplus;
  if (effectiveShieldSurplus < 0) {
    const homedSource = ctx ? (ctx.unitsByHomeCity.get(city.id) ?? []) : [...state.units.values()];
    const homedUnits = homedSource
      .filter((u) => u.homeCityId === city.id && u.ownerId === owner.id && UNIT_TYPES[u.type].shieldUpkeep > 0)
      .sort((a, b) => a.id - b.id);
    for (const u of homedUnits) {
      if (effectiveShieldSurplus >= 0) break;
      const gov = GOVERNMENTS[owner.government];
      state.units.delete(u.id);
      if (ctx) removeUnitFromCityContext(ctx, state, u);
      effectiveShieldSurplus += UNIT_TYPES[u.type].shieldUpkeep * gov.unitUpkeepFactor;
      events.push({ type: "unit_disbanded_upkeep", unitId: u.id, ownerId: owner.id, reason: "shield" });
    }
  }

  // Production (with Coinage / Capitalization conversion & rush-buy reset)
  city.boughtThisTurn = false;
  if (city.production.kind === "building" && BUILDINGS[city.production.id].isCapitalization) {
    city.firstProductionTurn = false;
    owner.gold += Math.max(0, effectiveShieldSurplus);
    return events;
  }

  city.shieldStock = Math.max(0, city.shieldStock + Math.max(0, effectiveShieldSurplus));
  let completedProduction = false;

  if (city.production.kind === "unit") {
    const uDef = UNIT_TYPES[city.production.id];
    const effectiveCost = getEffectiveUnitBuildCost(uDef.id, owner.nationId);
    const canAffordPop = uDef.popCost === 0 || city.size > uDef.popCost;
    if (city.shieldStock >= effectiveCost && canAffordPop) {
      city.shieldStock -= effectiveCost;
      if (uDef.popCost > 0) {
        city.size = Math.max(1, city.size - uDef.popCost);
        if (!city.manualWorkers) assignCityWorkers(state, city, ctx);
        else reconcileCityCitizens(state, city, ctx);
      }

      const hasLandVet =
        cityHasActiveBuilding(state, city, "barracks") ||
        cityHasActiveBuilding(state, city, "barracks_ii") ||
        cityHasActiveBuilding(state, city, "barracks_iii");
      let vet =
        (isLandClass(uDef.unitClass) && hasLandVet) ||
        (isSeaClass(uDef.unitClass) && city.buildings.has("port_facility")) ||
        (isAirClass(uDef.unitClass) && city.buildings.has("airport"))
          ? 1
          : 0;
      if (uDef.attack > 0) {
        if (cityHasSmallWonder(city, "heroic_epic")) vet += 1;
        if (hasSmallWonder(owner, "military_academy")) vet += 1;
      }
      if (uDef.isSpy && hasSmallWonder(owner, "intelligence_agency")) {
        vet += 1;
      }
      vet = Math.min(3, vet);

      const moveRate = getEffectiveMoveRate(state, owner, uDef.id);
      const newUnit = {
        id: state.nextUnitId++,
        type: uDef.id,
        ownerId: city.ownerId,
        col: city.col,
        row: city.row,
        hp: uDef.hitpoints,
        movesLeft: moveRate * SINGLE_MOVE,
        veteranLevel: vet,
        fortified: false,
        actedThisTurn: false,
        homeCityId: city.id,
        workerTask: null,
        fuelLeft: uDef.fuel,
        transportId: null,
        cargoIds: [],
        paradroppedThisTurn: false,
      };
      state.units.set(newUnit.id, newUnit);
      if (ctx) indexUnitInCityContext(ctx, state, newUnit);
      events.push({ type: "production_completed", cityId: city.id, ownerId: owner.id, target: city.production });
      advanceCityQueue(state, city, owner, false);
      completedProduction = true;
    }
  } else {
    const bDef = BUILDINGS[city.production.id];
    const effectiveCost = getEffectiveBuildingBuildCost(bDef.id, owner.nationId);
    if (!city.buildings.has(bDef.id) && city.shieldStock >= effectiveCost) {
      // Per-player Small Wonder uniqueness guard (except Palace relocation)
      if (bDef.isSmallWonder && bDef.id !== "palace" && hasSmallWonder(owner, bDef.id)) {
        advanceCityQueue(state, city, owner, true);
        city.firstProductionTurn = false;
        return events;
      }
      city.shieldStock -= effectiveCost;
      if (bDef.isSpacePart) {
        const added = addSpaceshipPart(owner, bDef.isSpacePart);
        events.push({ type: "production_completed", cityId: city.id, ownerId: owner.id, target: city.production });
        if (added) {
          events.push({
            type: "spaceship_part_built",
            playerId: owner.id,
            cityId: city.id,
            part: added,
          });
        }
        // Space parts are repeatable: keep building same part if still allowed and queue is empty
        if (city.buildQueue.length > 0 || !canBuildBuildingInCity(state, city, owner, bDef.id).ok) {
          advanceCityQueue(state, city, owner, true);
        }
      } else {
        if (bDef.id === "palace") {
          // Relocate Palace from any previous capital city owned by this player
          for (const prevCity of state.cities.values()) {
            if (prevCity.ownerId === owner.id && prevCity.id !== city.id && prevCity.buildings.has("palace")) {
              prevCity.buildings.delete("palace");
              prevCity.smallWonderMask &= ~PALACE_WONDER_BIT;
            }
          }
          if (ctx) ctx.capitalByOwner.set(owner.id, city);
        }
        city.buildings.add(bDef.id);
        if (bDef.id === "forbidden_palace" && ctx) {
          ctx.forbiddenPalaceByOwner.set(owner.id, city);
        }
        events.push({ type: "production_completed", cityId: city.id, ownerId: owner.id, target: city.production });
        if (bDef.isSmallWonder) {
          onSmallWonderCompleted(state, city, owner, bDef.id, events);
        }
        advanceCityQueue(state, city, owner, true);
      }
      completedProduction = true;
    }
  }
  city.firstProductionTurn = completedProduction;

  // City pollution
  processCityPollution(state, city, summary.pollution, events);

  return events;
}

/**
 * `civ2civ3` Mixed gold upkeep step 1: when a player's treasury goes negative after
 * paying a city's building upkeep, sell sellable buildings (non-Palace) deterministically
 * until treasury >= 0, refunding `buildCost` gold per building.
 */
function sellBuildingsForBankruptcy(city: CityState, owner: PlayerState, events: GameEvent[]): void {
  const sellable = ([...city.buildings] as BuildingId[]).filter((id) => !BUILDINGS[id].isSmallWonder).sort();
  for (const bId of sellable) {
    if (owner.gold >= 0) break;
    city.buildings.delete(bId);
    const refund = BUILDINGS[bId].buildCost;
    owner.gold += refund;
    events.push({
      type: "building_sold",
      cityId: city.id,
      ownerId: owner.id,
      buildingId: bId,
      refundGold: refund,
    });
  }
  if (owner.gold < 0) owner.gold = 0;
}

/**
 * `civ2civ3` Mixed gold upkeep step 2: pay lump-sum unit gold upkeep across all of
 * `owner`'s cities. If treasury goes negative, disband gold-upkeep units deterministically
 * (lowest unit ID first) until solvent.
 */
export function processEmpireUnitGoldUpkeep(state: GameState, owner: PlayerState, ctx?: CityTurnContext): GameEvent[] {
  const events: GameEvent[] = [];
  const gov = GOVERNMENTS[owner.government];
  if (gov.unitUpkeepType !== "gold") return events;

  let totalUnitGoldUpkeep = 0;
  for (const city of state.cities.values()) {
    if (city.ownerId !== owner.id) continue;
    let rawGoldUpkeep = 0;
    if (ctx) {
      const homed = ctx.unitsByHomeCity.get(city.id);
      if (homed) {
        for (const u of homed) {
          if (u.ownerId === owner.id) {
            rawGoldUpkeep += UNIT_TYPES[u.type].shieldUpkeep * gov.unitUpkeepFactor;
          }
        }
      }
    } else {
      for (const u of state.units.values()) {
        if (u.ownerId === owner.id && u.homeCityId === city.id) {
          rawGoldUpkeep += UNIT_TYPES[u.type].shieldUpkeep * gov.unitUpkeepFactor;
        }
      }
    }
    totalUnitGoldUpkeep += Math.max(0, rawGoldUpkeep - gov.freeGoldUpkeep);
  }

  if (totalUnitGoldUpkeep <= 0) return events;

  owner.gold -= totalUnitGoldUpkeep;
  if (owner.gold < 0) {
    const candidates = [...state.units.values()]
      .filter((u) => u.ownerId === owner.id && u.homeCityId !== null && UNIT_TYPES[u.type].shieldUpkeep > 0)
      .sort((a, b) => a.id - b.id);

    for (const u of candidates) {
      if (owner.gold >= 0) break;
      state.units.delete(u.id);
      if (ctx) removeUnitFromCityContext(ctx, state, u);
      owner.gold += UNIT_TYPES[u.type].shieldUpkeep * gov.unitUpkeepFactor;
      events.push({ type: "unit_disbanded_upkeep", unitId: u.id, ownerId: owner.id, reason: "gold" });
    }
    if (owner.gold < 0) owner.gold = 0;
  }

  return events;
}
