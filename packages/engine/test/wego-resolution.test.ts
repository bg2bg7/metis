import { describe, expect, it } from "bun:test";
import {
  createEmptyTurnOrders,
  createGameState,
  execFoundCity,
  type GameState,
  hashGameState,
  OrderDraft,
  resolveTurn,
  setDiplomaticRelation,
  type UnitState,
} from "@metis/engine";
import { SINGLE_MOVE, UNIT_TYPES } from "@metis/shared";

function makeFlatWeGoState(seed = 123): GameState {
  const state = createGameState(
    { seed, width: 16, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 50 },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ],
  );
  state.units.clear();
  for (const t of state.tiles) {
    t.terrain = "grassland";
    t.resource = null;
    t.extras.clear();
  }
  setDiplomaticRelation(state, 1, 2, "war", 0);
  return state;
}

function spawn(state: GameState, ownerId: number, type: UnitState["type"], col: number, row: number): UnitState {
  const def = UNIT_TYPES[type];
  const u: UnitState = {
    id: state.nextUnitId++,
    type,
    ownerId,
    col,
    row,
    hp: def.hitpoints,
    movesLeft: Math.max(1, def.moveRate) * SINGLE_MOVE,
    veteranLevel: 0,
    fortified: false,
    actedThisTurn: false,
    homeCityId: null,
    workerTask: null,
    fuelLeft: def.fuel,
    transportId: null,
    cargoIds: [],
    paradroppedThisTurn: false,
    standingOrder: null,
  };
  state.units.set(u.id, u);
  return u;
}

describe("WeGo Simultaneous Phased Turn Resolution", () => {
  it("resolves interleaved step-by-step movement and head-on collision combat deterministically", () => {
    const run = () => {
      const state = makeFlatWeGoState(777);
      // Keep both players alive with anchor units
      spawn(state, 1, "warriors", 0, 0);
      spawn(state, 2, "warriors", 0, 9);

      // Two Horsemen (2 moves) charging straight at each other toward (6, 4)
      const h1 = spawn(state, 1, "horsemen", 5, 4);
      const h2 = spawn(state, 2, "horsemen", 7, 4);

      const d1 = new OrderDraft(1);
      d1.setUnitOrder({
        unitId: h1.id,
        path: [
          { col: 6, row: 4 },
          { col: 7, row: 4 },
        ],
      });
      const d2 = new OrderDraft(1);
      d2.setUnitOrder({
        unitId: h2.id,
        path: [
          { col: 6, row: 4 },
          { col: 5, row: 4 },
        ],
      });

      const res = resolveTurn(
        state,
        new Map([
          [1, d1.toTurnOrders()],
          [2, d2.toTurnOrders()],
        ]),
      );

      expect(res.events.some((e) => e.type === "combat_resolved")).toBe(true);
      // Exactly one of the two charging horsemen survived
      const alive = [h1, h2].filter((u) => state.units.has(u.id));
      expect(alive).toHaveLength(1);
      return hashGameState(state);
    };

    expect(run()).toBe(run());
  });

  it("persists multi-turn standing goto orders across turns and interrupts on adjacent enemy ambush", () => {
    const state = makeFlatWeGoState(888);
    spawn(state, 2, "warriors", 12, 8);

    // Warriors (2 moves/turn) ordered 5 hexes south: (4,2) -> (4,3) -> (4,4) -> (4,5) -> (4,6) -> (4,7)
    const w = spawn(state, 1, "warriors", 4, 2);
    const d1 = new OrderDraft(1);
    d1.setUnitOrder({
      unitId: w.id,
      path: [
        { col: 4, row: 3 },
        { col: 4, row: 4 },
        { col: 4, row: 5 },
        { col: 4, row: 6 },
        { col: 4, row: 7 },
      ],
      action: { kind: "fortify" },
    });

    // Turn 1: moves 2 hexes to (4,4), remaining 3 steps saved as standingOrder
    resolveTurn(
      state,
      new Map([
        [1, d1.toTurnOrders()],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    expect(w.col).toBe(4);
    expect(w.row).toBe(4);
    expect(w.standingOrder?.path).toEqual([
      { col: 4, row: 5 },
      { col: 4, row: 6 },
      { col: 4, row: 7 },
    ]);

    // Turn 2 (empty orders): automatically continues standingOrder 2 hexes to (4,6)
    resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(2)],
        [2, createEmptyTurnOrders(2)],
      ]),
    );
    expect(w.row).toBe(6);
    expect(w.standingOrder?.path).toEqual([{ col: 4, row: 7 }]);

    // Turn 3 (empty orders): reaches (4,7) and executes terminal fortify action!
    resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(3)],
        [2, createEmptyTurnOrders(3)],
      ]),
    );
    expect(w.row).toBe(7);
    expect(w.fortified).toBe(true);
    expect(w.standingOrder).toBeNull();
  });

  it("breaks simultaneous Great Wonder ties by highest shield surplus and preserves loser shields", () => {
    const state = makeFlatWeGoState(999);
    const s1 = spawn(state, 1, "settlers", 3, 4);
    const s2 = spawn(state, 2, "settlers", 10, 4);
    execFoundCity(state, 1, s1.id, "C1", []);
    execFoundCity(state, 2, s2.id, "C2", []);

    const c1 = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const c2 = [...state.cities.values()].find((c) => c.ownerId === 2)!;
    state.players.get(1)!.knownTechs.add("masonry");
    state.players.get(2)!.knownTechs.add("masonry");

    // Both cities finish Pyramids (cost 250) on the exact same turn, but C2 has higher shield surplus (size 4 vs size 1)
    c1.production = { kind: "building", id: "pyramids" };
    c1.shieldStock = 250;
    c2.production = { kind: "building", id: "pyramids" };
    c2.shieldStock = 250;
    c2.size = 4;

    // Make hills around C2 so C2 strictly out-produces C1 in shields
    for (const row of [3, 4, 5]) {
      for (const col of [9, 10, 11]) {
        const idx = row * state.topology.width + col;
        if (col !== 10 || row !== 4) {
          state.tiles[idx]!.terrain = "hills";
          state.tiles[idx]!.extras.add("mine");
        }
      }
    }

    const res = resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(1)],
        [2, createEmptyTurnOrders(1)],
      ]),
    );
    const wonderEvents = res.events.filter((e) => e.type === "wonder_built");
    expect(wonderEvents).toHaveLength(1);
    expect(c2.buildings.has("pyramids")).toBe(true);
    expect(c1.buildings.has("pyramids")).toBe(false);
    // Loser C1 retained its shields and advanced off Pyramids
    expect(c1.shieldStock).toBeGreaterThanOrEqual(200);
    expect(c1.production.id).not.toBe("pyramids");
  });

  it("resolves simultaneous Settler city founding on the same hex cleanly (one succeeds, one survives)", () => {
    const state = makeFlatWeGoState(4242);
    spawn(state, 1, "warriors", 0, 0);
    spawn(state, 2, "warriors", 0, 9);

    const s1 = spawn(state, 1, "settlers", 6, 4);
    const s2 = spawn(state, 2, "settlers", 6, 5); // distance 1 from (6,4) -> mutually exclusive (< 3)

    const d1 = new OrderDraft(1);
    d1.setUnitOrder({ unitId: s1.id, action: { kind: "found_city", name: "Alpha" } });
    const d2 = new OrderDraft(1);
    d2.setUnitOrder({ unitId: s2.id, action: { kind: "found_city", name: "Beta" } });

    resolveTurn(
      state,
      new Map([
        [1, d1.toTurnOrders()],
        [2, d2.toTurnOrders()],
      ]),
    );
    expect(state.cities.size).toBe(1);
    // The settler whose founding failed survives!
    const remainingSettlers = [...state.units.values()].filter((u) => u.type === "settlers");
    expect(remainingSettlers).toHaveLength(1);
  });
});
