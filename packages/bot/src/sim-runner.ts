import { hashGameState, type GameState, type TurnMode } from "@arete/engine";
import { createMemoryTransportPair } from "@arete/protocol";
import { GameRoom } from "@arete/server";
import { HeuristicBot } from "./bot-client";

export interface HeadlessSimOptions {
  readonly seed: number;
  readonly turns: number;
  readonly botCount: number;
  readonly width?: number;
  readonly height?: number;
  readonly turnMode?: TurnMode;
}

export async function runHeadlessSimulation(options: HeadlessSimOptions): Promise<GameState> {
  return new Promise<GameState>((resolve) => {
    const room = new GameRoom({
      minPlayers: options.botCount,
      config: {
        seed: options.seed,
        width: options.width ?? 28,
        height: options.height ?? 20,
        wrapX: true,
        wrapY: false,
        turnMode: options.turnMode ?? "alternating",
        maxTurns: options.turns,
      },
      onGameOver(finalState) {
        resolve(finalState);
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

if (import.meta.main) {
  const getArg = (name: string, fallback: string): string => {
    const idx = process.argv.indexOf(`--${name}`);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
  };

  const seed = Number(getArg("seed", "42"));
  const turns = Number(getArg("turns", "50"));
  const bots = Number(getArg("bots", "4"));
  const mode = getArg("mode", "alternating") as TurnMode;

  const t0 = performance.now();
  const finalState = await runHeadlessSimulation({ seed, turns, botCount: bots, turnMode: mode });
  const elapsedMs = (performance.now() - t0).toFixed(1);

  console.log(`\n=== Arete Headless Simulation Complete ===`);
  console.log(`Seed: ${seed} | Mode: ${mode} | Turns: ${finalState.turn - 1} | Time: ${elapsedMs}ms`);
  console.log(`Final State Hash: ${hashGameState(finalState)} | Winner: Player ${finalState.winnerId ?? "None"}\n`);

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
