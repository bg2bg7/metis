import type { CityView, GameEvent, PlayerView, UnitView } from "@metis/engine";
import { hexDistance, type LeaderPersonality } from "@metis/shared";
import type { LandmassCache } from "./tactics";
import { type CityRole, type EmpirePosture, getCityWaterProfile, type VictoryGoal } from "./valuation";
import type { NeighborAssessment, WarPlan } from "./war-planner";

export * from "./civilians";
export * from "./diplomacy";
export * from "./economy";
export * from "./expansion";
export * from "./production";

/**
 * Persistent fog-safe memory maintained per `StrategicAgent` across turns.
 */
export interface StrategicMemory {
  warPlan: WarPlan | null;
  cityRoles: Map<number, CityRole>;
  hostilityByPlayer: Map<number, number>;
  lastWarCheckTurn: number;
  /** Turn when the bot last initiated a government revolution (for revolution cooldown hysteresis). */
  lastRevolutionTurn: number;
  /** Per-partner diplomacy proposal cooldowns keyed by `${partnerId}:${category}` -> earliest turn. */
  diploCooldowns: Map<string, number>;
  /** Cross-turn landmass connectivity cache invalidated when new land tiles are revealed. */
  landmassCache: LandmassCache | null;
}

export function createStrategicMemory(): StrategicMemory {
  return {
    warPlan: null,
    cityRoles: new Map(),
    hostilityByPlayer: new Map(),
    lastWarCheckTurn: 0,
    lastRevolutionTurn: -99,
    diploCooldowns: new Map(),
    landmassCache: null,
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
  const hasSpaceFlight = view.self.knownTechs.includes("space_flight");
  if (hasSpaceFlight || hasSpaceParts) return "space_race";

  const agg = personality?.aggression ?? 50;
  const sci = personality?.science ?? 50;
  const infra = personality?.infrastructure ?? 50;
  const wonder = personality?.wonderAffinity ?? 50;
  const trust = personality?.diplomacyTrust ?? 50;

  const avgPowerRatio =
    neighbors.length > 0 ? neighbors.reduce((acc, n) => acc + n.powerRatio, 0) / neighbors.length : 1.0;

  if (agg >= 65 || (agg >= 50 && avgPowerRatio >= 1.35)) {
    return "conquest";
  }

  if (wonder >= 70 && view.self.culture >= 2000) {
    return "culture";
  }

  if (
    trust >= 75 &&
    agg <= 35 &&
    neighbors.length > 0 &&
    neighbors.every((n) => n.relation !== "war" && n.attitudeTier !== "furious" && n.attitudeTier !== "annoyed")
  ) {
    return "allied";
  }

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
  reasonsOut?: string[],
): EmpirePosture {
  const activeWars = view.diplomacy.filter((d) => d.state === "war").length;
  if (activeWars > 0) {
    reasonsOut?.push(`active_wars=${activeWars}`);
    return "war";
  }

  const hasSpaceFlight = view.self.knownTechs.includes("space_flight");
  if (
    hasSpaceFlight ||
    view.self.culture >= 7500 ||
    (victoryGoal === "space_race" && view.self.knownTechs.length >= 40)
  ) {
    if (hasSpaceFlight) reasonsOut?.push("space_flight");
    if (view.self.culture >= 7500) reasonsOut?.push(`culture=${view.self.culture}`);
    if (victoryGoal === "space_race" && view.self.knownTechs.length >= 40) {
      reasonsOut?.push(`techs=${view.self.knownTechs.length}`);
    }
    return "victory_push";
  }

  if (warPlan?.fronts.some((f) => f.phase === "mobilize")) {
    reasonsOut?.push("war_plan_mobilizing");
    return "mobilize";
  }

  const expandCityCap = Math.max(4, Math.min(8, Math.round(6 + ((personality?.expansion ?? 50) - 50) / 25)));
  const healthyEconomy = view.self.netGoldPerTurn >= 0 && !ownCities.some((c) => c.ownDetails?.summary.inDisorder);
  if (
    openSitesAvailable &&
    (ownCities.length < expandCityCap ||
      unknownFraction > 0.45 ||
      (healthyEconomy && ownCities.length < expandCityCap + 4))
  ) {
    reasonsOut?.push(`open_sites cities=${ownCities.length}/${expandCityCap}`);
    return "expand";
  }

  reasonsOut?.push(`develop cities=${ownCities.length}`);
  return "develop";
}
