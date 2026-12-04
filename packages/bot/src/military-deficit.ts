import type { CityView, UnitView } from "@metis/engine";
import {
  GOVERNMENTS,
  type GovernmentDef,
  type GovernmentId,
  isAirClass,
  isLandClass,
  isSeaClass,
  type NationId,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import { computeUnitCombatPower } from "./economy";
import { type CityRole, pickBestUnitForRole, type UnitRole } from "./valuation";
import type { WarPlan } from "./war-planner";

/**
 * Computes the minimum garrison count for a city from its strategic role, immediate threat,
 * and government Martial Law (Military Police) capacity to suppress unhappiness/disorder.
 */
export function computeCityMinGarrison(
  city: CityView,
  role: CityRole,
  govDef: GovernmentDef,
  enemyNear: boolean,
): number {
  const baseGarrison = role === "frontier" || enemyNear ? 2 : 1;
  if (govDef.martialLawMax <= 0 || govDef.martialLawEach <= 0) return baseGarrison;
  const sum = city.ownDetails?.summary;
  if (!sum) return baseGarrison;
  const rawUnhappy = sum.unhappyCitizens + sum.martialLawPacified;
  const unhappyNeed = sum.inDisorder
    ? Math.min(govDef.martialLawMax, Math.max(1, Math.ceil((rawUnhappy + 1) / govDef.martialLawEach)))
    : rawUnhappy > 0
      ? Math.min(govDef.martialLawMax, Math.ceil(rawUnhappy / govDef.martialLawEach))
      : 0;
  return Math.max(baseGarrison, unhappyNeed);
}

export interface MilitaryRoleDeficit {
  readonly defender: number;
  readonly attacker: number;
  readonly siege: number;
  readonly raider: number;
  readonly transport: number;
  readonly carrier: number;
  readonly naval_escort: number;
  readonly air_fighter: number;
  readonly air_bomber: number;
  readonly desiredAttacker?: number;
  readonly desiredRaider?: number;
  readonly desiredSiege?: number;
  readonly desiredAirFighter?: number;
  readonly desiredAirBomber?: number;
}

/**
 * Computes empire-wide military role deficits strictly from ruleset introspection
 * (`UNIT_TYPES` buildability and cargo classes) — zero hardcoded tech or unit IDs.
 */
export function computeMilitaryDeficit(
  ownCities: readonly CityView[],
  cityRoles: ReadonlyMap<number, CityRole>,
  ownUnits: readonly UnitView[],
  warPlan: WarPlan | null,
  hasRemoteTargets: boolean,
  knownTechs: ReadonlySet<TechId>,
  government: GovernmentId = "despotism",
  nationId?: NationId,
): MilitaryRoleDeficit {
  const govDef = GOVERNMENTS[government];
  let desiredDefenders = 0;
  for (const c of ownCities) {
    const role = cityRoles.get(c.id) ?? "core";
    desiredDefenders += computeCityMinGarrison(c, role, govDef, false);
  }
  const activeSettlers = ownUnits.filter((u) => UNIT_TYPES[u.type].canFoundCity && u.transportId === null).length;
  desiredDefenders += Math.max(1, Math.floor(ownCities.length / 3)) + activeSettlers; // Homeland reserve + Settler escorts

  const landMil = ownUnits.filter(
    (u) =>
      isLandClass(UNIT_TYPES[u.type].unitClass) && !UNIT_TYPES[u.type].canFoundCity && !UNIT_TYPES[u.type].canWorkTiles,
  );
  const bestDefId = pickBestUnitForRole("defender", knownTechs, government, { nationId });
  const bestAtkId = pickBestUnitForRole("attacker", knownTechs, government, { nationId });
  const bestRaiderId = pickBestUnitForRole("raider", knownTechs, government, { nationId });
  const bestSiegeId = pickBestUnitForRole("siege", knownTechs, government, { nationId });
  const bestDefPow = bestDefId ? computeUnitCombatPower(bestDefId) : 1;
  const bestAtkPow = bestAtkId ? computeUnitCombatPower(bestAtkId) : 1;
  const bestRaiderPow = bestRaiderId ? computeUnitCombatPower(bestRaiderId) : 1;
  const bestSiegePow = bestSiegeId ? computeUnitCombatPower(bestSiegeId) : 1;

  // Weight existing units by relative combat power against our best buildable unit for each role
  // so obsolete ancient units (e.g. Warriors/Phalanxes once Musketeers unlock) do not mask a real deficit.
  const powerWeight = (u: UnitView, bestPow: number, floor: number): number =>
    Math.min(1, Math.max(floor, computeUnitCombatPower(u.type) / Math.max(1, bestPow)));

  const curDefenders = landMil.reduce((sum, u) => {
    const d = UNIT_TYPES[u.type];
    return d.defense >= d.attack && d.defense >= 1 && d.bombardRate === 0 ? sum + powerWeight(u, bestDefPow, 0.2) : sum;
  }, 0);
  const curSiege = landMil.reduce(
    (sum, u) => (UNIT_TYPES[u.type].bombardRate > 0 ? sum + powerWeight(u, bestSiegePow, 0.35) : sum),
    0,
  );
  const curRaiders = landMil.reduce(
    (sum, u) =>
      UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].moveRate >= 4 && UNIT_TYPES[u.type].bombardRate === 0
        ? sum + powerWeight(u, bestRaiderPow, 0.35)
        : sum,
    0,
  );
  const curAttackers = landMil.reduce(
    (sum, u) =>
      UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].moveRate <= 2 && UNIT_TYPES[u.type].bombardRate === 0
        ? sum + powerWeight(u, bestAtkPow, 0.35)
        : sum,
    0,
  );

  const assaultSize = warPlan
    ? Math.max(...warPlan.fronts.map((f) => f.targetAssaultSize), 0)
    : Math.max(3, Math.floor(ownCities.length * 0.85));
  const requiresNaval = warPlan?.fronts.some((f) => f.requiresNaval) ?? false;
  const attackingWalledCity = warPlan?.fronts.some((f) => f.role === "offensive" && f.targetHasWalls) ?? false;
  const wallSiegeBonus = attackingWalledCity && bestSiegeId !== null ? (assaultSize >= 6 ? 2 : 1) : 0;
  const desiredSiege =
    Math.max(warPlan ? Math.max(2, Math.round(assaultSize * 0.3)) : 1, Math.floor(ownCities.length * 0.45)) +
    wallSiegeBonus;
  const desiredAttackers = Math.max(2, Math.round(assaultSize * 0.45), Math.floor(ownCities.length * 0.65));
  const desiredRaiders = Math.max(
    warPlan ? Math.max(2, Math.round(assaultSize * 0.35)) : 2,
    Math.floor(ownCities.length * 0.6),
  );

  const seaUnits = ownUnits.filter((u) => isSeaClass(UNIT_TYPES[u.type].unitClass));
  // Land transports strictly carry land units (never conflate air-only carriers with troop transports)
  const curTransports = seaUnits.filter((u) => {
    const def = UNIT_TYPES[u.type];
    return def.cargoCapacity > 0 && (def.cargoClasses?.some(isLandClass) ?? false);
  }).length;
  const curCarriers = seaUnits.filter((u) => {
    const def = UNIT_TYPES[u.type];
    return (
      def.cargoCapacity > 0 &&
      (def.cargoClasses?.some(isAirClass) ?? false) &&
      !(def.cargoClasses?.some(isLandClass) ?? false)
    );
  }).length;
  const curEscorts = seaUnits.filter(
    (u) => UNIT_TYPES[u.type].cargoCapacity === 0 && UNIT_TYPES[u.type].attack >= 2,
  ).length;
  const curFighters = ownUnits.filter((u) => UNIT_TYPES[u.type].isFighter).length;
  const curBombers = ownUnits.filter((u) => {
    const def = UNIT_TYPES[u.type];
    return isAirClass(def.unitClass) && def.attack >= 4 && !def.isMissile && !def.isNuclear;
  }).length;

  const navalOpts = { isCoastal: true, nationId };
  const canBuildCarrier = pickBestUnitForRole("carrier", knownTechs, government, navalOpts) !== null;
  const canBuildFighter = pickBestUnitForRole("air_fighter", knownTechs, government, { nationId }) !== null;
  const canBuildBomber = pickBestUnitForRole("air_bomber", knownTechs, government, { nationId }) !== null;

  // Civ 5-style embarkation: land units embark directly once Map Making / Navigation is researched,
  // so no dedicated troop transports are needed; warships escort embarked crossings & control seas.
  const desiredTransports = 0;
  const desiredEscorts = hasRemoteTargets
    ? requiresNaval
      ? Math.max(2, Math.min(4, Math.floor(ownCities.length / 2)))
      : 1
    : 0;
  const desiredCarriers = hasRemoteTargets && warPlan !== null && canBuildCarrier ? 1 : 0;
  const desiredAirFighters = warPlan !== null && canBuildFighter ? Math.max(1, Math.floor(ownCities.length / 4)) : 0;
  const desiredAirBombers = warPlan !== null && canBuildBomber ? Math.max(1, Math.floor(ownCities.length / 5)) : 0;

  return {
    defender: Math.max(0, Math.round(desiredDefenders - curDefenders)),
    attacker: Math.max(0, Math.round(desiredAttackers - curAttackers)),
    siege: Math.max(0, Math.round(desiredSiege - curSiege)),
    raider: Math.max(0, Math.round(desiredRaiders - curRaiders)),
    transport: Math.max(0, desiredTransports - curTransports),
    carrier: Math.max(0, desiredCarriers - curCarriers),
    naval_escort: Math.max(0, desiredEscorts - curEscorts),
    air_fighter: Math.max(0, desiredAirFighters - curFighters),
    air_bomber: Math.max(0, desiredAirBombers - curBombers),
    desiredAttacker: desiredAttackers,
    desiredRaider: desiredRaiders,
    desiredSiege: desiredSiege,
    desiredAirFighter: desiredAirFighters,
    desiredAirBomber: desiredAirBombers,
  };
}

export function pickDeficitMilitaryRole(deficit: MilitaryRoleDeficit, role: CityRole): UnitRole | null {
  if (role === "naval_hub") {
    if (deficit.transport > 0) return "transport";
    if (deficit.naval_escort > 0) return "naval_escort";
    if (deficit.carrier > 0) return "carrier";
  }
  if (deficit.defender > 0 && (role === "frontier" || role === "fringe")) return "defender";

  const assaultCandidates: Array<{ role: UnitRole; ratio: number }> = [];
  if (deficit.attacker > 0) {
    assaultCandidates.push({ role: "attacker", ratio: deficit.attacker / Math.max(1, deficit.desiredAttacker ?? 3) });
  }
  if (deficit.raider > 0) {
    assaultCandidates.push({
      role: "raider",
      ratio: (deficit.raider / Math.max(1, deficit.desiredRaider ?? 2)) * (role === "core" ? 1.05 : 1.0),
    });
  }
  if (deficit.siege > 0) {
    assaultCandidates.push({
      role: "siege",
      ratio: (deficit.siege / Math.max(1, deficit.desiredSiege ?? 2)) * (role === "core" ? 1.12 : 0.9),
    });
  }
  if (deficit.air_bomber > 0) {
    assaultCandidates.push({
      role: "air_bomber",
      ratio: deficit.air_bomber / Math.max(1, deficit.desiredAirBomber ?? 1),
    });
  }
  if (deficit.air_fighter > 0) {
    assaultCandidates.push({
      role: "air_fighter",
      ratio: deficit.air_fighter / Math.max(1, deficit.desiredAirFighter ?? 1),
    });
  }
  if (assaultCandidates.length > 0) {
    assaultCandidates.sort((a, b) => b.ratio - a.ratio);
    return assaultCandidates[0]!.role;
  }

  if (deficit.defender > 0) return "defender";
  return null;
}
