import {
  BUILDINGS,
  GOVERNMENTS,
  hexDistance,
  hexSpiral,
  hexToIndex,
  RESOURCES,
  SINGLE_MOVE,
  TERRAINS,
  UNIT_TYPES,
  type GovernmentId,
  type HexCoord,
  type YieldTriplet,
} from "@arete/shared";
import type { CityState, GameEvent, GameState, PlayerState, TileState } from "./state";

export const CITY_RADIUS = 2; // 19-tile 2-ring hex cluster
export const MIN_CITY_DISTANCE = 2;

export function getFoodBoxSize(citySize: number): number {
  // Classic Freeciv foodbox: (size + 1) * 10
  return (citySize + 1) * 10;
}

/**
 * Computes exact civ2civ3 tile yields under a given government.
 * Includes base terrain, resource, irrigation/mine/road/river,
 * Despotism/Anarchy -1 penalty on outputs >= 3, Republic +1 trade bonus,
 * and city center minimums (at least 1 food, 1 shield).
 */
export function computeTileYield(
  tile: TileState,
  governmentId: GovernmentId,
  isCityCenter: boolean,
): YieldTriplet {
  const tDef = TERRAINS[tile.terrain];
  const gov = GOVERNMENTS[governmentId];

  let food = tDef.baseYield.food;
  let shields = tDef.baseYield.shields;
  let trade = tDef.baseYield.trade;

  if (tile.resource) {
    const rDef = RESOURCES[tile.resource];
    food += rDef.bonus.food;
    shields += rDef.bonus.shields;
    trade += rDef.bonus.trade;
  }

  if (tile.extras.has("irrigation") && tDef.canIrrigate) {
    food += tDef.irrigationFoodBonus;
  }
  if (tile.extras.has("mine") && tDef.canMine) {
    shields += tDef.miningShieldBonus;
  }
  if (tile.extras.has("road") || isCityCenter) {
    trade += tDef.roadTradeBonus;
  }
  if (tile.extras.has("river")) {
    trade += 1;
  }

  // City center automatically gets at least 1 food and 1 shield in civ2civ3
  if (isCityCenter) {
    food = Math.max(1, food);
    shields = Math.max(1, shields);
  }

  // Republic +1 trade on any tile already producing >= 1 trade
  if (gov.tileTradeBonus > 0 && trade >= 1) {
    trade += gov.tileTradeBonus;
  }

  // Despotism / Anarchy -1 penalty on any output strictly above threshold (i.e. >= 3)
  if (gov.outputPenaltyThreshold !== null) {
    if (food > gov.outputPenaltyThreshold) food -= 1;
    if (shields > gov.outputPenaltyThreshold) shields -= 1;
    if (trade > gov.outputPenaltyThreshold) trade -= 1;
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
export function getWorkableTileIndices(state: GameState, city: CityState): number[] {
  const centerIdx = hexToIndex(city, state.topology);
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
    if (usedByOtherCities.has(idx)) continue;
    if (enemyTiles.has(idx)) continue;
    result.push(idx);
  }
  return result;
}

/**
 * Auto-governor: assigns up to `city.size` citizens to the highest-value workable hexes,
 * prioritizing avoiding starvation first, then balanced food/shields/trade.
 */
export function assignCityWorkers(state: GameState, city: CityState): void {
  const owner = state.players.get(city.ownerId)!;
  const workable = getWorkableTileIndices(state, city);

  const scored = workable.map((idx) => {
    const tile = state.tiles[idx]!;
    const y = computeTileYield(tile, owner.government, false);
    return {
      idx,
      yield: y,
      score: y.food * 3.2 + y.shields * 2.5 + y.trade * 1.4,
    };
  });

  // Sort deterministically by score desc, then index asc
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  city.workedTileIndices = scored.slice(0, city.size).map((s) => s.idx);
}

export interface CitySummary {
  readonly foodOutput: number;
  readonly foodSurplus: number;
  readonly shieldOutput: number;
  readonly shieldSurplus: number;
  readonly tradeOutput: number;
  readonly goldOutput: number;
  readonly luxuryOutput: number;
  readonly scienceOutput: number;
  readonly buildingUpkeep: number;
  readonly unhappyCitizens: number;
}

export function evaluateCity(state: GameState, city: CityState): CitySummary {
  const owner = state.players.get(city.ownerId)!;
  const gov = GOVERNMENTS[owner.government];

  const centerTile = state.tiles[hexToIndex(city, state.topology)]!;
  const centerYield = computeTileYield(centerTile, owner.government, true);

  let food = centerYield.food;
  let shields = centerYield.shields;
  let trade = centerYield.trade;

  for (const idx of city.workedTileIndices) {
    const tile = state.tiles[idx];
    if (!tile) continue;
    const y = computeTileYield(tile, owner.government, false);
    food += y.food;
    shields += y.shields;
    trade += y.trade;
  }

  // Unit upkeep for units homed in this city
  let rawShieldUpkeep = 0;
  let rawFoodUpkeep = 0;
  let garrisonMilitary = 0;

  for (const unit of state.units.values()) {
    if (unit.ownerId !== city.ownerId) continue;
    const uDef = UNIT_TYPES[unit.type];
    if (unit.homeCityId === city.id) {
      rawShieldUpkeep += uDef.shieldUpkeep;
      rawFoodUpkeep += uDef.foodUpkeep;
    }
    if (unit.col === city.col && unit.row === city.row && uDef.attack > 0) {
      garrisonMilitary++;
    }
  }

  const paidShieldUpkeep = Math.max(0, rawShieldUpkeep - gov.freeShieldUpkeep);
  const paidFoodUpkeep = Math.max(0, rawFoodUpkeep - gov.freeFoodUpkeep);

  const foodSurplus = food - city.size * 2 - paidFoodUpkeep;
  const shieldSurplus = shields - paidShieldUpkeep;

  // Trade split into gold / luxury / science
  const rawGold = Math.round((trade * owner.taxRate) / 100);
  const rawLuxury = Math.round((trade * owner.luxuryRate) / 100);
  const rawScience = Math.max(0, trade - rawGold - rawLuxury);

  let goldMult = 100;
  let luxMult = 100;
  let sciMult = 100;
  let buildingUpkeep = 0;
  let templeContent = 0;

  for (const bId of city.buildings) {
    const bDef = BUILDINGS[bId];
    goldMult += bDef.goldBonusPct;
    luxMult += bDef.luxuryBonusPct;
    sciMult += bDef.scienceBonusPct;
    buildingUpkeep += bDef.upkeep;
    templeContent += bDef.contentCitizens;
  }

  const goldOutput = Math.floor((rawGold * goldMult) / 100);
  const luxuryOutput = Math.floor((rawLuxury * luxMult) / 100);
  const scienceOutput = Math.floor((rawScience * sciMult) / 100);

  // Basic civ2civ3 happiness: first 4 citizens content, additional unhappy unless pacified
  const baseUnhappy = Math.max(0, city.size - 4);
  const martialPacified = Math.min(garrisonMilitary, gov.martialLawMax);
  const luxPacified = Math.floor(luxuryOutput / 2);
  const unhappyCitizens = Math.max(0, baseUnhappy - templeContent - martialPacified - luxPacified);

  return {
    foodOutput: food,
    foodSurplus,
    shieldOutput: shields,
    shieldSurplus,
    tradeOutput: trade,
    goldOutput,
    luxuryOutput,
    scienceOutput,
    buildingUpkeep,
    unhappyCitizens,
  };
}

function advanceCityQueue(city: CityState, owner: PlayerState, fallbackToWarriors: boolean): void {
  while (city.buildQueue.length > 0) {
    const next = city.buildQueue.shift()!;
    if (next.kind === "building") {
      const bDef = BUILDINGS[next.id];
      if (city.buildings.has(bDef.id)) continue;
      if (bDef.techReq && !owner.knownTechs.has(bDef.techReq)) continue;
      city.production = next;
      return;
    } else {
      const uDef = UNIT_TYPES[next.id];
      if (uDef.techReq && !owner.knownTechs.has(uDef.techReq)) continue;
      city.production = next;
      return;
    }
  }
  if (fallbackToWarriors) {
    city.production = { kind: "unit", id: "warriors" };
  }
}

export function processCityTurn(state: GameState, city: CityState, owner: PlayerState): GameEvent[] {
  const events: GameEvent[] = [];

  if (!city.manualWorkers) {
    assignCityWorkers(state, city);
  }

  const summary = evaluateCity(state, city);

  // Treasury & science
  owner.gold += summary.goldOutput - summary.buildingUpkeep;
  if (owner.gold < 0) owner.gold = 0;
  if (owner.government !== "anarchy") {
    owner.researchBulbs += summary.scienceOutput;
  }

  // Food & growth
  city.foodStock += summary.foodSurplus;
  const foodBox = getFoodBoxSize(city.size);
  if (city.foodStock >= foodBox) {
    city.size += 1;
    const retention = city.buildings.has("granary") ? Math.floor(foodBox * 0.5) : 0;
    city.foodStock = retention;
    events.push({ type: "city_grew", cityId: city.id, newSize: city.size });
    if (!city.manualWorkers) assignCityWorkers(state, city);
  } else if (city.foodStock < 0) {
    city.foodStock = 0;
    if (city.size > 1) {
      city.size -= 1;
      if (!city.manualWorkers) assignCityWorkers(state, city);
    }
  }

  // Production
  city.shieldStock = Math.max(0, city.shieldStock + Math.max(0, summary.shieldSurplus));

  if (city.production.kind === "unit") {
    const uDef = UNIT_TYPES[city.production.id];
    const canAffordPop = uDef.popCost === 0 || city.size > uDef.popCost;
    if (city.shieldStock >= uDef.buildCost && canAffordPop) {
      city.shieldStock -= uDef.buildCost;
      if (uDef.popCost > 0) {
        city.size = Math.max(1, city.size - uDef.popCost);
        if (!city.manualWorkers) assignCityWorkers(state, city);
      }

      const vet = uDef.unitClass === "land" && city.buildings.has("barracks") ? 1 : 0;
      const newUnit = {
        id: state.nextUnitId++,
        type: uDef.id,
        ownerId: city.ownerId,
        col: city.col,
        row: city.row,
        hp: uDef.hitpoints,
        movesLeft: uDef.moveRate * SINGLE_MOVE,
        veteranLevel: vet,
        fortified: false,
        actedThisTurn: false,
        homeCityId: city.id,
        workerTask: null,
      };
      state.units.set(newUnit.id, newUnit);
      events.push({ type: "production_completed", cityId: city.id, target: city.production });
      advanceCityQueue(city, owner, false);
    }
  } else {
    const bDef = BUILDINGS[city.production.id];
    if (!city.buildings.has(bDef.id) && city.shieldStock >= bDef.buildCost) {
      city.shieldStock -= bDef.buildCost;
      city.buildings.add(bDef.id);
      events.push({ type: "production_completed", cityId: city.id, target: city.production });
      advanceCityQueue(city, owner, true);
    }
  }

  return events;
}
