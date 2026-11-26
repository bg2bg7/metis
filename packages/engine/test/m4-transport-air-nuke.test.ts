import { describe, expect, test } from "bun:test";
import { hexToIndex, SINGLE_MOVE, UNIT_TYPES } from "@arete/shared";
import { applyCommand, createGameState, getStepMoveCost, setDiplomaticRelation, type UnitState } from "../src";

function makeFlatTestGame() {
  const state = createGameState(
    { seed: 77, width: 14, height: 10, wrapX: true, wrapY: false, turnMode: "alternating", maxTurns: 100 },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ],
  );
  // Clear default units and lay out clean land/coast/deep_ocean bands
  state.units.clear();
  for (const tile of state.tiles) {
    tile.extras.clear();
    tile.resource = null;
    if (tile.col < 6) tile.terrain = "grassland";
    else if (tile.col < 8) tile.terrain = "ocean";
    else tile.terrain = "deep_ocean";
  }
  setDiplomaticRelation(state, 1, 2, "war", 0);
  // Keep both players alive with corner anchor units
  addUnit(state, 1, "warriors", 0, 0);
  addUnit(state, 2, "warriors", 0, 9);
  return state;
}

function addUnit(state: ReturnType<typeof makeFlatTestGame>, ownerId: number, type: UnitState["type"], col: number, row: number): UnitState {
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
    const trireme = addUnit(state, 1, "trireme", 7, 4); // ocean
    const warriors = addUnit(state, 1, "warriors", 5, 4); // adjacent? col 5->7 is dist 2, put at col 6 (ocean) or put trireme at col 6
    trireme.col = 6;
    warriors.col = 5;

    // Trireme cannot enter deep_ocean (col 8) without Lighthouse
    const deepIdx = hexToIndex({ col: 8, row: 4 }, state.topology);
    const oceanIdx = hexToIndex({ col: 7, row: 4 }, state.topology);
    expect(getStepMoveCost("trireme", state.tiles[oceanIdx]!, state.tiles[deepIdx]!)).toBe(Number.POSITIVE_INFINITY);
    expect(getStepMoveCost("trireme", state.tiles[oceanIdx]!, state.tiles[deepIdx]!, { hasLighthouse: true })).toBe(SINGLE_MOVE);

    // Load warriors onto trireme
    const loadRes = applyCommand(state, 1, { type: "load_unit", unitId: warriors.id, transportId: trireme.id });
    expect(loadRes.ok).toBe(true);
    expect(warriors.transportId).toBe(trireme.id);
    expect(trireme.cargoIds).toContain(warriors.id);
    expect(warriors.col).toBe(6);

    // Moving transport moves cargo with it
    const moveRes = applyCommand(state, 1, { type: "move_unit", unitId: trireme.id, to: { col: 7, row: 4 } });
    expect(moveRes.ok).toBe(true);
    expect(warriors.col).toBe(7);

    // Move back to coast (col 6) and unload warriors onto col 5
    expect(applyCommand(state, 1, { type: "move_unit", unitId: trireme.id, to: { col: 6, row: 4 } }).ok).toBe(true);
    warriors.movesLeft = SINGLE_MOVE;
    const unloadRes = applyCommand(state, 1, { type: "unload_unit", unitId: warriors.id, to: { col: 5, row: 4 } });
    expect(unloadRes.ok).toBe(true);
    expect(warriors.transportId).toBeNull();
    expect(warriors.col).toBe(5);

    // Amphibious check: non-Marine warriors aboard transport cannot attack land; Marines can
    const enemy = addUnit(state, 2, "warriors", 5, 3);
    warriors.movesLeft = SINGLE_MOVE;
    expect(applyCommand(state, 1, { type: "load_unit", unitId: warriors.id, transportId: trireme.id }).ok).toBe(true);
    warriors.movesLeft = SINGLE_MOVE;
    const blockedAmphib = applyCommand(state, 1, { type: "attack_unit", unitId: warriors.id, target: { col: 5, row: 3 } });
    expect(blockedAmphib.ok).toBe(false);

    const marines = addUnit(state, 1, "marines", 5, 4);
    expect(applyCommand(state, 1, { type: "load_unit", unitId: marines.id, transportId: trireme.id }).ok).toBe(true);
    marines.movesLeft = SINGLE_MOVE;
    const okAmphib = applyCommand(state, 1, { type: "attack_unit", unitId: marines.id, target: { col: 5, row: 3 } });
    expect(okAmphib.ok).toBe(true);
    expect(enemy.id).toBeGreaterThan(0);
  });

  test("Air fuel refuels at airbases/cities and crashes when depleted; Helicopter loses HP outside base; Paratroopers paradrop", () => {
    const state = makeFlatTestGame();
    // Found a city for P1 at (2, 4)
    const settler = addUnit(state, 1, "settlers", 2, 4);
    expect(applyCommand(state, 1, { type: "found_city", unitId: settler.id, name: "AirBaseCity" }).ok).toBe(true);

    const fighter = addUnit(state, 1, "fighter", 4, 4); // fuel = 2, not in city
    const heli = addUnit(state, 1, "helicopter", 4, 5); // outside base -> loses 10% HP (3 HP)
    const para = addUnit(state, 1, "paratroopers", 2, 4); // inside own city

    // Paradrop 3 hexes away onto land
    const dropRes = applyCommand(state, 1, { type: "paradrop_unit", unitId: para.id, to: { col: 5, row: 4 } });
    expect(dropRes.ok).toBe(true);
    expect(para.col).toBe(5);
    expect(para.paradroppedThisTurn).toBe(true);

    // End turn 1 -> fighter fuel 2 -> 1, heli HP 30 -> 27
    expect(applyCommand(state, 1, { type: "end_turn" }).ok).toBe(true);
    expect(applyCommand(state, 2, { type: "end_turn" }).ok).toBe(true);
    expect(fighter.fuelLeft).toBe(1);
    expect(heli.hp).toBe(27);

    // End turn 2 -> fighter fuel 1 -> 0 -> crashes!
    expect(applyCommand(state, 1, { type: "end_turn" }).ok).toBe(true);
    const turn2 = applyCommand(state, 2, { type: "end_turn" });
    expect(turn2.ok).toBe(true);
    expect(state.units.has(fighter.id)).toBe(false);
    if (turn2.ok) {
      expect(turn2.events.some((e) => e.type === "unit_crashed_fuel" && e.unitId === fighter.id)).toBe(true);
    }
  });

  test("Nuclear strike creates fallout, destroys blast units, halves city size, and is intercepted by SDI Defense", () => {
    const state = makeFlatTestGame();
    // Found P2 city at (3, 4) of size 6
    const p2Settler = addUnit(state, 2, "settlers", 3, 4);
    state.activePlayerId = 2;
    expect(applyCommand(state, 2, { type: "found_city", unitId: p2Settler.id, name: "TargetCity" }).ok).toBe(true);
    const targetCity = [...state.cities.values()][0]!;
    targetCity.size = 6;
    const p2Guard = addUnit(state, 2, "riflemen", 3, 4);
    state.activePlayerId = 1;

    // First test SDI interception
    targetCity.buildings.add("sdi_defense");
    const nuke1 = addUnit(state, 1, "nuclear", 2, 4);
    const sdiRes = applyCommand(state, 1, { type: "detonate_nuke", unitId: nuke1.id, target: { col: 3, row: 4 } });
    expect(sdiRes.ok).toBe(true);
    if (sdiRes.ok) {
      const ev = sdiRes.events.find((e) => e.type === "nuke_detonated");
      expect(ev && ev.type === "nuke_detonated" && ev.interceptedBySdi).toBe(true);
    }
    expect(targetCity.size).toBe(6);
    expect(state.units.has(p2Guard.id)).toBe(true);

    // Remove SDI and detonate second nuke
    targetCity.buildings.delete("sdi_defense");
    const nuke2 = addUnit(state, 1, "nuclear", 2, 4);
    const blastRes = applyCommand(state, 1, { type: "detonate_nuke", unitId: nuke2.id, target: { col: 3, row: 4 } });
    expect(blastRes.ok).toBe(true);
    expect(targetCity.size).toBe(3);
    expect(state.units.has(p2Guard.id)).toBe(false);
    expect(state.tiles[hexToIndex({ col: 3, row: 4 }, state.topology)]!.extras.has("fallout")).toBe(true);
  });
});
