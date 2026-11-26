import { describe, expect, it } from "bun:test";
import { applyCommand, createGameState } from "@arete/engine";

describe("phase state machine (alternating & simultaneous)", () => {
  const players = [
    { id: 1, name: "P1", isBot: false },
    { id: 2, name: "P2", isBot: false },
  ];

  it("enforces strict turn order in alternating mode", () => {
    const state = createGameState(
      { seed: 1, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "alternating", maxTurns: 20 },
      players,
    );
    expect(state.turn).toBe(1);
    expect(state.activePlayerId).toBe(1);

    // Player 2 cannot act during Player 1's phase
    const bad = applyCommand(state, 2, { type: "end_turn" });
    expect(bad.ok).toBe(false);

    // Player 1 ends turn -> Player 2 becomes active, still turn 1
    expect(applyCommand(state, 1, { type: "end_turn" }).ok).toBe(true);
    expect(state.turn).toBe(1);
    expect(state.activePlayerId).toBe(2);

    // Player 2 ends turn -> advances to turn 2, Player 1 active
    expect(applyCommand(state, 2, { type: "end_turn" }).ok).toBe(true);
    expect(state.turn).toBe(2);
    expect(state.activePlayerId).toBe(1);
  });

  it("allows concurrent actions in simultaneous mode and advances only when all players end turn", () => {
    const state = createGameState(
      { seed: 1, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "simultaneous", maxTurns: 20 },
      players,
    );
    expect(state.activePlayerId).toBeNull();

    // Player 2 can end turn first
    expect(applyCommand(state, 2, { type: "end_turn" }).ok).toBe(true);
    expect(state.turn).toBe(1);

    // Player 2 cannot issue further commands after ending turn
    const p2Unit = [...state.units.values()].find((u) => u.ownerId === 2)!;
    expect(applyCommand(state, 2, { type: "skip_unit", unitId: p2Unit.id }).ok).toBe(false);

    // Player 1 ends turn -> advances to turn 2
    expect(applyCommand(state, 1, { type: "end_turn" }).ok).toBe(true);
    expect(state.turn).toBe(2);
  });
});
