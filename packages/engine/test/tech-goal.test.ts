import { describe, expect, it } from "bun:test";
import {
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  hashGameState,
  OrderDraft,
  resolveTurn,
} from "@metis/engine";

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

  it("never auto-picks research without a goal and resolves identically for human and bot players", () => {
    const config = {
      seed: 19,
      width: 14,
      height: 10,
      wrapX: true,
      wrapY: false,
      turnMode: "wego" as const,
      maxTurns: 20,
      barbarians: false,
    };
    const humanState = createGameState(config, [{ id: 1, name: "Greece", isBot: false }]);
    const botState = createGameState(config, [{ id: 1, name: "Greece", isBot: true }]);

    // Without research or goal, resolveTurn leaves currentResearch === null for both
    resolveTurn(humanState, new Map([[1, createEmptyTurnOrders(humanState.turn)]]));
    resolveTurn(botState, new Map([[1, createEmptyTurnOrders(botState.turn)]]));
    expect(humanState.players.get(1)!.currentResearch).toBeNull();
    expect(botState.players.get(1)!.currentResearch).toBeNull();
    expect(hashGameState(humanState)).toBe(hashGameState(botState));

    // Completing an explicit tech with no researchGoal resets currentResearch to null for both
    const hDraft = new OrderDraft(humanState.turn);
    hDraft.patchEmpireOrder({ research: "alphabet" });
    const bDraft = new OrderDraft(botState.turn);
    bDraft.patchEmpireOrder({ research: "alphabet" });
    humanState.players.get(1)!.researchBulbs = 500;
    botState.players.get(1)!.researchBulbs = 500;

    resolveTurn(humanState, new Map([[1, hDraft.toTurnOrders()]]));
    resolveTurn(botState, new Map([[1, bDraft.toTurnOrders()]]));
    expect(humanState.players.get(1)!.knownTechs.has("alphabet")).toBe(true);
    expect(botState.players.get(1)!.knownTechs.has("alphabet")).toBe(true);
    expect(humanState.players.get(1)!.currentResearch).toBeNull();
    expect(botState.players.get(1)!.currentResearch).toBeNull();
    expect(hashGameState(humanState)).toBe(hashGameState(botState));
  });
});
