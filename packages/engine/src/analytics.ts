import {
  BUILDINGS,
  type BuildingId,
  countSmallWonders,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getTechBulbCost,
  listSmallWondersFromMask,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import { type CityTurnContext, createCityTurnContext, evaluateCity } from "./city";
import {
  areAllied,
  computeDiplomaticAttitude,
  getDiplomaticRelation,
  getEmbassyTechLeakDiscount,
  getTechCatchupDiscount,
  hasEmbassy,
  hasSharedVision,
} from "./diplomacy";
import {
  compareAscii,
  type GameState,
  type ObserverCitySummary,
  type ObserverDiploEdge,
  type ObserverPlayerSummary,
  type ObserverTelemetry,
  type ObserverUnitCountEntry,
} from "./state";
import { computePlayerScore } from "./world-systems";

export interface PlayerTurnSnapshot {
  readonly playerId: number;
  readonly alive: boolean;
  readonly score: number;
  readonly population: number;
  readonly cities: number;
  readonly militaryPower: number;
  readonly science: number;
  readonly gold: number;
  readonly culture: number;
  readonly landTiles: number;
}

export interface TurnHistoryRecord {
  readonly turn: number;
  readonly players: readonly PlayerTurnSnapshot[];
}

export interface PlayerHistoryPointView {
  readonly playerId: number;
  readonly alive: boolean;
  readonly score: number;
  /** Present only for self, Embassy/Alliance/Shared Vision nations, Game Over, or Observer POV. */
  readonly population?: number;
  readonly cities?: number;
  readonly militaryPower?: number;
  readonly science?: number;
  readonly gold?: number;
  readonly culture?: number;
  readonly landTiles?: number;
}

export interface TurnHistoryView {
  readonly turn: number;
  readonly players: readonly PlayerHistoryPointView[];
}

export type DemographicsMetricId =
  | "population"
  | "gnp"
  | "production"
  | "crop_yield"
  | "military_power"
  | "land_area"
  | "culture";

export interface DemographicsRow {
  readonly id: DemographicsMetricId;
  readonly label: string;
  readonly value: number;
  readonly rank: number;
  readonly totalCivs: number;
  readonly best: number;
  readonly average: number;
  readonly worst: number;
}

/**
 * Ruleset-derived military power score for `playerId` (zero hardcoded unit lists).
 * Scales with combat stats (`attack`, `defense`, `bombardRate`, `hitpoints`, `firepower`)
 * and unit veteran level.
 */
export function computeMilitaryPower(state: GameState, playerId: number): number {
  let total = 0;
  for (const unit of state.units.values()) {
    if (unit.ownerId !== playerId) continue;
    const def = UNIT_TYPES[unit.type];
    if (def.attack === 0 && def.defense <= 1 && def.bombardRate === 0) continue;
    const base = (def.attack * 2 + def.defense * 2 + def.bombardRate * 2 + def.hitpoints * 0.4) * def.firepower;
    const vetMult = 1 + 0.25 * unit.veteranLevel;
    total += base * vetMult;
  }
  return Math.round(total);
}

interface PlayerEconomyTotals {
  readonly population: number;
  readonly cities: number;
  readonly science: number;
  readonly grossGold: number;
  readonly food: number;
  readonly shields: number;
  readonly landTiles: number;
}

function computePlayerEconomyTotals(state: GameState, playerId: number, ctx?: CityTurnContext): PlayerEconomyTotals {
  let population = 0;
  let cities = 0;
  let science = 0;
  let grossGold = 0;
  let food = 0;
  let shields = 0;

  for (const city of state.cities.values()) {
    if (city.ownerId !== playerId) continue;
    cities += 1;
    population += city.size;
    const summary = evaluateCity(state, city, ctx);
    science += summary.scienceOutput;
    grossGold += summary.goldOutput;
    food += summary.foodOutput;
    shields += summary.shieldOutput;
  }

  let landTiles = 0;
  for (const tile of state.tiles) {
    if (tile.ownerId === playerId) landTiles += 1;
  }

  return { population, cities, science, grossGold, food, shields, landTiles };
}

/**
 * Deterministically appends (or updates for the current turn) a compact snapshot
 * for every non-barbarian civilization in ascending `playerId` order.
 */
export function recordTurnSnapshot(state: GameState): void {
  const playerIds = [...state.playerOrder]
    .filter((pid) => {
      const p = state.players.get(pid);
      return p !== undefined && !p.isBarbarian;
    })
    .sort((a, b) => a - b);

  const cityCtx = createCityTurnContext(state);
  const players: PlayerTurnSnapshot[] = playerIds.map((pid) => {
    const p = state.players.get(pid)!;
    if (!p.alive) {
      return {
        playerId: pid,
        alive: false,
        score: computePlayerScore(state, pid),
        population: 0,
        cities: 0,
        militaryPower: 0,
        science: 0,
        gold: 0,
        culture: p.culture,
        landTiles: 0,
      };
    }
    const econ = computePlayerEconomyTotals(state, pid, cityCtx);
    return {
      playerId: pid,
      alive: true,
      score: computePlayerScore(state, pid),
      population: econ.population,
      cities: econ.cities,
      militaryPower: computeMilitaryPower(state, pid),
      science: econ.science,
      gold: p.gold,
      culture: p.culture,
      landTiles: econ.landTiles,
    };
  });

  const record: TurnHistoryRecord = { turn: state.turn, players };
  const last = state.turnHistory[state.turnHistory.length - 1];
  if (last && last.turn === state.turn) {
    state.turnHistory[state.turnHistory.length - 1] = record;
  } else {
    state.turnHistory.push(record);
  }
}

/**
 * Computes Civ 4-style fog-safe Demographics rankings for `viewerId` across all alive
 * non-barbarian civilizations. Only exposes viewer's own value, rank (1..N), and
 * anonymous Best / Average / Worst aggregates.
 */
export function computeDemographics(state: GameState, viewerId: number): readonly DemographicsRow[] {
  const aliveIds = [...state.playerOrder]
    .filter((pid) => {
      const p = state.players.get(pid);
      return p?.alive && !p.isBarbarian;
    })
    .sort((a, b) => a - b);

  const participantIds = aliveIds.includes(viewerId) ? aliveIds : [...aliveIds, viewerId];
  const statsByPlayer = new Map<
    number,
    {
      population: number;
      gnp: number;
      production: number;
      crop_yield: number;
      military_power: number;
      land_area: number;
      culture: number;
    }
  >();

  const cityCtx = createCityTurnContext(state);
  for (const pid of participantIds) {
    const p = state.players.get(pid);
    if (!p?.alive) {
      statsByPlayer.set(pid, {
        population: 0,
        gnp: 0,
        production: 0,
        crop_yield: 0,
        military_power: 0,
        land_area: 0,
        culture: p?.culture ?? 0,
      });
      continue;
    }
    const econ = computePlayerEconomyTotals(state, pid, cityCtx);
    statsByPlayer.set(pid, {
      population: econ.population,
      gnp: econ.grossGold + econ.science,
      production: econ.shields,
      crop_yield: econ.food,
      military_power: computeMilitaryPower(state, pid),
      land_area: econ.landTiles,
      culture: p.culture,
    });
  }

  const metrics: readonly { readonly id: DemographicsMetricId; readonly label: string }[] = [
    { id: "population", label: "Population" },
    { id: "gnp", label: "GNP (Gold + Sci)" },
    { id: "production", label: "Production (Shields)" },
    { id: "crop_yield", label: "Crop Yield (Food)" },
    { id: "military_power", label: "Military Power" },
    { id: "land_area", label: "Land Area (Tiles)" },
    { id: "culture", label: "Culture" },
  ];

  const poolIds = aliveIds.length > 0 ? aliveIds : participantIds;
  const totalCivs = Math.max(1, poolIds.length);

  return metrics.map((m) => {
    const vals = poolIds.map((pid) => statsByPlayer.get(pid)![m.id]);
    const ownVal = statsByPlayer.get(viewerId)?.[m.id] ?? 0;
    let best = vals[0] ?? 0;
    let worst = vals[0] ?? 0;
    let sum = 0;
    let strictlyBetter = 0;
    for (const v of vals) {
      if (v > best) best = v;
      if (v < worst) worst = v;
      sum += v;
      if (v > ownVal) strictlyBetter += 1;
    }
    return {
      id: m.id,
      label: m.label,
      value: ownVal,
      rank: strictlyBetter + 1,
      totalCivs,
      best,
      average: Math.round(sum / totalCivs),
      worst,
    };
  });
}

/**
 * Projects `state.turnHistory` strictly respecting fog-of-war rules:
 * - Self: full series always visible.
 * - `omniscient` (Observer Replay POV) or `state.gameOver`: full series for all civs.
 * - Contacted rival without Embassy/Alliance/Shared Vision: `score` only.
 * - Contacted rival WITH Embassy, Alliance, or Shared Vision: full series.
 * - Uncontacted rival: omitted completely.
 */
export function projectTurnHistoryForPlayer(
  state: GameState,
  viewerId: number,
  omniscient = false,
): readonly TurnHistoryView[] {
  const revealAll = omniscient || state.gameOver;

  const canSeeFull = new Set<number>([viewerId]);
  const canSeeScore = new Set<number>([viewerId]);

  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || p.isBarbarian) continue;
    if (revealAll) {
      canSeeScore.add(pid);
      canSeeFull.add(pid);
      continue;
    }
    if (pid === viewerId) continue;
    const rel = getDiplomaticRelation(state, viewerId, pid);
    if (rel.state !== "no_contact") {
      canSeeScore.add(pid);
      if (
        hasEmbassy(state, viewerId, pid) ||
        hasSharedVision(state, pid, viewerId) ||
        areAllied(state, viewerId, pid)
      ) {
        canSeeFull.add(pid);
      }
    }
  }

  return state.turnHistory.map((rec) => {
    const players: PlayerHistoryPointView[] = [];
    for (const ps of rec.players) {
      if (!canSeeScore.has(ps.playerId)) continue;
      if (canSeeFull.has(ps.playerId)) {
        players.push({
          playerId: ps.playerId,
          alive: ps.alive,
          score: ps.score,
          population: ps.population,
          cities: ps.cities,
          militaryPower: ps.militaryPower,
          science: ps.science,
          gold: ps.gold,
          culture: ps.culture,
          landTiles: ps.landTiles,
        });
      } else {
        players.push({
          playerId: ps.playerId,
          alive: ps.alive,
          score: ps.score,
        });
      }
    }
    return { turn: rec.turn, players };
  });
}

function isCombatUnitType(type: UnitTypeId): boolean {
  const def = UNIT_TYPES[type];
  return def.attack > 0 || def.defense > 1 || def.bombardRate > 0;
}

/**
 * Pure read-only omniscient telemetry projection strictly for `buildObserverView()`
 * (AI Tournament mode & Replay Viewer). Never mutates `GameState` and never called by `buildPlayerView()`.
 */
export function computeObserverTelemetry(state: GameState): ObserverTelemetry {
  const civIds = [...state.playerOrder]
    .filter((pid) => {
      const p = state.players.get(pid);
      return p !== undefined && !p.isBarbarian;
    })
    .sort((a, b) => a - b);

  const landByPlayer = new Map<number, number>();
  for (const tile of state.tiles) {
    if (tile.ownerId !== null) {
      landByPlayer.set(tile.ownerId, (landByPlayer.get(tile.ownerId) ?? 0) + 1);
    }
  }

  const wonderCountByPlayer = new Map<number, number>();
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (p) wonderCountByPlayer.set(pid, countSmallWonders(p.smallWonderMask, false));
  }
  const wondersByCity = new Map<number, BuildingId[]>();
  for (const city of state.cities.values()) {
    const list = listSmallWondersFromMask(city.smallWonderMask, false);
    if (list.length > 0) wondersByCity.set(city.id, list);
  }

  const totalUnitsByPlayer = new Map<number, number>();
  const combatUnitsByPlayer = new Map<number, number>();
  const unitCountsMap = new Map<UnitTypeId, Map<number, number>>();
  for (const unit of state.units.values()) {
    totalUnitsByPlayer.set(unit.ownerId, (totalUnitsByPlayer.get(unit.ownerId) ?? 0) + 1);
    if (isCombatUnitType(unit.type)) {
      combatUnitsByPlayer.set(unit.ownerId, (combatUnitsByPlayer.get(unit.ownerId) ?? 0) + 1);
    }
    let byPlayer = unitCountsMap.get(unit.type);
    if (!byPlayer) {
      byPlayer = new Map<number, number>();
      unitCountsMap.set(unit.type, byPlayer);
    }
    byPlayer.set(unit.ownerId, (byPlayer.get(unit.ownerId) ?? 0) + 1);
  }

  const unitCounts: ObserverUnitCountEntry[] = [...unitCountsMap.entries()]
    .map(([type, byPlayer]) => {
      const countsByPlayer: Record<number, number> = {};
      let total = 0;
      for (const [pid, count] of [...byPlayer.entries()].sort((a, b) => a[0] - b[0])) {
        countsByPlayer[pid] = count;
        total += count;
      }
      return { type, countsByPlayer, total };
    })
    .sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      return compareAscii(a.type, b.type);
    });

  // Pre-evaluate every city once for both per-civ economy and city summaries
  const cityEconByPlayer = new Map<
    number,
    {
      cities: number;
      population: number;
      foodPerTurn: number;
      shieldsPerTurn: number;
      tradePerTurn: number;
      sciencePerTurn: number;
      grossGoldPerTurn: number;
      buildingUpkeep: number;
      unitGoldUpkeep: number;
      culturePerTurn: number;
    }
  >();

  const obsCityCtx = createCityTurnContext(state);
  const cities: ObserverCitySummary[] = [];
  for (const city of [...state.cities.values()].sort((a, b) => a.id - b.id)) {
    const owner = state.players.get(city.ownerId);
    const nationId = owner?.nationId ?? null;
    const summary = evaluateCity(state, city, obsCityCtx);

    let acc = cityEconByPlayer.get(city.ownerId);
    if (!acc) {
      acc = {
        cities: 0,
        population: 0,
        foodPerTurn: 0,
        shieldsPerTurn: 0,
        tradePerTurn: 0,
        sciencePerTurn: 0,
        grossGoldPerTurn: 0,
        buildingUpkeep: 0,
        unitGoldUpkeep: 0,
        culturePerTurn: 0,
      };
      cityEconByPlayer.set(city.ownerId, acc);
    }
    acc.cities += 1;
    acc.population += city.size;
    acc.foodPerTurn += summary.foodOutput;
    acc.shieldsPerTurn += summary.shieldOutput;
    acc.tradePerTurn += summary.tradeOutput;
    if (owner && owner.government !== "anarchy" && !summary.inDisorder) {
      acc.sciencePerTurn += summary.scienceOutput;
    }
    if (!summary.inDisorder) {
      acc.grossGoldPerTurn += summary.goldOutput;
    }
    acc.buildingUpkeep += summary.buildingUpkeep;
    acc.unitGoldUpkeep += summary.unitGoldUpkeep;
    acc.culturePerTurn += summary.culturePerTurn;

    let turnsToComplete: number | null = null;
    if (city.production.kind === "building" && BUILDINGS[city.production.id].isCapitalization) {
      turnsToComplete = null;
    } else {
      const cost =
        city.production.kind === "unit"
          ? getEffectiveUnitBuildCost(city.production.id, nationId)
          : getEffectiveBuildingBuildCost(city.production.id, nationId);
      const rem = Math.max(0, cost - city.shieldStock);
      if (rem <= 0) turnsToComplete = 1;
      else if (summary.shieldSurplus > 0) turnsToComplete = Math.ceil(rem / summary.shieldSurplus);
    }

    cities.push({
      id: city.id,
      name: city.name,
      ownerId: city.ownerId,
      col: city.col,
      row: city.row,
      size: city.size,
      foodSurplus: summary.foodSurplus,
      shieldSurplus: summary.shieldSurplus,
      scienceOutput: summary.scienceOutput,
      goldOutput: summary.goldOutput,
      culture: city.culture,
      culturePerTurn: summary.culturePerTurn,
      production: city.production,
      turnsToComplete,
      wonders: wondersByCity.get(city.id) ?? [],
      inDisorder: summary.inDisorder,
      celebrating: summary.celebrating,
    });
  }

  const players: ObserverPlayerSummary[] = civIds.map((pid) => {
    const p = state.players.get(pid)!;
    const acc = cityEconByPlayer.get(pid);
    let researchProgressPct = 0;
    if (p.alive && p.currentResearch) {
      const catchupDisc = getTechCatchupDiscount(state, pid, p.currentResearch);
      const leakDisc = getEmbassyTechLeakDiscount(state, pid, p.currentResearch);
      const cost = getTechBulbCost(p.currentResearch, p.knownTechs.size, Math.max(catchupDisc, leakDisc));
      researchProgressPct = cost > 0 ? Math.min(100, Math.round((p.researchBulbs / cost) * 100)) : 100;
    }

    const grossGold = acc?.grossGoldPerTurn ?? 0;
    const netGold = grossGold - (acc?.buildingUpkeep ?? 0) - (acc?.unitGoldUpkeep ?? 0);

    return {
      playerId: pid,
      alive: p.alive,
      score: computePlayerScore(state, pid),
      cities: p.alive ? (acc?.cities ?? 0) : 0,
      population: p.alive ? (acc?.population ?? 0) : 0,
      foodPerTurn: p.alive ? (acc?.foodPerTurn ?? 0) : 0,
      shieldsPerTurn: p.alive ? (acc?.shieldsPerTurn ?? 0) : 0,
      tradePerTurn: p.alive ? (acc?.tradePerTurn ?? 0) : 0,
      sciencePerTurn: p.alive ? (acc?.sciencePerTurn ?? 0) : 0,
      grossGoldPerTurn: p.alive ? grossGold : 0,
      netGoldPerTurn: p.alive ? netGold : 0,
      gold: p.gold,
      culture: p.culture,
      culturePerTurn: p.alive ? (acc?.culturePerTurn ?? 0) : 0,
      landTiles: p.alive ? (landByPlayer.get(pid) ?? 0) : 0,
      militaryPower: p.alive ? computeMilitaryPower(state, pid) : 0,
      totalUnits: p.alive ? (totalUnitsByPlayer.get(pid) ?? 0) : 0,
      combatUnits: p.alive ? (combatUnitsByPlayer.get(pid) ?? 0) : 0,
      government: p.government,
      anarchyTurnsLeft: p.anarchyTurnsLeft,
      techCount: p.knownTechs.size,
      currentResearch: p.currentResearch,
      researchProgressPct,
      wonderCount: wonderCountByPlayer.get(pid) ?? 0,
    };
  });

  const diplomacyMatrix: ObserverDiploEdge[] = [];
  for (const fromId of civIds) {
    for (const toId of civIds) {
      if (fromId === toId) continue;
      const rel = getDiplomaticRelation(state, fromId, toId);
      diplomacyMatrix.push({
        fromPlayerId: fromId,
        toPlayerId: toId,
        state: rel.state,
        turnsLeft: rel.turnsLeft,
        hasEmbassy: hasEmbassy(state, fromId, toId),
        sharesVision: hasSharedVision(state, fromId, toId),
        attitude: computeDiplomaticAttitude(state, fromId, toId),
      });
    }
  }

  return {
    players,
    unitCounts,
    diplomacyMatrix,
    cities,
  };
}
