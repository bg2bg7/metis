import { describe, expect, test } from "bun:test";
import { SINGLE_MOVE, UNIT_TYPES } from "@metis/shared";
import {
  createGameState,
  execDiplomatAction,
  execFoundCity,
  type GameEvent,
  getBribeUnitCost,
  getInciteRevoltCost,
  type UnitState,
} from "../src";

function setupEspionageGame() {
  const state = createGameState(
    { seed: 101, width: 12, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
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

  const s1 = spawn(1, "settlers", 2, 4);
  expect(execFoundCity(state, 1, s1.id, "P1Cap", []).ok).toBe(true);
  const s2a = spawn(2, "settlers", 8, 4);
  expect(execFoundCity(state, 2, s2a.id, "P2Cap", []).ok).toBe(true);
  const s2b = spawn(2, "settlers", 5, 4);
  expect(execFoundCity(state, 2, s2b.id, "P2Border", []).ok).toBe(true);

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

    const invEvents: GameEvent[] = [];
    const spy1 = spawn(1, "spy", 4, 4);
    const invRes = execDiplomatAction(state, 1, spy1.id, "investigate_city", { targetCityId: p2Border.id }, invEvents);
    expect(invRes.ok).toBe(true);
    const reportEv = invEvents.find((e) => e.type === "city_investigated");
    expect(reportEv).toBeDefined();
    if (reportEv && reportEv.type === "city_investigated") {
      expect(reportEv.viewerId).toBe(1);
      expect(reportEv.report.shieldStock).toBe(25);
      expect(reportEv.report.buildings).toContain("granary");
    }

    const dip1 = spawn(1, "diplomat", 4, 4);
    const embRes = execDiplomatAction(state, 1, dip1.id, "establish_embassy", { targetCityId: p2Border.id }, []);
    expect(embRes.ok).toBe(true);
    expect(p1.embassies.has(2)).toBe(true);
    expect(state.units.has(dip1.id)).toBe(false);

    const spy2 = spawn(1, "spy", 4, 4);
    const sabProd = execDiplomatAction(state, 1, spy2.id, "sabotage_production", { targetCityId: p2Border.id }, []);
    expect(sabProd.ok).toBe(true);
    expect(p2Border.shieldStock).toBe(0);

    const dipPoison = spawn(1, "diplomat", 4, 4);
    expect(execDiplomatAction(state, 1, dipPoison.id, "poison_water", { targetCityId: p2Border.id }, []).ok).toBe(
      false,
    );
    const spy3 = spawn(1, "spy", 4, 4);
    expect(execDiplomatAction(state, 1, spy3.id, "poison_water", { targetCityId: p2Border.id }, []).ok).toBe(true);
    expect(p2Border.size).toBe(3);

    const enemyKnight = spawn(2, "knights", 5, 5);
    const spy4 = spawn(1, "spy", 4, 5);
    expect(execDiplomatAction(state, 1, spy4.id, "sabotage_unit", { targetUnitId: enemyKnight.id }, []).ok).toBe(true);
    expect(enemyKnight.hp).toBe(5);

    const bribeCost = getBribeUnitCost(state, enemyKnight);
    expect(bribeCost).toBeGreaterThan(0);
    const dipBribe = spawn(1, "diplomat", 4, 5);
    expect(execDiplomatAction(state, 1, dipBribe.id, "bribe_unit", { targetUnitId: enemyKnight.id }, []).ok).toBe(true);
    expect(enemyKnight.ownerId).toBe(1);

    p2.government = "democracy";
    const spyIncite = spawn(1, "spy", 4, 4);
    expect(execDiplomatAction(state, 1, spyIncite.id, "incite_revolt", { targetCityId: p2Border.id }, []).ok).toBe(
      false,
    );

    p2.government = "monarchy";
    const inciteCost = getInciteRevoltCost(state, p2Border);
    expect(inciteCost).toBeGreaterThan(0);
    const incRes = execDiplomatAction(state, 1, spyIncite.id, "incite_revolt", { targetCityId: p2Border.id }, []);
    expect(incRes.ok).toBe(true);
    expect(p2Border.ownerId).toBe(1);
  });
});
