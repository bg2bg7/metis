import type { CityView, PlayerView, UnitView } from "@metis/engine";
import {
  type AttitudeTier,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  type LeaderPersonality,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";

import type { VictoryGoal } from "./valuation";

export interface CityIntelEntry {
  readonly cityId: number;
  readonly ownerId: number;
  readonly coord: HexCoord;
  readonly observedTurn: number;
  readonly source: "vision" | "investigate";
  readonly garrisonCount: number;
  readonly garrisonPower: number;
  readonly hasWalls: boolean;
  readonly hasCoastalDefense: boolean;
  readonly hasSamBattery: boolean;
}

export interface WarObjective {
  readonly targetCityId: number | null;
  readonly targetPlayerId: number;
  readonly coord: HexCoord;
  readonly priority: number;
  readonly requiresNaval: boolean;
}

export type WarFrontRole = "offensive" | "defensive";

export interface WarFront {
  readonly targetPlayerId: number;
  readonly role: WarFrontRole;
  readonly phase: "mobilize" | "active";
  readonly startedTurn: number;
  readonly rallyCoord: HexCoord;
  readonly objective: WarObjective;
  readonly requiresNaval: boolean;
  readonly targetAssaultSize: number;
  readonly targetHasWalls?: boolean;
}

export interface WarPlan {
  readonly fronts: readonly WarFront[];
}

/** Finds a front for `playerId`, optionally constrained to a role. */
export function findWarFront(plan: WarPlan | null, playerId: number, role?: WarFrontRole): WarFront | null {
  if (!plan) return null;
  return plan.fronts.find((f) => f.targetPlayerId === playerId && (role === undefined || f.role === role)) ?? null;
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
    if (!p?.alive || p.isBarbarian) continue;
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

    // Blend score ratio and military power ratio anchored on their score/cities (not our own army!)
    const scoreRatio = ourScore / Math.max(1, p.score);
    const scorePowerEst = Math.max(12, p.score * 0.45);
    const cityGarrisonEst = theirCities.length * 10;
    const estTheirPower = Math.max(theirVisPower, scorePowerEst, cityGarrisonEst);
    const milRatio = Math.max(1, ourMilitaryPower) / Math.max(1, estTheirPower);
    const powerRatio = scoreRatio * 0.35 + milRatio * 0.65;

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
export function pickRallyCoord(view: PlayerView, ownCities: readonly CityView[], objectiveCoord: HexCoord): HexCoord {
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
 * Applies target-city stickiness (`currentTargetCityId`) and cached `cityIntel` so assaults
 * do not flip-flop mid-march and accurately account for fogged garrisons/walls.
 */
export function pickWarObjective(
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  targetPlayerId: number,
  knownEnemyCities: readonly CityView[],
  knownEnemyUnits: readonly UnitView[],
  currentTargetCityId?: number | null,
  cityIntel?: ReadonlyMap<number, CityIntelEntry>,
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
      const visGarrisonPower = knownEnemyUnits
        .filter((u) => u.ownerId === targetPlayerId && u.col === tc.col && u.row === tc.row)
        .reduce((acc, u) => acc + estimateUnitPower(u), 0);
      const intel = cityIntel?.get(tc.id);
      const garrisonPower =
        visGarrisonPower > 0 ? visGarrisonPower : intel?.ownerId === targetPlayerId ? intel.garrisonPower : 0;
      const hasWalls = tc.hasWalls || (intel?.ownerId === targetPlayerId && intel.hasWalls);
      const stickyBonus = currentTargetCityId != null && tc.id === currentTargetCityId ? 18 : 0;
      const priority =
        tc.size * 6 +
        stickyBonus -
        minDist * 2.5 -
        garrisonPower * 0.45 -
        (requiresNaval ? 14 : 0) -
        (hasWalls ? 6 : 0);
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
 * Picks the own city most threatened by `targetPlayerId` for a defensive front.
 * Returns null when that player has no visible unit within 5 hexes of our cities.
 */
export function pickDefensiveObjective(
  view: PlayerView,
  ownCities: readonly CityView[],
  enemyUnits: readonly UnitView[],
  targetPlayerId: number,
): WarObjective | null {
  const threats = enemyUnits.filter((u) => u.ownerId === targetPlayerId);
  let best: WarObjective | null = null;
  let bestThreats = 0;
  let bestNearest = Infinity;
  for (const city of [...ownCities].sort((a, b) => a.id - b.id)) {
    const near = threats.filter((u) => hexDistance(u, city, view.topology) <= 5);
    if (near.length === 0) continue;
    const nearest = Math.min(...near.map((u) => hexDistance(u, city, view.topology)));
    const better = near.length > bestThreats || (near.length === bestThreats && nearest < bestNearest);
    if (better) {
      bestThreats = near.length;
      bestNearest = nearest;
      best = {
        targetCityId: city.id,
        targetPlayerId,
        coord: { col: city.col, row: city.row },
        priority: near.length,
        requiresNaval: false,
      };
    }
  }
  return best;
}

/**
 * Sizes an assault group using cached `cityIntel` (and visible city wall status) when available,
 * ensuring we bring enough force to crack fortified/walled garrisons without exceeding empire cap.
 */
function sizeAssaultFromIntel(
  baseSize: number,
  obj: WarObjective,
  allEnemyCities: readonly CityView[],
  cityIntel?: ReadonlyMap<number, CityIntelEntry>,
): { targetAssaultSize: number; targetHasWalls: boolean } {
  if (obj.targetCityId === null) {
    return { targetAssaultSize: baseSize, targetHasWalls: false };
  }
  const city = allEnemyCities.find((c) => c.id === obj.targetCityId);
  const intel = cityIntel?.get(obj.targetCityId);
  const sameOwnerIntel = intel && intel.ownerId === obj.targetPlayerId ? intel : undefined;
  const targetHasWalls = Boolean(city?.hasWalls || sameOwnerIntel?.hasWalls);
  if (!sameOwnerIntel) {
    return {
      targetAssaultSize: Math.min(18, baseSize + (targetHasWalls ? 2 : 0)),
      targetHasWalls,
    };
  }
  const intelNeeded = Math.ceil(sameOwnerIntel.garrisonCount * 1.8) + (targetHasWalls ? 2 : 0);
  return {
    targetAssaultSize: Math.max(baseSize, Math.min(18, intelNeeded)),
    targetHasWalls,
  };
}

/**
 * Estimates our combined coalition power ratio against `target` by adding score-weighted
 * contributions from our allies and any living third-party civs observed at war with `target`.
 */
function computeCoalitionPowerRatio(
  target: NeighborAssessment,
  neighbors: readonly NeighborAssessment[],
  knownActiveWars?: ReadonlySet<string>,
): { coalitionRatio: number; targetFightingAnotherWar: boolean } {
  let extraScore = 0;
  let targetFightingAnotherWar = false;
  for (const other of neighbors) {
    if (other.playerId === target.playerId) continue;
    const warKey = `${Math.min(other.playerId, target.playerId)}:${Math.max(other.playerId, target.playerId)}`;
    const fightingTarget = knownActiveWars?.has(warKey) ?? false;
    if (fightingTarget) targetFightingAnotherWar = true;
    if (fightingTarget || other.relation === "alliance") {
      extraScore += other.theirScore * (fightingTarget ? 0.75 : 0.5);
    }
  }
  const coalitionBonus = extraScore / Math.max(1, target.theirScore);
  return {
    coalitionRatio: target.powerRatio + coalitionBonus,
    targetFightingAnotherWar,
  };
}

/**
 * Updates or creates the empire's persistent multi-front `WarPlan` based on current diplomatic
 * state, neighbor assessments, threat ranking, cached city intel, and coalition power.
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
  runawayPlayerId?: number | null,
  targetScoresOut?: { id: string; label: string; score: number; reason?: string }[],
  cityIntel?: ReadonlyMap<number, CityIntelEntry>,
  knownActiveWars?: ReadonlySet<string>,
): WarPlan | null {
  if (ownCities.length === 0) return null;

  const agg = personality?.aggression ?? 50;
  const activeWars = neighbors.filter((n) => n.relation === "war");
  const allEnemyCities = view.cities.filter((c) => c.ownerId !== view.self.id);
  const allEnemyUnits = view.units.filter((u) => u.ownerId !== view.self.id);
  const aggScale = 0.75 + ((agg - 50) / 50) * 0.2;
  const defaultAssaultSize = Math.max(3, Math.min(18, Math.floor(3 + ownCities.length * aggScale)));
  const prevStarted = (targetPlayerId: number, role: WarFrontRole): number =>
    findWarFront(currentPlan, targetPlayerId, role)?.startedTurn ?? view.turn;

  if (targetScoresOut) {
    const scoredTargets = neighbors
      .map((n) => {
        const isRunaway = runawayPlayerId != null && n.playerId === runawayPlayerId;
        const base =
          n.powerRatio * 20 -
          n.attitudeScore * 0.5 -
          n.nearestDist * 0.8 +
          (n.relation === "war" ? 30 : 0) +
          (isRunaway ? 25 : 0);
        return {
          id: `P${n.playerId}`,
          label: `P${n.playerId} (${n.relation}/${n.attitudeTier})`,
          score: base,
          reason: isRunaway ? "runaway_target" : `pwr=${n.powerRatio.toFixed(2)}`,
        };
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    for (let i = 0; i < Math.min(4, scoredTargets.length); i++) {
      targetScoresOut.push(scoredTargets[i]!);
    }
  }

  // 1. Active wars: build the multi-front plan.
  if (activeWars.length > 0) {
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

    const primaryTargetId = ranked[0]!.playerId;
    const prevPrimaryCityId = findWarFront(currentPlan, primaryTargetId, "offensive")?.objective.targetCityId ?? null;
    const primaryObj = pickWarObjective(
      view,
      landmasses,
      ownCities,
      primaryTargetId,
      allEnemyCities,
      allEnemyUnits,
      prevPrimaryCityId,
      cityIntel,
    );
    if (!primaryObj) return null;
    const primarySizing = sizeAssaultFromIntel(defaultAssaultSize, primaryObj, allEnemyCities, cityIntel);
    const primarySize = primarySizing.targetAssaultSize;
    const fronts: WarFront[] = [
      {
        targetPlayerId: primaryTargetId,
        role: "offensive",
        phase: "active",
        startedTurn: prevStarted(primaryTargetId, "offensive"),
        rallyCoord: pickRallyCoord(view, ownCities, primaryObj.coord),
        objective: primaryObj,
        requiresNaval: primaryObj.requiresNaval,
        targetAssaultSize: primarySize,
        targetHasWalls: primarySizing.targetHasWalls,
      },
    ];

    const landMilitary = ownUnits.filter(
      (u) =>
        isLandClass(UNIT_TYPES[u.type].unitClass) &&
        UNIT_TYPES[u.type].attack > 0 &&
        !UNIT_TYPES[u.type].canFoundCity &&
        !UNIT_TYPES[u.type].canWorkTiles,
    );

    // Secondary offensive front only with enough force to avoid weakening the primary.
    if (activeWars.length >= 2 && landMilitary.length >= primarySize * 1.6) {
      const secondary = ranked.find((w) => w.playerId !== primaryTargetId);
      if (secondary) {
        const prevSecCityId =
          findWarFront(currentPlan, secondary.playerId, "offensive")?.objective.targetCityId ?? null;
        const secObj = pickWarObjective(
          view,
          landmasses,
          ownCities,
          secondary.playerId,
          allEnemyCities,
          allEnemyUnits,
          prevSecCityId,
          cityIntel,
        );
        if (secObj) {
          const secSizing = sizeAssaultFromIntel(
            Math.max(2, Math.floor(primarySize * 0.75)),
            secObj,
            allEnemyCities,
            cityIntel,
          );
          fronts.push({
            targetPlayerId: secondary.playerId,
            role: "offensive",
            phase: "active",
            startedTurn: prevStarted(secondary.playerId, "offensive"),
            rallyCoord: pickRallyCoord(view, ownCities, secObj.coord),
            objective: secObj,
            requiresNaval: secObj.requiresNaval,
            targetAssaultSize: secSizing.targetAssaultSize,
            targetHasWalls: secSizing.targetHasWalls,
          });
        }
      }
    }

    // Remaining wars get a defensive front anchored on the threatened city.
    const engaged = new Set(fronts.map((f) => f.targetPlayerId));
    for (const war of ranked) {
      if (engaged.has(war.playerId)) continue;
      const defObj = pickDefensiveObjective(view, ownCities, allEnemyUnits, war.playerId);
      if (!defObj) continue;
      const threatCount = allEnemyUnits.filter(
        (u) => u.ownerId === war.playerId && hexDistance(u, defObj.coord, view.topology) <= 5,
      ).length;
      fronts.push({
        targetPlayerId: war.playerId,
        role: "defensive",
        phase: "active",
        startedTurn: prevStarted(war.playerId, "defensive"),
        rallyCoord: defObj.coord,
        objective: defObj,
        requiresNaval: false,
        targetAssaultSize: Math.max(2, 1 + threatCount),
      });
    }

    return { fronts };
  }

  // Personality-scaled war thresholds (tighter for Conquest victory push)
  const conquestBonus = victoryGoal === "conquest" ? 0.1 : 0;
  const keepRatio = Math.max(0.84, 0.94 - ((agg - 50) / 50) * 0.12 - conquestBonus * 0.5);
  const startRatio = Math.max(0.86, 1.06 - ((agg - 50) / 50) * 0.22 - conquestBonus);
  const minTurn = Math.max(6, 10 - Math.round(((agg - 50) / 50) * 4));
  const minCities = agg >= 55 ? 2 : 3;

  const hasNonAllied = neighbors.some((n) => n.relation !== "alliance");
  const canTargetFinalAlly = victoryGoal === "conquest" && view.turn >= 80 && !hasNonAllied;

  // 2. If currently mobilizing against a target, validate or cancel
  const mobilizeFront = currentPlan?.fronts.find((f) => f.role === "offensive" && f.phase === "mobilize");
  if (mobilizeFront) {
    const target = neighbors.find((n) => n.playerId === mobilizeFront.targetPlayerId);
    const isTargetRunaway = runawayPlayerId != null && mobilizeFront.targetPlayerId === runawayPlayerId;
    const blockedByFriendly =
      target?.attitudeTier === "friendly" && agg < 85 && !canTargetFinalAlly && !isTargetRunaway;
    const coal = target
      ? computeCoalitionPowerRatio(target, neighbors, knownActiveWars)
      : { coalitionRatio: 0, targetFightingAnotherWar: false };
    const effectiveKeepRatio = isTargetRunaway ? Math.max(0.55, keepRatio - 0.25) : keepRatio;
    const powerOk =
      target !== undefined &&
      (target.powerRatio >= effectiveKeepRatio ||
        (isTargetRunaway && target.powerRatio >= 0.5 && coal.coalitionRatio >= 0.9));
    if (
      target &&
      (target.relation !== "alliance" || canTargetFinalAlly) &&
      !blockedByFriendly &&
      powerOk &&
      view.turn - mobilizeFront.startedTurn <= 30
    ) {
      const obj = pickWarObjective(
        view,
        landmasses,
        ownCities,
        target.playerId,
        allEnemyCities,
        allEnemyUnits,
        mobilizeFront.objective.targetCityId,
        cityIntel,
      );
      if (obj) {
        const sizing = sizeAssaultFromIntel(defaultAssaultSize, obj, allEnemyCities, cityIntel);
        return {
          fronts: [
            {
              ...mobilizeFront,
              objective: obj,
              rallyCoord: pickRallyCoord(view, ownCities, obj.coord),
              requiresNaval: obj.requiresNaval,
              targetAssaultSize: sizing.targetAssaultSize,
              targetHasWalls: sizing.targetHasWalls,
            },
          ],
        };
      }
    }
  }

  // 3. Consider starting a new mobilization plan if we have a solid core empire and a vulnerable neighbor
  if (ownCities.length < minCities || view.turn < minTurn) return null;

  const landMilitary = ownUnits.filter(
    (u) =>
      isLandClass(UNIT_TYPES[u.type].unitClass) && UNIT_TYPES[u.type].attack > 0 && !UNIT_TYPES[u.type].canFoundCity,
  );
  const minMil = Math.max(2, ownCities.length + (agg >= 60 ? 0 : 1));
  if (landMilitary.length < minMil) return null;

  const hasAlly = neighbors.some((n) => n.relation === "alliance");
  const candidates = neighbors
    .filter((n) => {
      const isRunaway = runawayPlayerId != null && n.playerId === runawayPlayerId;
      const validRel =
        n.relation === "cease_fire" || n.relation === "peace" || (canTargetFinalAlly && n.relation === "alliance");
      if (!validRel) return false;
      if (n.turnsLeft !== 0) return false;
      if (n.visibleCities.length === 0) return false;
      if (!n.sameLandmass && n.nearestDist > 18) return false;
      // Respect Friendly attitude unless extremely aggressive, breaking final alliance, or stopping a runaway
      if (n.attitudeTier === "friendly" && !canTargetFinalAlly && !isRunaway) {
        if (agg < 85 || n.powerRatio < startRatio + 0.25) return false;
      }
      const { coalitionRatio, targetFightingAnotherWar } = computeCoalitionPowerRatio(n, neighbors, knownActiveWars);
      // Coalition dogpile: weaker civs can pile onto a snowballer when combined coalition power is competitive
      // or the snowballer is already overextended in another war.
      if (isRunaway) {
        if (n.powerRatio >= 0.55 && (coalitionRatio >= 0.95 || targetFightingAnotherWar)) {
          return true;
        }
      }
      // Opportunistic backstab against any neighbor already fighting another war
      const distractedAdj = targetFightingAnotherWar ? -0.18 : 0;
      const attAdj =
        n.attitudeTier === "furious"
          ? -0.1
          : n.attitudeTier === "annoyed"
            ? -0.05
            : n.attitudeTier === "pleased"
              ? 0.1
              : 0;
      const runawayAdj = isRunaway ? (hasAlly ? -0.35 : -0.22) : 0;
      const minThreshold = isRunaway ? 0.65 : targetFightingAnotherWar ? 0.78 : 0.95;
      return n.powerRatio >= Math.max(minThreshold, startRatio + attAdj + runawayAdj + distractedAdj);
    })
    .sort((a, b) => {
      const aRun = runawayPlayerId != null && a.playerId === runawayPlayerId ? 1 : 0;
      const bRun = runawayPlayerId != null && b.playerId === runawayPlayerId ? 1 : 0;
      if (bRun !== aRun) return bRun - aRun;
      return a.attitudeScore - b.attitudeScore || a.nearestDist - b.nearestDist || a.playerId - b.playerId;
    });

  const candidate = candidates[0];
  if (!candidate) return null;

  const obj = pickWarObjective(
    view,
    landmasses,
    ownCities,
    candidate.playerId,
    allEnemyCities,
    allEnemyUnits,
    null,
    cityIntel,
  );
  if (!obj) return null;
  const sizing = sizeAssaultFromIntel(defaultAssaultSize, obj, allEnemyCities, cityIntel);

  return {
    fronts: [
      {
        targetPlayerId: candidate.playerId,
        role: "offensive",
        phase: "mobilize",
        startedTurn: prevStarted(candidate.playerId, "offensive"),
        rallyCoord: pickRallyCoord(view, ownCities, obj.coord),
        objective: obj,
        requiresNaval: obj.requiresNaval,
        targetAssaultSize: sizing.targetAssaultSize,
        targetHasWalls: sizing.targetHasWalls,
      },
    ],
  };
}
