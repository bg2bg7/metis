import type { CityView, PlayerView, UnitView } from "@arete/engine";
import {
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
} from "@arete/shared";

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
 * neighbor assessments, and military readiness.
 */
export function updateWarPlan(
  currentPlan: WarPlan | null,
  view: PlayerView,
  landmasses: Int32Array,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  neighbors: readonly NeighborAssessment[],
): WarPlan | null {
  if (ownCities.length === 0) return null;

  const activeWars = neighbors.filter((n) => n.relation === "war");
  const allEnemyCities = view.cities.filter((c) => c.ownerId !== view.self.id);
  const allEnemyUnits = view.units.filter((u) => u.ownerId !== view.self.id);

  // 1. If already at war with someone, ensure we have an active WarPlan targeting the closest/most urgent war opponent
  if (activeWars.length > 0) {
    const keepCurrent =
      currentPlan && activeWars.some((w) => w.playerId === currentPlan.targetPlayerId)
        ? currentPlan.targetPlayerId
        : activeWars[0]!.playerId;
    const obj = pickWarObjective(view, landmasses, ownCities, keepCurrent, allEnemyCities, allEnemyUnits);
    if (!obj) return null;
    const rallyCoord = pickRallyCoord(view, ownCities, obj.coord);
    const targetAssaultSize = Math.max(4, Math.min(10, 3 + Math.floor(ownCities.length * 0.8)));
    return {
      targetPlayerId: keepCurrent,
      phase: "active",
      startedTurn: currentPlan?.targetPlayerId === keepCurrent ? currentPlan.startedTurn : view.turn,
      rallyCoord,
      primaryObjective: obj,
      requiresNaval: obj.requiresNaval,
      targetAssaultSize,
    };
  }

  // 2. If currently mobilizing against a target, validate or cancel
  if (currentPlan && currentPlan.phase === "mobilize") {
    const target = neighbors.find((n) => n.playerId === currentPlan.targetPlayerId);
    if (
      target &&
      target.relation !== "alliance" &&
      target.powerRatio >= 1.05 &&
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
  if (ownCities.length < 3 || view.turn < 15) return null;

  const landMilitary = ownUnits.filter(
    (u) => isLandClass(UNIT_TYPES[u.type].unitClass) && UNIT_TYPES[u.type].attack > 0 && !UNIT_TYPES[u.type].canFoundCity,
  );
  if (landMilitary.length < ownCities.length + 2) return null;

  const candidate = neighbors.find(
    (n) =>
      (n.relation === "cease_fire" || n.relation === "peace") &&
      n.turnsLeft === 0 &&
      n.powerRatio >= 1.25 &&
      n.visibleCities.length > 0 &&
      (n.sameLandmass || n.nearestDist <= 18),
  );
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
    targetAssaultSize: Math.max(4, Math.min(9, 3 + Math.floor(ownCities.length * 0.75))),
  };
}
