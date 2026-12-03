import { describe, expect, it } from "bun:test";
import {
  assignCityWorkers,
  canFoundCityAt,
  computeTileYield,
  createGameState,
  evaluateCity,
  execFoundCity,
  execSetCityProduction,
  execWorkTile,
  getFoodBoxSize,
  MIN_CITY_DISTANCE,
  processCityTurn,
  type TileState,
} from "@metis/engine";
import { hexDistance, hexToIndex, isInsideHexWorld } from "@metis/shared";

describe("civ2civ3 city & yield rules", () => {
  it("enforces unified MIN_CITY_DISTANCE = 4 (rejects distances 1..3, accepts distance 4)", () => {
    expect(MIN_CITY_DISTANCE).toBe(4);
    const state = createGameState({ seed: 12, hexRadius: 8, turnMode: "wego", maxTurns: 50, barbarians: false }, [
      { id: 1, name: "Rome", isBot: false },
    ]);
    for (const t of state.tiles) {
      if (isInsideHexWorld(t, state.topology)) t.terrain = "grassland";
    }
    const settler = [...state.units.values()].find((u) => u.type === "settlers")!;
    const center = { col: 8, row: 8 };
    settler.col = center.col;
    settler.row = center.row;
    expect(execFoundCity(state, 1, settler.id, "Roma", []).ok).toBe(true);

    for (const d of [1, 2, 3]) {
      const target = { col: center.col, row: center.row + d };
      expect(hexDistance(center, target, state.topology)).toBe(d);
      expect(canFoundCityAt(state, target).ok).toBe(false);
    }
    const validTarget = { col: center.col, row: center.row + 4 };
    expect(hexDistance(center, validTarget, state.topology)).toBe(4);
    expect(canFoundCityAt(state, validTarget).ok).toBe(true);
  });

  it("applies Despotism -1 penalty on outputs >= 3 and removes it under Monarchy/Republic", () => {
    const irrigatedGrassland: TileState = {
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
    expect(computeTileYield(irrigatedGrassland, "despotism", false)).toEqual({
      food: 2, // 3F -> 2F under despotism (threshold 2)
      shields: 0,
      trade: 1,
    });
    expect(computeTileYield(irrigatedGrassland, "monarchy", false)).toEqual({
      food: 3,
      shields: 0,
      trade: 1,
    });
    // Republic adds +1 trade on tiles already producing >= 1 trade
    expect(computeTileYield(irrigatedGrassland, "republic", false)).toEqual({
      food: 3,
      shields: 0,
      trade: 2,
    });
  });

  it("retains 50% food on growth with a Granary and deducts popCost = 2 for Settlers", () => {
    const state = createGameState(
      {
        seed: 5,
        hexRadius: 7,
        turnMode: "wego",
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
    const foundRes = execFoundCity(state, 1, settler.id, "Roma", []);
    expect(foundRes.ok).toBe(true);

    const city = [...state.cities.values()][0]!;
    const owner = state.players.get(1)!;
    city.buildings.add("granary");

    // Pre-fill foodStock so next turn triggers growth from size 1 -> 2 (retaining 50% + overflow)
    const box = getFoodBoxSize(1); // 20
    assignCityWorkers(state, city);
    const expectedSurplus = evaluateCity(state, city).foodSurplus;
    city.foodStock = box - 1;
    // Put a mine-less forest nearby so city has surplus food
    const events1 = processCityTurn(state, city, owner);
    expect(events1.some((e) => e.type === "city_grew" && e.newSize === 2)).toBe(true);
    expect(city.foodStock).toBe(Math.floor(box * 0.5) + (box - 1 + expectedSurplus - box));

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

  it("applies civ2civ3 Growth_Food / Shrink_Food by size and Granary, keeping surplus", () => {
    const state = createGameState({ seed: 5, hexRadius: 7, turnMode: "wego", maxTurns: 50 }, [
      { id: 1, name: "Rome", isBot: false },
    ]);
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
    }
    const settler = [...state.units.values()].find((u) => u.type === "settlers")!;
    expect(execFoundCity(state, 1, settler.id, "Roma", []).ok).toBe(true);
    const city = [...state.cities.values()][0]!;
    const owner = state.players.get(1)!;

    // Size 5 -> 6 without Granary: nothing carried but surplus
    city.size = 5;
    assignCityWorkers(state, city);
    let surplus = evaluateCity(state, city).foodSurplus;
    city.foodStock = getFoodBoxSize(5) - surplus + 2;
    processCityTurn(state, city, owner);
    expect(city.size).toBe(6);
    expect(city.foodStock).toBe(2);

    // Size 5 -> 6 with Granary: 34% of size-6 box (30) = 10 + surplus 2
    city.size = 5;
    city.buildings.add("granary");
    assignCityWorkers(state, city);
    surplus = evaluateCity(state, city).foodSurplus;
    city.foodStock = getFoodBoxSize(5) - surplus + 2;
    processCityTurn(state, city, owner);
    expect(city.size).toBe(6);
    expect(city.foodStock).toBe(10 + 2);

    // Famine at size 3 (free 50%) keeps half the size-2 box
    city.buildings.delete("granary");
    city.size = 3;
    city.workedTileIndices = [];
    city.manualWorkers = true;
    city.foodStock = 0;
    processCityTurn(state, city, owner);
    expect(city.size).toBe(2);
    expect(city.foodStock).toBe(10);

    // Famine at size 5 without Granary: stock 0; with Granary: 34% of size-4 box (20) = 6
    for (const [granary, expected] of [
      [false, 0],
      [true, 6],
    ] as const) {
      if (granary) city.buildings.add("granary");
      city.size = 5;
      city.workedTileIndices = [];
      city.foodStock = 0;
      processCityTurn(state, city, owner);
      expect(city.size).toBe(4);
      expect(city.foodStock).toBe(expected);
    }
  });

  it("computes civ2civ3 food waste by capital distance, reduced by Granary/Courthouse, none in Anarchy", () => {
    const state = createGameState({ seed: 5, hexRadius: 7, turnMode: "wego", maxTurns: 50 }, [
      { id: 1, name: "Rome", isBot: false },
    ]);
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
    }
    const settler = [...state.units.values()].find((u) => u.type === "settlers")!;
    expect(execFoundCity(state, 1, settler.id, "Roma", []).ok).toBe(true);
    const city = [...state.cities.values()][0]!;
    const owner = state.players.get(1)!;
    city.size = 8;
    assignCityWorkers(state, city);

    // With the Palace the city is the capital: no distance waste
    city.buildings.add("palace");
    expect(evaluateCity(state, city).wasteFood).toBe(0);

    // No capital -> distance 16: 1%/tile halved = 8%
    city.buildings.delete("palace");
    const base = evaluateCity(state, city);
    expect(base.foodOutput).toBeGreaterThan(12);
    expect(base.wasteFood).toBe(Math.floor((base.foodOutput * 8) / 100));
    expect(base.wasteFood).toBeGreaterThan(0);

    // Granary: -25 more points of reduction -> 4%
    city.buildings.add("granary");
    const withGranary = evaluateCity(state, city);
    expect(withGranary.wasteFood).toBe(Math.floor((withGranary.foodOutput * 4) / 100));

    // Granary + Courthouse remove food waste entirely
    city.buildings.add("courthouse");
    expect(evaluateCity(state, city).wasteFood).toBe(0);

    // Anarchy: no food waste
    city.buildings.delete("granary");
    city.buildings.delete("courthouse");
    owner.government = "anarchy";
    expect(evaluateCity(state, city).wasteFood).toBe(0);
  });

  it("advances through city buildQueue on completion and rejects duplicate buildings", () => {
    const state = createGameState({ seed: 8, hexRadius: 7, turnMode: "wego", maxTurns: 50 }, [
      { id: 1, name: "Athens", isBot: false },
    ]);
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
    }
    const settler = [...state.units.values()].find((u) => u.type === "settlers")!;
    expect(execFoundCity(state, 1, settler.id, "Athens", []).ok).toBe(true);
    const city = [...state.cities.values()][0]!;
    const owner = state.players.get(1)!;

    // Duplicate building in queue should be rejected
    const dup = execSetCityProduction(state, 1, city.id, { kind: "building", id: "barracks" }, [
      { kind: "building", id: "barracks" },
    ]);
    expect(dup.ok).toBe(false);

    // Valid queue: Warriors -> Barracks -> Workers
    const ok = execSetCityProduction(state, 1, city.id, { kind: "unit", id: "warriors" }, [
      { kind: "building", id: "barracks" },
      { kind: "unit", id: "workers" },
    ]);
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

  it("auto-irrigates unmined irrigable city centers (civ2civ3) without spreading irrigation until manually irrigated", () => {
    const mkTile = (terrain: TileState["terrain"], extras: TileState["extras"] = new Set()): TileState => ({
      col: 4,
      row: 4,
      terrain,
      resource: null,
      extras,
      ownerId: null,
      fortressOwnerId: null,
      continentId: 1,
    });

    // Plains (1/1/0): city center gets +1 food auto-irrigation -> 2F (no penalty under Despotism!)
    expect(computeTileYield(mkTile("plains"), "despotism", true)).toEqual({ food: 2, shields: 1, trade: 1 });

    // Grassland (2/0/0): city center gets +1 food -> 3F, penalized back to 2F under Despotism, full 3F under Monarchy
    expect(computeTileYield(mkTile("grassland"), "despotism", true)).toEqual({ food: 2, shields: 1, trade: 1 });
    expect(computeTileYield(mkTile("grassland"), "monarchy", true)).toEqual({ food: 3, shields: 1, trade: 1 });

    // Supermarket auto-farmland on unmined irrigable city center: 3F * 1.5 = 4F
    expect(computeTileYield(mkTile("grassland"), "monarchy", true, { hasSupermarket: true }).food).toBe(4);

    // Desert + River (Nile floods): city center gets +2 food -> 2F
    expect(computeTileYield(mkTile("desert", new Set(["river"])), "despotism", true).food).toBe(2);

    // Mined Hills city center does NOT receive automatic irrigation food (keeps base 1F + mine shields)
    expect(computeTileYield(mkTile("hills"), "monarchy", true).food).toBe(2);
    expect(computeTileYield(mkTile("hills", new Set(["mine"])), "monarchy", true).food).toBe(1);

    // Non-irrigable terrain (Forest 1/2/0) does NOT get automatic irrigation food
    expect(computeTileYield(mkTile("forest"), "monarchy", true).food).toBe(1);

    // Spreading irrigation: un-manually-irrigated city center does NOT act as an irrigation source for adjacent dry tiles
    const state = createGameState(
      {
        seed: 19,
        hexRadius: 7,
        turnMode: "wego",
        maxTurns: 50,
        barbarians: false,
      },
      [{ id: 1, name: "Rome", isBot: false }],
    );
    for (const t of state.tiles) {
      t.terrain = "plains";
      t.resource = null;
      t.extras.clear();
    }
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    settler.col = 5;
    settler.row = 5;
    expect(execFoundCity(state, 1, settler.id, undefined, []).ok).toBe(true);
    const centerTile = state.tiles[hexToIndex({ col: 5, row: 5 }, state.topology)]!;
    expect(centerTile.extras.has("irrigation")).toBe(false);

    // Place a worker on an adjacent dry plains tile (5, 4) — cannot irrigate because city center lacks manual irrigation
    const workerId = state.nextUnitId++;
    state.units.set(workerId, {
      id: workerId,
      ownerId: 1,
      type: "workers",
      col: 5,
      row: 4,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      homeCityId: null,
      transportId: null,
      cargoIds: [],
      workerTask: null,
      fuelLeft: 0,
      actedThisTurn: false,
    });
    expect(execWorkTile(state, 1, workerId, "irrigation").ok).toBe(false);

    // Once the city center IS manually irrigated, adjacent dry tile (5, 4) CAN now be irrigated
    centerTile.extras.add("irrigation");
    expect(execWorkTile(state, 1, workerId, "irrigation").ok).toBe(true);
  });
});
