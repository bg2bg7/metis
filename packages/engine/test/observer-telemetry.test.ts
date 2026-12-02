import { describe, expect, test } from "bun:test";
import { BARBARIAN_PLAYER_ID } from "@metis/shared";
import {
  buildObserverView,
  buildPlayerView,
  computeObserverTelemetry,
  createGameState,
  hashGameState,
  setDiplomaticRelation,
} from "../src";

describe("ObserverTelemetry projection", () => {
  test("buildObserverView populates omniscient telemetry while buildPlayerView never exposes it", () => {
    const state = createGameState(
      {
        seed: 101,
        width: 24,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 80,
        barbarians: true,
      },
      [
        { id: 1, name: "Rome", isBot: true },
        { id: 2, name: "Greece", isBot: true },
        { id: 3, name: "Egypt", isBot: true },
      ],
    );

    // Establish contact & different diplomatic states between pairs
    setDiplomaticRelation(state, 1, 2, "war");
    setDiplomaticRelation(state, 1, 3, "peace");

    const hashBefore = hashGameState(state);

    // 1. Live player view MUST NOT expose observerTelemetry
    const p1View = buildPlayerView(state, 1);
    expect(p1View.observerTelemetry).toBeUndefined();

    // 2. Observer view (both full-map and combinedFog) MUST expose exact telemetry
    const obsFull = buildObserverView(state, undefined, false);
    const obsCombinedFog = buildObserverView(state, undefined, true);
    expect(obsFull.observerTelemetry).toBeDefined();
    expect(obsCombinedFog.observerTelemetry).toBeDefined();

    const tel = obsCombinedFog.observerTelemetry!;
    expect(tel.players.map((p) => p.playerId)).toEqual([1, 2, 3]);
    expect(tel.players.every((p) => p.alive)).toBe(true);

    // All 6 ordered pairs for 3 civs
    expect(tel.diplomacyMatrix.length).toBe(6);
    const edge12 = tel.diplomacyMatrix.find((e) => e.fromPlayerId === 1 && e.toPlayerId === 2)!;
    const edge21 = tel.diplomacyMatrix.find((e) => e.fromPlayerId === 2 && e.toPlayerId === 1)!;
    const edge13 = tel.diplomacyMatrix.find((e) => e.fromPlayerId === 1 && e.toPlayerId === 3)!;
    const edge23 = tel.diplomacyMatrix.find((e) => e.fromPlayerId === 2 && e.toPlayerId === 3)!;
    expect(edge12.state).toBe("war");
    expect(edge21.state).toBe("war");
    expect(edge12.attitude.score).toBeLessThan(0);
    expect(edge13.state).toBe("peace");
    expect(edge23.state).toBe("no_contact");

    // Unit counts match total authoritative state units even when combinedFog is true
    let countedTotal = 0;
    for (const row of tel.unitCounts) {
      countedTotal += row.total;
    }
    expect(countedTotal).toBe(state.units.size);

    // Adding a barbarian unit shows up in unitCounts under BARBARIAN_PLAYER_ID
    const barbUnit = [...state.units.values()].find((u) => u.ownerId === BARBARIAN_PLAYER_ID);
    if (barbUnit) {
      const entry = tel.unitCounts.find((e) => e.type === barbUnit.type);
      expect((entry?.countsByPlayer[BARBARIAN_PLAYER_ID] ?? 0) >= 1).toBe(true);
    }

    // Pure read-only: hashGameState must be identical
    computeObserverTelemetry(state);
    expect(hashGameState(state)).toBe(hashBefore);
  });
});
