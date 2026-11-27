import { describe, expect, it } from "bun:test";
import { createEmptyTurnOrders, createGameState, resolveTurn } from "@metis/engine";

describe("WeGo turn state machine", () => {
  const players = [
    { id: 1, name: "P1", isBot: false },
    { id: 2, name: "P2", isBot: false },
  ];

  it("advances turns simultaneously when resolveTurn is called with orders from all players", () => {
    const state = createGameState(
      { seed: 1, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
      players,
    );
    expect(state.turn).toBe(1);
    expect(state.config.turnMode).toBe("wego");

    const orders = new Map([
      [1, createEmptyTurnOrders(1)],
      [2, createEmptyTurnOrders(1)],
    ]);
    const res = resolveTurn(state, orders);
    expect(state.turn).toBe(2);
    expect(res.events.some((e) => e.type === "turn_started" && e.turn === 2)).toBe(true);
    expect(state.players.get(1)!.turnReady).toBe(false);
    expect(state.players.get(2)!.turnReady).toBe(false);
  });
});
