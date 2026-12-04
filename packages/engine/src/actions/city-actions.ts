import { BUILDINGS, getEffectiveBuildingBuildCost, getEffectiveUnitBuildCost, getRushBuyCost } from "@metis/shared";
import { getCultureExpandableTileIndices } from "../borders";
import { assignCityWorkers, getWorkableTileIndices, reconcileCityCitizens } from "../city";
import type { CityGovernorFocus, CitySpecialists, GameEvent, GameState, ProductionTarget } from "../state";
import { canBuildBuildingInCity, canBuildUnitInCity } from "../wonders";
import type { ActionExecResult } from "./shared";

export function getProductionCategory(target: ProductionTarget): "unit" | "improvement" | "wonder" {
  if (target.kind === "unit") return "unit";
  const bDef = BUILDINGS[target.id];
  return bDef.isSmallWonder ? "wonder" : "improvement";
}

export function execBuyProduction(
  state: GameState,
  playerId: number,
  cityId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const city = state.cities.get(cityId);
  if (!player || !city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };
  if (city.boughtThisTurn) return { ok: false, reason: "City already rush-bought production this turn" };
  if (city.inDisorder) return { ok: false, reason: "Cannot rush-buy while city is in Civil Disorder" };
  if (city.production.kind === "building" && BUILDINGS[city.production.id].isCapitalization) {
    return { ok: false, reason: "Cannot rush-buy Coinage" };
  }

  const targetCost =
    city.production.kind === "unit"
      ? getEffectiveUnitBuildCost(city.production.id, player.nationId)
      : getEffectiveBuildingBuildCost(city.production.id, player.nationId);
  const remaining = Math.max(0, targetCost - city.shieldStock);
  if (remaining === 0) return { ok: false, reason: "Production is already funded" };

  const buyKind = getProductionCategory(city.production);
  const goldCost = getRushBuyCost(remaining, city.shieldStock, buyKind, Boolean(city.firstProductionTurn));
  if (player.gold < goldCost) return { ok: false, reason: `Insufficient gold (need ${goldCost}g)` };

  player.gold -= goldCost;
  city.shieldStock = targetCost;
  city.boughtThisTurn = true;
  events.push({
    type: "production_bought",
    cityId: city.id,
    ownerId: playerId,
    target: city.production,
    costGold: goldCost,
  });
  return { ok: true };
}

export function execSetCityProduction(
  state: GameState,
  playerId: number,
  cityId: number,
  production: ProductionTarget,
  buildQueue?: readonly ProductionTarget[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const city = state.cities.get(cityId);
  if (!player || !city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  const applyProductionChange = () => {
    const changed = city.production.kind !== production.kind || city.production.id !== production.id;
    if (changed && getProductionCategory(city.production) !== getProductionCategory(production)) {
      city.shieldStock = Math.floor(city.shieldStock / 2);
    }
    city.production = production;
  };

  if (buildQueue !== undefined) {
    const allItems: ProductionTarget[] = [production, ...buildQueue];
    const seenBuildings = new Set<string>(city.buildings);
    for (const item of allItems) {
      if (item.kind === "unit") {
        const check = canBuildUnitInCity(state, city, player, item.id);
        if (!check.ok) return check;
      } else {
        const bDef = BUILDINGS[item.id];
        if (!bDef.isCapitalization && seenBuildings.has(bDef.id)) {
          return { ok: false, reason: `Duplicate or already built ${bDef.name}` };
        }
        const check = canBuildBuildingInCity(state, city, player, item.id);
        if (!check.ok) return check;
        if (!bDef.isCapitalization) seenBuildings.add(bDef.id);
      }
    }
    applyProductionChange();
    city.buildQueue = [...buildQueue];
    return { ok: true };
  }

  if (production.kind === "unit") {
    const check = canBuildUnitInCity(state, city, player, production.id);
    if (!check.ok) return check;
  } else {
    const check = canBuildBuildingInCity(state, city, player, production.id);
    if (!check.ok) return check;
  }
  applyProductionChange();
  return { ok: true };
}

export function execSetCityCultureTarget(
  state: GameState,
  playerId: number,
  cityId: number,
  tileIdx: number | null,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  if (tileIdx === null) {
    city.cultureTargetTileIdx = null;
    return { ok: true };
  }
  const expandable = getCultureExpandableTileIndices(state, city);
  if (!expandable.includes(tileIdx)) {
    return { ok: false, reason: `Tile ${tileIdx} is not eligible for cultural expansion` };
  }
  city.cultureTargetTileIdx = tileIdx;
  return { ok: true };
}

export function execSetCityGovernorFocus(
  state: GameState,
  playerId: number,
  cityId: number,
  focus: CityGovernorFocus,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };
  city.governorFocus = focus;
  city.manualWorkers = false;
  assignCityWorkers(state, city);
  return { ok: true };
}

export function execSetCityWorkers(
  state: GameState,
  playerId: number,
  cityId: number,
  tileIndices: readonly number[] | null,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  if (tileIndices === null) {
    city.manualWorkers = false;
    assignCityWorkers(state, city);
    return { ok: true };
  }
  if (tileIndices.length > city.size) return { ok: false, reason: "Too many citizens assigned" };
  const workable = new Set(getWorkableTileIndices(state, city));
  const unique = new Set<number>();
  for (const idx of tileIndices) {
    if (!workable.has(idx) || unique.has(idx)) return { ok: false, reason: `Tile ${idx} is not workable` };
    unique.add(idx);
  }
  city.manualWorkers = true;
  city.workedTileIndices = [...unique];
  reconcileCityCitizens(state, city);
  return { ok: true };
}

export function execSetCitySpecialists(
  state: GameState,
  playerId: number,
  cityId: number,
  specialists: Readonly<CitySpecialists>,
): ActionExecResult {
  const city = state.cities.get(cityId);
  if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

  const { entertainer, taxman, scientist } = specialists;
  if (entertainer < 0 || taxman < 0 || scientist < 0) {
    return { ok: false, reason: "Specialist counts cannot be negative" };
  }
  const totalSpec = entertainer + taxman + scientist;
  if (totalSpec > city.size) return { ok: false, reason: "Too many specialists for city size" };

  city.manualWorkers = true;
  city.specialists = {
    entertainer: Math.floor(entertainer),
    taxman: Math.floor(taxman),
    scientist: Math.floor(scientist),
  };
  while (city.workedTileIndices.length + totalSpec > city.size && city.workedTileIndices.length > 0) {
    city.workedTileIndices.pop();
  }
  // If worked + specialists < city.size, assign available workable tiles first, then entertainers
  if (city.workedTileIndices.length + totalSpec < city.size) {
    const workedSet = new Set(city.workedTileIndices);
    for (const idx of getWorkableTileIndices(state, city)) {
      if (city.workedTileIndices.length + totalSpec >= city.size) break;
      if (!workedSet.has(idx)) {
        city.workedTileIndices.push(idx);
        workedSet.add(idx);
      }
    }
    const stillMissing = city.size - (city.workedTileIndices.length + totalSpec);
    if (stillMissing > 0) {
      city.specialists.entertainer += stillMissing;
    }
  }
  return { ok: true };
}
