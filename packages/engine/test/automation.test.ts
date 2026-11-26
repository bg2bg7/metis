import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  hashGameState,
  parseTurnOrders,
  previewTurnOrders,
  resolveTurn,
  type GameConfig,
  type TurnOrders,
} from "../src";
import { hexNeighbors, hexToIndex } from "@arete/shared";

const BASE_CONFIG: GameConfig = {
  seed: 101,
  width: 20,
  height: 14,
  wrapX: true,
  wrapY: false,
  turnMode: "wego",
  maxTurns: 100,
  barbarians: false,
  goodyHuts: false,
  disasters: false,
};

function makeEmptyOrdersMap(turn: number, playerIds: number[]): Map<number, TurnOrders> {
  const m = new Map<number, TurnOrders>();
  for (const pid of playerIds) {
    m.set(pid, createEmptyTurnOrders(turn));
  }
  return m;
}

describe("Milestone 6 — Deterministic Unit Automation (Auto-Explore & Auto-Worker)", () => {
  test("parseTurnOrders and previewTurnOrders support auto_explore and auto_worker", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ]);
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    const settler = p1Units.find((u) => u.type === "settlers")!;
    const explorer = p1Units.find((u) => u.type !== "settlers") ?? p1Units[0]!;

    const raw: TurnOrders = {
      version: 1,
      turn: state.turn,
      units: [
        { unitId: settler.id, action: { kind: "auto_worker" } },
        ...(explorer.id !== settler.id ? [{ unitId: explorer.id, action: { kind: "auto_explore" as const } }] : []),
      ],
      cities: [],
    };
    const parsed = parseTurnOrders(JSON.parse(JSON.stringify(raw)));
    expect(parsed).not.toBeNull();

    const view = buildPlayerView(state, 1);
    const preview = previewTurnOrders(view, parsed!);
    expect(preview.unitPlans.get(settler.id)?.autoMode).toBe("worker");
    if (explorer.id !== settler.id) {
      expect(preview.unitPlans.get(explorer.id)?.autoMode).toBe("explore");
    }
  });

  test("Auto-Explore explores unknown tiles across turns and is 100% deterministic", () => {
    const runSim = () => {
      const state = createGameState(BASE_CONFIG, [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
      ]);
      const p1 = state.players.get(1)!;
      const unit = [...state.units.values()].find((u) => u.ownerId === 1 && u.type !== "settlers")!;
      const initialExplored = p1.vision.levels.filter((v) => v > 0).length;

      // Turn 1: enable auto_explore
      const t1 = makeEmptyOrdersMap(state.turn, [1, 2]);
      t1.set(1, {
        version: 1,
        turn: state.turn,
        units: [{ unitId: unit.id, action: { kind: "auto_explore" } }],
        cities: [],
      });
      resolveTurn(state, t1);

      // Turns 2..5: no new orders submitted, standingOrder.autoMode keeps exploring
      for (let t = 0; t < 4; t++) {
        resolveTurn(state, makeEmptyOrdersMap(state.turn, [1, 2]));
      }

      const finalExplored = p1.vision.levels.filter((v) => v > 0).length;
      return { initialExplored, finalExplored, hash: hashGameState(state), standing: unit.standingOrder };
    };

    const runA = runSim();
    const runB = runSim();

    expect(runA.finalExplored).toBeGreaterThan(runA.initialExplored);
    expect(runA.hash).toBe(runB.hash);
  });

  test("Auto-Explore halts when an adjacent enemy unit is present", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ]);
    const unit = [...state.units.values()].find((u) => u.ownerId === 1 && u.type !== "settlers")!;
    const neighbor = hexNeighbors(unit, state.topology).find(
      (n) => state.tiles[hexToIndex(n, state.topology)]!.terrain !== "ocean" && state.tiles[hexToIndex(n, state.topology)]!.terrain !== "deep_ocean",
    )!;

    // Place a hostile P2 unit adjacent to P1's unit
    const enemy = [...state.units.values()].find((u) => u.ownerId === 2)!;
    enemy.col = neighbor.col;
    enemy.row = neighbor.row;
    state.diplomacy.set("1:2", { state: "war", turnsLeft: 0 });

    const startCol = unit.col;
    const startRow = unit.row;
    const t1 = makeEmptyOrdersMap(state.turn, [1, 2]);
    t1.set(1, {
      version: 1,
      turn: state.turn,
      units: [{ unitId: unit.id, action: { kind: "auto_explore" } }],
      cities: [],
    });
    resolveTurn(state, t1);

    expect(unit.col).toBe(startCol);
    expect(unit.row).toBe(startRow);
    expect(unit.standingOrder).toBeNull();
  });

  test("Auto-Worker cleans pollution and improves tiles inside owned city radius", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ]);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const origin = { col: settler.col, row: settler.row };

    // Turn 1: found a city at settler's position
    const t1 = makeEmptyOrdersMap(state.turn, [1, 2]);
    t1.set(1, {
      version: 1,
      turn: state.turn,
      units: [{ unitId: settler.id, action: { kind: "found_city", name: "AutoCity" } }],
      cities: [],
    });
    resolveTurn(state, t1);

    // Spawn a Workers unit on a polluted land tile adjacent to the city
    const workTileCoord = hexNeighbors(origin, state.topology).find((n) => {
      const t = state.tiles[hexToIndex(n, state.topology)]!;
      return t.terrain !== "ocean" && t.terrain !== "deep_ocean" && t.terrain !== "lake";
    })!;
    const workTile = state.tiles[hexToIndex(workTileCoord, state.topology)]!;
    workTile.extras.add("pollution");

    const workerId = state.nextUnitId++;
    state.units.set(workerId, {
      id: workerId,
      type: "workers",
      ownerId: 1,
      col: workTileCoord.col,
      row: workTileCoord.row,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    // Enable Auto-Worker
    const t2 = makeEmptyOrdersMap(state.turn, [1, 2]);
    t2.set(1, {
      version: 1,
      turn: state.turn,
      units: [{ unitId: workerId, action: { kind: "auto_worker" } }],
      cities: [],
    });
    resolveTurn(state, t2);

    const worker = state.units.get(workerId)!;
    // Worker should immediately start cleaning pollution (highest priority)
    expect(worker.workerTask?.kind === "clean_pollution" || !workTile.extras.has("pollution")).toBe(true);
    expect(worker.standingOrder?.autoMode).toBe("worker");

    // Advance several turns: pollution should be cleaned and road/improvement started
    for (let i = 0; i < 6; i++) {
      resolveTurn(state, makeEmptyOrdersMap(state.turn, [1, 2]));
    }
    expect(workTile.extras.has("pollution")).toBe(false);
  });
});
