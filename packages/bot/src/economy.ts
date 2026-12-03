import type { CityView, OrderDraft, PlayerView, UnitView } from "@metis/engine";
import {
  BUILDINGS,
  GOVERNMENTS,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getRushBuyCost,
  getUnitUpgradeCost,
  getUpgradeTarget,
  hexDistance,
  hexToIndex,
  isLandClass,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import type { CityRole } from "./valuation";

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
  const allTechsResearched = view.self.knownTechs.length >= 87;
  const curTax = view.self.taxRate;
  const gold = view.self.gold;
  const net = view.self.netGoldPerTurn;
  let targetTax = curTax;
  if (allTechsResearched) {
    targetTax = Math.max(40, maxRate - targetLux);
  } else if (gold + net < 0) {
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
