import { describe, expect, test } from "bun:test";
import {
  buildObserverView,
  buildPlayerView,
  computeDemographics,
  computeMilitaryPower,
  createGameState,
  deserializeGameState,
  hashGameState,
  resolveTurn,
  serializeGameState,
  setDiplomaticRelation,
} from "../src/index";

describe("Milestone 15 — Turn-History Telemetry, Demographics & Fog-Safe Graphs (@arete/engine)", () => {
  test("records Turn 1 and per-turn snapshots deterministically and round-trips through save/load", () => {
    const config = {
      seed: 150,
      width: 20,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "wego" as const,
      maxTurns: 30,
    };
    const setups = [
      { id: 1, name: "Rome", isBot: false, nationId: "rome" as const, leaderId: "julius_caesar" as const },
      { id: 2, name: "Greece", isBot: true, nationId: "greece" as const, leaderId: "pericles" as const },
      { id: 3, name: "Egypt", isBot: true, nationId: "egypt" as const, leaderId: "hatshepsut" as const },
    ];

    const stateA = createGameState(config, setups);
    const stateB = createGameState(config, setups);

    expect(stateA.turnHistory.length).toBe(1);
    expect(stateA.turnHistory[0]!.turn).toBe(1);
    expect(stateA.turnHistory[0]!.players.length).toBe(3);

    for (let t = 0; t < 4; t++) {
      resolveTurn(stateA, new Map());
      resolveTurn(stateB, new Map());
    }

    expect(stateA.turn).toBe(5);
    expect(stateA.turnHistory.length).toBe(5);
    expect(hashGameState(stateA)).toBe(hashGameState(stateB));

    // Save/load preserves turnHistory & exact hash
    const snap = serializeGameState(stateA);
    const restored = deserializeGameState(JSON.parse(JSON.stringify(snap)));
    expect(restored.turnHistory.length).toBe(5);
    expect(hashGameState(restored)).toBe(hashGameState(stateA));
  });

  test("enforces strict fog-of-war on turnHistory in buildPlayerView and exposes all series in buildObserverView", () => {
    const state = createGameState(
      {
        seed: 151,
        width: 24,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
      },
      [
        { id: 1, name: "P1", isBot: false, nationId: "rome" },
        { id: 2, name: "P2", isBot: true, nationId: "greece" },
        { id: 3, name: "P3", isBot: true, nationId: "egypt" },
      ],
    );

    // Ensure P1 has no contact with P2 or P3 initially
    setDiplomaticRelation(state, 1, 2, "no_contact");
    setDiplomaticRelation(state, 1, 3, "no_contact");

    const viewNoContact = buildPlayerView(state, 1);
    expect(viewNoContact.turnHistory[0]!.players.map((p) => p.playerId)).toEqual([1]);
    expect(viewNoContact.turnHistory[0]!.players[0]!.militaryPower).toBeDefined();

    // Contact P2 without embassy -> score only, no power/science/culture/population
    setDiplomaticRelation(state, 1, 2, "peace");
    const viewContact = buildPlayerView(state, 1);
    const p2Pt = viewContact.turnHistory[0]!.players.find((p) => p.playerId === 2)!;
    expect(p2Pt).toBeDefined();
    expect(typeof p2Pt.score).toBe("number");
    expect(p2Pt.militaryPower).toBeUndefined();
    expect(p2Pt.science).toBeUndefined();
    expect(p2Pt.population).toBeUndefined();

    // Establish embassy with P2 -> full metrics unlocked for P2, P3 still hidden
    state.players.get(1)!.embassies.add(2);
    const viewEmbassy = buildPlayerView(state, 1);
    const p2Full = viewEmbassy.turnHistory[0]!.players.find((p) => p.playerId === 2)!;
    expect(p2Full.militaryPower).toBeDefined();
    expect(p2Full.science).toBeDefined();
    expect(p2Full.culture).toBeDefined();
    expect(viewEmbassy.turnHistory[0]!.players.some((p) => p.playerId === 3)).toBe(false);

    // Observer view reveals all 3 civs with full metrics
    const obsView = buildObserverView(state);
    expect(obsView.turnHistory[0]!.players.length).toBe(3);
    for (const p of obsView.turnHistory[0]!.players) {
      expect(p.militaryPower).toBeDefined();
      expect(p.science).toBeDefined();
    }
  });

  test("computeDemographics produces 7 Civ 4-style rows with valid rank/best/avg/worst and ruleset militaryPower", () => {
    const state = createGameState(
      {
        seed: 152,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
      },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
      ],
    );

    const p1Unit = [...state.units.values()].find((u) => u.ownerId === 1)!;
    const basePow = computeMilitaryPower(state, 1);
    p1Unit.type = "legion";
    p1Unit.veteranLevel = 2;
    const boostedPow = computeMilitaryPower(state, 1);
    expect(boostedPow).toBeGreaterThan(basePow);

    const demo = computeDemographics(state, 1);
    expect(demo.length).toBe(7);
    const powRow = demo.find((r) => r.id === "military_power")!;
    expect(powRow.value).toBe(boostedPow);
    expect(powRow.rank).toBe(1);
    expect(powRow.best).toBe(boostedPow);
    expect(powRow.totalCivs).toBe(2);
    expect(powRow.best).toBeGreaterThanOrEqual(powRow.average);
    expect(powRow.average).toBeGreaterThanOrEqual(powRow.worst);
  });
});
