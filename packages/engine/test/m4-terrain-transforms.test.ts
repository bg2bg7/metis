import { describe, expect, test } from "bun:test";
import { hexToIndex, SINGLE_MOVE } from "@metis/shared";
import {
  computeTileYield,
  createEmptyTurnOrders,
  createGameState,
  execWorkTile,
  getStepMoveCost,
  resolveTurn,
  type UnitState,
} from "../src";

describe("Milestone 4 Terrain Extras & Worker/Engineer Transformations", () => {
  test("Railroad/Maglev movement & shields, Farmland + Supermarket, Pollution/Fallout penalty & cleanup, and Engineer 2x transforms", () => {
    const state = createGameState(
      { seed: 404, width: 10, height: 8, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: false },
      ],
    );
    state.units.clear();
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("railroad");
    p1.knownTechs.add("superconductors");
    p1.knownTechs.add("refrigeration");
    p1.knownTechs.add("radio");

    const t1 = state.tiles[hexToIndex({ col: 2, row: 3 }, state.topology)]!;
    const t2 = state.tiles[hexToIndex({ col: 3, row: 3 }, state.topology)]!;
    t1.terrain = "hills";
    t2.terrain = "hills";
    t1.resource = null;
    t2.resource = null;
    t1.extras.clear();
    t2.extras.clear();

    // Railroad-to-railroad = 0.5 frag; Maglev-to-maglev = 1/3 frag (1/9 move)
    t1.extras.add("road");
    t2.extras.add("road");
    expect(getStepMoveCost("warriors", t1, t2)).toBe(1);
    t1.extras.add("railroad");
    t2.extras.add("railroad");
    expect(getStepMoveCost("warriors", t1, t2)).toBe(0.5);
    t1.extras.add("maglev");
    t2.extras.add("maglev");
    expect(getStepMoveCost("warriors", t1, t2)).toBeCloseTo(SINGLE_MOVE / 9, 6);

    // Railroad +50% shields on mined hills (1 base + 2 mine = 3 -> floor(4.5) = 4 under Republic)
    t1.extras.add("mine");
    expect(computeTileYield(t1, "republic", false).shields).toBe(4);

    // Farmland + Supermarket (+50% food on irrigated grassland: 2 + 1 = 3 -> 4)
    const grass = state.tiles[hexToIndex({ col: 4, row: 3 }, state.topology)]!;
    grass.terrain = "grassland";
    grass.resource = null;
    grass.extras.clear();
    grass.extras.add("irrigation");
    grass.extras.add("farmland");
    expect(computeTileYield(grass, "republic", false, { hasSupermarket: false }).food).toBe(3);
    expect(computeTileYield(grass, "republic", false, { hasSupermarket: true }).food).toBe(4);

    // Fallout halves outputs
    grass.extras.add("fallout");
    expect(computeTileYield(grass, "republic", false, { hasSupermarket: true }).food).toBe(2);

    // Engineer cleans fallout (2x faster: ceil(3/2) = 2 turns) and transforms hills -> plains (ceil(24/2) = 12 turns)
    const eng: UnitState = {
      id: state.nextUnitId++,
      type: "engineers",
      ownerId: 1,
      col: 4,
      row: 3,
      hp: 20,
      movesLeft: 2 * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
      fuelLeft: 0,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
    };
    state.units.set(eng.id, eng);
    // Keep P2 alive so game doesn't end on turn 1
    state.units.set(state.nextUnitId++, {
      ...eng,
      id: state.nextUnitId - 1,
      type: "warriors",
      ownerId: 2,
      col: 9,
      row: 7,
      hp: 10,
    });
    expect(execWorkTile(state, 1, eng.id, "clean_fallout").ok).toBe(true);
    expect(eng.workerTask?.turnsRemaining).toBe(2);

    for (let i = 0; i < 2; i++) {
      resolveTurn(
        state,
        new Map([
          [1, createEmptyTurnOrders(state.turn)],
          [2, createEmptyTurnOrders(state.turn)],
        ]),
      );
    }
    expect(grass.extras.has("fallout")).toBe(false);

    // Worker cannot transform_terrain; Engineer can
    const wrk: UnitState = {
      ...eng,
      id: state.nextUnitId++,
      type: "workers",
      col: 2,
      row: 3,
      workerTask: null,
      movesLeft: SINGLE_MOVE,
    };
    state.units.set(wrk.id, wrk);
    expect(execWorkTile(state, 1, wrk.id, "transform_terrain").ok).toBe(false);

    eng.col = 2;
    eng.row = 3;
    expect(execWorkTile(state, 1, eng.id, "transform_terrain").ok).toBe(true);
    expect(eng.workerTask?.turnsRemaining).toBe(12);
    for (let i = 0; i < 12; i++) {
      resolveTurn(
        state,
        new Map([
          [1, createEmptyTurnOrders(state.turn)],
          [2, createEmptyTurnOrders(state.turn)],
        ]),
      );
    }
    expect(state.tiles[hexToIndex({ col: 2, row: 3 }, state.topology)]!.terrain).toBe("plains");
  });
});
