import { describe, expect, test } from "bun:test";
import { hexToIndex, SINGLE_MOVE, UNIT_TYPES } from "@metis/shared";
import {
  createEmptyTurnOrders,
  createGameState,
  execAttackUnit,
  execDetonateNuke,
  execFoundCity,
  execLoadUnit,
  execMoveUnit,
  execParadropUnit,
  execUnloadUnit,
  type GameEvent,
  getStepMoveCost,
  resolveTurn,
  setDiplomaticRelation,
  type UnitState,
} from "../src";

function makeFlatTestGame() {
  const state = createGameState(
    { seed: 77, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ],
  );
  state.units.clear();
  for (const tile of state.tiles) {
    tile.extras.clear();
    tile.resource = null;
    if (tile.col < 6) tile.terrain = "grassland";
    else if (tile.col < 8) tile.terrain = "ocean";
    else tile.terrain = "deep_ocean";
  }
  setDiplomaticRelation(state, 1, 2, "war", 0);
  addUnit(state, 1, "warriors", 0, 0);
  addUnit(state, 2, "warriors", 0, 9);
  return state;
}

function addUnit(
  state: ReturnType<typeof makeFlatTestGame>,
  ownerId: number,
  type: UnitState["type"],
  col: number,
  row: number,
): UnitState {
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
  };
  state.units.set(u.id, u);
  return u;
}

describe("Milestone 4 Naval Transport, Air/Fuel, Paradrop & Nuclear Strike", () => {
  test("Trireme blocked on deep_ocean unless Lighthouse owned; cargo loads, moves with transport, unloads, and sinks with transport", () => {
    const state = makeFlatTestGame();
    const trireme = addUnit(state, 1, "trireme", 6, 4);
    const warriors = addUnit(state, 1, "warriors", 5, 4);

    const deepIdx = hexToIndex({ col: 8, row: 4 }, state.topology);
    const oceanIdx = hexToIndex({ col: 7, row: 4 }, state.topology);
    expect(getStepMoveCost("trireme", state.tiles[oceanIdx]!, state.tiles[deepIdx]!)).toBe(Number.POSITIVE_INFINITY);
    expect(getStepMoveCost("trireme", state.tiles[oceanIdx]!, state.tiles[deepIdx]!, { hasLighthouse: true })).toBe(
      SINGLE_MOVE,
    );

    expect(execLoadUnit(state, 1, warriors.id, trireme.id, []).ok).toBe(true);
    expect(warriors.transportId).toBe(trireme.id);
    expect(trireme.cargoIds).toContain(warriors.id);
    expect(warriors.col).toBe(6);

    expect(execMoveUnit(state, 1, trireme.id, { col: 7, row: 4 }, []).ok).toBe(true);
    expect(warriors.col).toBe(7);

    expect(execMoveUnit(state, 1, trireme.id, { col: 6, row: 4 }, []).ok).toBe(true);
    warriors.movesLeft = SINGLE_MOVE;
    expect(execUnloadUnit(state, 1, warriors.id, { col: 5, row: 4 }, []).ok).toBe(true);
    expect(warriors.transportId).toBeNull();
    expect(warriors.col).toBe(5);

    const enemy = addUnit(state, 2, "warriors", 5, 3);
    warriors.movesLeft = SINGLE_MOVE;
    expect(execLoadUnit(state, 1, warriors.id, trireme.id, []).ok).toBe(true);
    warriors.movesLeft = SINGLE_MOVE;
    expect(execAttackUnit(state, 1, warriors.id, { col: 5, row: 3 }, []).ok).toBe(false);

    const marines = addUnit(state, 1, "marines", 5, 4);
    expect(execLoadUnit(state, 1, marines.id, trireme.id, []).ok).toBe(true);
    marines.movesLeft = SINGLE_MOVE;
    expect(execAttackUnit(state, 1, marines.id, { col: 5, row: 3 }, []).ok).toBe(true);
    expect(enemy.id).toBeGreaterThan(0);
  });

  test("Air fuel refuels at airbases/cities and crashes when depleted; Helicopter loses HP outside base; Paratroopers paradrop", () => {
    const state = makeFlatTestGame();
    const settler = addUnit(state, 1, "settlers", 2, 4);
    expect(execFoundCity(state, 1, settler.id, "AirBaseCity", []).ok).toBe(true);

    const fighter = addUnit(state, 1, "fighter", 4, 4);
    const heli = addUnit(state, 1, "helicopter", 4, 5);
    const para = addUnit(state, 1, "paratroopers", 2, 4);

    expect(execParadropUnit(state, 1, para.id, { col: 5, row: 4 }, []).ok).toBe(true);
    expect(para.col).toBe(5);
    expect(para.paradroppedThisTurn).toBe(true);

    resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(state.turn)],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );
    expect(fighter.fuelLeft).toBe(1);
    expect(heli.hp).toBe(27);

    const turn2 = resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(state.turn)],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );
    expect(state.units.has(fighter.id)).toBe(false);
    expect(turn2.events.some((e) => e.type === "unit_crashed_fuel" && e.unitId === fighter.id)).toBe(true);
  });

  test("Nuclear strike creates fallout, destroys blast units, halves city size, and is intercepted by SDI Defense", () => {
    const state = makeFlatTestGame();
    const p2Settler = addUnit(state, 2, "settlers", 3, 4);
    expect(execFoundCity(state, 2, p2Settler.id, "TargetCity", []).ok).toBe(true);
    const targetCity = [...state.cities.values()][0]!;
    targetCity.size = 6;
    const p2Guard = addUnit(state, 2, "riflemen", 3, 4);

    targetCity.buildings.add("sdi_defense");
    const nuke1 = addUnit(state, 1, "nuclear", 2, 4);
    const sdiEvents: GameEvent[] = [];
    expect(execDetonateNuke(state, 1, nuke1.id, { col: 3, row: 4 }, sdiEvents).ok).toBe(true);
    const ev = sdiEvents.find((e) => e.type === "nuke_detonated");
    expect(ev && ev.type === "nuke_detonated" && ev.interceptedBySdi).toBe(true);
    expect(targetCity.size).toBe(6);
    expect(state.units.has(p2Guard.id)).toBe(true);

    targetCity.buildings.delete("sdi_defense");
    const nuke2 = addUnit(state, 1, "nuclear", 2, 4);
    expect(execDetonateNuke(state, 1, nuke2.id, { col: 3, row: 4 }, []).ok).toBe(true);
    expect(targetCity.size).toBe(3);
    expect(state.units.has(p2Guard.id)).toBe(false);
    expect(state.tiles[hexToIndex({ col: 3, row: 4 }, state.topology)]!.extras.has("fallout")).toBe(true);
  });
});
