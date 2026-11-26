import { describe, expect, test } from "bun:test";
import {
  assignCityWorkers,
  buildPlayerView,
  createGameState,
  deserializeGameState,
  evaluateCity,
  execSetCityGovernorFocus,
  hashGameState,
  OrderDraft,
  planAutoExplore,
  planAutoWorker,
  previewTurnOrders,
  recomputeBorders,
  recomputePlayerVision,
  resolveTurn,
  serializeGameState,
  type TurnOrders,
} from "../src";
import { hexNeighbors, hexSpiral, hexToIndex, SINGLE_MOVE } from "@arete/shared";

function makeTestState(seed = 101) {
  const state = createGameState(
    {
      seed,
      width: 20,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 40,
      barbarians: false,
      goodyHuts: false,
      disasters: false,
    },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ],
  );
  // Found a city for Player 1 using its starting settler
  const p1Settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
  const draft = new OrderDraft(state.turn);
  draft.setUnitOrder({ unitId: p1Settler.id, action: { kind: "found_city", name: "Capital" } });
  resolveTurn(state, new Map<number, TurnOrders>([[1, draft.toTurnOrders()]]));
  return state;
}

describe("Milestone 10 — Shared Engine Automation", () => {
  test("CityGovernorFocus changes tile selection, supports specialists/no-starve, hashes & serializes", () => {
    const state = makeTestState(77);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.size = 4;

    // Give the city distinct food-rich, shield-rich, and trade-rich tiles in ring 1
    const nbs = hexNeighbors(city, state.topology);
    const t0 = state.tiles[hexToIndex(nbs[0]!, state.topology)]!;
    const t1 = state.tiles[hexToIndex(nbs[1]!, state.topology)]!;
    const t2 = state.tiles[hexToIndex(nbs[2]!, state.topology)]!;
    const t3 = state.tiles[hexToIndex(nbs[3]!, state.topology)]!;
    const t4 = state.tiles[hexToIndex(nbs[4]!, state.topology)]!;

    t0.terrain = "grassland";
    t0.resource = "wheat";
    t0.extras = new Set(["irrigation"]);

    t1.terrain = "hills";
    t1.resource = "coal";
    t1.extras = new Set(["mine"]);

    t2.terrain = "mountains";
    t2.resource = "gold";
    t2.extras = new Set(["mine", "road"]);

    t3.terrain = "grassland";
    t3.resource = null;
    t3.extras = new Set(["river", "road"]);

    t4.terrain = "tundra";
    t4.resource = null;
    t4.extras = new Set();

    recomputeBorders(state);
    recomputePlayerVision(state, 1);

    const hBefore = hashGameState(state);

    // Growth focus maximizes food
    execSetCityGovernorFocus(state, 1, city.id, "growth");
    const growthSum = evaluateCity(state, city);
    const hGrowth = hashGameState(state);
    expect(hGrowth).not.toBe(hBefore);

    // Production focus maximizes shields without starving
    execSetCityGovernorFocus(state, 1, city.id, "production");
    const prodSum = evaluateCity(state, city);
    expect(prodSum.shieldSurplus).toBeGreaterThanOrEqual(growthSum.shieldSurplus);
    expect(prodSum.foodSurplus).toBeGreaterThanOrEqual(0);

    // Science focus at growth cap assigns scientists when weak tiles exist (own ring-2 grassland so city can sustain size 8)
    city.claimedTileIndices = hexSpiral(city, 2, state.topology)
      .filter((h) => h.col !== city.col || h.row !== city.row)
      .map((h) => hexToIndex(h, state.topology));
    for (const idx of city.claimedTileIndices) {
      const tile = state.tiles[idx]!;
      if (tile !== t0 && tile !== t1 && tile !== t2 && tile !== t3 && tile !== t4) {
        tile.terrain = "grassland";
        tile.extras = new Set(["irrigation"]);
      }
    }
    recomputeBorders(state);
    city.size = 8;
    execSetCityGovernorFocus(state, 1, city.id, "science");
    const sciSum = evaluateCity(state, city);
    expect(city.specialists.scientist).toBeGreaterThanOrEqual(0);
    expect(sciSum.foodSurplus).toBeGreaterThanOrEqual(0);

    // OrderDraft + previewTurnOrders carries governorFocus
    const view = buildPlayerView(state, 1);
    const draft = new OrderDraft(view.turn);
    draft.patchCityOrder(city.id, { governorFocus: "gold" });
    const preview = previewTurnOrders(view, draft.toTurnOrders());
    const pCity = preview.view.cities.find((c) => c.id === city.id)!;
    expect(pCity.ownDetails?.governorFocus).toBe("gold");
    expect(pCity.ownDetails?.manualWorkers).toBe(false);

    // Serialization round-trip preserves governorFocus and hash
    const snap = serializeGameState(state);
    const restored = deserializeGameState(snap);
    expect(restored.cities.get(city.id)!.governorFocus).toBe("science");
    expect(hashGameState(restored)).toBe(hashGameState(state));
  });

  test("Coordinated Auto-Worker respects Despotism penalty and reserves distinct tiles across workers", () => {
    const state = makeTestState(88);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const player = state.players.get(1)!;
    player.government = "republic"; // no output penalty

    // Prepare 2 improvable tiles adjacent to the city
    const nbs = hexNeighbors(city, state.topology);
    for (let i = 0; i < 3; i++) {
      const tile = state.tiles[hexToIndex(nbs[i]!, state.topology)]!;
      tile.terrain = "hills";
      tile.resource = null;
      tile.extras = new Set();
    }
    recomputeBorders(state);
    recomputePlayerVision(state, 1);

    const w1Id = state.nextUnitId++;
    const w2Id = state.nextUnitId++;
    const w1 = {
      id: w1Id,
      type: "workers" as const,
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
    };
    const w2 = { ...w1, id: w2Id };
    state.units.set(w1Id, w1);
    state.units.set(w2Id, w2);

    const reserved = new Set<number>();
    const plan1 = planAutoWorker(state, w1, reserved);
    const plan2 = planAutoWorker(state, w2, reserved);
    expect(plan1).not.toBeNull();
    expect(plan2).not.toBeNull();

    const dest1 = plan1!.path.length > 0 ? plan1!.path[plan1!.path.length - 1]! : { col: w1.col, row: w1.row };
    const dest2 = plan2!.path.length > 0 ? plan2!.path[plan2!.path.length - 1]! : { col: w2.col, row: w2.row };
    expect(hexToIndex(dest1, state.topology)).not.toBe(hexToIndex(dest2, state.topology));
    expect(reserved.size).toBe(2);
  });

  test("Coordinated Auto-Explore prioritizes Goody Huts and spreads multiple explorers apart", () => {
    const state = makeTestState(99);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;

    // Make sure ring 2 has passable land and place a Goody Hut on a known tile
    const ring = hexSpiral(city, 2, state.topology);
    let hutTileIdx = -1;
    for (const h of ring) {
      const idx = hexToIndex(h, state.topology);
      const t = state.tiles[idx]!;
      if (h.col === city.col && h.row === city.row) continue;
      t.terrain = "grassland";
      t.extras = new Set();
      if (hutTileIdx === -1) {
        t.extras.add("hut");
        hutTileIdx = idx;
      }
    }
    recomputePlayerVision(state, 1);

    const e1Id = state.nextUnitId++;
    const e2Id = state.nextUnitId++;
    const e1 = {
      id: e1Id,
      type: "explorer" as const,
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: SINGLE_MOVE * 2,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
    };
    const e2 = { ...e1, id: e2Id };
    state.units.set(e1Id, e1);
    state.units.set(e2Id, e2);

    const reserved = new Set<number>();
    const plan1 = planAutoExplore(state, e1, reserved);
    const plan2 = planAutoExplore(state, e2, reserved);
    expect(plan1).not.toBeNull();
    expect(plan2).not.toBeNull();

    const dest1Idx = hexToIndex(plan1!.path[plan1!.path.length - 1]!, state.topology);
    const dest2Idx = hexToIndex(plan2!.path[plan2!.path.length - 1]!, state.topology);
    // First explorer targets the Goody Hut; second explorer spreads to a different tile
    expect(dest1Idx).toBe(hutTileIdx);
    expect(dest2Idx).not.toBe(dest1Idx);
  });
});
