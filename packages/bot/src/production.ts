import type { CityGovernorFocus, CityView, PlayerView, ProductionTarget, UnitView } from "@metis/engine";
import {
  BUILDINGS,
  type BuildingId,
  GOVERNMENTS,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  MAX_TRADE_ROUTES_PER_CITY,
  TERRAINS,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import type { ScoredCandidate } from "./decision-trace";
import { type MilitaryRoleDeficit, pickDeficitMilitaryRole } from "./military-deficit";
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
} from "./valuation";

/**
 * Counts how many workable land tiles in our cities still benefit from worker improvements.
 */
export function countUnimprovedWorkedTiles(view: PlayerView, ownCities: readonly CityView[]): number {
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
    if ((posture === "war" || posture === "mobilize") && city.size >= 6) {
      return "production";
    }
    if (city.size >= cap) {
      return view.self.netGoldPerTurn < 5 ? "gold" : "science";
    }
    return city.size < 5 ? "growth" : "balanced";
  }

  if (role === "naval_hub") {
    return city.size <= 4 ? "growth" : posture === "war" || posture === "mobilize" ? "production" : "balanced";
  }

  if (city.size < 5) {
    return "growth";
  }
  if (
    (posture === "war" || posture === "mobilize" || posture === "victory_push") &&
    (city.size >= 6 || city.size >= cap)
  ) {
    return "production";
  }
  if (city.size >= 8 && details.production.kind === "unit") {
    return "production";
  }
  if (city.size >= cap) {
    return view.self.netGoldPerTurn < 5 ? "gold" : "science";
  }
  return "balanced";
}

export interface CityProductionTurnCache {
  readonly unimprovedWorkedTiles: number;
  readonly highLandMap: boolean;
  readonly ownBuiltSmallWonders: ReadonlySet<BuildingId>;
  readonly waterProfileByCity: ReadonlyMap<number, CityWaterProfile>;
  readonly bestUnitCache: Map<string, UnitTypeId | null>;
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
  traceCandidatesOut?: ScoredCandidate[],
  needsReconDiplomat = false,
): ProductionTarget {
  const details = city.ownDetails!;
  const gov = view.self.government;
  const wp = turnCache?.waterProfileByCity.get(city.id) ?? getCityWaterProfile(view, city);
  const unitOpts = {
    isCoastal: wp.hasWater,
    manhattanBuilt: ctx.knownTechs.has("nuclear_fission"),
    nationId: view.self.nationId,
  };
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
    traceCandidatesOut?.push({
      id: bestDefender,
      label: UNIT_TYPES[bestDefender].name,
      score: 100,
      reason: "emergency_garrison",
    });
    return { kind: "unit", id: bestDefender };
  }

  // 2. Frontier city under immediate enemy threat (or early barbarian/animal pressure) builds defender
  if (immediateThreat && garrisonHere.length < 2) {
    traceCandidatesOut?.push({
      id: bestDefender,
      label: UNIT_TYPES[bestDefender].name,
      score: 95,
      reason: "immediate_threat_defense",
    });
    return { kind: "unit", id: bestDefender };
  }
  if (view.turn <= 35 && garrisonHere.length < 2) {
    const earlyPressure = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 6);
    const totalMil = ownUnits.filter((u) => UNIT_TYPES[u.type].attack > 0 && !UNIT_TYPES[u.type].canFoundCity).length;
    if (earlyPressure && totalMil < ownCities.length + 2) {
      traceCandidatesOut?.push({
        id: bestAttacker,
        label: UNIT_TYPES[bestAttacker].name,
        score: 90,
        reason: "early_pressure_defense",
      });
      return { kind: "unit", id: bestAttacker };
    }
  }

  // Compute sustainable empire unit cap so cities don't bankrupt the economy while still allowing real invasion forces
  const govDef = GOVERNMENTS[gov];
  const isGoldUpkeep = govDef.unitUpkeepType === "gold";
  const agg = ctx.personality?.aggression ?? 50;
  const richTreasury = view.self.netGoldPerTurn >= ownCities.length * 2 && view.self.gold >= 150;
  const perCityUnitAllowance = isGoldUpkeep
    ? ctx.posture === "war" || ctx.posture === "mobilize"
      ? govDef.freeUnits + (richTreasury ? 4 : 2.5)
      : govDef.freeUnits + (richTreasury ? 2 : 1)
    : ctx.posture === "war" || ctx.posture === "mobilize"
      ? govDef.freeUnits + (agg >= 65 ? 6 : 4.5)
      : ctx.victoryGoal === "conquest"
        ? govDef.freeUnits + 3.5
        : govDef.freeUnits + 2;
  const maxSustainableUnits = Math.max(10, Math.floor(ownCities.length * perCityUnitAllowance));
  const atUnitCap = ownUnits.length >= maxSustainableUnits;

  // 2a. Martial Law (Military Police) emergency defender when city is in active disorder controllable by MP
  if (
    govDef.martialLawMax > 0 &&
    govDef.martialLawEach > 0 &&
    garrisonHere.length < govDef.martialLawMax &&
    details.summary.inDisorder &&
    !treasuryCrisis &&
    !atUnitCap
  ) {
    const rawUnhappy = details.summary.unhappyCitizens + details.summary.martialLawPacified;
    const mpTarget = Math.min(govDef.martialLawMax, Math.max(1, Math.ceil((rawUnhappy + 1) / govDef.martialLawEach)));
    if (garrisonHere.length < mpTarget) {
      traceCandidatesOut?.push({
        id: bestDefender,
        label: UNIT_TYPES[bestDefender].name,
        score: 92,
        reason: "martial_law_mp",
      });
      return { kind: "unit", id: bestDefender };
    }
  }

  // 2a-bis. If an unescorted Settler is waiting at or just outside this city without a free escort nearby, build an escort
  const waitingSettlerNear = ownUnits.some((u) => {
    if (!UNIT_TYPES[u.type].canFoundCity || u.transportId !== null) return false;
    if (hexDistance(u, city, view.topology) > 2) return false;
    const freeCombatNear = ownUnits.filter(
      (o) =>
        o.id !== u.id &&
        o.transportId === null &&
        isLandClass(UNIT_TYPES[o.type].unitClass) &&
        UNIT_TYPES[o.type].defense >= 1 &&
        UNIT_TYPES[o.type].bombardRate === 0 &&
        !UNIT_TYPES[o.type].canFoundCity &&
        !UNIT_TYPES[o.type].canWorkTiles &&
        hexDistance(o, u, view.topology) <= 3,
    ).length;
    return freeCombatNear <= 1;
  });
  if (waitingSettlerNear && !treasuryCrisis && !atUnitCap) {
    traceCandidatesOut?.push({
      id: bestDefender,
      label: UNIT_TYPES[bestDefender].name,
      score: 88,
      reason: "settler_escort_needed",
    });
    return { kind: "unit", id: bestDefender };
  }

  // 2b. Production commitment inertia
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
      curProdValidForInertia = false;
    }
  }
  if (curProdValidForInertia && details.shieldStock >= Math.max(8, Math.floor(curCost * 0.25))) {
    const label = curProd.kind === "unit" ? UNIT_TYPES[curProd.id].name : BUILDINGS[curProd.id].name;
    traceCandidatesOut?.push({ id: curProd.id, label, score: 85, reason: "commitment_inertia" });
    return curProd;
  }

  // 3. Expansion: Economic & ROI-gated Settlers
  const bestSettler = pickUnitCached("settler");
  const anyCityInDisorder = ownCities.some((c) => c.ownDetails?.summary.inDisorder);
  const buildingMajorWonderHere =
    isTopProdCity && details.production.kind === "building" && BUILDINGS[details.production.id].isSmallWonder;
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
      traceCandidatesOut?.push({
        id: bestSettler,
        label: UNIT_TYPES[bestSettler].name,
        score: 80,
        reason: "expansion_settler",
      });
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
  if (curExplorers === 0 && unknownFraction > 0.5 && ownCities.length <= 3 && !immediateThreat && view.turn >= 4) {
    const expUnit = pickUnitCached("explorer");
    if (expUnit) {
      traceCandidatesOut?.push({ id: expUnit, label: UNIT_TYPES[expUnit].name, score: 75, reason: "early_explorer" });
      return { kind: "unit", id: expUnit };
    }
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
      traceCandidatesOut?.push({
        id: bestWorker,
        label: UNIT_TYPES[bestWorker].name,
        score: 70,
        reason: "worker_need",
      });
      return { kind: "unit", id: bestWorker };
    }
  }

  // 6. Score all legal buildings & wonders dynamically from ruleset stats
  let bestBuilding: BuildingId | null = null;
  let bestBuildingScore = 0;
  const scoredPool: ScoredCandidate[] | null = traceCandidatesOut ? [] : null;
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
    if (scoredPool && s > 0) {
      scoredPool.push({ id: bId, label: BUILDINGS[bId].name, score: s, reason: "building_roi" });
    }
    if (s > bestBuildingScore) {
      bestBuildingScore = s;
      bestBuilding = bId;
    }
  }

  // 7. Score needed military / trade / diplomat unit
  const neededMilRole = pickDeficitMilitaryRole(deficit, role);
  let milScore = 0;
  let milUnit: ProductionTarget | null = null;
  if (neededMilRole && ((!atUnitCap && !treasuryCrisis) || immediateThreat || neededMilRole === "transport")) {
    const uId = pickUnitCached(neededMilRole);
    if (uId) {
      milUnit = { kind: "unit", id: uId };
      const isOffensiveRole =
        neededMilRole === "attacker" ||
        neededMilRole === "raider" ||
        neededMilRole === "siege" ||
        neededMilRole === "air_bomber";
      const urgency =
        ctx.posture === "war"
          ? isOffensiveRole
            ? 54
            : 36
          : ctx.posture === "mobilize"
            ? isOffensiveRole
              ? 48
              : 30
            : role === "frontier"
              ? 28
              : ctx.victoryGoal === "conquest" && isOffensiveRole
                ? 30
                : role === "naval_hub" &&
                    (neededMilRole === "transport" || neededMilRole === "naval_escort" || neededMilRole === "carrier")
                  ? 22
                  : 14;
      const turns = getEffectiveUnitBuildCost(uId, view.self.nationId) / Math.max(1, details.summary.shieldSurplus);
      const isNavalRole =
        neededMilRole === "transport" || neededMilRole === "naval_escort" || neededMilRole === "carrier";
      const milPersonalityMult = isNavalRole
        ? personalityFactor(ctx.personality?.navalAffinity, 0.28)
        : neededMilRole === "air_fighter" || neededMilRole === "air_bomber"
          ? personalityFactor(ctx.personality?.aggression, 0.22)
          : personalityFactor(ctx.personality?.aggression, 0.32);
      milScore = (urgency / Math.max(1, turns) ** 0.35) * milPersonalityMult;
      if (scoredPool) {
        scoredPool.push({
          id: uId,
          label: UNIT_TYPES[uId].name,
          score: milScore,
          reason: `deficit:${neededMilRole}`,
        });
      }
    }
  }

  const flushTrace = () => {
    if (!scoredPool || !traceCandidatesOut) return;
    scoredPool.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    for (let i = 0; i < Math.min(4, scoredPool.length); i++) {
      traceCandidatesOut.push(scoredPool[i]!);
    }
  };

  // 7b. Recon Diplomat / Spy when mobilizing or at war against an uninvestigated city
  if (needsReconDiplomat && role === "core" && !immediateThreat && !atUnitCap && !treasuryCrisis) {
    const dipUnit = pickUnitCached("diplomat");
    if (dipUnit) {
      const dipTurns =
        getEffectiveUnitBuildCost(dipUnit, view.self.nationId) / Math.max(1, details.summary.shieldSurplus);
      const dipScore = 34 / Math.max(1, dipTurns) ** 0.3;
      scoredPool?.push({ id: dipUnit, label: UNIT_TYPES[dipUnit].name, score: dipScore, reason: "war_recon" });
      if (dipScore > milScore && dipScore > bestBuildingScore) {
        flushTrace();
        return { kind: "unit", id: dipUnit };
      }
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
      scoredPool?.push({ id: tradeUnit, label: UNIT_TYPES[tradeUnit].name, score: 25, reason: "trade_route" });
      flushTrace();
      return { kind: "unit", id: tradeUnit };
    }
  }

  // Pick winner between top building/wonder and top military unit
  // Prefer finishing a Barracks (producesVeteranLand) before pumping unvetted offensive waves in high-shield cities
  let effectiveBuildingScore = bestBuildingScore;
  if (
    bestBuilding &&
    BUILDINGS[bestBuilding].producesVeteranLand &&
    milUnit &&
    (neededMilRole === "attacker" || neededMilRole === "raider") &&
    !immediateThreat &&
    details.summary.shieldSurplus >= 4
  ) {
    const bTurns = getEffectiveBuildingBuildCost(bestBuilding, view.self.nationId) / details.summary.shieldSurplus;
    if (bTurns <= 8) {
      effectiveBuildingScore *= 1.35;
    }
  }
  if (bestBuilding && effectiveBuildingScore >= milScore && effectiveBuildingScore >= 7) {
    flushTrace();
    return { kind: "building", id: bestBuilding };
  }
  if (milUnit) {
    flushTrace();
    return milUnit;
  }
  if (bestBuilding && bestBuildingScore > 0) {
    flushTrace();
    return { kind: "building", id: bestBuilding };
  }

  // Fallback: prefer Capitalization when at unit cap, running a deficit, or peaceful without deficit
  if (
    (atUnitCap ||
      treasuryCrisis ||
      view.self.netGoldPerTurn < 0 ||
      (!milUnit && ctx.posture !== "war" && ctx.posture !== "mobilize")) &&
    canBuildBuildingInView(view, city, ctx.knownTechs, "capitalization")
  ) {
    scoredPool?.push({ id: "capitalization", label: BUILDINGS.capitalization.name, score: 5, reason: "fallback_cap" });
    flushTrace();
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
    scoredPool?.push({ id: bestRaider, label: UNIT_TYPES[bestRaider].name, score: 4, reason: "fallback_raider" });
    flushTrace();
    return { kind: "unit", id: bestRaider };
  }
  const bestSiege = pickUnitCached("siege");
  if (bestSiege && curSiege < Math.max(2, Math.floor(landMil.length * 0.18))) {
    scoredPool?.push({ id: bestSiege, label: UNIT_TYPES[bestSiege].name, score: 3, reason: "fallback_siege" });
    flushTrace();
    return { kind: "unit", id: bestSiege };
  }
  scoredPool?.push({ id: bestAttacker, label: UNIT_TYPES[bestAttacker].name, score: 2, reason: "fallback_attacker" });
  flushTrace();
  return { kind: "unit", id: bestAttacker };
}
