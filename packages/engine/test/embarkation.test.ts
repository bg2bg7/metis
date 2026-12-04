import { describe, expect, test } from "bun:test";
import {
  canPlayerEmbark,
  canPlayerEmbarkDeepOcean,
  getEmbarkedMoveRate,
  hexNeighbors,
  hexToIndex,
  SINGLE_MOVE,
  UNIT_TYPES,
} from "@metis/shared";
import {
  canUnitAttackTarget,
  createGameState,
  execMoveUnit,
  findHexPath,
  resolveTurn,
  selectBestDefender,
} from "../src";
import { getDefensePower } from "../src/combat";

describe("Civ 5-Style Embarkation & Repurposed Trireme Warship", () => {
  test("Trireme is a 2/1/6 coastal warship with 0 cargo, and Caravel/Galleon/Transport are removed", () => {
    expect(UNIT_TYPES.trireme.attack).toBe(2);
    expect(UNIT_TYPES.trireme.defense).toBe(1);
    expect(UNIT_TYPES.trireme.cargoCapacity).toBe(0);
    expect(UNIT_TYPES.trireme.obsoleteBy).toBe("frigate");
    expect("caravel" in UNIT_TYPES).toBe(false);
    expect("galleon" in UNIT_TYPES).toBe(false);
    expect("transport" in UNIT_TYPES).toBe(false);

    expect(canPlayerEmbark([])).toBe(false);
    expect(canPlayerEmbark(["map_making"])).toBe(true);
    expect(canPlayerEmbarkDeepOcean(["map_making"])).toBe(false);
    expect(canPlayerEmbarkDeepOcean(["navigation"])).toBe(true);
    expect(getEmbarkedMoveRate([])).toBe(0);
    expect(getEmbarkedMoveRate(["map_making"])).toBe(4);
    expect(getEmbarkedMoveRate(["navigation"])).toBe(6);
    expect(getEmbarkedMoveRate(["combustion"])).toBe(8);
  });

  test("land units require Map Making to embark onto coastal water, end movement on transition, and sail at embarked speed", () => {
    const state = createGameState(
      {
        seed: 77,
        hexRadius: 8,
        mapGen: { worldShape: "hex_ice_wall" },
        turnMode: "wego",
        maxTurns: 50,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    const p1 = state.players.get(1)!;
    const unit = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "phalanx")!;
    const adj = hexNeighbors(unit, state.topology)[0]!;
    state.tiles[hexToIndex(adj, state.topology)]!.terrain = "ocean";

    // Without Map Making, stepping onto ocean fails
    const failRes = execMoveUnit(state, 1, unit.id, adj, []);
    expect(failRes.ok).toBe(false);

    // With Map Making, stepping onto ocean succeeds and ends movement for the turn (Civ 5 style)
    p1.knownTechs.add("map_making");
    const okRes = execMoveUnit(state, 1, unit.id, adj, []);
    expect(okRes.ok).toBe(true);
    expect(unit.col).toBe(adj.col);
    expect(unit.row).toBe(adj.row);
    expect(unit.movesLeft).toBe(0);

    // Starting next turn on water grants embarked move rate (4 * SINGLE_MOVE = 12)
    resolveTurn(state, new Map());
    expect(unit.movesLeft).toBe(4 * SINGLE_MOVE);

    // Deep ocean requires Navigation or Magnetism
    const deepHex = hexNeighbors(adj, state.topology).find((h) => h.col !== unit.col || h.row !== unit.row)!;
    state.tiles[hexToIndex(deepHex, state.topology)]!.terrain = "deep_ocean";
    expect(execMoveUnit(state, 1, unit.id, deepHex, []).ok).toBe(false);

    p1.knownTechs.add("navigation");
    expect(execMoveUnit(state, 1, unit.id, deepHex, []).ok).toBe(true);
  });

  test("embarked land units defend at defense=1, cannot attack at sea, and are shielded by stacked friendly warships", () => {
    const state = createGameState(
      {
        seed: 78,
        hexRadius: 8,
        mapGen: { worldShape: "hex_ice_wall" },
        turnMode: "wego",
        maxTurns: 50,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    const unit1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "phalanx")!;
    const unit2 = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "phalanx")!;
    const seaHex = hexNeighbors(unit1, state.topology)[0]!;
    state.tiles[hexToIndex(seaHex, state.topology)]!.terrain = "ocean";
    unit1.col = seaHex.col;
    unit1.row = seaHex.row;

    // Embarked phalanx defends at flat defense=1 (10)
    expect(getDefensePower(state, unit1, null)).toBe(10);

    // Embarked unit cannot attack another unit at sea
    const seaHex2 = hexNeighbors(seaHex, state.topology)[0]!;
    state.tiles[hexToIndex(seaHex2, state.topology)]!.terrain = "ocean";
    unit2.col = seaHex2.col;
    unit2.row = seaHex2.row;
    expect(canUnitAttackTarget(state, unit1, unit2).ok).toBe(false);

    // Stacking a friendly Frigate on the same water tile makes the Frigate defend the stack
    const frigateId = state.nextUnitId++;
    state.units.set(frigateId, {
      id: frigateId,
      ownerId: 1,
      type: "frigate",
      col: seaHex.col,
      row: seaHex.row,
      hp: UNIT_TYPES.frigate.hitpoints,
      movesLeft: 18,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    const bestDef = selectBestDefender(state, seaHex, 2);
    expect(bestDef?.id).toBe(frigateId);

    // findHexPath can route a land unit across coastal ocean once Map Making is known
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("map_making");
    const path = findHexPath(
      seaHex,
      seaHex2,
      "phalanx",
      state.topology,
      (idx) => ({ terrain: state.tiles[idx]!.terrain, extras: state.tiles[idx]!.extras }),
      40,
      { knownTechs: p1.knownTechs },
    );
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThan(0);
  });
});
