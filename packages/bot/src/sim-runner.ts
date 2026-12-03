import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  buildPlayerView,
  computePlayerScore,
  createGameState,
  evaluateCity,
  type GameEvent,
  type GameReplayLog,
  type GameState,
  hashGameState,
  resolveTurn,
  stringifyReplayLog,
  stringifySaveSnapshot,
  type TurnOrders,
} from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  getTechDepth,
  LEADERS,
  type LeaderId,
  MAP_SIZE_PRESETS,
  type MapGenParams,
  type MapScriptId,
  type NationId,
  resolveMapScriptId,
} from "@metis/shared";
import { HeuristicAgent, HeuristicBot } from "./bot-client";
import { formatDecisionTraceSummary, type TurnDecisionTrace } from "./decision-trace";
import { StrategicAgent, StrategicBot } from "./strategic-agent";

export type BotKind = "strategic" | "heuristic";

export interface HeadlessSimOptions {
  readonly seed: number;
  readonly turns: number;
  readonly botCount: number;
  readonly width?: number;
  readonly height?: number;
  readonly mapGen?: Partial<MapGenParams>;
  /** Optional explicit per-seat Nation/Leader assignments (used by `--benchmark-leaders`). */
  readonly seatLeaders?: readonly { readonly nationId?: NationId; readonly leaderId?: LeaderId }[];
  /** Defaults to `"strategic"` (Milestone 10 AI). Optionally pass per-seat array for A/B benchmarks. */
  readonly botKinds?: BotKind | readonly BotKind[];
  /** Enable opt-in `DecisionTrace` capture on `StrategicBot` agents. */
  readonly trace?: boolean;
  readonly traceCapacity?: number;
}

export interface HeadlessSimResult {
  readonly state: GameState;
  readonly replayLog: GameReplayLog | null;
  readonly traces?: ReadonlyMap<number, readonly TurnDecisionTrace[]>;
}

export async function runHeadlessSimulationWithReplay(options: HeadlessSimOptions): Promise<HeadlessSimResult> {
  return new Promise<HeadlessSimResult>((resolve) => {
    const strategicBots = new Map<number, StrategicBot>();
    const room = new GameRoom({
      minPlayers: options.botCount,
      config: {
        seed: options.seed,
        width: options.width ?? 28,
        height: options.height ?? 20,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: options.turns,
        mapGen: options.mapGen,
      },
      onGameOver(finalState) {
        let traces: Map<number, readonly TurnDecisionTrace[]> | undefined;
        if (options.trace) {
          traces = new Map();
          for (const [pid, bot] of strategicBots) {
            traces.set(pid, bot.agent.getDecisionTraces());
          }
        }
        resolve({
          state: finalState,
          replayLog: room.exportReplayLog(),
          ...(traces ? { traces } : {}),
        });
      },
    });

    const defaultBrain: BotKind = "strategic";

    for (let i = 1; i <= options.botCount; i++) {
      const pair = createMemoryTransportPair(`bot-${i}`);
      room.attachConnection(pair.server);
      const kind: BotKind = Array.isArray(options.botKinds)
        ? (options.botKinds[i - 1] ?? defaultBrain)
        : (options.botKinds ?? defaultBrain);
      const seat = options.seatLeaders?.[i - 1];
      const label = seat?.leaderId
        ? LEADERS[seat.leaderId].name
        : Array.isArray(options.botKinds)
          ? `${kind === "strategic" ? "Strat" : "Heur"}-${i}`
          : `Bot-${i}`;
      if (kind === "heuristic") {
        const bot = new HeuristicBot(label, pair.client);
        bot.start();
      } else {
        const bot = new StrategicBot(label, pair.client, {
          ...seat,
          traceEnabled: options.trace,
          traceCapacity: options.traceCapacity ?? Math.max(64, options.turns),
        });
        strategicBots.set(i, bot);
        bot.start();
      }
    }
  });
}

export async function runHeadlessSimulation(options: HeadlessSimOptions): Promise<GameState> {
  const { state } = await runHeadlessSimulationWithReplay(options);
  return state;
}

export const DEFAULT_BENCHMARK_SCRIPTS: readonly MapScriptId[] = ["pangaea", "lakes"];
export const DEFAULT_BENCHMARK_SIZE = MAP_SIZE_PRESETS.large;
export const DEFAULT_BENCHMARK_CIVS = 6;

export interface BenchmarkSeedSummary {
  readonly script: MapScriptId;
  readonly seed: number;
  readonly stateHash: string;
  readonly winnerName: string;
  readonly strategicAvgScore: number;
  readonly heuristicAvgScore: number;
  readonly strategicAvgCities: number;
  readonly heuristicAvgCities: number;
  readonly strategicAvgPop: number;
  readonly heuristicAvgPop: number;
  readonly strategicAvgTechs: number;
  readonly heuristicAvgTechs: number;
}

/**
 * Runs head-to-head A/B benchmarks pitting `StrategicBot` against `HeuristicBot`
 * across competitive map scripts (default: Pangaea & Lakes, Large 64x42, 6 civs — 3 Strategic vs. 3 Heuristic).
 */
export async function runHeadlessBenchmark(options: {
  readonly seeds: readonly number[];
  readonly turns: number;
  readonly scripts?: readonly MapScriptId[];
  readonly botCount?: number;
  readonly width?: number;
  readonly height?: number;
  readonly mapGen?: Partial<MapGenParams>;
}): Promise<BenchmarkSeedSummary[]> {
  const scripts: readonly MapScriptId[] = options.scripts
    ? options.scripts
    : options.mapGen?.script
      ? [options.mapGen.script]
      : DEFAULT_BENCHMARK_SCRIPTS;
  const botCount = options.botCount ?? DEFAULT_BENCHMARK_CIVS;
  const width = options.width ?? DEFAULT_BENCHMARK_SIZE.width;
  const height = options.height ?? DEFAULT_BENCHMARK_SIZE.height;
  const botKinds: BotKind[] = Array.from({ length: botCount }, (_, idx) => (idx % 2 === 0 ? "strategic" : "heuristic"));

  const summaries: BenchmarkSeedSummary[] = [];
  for (const script of scripts) {
    for (const seed of options.seeds) {
      const { state } = await runHeadlessSimulationWithReplay({
        seed,
        turns: options.turns,
        botCount,
        botKinds,
        width,
        height,
        mapGen: { ...options.mapGen, script },
      });

      let sScore = 0;
      let hScore = 0;
      let sCities = 0;
      let hCities = 0;
      let sPop = 0;
      let hPop = 0;
      let sTechs = 0;
      let hTechs = 0;
      let sCount = 0;
      let hCount = 0;

      for (const pid of state.playerOrder) {
        const p = state.players.get(pid)!;
        const cities = [...state.cities.values()].filter((c) => c.ownerId === pid);
        const pop = cities.reduce((acc, c) => acc + c.size, 0);
        const score = computePlayerScore(state, pid);
        if (p.name.startsWith("Strat")) {
          sScore += score;
          sCities += cities.length;
          sPop += pop;
          sTechs += p.knownTechs.size;
          sCount++;
        } else {
          hScore += score;
          hCities += cities.length;
          hPop += pop;
          hTechs += p.knownTechs.size;
          hCount++;
        }
      }

      const winner =
        state.winnerId !== null ? (state.players.get(state.winnerId)?.name ?? `P${state.winnerId}`) : "None";
      summaries.push({
        script,
        seed,
        stateHash: hashGameState(state),
        winnerName: winner,
        strategicAvgScore: sScore / Math.max(1, sCount),
        heuristicAvgScore: hScore / Math.max(1, hCount),
        strategicAvgCities: sCities / Math.max(1, sCount),
        heuristicAvgCities: hCities / Math.max(1, hCount),
        strategicAvgPop: sPop / Math.max(1, sCount),
        heuristicAvgPop: hPop / Math.max(1, hCount),
        strategicAvgTechs: sTechs / Math.max(1, sCount),
        heuristicAvgTechs: hTechs / Math.max(1, hCount),
      });
    }
  }
  return summaries;
}

export interface LeaderBenchmarkRow {
  readonly leaderId: LeaderId;
  readonly leaderName: string;
  readonly archetype: string;
  readonly games: number;
  readonly wins: number;
  readonly avgScore: number;
  readonly avgCities: number;
  readonly avgPop: number;
  readonly avgTechs: number;
  readonly avgWonders: number;
}

export interface BenchmarkGateOptions {
  readonly minWinRate?: number;
  readonly minScoreRatio?: number;
  readonly maxMsPerTurn?: number;
}

export interface BenchmarkGateResult {
  readonly passed: boolean;
  readonly matches: number;
  readonly strategicWins: number;
  readonly winRate: number;
  readonly strategicAvgScore: number;
  readonly heuristicAvgScore: number;
  readonly scoreRatio: number;
  readonly msPerTurn: number;
  readonly failures: readonly string[];
}

/** Strict pass/fail gate for the StrategicBot-vs-HeuristicBot A/B benchmark. */
export function evaluateBenchmarkGate(
  summaries: readonly BenchmarkSeedSummary[],
  elapsedMs: number,
  turns: number,
  opts: BenchmarkGateOptions = {},
): BenchmarkGateResult {
  const minWinRate = opts.minWinRate ?? 0.6;
  const minScoreRatio = opts.minScoreRatio ?? 1.0;
  const maxMsPerTurn = opts.maxMsPerTurn ?? 120;
  const matches = summaries.length;
  const strategicWins = summaries.filter((s) => s.winnerName.startsWith("Strat")).length;
  const winRate = matches > 0 ? strategicWins / matches : 0;
  const strategicAvgScore = matches > 0 ? summaries.reduce((a, s) => a + s.strategicAvgScore, 0) / matches : 0;
  const heuristicAvgScore = matches > 0 ? summaries.reduce((a, s) => a + s.heuristicAvgScore, 0) / matches : 0;
  const scoreRatio =
    heuristicAvgScore > 0 ? strategicAvgScore / heuristicAvgScore : strategicAvgScore > 0 ? Infinity : 1;
  const msPerTurn = elapsedMs / Math.max(1, matches * turns);

  const failures: string[] = [];
  if (winRate < minWinRate) {
    failures.push(`win rate ${(winRate * 100).toFixed(1)}% < ${(minWinRate * 100).toFixed(1)}%`);
  }
  if (strategicAvgScore < heuristicAvgScore * minScoreRatio) {
    failures.push(
      `score ratio ${scoreRatio.toFixed(2)} < ${minScoreRatio.toFixed(2)} (Strategic ${strategicAvgScore.toFixed(1)} vs Heuristic ${heuristicAvgScore.toFixed(1)})`,
    );
  }
  if (msPerTurn > maxMsPerTurn) {
    failures.push(`${msPerTurn.toFixed(1)} ms/turn > ${maxMsPerTurn} ms/turn`);
  }
  return {
    passed: failures.length === 0,
    matches,
    strategicWins,
    winRate,
    strategicAvgScore,
    heuristicAvgScore,
    scoreRatio,
    msPerTurn,
    failures,
  };
}

export interface LeaderGateResult {
  readonly passed: boolean;
  readonly games: number;
  readonly scoreSpreadPct: number;
  readonly msPerTurn: number;
  readonly failures: readonly string[];
}

/** Strict pass/fail gate for leader-personality differentiation and CPU budget. */
export function evaluateLeaderGate(
  rows: readonly LeaderBenchmarkRow[],
  elapsedMs: number,
  turns: number,
  opts: { readonly minScoreSpreadPct?: number; readonly maxMsPerTurn?: number } = {},
): LeaderGateResult {
  const minScoreSpreadPct = opts.minScoreSpreadPct ?? 0.03;
  const maxMsPerTurn = opts.maxMsPerTurn ?? 120;
  const games = rows[0]?.games ?? 0;
  const scores = rows.map((r) => r.avgScore);
  const minScore = scores.length > 0 ? Math.min(...scores) : 0;
  const maxScore = scores.length > 0 ? Math.max(...scores) : 0;
  const scoreSpreadPct = minScore > 0 ? (maxScore - minScore) / minScore : 0;
  const msPerTurn = elapsedMs / Math.max(1, games * turns);

  const failures: string[] = [];
  if (rows.some((r) => r.games === 0)) {
    failures.push("one or more leaders played zero games");
  }
  if (scoreSpreadPct < minScoreSpreadPct) {
    failures.push(`score spread ${(scoreSpreadPct * 100).toFixed(1)}% < ${(minScoreSpreadPct * 100).toFixed(1)}%`);
  }
  if (msPerTurn > maxMsPerTurn) {
    failures.push(`${msPerTurn.toFixed(1)} ms/turn > ${maxMsPerTurn} ms/turn`);
  }
  return { passed: failures.length === 0, games, scoreSpreadPct, msPerTurn, failures };
}

/**
 * Runs multi-seed leader personality benchmarks pitting 6 contrasting leaders
 * (`StrategicBot`) across Pangaea & Lakes (Large 64x42) and aggregates per-leader telemetry.
 */
export async function runLeaderBenchmark(options: {
  readonly seeds: readonly number[];
  readonly turns: number;
  readonly scripts?: readonly MapScriptId[];
  readonly leaders?: readonly LeaderId[];
  readonly width?: number;
  readonly height?: number;
  readonly mapGen?: Partial<MapGenParams>;
}): Promise<LeaderBenchmarkRow[]> {
  const scripts: readonly MapScriptId[] = options.scripts
    ? options.scripts
    : options.mapGen?.script
      ? [options.mapGen.script]
      : DEFAULT_BENCHMARK_SCRIPTS;
  const width = options.width ?? DEFAULT_BENCHMARK_SIZE.width;
  const height = options.height ?? DEFAULT_BENCHMARK_SIZE.height;
  const roster: readonly LeaderId[] = options.leaders ?? [
    "alexander",
    "gandhi",
    "ramesses_ii",
    "elizabeth",
    "bismarck",
    "roosevelt",
  ];
  const stats = new Map<
    LeaderId,
    { games: number; wins: number; score: number; cities: number; pop: number; techs: number; wonders: number }
  >();
  for (const lid of roster) {
    stats.set(lid, { games: 0, wins: 0, score: 0, cities: 0, pop: 0, techs: 0, wonders: 0 });
  }

  for (const script of scripts) {
    for (const seed of options.seeds) {
      const seatLeaders = roster.map((leaderId) => ({
        nationId: LEADERS[leaderId].nationId,
        leaderId,
      }));
      const { state } = await runHeadlessSimulationWithReplay({
        seed,
        turns: options.turns,
        botCount: roster.length,
        seatLeaders,
        width,
        height,
        mapGen: { ...options.mapGen, script },
      });

      for (const pid of state.playerOrder) {
        const p = state.players.get(pid)!;
        if (!p.leaderId || !stats.has(p.leaderId)) continue;
        const s = stats.get(p.leaderId)!;
        const cities = [...state.cities.values()].filter((c) => c.ownerId === pid);
        const wonders = [...state.builtWonders.values()].filter((w) => w.ownerId === pid).length;
        s.games++;
        if (state.winnerId === pid) s.wins++;
        s.score += computePlayerScore(state, pid);
        s.cities += cities.length;
        s.pop += cities.reduce((acc, c) => acc + c.size, 0);
        s.techs += p.knownTechs.size;
        s.wonders += wonders;
      }
    }
  }

  return roster.map((leaderId) => {
    const s = stats.get(leaderId)!;
    const g = Math.max(1, s.games);
    return {
      leaderId,
      leaderName: LEADERS[leaderId].name,
      archetype: LEADERS[leaderId].personality.archetype,
      games: s.games,
      wins: s.wins,
      avgScore: s.score / g,
      avgCities: s.cities / g,
      avgPop: s.pop / g,
      avgTechs: s.techs / g,
      avgWonders: s.wonders / g,
    };
  });
}

export interface ProfileMilestoneSnapshot {
  readonly turn: number;
  readonly aliveCivs: number;
  readonly leaderTechs: number;
  readonly avgTechs: number;
  readonly maxTechDepth: number;
  readonly leaderSciencePerTurn: number;
  readonly avgSciencePerTurn: number;
  readonly totalCities: number;
  readonly totalPop: number;
  readonly totalUnits: number;
  readonly totalLibraries: number;
  readonly totalUniversities: number;
  readonly totalWonders: number;
  readonly governments: readonly string[];
}

export interface PerformanceProfileResult {
  readonly script: MapScriptId;
  readonly seed: number;
  readonly botKind: BotKind;
  readonly width: number;
  readonly height: number;
  readonly botCount: number;
  readonly turnsCompleted: number;
  readonly winnerName: string;
  readonly stateHash: string;
  readonly mapgenMs: number;
  readonly buildPlayerViewMs: number;
  readonly agentMs: number;
  readonly resolveTurnMs: number;
  readonly totalMs: number;
  readonly msPerTurn: number;
  readonly milestones: readonly ProfileMilestoneSnapshot[];
}

/**
 * Runs a deterministic headless simulation with per-phase CPU instrumentation
 * and milestone AI progression snapshots (default: Turns 50, 100, 150, 200).
 */
export function runPerformanceProfile(options: {
  readonly seed: number;
  readonly turns: number;
  readonly botCount?: number;
  readonly width?: number;
  readonly height?: number;
  readonly script?: MapScriptId;
  readonly botKind?: BotKind;
  readonly milestoneTurns?: readonly number[];
}): PerformanceProfileResult {
  const botCount = options.botCount ?? 4;
  const width = options.width ?? 40;
  const height = options.height ?? 28;
  const script = options.script ?? "pangaea";
  const botKind = options.botKind ?? "strategic";
  const milestoneSet = new Set(options.milestoneTurns ?? [50, 100, 150, 200]);

  const tStart = performance.now();
  const state = createGameState(
    {
      seed: options.seed,
      width,
      height,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: options.turns,
      mapGen: { script },
    },
    Array.from({ length: botCount }, (_, i) => ({ id: i + 1, name: `Bot-${i + 1}`, isBot: true })),
  );
  const mapgenMs = performance.now() - tStart;

  const agents = new Map<number, StrategicAgent | HeuristicAgent>();
  for (const pid of state.playerOrder) {
    agents.set(pid, botKind === "heuristic" ? new HeuristicAgent(`Bot-${pid}`) : new StrategicAgent(`Bot-${pid}`));
  }

  let buildPlayerViewMs = 0;
  let agentMs = 0;
  let resolveTurnMs = 0;
  let lastEvents: readonly GameEvent[] = [];
  const milestones: ProfileMilestoneSnapshot[] = [];

  const captureMilestone = (turnNum: number) => {
    let aliveCivs = 0;
    let leaderTechs = 0;
    let sumTechs = 0;
    let maxTechDepth = 0;
    let leaderSci = 0;
    let sumSci = 0;
    let totalCities = 0;
    let totalPop = 0;
    let totalLibraries = 0;
    let totalUniversities = 0;
    const govs = new Set<string>();

    for (const pid of state.playerOrder) {
      const p = state.players.get(pid)!;
      if (!p.alive) continue;
      aliveCivs++;
      const tCount = p.knownTechs.size;
      sumTechs += tCount;
      if (tCount > leaderTechs) leaderTechs = tCount;
      for (const tid of p.knownTechs) {
        const d = getTechDepth(tid);
        if (d > maxTechDepth) maxTechDepth = d;
      }
      govs.add(p.government);
      let pSci = 0;
      for (const c of state.cities.values()) {
        if (c.ownerId !== pid) continue;
        totalCities++;
        totalPop += c.size;
        if (c.buildings.has("library")) totalLibraries++;
        if (c.buildings.has("university")) totalUniversities++;
        const ev = evaluateCity(state, c);
        if (p.government !== "anarchy" && !ev.inDisorder) {
          pSci += ev.scienceOutput;
        }
      }
      sumSci += pSci;
      if (pSci > leaderSci) leaderSci = pSci;
    }

    milestones.push({
      turn: turnNum,
      aliveCivs,
      leaderTechs,
      avgTechs: sumTechs / Math.max(1, aliveCivs),
      maxTechDepth,
      leaderSciencePerTurn: leaderSci,
      avgSciencePerTurn: sumSci / Math.max(1, aliveCivs),
      totalCities,
      totalPop,
      totalUnits: state.units.size,
      totalLibraries,
      totalUniversities,
      totalWonders: state.builtWonders.size,
      governments: [...govs].sort(),
    });
  };

  for (let t = 0; t < options.turns && !state.gameOver; t++) {
    const orders = new Map<number, TurnOrders>();
    for (const pid of state.playerOrder) {
      if (!state.players.get(pid)!.alive) continue;
      const tv0 = performance.now();
      const view = buildPlayerView(state, pid);
      const tv1 = performance.now();
      const ord = agents.get(pid)!.decideTurn(view, lastEvents);
      const tv2 = performance.now();
      buildPlayerViewMs += tv1 - tv0;
      agentMs += tv2 - tv1;
      orders.set(pid, ord);
    }
    const tr0 = performance.now();
    lastEvents = resolveTurn(state, orders).events;
    resolveTurnMs += performance.now() - tr0;

    const completedTurn = state.turn - 1;
    if (milestoneSet.has(completedTurn)) {
      captureMilestone(completedTurn);
    }
  }

  const turnsCompleted = state.turn - 1;
  if (milestones.length === 0 || milestones[milestones.length - 1]!.turn !== turnsCompleted) {
    captureMilestone(turnsCompleted);
  }

  const totalMs = performance.now() - tStart;
  const winnerName =
    state.winnerId !== null ? (state.players.get(state.winnerId)?.name ?? `P${state.winnerId}`) : "None";

  return {
    script,
    seed: options.seed,
    botKind,
    width,
    height,
    botCount,
    turnsCompleted,
    winnerName,
    stateHash: hashGameState(state),
    mapgenMs,
    buildPlayerViewMs,
    agentMs,
    resolveTurnMs,
    totalMs,
    msPerTurn: totalMs / Math.max(1, turnsCompleted),
    milestones,
  };
}

if (import.meta.main) {
  const getArg = (name: string, fallback: string): string => {
    const idx = process.argv.indexOf(`--${name}`);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
  };
  const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);

  const explicitScript = process.argv.includes("--script");
  const script = resolveMapScriptId(getArg("script", "pangaea"));
  const benchmarkScripts: readonly MapScriptId[] = explicitScript ? [script] : DEFAULT_BENCHMARK_SCRIPTS;
  const turns = Number(getArg("turns", "50"));
  const gate = hasFlag("gate");
  const maxMsPerTurn = Number(getArg("max-ms-per-turn", "120"));

  if (hasFlag("profile")) {
    const seedsStr = getArg("seeds", "11,42");
    const seeds = seedsStr
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const bots = Number(getArg("bots", "4"));
    const width = Number(getArg("width", "40"));
    const height = Number(getArg("height", "28"));
    const explicitBot = process.argv.includes("--bot");
    const botKind = explicitBot
      ? ((getArg("bot", "strategic") === "heuristic" ? "heuristic" : "strategic") as BotKind)
      : "strategic";
    const jsonOut = hasFlag("json");

    const results: PerformanceProfileResult[] = [];
    for (const seed of seeds) {
      results.push(
        runPerformanceProfile({
          seed,
          turns,
          botCount: bots,
          width,
          height,
          script,
          botKind,
        }),
      );
    }

    if (jsonOut) {
      console.log(JSON.stringify(results, null, 2));
    } else {
      console.log(`\n=== Metis AI & CPU Performance Profile ===`);
      console.log(
        `Map: ${script} (${width}x${height}) | Civs: ${bots} | AI: ${botKind} | Turns: ${turns} | Seeds: ${seeds.join(", ")}\n`,
      );
      for (const r of results) {
        console.log(`Seed ${r.seed} | Turns: ${r.turnsCompleted} | Winner: ${r.winnerName} | Hash: ${r.stateHash}`);
        console.log(
          `  CPU: total=${r.totalMs.toFixed(0)}ms (${r.msPerTurn.toFixed(2)}ms/t) | mapgen=${r.mapgenMs.toFixed(0)}ms | view=${r.buildPlayerViewMs.toFixed(0)}ms | agent=${r.agentMs.toFixed(0)}ms | resolve=${r.resolveTurnMs.toFixed(0)}ms`,
        );
        for (const m of r.milestones) {
          console.log(
            `    T${String(m.turn).padStart(3)}: techs=${String(m.leaderTechs).padStart(2)} (avg ${m.avgTechs.toFixed(1)}, d${m.maxTechDepth}) | sci=${m.leaderSciencePerTurn}/t (avg ${m.avgSciencePerTurn.toFixed(0)}) | cities=${m.totalCities} pop=${m.totalPop} units=${m.totalUnits} | lib=${m.totalLibraries} uni=${m.totalUniversities} wnd=${m.totalWonders} | gov=[${m.governments.join(",")}]`,
          );
        }
      }
    }
    if (gate) {
      const failures = results
        .filter((r) => r.msPerTurn > maxMsPerTurn)
        .map((r) => `seed ${r.seed}: ${r.msPerTurn.toFixed(2)} ms/turn > ${maxMsPerTurn} ms/turn`);
      if (failures.length > 0) {
        for (const failure of failures) console.log(`FAIL: ${failure}`);
        process.exitCode = 1;
      } else {
        console.log(`\nGATE PASSED: every seed <= ${maxMsPerTurn} ms/turn`);
      }
    }
  } else if (hasFlag("benchmark-leaders")) {
    const seedsStr = getArg("seeds", "11,22,33,44");
    const seeds = seedsStr
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const t0 = performance.now();
    const rows = await runLeaderBenchmark({
      seeds,
      turns,
      scripts: benchmarkScripts,
    });
    const elapsedMs = (performance.now() - t0).toFixed(1);
    console.log(`\n=== Metis Leader Personality Benchmark ===`);
    console.log(
      `Maps: ${benchmarkScripts.join(", ")} | Size: ${DEFAULT_BENCHMARK_SIZE.label} | Civs: ${DEFAULT_BENCHMARK_CIVS} | Turns: ${turns} | Seeds: ${seeds.join(", ")} | Time: ${elapsedMs}ms\n`,
    );
    for (const r of rows) {
      console.log(
        `  ${r.leaderName.padEnd(14)} (${r.archetype.padEnd(20)}) | Wins:${r.wins}/${r.games} | Score:${r.avgScore.toFixed(0).padStart(4)} | Cities:${r.avgCities.toFixed(1)} | Pop:${r.avgPop.toFixed(1)} | Techs:${r.avgTechs.toFixed(1)} | Wonders:${r.avgWonders.toFixed(1)}`,
      );
    }
    if (gate) {
      const gateResult = evaluateLeaderGate(rows, Number(elapsedMs), turns, { maxMsPerTurn });
      if (gateResult.passed) {
        console.log(
          `\nGATE PASSED: score spread ${(gateResult.scoreSpreadPct * 100).toFixed(1)}%, ${gateResult.msPerTurn.toFixed(1)} ms/turn`,
        );
      } else {
        for (const failure of gateResult.failures) console.log(`FAIL: ${failure}`);
        process.exitCode = 1;
      }
    }
  } else if (hasFlag("benchmark")) {
    const seedsStr = getArg("seeds", "11,22,33,44");
    const seeds = seedsStr
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const t0 = performance.now();
    const results = await runHeadlessBenchmark({
      seeds,
      turns,
      scripts: benchmarkScripts,
    });
    const elapsedMs = (performance.now() - t0).toFixed(1);
    console.log(`\n=== Metis AI A/B Benchmark (StrategicBot vs. HeuristicBot) ===`);
    console.log(
      `Maps: ${benchmarkScripts.join(", ")} | Size: ${DEFAULT_BENCHMARK_SIZE.label} | Civs: ${DEFAULT_BENCHMARK_CIVS} (3v3) | Turns: ${turns} | Seeds: ${seeds.join(", ")} | Time: ${elapsedMs}ms\n`,
    );
    let stratWins = 0;
    let totalSScore = 0;
    let totalHScore = 0;
    for (const r of results) {
      if (r.winnerName.startsWith("Strat")) stratWins++;
      totalSScore += r.strategicAvgScore;
      totalHScore += r.heuristicAvgScore;
      console.log(
        `  ${r.script.padEnd(7)} Seed ${String(r.seed).padEnd(3)} | Winner: ${r.winnerName.padEnd(7)} | Score S:${r.strategicAvgScore.toFixed(0)} vs H:${r.heuristicAvgScore.toFixed(0)} | Cities S:${r.strategicAvgCities.toFixed(1)} vs H:${r.heuristicAvgCities.toFixed(1)} | Pop S:${r.strategicAvgPop.toFixed(1)} vs H:${r.heuristicAvgPop.toFixed(1)} | Techs S:${r.strategicAvgTechs.toFixed(1)} vs H:${r.heuristicAvgTechs.toFixed(1)} | Hash:${r.stateHash}`,
      );
    }
    console.log(
      `\nSummary: StrategicBot won ${stratWins}/${results.length} matches | Avg Score: ${(totalSScore / Math.max(1, results.length)).toFixed(1)} vs ${(totalHScore / Math.max(1, results.length)).toFixed(1)}`,
    );
    if (gate) {
      const gateResult = evaluateBenchmarkGate(results, Number(elapsedMs), turns, { maxMsPerTurn });
      if (gateResult.passed) {
        console.log(
          `GATE PASSED: win rate ${(gateResult.winRate * 100).toFixed(1)}%, score ratio ${gateResult.scoreRatio.toFixed(2)}, ${gateResult.msPerTurn.toFixed(1)} ms/turn`,
        );
      } else {
        for (const failure of gateResult.failures) console.log(`FAIL: ${failure}`);
        process.exitCode = 1;
      }
    }
  } else {
    const seed = Number(getArg("seed", "42"));
    const bots = Number(getArg("bots", "4"));
    const explicitBot = process.argv.includes("--bot");
    const botKind = explicitBot
      ? ((getArg("bot", "strategic") === "heuristic" ? "heuristic" : "strategic") as BotKind)
      : "strategic";
    const saveReplayPath = getArg("save-replay", "");
    const saveSnapshotPath = getArg("save-snapshot", "");
    const traceOutPath = getArg("trace-out", "");
    const traceEnabled = hasFlag("trace") || traceOutPath.length > 0;

    const t0 = performance.now();
    const {
      state: finalState,
      replayLog,
      traces,
    } = await runHeadlessSimulationWithReplay({
      seed,
      turns,
      botCount: bots,
      botKinds: botKind,
      mapGen: { script },
      trace: traceEnabled,
    });
    const elapsedMs = (performance.now() - t0).toFixed(1);

    console.log(`\n=== Metis Headless WeGo Simulation Complete ===`);
    console.log(
      `Seed: ${seed} | Map: ${script} | AI: ${botKind} | Turns: ${finalState.turn - 1} | Time: ${elapsedMs}ms`,
    );
    console.log(`Final State Hash: ${hashGameState(finalState)} | Winner: Player ${finalState.winnerId ?? "None"}\n`);

    if (saveReplayPath && replayLog) {
      mkdirSync(dirname(saveReplayPath), { recursive: true });
      writeFileSync(saveReplayPath, stringifyReplayLog(replayLog), "utf8");
      console.log(`Saved deterministic replay (${replayLog.turns.length} turns) -> ${saveReplayPath}`);
    }
    if (saveSnapshotPath) {
      mkdirSync(dirname(saveSnapshotPath), { recursive: true });
      writeFileSync(saveSnapshotPath, stringifySaveSnapshot(finalState), "utf8");
      console.log(`Saved final snapshot -> ${saveSnapshotPath}`);
    }
    if (traceOutPath && traces) {
      mkdirSync(dirname(traceOutPath), { recursive: true });
      const payload = {
        seed,
        script,
        turns: finalState.turn - 1,
        players: Object.fromEntries([...traces.entries()].map(([pid, list]) => [String(pid), list])),
      };
      writeFileSync(traceOutPath, JSON.stringify(payload, null, 2), "utf8");
      console.log(`Saved AI decision traces (${traces.size} players) -> ${traceOutPath}`);
    }
    if (hasFlag("trace") && traces) {
      console.log("\n=== AI Decision Traces ===");
      for (const [pid, list] of traces) {
        const pName = finalState.players.get(pid)?.name ?? `P${pid}`;
        for (const entry of list) {
          console.log(formatDecisionTraceSummary(entry, pName));
        }
      }
      console.log("");
    }

    for (const pid of finalState.playerOrder) {
      const p = finalState.players.get(pid)!;
      const cities = [...finalState.cities.values()].filter((c) => c.ownerId === pid);
      const units = [...finalState.units.values()].filter((u) => u.ownerId === pid);
      const totalPop = cities.reduce((acc, c) => acc + c.size, 0);
      console.log(
        `  ${p.name.padEnd(8)} | alive=${String(p.alive).padEnd(5)} | gov=${p.government.padEnd(9)} | cities=${String(cities.length).padEnd(2)} | pop=${String(totalPop).padEnd(3)} | units=${String(units.length).padEnd(2)} | techs=${p.knownTechs.size} | gold=${p.gold}`,
      );
    }
  }
}
