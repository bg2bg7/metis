import { describe, expect, it } from "bun:test";
import { HeuristicBot, runHeadlessSimulation } from "@arete/bot";
import { hashGameState } from "@arete/engine";
import { WebSocketClientTransport } from "@arete/protocol";
import { startWebSocketServer } from "@arete/server";

describe("server & bot integration", () => {
  it("runs a 30-turn headless bot-vs-bot simulation deterministically over MemoryTransport", async () => {
    const stateA = await runHeadlessSimulation({
      seed: 2026,
      turns: 30,
      botCount: 2,
      width: 22,
      height: 16,
      turnMode: "alternating",
    });
    const stateB = await runHeadlessSimulation({
      seed: 2026,
      turns: 30,
      botCount: 2,
      width: 22,
      height: 16,
      turnMode: "alternating",
    });

    expect(stateA.gameOver).toBe(true);
    expect(hashGameState(stateA)).toBe(hashGameState(stateB));
    // Verify bots actually founded cities and progressed the game
    expect(stateA.cities.size).toBeGreaterThanOrEqual(2);
  });

  it("runs a live multi-bot game over Bun.serve WebSockets", async () => {
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => {
      resolveDone = r;
    });

    const srv = startWebSocketServer(0, {
      minPlayers: 2,
      config: {
        seed: 77,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "simultaneous",
        maxTurns: 10,
      },
      onGameOver() {
        resolveDone();
      },
    });

    const t1 = new WebSocketClientTransport(srv.url);
    const t2 = new WebSocketClientTransport(srv.url);
    const bot1 = new HeuristicBot("WsBot-1", t1);
    const bot2 = new HeuristicBot("WsBot-2", t2);

    try {
      bot1.start();
      bot2.start();
      await done;

      const finalState = srv.room.getState();
      expect(finalState).not.toBeNull();
      expect(finalState!.gameOver).toBe(true);
      expect(finalState!.cities.size).toBeGreaterThanOrEqual(2);
    } finally {
      t1.close();
      t2.close();
      srv.stop();
    }
  });
});
