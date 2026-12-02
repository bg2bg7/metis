import { describe, expect, it } from "bun:test";
import { hexToIndex, SINGLE_MOVE } from "@metis/shared";
import {
  createEmptyTurnOrders,
  createGameState,
  ensureCityCenterInfra,
  execFoundCity,
  execWorkTile,
  resolveTurn,
  type TurnOrders,
} from "../src/index";

function setup() {
  const state = createGameState(
    {
      seed: 7,
      width: 16,
      height: 12,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 50,
      barbarians: false,
    },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ],
  );
  for (const t of state.tiles) {
    t.terrain = "grassland";
    t.resource = null;
    t.extras.clear();
  }
  state.units.clear();
  state.cities.clear();
  const pos = { col: 6, row: 6 };
  state.units.set(1, {
    id: 1,
    ownerId: 1,
    type: "workers",
    col: pos.col,
    row: pos.row,
    hp: 10,
    movesLeft: SINGLE_MOVE,
    fortified: false,
    veteranLevel: 0,
    actedThisTurn: false,
    homeCityId: null,
    cargoIds: [],
    transportId: null,
    fuelLeft: 0,
    workerTask: null,
    standingOrder: null,
  });
  // Keep Player 2 alive far away so resolveTurn does not end the game
  state.units.set(2, {
    id: 2,
    ownerId: 2,
    type: "workers",
    col: 14,
    row: 10,
    hp: 10,
    movesLeft: SINGLE_MOVE,
    fortified: false,
    veteranLevel: 0,
    actedThisTurn: false,
    homeCityId: null,
    cargoIds: [],
    transportId: null,
    fuelLeft: 0,
    workerTask: null,
    standingOrder: null,
  });
  const at = (c: { col: number; row: number }) => state.tiles[hexToIndex(c, state.topology)]!;
  return { state, pos, at };
}

describe("roads on river tiles require Bridge Building", () => {
  it("rejects road on a river tile without Bridge Building, accepts with it", () => {
    const s = setup();
    s.at(s.pos).extras.add("river");
    expect(execWorkTile(s.state, 1, 1, "road").ok).toBe(false);
    s.state.players.get(1)!.knownTechs.add("bridge_building");
    expect(execWorkTile(s.state, 1, 1, "road").ok).toBe(true);
  });

  it("does not restrict roads on non-river tiles", () => {
    const s = setup();
    expect(execWorkTile(s.state, 1, 1, "road").ok).toBe(true);
  });
});

describe("city-center infrastructure", () => {
  it("adds road to city centers, and railroad once Railroad is known", () => {
    const s = setup();
    const cityPos = { col: 9, row: 6 };
    s.state.cities.set(5, { id: 5, ownerId: 1, col: cityPos.col, row: cityPos.row } as never);
    ensureCityCenterInfra(s.state);
    expect(s.at(cityPos).extras.has("road")).toBe(true);
    expect(s.at(cityPos).extras.has("railroad")).toBe(false);
    s.state.players.get(1)!.knownTechs.add("railroad");
    ensureCityCenterInfra(s.state);
    expect(s.at(cityPos).extras.has("railroad")).toBe(true);
    // idempotent
    ensureCityCenterInfra(s.state);
    expect(s.at(cityPos).extras.has("road")).toBe(true);
  });

  it("founds a city with a road, grants 1-fragment road entry, and upgrades to railroad on the turn Railroad completes", () => {
    const s = setup();
    const cityPos = { col: 6, row: 5 };
    s.state.units.set(3, {
      id: 3,
      ownerId: 1,
      type: "settlers",
      col: cityPos.col,
      row: cityPos.row,
      hp: 20,
      movesLeft: SINGLE_MOVE,
      fortified: false,
      veteranLevel: 0,
      actedThisTurn: false,
      homeCityId: null,
      cargoIds: [],
      transportId: null,
      fuelLeft: 0,
      workerTask: null,
      standingOrder: null,
    });
    expect(execFoundCity(s.state, 1, 3, "Roadtown", []).ok).toBe(true);
    expect(s.at(cityPos).extras.has("road")).toBe(true);

    // Worker on adjacent roaded tile moves into the city for 1 fragment (leaving SINGLE_MOVE - 1)
    s.at(s.pos).extras.add("road");
    // Give Player 1 railroad prereqs and nearly complete railroad so it finishes during this turn
    const p1 = s.state.players.get(1)!;
    p1.knownTechs.add("steam_engine");
    p1.knownTechs.add("bridge_building");
    p1.currentResearch = "railroad";
    p1.researchBulbs = 9999;

    const orders: TurnOrders = {
      ...createEmptyTurnOrders(1),
      units: [{ unitId: 1, path: [cityPos] }],
    };
    const res = resolveTurn(
      s.state,
      new Map([
        [1, orders],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    expect(res.rejectedOrders.get(1) ?? []).toEqual([]);
    expect(s.state.units.get(1)!.col).toBe(cityPos.col);
    expect(s.state.units.get(1)!.row).toBe(cityPos.row);
    // Railroad completed during Phase 7 and city center was upgraded on the SAME turn
    expect(p1.knownTechs.has("railroad")).toBe(true);
    expect(s.at(cityPos).extras.has("railroad")).toBe(true);
  });
});

describe("worker order cancel", () => {
  it("clearStandingOrder abandons an in-progress worker task", () => {
    const s = setup();
    const worker = s.state.units.get(1)!;
    worker.workerTask = { kind: "road", turnsRemaining: 3 };
    worker.movesLeft = 0;
    worker.standingOrder = { path: [], autoMode: "worker" };
    const orders: TurnOrders = {
      ...createEmptyTurnOrders(1),
      units: [{ unitId: 1, clearStandingOrder: true }],
    };
    resolveTurn(
      s.state,
      new Map([
        [1, orders],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    const after = s.state.units.get(1)!;
    expect(after.workerTask).toBeNull();
    expect(after.standingOrder).toBeNull();
    expect(after.movesLeft).toBeGreaterThan(0);
  });

  it("issuing a new non-auto_worker order also abandons an in-progress worker task", () => {
    const s = setup();
    const worker = s.state.units.get(1)!;
    worker.workerTask = { kind: "road", turnsRemaining: 3 };
    worker.movesLeft = 0;
    const orders: TurnOrders = {
      ...createEmptyTurnOrders(1),
      units: [{ unitId: 1, action: { kind: "skip" } }],
    };
    resolveTurn(
      s.state,
      new Map([
        [1, orders],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    const after = s.state.units.get(1)!;
    expect(after.workerTask).toBeNull();
    expect(after.movesLeft).toBeGreaterThan(0);
  });
});
