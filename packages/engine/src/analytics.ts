import { UNIT_TYPES } from "@metis/shared";
import { evaluateCity } from "./city";
import { areAllied, getDiplomaticRelation, hasEmbassy, hasSharedVision } from "./diplomacy";
import type { GameState } from "./state";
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

function computePlayerEconomyTotals(state: GameState, playerId: number): PlayerEconomyTotals {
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
    const summary = evaluateCity(state, city);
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
    const econ = computePlayerEconomyTotals(state, pid);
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
      return p !== undefined && p.alive && !p.isBarbarian;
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

  for (const pid of participantIds) {
    const p = state.players.get(pid);
    if (!p || !p.alive) {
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
    const econ = computePlayerEconomyTotals(state, pid);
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
