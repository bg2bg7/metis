import { describe, expect, it } from "bun:test";
import {
  createGameState,
  execAttackUnit,
  execBombardTile,
  getDefensePower,
  predictCombatOdds,
  resolveCombat,
  type UnitState,
} from "@metis/engine";
import { hexToIndex, SeededRng, SINGLE_MOVE } from "@metis/shared";

function makeTestState(seed = 99) {
  const state = createGameState(
    {
      seed,
      width: 12,
      height: 10,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 50,
    },
    [
      { id: 1, name: "Alpha", isBot: false },
      { id: 2, name: "Beta", isBot: false },
    ],
  );
  state.units.clear();
  state.cities.clear();
  for (const t of state.tiles) {
    t.terrain = "grassland";
    t.resource = null;
    t.extras.clear();
  }
  return state;
}

function addUnit(
  state: ReturnType<typeof makeTestState>,
  ownerId: number,
  type: UnitState["type"],
  col: number,
  row: number,
  extra?: Partial<UnitState>,
): UnitState {
  const u: UnitState = {
    id: state.nextUnitId++,
    type,
    ownerId,
    col,
    row,
    hp: 10,
    movesLeft: SINGLE_MOVE,
    veteranLevel: 0,
    fortified: false,
    actedThisTurn: false,
    homeCityId: null,
    workerTask: null,
    ...extra,
  };
  state.units.set(u.id, u);
  return u;
}

describe("civ2civ3 combat", () => {
  it("applies hills, river, fortify, and city wall defense multipliers", () => {
    const state = makeTestState();
    const tile = state.tiles[hexToIndex({ col: 5, row: 4 }, state.topology)]!;
    tile.terrain = "hills"; // +50%
    tile.extras.add("river"); // +25%

    const phalanx = addUnit(state, 2, "phalanx", 5, 4, { fortified: true }); // base D=2 (20), fortified +50%
    const city = {
      id: state.nextCityId++,
      name: "Fortress",
      ownerId: 2,
      col: 5,
      row: 4,
      size: 2,
      foodStock: 0,
      shieldStock: 0,
      production: { kind: "unit" as const, id: "warriors" as const },
      buildQueue: [],
      buildings: new Set(["city_walls" as const]), // +100% (2x)
      workedTileIndices: [],
      specialists: { entertainer: 0, taxman: 0, scientist: 0 },
      manualWorkers: false,
      culture: 0,
      celebrating: false,
      inDisorder: false,
      disorderTurns: 0,
      tradeRoutes: [],
    };
    state.cities.set(city.id, city);

    // 20 * 1.5 (hills) * 1.25 (river) * 1.5 (fortify/city) * 2.0 (walls) = 112.5
    expect(getDefensePower(state, phalanx, city)).toBeCloseTo(112.5, 5);
  });

  it("enforces killstack = false (only losing defender dies; stacked ally survives)", () => {
    const state = makeTestState(7);
    // Strong Chariot (A=4) attacking two weak 1-HP Warriors stacked on (5, 4)
    const attacker = addUnit(state, 1, "chariot", 4, 4, { hp: 10, veteranLevel: 3 });
    const def1 = addUnit(state, 2, "warriors", 5, 4, { hp: 1 });
    const def2 = addUnit(state, 2, "warriors", 5, 4, { hp: 1 });

    const res = execAttackUnit(state, 1, attacker.id, { col: 5, row: 4 }, []);
    expect(res.ok).toBe(true);
    // Hardcoded one attack per turn: attacker has 0 movesLeft and cannot attack again this turn
    expect(attacker.movesLeft).toBe(0);
    expect(execAttackUnit(state, 1, attacker.id, { col: 5, row: 4 }, []).ok).toBe(false);
    // One defender died, the other survived on the stack, and attacker did not occupy the tile yet
    const remainingDefenders = [def1, def2].filter((u) => state.units.has(u.id));
    expect(remainingDefenders).toHaveLength(1);
    expect(attacker.col).toBe(4);
    expect(attacker.row).toBe(4);
  });

  it("resolves Catapult bombardment down to min_hp = 1 without killing or risking attacker", () => {
    const state = makeTestState(123);
    const catapult = addUnit(state, 1, "catapult", 4, 4, { hp: 10 });
    const def1 = addUnit(state, 2, "warriors", 5, 4, { hp: 2 });
    const def2 = addUnit(state, 2, "warriors", 5, 4, { hp: 2 });

    const res = execBombardTile(state, 1, catapult.id, { col: 5, row: 4 }, []);
    expect(res.ok).toBe(true);
    // Hardcoded one bombard per turn
    expect(catapult.movesLeft).toBe(0);
    expect(execBombardTile(state, 1, catapult.id, { col: 5, row: 4 }, []).ok).toBe(false);
    expect(catapult.hp).toBe(10);
    expect(state.units.has(def1.id)).toBe(true);
    expect(state.units.has(def2.id)).toBe(true);
    expect(def1.hp).toBeGreaterThanOrEqual(1);
    expect(def2.hp).toBeGreaterThanOrEqual(1);
  });

  it("matches predictCombatOdds closely against Monte Carlo simulations", () => {
    const base = makeTestState(1);
    const aTemplate = addUnit(base, 1, "archers", 4, 4); // A=3
    const dTemplate = addUnit(base, 2, "phalanx", 5, 4); // D=2
    const odds = predictCombatOdds(base, aTemplate, dTemplate);

    let wins = 0;
    const trials = 1500;
    const baseState = makeTestState(1000);
    for (let i = 0; i < trials; i++) {
      baseState.units.clear();
      baseState.nextUnitId = 1;
      const s = { ...baseState, rng: new SeededRng(1000 + i) };
      const a = addUnit(s, 1, "archers", 4, 4);
      const d = addUnit(s, 2, "phalanx", 5, 4);
      if (resolveCombat(s, a, d).attackerWon) wins++;
    }
    const empirical = wins / trials;
    expect(Math.abs(empirical - odds.attackerWinProb)).toBeLessThan(0.05);
  });
});
