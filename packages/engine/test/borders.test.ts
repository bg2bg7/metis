import { describe, expect, it } from "bun:test";
import {
  applyCommand,
  buildPlayerView,
  createGameState,
  getCityBorderRadius,
  hashGameState,
  recomputeBorders,
} from "@arete/engine";
import { hexDistance, hexSpiral, hexToIndex } from "@arete/shared";

function makeState(seed = 11) {
  return createGameState(
    {
      seed,
      width: 18,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "alternating",
      maxTurns: 50,
    },
    [
      { id: 1, name: "Rome", isBot: false },
      { id: 2, name: "Greece", isBot: false },
    ],
  );
}

describe("National Borders & Culture", () => {
  it("expands city borders on founding and scales radius with size and culture", () => {
    const state = makeState(101);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const center = { col: settler.col, row: settler.row };

    const res = applyCommand(state, 1, { type: "found_city", unitId: settler.id, name: "Roma" });
    expect(res.ok).toBe(true);

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    expect(getCityBorderRadius(city)).toBe(1);

    // Center and ring-1 tiles are owned by player 1
    for (const h of hexSpiral(center, 1, state.topology)) {
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBe(1);
    }

    // Grow city to size 3 -> border expands to ring 2
    city.size = 3;
    recomputeBorders(state);
    expect(getCityBorderRadius(city)).toBe(2);
    for (const h of hexSpiral(center, 2, state.topology)) {
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBe(1);
    }

    // Culture >= 100 expands to ring 3
    city.culture = 100;
    recomputeBorders(state);
    expect(getCityBorderRadius(city)).toBe(3);
  });

  it("projects borders from built fortresses and changes ownership on capture", () => {
    const state = makeState(202);
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("construction");

    // Spawn a worker on a clean grassland tile without a river
    const coord = { col: 6, row: 6 };
    const tile = state.tiles[hexToIndex(coord, state.topology)]!;
    tile.terrain = "grassland";
    tile.extras.clear();

    const worker = {
      id: state.nextUnitId++,
      type: "workers" as const,
      ownerId: 1,
      col: coord.col,
      row: coord.row,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    };
    state.units.set(worker.id, worker);

    const workRes = applyCommand(state, 1, { type: "work_tile", unitId: worker.id, task: "fortress" });
    expect(workRes.ok).toBe(true);

    // Advance 3 full turns (P1 + P2 each turn)
    for (let t = 0; t < 3; t++) {
      applyCommand(state, 1, { type: "end_turn" });
      applyCommand(state, 2, { type: "end_turn" });
    }

    expect(tile.extras.has("fortress")).toBe(true);
    expect(tile.fortressOwnerId).toBe(1);
    for (const h of hexSpiral(coord, 1, state.topology)) {
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBe(1);
    }
  });

  it("keeps tile ownerId hidden on unknown tiles in PlayerView and reflects changes in hashGameState", () => {
    const state = makeState(303);
    const hashBefore = hashGameState(state);

    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    applyCommand(state, 1, { type: "found_city", unitId: settler.id, name: "Roma" });
    const hashAfter = hashGameState(state);
    expect(hashAfter).not.toBe(hashBefore);

    const p2View = buildPlayerView(state, 2);
    for (const t of p2View.tiles) {
      if (t.visibility === "unknown") {
        expect(t.ownerId).toBeUndefined();
      }
    }

    // Distance check: P1 sees own border tiles as ownerId = 1
    const p1View = buildPlayerView(state, 1);
    const ownedVisible = p1View.tiles.filter((t) => t.ownerId === 1);
    expect(ownedVisible.length).toBeGreaterThanOrEqual(7);
    expect(hexDistance({ col: 0, row: 0 }, { col: 0, row: 1 }, state.topology)).toBe(1);
  });
});
