import { describe, expect, it } from "bun:test";
import { buildPlayerView, createGameState, OrderDraft, resolveTurn } from "@arete/engine";
import { hexDistance, hexNeighbors, hexToIndex, TERRAINS } from "@arete/shared";

describe("fog of war & PlayerView isolation", () => {
  it("never leaks hidden enemy units or unexplored tiles in PlayerView", () => {
    const state = createGameState(
      {
        seed: 42,
        width: 24,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
      [
        { id: 1, name: "Rome", isBot: false },
        { id: 2, name: "Carthage", isBot: false },
      ],
    );

    const view1 = buildPlayerView(state, 1);
    const p1Start = view1.units.find((u) => u.ownerId === 1)!;
    const p2Start = [...state.units.values()].find((u) => u.ownerId === 2)!;

    expect(hexDistance(p1Start, p2Start, state.topology)).toBeGreaterThan(2);
    expect(view1.units.some((u) => u.ownerId === 2)).toBe(false);

    const unknownTiles = view1.tiles.filter((t) => t.visibility === "unknown");
    expect(unknownTiles.length).toBeGreaterThan(0);
    for (const t of unknownTiles) {
      expect(t.terrain).toBeUndefined();
      expect(t.resource).toBeUndefined();
    }
  });

  it("transitions previously visible tiles to fogged when a unit moves away", () => {
    const state = createGameState(
      {
        seed: 10,
        width: 16,
        height: 12,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
      [{ id: 1, name: "Solo", isBot: false }],
    );

    const explorer = [...state.units.values()].find((u) => u.type === "explorer")!;
    for (const u of [...state.units.values()]) {
      if (u.id !== explorer.id) state.units.delete(u.id);
    }

    const landNeighbor = hexNeighbors(explorer, state.topology).find(
      (n) => !TERRAINS[state.tiles[hexToIndex(n, state.topology)]!.terrain].isWater,
    );
    expect(landNeighbor).toBeDefined();

    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: explorer.id, path: [landNeighbor!] });
    resolveTurn(state, new Map([[1, draft.toTurnOrders()]]));

    const view = buildPlayerView(state, 1);
    const foggedCount = view.tiles.filter((t) => t.visibility === "fogged").length;
    expect(foggedCount).toBeGreaterThan(0);
  });
});
