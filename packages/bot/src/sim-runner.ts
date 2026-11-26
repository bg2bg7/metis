import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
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

export interface HeadlessSimOptions {
  readonly seed: number;
  readonly turns: number;
  readonly botCount: number;
  readonly width?: number;
  readonly height?: number;
  readonly mapGen?: Partial<MapGenParams>;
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
      const bot = new HeuristicBot(`Bot-${i}`, pair.client);
      bot.start();
    }
  });
}

export async function runHeadlessSimulation(options: HeadlessSimOptions): Promise<GameState> {
  const { state } = await runHeadlessSimulationWithReplay(options);
  return state;
}

if (import.meta.main) {
  const getArg = (name: string, fallback: string): string => {
    const idx = process.argv.indexOf(`--${name}`);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
  };

  const seed = Number(getArg("seed", "42"));
  const turns = Number(getArg("turns", "50"));
  const bots = Number(getArg("bots", "4"));
  const script = getArg("script", "pangaea") as MapScriptId;
  const saveReplayPath = getArg("save-replay", "");
  const saveSnapshotPath = getArg("save-snapshot", "");

  const t0 = performance.now();
  const { state: finalState, replayLog } = await runHeadlessSimulationWithReplay({
    seed,
    turns,
    botCount: bots,
    mapGen: { script: script === "lakes" ? "lakes" : "pangaea" },
  });
  const elapsedMs = (performance.now() - t0).toFixed(1);

  console.log(`\n=== Arete Headless WeGo Simulation Complete ===`);
  console.log(`Seed: ${seed} | Mode: wego | Turns: ${finalState.turn - 1} | Time: ${elapsedMs}ms`);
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
