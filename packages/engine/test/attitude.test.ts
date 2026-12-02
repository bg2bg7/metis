import { describe, expect, test } from "bun:test";
import {
  advanceDiplomacyTurn,
  buildPlayerView,
  computeDiplomaticAttitude,
  createGameState,
  deserializeGameState,
  execDeclareWar,
  execProposeTreaty,
  execRespondTreaty,
  type GameEvent,
  getDirectedDiploMemory,
  hashGameState,
  mutateDirectedDiploMemory,
  serializeGameState,
  setDiplomaticRelation,
} from "../src/index";

describe("Civ 4-style directed diplomatic attitude & modifiers (Milestone 12)", () => {
  test("directed attitude is asymmetric when one player declares war or breaks a cease-fire", () => {
    const state = createGameState(
      { seed: 101, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "Rome", isBot: false, nationId: "rome", leaderId: "julius_caesar" },
        { id: 2, name: "India", isBot: true, nationId: "india", leaderId: "gandhi" },
      ],
    );

    const events: GameEvent[] = [];
    setDiplomaticRelation(state, 1, 2, "cease_fire", 10);

    const beforeP2ViewOfP1 = computeDiplomaticAttitude(state, 2, 1);
    // Gandhi has diplomacyTrust 90 -> +2 warm first impression
    expect(beforeP2ViewOfP1.modifiers.some((m) => m.code === "leader_base" && m.delta === 2)).toBe(true);

    // Player 1 breaks the cease-fire and declares war on Player 2
    const res = execDeclareWar(state, 1, 2, events);
    expect(res.ok).toBe(true);

    const mem2to1 = getDirectedDiploMemory(state, 2, 1);
    const mem1to2 = getDirectedDiploMemory(state, 1, 2);
    expect(mem2to1.warDeclarations).toBe(1);
    expect(mem2to1.brokenCeaseFires).toBe(1);
    expect(mem1to2.warDeclarations).toBe(0);
    expect(mem1to2.brokenCeaseFires).toBe(0);

    const att2of1 = computeDiplomaticAttitude(state, 2, 1);
    const att1of2 = computeDiplomaticAttitude(state, 1, 2);
    // Gandhi's opinion of Caesar dropped sharply due to war (-4), war declaration (-3), and broken cease-fire (-3)
    expect(att2of1.score).toBeLessThan(att1of2.score);
    expect(att2of1.modifiers.some((m) => m.code === "war_declared" && m.delta === -3)).toBe(true);
    expect(att2of1.modifiers.some((m) => m.code === "broken_truce" && m.delta === -3)).toBe(true);
    expect(att2of1.tier).toBe("furious");
    expect(att1of2.modifiers.some((m) => m.code === "war_declared")).toBe(false);

    // PlayerView for Player 1 exposes Player 2's attitude toward Player 1
    const view1 = buildPlayerView(state, 1);
    const diplo2 = view1.diplomacy.find((d) => d.playerId === 2)!;
    expect(diplo2.attitude.score).toBe(att2of1.score);
    expect(diplo2.attitude.tier).toBe("furious");
  });

  test("positive modifiers accumulate from years of peace, alliance, embassy, shared war & fair dealings", () => {
    const state = createGameState(
      { seed: 202, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "Greece", isBot: false, nationId: "greece", leaderId: "pericles" },
        { id: 2, name: "Egypt", isBot: true, nationId: "egypt", leaderId: "hatshepsut" },
        { id: 3, name: "Vikings", isBot: true, nationId: "vikings", leaderId: "ragnar" },
      ],
    );

    const events: GameEvent[] = [];
    setDiplomaticRelation(state, 1, 2, "peace", 0);
    setDiplomaticRelation(state, 1, 3, "war", 0);
    setDiplomaticRelation(state, 2, 3, "war", 0);

    // Mutual embassies
    state.players.get(1)!.embassies.add(2);
    state.players.get(2)!.embassies.add(1);

    // 10 turns of peace -> +1 years_of_peace
    for (let i = 0; i < 10; i++) {
      advanceDiplomacyTurn(state, events);
    }

    // Two accepted treaties -> +1 fair_dealings
    for (let i = 0; i < 2; i++) {
      execProposeTreaty(state, 1, 2, [{ kind: "map", fromPlayerId: 1, toPlayerId: 2 }], events);
      const tid = state.nextTreatyId - 1;
      execRespondTreaty(state, 2, tid, true, events);
    }

    const att = computeDiplomaticAttitude(state, 2, 1);
    expect(att.modifiers.some((m) => m.code === "years_of_peace" && m.delta === 1)).toBe(true);
    expect(att.modifiers.some((m) => m.code === "mutual_war" && m.delta === 2)).toBe(true);
    expect(att.modifiers.some((m) => m.code === "embassy" && m.delta === 2)).toBe(true);
    expect(att.modifiers.some((m) => m.code === "fair_dealings" && m.delta === 1)).toBe(true);
    expect(att.score).toBeGreaterThanOrEqual(8);
    expect(att.tier).toBe("friendly");
  });

  test("hashGameState and save/load serialization preserve directed diplomatic memory", () => {
    const state = createGameState(
      { seed: 303, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "A", isBot: false, nationId: "france", leaderId: "napoleon" },
        { id: 2, name: "B", isBot: true, nationId: "england", leaderId: "elizabeth" },
      ],
    );

    setDiplomaticRelation(state, 1, 2, "peace", 0);
    const hashBefore = hashGameState(state);

    mutateDirectedDiploMemory(state, 2, 1, (m) => {
      m.spiesCaught += 2;
      m.treatiesRejected += 2;
    });
    const hashAfter = hashGameState(state);
    expect(hashAfter).not.toBe(hashBefore);

    const att = computeDiplomaticAttitude(state, 2, 1);
    expect(att.modifiers.some((m) => m.code === "spies_caught" && m.delta === -4)).toBe(true);
    expect(att.modifiers.some((m) => m.code === "refused_deals" && m.delta === -1)).toBe(true);

    const saved = serializeGameState(state);
    const loaded = deserializeGameState(saved);
    expect(hashGameState(loaded)).toBe(hashAfter);
    expect(getDirectedDiploMemory(loaded, 2, 1).spiesCaught).toBe(2);
    expect(getDirectedDiploMemory(loaded, 2, 1).treatiesRejected).toBe(2);
  });
});
