import type { CityView, UnitView } from "@metis/engine";
import {
  type GovernmentId,
  isAirClass,
  isLandClass,
  isSeaClass,
  type NationId,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import { type CityRole, pickBestUnitForRole, type UnitRole } from "./valuation";
import type { WarPlan } from "./war-planner";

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
  let desiredDefenders = 0;
  for (const c of ownCities) {
    const role = cityRoles.get(c.id) ?? "core";
    desiredDefenders += role === "frontier" ? 2 : 1;
  }
  desiredDefenders += Math.max(1, Math.floor(ownCities.length / 3)); // Homeland reserve

  const landMil = ownUnits.filter(
    (u) =>
      isLandClass(UNIT_TYPES[u.type].unitClass) && !UNIT_TYPES[u.type].canFoundCity && !UNIT_TYPES[u.type].canWorkTiles,
  );
  const curDefenders = landMil.filter((u) => {
    const d = UNIT_TYPES[u.type];
    return d.defense >= d.attack && d.defense >= 1 && d.bombardRate === 0;
  }).length;
  const curSiege = landMil.filter((u) => UNIT_TYPES[u.type].bombardRate > 0).length;
  const curRaiders = landMil.filter(
    (u) => UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].moveRate >= 4 && UNIT_TYPES[u.type].bombardRate === 0,
  ).length;
  const curAttackers = landMil.filter(
    (u) => UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].moveRate <= 2 && UNIT_TYPES[u.type].bombardRate === 0,
  ).length;

  const assaultSize = warPlan
    ? Math.max(...warPlan.fronts.map((f) => f.targetAssaultSize), 0)
    : Math.max(3, Math.floor(ownCities.length * 0.75));
  const requiresNaval = warPlan?.fronts.some((f) => f.requiresNaval) ?? false;
  const desiredSiege = Math.max(
    warPlan ? Math.max(2, Math.round(assaultSize * 0.3)) : 1,
    Math.floor(ownCities.length * 0.45),
  );
  const desiredAttackers = Math.max(2, Math.round(assaultSize * 0.4));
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

  const desiredTransports = hasRemoteTargets
    ? requiresNaval
      ? 3
      : Math.min(2, Math.max(1, Math.floor(ownCities.length / 2)))
    : 0;
  const desiredEscorts = hasRemoteTargets ? Math.max(curTransports, requiresNaval ? 2 : 1) : 0;
  const desiredCarriers = hasRemoteTargets && warPlan !== null && canBuildCarrier ? 1 : 0;
  const desiredAirFighters = warPlan !== null && canBuildFighter ? Math.max(1, Math.floor(ownCities.length / 4)) : 0;
  const desiredAirBombers = warPlan !== null && canBuildBomber ? Math.max(1, Math.floor(ownCities.length / 5)) : 0;

  return {
    defender: Math.max(0, desiredDefenders - curDefenders),
    attacker: Math.max(0, desiredAttackers - curAttackers),
    siege: Math.max(0, desiredSiege - curSiege),
    raider: Math.max(0, desiredRaiders - curRaiders),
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
