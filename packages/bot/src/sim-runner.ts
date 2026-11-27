import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  computePlayerScore,
  hashGameState,
  stringifyReplayLog,
  stringifySaveSnapshot,
  type GameReplayLog,
  type GameState,
} from "@arete/engine";
import {
  DIFFICULTY_PRESETS,
  LEADERS,
  MAP_SIZE_PRESETS,
  resolveDifficultyId,
  resolveMapScriptId,
  type DifficultyId,
  type LeaderId,
  type MapGenParams,
  type MapScriptId,
  type NationId,
} from "@arete/shared";
import { createMemoryTransportPair } from "@arete/protocol";
import { GameRoom } from "@arete/server";
import { HeuristicBot } from "./bot-client";
import { StrategicBot } from "./strategic-agent";

export type BotKind = "strategic" | "heuristic";

export interface HeadlessSimOptions {
  readonly seed: number;
  readonly turns: number;
  readonly botCount: number;
  readonly width?: number;
  readonly height?: number;
  readonly mapGen?: Partial<MapGenParams>;
  readonly difficulty?: DifficultyId;
  /** Optional explicit per-seat Nation/Leader assignments (used by `--benchmark-leaders`). */
  readonly seatLeaders?: readonly { readonly nationId?: NationId; readonly leaderId?: LeaderId }[];
  /** Defaults to `"strategic"` (Milestone 10 AI). Optionally pass per-seat array for A/B benchmarks. */
  readonly botKinds?: BotKind | readonly BotKind[];
}

export interface HeadlessSimResult {
  readonly state: GameState;
  readonly replayLog: GameReplayLog | null;
}

export async function runHeadlessSimulationWithReplay(
  options: HeadlessSimOptions,
): Promise<HeadlessSimResult> {
  return new Promise<HeadlessSimResult>((resolve) => {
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
        difficulty: options.difficulty,
        mapGen: options.mapGen,
      },
      onGameOver(finalState) {
        resolve({
          state: finalState,
          replayLog: room.exportReplayLog(),
        });
      },
    });

    const defaultBrain: BotKind = options.difficulty
      ? DIFFICULTY_PRESETS[resolveDifficultyId(options.difficulty)].botBrain
      : "strategic";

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
      const bot =
        kind === "heuristic"
          ? new HeuristicBot(label, pair.client)
          : new StrategicBot(label, pair.client, seat);
      bot.start();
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
  const botKinds: BotKind[] = Array.from({ length: botCount }, (_, idx) =>
    idx % 2 === 0 ? "strategic" : "heuristic",
  );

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

      const winner = state.winnerId !== null ? state.players.get(state.winnerId)?.name ?? `P${state.winnerId}` : "None";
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

if (import.meta.main) {
  const getArg = (name: string, fallback: string): string => {
    const idx = process.argv.indexOf(`--${name}`);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
  };
  const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);

  const explicitScript = process.argv.includes("--script");
  const script = resolveMapScriptId(getArg("script", "pangaea"));
  const benchmarkScripts: readonly MapScriptId[] = explicitScript ? [script] : DEFAULT_BENCHMARK_SCRIPTS;
  const difficulty = resolveDifficultyId(getArg("difficulty", "prince"));
  const turns = Number(getArg("turns", "50"));

  if (hasFlag("benchmark-leaders")) {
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
    console.log(`\n=== Arete Leader Personality Benchmark ===`);
    console.log(
      `Maps: ${benchmarkScripts.join(", ")} | Size: ${DEFAULT_BENCHMARK_SIZE.label} | Civs: ${DEFAULT_BENCHMARK_CIVS} | Turns: ${turns} | Seeds: ${seeds.join(", ")} | Time: ${elapsedMs}ms\n`,
    );
    for (const r of rows) {
      console.log(
        `  ${r.leaderName.padEnd(14)} (${r.archetype.padEnd(20)}) | Wins:${r.wins}/${r.games} | Score:${r.avgScore.toFixed(0).padStart(4)} | Cities:${r.avgCities.toFixed(1)} | Pop:${r.avgPop.toFixed(1)} | Techs:${r.avgTechs.toFixed(1)} | Wonders:${r.avgWonders.toFixed(1)}`,
      );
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
    console.log(`\n=== Arete AI A/B Benchmark (StrategicBot vs. HeuristicBot) ===`);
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
  } else {
    const seed = Number(getArg("seed", "42"));
    const bots = Number(getArg("bots", "4"));
    const explicitBot = process.argv.includes("--bot");
    const botKind = explicitBot
      ? ((getArg("bot", "strategic") === "heuristic" ? "heuristic" : "strategic") as BotKind)
      : DIFFICULTY_PRESETS[difficulty].botBrain;
    const saveReplayPath = getArg("save-replay", "");
    const saveSnapshotPath = getArg("save-snapshot", "");

    const t0 = performance.now();
    const { state: finalState, replayLog } = await runHeadlessSimulationWithReplay({
      seed,
      turns,
      botCount: bots,
      botKinds: botKind,
      difficulty,
      mapGen: { script },
    });
    const elapsedMs = (performance.now() - t0).toFixed(1);

    console.log(`\n=== Arete Headless WeGo Simulation Complete ===`);
    console.log(`Seed: ${seed} | Map: ${script} | Difficulty: ${difficulty} | AI: ${botKind} | Turns: ${finalState.turn - 1} | Time: ${elapsedMs}ms`);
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
