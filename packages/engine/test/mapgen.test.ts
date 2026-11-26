import { describe, expect, it } from "bun:test";
import { createGameState, hashGameState } from "@arete/engine";
import { hexDistance, hexToIndex, TERRAINS } from "@arete/shared";

describe("mapgen", () => {
  const config = {
    seed: 1337,
    width: 28,
    height: 20,
    wrapX: true,
    wrapY: false,
    turnMode: "alternating" as const,
    maxTurns: 100,
  };
  const players = [
    { id: 1, name: "Rome", isBot: true },
    { id: 2, name: "Greece", isBot: true },
  ];

  it("is 100% deterministic for a given seed", () => {
    const s1 = createGameState(config, players);
    const s2 = createGameState(config, players);
    expect(hashGameState(s1)).toBe(hashGameState(s2));
  });

  it("places starting units on valid land hexes separated across the map", () => {
    const state = createGameState(config, players);
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    const p2Units = [...state.units.values()].filter((u) => u.ownerId === 2);

    expect(p1Units.length).toBe(4);
    expect(p2Units.length).toBe(4);

    const p1Start = p1Units[0]!;
    const p2Start = p2Units[0]!;
    expect(TERRAINS[state.tiles[hexToIndex(p1Start, state.topology)]!.terrain].canFoundCity).toBe(true);
    expect(TERRAINS[state.tiles[hexToIndex(p2Start, state.topology)]!.terrain].canFoundCity).toBe(true);
    expect(hexDistance(p1Start, p2Start, state.topology)).toBeGreaterThanOrEqual(3);
  });
});
