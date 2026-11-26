import { describe, expect, it } from "bun:test";
import {
  applyCommand,
  computeTileYield,
  createGameState,
  getFoodBoxSize,
  processCityTurn,
  type TileState,
} from "@arete/engine";
import { hexToIndex } from "@arete/shared";

describe("civ2civ3 city & yield rules", () => {
  it("applies Despotism -1 penalty on outputs >= 3 and removes it under Monarchy/Republic", () => {
    const irrigatedGrass: TileState = {
      col: 2,
      row: 2,
      terrain: "grassland",
      resource: null,
      extras: new Set(["irrigation", "road"]),
      ownerId: null,
      fortressOwnerId: null,
      continentId: 1,
    };
    // Base grassland 2F + irrigation 1F = 3F; road +1T = 1T
    expect(computeTileYield(irrigatedGrass, "despotism", false)).toEqual({
      food: 2, // 3 -> 2 under despotism
      shields: 0,
      trade: 1,
    });
    expect(computeTileYield(irrigatedGrass, "monarchy", false)).toEqual({
      food: 3,
      shields: 0,
      trade: 1,
    });
    // Republic adds +1 trade on tiles already producing >= 1 trade
    expect(computeTileYield(irrigatedGrass, "republic", false)).toEqual({
      food: 3,
      shields: 0,
      trade: 2,
    });
  });

  it("retains 50% food on growth with a Granary and deducts popCost = 2 for Settlers", () => {
    const state = createGameState(
      {
        seed: 5,
        width: 14,
        height: 12,
        wrapX: true,
        wrapY: false,
        turnMode: "alternating",
        maxTurns: 50,
      },
      [{ id: 1, name: "Rome", isBot: false }],
    );

    // Flatten map to grassland so yields are predictable
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
    }

    const settler = [...state.units.values()].find((u) => u.type === "settlers")!;
    const foundRes = applyCommand(state, 1, { type: "found_city", unitId: settler.id, name: "Roma" });
    expect(foundRes.ok).toBe(true);

    const city = [...state.cities.values()][0]!;
    const owner = state.players.get(1)!;
    city.buildings.add("granary");

    // Pre-fill foodStock so next turn triggers growth from size 1 -> 2
    const box = getFoodBoxSize(1); // 20
    city.foodStock = box - 1;
    // Put a mine-less forest nearby so city has surplus food
    const events1 = processCityTurn(state, city, owner);
    expect(events1.some((e) => e.type === "city_grew" && e.newSize === 2)).toBe(true);
    expect(city.foodStock).toBe(Math.floor(box * 0.5));

    // Grow to size 3 and build a Settler (buildCost 30, popCost 2)
    city.size = 3;
    city.production = { kind: "unit", id: "settlers" };
    city.shieldStock = 30;
    const tileIdx = hexToIndex(city, state.topology);
    state.tiles[tileIdx]!.terrain = "plains";
    const events2 = processCityTurn(state, city, owner);
    expect(events2.some((e) => e.type === "production_completed")).toBe(true);
    expect(city.size).toBe(1); // 3 - 2 = 1
  });

  it("advances through city buildQueue on completion and rejects duplicate buildings", () => {
    const state = createGameState(
      { seed: 8, width: 14, height: 12, wrapX: true, wrapY: false, turnMode: "alternating", maxTurns: 50 },
      [{ id: 1, name: "Athens", isBot: false }],
    );
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
    }
    const settler = [...state.units.values()].find((u) => u.type === "settlers")!;
    expect(applyCommand(state, 1, { type: "found_city", unitId: settler.id, name: "Athens" }).ok).toBe(true);
    const city = [...state.cities.values()][0]!;
    const owner = state.players.get(1)!;

    // Duplicate building in queue should be rejected
    const dup = applyCommand(state, 1, {
      type: "set_city_build_queue",
      cityId: city.id,
      production: { kind: "building", id: "barracks" },
      buildQueue: [{ kind: "building", id: "barracks" }],
    });
    expect(dup.ok).toBe(false);

    // Valid queue: Warriors -> Barracks -> Workers
    const ok = applyCommand(state, 1, {
      type: "set_city_build_queue",
      cityId: city.id,
      production: { kind: "unit", id: "warriors" },
      buildQueue: [
        { kind: "building", id: "barracks" },
        { kind: "unit", id: "workers" },
      ],
    });
    expect(ok.ok).toBe(true);

    city.shieldStock = 10;
    processCityTurn(state, city, owner);
    expect(city.production).toEqual({ kind: "building", id: "barracks" });
    expect(city.buildQueue).toEqual([{ kind: "unit", id: "workers" }]);

    city.shieldStock = 30;
    processCityTurn(state, city, owner);
    expect(city.buildings.has("barracks")).toBe(true);
    expect(city.production).toEqual({ kind: "unit", id: "workers" });
    expect(city.buildQueue).toHaveLength(0);
  });
});
