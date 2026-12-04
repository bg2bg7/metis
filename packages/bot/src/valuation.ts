import type { CityView, PlayerView, UnitView } from "@metis/engine";
import {
  BUILDINGS,
  type BuildingDef,
  type BuildingId,
  evaluateSpaceship,
  GOVERNMENT_ORDER,
  GOVERNMENTS,
  type GovernmentId,
  getAvailableTechs,
  getDirectTechPrereqs,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getGranarySavingsPct,
  getMissingPrereqChain,
  getTechBulbCost,
  getTechUnlocks,
  getUnitUpgradeCost,
  getUpgradeTarget,
  hasSmallWonderBit,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  type LeaderPersonality,
  type NationId,
  TECHS,
  type TechId,
  UNIT_TYPES,
  type UnitTypeDef,
  type UnitTypeId,
} from "@metis/shared";

export type UnitRole =
  | "attacker"
  | "defender"
  | "raider"
  | "siege"
  | "explorer"
  | "worker"
  | "settler"
  | "transport"
  | "carrier"
  | "naval_escort"
  | "air_fighter"
  | "air_bomber"
  | "diplomat"
  | "trade";

export type EmpirePosture = "expand" | "develop" | "mobilize" | "war" | "victory_push";

export type CityRole = "core" | "fringe" | "frontier" | "naval_hub";

export type VictoryGoal = "conquest" | "space_race" | "culture" | "allied";

export interface ValuationContext {
  readonly posture: EmpirePosture;
  readonly warIntensity: number; // 0 = peace, 1 = active war, 2+ = multi-front / existential
  readonly hasRemoteOverseasTargets: boolean;
  readonly expansionNeeded: boolean;
  readonly knownTechs: ReadonlySet<TechId>;
  readonly ownWonders: ReadonlySet<BuildingId>;
  /** Optional Leader AI personality scalar profile (Milestone 12). */
  readonly personality?: LeaderPersonality | null;
  /** Optional ruleset/personality-derived endgame victory focus. */
  readonly victoryGoal?: VictoryGoal;
}

/**
 * Converts a 0..100 personality scalar into a bounded multiplier around 1.0.
 * Example: `amplitude = 0.28` maps 0 -> 0.72, 50 -> 1.00, 100 -> 1.28.
 */
export function personalityFactor(stat: number | undefined, amplitude = 0.25): number {
  const s = stat ?? 50;
  return 1 + ((s - 50) / 50) * amplitude;
}

/**
 * Classifies a unit definition into tactical/economic roles strictly from its ruleset stats.
 * Zero hardcoded unit IDs.
 */
export function classifyUnitRoles(def: UnitTypeDef): UnitRole[] {
  if (def.unbuildable) return [];
  const roles: UnitRole[] = [];

  if (def.canFoundCity) roles.push("settler");
  if (def.canWorkTiles && !def.canFoundCity) roles.push("worker");
  if (def.canEstablishTradeRoute) roles.push("trade");
  if (def.isDiplomat || def.isSpy) roles.push("diplomat");

  if (isSeaClass(def.unitClass)) {
    if (def.cargoCapacity > 0 && def.cargoClasses?.some((c) => isLandClass(c))) {
      roles.push("transport");
    }
    if (
      def.cargoCapacity > 0 &&
      (def.cargoClasses?.some(isAirClass) ?? false) &&
      !(def.cargoClasses?.some(isLandClass) ?? false)
    ) {
      roles.push("carrier");
    }
    if (def.attack >= 2 && (def.cargoCapacity === 0 || !def.cargoClasses?.some((c) => isLandClass(c)))) {
      roles.push("naval_escort");
    }
  } else if (isAirClass(def.unitClass)) {
    if (def.isFighter) roles.push("air_fighter");
    if (def.attack >= 4 && !def.isNuclear && !def.isMissile) roles.push("air_bomber");
  } else if (isLandClass(def.unitClass)) {
    if (def.bombardRate > 0) {
      roles.push("siege");
    }
    if (def.attack >= 1 && !def.canFoundCity && !def.canWorkTiles) {
      roles.push("attacker");
      if (def.moveRate >= 4 && def.attack >= 2 && def.bombardRate === 0) {
        roles.push("raider");
      }
    }
    if (def.defense >= 1 && !def.canFoundCity && !def.canWorkTiles && def.bombardRate === 0) {
      roles.push("defender");
    }
    if (
      !def.canFoundCity &&
      !def.canWorkTiles &&
      !def.canEstablishTradeRoute &&
      (def.igTer || def.visionRadius >= 2 || (def.moveRate >= 4 && def.buildCost <= 40) || def.buildCost <= 20)
    ) {
      roles.push("explorer");
    }
  }

  return roles;
}

/**
 * Scores how effective a unit definition is for a given role strictly from ruleset stats.
 */
export function scoreUnitForRole(def: UnitTypeDef, role: UnitRole, nationId?: NationId | null): number {
  const effectiveCost = nationId ? getEffectiveUnitBuildCost(def.id, nationId) : def.buildCost;
  const cost = Math.max(10, effectiveCost);
  const durability = Math.sqrt(Math.max(1, def.hitpoints) * Math.max(1, def.firepower));

  switch (role) {
    case "attacker": {
      if (!isLandClass(def.unitClass) || def.attack <= 0 || def.canFoundCity || def.canWorkTiles) return 0;
      const moveBonus = 1 + Math.min(2, Math.max(0, (def.moveRate - 2) / 2)) * 0.14;
      const wallBonus = def.igWall ? 1.2 : 1.0;
      const marineBonus = def.marines ? 1.06 : 1.0;
      const capturePenalty = def.noCityCapture ? 0.55 : 1.0;
      const siegePenalty = def.bombardRate > 0 ? 0.65 : 1.0;
      const popPenalty = def.popCost > 0 ? 0.8 : 1.0;
      return (
        ((def.attack * durability * moveBonus * wallBonus * marineBonus * capturePenalty * siegePenalty * popPenalty) /
          cost ** 0.35) *
        (1 + def.defense * 0.04)
      );
    }
    case "defender": {
      if (!isLandClass(def.unitClass) || def.defense <= 0 || def.canFoundCity || def.canWorkTiles) return 0;
      const pikeBonus = def.isPikemen ? 1.08 : 1.0;
      const bombardPenalty = def.bombardRate > 0 ? 0.45 : 1.0;
      const popPenalty = def.popCost > 0 ? 0.8 : 1.0;
      return (
        ((def.defense * durability * pikeBonus * bombardPenalty * popPenalty) / cost ** 0.38) * (1 + def.attack * 0.03)
      );
    }
    case "raider": {
      if (!isLandClass(def.unitClass) || def.attack < 2 || def.moveRate < 4 || def.bombardRate > 0) return 0;
      return (def.attack * durability * def.moveRate ** 0.85) / cost ** 0.35;
    }
    case "siege": {
      if (!isLandClass(def.unitClass) || def.bombardRate <= 0) return 0;
      const wallBonus = def.igWall ? 1.25 : 1.0;
      return (def.attack * def.bombardRate * Math.sqrt(Math.max(1, def.firepower)) * wallBonus) / cost ** 0.32;
    }
    case "explorer": {
      if (!isLandClass(def.unitClass) || def.canFoundCity || def.canWorkTiles || def.canEstablishTradeRoute) return 0;
      const igTerBonus = def.igTer ? 1.9 : 1.0;
      const embBonus = def.canEstablishEmbassy ? 1.2 : 1.0;
      const combatFloor = def.attack > 0 || def.defense > 0 ? 1.0 + Math.min(0.35, def.defense * 0.08) : 0.9;
      return (
        (Math.max(1, def.moveRate) * Math.max(1, def.visionRadius) * igTerBonus * embBonus * combatFloor) / cost ** 0.55
      );
    }
    case "worker": {
      if (!def.canWorkTiles || def.canFoundCity) return 0;
      const speed = def.workSpeedMultiplier ?? 1;
      const transformBonus = def.canTransformTerrain ? 1.35 : 1.0;
      const popPenalty = def.popCost > 0 ? 0.1 : 1.0;
      return (speed * def.moveRate * transformBonus * popPenalty * 20) / cost ** 0.35;
    }
    case "settler": {
      if (!def.canFoundCity) return 0;
      return (def.moveRate * 25) / (cost ** 0.35 * (1 + def.popCost * 0.15));
    }
    case "transport": {
      if (!isSeaClass(def.unitClass) || def.cargoCapacity <= 0) return 0;
      if (!def.cargoClasses?.some((c) => isLandClass(c))) return 0;
      const triremePenalty = def.unitClass === "trireme" ? 0.65 : 1.0;
      return (def.cargoCapacity * def.moveRate * durability * triremePenalty) / cost ** 0.3;
    }
    case "carrier": {
      if (!isSeaClass(def.unitClass) || def.cargoCapacity <= 0) return 0;
      if (!(def.cargoClasses?.some(isAirClass) ?? false)) return 0;
      if (def.cargoClasses?.some(isLandClass) ?? false) return 0;
      return (def.cargoCapacity * def.moveRate * durability) / cost ** 0.3;
    }
    case "naval_escort": {
      if (!isSeaClass(def.unitClass) || def.attack <= 0) return 0;
      if (def.cargoCapacity > 0 && def.cargoClasses?.some((c) => isLandClass(c))) return 0;
      const antiSubBonus = def.isAntiSub ? 1.12 : 1.0;
      const aegisBonus = def.isAegis ? 1.12 : 1.0;
      return (
        ((def.attack + def.defense * 0.6) * durability * Math.sqrt(def.moveRate) * antiSubBonus * aegisBonus) /
        cost ** 0.32
      );
    }
    case "air_fighter": {
      if (!isAirClass(def.unitClass) || !def.isFighter) return 0;
      return (def.attack * durability * def.moveRate) / cost ** 0.3;
    }
    case "air_bomber": {
      if (!isAirClass(def.unitClass) || def.isNuclear || def.isMissile || def.attack < 4) return 0;
      return (def.attack * durability * Math.sqrt(def.moveRate) * Math.max(1, def.fuel)) / cost ** 0.3;
    }
    case "diplomat": {
      if (!def.isDiplomat && !def.isSpy) return 0;
      const spyBonus = def.isSpy ? 1.8 : 1.0;
      return (def.moveRate * spyBonus * 15) / cost ** 0.35;
    }
    case "trade": {
      if (!def.canEstablishTradeRoute) return 0;
      return (def.moveRate * 20) / cost ** 0.35;
    }
  }
}

export function isUnitBuildable(
  id: UnitTypeId,
  known: ReadonlySet<TechId>,
  government: GovernmentId,
  opts?: { isCoastal?: boolean; manhattanBuilt?: boolean },
): boolean {
  const def = UNIT_TYPES[id];
  if (def.unbuildable) return false;
  if (def.techReq && !known.has(def.techReq)) return false;
  if (def.govReq && government !== def.govReq) return false;
  if (def.isNuclear && !opts?.manhattanBuilt) return false;
  if (isSeaClass(def.unitClass) && opts?.isCoastal === false) return false;
  if (def.obsoleteBy) {
    const obs = UNIT_TYPES[def.obsoleteBy];
    if (!obs.unbuildable && (!obs.techReq || known.has(obs.techReq)) && (!obs.govReq || government === obs.govReq)) {
      return false;
    }
  }
  return true;
}

export function pickBestUnitForRole(
  role: UnitRole,
  known: ReadonlySet<TechId>,
  government: GovernmentId,
  opts?: { isCoastal?: boolean; manhattanBuilt?: boolean; nationId?: NationId | null },
): UnitTypeId | null {
  let bestId: UnitTypeId | null = null;
  let bestScore = 0;
  const allIds = Object.keys(UNIT_TYPES) as UnitTypeId[];
  for (const id of allIds) {
    if (!isUnitBuildable(id, known, government, opts)) continue;
    const score = scoreUnitForRole(UNIT_TYPES[id], role, opts?.nationId);
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

export interface CityWaterProfile {
  readonly hasWater: boolean;
  readonly hasOcean: boolean;
  readonly hasRiver: boolean;
  readonly hasLake: boolean;
}

export function getCityWaterProfile(view: PlayerView, city: CityView): CityWaterProfile {
  let hasWater = false;
  let hasOcean = false;
  let hasRiver = false;
  let hasLake = false;
  const centerTile = view.tiles[hexToIndex(city, view.topology)];
  if (centerTile?.extras?.includes("river")) hasRiver = true;

  for (const n of hexNeighbors(city, view.topology)) {
    const t = view.tiles[hexToIndex(n, view.topology)];
    if (!t?.terrain) continue;
    if (t.extras?.includes("river")) hasRiver = true;
    if (t.terrain === "lake") {
      hasWater = true;
      hasLake = true;
    } else if (t.terrain === "ocean" || t.terrain === "deep_ocean") {
      hasWater = true;
      hasOcean = true;
    }
  }
  return { hasWater, hasOcean, hasRiver, hasLake };
}

export function canBuildBuildingInView(
  view: PlayerView,
  city: CityView,
  known: ReadonlySet<TechId>,
  bId: BuildingId,
  waterProfile?: CityWaterProfile,
  ownBuiltSmallWonders?: ReadonlySet<BuildingId>,
  inProgressSmallWonders?: ReadonlySet<BuildingId>,
): boolean {
  const def = BUILDINGS[bId];
  const ownBldgs = city.ownDetails?.buildings ?? [];
  if (!def.isCapitalization && !def.isSpacePart && ownBldgs.includes(bId)) return false;
  if (def.techReq && !known.has(def.techReq)) return false;
  if (def.obsoleteBy && !def.isSmallWonder && known.has(def.obsoleteBy)) return false;
  if (def.buildingReq && !ownBldgs.includes(def.buildingReq)) return false;
  if (def.requiredBuildings && !def.requiredBuildings.every((r) => ownBldgs.includes(r))) return false;
  if (def.isSmallWonder) {
    if (bId !== "palace") {
      if (hasSmallWonderBit(view.self.smallWonderMask, bId)) return false;
      if (ownBuiltSmallWonders?.has(bId)) return false;
    }
    if (inProgressSmallWonders?.has(bId)) return false;
  }
  if (def.minCitySize && city.size < def.minCitySize) return false;
  if (def.isSpacePart && !known.has("space_flight")) return false;

  if (
    def.requiresAdjacentOcean ||
    def.requiresAdjacentRiver ||
    def.requiresAdjacentLake ||
    def.forbidsAdjacentRiverOrLake
  ) {
    const wp = waterProfile ?? getCityWaterProfile(view, city);
    if (def.requiresAdjacentOcean && !wp.hasOcean) return false;
    if (def.requiresAdjacentRiver && !wp.hasRiver) return false;
    if (def.requiresAdjacentLake && !wp.hasLake) return false;
    if (def.forbidsAdjacentRiverOrLake && (wp.hasRiver || wp.hasLake)) return false;
  }

  return true;
}

/**
 * Estimates the current city size cap strictly from owned buildings' `sizeCapUnlock` metadata.
 */
export function getCitySizeCapFromBuildings(buildings: readonly BuildingId[]): number {
  let cap = 8;
  for (const bId of buildings) {
    const unlock = BUILDINGS[bId].sizeCapUnlock;
    if (unlock === 8) cap = Math.max(cap, 12);
    if (unlock === 12) cap = 999;
  }
  return cap;
}

/**
 * Dynamically scores a building or wonder for a specific city based on `BuildingDef` fields,
 * the city's actual economy summary, city role, and empire posture.
 * Returns a utility score (higher is better; <= 0 means don't build).
 */
export function scoreBuildingForCity(
  bId: BuildingId,
  view: PlayerView,
  city: CityView,
  ownCities: readonly CityView[],
  role: CityRole,
  ctx: ValuationContext,
  isTopProdCity: boolean,
  alreadyPlannedWonders: ReadonlySet<BuildingId>,
  waterProfile?: CityWaterProfile,
  ownBuiltSmallWonders?: ReadonlySet<BuildingId>,
): number {
  const details = city.ownDetails;
  if (!details) return 0;
  const def: BuildingDef = BUILDINGS[bId];
  if (
    !canBuildBuildingInView(view, city, ctx.knownTechs, bId, waterProfile, ownBuiltSmallWonders, alreadyPlannedWonders)
  )
    return 0;
  if (def.isCapitalization) {
    // ROI of converting shields directly to gold (1:1) scales with shield surplus & treasury deficit
    const goldPerTurn = Math.max(1, details.summary.shieldSurplus);
    if (view.self.netGoldPerTurn < 0) {
      const crisisBoost = view.self.gold < 40 ? 1.1 : 0.85;
      return Math.min(32, 8 + goldPerTurn * crisisBoost);
    }
    if (view.self.gold < 80) {
      return Math.min(16, 4 + goldPerTurn * 0.45);
    }
    return Math.min(9, 2 + goldPerTurn * 0.25);
  }

  const sum = details.summary;
  const ownBldgs = new Set(details.buildings);
  const shieldRate = Math.max(1, sum.shieldSurplus);
  const effectiveCost = getEffectiveBuildingBuildCost(bId, view.self.nationId);
  const remainingShields =
    details.production.kind === "building" && details.production.id === bId
      ? Math.max(1, effectiveCost - details.shieldStock)
      : effectiveCost;
  const turnsToBuild = remainingShields / shieldRate;
  const gov = GOVERNMENTS[view.self.government];
  const effectiveUpkeep =
    (gov.happinessToGold && def.contentCitizens > 0) || def.upkeep <= gov.buildingUpkeepFreeUpTo ? 0 : def.upkeep;

  // Space Race parts: top priority when Apollo Program is built and spaceship isn't launched
  if (def.isSpacePart) {
    if (view.self.spaceship.launched) return 0;
    const ss = view.self.spaceship;
    const evalSs = evaluateSpaceship(ss);
    if (def.isSpacePart === "structural" && ss.structurals < Math.max(7, evalSs.requiredStructurals)) {
      const urgent = ss.structurals < evalSs.requiredStructurals ? 420 : 320;
      return urgent / turnsToBuild ** 0.35;
    }
    if (def.isSpacePart === "module" && (ss.habitation < 1 || ss.lifeSupport < 1 || ss.solarPanel < 1)) {
      return 450 / turnsToBuild ** 0.35;
    }
    if (def.isSpacePart === "component" && (ss.propulsion < 2 || ss.fuel < 2)) {
      return 380 / turnsToBuild ** 0.35;
    }
    return 0;
  }

  // Small Wonders: evaluated dynamically from BuildingDef ruleset mechanics (zero hardcoded wonder lists)
  if (def.isSmallWonder) {
    // Don't relocate Palace unless we don't have one
    if (bId === "palace" && hasSmallWonderBit(view.self.smallWonderMask, "palace")) return 0;
    if (alreadyPlannedWonders.has(bId)) return 0;
    if (sum.inDisorder || sum.shieldSurplus < 3) return 0;

    // Border defense wonders (Citadel) and second-capital wonders (Forbidden Palace) may be built on frontier/fringe
    const allowOuterPlacement = Boolean(def.isSecondCapital || def.landDefenseBonusPct > 0);
    if (!allowOuterPlacement && (role === "fringe" || role === "frontier")) return 0;
    const canTakeWonder =
      isTopProdCity ||
      allowOuterPlacement ||
      (role === "core" && sum.shieldSurplus >= 5 && alreadyPlannedWonders.size < 2);
    if (!canTakeWonder) return 0;

    const isContinuing = details.production.kind === "building" && details.production.id === bId;
    if (!isContinuing && turnsToBuild > 42) return 0;
    if (ctx.warIntensity >= 2 && !isContinuing && def.landDefenseBonusPct === 0 && !def.militaryShieldBonusPct) {
      return 0;
    }

    const p = ctx.personality;
    const expFactor = personalityFactor(p?.expansion, 0.22);
    const infraFactor = personalityFactor(p?.infrastructure, 0.22);
    const sciFactor = personalityFactor(p?.science, 0.25) * (ctx.victoryGoal === "space_race" ? 1.2 : 1.0);
    const aggFactor = personalityFactor(p?.aggression, 0.25) * (ctx.victoryGoal === "conquest" ? 1.15 : 1.0);
    const cultWeight = ctx.victoryGoal === "culture" ? 7.5 : 3.8;

    let wonderValue = def.culturePerTurn * cultWeight;

    // 1. Empire growth retention (Pyramids: +25% food retained on growth, capped at 75%)
    if (def.growthRetentionBonusPct && def.growthRetentionBonusPct > 0) {
      let growthGain = 0;
      for (const c of ownCities) {
        const d = c.ownDetails;
        if (!d) continue;
        const cap = getCitySizeCapFromBuildings(d.buildings);
        if (c.size < cap && d.summary.foodSurplus >= 0) {
          const basePct = getGranarySavingsPct(c.size, d.buildings.includes("granary"), 0);
          const boostedPct = getGranarySavingsPct(c.size, d.buildings.includes("granary"), def.growthRetentionBonusPct);
          const deltaPct = Math.max(0, boostedPct - basePct);
          const surplusFactor = d.summary.foodSurplus > 0 ? 12 + Math.min(8, d.summary.foodSurplus * 2) : 6;
          growthGain += (deltaPct / 25) * surplusFactor;
        }
      }
      wonderValue += growthGain * expFactor;
    }

    // 2. City tile trade bonus (Colossus: +1 Trade on worked tiles with >= 1 Trade)
    if (def.tradeTileBonus && def.tradeTileBonus > 0) {
      let tradeTiles = 1; // city center typically has trade
      for (const tIdx of details.workedTileIndices) {
        const t = view.tiles[tIdx];
        if (!t?.terrain) continue;
        const hasRoad = t.extras?.includes("road") || t.extras?.includes("railroad") || t.extras?.includes("maglev");
        const hasRiver = t.extras?.includes("river");
        const isWater = t.terrain === "ocean" || t.terrain === "deep_ocean" || t.terrain === "lake";
        if (hasRoad || hasRiver || isWater || t.resource) tradeTiles++;
      }
      wonderValue += tradeTiles * def.tradeTileBonus * 11 * infraFactor;
    }

    // 3. Worker road/fort speed + home city road trade bonus (Appian Way)
    if (def.roadFortBuildSpeedMult && def.roadFortBuildSpeedMult > 1) {
      const workerCount = view.units.filter(
        (u) => u.ownerId === view.self.id && UNIT_TYPES[u.type].canWorkTiles,
      ).length;
      wonderValue += (Math.max(1, workerCount) * 14 + ownCities.length * 6) * infraFactor;
    }
    if (def.homeRoadTradeBonus && def.homeRoadTradeBonus > 0) {
      let roadedTiles = 1; // city center always has road
      for (const tIdx of details.workedTileIndices) {
        const t = view.tiles[tIdx];
        if (t?.extras?.includes("road") || t?.extras?.includes("railroad") || t?.extras?.includes("maglev")) {
          roadedTiles++;
        }
      }
      wonderValue += roadedTiles * def.homeRoadTradeBonus * 10 * infraFactor;
    }

    // 4. City military shield bonus + veteran bonus (Heroic Epic)
    if (def.militaryShieldBonusPct && def.militaryShieldBonusPct > 0) {
      const milShare = ctx.warIntensity > 0 ? 0.8 : 0.45;
      wonderValue += Math.max(4, sum.shieldOutput) * (def.militaryShieldBonusPct / 100) * 14 * milShare * aggFactor;
    }
    if (def.militaryVeteranBonus && def.militaryVeteranBonus > 0) {
      wonderValue += def.militaryVeteranBonus * (ctx.warIntensity > 0 ? 44 : 26) * aggFactor;
    }

    // 5. Second capital for distance-based corruption/waste (Forbidden Palace)
    if (def.isSecondCapital && ownCities.length >= 3) {
      const palaceCity = ownCities.find((c) => c.ownDetails?.buildings.includes("palace"));
      if (palaceCity && palaceCity.id !== city.id) {
        let savedCorruption = 0;
        let savedWaste = 0;
        for (const c of ownCities) {
          const d = c.ownDetails;
          if (!d) continue;
          const oldDist = hexDistance(c, palaceCity, view.topology);
          const newDist = Math.min(oldDist, hexDistance(c, city, view.topology));
          if (oldDist > 0 && newDist < oldDist) {
            const frac = (oldDist - newDist) / oldDist;
            savedCorruption += d.summary.corruptionTrade * frac;
            savedWaste += d.summary.wasteShields * frac;
          }
        }
        wonderValue += (savedCorruption * 10 + savedWaste * 13) * infraFactor;
      }
    }

    // 6. City Science multiplier (Copernicus' Observatory: +100% base Science)
    if (def.scienceBonusPct > 0) {
      const sciBase = Math.max(4, sum.scienceOutput);
      wonderValue += sciBase * (def.scienceBonusPct / 100) * 11 * sciFactor;
    }

    // 7. City Shield multiplier (Ironworks: +100% base Shields)
    if (def.shieldBonusPct && def.shieldBonusPct > 0) {
      wonderValue += Math.max(4, sum.shieldOutput) * (def.shieldBonusPct / 100) * 13 * infraFactor;
    }

    // 8. City defense + bombard/sabotage immunity (Citadel of Aleppo)
    if (def.landDefenseBonusPct > 0) {
      const borderMult = role === "frontier" ? 2.2 : ctx.warIntensity > 0 ? 1.4 : 0.45;
      const bombardVal = def.bombardImmune ? 28 : 0;
      wonderValue += ((def.landDefenseBonusPct / 100) * 24 + bombardVal) * borderMult * aggFactor;
    }

    // 9. Empire-wide Trade bonus + border vision (Marco Polo's Embassy)
    if (def.empireTradeBonusPct && def.empireTradeBonusPct > 0) {
      let totalTrade = 0;
      for (const c of ownCities) {
        totalTrade += c.ownDetails?.summary.tradeOutput ?? 0;
      }
      wonderValue += totalTrade * (def.empireTradeBonusPct / 100) * 8.5 * infraFactor;
    }
    if (def.borderCityVisionBonus && def.borderCityVisionBonus > 0) {
      wonderValue += Math.min(ownCities.length, 6) * def.borderCityVisionBonus * (ctx.warIntensity > 0 ? 7 : 4);
    }

    // 10. Empire-wide building upkeep discount (Adam Smith's Trading Co.)
    if (def.buildingUpkeepDiscount && def.buildingUpkeepDiscount > 0) {
      let savedGold = 0;
      for (const c of ownCities) {
        for (const cbId of c.ownDetails?.buildings ?? []) {
          const u = BUILDINGS[cbId].upkeep;
          if (u > 0) savedGold += Math.min(u, def.buildingUpkeepDiscount);
        }
      }
      wonderValue += savedGold * 14 * infraFactor;
    }

    // 11. Empire-wide military veteran + unit upgrade discount (Military Academy)
    if (def.empireMilitaryVeteranBonus && def.empireMilitaryVeteranBonus > 0) {
      wonderValue += ownCities.length * def.empireMilitaryVeteranBonus * (ctx.warIntensity > 0 ? 16 : 9) * aggFactor;
    }
    if (def.unitUpgradeDiscountPct && def.unitUpgradeDiscountPct > 0) {
      let upgradeBacklogGold = 0;
      const hasInv = ctx.knownTechs.has("invention");
      for (const u of view.units) {
        if (u.ownerId !== view.self.id) continue;
        const target = getUpgradeTarget(u.type, ctx.knownTechs);
        if (target) {
          upgradeBacklogGold += getUnitUpgradeCost(u.type, target, hasInv);
        }
      }
      wonderValue += upgradeBacklogGold * (def.unitUpgradeDiscountPct / 100) * 0.22 * aggFactor;
    }

    // 12. Espionage & intel (Intelligence Agency)
    if (def.counterEspionageBonusPct || def.revealsEnemyIntel || def.spyVeteranBonus) {
      const contactedRivals = view.diplomacy.filter((d) => d.state !== "no_contact").length;
      const intelScale = Math.max(1, contactedRivals) * (ctx.warIntensity > 0 ? 1.35 : 0.9);
      wonderValue += (24 + intelScale * 18) * personalityFactor(p?.science, 0.2);
    }

    if (wonderValue <= 2) return 0;
    if (isContinuing) wonderValue *= 1.45;
    wonderValue *= personalityFactor(p?.wonderAffinity, 0.35);
    const warMult =
      ctx.posture === "war" &&
      def.landDefenseBonusPct === 0 &&
      !def.militaryShieldBonusPct &&
      !def.empireMilitaryVeteranBonus
        ? 0.65
        : 1.0;
    return (wonderValue / Math.max(3, turnsToBuild) ** 0.55) * warMult;
  }

  // Standard city improvements: compute direct economic/military value from BuildingDef fields
  const p = ctx.personality;
  const expFactor = personalityFactor(p?.expansion, 0.22);
  const infraFactor = personalityFactor(p?.infrastructure, 0.22);
  const sciFactor = personalityFactor(p?.science, 0.25) * (ctx.victoryGoal === "space_race" ? 1.22 : 1.0);
  const aggFactor = personalityFactor(p?.aggression, 0.25) * (ctx.victoryGoal === "conquest" ? 1.15 : 1.0);
  const navalFactor = personalityFactor(p?.navalAffinity, 0.3);
  let value = 0;

  // 1. Growth cap unlock (Aqueduct / Sewer) — start building before hitting the cap!
  const curCap = getCitySizeCapFromBuildings(details.buildings);
  if (def.sizeCapUnlock && curCap <= def.sizeCapUnlock) {
    if (city.size >= curCap - 2 && sum.foodSurplus > 0) {
      value += 84 * expFactor;
    } else if (city.size >= curCap - 3 && sum.foodSurplus > 0) {
      value += 38 * expFactor;
    }
  }

  // 2. Food retention (Granary): extra civ2civ3 Growth_Food % over the free small-city baseline
  if (def.growthFoodPct > 0 && city.size < curCap && sum.foodSurplus > 0) {
    const gainPct = getGranarySavingsPct(city.size, true) - getGranarySavingsPct(city.size, false);
    const growthNeed = role === "fringe" || ctx.posture === "expand" ? 1.35 : 1.05;
    value += sum.foodSurplus * (gainPct / 100) * 34 * growthNeed * expFactor;
  }

  // 2b. Food waste reduction (Granary / Courthouse): share of remaining food waste recovered
  if (def.foodWasteReductionPct > 0 && sum.wasteFood > 0) {
    let curRed = 50;
    for (const b of details.buildings) curRed += BUILDINGS[b].foodWasteReductionPct;
    const remaining = Math.max(1, 100 - Math.min(99, curRed));
    value += sum.wasteFood * Math.min(1, def.foodWasteReductionPct / remaining) * 34 * expFactor;
  }

  // 3. Shield multipliers & power plants
  if (def.shieldBonusPct && def.shieldBonusPct > 0) {
    const hasPowerPlant = details.buildings.some((b) => BUILDINGS[b].powerPlantTier !== undefined);
    if (def.powerPlantTier && hasPowerPlant) return 0;
    const netShieldGain = Math.max(2, sum.shieldOutput - sum.wasteShields) * (def.shieldBonusPct / 100);
    const warShieldBoost = ctx.posture === "war" || ctx.posture === "mobilize" ? 1.15 : 1.0;
    value += netShieldGain * 11.5 * infraFactor * warShieldBoost;
  }

  // 4. Science / Gold / Luxury multipliers (scaled by actual + projected city trade potential over building lifetime)
  const projectedTrade = Math.max(sum.netTrade, Math.round(city.size * 1.65));
  const sizeMaturity = Math.min(1, city.size / 3);
  if (def.scienceBonusPct > 0) {
    const sciShare = Math.max(0.55, view.self.scienceRate / 100);
    const effectiveSci = Math.max(sum.scienceOutput, projectedTrade * sciShare);
    const gain = effectiveSci * (def.scienceBonusPct / 100);
    const roleWeight = role === "core" ? 13.5 : role === "naval_hub" ? 10.5 : 8.5;
    value += (12 * sizeMaturity + gain * roleWeight) * sciFactor;
  }
  if (def.goldBonusPct > 0) {
    const taxShare = Math.max(0.25, view.self.taxRate / 100);
    const effectiveGold = Math.max(sum.goldOutput, projectedTrade * taxShare);
    const gain = effectiveGold * (def.goldBonusPct / 100);
    value += (6 * sizeMaturity + gain * (view.self.netGoldPerTurn < 12 ? 10.5 : 7.5)) * infraFactor;
  }
  // Auto-Governor hides unhappiness by converting workers into Entertainers; each non-celebrating
  // Entertainer costs a full worked tile and represents ~2 steps of hidden unhappiness.
  const forcedEntertainers = sum.celebrating ? 0 : details.specialists.entertainer;
  const effectiveUnhappy = sum.unhappyCitizens + forcedEntertainers * 2;

  if (def.luxuryBonusPct > 0) {
    const luxShare = Math.max(view.self.luxuryRate / 100, effectiveUnhappy > 0 ? 0.15 : 0);
    const gain = Math.max(sum.luxuryOutput, projectedTrade * luxShare) * (def.luxuryBonusPct / 100);
    value += gain * (effectiveUnhappy > 0 || sum.inDisorder ? 8.5 : 4.0);
  }

  // 5. Happiness & War Weariness (account for Mysticism/Theology/Temple of Artemis bonuses & forced Entertainers)
  if (def.contentCitizens > 0) {
    let effectiveContent = def.contentCitizens;
    if (bId === "temple" && ctx.knownTechs.has("mysticism") && !gov.cancelsMysticism) {
      effectiveContent += 1;
    }
    if (bId === "cathedral" && ctx.knownTechs.has("theology")) {
      effectiveContent += 1;
    }
    const growthHeadroom = sum.foodSurplus > 0 && city.size >= 4 ? 2 : 0;
    const usefulContent = Math.min(effectiveContent, Math.max(1, effectiveUnhappy + growthHeadroom));
    const unhappyPressure = sum.inDisorder
      ? 3.2
      : forcedEntertainers >= 2
        ? 3.0
        : forcedEntertainers === 1 || sum.unhappyCitizens > 0
          ? 2.4
          : city.size >= 4
            ? 1.15
            : 0.35;
    value += usefulContent * 20 * unhappyPressure;
  }
  if (def.warWearinessReduction && def.warWearinessReduction > 0 && sum.warWearinessUnhappy > 0) {
    value += sum.warWearinessUnhappy * 18;
  }

  // 6. Waste & Corruption reduction (Courthouse / Palace)
  if (def.wasteReductionPct > 0 && sum.wasteShields > 0) {
    value += sum.wasteShields * (def.wasteReductionPct / 100) * 11 * infraFactor;
  }
  if (def.corruptionReductionPct > 0 && sum.corruptionTrade > 0) {
    value += sum.corruptionTrade * (def.corruptionReductionPct / 100) * 8 * infraFactor;
  }

  // 7. Military veteran training (derived from VETERAN_MULTIPLIERS[1] = 1.5x combat power & city shield output)
  if (def.producesVeteranLand) {
    const hasVetLand = details.buildings.some((b) => BUILDINGS[b].producesVeteranLand);
    if (hasVetLand) return 0;
    const shieldScale = Math.min(1.65, Math.max(0.75, sum.shieldSurplus / 4));
    const earlyExpandDamp = ownCities.length < 3 && ctx.posture === "expand" ? 0.65 : 1.0;
    const milWeight =
      role === "frontier" || ctx.posture === "war" || ctx.posture === "mobilize" ? 42 : role === "core" ? 30 : 12;
    value += milWeight * shieldScale * earlyExpandDamp * aggFactor;
  }
  if (def.producesVeteranSea && role === "naval_hub") {
    value += 22 * navalFactor;
  }
  if (def.producesVeteranAir && role === "core" && ctx.warIntensity > 0) {
    value += 16 * aggFactor;
  }

  // 8. City Defense (City Walls, Coastal Defense, SAM, SDI)
  if (def.landDefenseBonusPct > 0) {
    const defWeight = role === "frontier" ? 30 : ctx.warIntensity > 0 ? 16 : 3;
    value += (def.landDefenseBonusPct / 100) * defWeight * aggFactor;
  }
  if (def.seaDefenseBonusPct && def.seaDefenseBonusPct > 0 && role === "naval_hub" && ctx.warIntensity > 0) {
    value += 14 * navalFactor;
  }
  if (def.sdiDefensePct && def.sdiDefensePct > 0 && ctx.knownTechs.has("laser")) {
    value += role === "core" ? 42 : 20;
  }

  // 9. Special tile yield bonuses (Harbor, Offshore Platform, Supermarket, Super Highways)
  if (def.oceanFoodBonus && def.oceanFoodBonus > 0) {
    value += 16 * navalFactor;
  }
  if (def.oceanShieldBonus && def.oceanShieldBonus > 0) {
    value += 20 * navalFactor;
  }
  if (def.farmlandFoodPct && def.farmlandFoodPct > 0 && city.size >= 5) {
    value += 22;
  }
  if (def.roadTradeBonusPct && def.roadTradeBonusPct > 0) {
    value += sum.netTrade * 1.4;
  }

  // 10. Pollution mitigation
  if (def.pollutionPopPct && def.pollutionPopPct < 0 && sum.pollution > 5) {
    value += sum.pollution * 1.6;
  }
  if (def.pollutionProdPct && def.pollutionProdPct < 0 && sum.pollution > 5) {
    value += sum.pollution * 1.6;
  }

  // 11. Culture
  if (def.culturePerTurn > 0) {
    const cultMult = ctx.victoryGoal === "culture" ? 5.0 : ctx.posture === "victory_push" ? 4.5 : 1.8;
    value += def.culturePerTurn * cultMult;
  }

  // Penalize upkeep when treasury is tight, but don't crush gold-generating or high-value infra
  const upkeepMult = view.self.netGoldPerTurn < 0 && view.self.gold < 50 ? 6.0 : 3.5;
  const upkeepPenalty = effectiveUpkeep * (def.goldBonusPct > 0 ? upkeepMult * 0.5 : upkeepMult);
  const netValue = value - upkeepPenalty;
  if (netValue <= 4) return 0;

  // Slightly favor continuing an already started building
  const continueBonus = details.production.kind === "building" && details.production.id === bId ? 1.25 : 1.0;

  // Avoid building 30-turn infrastructure in tiny fringe cities
  if (turnsToBuild > 28 && !ownBldgs.has(bId) && continueBonus === 1.0) return 0;

  return (netValue / Math.max(2, turnsToBuild) ** 0.55) * continueBonus;
}

/**
 * Simulates the empire-wide utility of a candidate government strictly from `GOVERNMENTS[govId]`
 * ruleset fields applied to the player's actual cities and units.
 */
export function scoreGovernmentForEmpire(
  govId: Exclude<GovernmentId, "anarchy">,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  warIntensity: number,
  personality?: LeaderPersonality | null,
): number {
  const g = GOVERNMENTS[govId];
  const cityCount = Math.max(1, ownCities.length);
  const totalPop = ownCities.reduce((acc, c) => acc + c.size, 0);
  const avgSize = totalPop / cityCount;
  const milUnits = ownUnits.filter((u) => UNIT_TYPES[u.type].attack > 0).length;

  // 1. Tile output penalty vs trade bonus (+1 trade/tile roughly doubles empire science & gold, amplified by science/gold buildings)
  const hasRailroad = view.self.knownTechs.includes("railroad");
  const penaltyActive = g.outputPenaltyThreshold !== null && !hasRailroad;
  const outputPenaltyCost = penaltyActive ? totalPop * (g.outputPenaltyThreshold! <= 2 ? 3.2 : 1.4) : 0;
  let avgSciMult = 1.0;
  if (ownCities.length > 0) {
    let sumMult = 0;
    for (const c of ownCities) {
      let m = 1.0;
      for (const bId of c.ownDetails?.buildings ?? []) {
        m += (BUILDINGS[bId].scienceBonusPct + BUILDINGS[bId].goldBonusPct) / 200;
      }
      sumMult += m;
    }
    avgSciMult = sumMult / ownCities.length;
  }
  // 1. Tile trade bonus & celebration trade bonus (scaled to realistic ~62% trade-bearing worked tiles)
  const tradeBearingPop = totalPop * 0.65;
  const tradeWeightPerPop = warIntensity >= 2 ? 3.8 : warIntensity === 1 ? 4.8 : 6.2;
  const celebrateFrac =
    g.celebrateTradeBonus && avgSize >= 3 ? (g.tileTradeBonus > 0 ? 0.2 : g.bonusLuxuryPerCity >= 3 ? 0.72 : 0.32) : 0;
  const tradeBonusGain = (g.tileTradeBonus + celebrateFrac) * tradeBearingPop * tradeWeightPerPop * avgSciMult;

  // 2. Corruption & Waste across empire cities
  const capital = ownCities.find((c) => c.ownDetails?.buildings.includes("palace")) ?? ownCities[0];
  let avgDist = 0;
  if (capital && ownCities.length > 1) {
    for (const c of ownCities) {
      avgDist += hexDistance(c, capital, view.topology);
    }
    avgDist /= ownCities.length;
  }
  const hasCorp = view.self.knownTechs.includes("the_corporation");
  const hasTrade = view.self.knownTechs.includes("trade");
  const hasTheology = view.self.knownTechs.includes("theology");
  const corrPct = Math.min(
    90,
    g.baseCorruptionPct + avgDist * (hasCorp ? g.corruptionDistPctAfterCorp : g.corruptionDistPctBeforeCorp),
  );
  const wastePct = Math.min(
    90,
    g.baseWastePct + avgDist * (hasTrade ? g.wasteDistPctAfterTrade : g.wasteDistPctBeforeTrade),
  );
  const efficiencyGain = (100 - corrPct) * totalPop * 0.16 + (100 - wastePct) * totalPop * 0.15;

  // 3. Unit upkeep
  const totalFree = g.freeUnits * cityCount;
  const paidUnits = Math.max(0, ownUnits.length - totalFree);
  const upkeepCost = paidUnits * g.unitUpkeepFactor * (g.unitUpkeepType === "gold" ? 3.0 : 3.6);

  // 4. War weariness, revolution stability risk & martial law
  const warWearinessCost =
    warIntensity > 0
      ? g.warUnhappyPerUnit * Math.max(0, milUnits - g.freeAggressiveUnits * cityCount) * (5.5 + warIntensity * 3.5)
      : 0;
  const revInstabilityPenalty = warIntensity > 0 && g.revolutionUnhappyTurns > 0 ? warIntensity * cityCount * 2.2 : 0;
  const agg = personality?.aggression ?? 50;
  const senatePenalty = g.hasSenate
    ? warIntensity > 0
      ? 22 * warIntensity + (agg >= 65 ? 35 : 0)
      : personality?.preferredGovStyle === "military" || agg >= 70
        ? 45 * Math.max(1, cityCount * 0.25)
        : 0
    : 0;
  const martialLawValue = g.martialLawMax * g.martialLawEach * cityCount * (warIntensity > 0 ? 3.0 : 0.7);

  // 5. Empire size unhappiness
  const empireUnhappy =
    g.empireSizeBase > 0 && cityCount > g.empireSizeBase
      ? ((cityCount - g.empireSizeBase) / Math.max(1, g.empireSizeStep)) * cityCount * 2.6
      : 0;

  // 6. Rate cap, science modifier, actual free building upkeep (Communism), Tithes (Fundamentalism), luxury/content bonuses
  const rateFlexibility = (g.maxRatePct - 60) * (1.2 + Math.min(2.6, totalPop * 0.035));
  const scienceMod = (g.scienceBonusPct / 100) * Math.max(10, view.self.sciencePerTurn) * 2.0;

  let freeBldgGoldSaved = 0;
  let tithesGoldGain = 0;
  for (const c of ownCities) {
    const bList = c.ownDetails?.buildings ?? [];
    for (const bId of bList) {
      const bDef = BUILDINGS[bId];
      if (g.happinessToGold && bDef.contentCitizens > 0) {
        const extraTheo = bId === "cathedral" && hasTheology ? 1 : 0;
        tithesGoldGain += bDef.upkeep + bDef.contentCitizens + extraTheo;
      } else if (g.buildingUpkeepFreeUpTo >= 1 && bDef.upkeep > 0 && bDef.upkeep <= g.buildingUpkeepFreeUpTo) {
        freeBldgGoldSaved += bDef.upkeep;
      }
    }
  }
  const freeBldgUpkeep =
    freeBldgGoldSaved > 0 ? freeBldgGoldSaved * 3.2 : g.buildingUpkeepFreeUpTo >= 1 ? cityCount * 4.5 : 0;
  const tithesValue = tithesGoldGain * 3.2;
  const happyBonus = (g.bonusContentCitizens * 3.2 + g.bonusLuxuryPerCity * 2.4) * cityCount;
  const vetBonus = (g.landVeteranBonusPct / 100) * (warIntensity > 0 ? 20 : 6);

  // 7. Leader preferredGovStyle ruleset-derived bias (zero hardcoded gov IDs)
  let styleBias = 0;
  if (personality?.preferredGovStyle === "military") {
    const milTraits =
      g.martialLawMax * g.martialLawEach * 3.0 + g.freeUnits * 2.5 + (g.hasSenate ? -8 : 8) - g.warUnhappyPerUnit * 5.0;
    styleBias = milTraits * Math.max(1, cityCount * 0.35);
  } else if (personality?.preferredGovStyle === "economic") {
    const econTraits =
      g.tileTradeBonus * 10 +
      (g.celebrateTradeBonus ? 8 : 0) +
      (g.scienceBonusPct / 100) * 14 +
      (g.maxRatePct - 60) * 0.35;
    styleBias = econTraits * Math.max(1, cityCount * 0.35);
  }

  return (
    efficiencyGain +
    tradeBonusGain +
    martialLawValue +
    rateFlexibility +
    scienceMod +
    freeBldgUpkeep +
    tithesValue +
    happyBonus +
    vetBonus +
    styleBias -
    outputPenaltyCost -
    upkeepCost -
    warWearinessCost -
    revInstabilityPenalty -
    senatePenalty -
    empireUnhappy
  );
}

const TECH_ROLES_TO_CHECK: readonly UnitRole[] = [
  "attacker",
  "defender",
  "siege",
  "raider",
  "worker",
  "transport",
  "naval_escort",
  "air_fighter",
  "air_bomber",
  "trade",
  "diplomat",
];

interface TechScoreCache {
  readonly currentGov: Exclude<GovernmentId, "anarchy">;
  readonly currentGovScore: number;
  readonly baseBestRoleScore: ReadonlyMap<UnitRole, number>;
  readonly govScoreCache: Map<GovernmentId, number>;
}

function buildTechScoreCache(
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  ctx: ValuationContext,
): TechScoreCache {
  const currentGov = view.self.government === "anarchy" ? "despotism" : view.self.government;
  const currentGovScore = scoreGovernmentForEmpire(
    currentGov,
    view,
    ownCities,
    ownUnits,
    ctx.warIntensity,
    ctx.personality,
  );
  const baseBestRoleScore = new Map<UnitRole, number>();
  for (const role of TECH_ROLES_TO_CHECK) {
    const curBestId = pickBestUnitForRole(role, known, currentGov, { nationId: view.self.nationId });
    baseBestRoleScore.set(role, curBestId ? scoreUnitForRole(UNIT_TYPES[curBestId], role, view.self.nationId) : 0);
  }
  const govScoreCache = new Map<GovernmentId, number>([[currentGov, currentGovScore]]);
  return { currentGov, currentGovScore, baseBestRoleScore, govScoreCache };
}

/**
 * Scores the direct (0-hop) utility of a single tech by inspecting everything it unlocks via
 * `getTechUnlocks()` (units, buildings, wonders, governments, tile extras) plus victory-goal weighting.
 * Zero hardcoded tech lists.
 */
function scoreTechDirect(
  techId: TechId,
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  ctx: ValuationContext,
  cache?: TechScoreCache,
): number {
  const unlocks = getTechUnlocks(techId);
  const currentGov = cache?.currentGov ?? (view.self.government === "anarchy" ? "despotism" : view.self.government);
  const currentGovScore =
    cache?.currentGovScore ??
    scoreGovernmentForEmpire(currentGov, view, ownCities, ownUnits, ctx.warIntensity, ctx.personality);
  const p = ctx.personality;
  const aggFactor = personalityFactor(p?.aggression, 0.28) * (ctx.victoryGoal === "conquest" ? 1.3 : 1.0);
  const sciFactor = personalityFactor(p?.science, 0.25) * (ctx.victoryGoal === "space_race" ? 1.25 : 1.0);
  const wonderFactor = personalityFactor(p?.wonderAffinity, 0.32) * (ctx.victoryGoal === "culture" ? 1.35 : 1.0);
  const navalFactor = personalityFactor(p?.navalAffinity, 0.3);
  const infraFactor = personalityFactor(p?.infrastructure, 0.22);
  const expFactor = personalityFactor(p?.expansion, 0.2);

  let value = 4; // small baseline for advancing the tree

  // 1. Unlocked units: value the improvement over our current best in each role
  for (const uId of unlocks.units) {
    const def = UNIT_TYPES[uId];
    if (def.unbuildable) continue;
    for (const role of TECH_ROLES_TO_CHECK) {
      const newScore = scoreUnitForRole(def, role, view.self.nationId);
      if (newScore <= 0) continue;
      if (
        (role === "transport" || role === "naval_escort") &&
        !ctx.hasRemoteOverseasTargets &&
        (p?.navalAffinity ?? 50) < 75
      )
        continue;
      const curScore = cache
        ? (cache.baseBestRoleScore.get(role) ?? 0)
        : (() => {
            const curBestId = pickBestUnitForRole(role, known, currentGov, { nationId: view.self.nationId });
            return curBestId ? scoreUnitForRole(UNIT_TYPES[curBestId], role, view.self.nationId) : 0;
          })();
      if (newScore > curScore * 1.08) {
        const baseRoleWeight =
          role === "attacker" || role === "defender" || role === "raider" || role === "siege" || role === "air_bomber"
            ? (ctx.warIntensity > 0 ? 3.2 : 1.9) * aggFactor
            : role === "transport" || role === "naval_escort"
              ? 1.5 * navalFactor
              : role === "worker" || role === "trade"
                ? 2.2 * infraFactor
                : 1.4;
        value += (newScore - curScore) * baseRoleWeight;
      }
    }
  }

  // 2. Unlocked buildings & Small Wonders
  const spaceWeight = ctx.victoryGoal === "space_race" || known.size >= 32 ? 155 : 65;
  for (const bId of unlocks.buildings) {
    const bDef = BUILDINGS[bId];
    if (bDef.isCapitalization) continue;
    if (bDef.isSpacePart) {
      value += spaceWeight;
      continue;
    }
    if (bDef.isSmallWonder && bId !== "palace") {
      if (!hasSmallWonderBit(view.self.smallWonderMask, bId)) {
        let wVal = 24 + bDef.culturePerTurn * (ctx.victoryGoal === "culture" ? 4.5 : 2);
        if (bDef.growthRetentionBonusPct) wVal += ownCities.length * 5 * expFactor;
        if (bDef.tradeTileBonus || bDef.empireTradeBonusPct || bDef.homeRoadTradeBonus) wVal += 24 * infraFactor;
        if (bDef.isSecondCapital && ownCities.length >= 3) wVal += ownCities.length * 7 * infraFactor;
        if (bDef.scienceBonusPct > 0) wVal += 32 * sciFactor;
        if (bDef.shieldBonusPct) wVal += 32 * infraFactor;
        if (bDef.militaryShieldBonusPct || bDef.empireMilitaryVeteranBonus || bDef.unitUpgradeDiscountPct) {
          wVal += (ctx.warIntensity > 0 ? 34 : 18) * aggFactor;
        }
        if (bDef.buildingUpkeepDiscount) wVal += ownCities.length * 6 * infraFactor;
        if (bDef.landDefenseBonusPct > 0) wVal += (ctx.warIntensity > 0 ? 24 : 10) * aggFactor;
        if (bDef.revealsEnemyIntel) wVal += 20;
        value += wVal * wonderFactor;
      }
      continue;
    }
    if (bDef.growthFoodPct > 0) value += 36 * expFactor;
    if (bDef.sizeCapUnlock) {
      const nearCap = ownCities.some((c) => c.size >= bDef.sizeCapUnlock! - 3);
      value += (nearCap ? 64 : 28) * expFactor;
    }
    if (bDef.scienceBonusPct > 0) value += (52 + bDef.scienceBonusPct * 0.65) * sciFactor;
    if (bDef.goldBonusPct > 0) value += (22 + bDef.goldBonusPct * 0.28) * infraFactor;
    if (bDef.shieldBonusPct && bDef.shieldBonusPct > 0) value += (34 + bDef.shieldBonusPct * 0.45) * infraFactor;
    if (bDef.contentCitizens > 0) value += 16 + bDef.contentCitizens * 8;
    if (bDef.producesVeteranLand) value += (ctx.warIntensity > 0 ? 28 : 16) * aggFactor;
    if (bDef.wasteReductionPct > 0 || bDef.corruptionReductionPct > 0)
      value += (ownCities.length >= 4 ? 26 : 10) * infraFactor;
    if (bDef.landDefenseBonusPct > 0) value += (ctx.warIntensity > 0 ? 22 : 8) * aggFactor;
    if (bDef.oceanFoodBonus || bDef.oceanShieldBonus) value += (ctx.hasRemoteOverseasTargets ? 16 : 6) * navalFactor;
    if (bDef.farmlandFoodPct || bDef.roadTradeBonusPct) value += 26 * infraFactor;
    if (bDef.culturePerTurn > 0 && ctx.victoryGoal === "culture") {
      value += bDef.culturePerTurn * 6;
    }
  }

  // 3. Unlocked governments: value positive delta over current government
  for (const gId of unlocks.governments) {
    if (gId === "anarchy") continue;
    let candScore = cache?.govScoreCache.get(gId);
    if (candScore === undefined) {
      candScore = scoreGovernmentForEmpire(gId, view, ownCities, ownUnits, ctx.warIntensity, ctx.personality);
      cache?.govScoreCache.set(gId, candScore);
    }
    if (candScore > currentGovScore + 8) {
      value += Math.min(120, (candScore - currentGovScore) * 1.15);
    }
  }

  // 4. Unlocked tile extras (Railroad, Maglev, Farmland, Fortress, Airbase)
  for (const extra of unlocks.extras) {
    if (extra === "railroad") value += 78;
    else if (extra === "farmland") value += 40;
    else if (extra === "maglev") value += 32;
    else value += 12;
  }

  // 5. Mechanics-only tech unlocks: Bridge Building enables roads/railroads across river tiles
  if (techId === "bridge_building" && !known.has("bridge_building")) {
    let unbridgedRiverTiles = 0;
    const seen = new Set<number>();
    for (const c of ownCities) {
      const workable = c.ownDetails?.workableTileIndices ?? [];
      for (const idx of workable) {
        if (seen.has(idx)) continue;
        seen.add(idx);
        const t = view.tiles[idx];
        if (!t?.extras?.includes("river")) continue;
        if (!t.extras.includes("road") && !t.extras.includes("railroad") && !t.extras.includes("maglev")) {
          unbridgedRiverTiles++;
        }
      }
    }
    if (unbridgedRiverTiles > 0) {
      value += Math.min(48, unbridgedRiverTiles * 6) * infraFactor;
    }
  }

  return value;
}

/**
 * Full-DAG reverse-topological value propagation over all unresearched `TECHS`.
 * Every prerequisite tech automatically inherits discounted utility from downstream techs
 * (e.g., Alphabet -> Writing -> Literacy -> Republic -> University, Sanitation, Railroad, Space Flight)
 * with zero hardcoded tech lists.
 */
export function computeDagTechValues(
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  ctx: ValuationContext,
  cache?: TechScoreCache,
): Map<TechId, number> {
  const effectiveCache = cache ?? buildTechScoreCache(view, known, ownCities, ownUnits, ctx);
  const allTechs = Object.keys(TECHS) as TechId[];
  const direct = new Map<TechId, number>();
  const children = new Map<TechId, TechId[]>();
  const inDegree = new Map<TechId, number>();

  for (const t of allTechs) {
    if (known.has(t)) continue;
    direct.set(t, scoreTechDirect(t, view, known, ownCities, ownUnits, ctx, effectiveCache));
    children.set(t, []);
    inDegree.set(t, 0);
  }

  for (const t of direct.keys()) {
    for (const req of getDirectTechPrereqs(t)) {
      if (direct.has(req)) {
        children.get(req)!.push(t);
        inDegree.set(t, (inDegree.get(t) ?? 0) + 1);
      }
    }
  }

  // Kahn's topological sort (roots -> leaves), then iterate in reverse (leaves -> roots)
  const queue: TechId[] = [];
  for (const [t, deg] of inDegree) {
    if (deg === 0) queue.push(t);
  }
  const topoOrder: TechId[] = [];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    topoOrder.push(cur);
    for (const ch of children.get(cur) ?? []) {
      const nextDeg = (inDegree.get(ch) ?? 1) - 1;
      inDegree.set(ch, nextDeg);
      if (nextDeg === 0) queue.push(ch);
    }
  }

  const propagated = new Map<TechId, number>();
  const DISCOUNT = 0.48;
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const t = topoOrder[i]!;
    let maxChild = 0;
    let sumOther = 0;
    for (const ch of children.get(t) ?? []) {
      const chVal = propagated.get(ch) ?? 0;
      if (chVal > maxChild) {
        sumOther += maxChild;
        maxChild = chVal;
      } else {
        sumOther += chVal;
      }
    }
    const val = (direct.get(t) ?? 0) + maxChild * DISCOUNT + Math.min(25, sumOther * 0.05);
    propagated.set(t, val);
  }

  return propagated;
}

/**
 * Scores a tech using full-DAG reverse-propagated utility divided by prerequisite depth & bulb cost.
 * Zero hardcoded tech lists.
 */
export function scoreTech(
  techId: TechId,
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  ctx: ValuationContext,
  _depth = 0,
  cache?: TechScoreCache,
): number {
  const dagValues = computeDagTechValues(view, known, ownCities, ownUnits, ctx, cache);
  const value = dagValues.get(techId) ?? scoreTechDirect(techId, view, known, ownCities, ownUnits, ctx, cache);
  const prereqCount = Math.max(1, getMissingPrereqChain(techId, known).length);
  const bulbCost = Math.max(10, getTechBulbCost(techId, known.size));
  return value / (prereqCount * (bulbCost / 20) ** 0.25);
}

/**
 * Picks the highest-utility available tech strictly from full-DAG ruleset introspection.
 */
export function pickBestAvailableTech(
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  ctx: ValuationContext,
  precomputedDagValues?: ReadonlyMap<TechId, number>,
  traceOut?: { id: string; label: string; score: number }[],
): TechId | null {
  const avail = getAvailableTechs(known);
  if (avail.length === 0) return null;
  const dagValues =
    precomputedDagValues ??
    computeDagTechValues(
      view,
      known,
      ownCities,
      ownUnits,
      ctx,
      buildTechScoreCache(view, known, ownCities, ownUnits, ctx),
    );
  const otherAliveCount = view.players.filter((p) => p.id !== view.self.id && p.alive && !p.isBarbarian).length;
  let best: TechId = avail[0]!;
  let bestScore = -Infinity;
  const scored: { id: TechId; label: string; score: number }[] | null = traceOut ? [] : null;
  for (const t of avail) {
    const rawVal = dagValues.get(t) ?? 0;
    // Fog-safe known discount from embassy intel (matches engine catch-up / embassy leak ROI)
    let knownByEmbassy = 0;
    for (const d of view.diplomacy) {
      if (d.embassyIntel?.knownTechs.includes(t)) knownByEmbassy++;
    }
    const estCatchup = otherAliveCount > 0 ? Math.min(40, Math.round((knownByEmbassy / otherAliveCount) * 40)) : 0;
    const estLeak = Math.min(50, knownByEmbassy * 15);
    const bulbCost = Math.max(10, getTechBulbCost(t, known.size, Math.max(estCatchup, estLeak)));
    const s = rawVal / (bulbCost / 20) ** 0.25;
    if (scored) {
      scored.push({ id: t, label: TECHS[t].name, score: s });
    }
    if (s > bestScore) {
      bestScore = s;
      best = t;
    }
  }
  if (scored && traceOut) {
    scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    for (let i = 0; i < Math.min(5, scored.length); i++) {
      traceOut.push(scored[i]!);
    }
  }
  return best;
}

/**
 * Picks the best unlocked government if switching yields a meaningful net gain over current government.
 */
export function pickBestGovernmentSwitch(
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  warIntensity: number,
  personality?: LeaderPersonality | null,
  lastRevolutionTurn = -99,
): Exclude<GovernmentId, "anarchy"> | null {
  if (view.self.government === "anarchy") return null;
  const curGov = view.self.government;
  const isStarterGov = curGov === "despotism" || curGov === "tribal";
  // Enforce a 20-turn revolution cooldown so bots don't ping-pong governments on short skirmishes
  // (bypassed when upgrading out of a primitive starter government into a real government).
  if (!isStarterGov && view.turn - lastRevolutionTurn < 20) return null;

  const curScore = scoreGovernmentForEmpire(curGov, view, ownCities, ownUnits, warIntensity, personality);
  // Require BOTH a meaningful absolute margin AND a clear relative % gain over current government score
  const absMargin = Math.min(60, Math.max(22, Math.round(ownCities.length * 4.5)));
  const relGainPct = isStarterGov ? 0.1 : warIntensity > 0 ? 0.22 : 0.14;
  const relMargin = Math.max(0, curScore) * relGainPct;
  const switchMargin = Math.max(absMargin, relMargin);

  let bestGov: Exclude<GovernmentId, "anarchy"> | null = null;
  let bestScore = curScore + switchMargin;

  for (const gId of GOVERNMENT_ORDER) {
    if (gId === "anarchy" || gId === curGov) continue;
    const gDef = GOVERNMENTS[gId];
    if (gDef.techReq && !known.has(gDef.techReq)) continue;
    const score = scoreGovernmentForEmpire(gId, view, ownCities, ownUnits, warIntensity, personality);
    if (score > bestScore) {
      bestScore = score;
      bestGov = gId;
    }
  }
  return bestGov;
}
