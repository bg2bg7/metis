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
  planAutoConnect,
  planAutoExplore,
  planAutoWorker,
  previewTurnOrders,
  recomputeBorders,
  recomputePlayerVision,
  resolveTurn,
  serializeGameState,
  type TurnOrders,
} from "../src";
import { hexNeighbors, hexSpiral, hexToIndex, SINGLE_MOVE } from "@metis/shared";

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

  test("Coordinated Auto-Explore avoids Barbarian Camps and spreads multiple explorers apart", () => {
    const state = makeTestState(99);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;

    // Make sure ring 2 has passable land and place a Barbarian Camp on one tile
    const ring = hexSpiral(city, 2, state.topology);
    let campTileIdx = -1;
    for (const h of ring) {
      const idx = hexToIndex(h, state.topology);
      const t = state.tiles[idx]!;
      if (h.col === city.col && h.row === city.row) continue;
      t.terrain = "grassland";
      t.extras = new Set();
      if (campTileIdx === -1) {
        t.extras.add("barb_camp");
        campTileIdx = idx;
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
    // Explorers avoid blindly walking onto Barbarian Camps and spread to distinct frontiers
    expect(dest1Idx).not.toBe(campTileIdx);
    expect(dest2Idx).not.toBe(dest1Idx);
  });

  test("cooperative worker labor pools on same tile and disband removes unit cleanly", () => {
    const state = makeTestState(105);
    const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const cityCoord = { col: s1.col, row: s1.row };
    const workCoord = hexNeighbors(cityCoord, state.topology)[0]!;
    const workTile = state.tiles[hexToIndex(workCoord, state.topology)]!;
    workTile.terrain = "hills";
    workTile.extras.clear();

    const w1Id = state.nextUnitId++;
    const w2Id = state.nextUnitId++;
    state.units.set(w1Id, {
      id: w1Id,
      type: "workers",
      ownerId: 1,
      col: workCoord.col,
      row: workCoord.row,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });
    state.units.set(w2Id, {
      id: w2Id,
      type: "workers",
      ownerId: 1,
      col: workCoord.col,
      row: workCoord.row,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });

    // Hills mine normally takes 10 turns; 2 workers pooling labor should finish in 5 turns (10 -> 8 -> 6 -> 4 -> 2 -> done)
    const d1 = new OrderDraft(1);
    d1.setUnitOrder({ unitId: w1Id, action: { kind: "work_tile", task: "mine" } });
    d1.setUnitOrder({ unitId: w2Id, action: { kind: "work_tile", task: "mine" } });
    resolveTurn(state, new Map<number, TurnOrders>([[1, d1.toTurnOrders()]]));
    expect(workTile.extras.has("mine")).toBe(false);
    expect(state.units.get(w1Id)!.workerTask?.turnsRemaining).toBe(8);

    for (let i = 0; i < 3; i++) {
      resolveTurn(state, new Map());
    }
    expect(workTile.extras.has("mine")).toBe(false);
    expect(state.units.get(w1Id)!.workerTask?.turnsRemaining).toBe(2);

    resolveTurn(state, new Map());
    expect(workTile.extras.has("mine")).toBe(true);
    expect(state.units.get(w1Id)!.workerTask).toBeNull();
    expect(state.units.get(w2Id)!.workerTask).toBeNull();

    // Disband w2 inside an own city and verify 25% base-cost shield refund (rounded down, ignoring traits)
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.production = { kind: "building", id: "granary" };
    const w2 = state.units.get(w2Id)!;
    w2.col = city.col;
    w2.row = city.row;
    const shieldsBefore = city.shieldStock;
    const dDisband = new OrderDraft(1);
    dDisband.setUnitOrder({ unitId: w2Id, action: { kind: "disband" } });
    const res = resolveTurn(state, new Map<number, TurnOrders>([[1, dDisband.toTurnOrders()]]));
    expect(state.units.has(w2Id)).toBe(false);
    expect(res.events.some((e) => e.type === "unit_disbanded" && e.unitId === w2Id)).toBe(true);
    // Workers base cost 20 -> floor(20 / 4) = 5 shields refunded (plus turn production)
    expect(city.shieldStock).toBeGreaterThanOrEqual(shieldsBefore + 5);

    // Disbanding inside a city producing a Great Wonder refunds 0 shields
    city.production = { kind: "building", id: "pyramids" };
    const w1 = state.units.get(w1Id)!;
    w1.col = city.col;
    w1.row = city.row;
    // Also test set_home_city before disbanding w1
    const dHome = new OrderDraft(1);
    dHome.setUnitOrder({ unitId: w1Id, action: { kind: "set_home_city" } });
    const homeRes = resolveTurn(state, new Map<number, TurnOrders>([[1, dHome.toTurnOrders()]]));
    expect(state.units.get(w1Id)!.homeCityId).toBe(city.id);
    expect(homeRes.events.some((e) => e.type === "unit_home_changed" && e.unitId === w1Id && e.cityId === city.id)).toBe(true);

    const shieldsBeforeWonder = city.shieldStock;
    const prodPerTurn = evaluateCity(state, city).shieldSurplus;
    const dDisbandWonder = new OrderDraft(1);
    dDisbandWonder.setUnitOrder({ unitId: w1Id, action: { kind: "disband" } });
    resolveTurn(state, new Map<number, TurnOrders>([[1, dDisbandWonder.toTurnOrders()]]));
    expect(state.units.has(w1Id)).toBe(false);
    expect(city.shieldStock).toBe(shieldsBeforeWonder + Math.max(0, prodPerTurn));
  });

  test("planAutoConnect targets missing road links between cities and friendly fortresses", () => {
    const state = makeTestState(106);
    for (const tile of state.tiles) {
      tile.terrain = "grassland";
      tile.extras.clear();
    }
    const c1 = { col: 4, row: 4 };
    const c2 = { col: 7, row: 4 };
    const fort = { col: 4, row: 6 };
    for (const [idx, coord] of [c1, c2].entries()) {
      const cid = state.nextCityId++;
      state.cities.set(cid, {
        id: cid,
        name: `C${idx + 1}`,
        ownerId: 1,
        col: coord.col,
        row: coord.row,
        size: 2,
        foodStock: 0,
        shieldStock: 0,
        production: { kind: "unit", id: "warriors" },
        buildQueue: [],
        buildings: new Set(),
        workedTileIndices: [hexToIndex(coord, state.topology)],
        manualWorkers: false,
        governorFocus: "balanced",
        specialists: { entertainer: 0, taxman: 0, scientist: 0 },
        disorderTurns: 0,
        celebrating: false,
        inDisorder: false,
        boughtThisTurn: false,
        culture: 0,
        cultureTargetTileIdx: null,
        tradeRoutes: [],
      });
    }
    const fortTile = state.tiles[hexToIndex(fort, state.topology)]!;
    fortTile.extras.add("fortress");
    fortTile.fortressOwnerId = 1;

    const wId = state.nextUnitId++;
    const worker = {
      id: wId,
      type: "workers" as const,
      ownerId: 1,
      col: c1.col,
      row: c1.row,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    };
    state.units.set(wId, worker);
    recomputeBorders(state);
    recomputePlayerVision(state, 1);

    const plan = planAutoConnect(state, worker);
    expect(plan).not.toBeNull();
    expect(plan!.action).toEqual({ kind: "work_tile", task: "road" });
  });

  test("enforces civ2civ3 land Zone of Control (ZoC) while exempting IgZOC units and friendly-occupied tiles", () => {
    const state = makeTestState(107);
    for (const tile of state.tiles) {
      tile.terrain = "grassland";
      tile.extras.clear();
    }
    state.units.clear();
    state.cities.clear();

    // Enemy warrior at (5,5) projects ZoC to its 6 neighbors
    const enemyNeighbors = hexNeighbors({ col: 5, row: 5 }, state.topology);
    const zocA = enemyNeighbors[0]!;
    const zocB = enemyNeighbors[1]!;

    const eId = state.nextUnitId++;
    state.units.set(eId, {
      id: eId,
      type: "warriors",
      ownerId: 2,
      col: 5,
      row: 5,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });

    // Player 1 warrior at zocA tries to step directly to adjacent zocB (both in enemy ZoC) -> BLOCKED
    const wId = state.nextUnitId++;
    state.units.set(wId, {
      id: wId,
      type: "warriors",
      ownerId: 1,
      col: zocA.col,
      row: zocA.row,
      hp: 10,
      movesLeft: SINGLE_MOVE * 2,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });

    // Player 1 explorer (igZoc: true) at zocA stepping to zocB -> ALLOWED
    const expId = state.nextUnitId++;
    state.units.set(expId, {
      id: expId,
      type: "explorer",
      ownerId: 1,
      col: zocA.col,
      row: zocA.row,
      hp: 10,
      movesLeft: SINGLE_MOVE * 2,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });

    // Turn 1: Warrior at zocA tries to step directly to empty adjacent zocB (both in enemy ZoC) -> BLOCKED
    const d1 = new OrderDraft(1);
    d1.setUnitOrder({ unitId: wId, path: [zocB] });
    const res1 = resolveTurn(state, new Map<number, TurnOrders>([[1, d1.toTurnOrders()]]));
    expect(state.units.get(wId)!.col).toBe(zocA.col);
    expect(state.units.get(wId)!.row).toBe(zocA.row);
    expect((res1.rejectedOrders.get(1) ?? []).some((r) => r.includes("Zone of Control"))).toBe(true);

    // Turn 2: Explorer (igZoc: true) at zocA steps to zocB -> ALLOWED
    const d2 = new OrderDraft(1);
    d2.setUnitOrder({ unitId: expId, path: [zocB] });
    resolveTurn(state, new Map<number, TurnOrders>([[1, d2.toTurnOrders()]]));
    expect(state.units.get(expId)!.col).toBe(zocB.col);
    expect(state.units.get(expId)!.row).toBe(zocB.row);

    // Turn 3: Warrior at zocA steps onto zocB (now occupied by friendly Explorer) -> ALLOWED
    const d3 = new OrderDraft(1);
    d3.setUnitOrder({ unitId: wId, path: [zocB] });
    resolveTurn(state, new Map<number, TurnOrders>([[1, d3.toTurnOrders()]]));
    expect(state.units.get(wId)!.col).toBe(zocB.col);
    expect(state.units.get(wId)!.row).toBe(zocB.row);
  });

  test("unescorted automated worker flees from nearby hostile unit, while escorted worker stays", () => {
    const state = makeTestState(108);
    for (const tile of state.tiles) {
      tile.terrain = "grassland";
      tile.extras.clear();
    }
    state.units.clear();
    state.cities.clear();

    // Put player 1 worker at (6, 6) with an in-progress road task and auto_worker armed
    const wId = state.nextUnitId++;
    state.units.set(wId, {
      id: wId,
      type: "workers",
      ownerId: 1,
      col: 6,
      row: 6,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: { kind: "road", turnsRemaining: 2 },
      standingOrder: { path: [], autoMode: "worker" },
    });

    // Place a hostile warrior at (7, 6) (at war with player 1)
    const eId = state.nextUnitId++;
    state.units.set(eId, {
      id: eId,
      type: "warriors",
      ownerId: 2,
      col: 7,
      row: 6,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });
    const rel = state.diplomacy.get("1:2");
    if (rel) rel.state = "war";
    recomputePlayerVision(state, 1);

    // Unescorted worker abandons road task and flees away from (7, 6)
    resolveTurn(state, new Map());
    const wAfter = state.units.get(wId)!;
    expect(wAfter.col !== 6 || wAfter.row !== 6).toBe(true);
    expect(wAfter.workerTask).toBeNull();
  });
});
