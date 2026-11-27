import { describe, expect, it } from "bun:test";
import { hexNeighbors, hexToIndex, SINGLE_MOVE } from "@arete/shared";
import { createGameState, execWorkTile } from "../src/index";

function setup() {
  const state = createGameState(
    {
      seed: 1,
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
  const at = (c: { col: number; row: number }) => state.tiles[hexToIndex(c, state.topology)]!;
  const neighbor = hexNeighbors(pos, state.topology)[0]!;
  return { state, pos, at, neighbor };
}

const irrigate = (s: ReturnType<typeof setup>) => execWorkTile(s.state, 1, 1, "irrigation");

describe("irrigation water-source rules", () => {
  it("rejects a tile with no water source", () => {
    expect(irrigate(setup()).ok).toBe(false);
  });

  it("accepts a river tile", () => {
    const s = setup();
    s.at(s.pos).extras.add("river");
    expect(irrigate(s).ok).toBe(true);
  });

  it("rejects a tile merely adjacent to a river", () => {
    const s = setup();
    s.at(s.neighbor).extras.add("river");
    expect(irrigate(s).ok).toBe(false);
  });

  it("accepts a tile adjacent to a lake", () => {
    const s = setup();
    s.at(s.neighbor).terrain = "lake";
    expect(irrigate(s).ok).toBe(true);
  });

  it("rejects a tile adjacent only to ocean", () => {
    const s = setup();
    s.at(s.neighbor).terrain = "ocean";
    expect(irrigate(s).ok).toBe(false);
  });

  it("accepts a tile adjacent to an irrigated tile, including via farmland", () => {
    const s = setup();
    s.at(s.neighbor).extras.add("irrigation");
    expect(irrigate(s).ok).toBe(true);
    const f = setup();
    f.at(f.neighbor).extras.add("farmland");
    expect(irrigate(f).ok).toBe(true);
  });

  it("does not treat a neighboring city center as a water source", () => {
    const s = setup();
    s.state.cities.set(99, {
      id: 99,
      ownerId: 1,
      col: s.neighbor.col,
      row: s.neighbor.row,
    } as never);
    expect(irrigate(s).ok).toBe(false);
  });

  it("chains: irrigating the river tile unlocks its neighbor", () => {
    const s = setup();
    s.at(s.neighbor).extras.add("river");
    expect(irrigate(s).ok).toBe(false);
    s.at(s.neighbor).extras.add("irrigation");
    expect(irrigate(s).ok).toBe(true);
  });
});
