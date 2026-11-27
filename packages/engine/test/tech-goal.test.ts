import { describe, expect, it } from "bun:test";
import { buildPlayerView, createEmptyTurnOrders, createGameState, OrderDraft, resolveTurn } from "@arete/engine";

describe("engine-backed Tech Goal pathing", () => {
  it("sets a locked goal, auto-selects a root prereq, and auto-advances until goal is reached", () => {
    const state = createGameState(
      { seed: 12, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 50, barbarians: false },
      [{ id: 1, name: "Greece", isBot: false }],
    );

    const player = state.players.get(1)!;
    const draft = new OrderDraft(state.turn);
    draft.patchEmpireOrder({ researchGoal: "monarchy" });
    resolveTurn(state, new Map([[1, draft.toTurnOrders()]]));

    expect(player.researchGoal).toBe("monarchy");
    expect(player.currentResearch).not.toBeNull();

    // Feed bulbs across turns to complete Alphabet -> Code of Laws -> Ceremonial Burial -> Monarchy
    for (let i = 0; i < 6 && !player.knownTechs.has("monarchy"); i++) {
      player.researchBulbs += 500;
      resolveTurn(state, new Map([[1, createEmptyTurnOrders(state.turn)]]));
    }

    expect(player.knownTechs.has("monarchy")).toBe(true);
    expect(player.researchGoal).toBeNull();

    const view = buildPlayerView(state, 1);
    expect(view.self.knownTechs).toContain("monarchy");
    expect(view.self.researchGoal).toBeNull();
  });
});
