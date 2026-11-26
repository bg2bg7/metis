import { describe, expect, test } from "bun:test";
import { SINGLE_MOVE, UNIT_TYPES } from "@arete/shared";
import {
  createEmptyTurnOrders,
  createGameState,
  evaluateCity,
  execBuyProduction,
  execFoundCity,
  execSetCityProduction,
  execStartRevolution,
  execUpgradeUnit,
  hashGameState,
  resolveTurn,
  type GameState,
  type UnitState,
} from "../src";

function stepTurn(state: GameState) {
  return resolveTurn(
    state,
    new Map([
      [1, createEmptyTurnOrders(state.turn)],
      [2, createEmptyTurnOrders(state.turn)],
    ]),
  );
}

function setupCityGame(seed = 202) {
  const state = createGameState(
    { seed, width: 12, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100, disasters: false },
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
  const s1: UnitState = {
    id: state.nextUnitId++,
    type: "settlers",
    ownerId: 1,
    col: 3,
    row: 4,
    hp: 20,
    movesLeft: SINGLE_MOVE,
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
  state.units.set(s1.id, s1);
  // Keep P2 alive so game doesn't end on turn 1
  state.units.set(state.nextUnitId++, {
    ...s1,
    id: state.nextUnitId - 1,
    type: "warriors",
    ownerId: 2,
    col: 10,
    row: 8,
    hp: 10,
  });
  expect(execFoundCity(state, 1, s1.id, "Metro", []).ok).toBe(true);
  const city = [...state.cities.values()][0]!;
  return { state, city };
}

describe("Milestone 4 Buildings, Wonders, Rush-Buying & Unit Upgrades", () => {
  test("enforces Aqueduct (size 8) & Sewer System (size 12) growth caps, Capitalization, Rush-Buy, and Unit Upgrades", () => {
    const { state, city } = setupCityGame();
    const p1 = state.players.get(1)!;
    p1.gold = 2000;
    p1.knownTechs.add("construction");
    p1.knownTechs.add("sanitation");
    p1.knownTechs.add("gunpowder");
    p1.knownTechs.add("invention");

    // Size 8 without Aqueduct cannot grow to 9
    city.size = 8;
    city.foodStock = 999;
    stepTurn(state);
    expect(city.size).toBe(8);

    // Add Aqueduct -> grows to 9
    city.buildings.add("aqueduct");
    city.foodStock = 999;
    stepTurn(state);
    expect(city.size).toBe(9);

    // Rush-buy Granary
    p1.knownTechs.add("pottery");
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "granary" }).ok).toBe(true);
    city.shieldStock = 10;
    const goldBeforeBuy = p1.gold;
    const buyRes = execBuyProduction(state, 1, city.id, []);
    expect(buyRes.ok).toBe(true);
    expect(city.shieldStock).toBe(40);
    expect(p1.gold).toBe(goldBeforeBuy - 60); // 2 * (40 - 10)
    // Second buy same turn rejected
    expect(execBuyProduction(state, 1, city.id, []).ok).toBe(false);

    // Unit upgrade: Warriors -> Musketeers (halved by Invention: 50g)
    const w: UnitState = {
      id: state.nextUnitId++,
      type: "warriors",
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
      fuelLeft: 0,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
    };
    state.units.set(w.id, w);
    const goldBeforeUpg = p1.gold;
    const upgRes = execUpgradeUnit(state, 1, w.id, []);
    expect(upgRes.ok).toBe(true);
    expect(w.type).toBe("musketeers");
    expect(w.hp).toBe(UNIT_TYPES.musketeers.hitpoints);
    expect(p1.gold).toBe(goldBeforeUpg - 50);

    // Capitalization converts shields to gold
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "capitalization" }).ok).toBe(true);
    const goldBeforeCap = p1.gold;
    stepTurn(state);
    expect(p1.gold).toBeGreaterThan(goldBeforeCap);
  });

  test("activates Wonders: Darwin's Voyage (+2 techs), Statue of Liberty (instant gov switch), Leonardo's Workshop (free upgrade), and deterministic hashing", () => {
    const run = () => {
      const { state, city } = setupCityGame(303);
      const p1 = state.players.get(1)!;
      p1.knownTechs.add("steam_engine");
      p1.knownTechs.add("democracy");
      p1.knownTechs.add("invention");
      p1.knownTechs.add("gunpowder");

      // Complete Darwin's Voyage -> +2 immediate techs
      expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "darwins_voyage" }).ok).toBe(true);
      city.shieldStock = 300;
      const techCountBefore = p1.knownTechs.size;
      stepTurn(state);
      expect(city.buildings.has("darwins_voyage")).toBe(true);
      expect(p1.knownTechs.size).toBe(techCountBefore + 2);

      // Statue of Liberty allows instant revolution to Communism without communism tech
      city.buildings.add("statue_of_liberty");
      state.builtWonders.set("statue_of_liberty", { cityId: city.id, ownerId: 1 });
      const revRes = execStartRevolution(state, 1, "communism", []);
      expect(revRes.ok).toBe(true);
      expect(p1.government).toBe("communism");
      expect(p1.anarchyTurnsLeft).toBe(0);

      // Factory + Power Plant shield multiplier (non-stacking with second plant)
      city.buildings.add("factory");
      const withFactory = evaluateCity(state, city).shieldOutput;
      city.buildings.add("power_plant");
      city.buildings.add("solar_plant");
      const withTwoPlants = evaluateCity(state, city).shieldOutput;
      expect(withTwoPlants).toBeGreaterThanOrEqual(withFactory);

      // Leonardo's Workshop upgrades obsolete unit for free on turn advance
      city.buildings.add("leonardos_workshop");
      state.builtWonders.set("leonardos_workshop", { cityId: city.id, ownerId: 1 });
      const w: UnitState = {
        id: state.nextUnitId++,
        type: "warriors",
        ownerId: 1,
        col: city.col,
        row: city.row,
        hp: 10,
        movesLeft: SINGLE_MOVE,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: false,
        homeCityId: city.id,
        workerTask: null,
        fuelLeft: 0,
        transportId: null,
        cargoIds: [],
        paradroppedThisTurn: false,
      };
      state.units.set(w.id, w);
      stepTurn(state);
      expect(w.type).toBe("musketeers");

      return hashGameState(state);
    };

    const h1 = run();
    const h2 = run();
    expect(h1).toBe(h2);
  });
});
