import { describe, expect, it } from "bun:test";
import { applyCommand, buildPlayerView, createGameState } from "@arete/engine";

describe("engine-backed Tech Goal pathing", () => {
  it("sets a locked goal, auto-selects a root prereq, and auto-advances until goal is reached", () => {
    const state = createGameState(
      { seed: 12, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "alternating", maxTurns: 50 },
      [{ id: 1, name: "Greece", isBot: false }],
    );

    const player = state.players.get(1)!;
    const setGoal = applyCommand(state, 1, { type: "set_research_goal", techId: "monarchy" });
    expect(setGoal.ok).toBe(true);
    expect(player.researchGoal).toBe("monarchy");
    expect(player.currentResearch).not.toBeNull();

    // Feed bulbs across 4 turns to complete Alphabet -> Code of Laws -> Ceremonial Burial -> Monarchy
    for (let i = 0; i < 6 && !player.knownTechs.has("monarchy"); i++) {
      player.researchBulbs += 500;
      const res = applyCommand(state, 1, { type: "end_turn" });
      expect(res.ok).toBe(true);
    }

    expect(player.knownTechs.has("monarchy")).toBe(true);
    expect(player.researchGoal).toBeNull();

    const view = buildPlayerView(state, 1);
    expect(view.self.knownTechs).toContain("monarchy");
    expect(view.self.researchGoal).toBeNull();
  });
});
