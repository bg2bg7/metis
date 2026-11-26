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
import type { MapGenParams, MapScriptId } from "@arete/shared";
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
        mapGen: options.mapGen,
      },
      onGameOver(finalState) {
        resolve({
          state: finalState,
          replayLog: room.exportReplayLog(),
        });
      },
    });

    for (let i = 1; i <= options.botCount; i++) {
      const pair = createMemoryTransportPair(`bot-${i}`);
      room.attachConnection(pair.server);
      const kind: BotKind = Array.isArray(options.botKinds)
        ? (options.botKinds[i - 1] ?? "strategic")
        : (options.botKinds ?? "strategic");
      const label = Array.isArray(options.botKinds)
        ? `${kind === "strategic" ? "Strat" : "Heur"}-${i}`
        : `Bot-${i}`;
      const bot = kind === "heuristic" ? new HeuristicBot(label, pair.client) : new StrategicBot(label, pair.client);
      bot.start();
    }
  });
}

export async function runHeadlessSimulation(options: HeadlessSimOptions): Promise<GameState> {
  const { state } = await runHeadlessSimulationWithReplay(options);
  return state;
}

export interface BenchmarkSeedSummary {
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
 * Runs head-to-head A/B benchmarks pitting `StrategicBot` against legacy `HeuristicBot`
 * across multiple seeds (2 Strategic vs. 2 Heuristic per match).
 */
export async function runHeadlessBenchmark(options: {
  readonly seeds: readonly number[];
  readonly turns: number;
  readonly mapGen?: Partial<MapGenParams>;
}): Promise<BenchmarkSeedSummary[]> {
  const summaries: BenchmarkSeedSummary[] = [];
  for (const seed of options.seeds) {
    const botKinds: BotKind[] = ["strategic", "heuristic", "strategic", "heuristic"];
    const { state } = await runHeadlessSimulationWithReplay({
      seed,
      turns: options.turns,
      botCount: 4,
      botKinds,
      mapGen: options.mapGen,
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
  return summaries;
}

if (import.meta.main) {
  const getArg = (name: string, fallback: string): string => {
    const idx = process.argv.indexOf(`--${name}`);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
  };
  const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);

  const script = getArg("script", "pangaea") as MapScriptId;
  const turns = Number(getArg("turns", "50"));

  if (hasFlag("benchmark")) {
    const seedsStr = getArg("seeds", "11,22,33,44");
    const seeds = seedsStr
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const t0 = performance.now();
    const results = await runHeadlessBenchmark({
      seeds,
      turns,
      mapGen: { script: script === "lakes" ? "lakes" : "pangaea" },
    });
    const elapsedMs = (performance.now() - t0).toFixed(1);
    console.log(`\n=== Arete AI A/B Benchmark (StrategicBot vs. HeuristicBot) ===`);
    console.log(`Map: ${script} | Turns: ${turns} | Seeds: ${seeds.join(", ")} | Time: ${elapsedMs}ms\n`);
    let stratWins = 0;
    let totalSScore = 0;
    let totalHScore = 0;
    for (const r of results) {
      if (r.winnerName.startsWith("Strat")) stratWins++;
      totalSScore += r.strategicAvgScore;
      totalHScore += r.heuristicAvgScore;
      console.log(
        `  Seed ${String(r.seed).padEnd(3)} | Winner: ${r.winnerName.padEnd(7)} | Score S:${r.strategicAvgScore.toFixed(0)} vs H:${r.heuristicAvgScore.toFixed(0)} | Cities S:${r.strategicAvgCities.toFixed(1)} vs H:${r.heuristicAvgCities.toFixed(1)} | Pop S:${r.strategicAvgPop.toFixed(1)} vs H:${r.heuristicAvgPop.toFixed(1)} | Techs S:${r.strategicAvgTechs.toFixed(1)} vs H:${r.heuristicAvgTechs.toFixed(1)} | Hash:${r.stateHash}`,
      );
    }
    console.log(
      `\nSummary: StrategicBot won ${stratWins}/${results.length} seeds | Avg Score: ${(totalSScore / Math.max(1, results.length)).toFixed(1)} vs ${(totalHScore / Math.max(1, results.length)).toFixed(1)}`,
    );
  } else {
    const seed = Number(getArg("seed", "42"));
    const bots = Number(getArg("bots", "4"));
    const botKind = (getArg("bot", "strategic") === "heuristic" ? "heuristic" : "strategic") as BotKind;
    const saveReplayPath = getArg("save-replay", "");
    const saveSnapshotPath = getArg("save-snapshot", "");

    const t0 = performance.now();
    const { state: finalState, replayLog } = await runHeadlessSimulationWithReplay({
      seed,
      turns,
      botCount: bots,
      botKinds: botKind,
      mapGen: { script: script === "lakes" ? "lakes" : "pangaea" },
    });
    const elapsedMs = (performance.now() - t0).toFixed(1);

    console.log(`\n=== Arete Headless WeGo Simulation Complete ===`);
    console.log(`Seed: ${seed} | AI: ${botKind} | Mode: wego | Turns: ${finalState.turn - 1} | Time: ${elapsedMs}ms`);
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
