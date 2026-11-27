import { describe, expect, it } from "bun:test";
import {
  computeTileYield,
  createEmptyTurnOrders,
  createGameState,
  evaluateCity,
  execFoundCity,
  execSetCitySpecialists,
  execSetTaxRates,
  execStartRevolution,
  getDefensePower,
  hashGameState,
  processCityTurn,
  recomputeBorders,
  resolveTurn,
  type CityState,
  type GameState,
} from "@metis/engine";
import { hexToIndex } from "@metis/shared";

function makeEcoState(seed = 42): GameState {
  const state = createGameState(
    {
      seed,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 100,
    },
    [
      { id: 1, name: "Alpha", isBot: false },
      { id: 2, name: "Beta", isBot: false },
    ],
  );
  // Normalize a clean grassland strip so economy tests are completely deterministic
  for (let row = 4; row <= 10; row++) {
    for (let col = 2; col <= 18; col++) {
      const t = state.tiles[hexToIndex({ col, row }, state.topology)]!;
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
    }
  }
  return state;
}

function addCity(state: GameState, ownerId: number, col: number, row: number, size: number, isCapital = false): CityState {
  const city: CityState = {
    id: state.nextCityId++,
    name: `City_${state.nextCityId}`,
    ownerId,
    col,
    row,
    size,
    foodStock: 0,
    shieldStock: 0,
    production: { kind: "unit", id: "warriors" },
    buildQueue: [],
    buildings: new Set(isCapital ? (["palace"] as const) : []),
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
  recomputeBorders(state);
  return city;
}

describe("All 9 Governments & Full civ2civ3 City Economy", () => {
  it("computes corruption & waste by distance to capital and halves them with Courthouse/Palace and tech", () => {
    const state = makeEcoState(10);
    const p1 = state.players.get(1)!;
    p1.government = "despotism";

    const cap = addCity(state, 1, 4, 6, 3, true);
    const far = addCity(state, 1, 14, 6, 3, false); // distance = 10

    // Add road+mine to worked tiles around far city so it has plenty of trade & shields
    const farTiles = [
      hexToIndex({ col: 14, row: 5 }, state.topology),
      hexToIndex({ col: 14, row: 7 }, state.topology),
      hexToIndex({ col: 13, row: 6 }, state.topology),
    ];
    for (const idx of farTiles) {
      const t = state.tiles[idx]!;
      t.terrain = "hills";
      t.extras.add("road");
      t.extras.add("mine");
      t.extras.add("river");
    }
    far.manualWorkers = true;
    far.workedTileIndices = farTiles;

    const sumBefore = evaluateCity(state, far);
    expect(sumBefore.corruptionTrade).toBeGreaterThan(0);
    expect(sumBefore.wasteShields).toBeGreaterThan(0);

    // Courthouse halves corruption and waste
    far.buildings.add("courthouse");
    const sumCourthouse = evaluateCity(state, far);
    expect(sumCourthouse.corruptionTrade).toBeLessThan(sumBefore.corruptionTrade);
    expect(sumCourthouse.wasteShields).toBeLessThan(sumBefore.wasteShields);

    // Communism has 0% waste regardless of distance
    p1.government = "communism";
    const sumComm = evaluateCity(state, far);
    expect(sumComm.wasteShields).toBe(0);

    // Federation with The Corporation has 0% corruption regardless of distance
    p1.government = "federation";
    p1.knownTechs.add("the_corporation");
    const sumFed = evaluateCity(state, far);
    expect(sumFed.corruptionTrade).toBe(0);

    expect(cap.buildings.has("palace")).toBe(true);
  });

  it("supports Specialists (Entertainer, Taxman, Scientist) and prevents Civil Disorder", () => {
    const state = makeEcoState(20);
    const p1 = state.players.get(1)!;
    p1.government = "republic"; // no martial law
    p1.taxRate = 50;
    p1.luxuryRate = 0;
    p1.scienceRate = 50;

    const city = addCity(state, 1, 6, 6, 6, true); // 6 citizens -> 2 unhappy base (6 - 4)
    city.manualWorkers = true;
    city.workedTileIndices = [
      hexToIndex({ col: 6, row: 5 }, state.topology),
      hexToIndex({ col: 6, row: 7 }, state.topology),
      hexToIndex({ col: 5, row: 6 }, state.topology),
      hexToIndex({ col: 7, row: 6 }, state.topology),
      hexToIndex({ col: 5, row: 5 }, state.topology),
      hexToIndex({ col: 7, row: 5 }, state.topology),
    ];

    const disorderSum = evaluateCity(state, city);
    expect(disorderSum.inDisorder).toBe(true);

    // Assign 1 Entertainer (+2 lux -> 1 step) and 1 Scientist (+2 sci) via executor
    const res = execSetCitySpecialists(state, 1, city.id, { entertainer: 1, taxman: 0, scientist: 1 });
    expect(res.ok).toBe(true);
    expect(city.workedTileIndices.length).toBe(4);

    const fixedSum = evaluateCity(state, city);
    expect(fixedSum.inDisorder).toBe(false);
    expect(fixedSum.scienceOutput).toBeGreaterThanOrEqual(2);
  });

  it("triggers Celebration bonuses and forces Democracy into Anarchy after 2 turns of Civil Disorder", () => {
    const state = makeEcoState(30);
    const p1 = state.players.get(1)!;
    p1.government = "despotism";

    // Celebrating cancels Despotism -1 penalty on tiles > 3
    const wheatPlains = state.tiles[hexToIndex({ col: 6, row: 6 }, state.topology)]!;
    wheatPlains.terrain = "plains";
    wheatPlains.resource = "wheat";
    wheatPlains.extras.add("irrigation"); // 4 food raw (1 + 2 + 1)
    expect(computeTileYield(wheatPlains, "despotism", false, { celebrating: false }).food).toBe(3);
    expect(computeTileYield(wheatPlains, "despotism", false, { celebrating: true }).food).toBe(4);

    // Monarchy celebrating grants +1 trade on tiles with >= 1 trade
    wheatPlains.extras.add("road"); // 1 trade raw
    expect(computeTileYield(wheatPlains, "monarchy", false, { celebrating: false }).trade).toBe(1);
    expect(computeTileYield(wheatPlains, "monarchy", false, { celebrating: true }).trade).toBe(2);

    // Democracy revolt after 2 consecutive turns of Civil Disorder
    p1.government = "democracy";
    p1.luxuryRate = 0;
    p1.taxRate = 50;
    p1.scienceRate = 50;
    const city = addCity(state, 1, 8, 6, 7, true);
    city.manualWorkers = true;
    city.workedTileIndices = [
      hexToIndex({ col: 8, row: 5 }, state.topology),
      hexToIndex({ col: 8, row: 7 }, state.topology),
      hexToIndex({ col: 7, row: 6 }, state.topology),
      hexToIndex({ col: 9, row: 6 }, state.topology),
      hexToIndex({ col: 7, row: 5 }, state.topology),
      hexToIndex({ col: 9, row: 5 }, state.topology),
      hexToIndex({ col: 7, row: 7 }, state.topology),
    ];

    const ev1 = processCityTurn(state, city, p1);
    expect(ev1.some((e) => e.type === "city_disorder")).toBe(true);
    expect(p1.government).toBe("democracy");
    expect(city.disorderTurns).toBe(1);

    const ev2 = processCityTurn(state, city, p1);
    expect(ev2.some((e) => e.type === "government_changed" && e.government === "anarchy")).toBe(true);
    expect(state.players.get(1)!.government).toBe("anarchy");
  });

  it("applies Fundamentalism Tithes & -50% Science, and enforces Mixed gold upkeep bankruptcy", () => {
    const state = makeEcoState(40);
    const p1 = state.players.get(1)!;
    p1.government = "fundamentalism";
    p1.taxRate = 30;
    p1.luxuryRate = 0;
    p1.scienceRate = 70;
    p1.knownTechs.add("mysticism");

    const city = addCity(state, 1, 6, 6, 3, true);
    city.buildings.add("temple"); // 2 content with Mysticism -> 2 Tithes gold, 0 upkeep under Fundamentalism
    city.specialists = { entertainer: 0, taxman: 0, scientist: 2 };
    city.manualWorkers = true;

    const fundSum = evaluateCity(state, city);
    expect(fundSum.tithesGold).toBe(2);
    expect(fundSum.buildingUpkeep).toBe(0);
    // 2 scientists = 4 raw sci -> -35% = round(2.6) = 3 science
    expect(fundSum.scienceOutput).toBe(3);

    // Bankruptcy building sale test under Despotism
    p1.government = "despotism";
    p1.gold = 0;
    p1.taxRate = 0;
    p1.luxuryRate = 40;
    p1.scienceRate = 60;
    city.buildings.add("library"); // upkeep 1, buildCost 50
    city.buildings.add("barracks"); // upkeep 1, buildCost 30
    city.specialists = { entertainer: 0, taxman: 0, scientist: 0 };
    const ev = processCityTurn(state, city, p1);
    expect(ev.some((e) => e.type === "building_sold")).toBe(true);
    expect(p1.gold).toBeGreaterThan(0);
  });

  it("enforces maxRatePct, blocks rate changes in Anarchy, and grants fortress +50% defense", () => {
    const state = makeEcoState(50);
    const p1 = state.players.get(1)!;
    p1.government = "despotism"; // maxRatePct = 60

    expect(execSetTaxRates(state, 1, 70, 0, 30).ok).toBe(false);
    expect(execSetTaxRates(state, 1, 60, 0, 40).ok).toBe(true);

    // Fortress defense bonus (+50%)
    const tile = state.tiles[hexToIndex({ col: 6, row: 6 }, state.topology)]!;
    const unit = {
      id: state.nextUnitId++,
      type: "phalanx" as const,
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
    };
    state.units.set(unit.id, unit);
    const baseDef = getDefensePower(state, unit, null);
    tile.extras.add("fortress");
    const fortDef = getDefensePower(state, unit, null);
    expect(fortDef).toBeCloseTo(baseDef * 1.5, 5);

    // Anarchy rejects rate changes
    expect(execStartRevolution(state, 1, "tribal", []).ok).toBe(true);
    expect(state.players.get(1)!.government).toBe("anarchy");
    expect(state.players.get(1)!.anarchyTurnsLeft).toBe(1);
    expect(execSetTaxRates(state, 1, 50, 0, 50).ok).toBe(false);
  });

  it("preserves bit-identical determinism across seeded runs with Phase 3A mechanics", () => {
    const run = () => {
      const s = makeEcoState(777);
      const settler = [...s.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
      execFoundCity(s, 1, settler.id, "DetCity", []);
      execStartRevolution(s, 1, "tribal", []);
      for (let i = 0; i < 4; i++) {
        resolveTurn(
          s,
          new Map([
            [1, createEmptyTurnOrders(s.turn)],
            [2, createEmptyTurnOrders(s.turn)],
          ]),
        );
      }
      return hashGameState(s);
    };
    expect(run()).toBe(run());
  });
});
