import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  type GameConfig,
  type GameState,
  hashGameState,
  verifyReplayLog,
} from "@metis/engine";
import { hexToIndex } from "@metis/shared";
import { HeuristicAgent } from "../src/bot-client";
import { runHeadlessSimulationWithReplay } from "../src/sim-runner";

const BASE_CONFIG: GameConfig = {
  seed: 42,
  hexRadius: 12,
  turnMode: "wego",
  maxTurns: 30,
  barbarians: false,
};

function makeTwoPlayerState(): GameState {
  return createGameState(BASE_CONFIG, [
    { id: 1, name: "Bot-1", isBot: true },
    { id: 2, name: "Bot-2", isBot: true },
  ]);
}

describe("Milestone 7 — Upgraded HeuristicBot", () => {
  test("Combined-arms siege: catapult bombards adjacent enemy while weak assault unit holds for siege support", () => {
    const state = makeTwoPlayerState();
    state.units.clear();
    // Place flat grassland at (6,6), (7,6), (8,6)
    for (const [col, row] of [
      [6, 6],
      [7, 6],
      [8, 6],
    ] as const) {
      const t = state.tiles[hexToIndex({ col, row }, state.topology)]!;
      t.terrain = "grassland";
      t.extras.clear();
    }
    // Put enemy fortified Phalanx in a city on (7,6)
    state.tiles[hexToIndex({ col: 7, row: 6 }, state.topology)]!.terrain = "hills";
    state.units.set(100, {
      id: 100,
      type: "phalanx",
      ownerId: 2,
      col: 7,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 1,
      fortified: true,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    // Friendly Catapult at (6,6) and Warriors at (8,6)
    state.units.set(101, {
      id: 101,
      type: "catapult",
      ownerId: 1,
      col: 6,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    state.units.set(102, {
      id: 102,
      type: "warriors",
      ownerId: 1,
      col: 8,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    // Reveal tiles around (7,6) for player 1
    for (let i = 0; i < state.tiles.length; i++) {
      state.players.get(1)!.vision.levels[i] = 2;
    }
    state.diplomacy.set("1:2", { state: "war", turnsLeft: 0 });

    const view = buildPlayerView(state, 1);
    const agent = new HeuristicAgent("Bot-1");
    const orders = agent.decideTurn(view, []);

    const catapultOrder = orders.units.find((u) => u.unitId === 101);
    const warriorOrder = orders.units.find((u) => u.unitId === 102);

    expect(catapultOrder?.action?.kind).toBe("bombard");
    // Weak warrior should hold/fortify for siege softening rather than suiciding into fortified hill phalanx
    expect(warriorOrder?.action?.kind).not.toBe("attack");
  });

  test("Naval transport: loads adjacent land unit and unloads embarked cargo onto remote landmass", () => {
    const state = makeTwoPlayerState();
    state.units.clear();
    // Create two islands separated by ocean:
    // Home island (2,4), Ocean (3,4) & (4,4), Remote island (5,4)
    for (const t of state.tiles) {
      t.terrain = "ocean";
      t.extras.clear();
    }
    state.tiles[hexToIndex({ col: 2, row: 4 }, state.topology)]!.terrain = "grassland";
    state.tiles[hexToIndex({ col: 5, row: 4 }, state.topology)]!.terrain = "grassland";

    state.cities.set(10, {
      id: 10,
      name: "PortHome",
      ownerId: 1,
      col: 2,
      row: 4,
      size: 3,
      foodStock: 0,
      shieldStock: 0,
      production: { kind: "unit", id: "warriors" },
      buildQueue: [],
      buildings: new Set(),
      smallWonderMask: 0,
      workedTileIndices: [],
      specialists: { entertainer: 0, taxman: 0, scientist: 0 },
      manualWorkers: false,
      culture: 0,
      celebrating: false,
      inDisorder: false,
      disorderTurns: 0,
      tradeRoutes: [],
    });

    // Empty transport at (3,4) next to home island with 2 warriors on (2,4) (1 garrison + 1 embarkable)
    state.units.set(201, {
      id: 201,
      type: "trireme",
      ownerId: 1,
      col: 3,
      row: 4,
      hp: 10,
      movesLeft: 9,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 10,
      workerTask: null,
      cargoIds: [],
    });
    state.units.set(202, {
      id: 202,
      type: "warriors",
      ownerId: 1,
      col: 2,
      row: 4,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: true,
      actedThisTurn: false,
      homeCityId: 10,
      workerTask: null,
    });
    state.units.set(203, {
      id: 203,
      type: "legion",
      ownerId: 1,
      col: 2,
      row: 4,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 10,
      workerTask: null,
    });

    // Loaded transport at (4,4) adjacent to remote island (5,4)
    state.units.set(204, {
      id: 204,
      type: "trireme",
      ownerId: 1,
      col: 4,
      row: 4,
      hp: 10,
      movesLeft: 9,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 10,
      workerTask: null,
      cargoIds: [205],
    });
    state.units.set(205, {
      id: 205,
      type: "knights",
      ownerId: 1,
      col: 4,
      row: 4,
      hp: 10,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 10,
      workerTask: null,
      transportId: 204,
    });

    for (let i = 0; i < state.tiles.length; i++) {
      state.players.get(1)!.vision.levels[i] = 2;
    }

    const view = buildPlayerView(state, 1);
    const agent = new HeuristicAgent("Bot-1");
    const orders = agent.decideTurn(view, []);

    // Embarked knight should unload onto remote island (5,4)
    const unloadOrder = orders.units.find((u) => u.unitId === 205);
    expect(unloadOrder?.action?.kind).toBe("unload");

    // One of the home units should load onto the adjacent transport 201
    const loadOrder = orders.units.find((u) => u.action?.kind === "load");
    expect(loadOrder).toBeDefined();
    expect(loadOrder?.action?.kind === "load" && loadOrder.action.transportId).toBe(201);
  });

  test("Context-aware government switching (war vs peace), tax optimization & wonder prioritization", () => {
    const state = makeTwoPlayerState();
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("masonry");
    p1.knownTechs.add("monarchy");
    p1.knownTechs.add("the_republic");
    p1.knownTechs.add("communism");
    p1.government = "despotism";
    p1.gold = 5;

    // Give p1 a strong size-5 city with garrison & workers so it can prioritize Pyramids
    const center = { col: 6, row: 6 };
    for (let r = 4; r <= 8; r++) {
      for (let c = 4; c <= 8; c++) {
        const t = state.tiles[hexToIndex({ col: c, row: r }, state.topology)]!;
        t.terrain = "hills";
        t.extras.add("mine");
      }
    }
    state.tiles[hexToIndex(center, state.topology)]!.terrain = "grassland";
    state.cities.set(1, {
      id: 1,
      name: "Capital",
      ownerId: 1,
      col: 6,
      row: 6,
      size: 5,
      foodStock: 0,
      // Partially-built wonder: under the Despotism >2 penalty this size-5 city nets 7 shields/turn,
      // so 250-cost Pyramids lands inside the bot's 35-turn affordability cap.
      shieldStock: 40,
      production: { kind: "unit", id: "warriors" },
      buildQueue: [],
      buildings: new Set(["granary", "barracks", "temple", "colosseum", "library"]),
      smallWonderMask: 0,
      workedTileIndices: [
        hexToIndex({ col: 6, row: 5 }, state.topology),
        hexToIndex({ col: 7, row: 6 }, state.topology),
        hexToIndex({ col: 6, row: 7 }, state.topology),
        hexToIndex({ col: 5, row: 6 }, state.topology),
        hexToIndex({ col: 5, row: 5 }, state.topology),
      ],
      specialists: { entertainer: 1, taxman: 0, scientist: 0 },
      manualWorkers: true,
      culture: 0,
      celebrating: false,
      inDisorder: false,
      disorderTurns: 0,
      tradeRoutes: [],
    });
    state.units.clear();
    state.units.set(1, {
      id: 1,
      type: "phalanx",
      ownerId: 1,
      col: 6,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: true,
      actedThisTurn: false,
      homeCityId: 1,
      workerTask: null,
    });
    state.units.set(2, {
      id: 2,
      type: "workers",
      ownerId: 1,
      col: 6,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 1,
      workerTask: null,
    });
    state.units.set(3, {
      id: 3,
      type: "settlers",
      ownerId: 1,
      col: 6,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 1,
      workerTask: null,
    });
    state.units.set(4, {
      id: 4,
      type: "settlers",
      ownerId: 1,
      col: 6,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: 1,
      workerTask: null,
    });

    // At peace: should pick Republic and prioritize Pyramids wonder
    state.diplomacy.set("1:2", { state: "peace", turnsLeft: 0 });
    const agent = new HeuristicAgent("Bot-1");
    const peaceOrders = agent.decideTurn(buildPlayerView(state, 1), []);
    expect(peaceOrders.empire?.revolution).toBe("republic");
    const cityOrder = peaceOrders.cities.find((c) => c.cityId === 1);
    expect(cityOrder?.production).toEqual({ kind: "building", id: "pyramids" });

    // Under heavy war with an enemy unit nearby: should prefer Communism over Republic
    state.diplomacy.set("1:2", { state: "war", turnsLeft: 0 });
    state.units.set(99, {
      id: 99,
      type: "legion",
      ownerId: 2,
      col: 8,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    for (let i = 0; i < state.tiles.length; i++) {
      p1.vision.levels[i] = 2;
    }
    const warOrders = agent.decideTurn(buildPlayerView(state, 1), []);
    expect(warOrders.empire?.revolution).toBe("communism");
  });

  test("End-to-end 4-bot WeGo simulation is 100% deterministic and passes ReplayLog hash verification", async () => {
    const run1 = await runHeadlessSimulationWithReplay({ seed: 42, turns: 25, botCount: 4 });
    const run2 = await runHeadlessSimulationWithReplay({ seed: 42, turns: 25, botCount: 4 });

    expect(hashGameState(run1.state)).toBe(hashGameState(run2.state));
    expect(run1.replayLog).not.toBeNull();

    const verification = verifyReplayLog(run1.replayLog!);
    expect(verification.valid).toBe(true);
    expect(verification.verifiedTurns).toBe(run1.replayLog!.turns.length);
    expect(hashGameState(verification.finalState)).toBe(hashGameState(run1.state));
  });
});
