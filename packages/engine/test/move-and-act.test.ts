import { describe, expect, it } from "bun:test";
import { hexToIndex, SINGLE_MOVE } from "@metis/shared";
import { createEmptyTurnOrders, createGameState, resolveTurn, type TurnOrders } from "../src/index";

function makeMoveActState() {
  const state = createGameState(
    {
      seed: 4242,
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
  // Keep Player 2 alive on the far side of the map so multi-turn resolution doesn't trigger Conquest
  state.units.set(99, {
    id: 99,
    ownerId: 2,
    type: "warriors",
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
  return state;
}

describe("WeGo Move + Act Chaining & Zero-Move Arrival Carryover", () => {
  it("lets a Worker move along a road/river (low cost) and start irrigating on the SAME turn", () => {
    const state = makeMoveActState();
    const start = { col: 6, row: 6 };
    const dest = { col: 6, row: 5 };
    // Put road on both tiles so movement costs 1/3 move (leaving 2/3 move to act)
    state.tiles[hexToIndex(start, state.topology)]!.extras.add("road");
    state.tiles[hexToIndex(dest, state.topology)]!.extras.add("road");
    state.tiles[hexToIndex(dest, state.topology)]!.extras.add("river");

    state.units.set(1, {
      id: 1,
      ownerId: 1,
      type: "workers",
      col: start.col,
      row: start.row,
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

    const p1Orders: TurnOrders = {
      ...createEmptyTurnOrders(1),
      units: [{ unitId: 1, path: [dest], action: { kind: "work_tile", task: "irrigation" } }],
    };
    const res = resolveTurn(
      state,
      new Map([
        [1, p1Orders],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    expect(res.rejectedOrders.get(1) ?? []).toEqual([]);

    const worker = state.units.get(1)!;
    expect(worker.col).toBe(dest.col);
    expect(worker.row).toBe(dest.row);
    // Worker moved AND began irrigating on Turn 1!
    expect(worker.workerTask?.kind).toBe("irrigation");
  });

  it("carries over a Worker's queued action to the next turn when arriving with 0 moves left", () => {
    const state = makeMoveActState();
    const start = { col: 6, row: 6 };
    const dest = { col: 6, row: 5 };
    // Plain grassland (no road): moving 1 hex spends all 3/3 moves; river on dest allows irrigation
    state.tiles[hexToIndex(dest, state.topology)]!.extras.add("river");

    state.units.set(1, {
      id: 1,
      ownerId: 1,
      type: "workers",
      col: start.col,
      row: start.row,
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

    const p1Orders: TurnOrders = {
      ...createEmptyTurnOrders(1),
      units: [{ unitId: 1, path: [dest], action: { kind: "work_tile", task: "irrigation" } }],
    };
    const res1 = resolveTurn(
      state,
      new Map([
        [1, p1Orders],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    expect(res1.rejectedOrders.get(1) ?? []).toEqual([]);

    const workerAfterT1 = state.units.get(1)!;
    expect(workerAfterT1.col).toBe(dest.col);
    expect(workerAfterT1.row).toBe(dest.row);
    expect(workerAfterT1.workerTask).toBeNull();
    expect(workerAfterT1.standingOrder?.action).toEqual({ kind: "work_tile", task: "irrigation" });

    // Turn 2 with empty orders -> standing order automatically fires irrigation!
    const res2 = resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(2)],
        [2, createEmptyTurnOrders(2)],
      ]),
    );
    expect(res2.rejectedOrders.get(1) ?? []).toEqual([]);
    expect(state.units.get(1)!.workerTask?.kind).toBe("irrigation");
  });

  it("lets a Settler move along a road and found a city on the SAME turn", () => {
    const state = makeMoveActState();
    const start = { col: 6, row: 6 };
    const dest = { col: 6, row: 5 };
    state.tiles[hexToIndex(start, state.topology)]!.extras.add("road");
    state.tiles[hexToIndex(dest, state.topology)]!.extras.add("road");

    state.units.set(1, {
      id: 1,
      ownerId: 1,
      type: "settlers",
      col: start.col,
      row: start.row,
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

    const p1Orders: TurnOrders = {
      ...createEmptyTurnOrders(1),
      units: [{ unitId: 1, path: [dest], action: { kind: "found_city" } }],
    };
    const res = resolveTurn(
      state,
      new Map([
        [1, p1Orders],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    expect(res.rejectedOrders.get(1) ?? []).toEqual([]);
    expect(state.units.has(1)).toBe(false);
    const founded = [...state.cities.values()].find((c) => c.col === dest.col && c.row === dest.row);
    expect(founded).toBeDefined();
    expect(founded!.ownerId).toBe(1);
  });
});
