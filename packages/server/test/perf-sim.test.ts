import { describe, expect, it } from "bun:test";
import { StrategicAgent } from "@metis/bot";
import { buildPlayerView, createGameState, type GameEvent, hashGameState, resolveTurn } from "@metis/engine";

const RUN_PERF = process.env.METIS_RUN_PERF_TESTS === "1";

describe("Heavy simulation determinism & performance suite", () => {
  it.skipIf(!RUN_PERF)("runs a 40-turn 4-bot StrategicAgent simulation deterministically", () => {
    const runSim = (): { hash: string; elapsedMs: number } => {
      const t0 = performance.now();
      const state = createGameState(
        { seed: 42, width: 32, height: 22, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 60 },
        [1, 2, 3, 4].map((id) => ({ id, name: `Bot ${id}`, isBot: true })),
      );
      const agents = new Map<number, StrategicAgent>();
      for (const pid of state.playerOrder) agents.set(pid, new StrategicAgent(`Bot ${pid}`));
      let lastEvents: readonly GameEvent[] = [];
      for (let t = 0; t < 40 && !state.gameOver; t++) {
        const orders = new Map();
        for (const pid of state.playerOrder) {
          if (!state.players.get(pid)!.alive) continue;
          orders.set(pid, agents.get(pid)!.decideTurn(buildPlayerView(state, pid), lastEvents));
        }
        lastEvents = resolveTurn(state, orders).events;
      }
      return { hash: hashGameState(state), elapsedMs: performance.now() - t0 };
    };

    const a = runSim();
    const b = runSim();
    expect(a.hash).toBe(b.hash);
    expect(a.elapsedMs).toBeGreaterThan(0);
  });
});
