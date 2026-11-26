import { describe, expect, test } from "bun:test";
import { SINGLE_MOVE, UNIT_TYPES } from "@arete/shared";
import { applyCommand, createGameState, getBribeUnitCost, getInciteRevoltCost, type UnitState } from "../src";

function setupEspionageGame() {
  const state = createGameState(
    { seed: 101, width: 12, height: 10, wrapX: true, wrapY: false, turnMode: "alternating", maxTurns: 100 },
    [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ],
  );
  state.units.clear();
  for (const t of state.tiles) {
    t.terrain = "grassland";
    t.extras.clear();
  }

  const spawn = (ownerId: number, type: UnitState["type"], col: number, row: number): UnitState => {
    const def = UNIT_TYPES[type];
    const u: UnitState = {
      id: state.nextUnitId++,
      type,
      ownerId,
      col,
      row,
      hp: def.hitpoints,
      movesLeft: def.moveRate * SINGLE_MOVE,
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
  };

  // Found P1 capital and P2 capital + P2 second city (non-palace)
  const s1 = spawn(1, "settlers", 2, 4);
  expect(applyCommand(state, 1, { type: "found_city", unitId: s1.id, name: "P1Cap" }).ok).toBe(true);
  state.activePlayerId = 2;
  const s2a = spawn(2, "settlers", 8, 4);
  expect(applyCommand(state, 2, { type: "found_city", unitId: s2a.id, name: "P2Cap" }).ok).toBe(true);
  const s2b = spawn(2, "settlers", 5, 4);
  expect(applyCommand(state, 2, { type: "found_city", unitId: s2b.id, name: "P2Border" }).ok).toBe(true);
  state.activePlayerId = 1;

  const p2Border = [...state.cities.values()].find((c) => c.name === "P2Border")!;
  p2Border.size = 4;
  p2Border.shieldStock = 25;
  p2Border.buildings.add("granary");
  p2Border.buildings.add("library");

  return { state, spawn, p2Border };
}

describe("Milestone 4 Diplomat & Spy Espionage Suite", () => {
  test("supports establish_embassy, investigate_city, sabotage_production, poison_water, sabotage_unit, bribe_unit, and incite_revolt", () => {
    const { state, spawn, p2Border } = setupEspionageGame();
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.gold = 5000;
    p2.knownTechs.add("writing");
    p2.knownTechs.add("currency");

    // 1. Investigate City with Spy (emits private city_investigated report)
    const spy1 = spawn(1, "spy", 4, 4);
    const invRes = applyCommand(state, 1, {
      type: "diplomat_action",
      unitId: spy1.id,
      action: "investigate_city",
      targetCityId: p2Border.id,
    });
    expect(invRes.ok).toBe(true);
    if (invRes.ok) {
      const reportEv = invRes.events.find((e) => e.type === "city_investigated");
      expect(reportEv).toBeDefined();
      if (reportEv && reportEv.type === "city_investigated") {
        expect(reportEv.viewerId).toBe(1);
        expect(reportEv.report.shieldStock).toBe(25);
        expect(reportEv.report.buildings).toContain("granary");
      }
    }

    // 2. Establish Embassy with Diplomat
    const dip1 = spawn(1, "diplomat", 4, 4);
    const embRes = applyCommand(state, 1, {
      type: "diplomat_action",
      unitId: dip1.id,
      action: "establish_embassy",
      targetCityId: p2Border.id,
    });
    expect(embRes.ok).toBe(true);
    expect(p1.embassies.has(2)).toBe(true);
    expect(state.units.has(dip1.id)).toBe(false); // Diplomat consumed

    // 3. Sabotage Production
    const spy2 = spawn(1, "spy", 4, 4);
    const sabProd = applyCommand(state, 1, {
      type: "diplomat_action",
      unitId: spy2.id,
      action: "sabotage_production",
      targetCityId: p2Border.id,
    });
    expect(sabProd.ok).toBe(true);
    expect(p2Border.shieldStock).toBe(0);

    // 4. Poison Water (Spy only)
    const dipPoison = spawn(1, "diplomat", 4, 4);
    expect(
      applyCommand(state, 1, { type: "diplomat_action", unitId: dipPoison.id, action: "poison_water", targetCityId: p2Border.id }).ok,
    ).toBe(false);
    const spy3 = spawn(1, "spy", 4, 4);
    expect(
      applyCommand(state, 1, { type: "diplomat_action", unitId: spy3.id, action: "poison_water", targetCityId: p2Border.id }).ok,
    ).toBe(true);
    expect(p2Border.size).toBe(3);

    // 5. Sabotage Unit & Bribe Unit
    const enemyKnight = spawn(2, "knights", 5, 5);
    const spy4 = spawn(1, "spy", 4, 5);
    expect(
      applyCommand(state, 1, { type: "diplomat_action", unitId: spy4.id, action: "sabotage_unit", targetUnitId: enemyKnight.id }).ok,
    ).toBe(true);
    expect(enemyKnight.hp).toBe(5);

    const bribeCost = getBribeUnitCost(state, enemyKnight);
    expect(bribeCost).toBeGreaterThan(0);
    const dipBribe = spawn(1, "diplomat", 4, 5);
    expect(
      applyCommand(state, 1, { type: "diplomat_action", unitId: dipBribe.id, action: "bribe_unit", targetUnitId: enemyKnight.id }).ok,
    ).toBe(true);
    expect(enemyKnight.ownerId).toBe(1);

    // 6. Democracy blocks incite_revolt; non-Democracy allows incite_revolt
    p2.government = "democracy";
    const spyIncite = spawn(1, "spy", 4, 4);
    expect(
      applyCommand(state, 1, { type: "diplomat_action", unitId: spyIncite.id, action: "incite_revolt", targetCityId: p2Border.id }).ok,
    ).toBe(false);

    p2.government = "monarchy";
    const inciteCost = getInciteRevoltCost(state, p2Border);
    expect(inciteCost).toBeGreaterThan(0);
    const incRes = applyCommand(state, 1, {
      type: "diplomat_action",
      unitId: spyIncite.id,
      action: "incite_revolt",
      targetCityId: p2Border.id,
    });
    expect(incRes.ok).toBe(true);
    expect(p2Border.ownerId).toBe(1);
  });
});
