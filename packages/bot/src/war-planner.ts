import type { CityView, PlayerView, UnitView } from "@metis/engine";
import {
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  TERRAINS,
  UNIT_TYPES,
  type AttitudeTier,
  type HexCoord,
  type LeaderPersonality,
} from "@metis/shared";

import type { VictoryGoal } from "./valuation";

export interface WarObjective {
  readonly targetCityId: number | null;
  readonly targetPlayerId: number;
  readonly coord: HexCoord;
  readonly priority: number;
  readonly requiresNaval: boolean;
}

export interface WarPlan {
  readonly targetPlayerId: number;
  readonly phase: "mobilize" | "active";
  readonly startedTurn: number;
  readonly rallyCoord: HexCoord;
  readonly primaryObjective: WarObjective;
  readonly requiresNaval: boolean;
  readonly targetAssaultSize: number;
}

export interface NeighborAssessment {
  readonly playerId: number;
  readonly relation: string;
  readonly turnsLeft: number;
  readonly attitudeScore: number;
  readonly attitudeTier: AttitudeTier;
  readonly theirScore: number;
  readonly powerRatio: number; // ourPower / theirPower
  readonly nearestDist: number;
  readonly sameLandmass: boolean;
  readonly visibleCities: readonly CityView[];
  readonly visibleMilitary: number;
}

/**
 * Estimates the combat power of a unit strictly from ruleset stats and current HP/vet level.
 */
export function estimateUnitPower(unit: UnitView): number {
  const def = UNIT_TYPES[unit.type];
  if (def.attack <= 0 && def.defense <= 0) return 0;
  const vetMult = [1.0, 1.5, 1.75, 2.0][Math.max(0, Math.min(3, unit.veteranLevel))] ?? 1.0;
  const hpFrac = unit.hp / Math.max(1, def.hitpoints);
  const base = Math.max(def.attack, def.defense * 0.85) + (def.bombardRate > 0 ? def.bombardRate * 1.4 : 0);
  return base * Math.sqrt(Math.max(1, def.hitpoints * def.firepower)) * vetMult * hpFrac;
}

/**
 * Assesses all alive known nations from `PlayerView` (strictly fog-safe).
 */
export function assessNeighbors(
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
): NeighborAssessment[] {
  const ownLandIds = new Set<number>();
  for (const c of ownCities) {
    const lm = landmasses[hexToIndex(c, view.topology)] ?? 0;
    if (lm > 0) ownLandIds.add(lm);
  }
  const ourMilitaryPower = ownUnits.reduce((acc, u) => acc + estimateUnitPower(u), 0);
  const ourScore = Math.max(1, view.self.score);

  const playerMap = new Map(view.players.map((p) => [p.id, p]));
  const results: NeighborAssessment[] = [];

  for (const rel of view.diplomacy) {
    const p = playerMap.get(rel.playerId);
    if (!p || !p.alive || p.isBarbarian) continue;
    if (rel.state === "no_contact") continue;

    const theirCities = view.cities.filter((c) => c.ownerId === rel.playerId);
    const theirUnits = view.units.filter((u) => u.ownerId === rel.playerId);
    const theirVisPower = theirUnits.reduce((acc, u) => acc + estimateUnitPower(u), 0);

    let nearestDist = 999;
    let sameLandmass = false;
    for (const oc of ownCities) {
      for (const tc of theirCities) {
        const d = hexDistance(oc, tc, view.topology);
        if (d < nearestDist) nearestDist = d;
        const lm = landmasses[hexToIndex(tc, view.topology)] ?? 0;
        if (lm > 0 && ownLandIds.has(lm)) sameLandmass = true;
      }
      for (const tu of theirUnits) {
        const d = hexDistance(oc, tu, view.topology);
        if (d < nearestDist) nearestDist = d;
        const lm = landmasses[hexToIndex(tu, view.topology)] ?? 0;
        if (lm > 0 && ownLandIds.has(lm)) sameLandmass = true;
      }
    }

    // Blend score ratio and visible military power ratio
    const scoreRatio = ourScore / Math.max(1, p.score);
    const estTheirPower = Math.max(theirVisPower, (p.score / ourScore) * Math.max(15, ourMilitaryPower * 0.85));
    const milRatio = Math.max(1, ourMilitaryPower) / Math.max(1, estTheirPower);
    const powerRatio = scoreRatio * 0.45 + milRatio * 0.55;

    results.push({
      playerId: rel.playerId,
      relation: rel.state,
      turnsLeft: rel.turnsLeft,
      attitudeScore: rel.attitude?.score ?? 0,
      attitudeTier: rel.attitude?.tier ?? "cautious",
      theirScore: p.score,
      powerRatio,
      nearestDist,
      sameLandmass,
      visibleCities: theirCities,
      visibleMilitary: theirUnits.filter((u) => UNIT_TYPES[u.type].attack > 0).length,
    });
  }

  return results.sort((a, b) => a.nearestDist - b.nearestDist || a.playerId - b.playerId);
}

/**
 * Picks a safe rally hex near our frontier city closest to the war target.
 */
export function pickRallyCoord(
  view: PlayerView,
  ownCities: readonly CityView[],
  objectiveCoord: HexCoord,
): HexCoord {
  let nearestCity = ownCities[0]!;
  let bestDist = Infinity;
  for (const c of ownCities) {
    const d = hexDistance(c, objectiveCoord, view.topology);
    if (d < bestDist) {
      bestDist = d;
      nearestCity = c;
    }
  }
  // Pick a passable land neighbor of `nearestCity` closest to `objectiveCoord`
  let bestHex: HexCoord = { col: nearestCity.col, row: nearestCity.row };
  let bestHexDist = hexDistance(nearestCity, objectiveCoord, view.topology);
  for (const n of hexNeighbors(nearestCity, view.topology)) {
    const t = view.tiles[hexToIndex(n, view.topology)];
    if (!t?.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) continue;
    const d = hexDistance(n, objectiveCoord, view.topology);
    if (d < bestHexDist) {
      bestHexDist = d;
      bestHex = n;
    }
  }
  return bestHex;
}

/**
 * Selects the highest-priority enemy city/target for a given target player.
 */
export function pickWarObjective(
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  targetPlayerId: number,
  knownEnemyCities: readonly CityView[],
  knownEnemyUnits: readonly UnitView[],
): WarObjective | null {
  if (ownCities.length === 0) return null;
  const ownLandIds = new Set<number>();
  for (const c of ownCities) {
    const lm = landmasses[hexToIndex(c, view.topology)] ?? 0;
    if (lm > 0) ownLandIds.add(lm);
  }

  const targetCities = knownEnemyCities.filter((c) => c.ownerId === targetPlayerId);
  if (targetCities.length > 0) {
    let best: WarObjective | null = null;
    for (const tc of targetCities) {
      const minDist = Math.min(...ownCities.map((oc) => hexDistance(oc, tc, view.topology)));
      const lm = landmasses[hexToIndex(tc, view.topology)] ?? 0;
      const requiresNaval = lm > 0 && !ownLandIds.has(lm);
      const garrisonCount = knownEnemyUnits.filter(
        (u) => u.ownerId === targetPlayerId && u.col === tc.col && u.row === tc.row,
      ).length;
      const priority = tc.size * 6 - minDist * 2.5 - garrisonCount * 5 - (requiresNaval ? 14 : 0);
      if (!best || priority > best.priority) {
        best = {
          targetCityId: tc.id,
          targetPlayerId,
          coord: { col: tc.col, row: tc.row },
          priority,
          requiresNaval,
        };
      }
    }
    return best;
  }

  // Fallback: target nearest visible unit of that player
  const targetUnits = knownEnemyUnits.filter((u) => u.ownerId === targetPlayerId);
  if (targetUnits.length > 0) {
    let bestUnit = targetUnits[0]!;
    let bestDist = Infinity;
    for (const tu of targetUnits) {
      const d = Math.min(...ownCities.map((oc) => hexDistance(oc, tu, view.topology)));
      if (d < bestDist) {
        bestDist = d;
        bestUnit = tu;
      }
    }
    const lm = landmasses[hexToIndex(bestUnit, view.topology)] ?? 0;
    return {
      targetCityId: null,
      targetPlayerId,
      coord: { col: bestUnit.col, row: bestUnit.row },
      priority: 10 - bestDist,
      requiresNaval: lm > 0 && !ownLandIds.has(lm),
    };
  }

  return null;
}

/**
 * Updates or creates the empire's persistent `WarPlan` based on current diplomatic state,
 * neighbor assessments, attitude tiers, leader personality, and military readiness.
 */
export function updateWarPlan(
  currentPlan: WarPlan | null,
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  neighbors: readonly NeighborAssessment[],
  personality?: LeaderPersonality | null,
  victoryGoal?: VictoryGoal,
): WarPlan | null {
  if (ownCities.length === 0) return null;

  const agg = personality?.aggression ?? 50;
  const activeWars = neighbors.filter((n) => n.relation === "war");
  const allEnemyCities = view.cities.filter((c) => c.ownerId !== view.self.id);
  const allEnemyUnits = view.units.filter((u) => u.ownerId !== view.self.id);

  // 1. If already at war with someone, ensure we have an active WarPlan targeting the closest/most urgent war opponent.
  // Multi-front orchestration: when fighting 2+ wars, dynamically prioritize the opponent threatening our cities closest.
  if (activeWars.length > 0) {
    let targetId = activeWars[0]!.playerId;
    if (activeWars.length >= 2) {
      const ranked = [...activeWars].sort((a, b) => {
        const aThreat = allEnemyUnits.some(
          (u) => u.ownerId === a.playerId && ownCities.some((c) => hexDistance(u, c, view.topology) <= 5),
        );
        const bThreat = allEnemyUnits.some(
          (u) => u.ownerId === b.playerId && ownCities.some((c) => hexDistance(u, c, view.topology) <= 5),
        );
        if (aThreat !== bThreat) return aThreat ? -1 : 1;
        return a.nearestDist - b.nearestDist || a.playerId - b.playerId;
      });
      targetId = ranked[0]!.playerId;
    } else if (currentPlan && activeWars.some((w) => w.playerId === currentPlan.targetPlayerId)) {
      targetId = currentPlan.targetPlayerId;
    }
    const obj = pickWarObjective(view, landmasses, ownCities, targetId, allEnemyCities, allEnemyUnits);
    if (!obj) return null;
    const rallyCoord = pickRallyCoord(view, ownCities, obj.coord);
    const targetAssaultSize = Math.max(3, Math.min(8, 3 + Math.floor(ownCities.length * 0.6)));
    return {
      targetPlayerId: targetId,
      phase: "active",
      startedTurn: currentPlan?.targetPlayerId === targetId ? currentPlan.startedTurn : view.turn,
      rallyCoord,
      primaryObjective: obj,
      requiresNaval: obj.requiresNaval,
      targetAssaultSize,
    };
  }

  // Personality-scaled war thresholds (tighter for Conquest victory push)
  const conquestBonus = victoryGoal === "conquest" ? 0.08 : 0;
  const keepRatio = Math.max(0.9, 1.02 - ((agg - 50) / 50) * 0.12 - conquestBonus * 0.5);
  const startRatio = Math.max(0.95, 1.18 - ((agg - 50) / 50) * 0.22 - conquestBonus);
  const minTurn = Math.max(6, 10 - Math.round(((agg - 50) / 50) * 4));
  const minCities = agg >= 60 ? 2 : 3;

  const hasNonAllied = neighbors.some((n) => n.relation !== "alliance");
  const canTargetFinalAlly = victoryGoal === "conquest" && view.turn >= 80 && !hasNonAllied;

  // 2. If currently mobilizing against a target, validate or cancel
  if (currentPlan && currentPlan.phase === "mobilize") {
    const target = neighbors.find((n) => n.playerId === currentPlan.targetPlayerId);
    const blockedByFriendly = target?.attitudeTier === "friendly" && agg < 85 && !canTargetFinalAlly;
    if (
      target &&
      (target.relation !== "alliance" || canTargetFinalAlly) &&
      !blockedByFriendly &&
      target.powerRatio >= keepRatio &&
      view.turn - currentPlan.startedTurn <= 20
    ) {
      const obj = pickWarObjective(view, landmasses, ownCities, target.playerId, allEnemyCities, allEnemyUnits);
      if (obj) {
        return {
          ...currentPlan,
          primaryObjective: obj,
          rallyCoord: pickRallyCoord(view, ownCities, obj.coord),
          requiresNaval: obj.requiresNaval,
        };
      }
    }
  }

  // 3. Consider starting a new mobilization plan if we have a solid core empire and a vulnerable neighbor
  if (ownCities.length < minCities || view.turn < minTurn) return null;

  const landMilitary = ownUnits.filter(
    (u) => isLandClass(UNIT_TYPES[u.type].unitClass) && UNIT_TYPES[u.type].attack > 0 && !UNIT_TYPES[u.type].canFoundCity,
  );
  const minMil = Math.max(2, ownCities.length + (agg >= 60 ? 0 : 1));
  if (landMilitary.length < minMil) return null;

  const candidates = neighbors
    .filter((n) => {
      const validRel =
        n.relation === "cease_fire" ||
        n.relation === "peace" ||
        (canTargetFinalAlly && n.relation === "alliance");
      if (!validRel) return false;
      if (n.turnsLeft !== 0) return false;
      if (n.visibleCities.length === 0) return false;
      if (!n.sameLandmass && n.nearestDist > 18) return false;
      // Respect Friendly attitude unless extremely aggressive or breaking final alliance for Conquest
      if (n.attitudeTier === "friendly" && !canTargetFinalAlly) {
        if (agg < 85 || n.powerRatio < startRatio + 0.25) return false;
      }
      // Slight reluctance against Pleased neighbors; eagerness against Annoyed/Furious rivals
      const attAdj =
        n.attitudeTier === "furious"
          ? -0.1
          : n.attitudeTier === "annoyed"
            ? -0.05
            : n.attitudeTier === "pleased"
              ? 0.1
              : 0;
      return n.powerRatio >= Math.max(0.95, startRatio + attAdj);
    })
    .sort((a, b) => a.attitudeScore - b.attitudeScore || a.nearestDist - b.nearestDist || a.playerId - b.playerId);

  const candidate = candidates[0];
  if (!candidate) return null;

  const obj = pickWarObjective(view, landmasses, ownCities, candidate.playerId, allEnemyCities, allEnemyUnits);
  if (!obj) return null;

  return {
    targetPlayerId: candidate.playerId,
    phase: "mobilize",
    startedTurn: view.turn,
    rallyCoord: pickRallyCoord(view, ownCities, obj.coord),
    primaryObjective: obj,
    requiresNaval: obj.requiresNaval,
    targetAssaultSize: Math.max(3, Math.min(8, 3 + Math.floor(ownCities.length * 0.6))),
  };
}
