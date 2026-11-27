import { describe, expect, it } from "bun:test";
import { hexToIndex, SINGLE_MOVE } from "@arete/shared";
import {
  createEmptyTurnOrders,
  createGameState,
  ensureCityCenterInfra,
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
      goodyHuts: false,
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
    resolveTurn(s.state, new Map([[1, orders], [2, createEmptyTurnOrders(1)]]));
    const after = s.state.units.get(1)!;
    expect(after.workerTask).toBeNull();
    expect(after.standingOrder).toBeNull();
  });
});
