import { describe, expect, test } from "bun:test";
import { SINGLE_MOVE, UNIT_TYPES } from "@metis/shared";
import {
  assignCityWorkers,
  createEmptyTurnOrders,
  createGameState,
  evaluateCity,
  execBuyProduction,
  execFoundCity,
  execSetCityProduction,
  execStartRevolution,
  execUpgradeUnit,
  type GameState,
  hashGameState,
  resolveTurn,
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
    { seed, width: 12, height: 10, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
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

    // Rush-buy Granary (after 1+ turns on production -> 1x gold cost)
    p1.knownTechs.add("pottery");
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "granary" }).ok).toBe(true);
    city.shieldStock = 10;
    city.firstProductionTurn = false;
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

      // Statue of Liberty allows instant revolution to Communism without communism tech AND +1 content citizen
      city.size = 6;
      const unhappyBeforeLiberty = evaluateCity(state, city).unhappyCitizens;
      city.buildings.add("statue_of_liberty");
      state.builtWonders.set("statue_of_liberty", { cityId: city.id, ownerId: 1 });
      const unhappyAfterLiberty = evaluateCity(state, city).unhappyCitizens;
      expect(unhappyAfterLiberty).toBeLessThanOrEqual(Math.max(0, unhappyBeforeLiberty - 1));
      const revRes = execStartRevolution(state, 1, "communism", []);
      expect(revRes.ok).toBe(true);
      expect(p1.government).toBe("communism");
      expect(p1.anarchyTurnsLeft).toBe(0);

      // Shakespeare's Theater adds +6 luxury in its own city
      const luxBeforeShakes = evaluateCity(state, city).luxuryOutput;
      city.buildings.add("shakespeares_theatre");
      state.builtWonders.set("shakespeares_theatre", { cityId: city.id, ownerId: 1 });
      expect(evaluateCity(state, city).luxuryOutput).toBe(luxBeforeShakes + 6);

      // Sun Tzu's War Academy grants full city healing to damaged land units
      city.buildings.add("sun_tzus_war_academy");
      state.builtWonders.set("sun_tzus_war_academy", { cityId: city.id, ownerId: 1 });
      const wounded: UnitState = {
        id: state.nextUnitId++,
        type: "musketeers",
        ownerId: 1,
        col: city.col,
        row: city.row,
        hp: 2,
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
      state.units.set(wounded.id, wounded);
      stepTurn(state);
      expect(wounded.hp).toBe(20);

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

  test("enforces food/shield rollover, 2x rush-buy cost on first production turn, and 50% shield cut on category change", () => {
    const { state, city } = setupCityGame(404);
    const p1 = state.players.get(1)!;
    p1.gold = 3000;
    p1.knownTechs.add("pottery");
    p1.knownTechs.add("masonry");
    p1.knownTechs.add("bronze_working");
    p1.knownTechs.add("ceremonial_burial");

    // 1. Food rollover (without Granary): size 1 foodBox is 20; if foodStock + surplus = 23 -> grows to size 2 with free 50% of size-2 box (10) + overflow 3 = 13
    city.size = 1;
    assignCityWorkers(state, city);
    const sumBeforeGrow = evaluateCity(state, city);
    city.foodStock = 20 - sumBeforeGrow.foodSurplus + 3;
    // Also set production to Granary (40s) with 45 shields -> shield rollover leaves 5 + shieldSurplus shields!
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "granary" }).ok).toBe(true);
    city.shieldStock = 45;
    stepTurn(state);
    expect(city.size).toBe(2);
    expect(city.foodStock).toBe(13);
    expect(city.buildings.has("granary")).toBe(true);
    // Shield rollover preserved surplus shields AND marked next turn as firstProductionTurn
    expect(city.shieldStock).toBeGreaterThanOrEqual(5);
    expect(city.firstProductionTurn).toBe(true);

    // 2. Food rollover WITH Granary: size 2 foodBox is 20 -> grows to 3, keeps 50% of size-3 box (10) + overflow(4) = 14
    const sumWithGran = evaluateCity(state, city);
    city.foodStock = 20 - sumWithGran.foodSurplus + 4;
    // Switch from default unit to Temple (improvement, cost 30): category change halves shieldStock!
    city.shieldStock = 20;
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "temple" }).ok).toBe(true);
    expect(city.shieldStock).toBe(10); // 20 -> 10 (unit -> improvement)

    // Same-category switch (improvement -> improvement: Temple -> Barracks) preserves 100% of shields!
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "barracks" }).ok).toBe(true);
    expect(city.shieldStock).toBe(10);

    // Category switch to Wonder (improvement -> wonder: Barracks -> Pyramids) halves shields again!
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    expect(city.shieldStock).toBe(5); // 10 -> 5

    // 3. Double gold cost on first production turn (even when shieldStock > 0!)
    // Switch back to Temple (wonder -> improvement halves 5 -> 2), then set shieldStock = 10 to test 2x vs 1x cleanly
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "temple" }).ok).toBe(true);
    city.shieldStock = 10;
    expect(city.firstProductionTurn).toBe(true);
    const goldBeforeFirstTurnBuy = p1.gold;
    // Temple cost = 30, rem = 20 -> 1x = 40g, 2x (firstProductionTurn) = 80g
    expect(execBuyProduction(state, 1, city.id, []).ok).toBe(true);
    expect(p1.gold).toBe(goldBeforeFirstTurnBuy - 80);

    // Complete Temple and verify Granary food rollover (10 + 4 = 14)
    stepTurn(state);
    expect(city.size).toBe(3);
    expect(city.foodStock).toBe(14);
    expect(city.buildings.has("temple")).toBe(true);
    expect(city.firstProductionTurn).toBe(true);

    // Wait 1 full production turn on Barracks (cost 30) -> firstProductionTurn becomes false -> 1x rush-buy!
    expect(execSetCityProduction(state, 1, city.id, { kind: "building", id: "barracks" }).ok).toBe(true);
    city.shieldStock = 5;
    stepTurn(state);
    expect(city.firstProductionTurn).toBe(false);
    const remAfterTurn = 30 - city.shieldStock;
    const goldBeforeNormalBuy = p1.gold;
    expect(execBuyProduction(state, 1, city.id, []).ok).toBe(true);
    expect(p1.gold).toBe(goldBeforeNormalBuy - 2 * remAfterTurn);
  });

  test("pivots losing cities in a Great Wonder race to another Great Wonder (preserving shields) and emits wonder_race_lost", () => {
    const state = createGameState(
      {
        seed: 404,
        width: 12,
        height: 10,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: false },
      ],
    );
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.knownTechs.add("masonry");
    p2.knownTechs.add("masonry");
    p2.knownTechs.add("pottery");

    const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const s2 = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "settlers")!;
    execFoundCity(state, 1, s1.id, "P1Cap", []);
    execFoundCity(state, 2, s2.id, "P2Cap", []);
    const c1 = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const c2 = [...state.cities.values()].find((c) => c.ownerId === 2)!;

    expect(execSetCityProduction(state, 1, c1.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    expect(execSetCityProduction(state, 2, c2.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    c1.shieldStock = 250; // Completes Pyramids this turn
    c2.shieldStock = 120; // Losing city

    const res = resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(state.turn)],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );

    expect(c1.buildings.has("pyramids")).toBe(true);
    // P2 pivots to Hanging Gardens (still a Great Wonder!), keeps 100% shields, and receives wonder_race_lost
    expect(c2.production).toEqual({ kind: "building", id: "hanging_gardens" });
    expect(c2.shieldStock).toBeGreaterThanOrEqual(120);
    expect(
      res.events.some((e) => e.type === "wonder_race_lost" && e.cityId === c2.id && e.buildingId === "pyramids"),
    ).toBe(true);
  });
});
