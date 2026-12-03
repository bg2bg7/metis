import { describe, expect, test } from "bun:test";
import { buildPlayerView, createGameState, execFoundCity, OrderDraft } from "@metis/engine";
import { hexNeighbors, TERRAINS, type TechId, UNIT_TYPES } from "@metis/shared";
import {
  computeUnitCombatPower,
  planDynamicTaxRates,
  planEconomySpending,
  summarizeUpgradeBacklog,
} from "../src/economy";
import { computeMilitaryDeficit } from "../src/military-deficit";
import { StrategicAgent } from "../src/strategic-agent";
import { computeKnownLandmasses } from "../src/tactics";
import { UnitGroupManager } from "../src/unit-groups";

function makeModState(seed = 404) {
  const state = createGameState({ seed, hexRadius: 12, turnMode: "wego", maxTurns: 200 }, [
    { id: 1, name: "Rome", isBot: true },
    { id: 2, name: "Egypt", isBot: true },
  ]);
  for (const pid of [1, 2]) {
    const settler = [...state.units.values()].find((u) => u.ownerId === pid && UNIT_TYPES[u.type].canFoundCity);
    if (settler) {
      execFoundCity(state, pid, settler.id, undefined, []);
    }
  }
  return state;
}

describe("StrategicAgent — Military Modernization & Upgrade Economy", () => {
  test("prioritizes high-leverage Warrior->Musketeer upgrades over routine building rush-buys", () => {
    const state = makeModState(401);
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("gunpowder");
    p1.knownTechs.add("invention");
    p1.knownTechs.add("writing");
    p1.gold = 110; // Enough for 1 Warrior->Musketeer upgrade (50g) + reserve, or 1 building rush-buy

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.production = { kind: "building", id: "library" };
    city.shieldStock = 40;
    city.firstProductionTurn = false;

    // Ensure a Warrior is stationed in the city
    const warrior = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "warriors");
    if (warrior) {
      warrior.col = city.col;
      warrior.row = city.row;
      warrior.movesLeft = UNIT_TYPES.warriors.moveRate;
    } else {
      state.units.set(state.nextUnitId, {
        id: state.nextUnitId++,
        ownerId: 1,
        type: "warriors",
        col: city.col,
        row: city.row,
        hp: 10,
        movesLeft: UNIT_TYPES.warriors.moveRate,
        fortified: false,
        veteranLevel: 0,
        homeCityId: city.id,
        workerTask: null,
        fuelLeft: 0,
        transportId: null,
        cargoIds: [],
        standingOrder: null,
        actedThisTurn: false,
      });
    }

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const known = new Set<TechId>(view.self.knownTechs);
    const draft = new OrderDraft(view.turn);
    const orderedUnits = new Set<number>();

    planEconomySpending(draft, view, ownCities, ownUnits, [], known, orderedUnits);
    const orders = draft.toTurnOrders();

    // Must upgrade the Warrior instead of burning gold on Library rush-buy
    expect(orders.units.some((u) => u.action?.kind === "upgrade")).toBe(true);
    expect(orders.cities.some((c) => c.buyProduction)).toBe(false);
  });

  test("triggers short-burst tax surge when multiple high-leverage upgrades are pending", () => {
    const state = makeModState(402);
    const p1 = state.players.get(1)!;
    p1.government = "republic";
    p1.taxRate = 20;
    p1.luxuryRate = 0;
    p1.scienceRate = 80;
    p1.gold = 90;
    p1.knownTechs.add("gunpowder");
    p1.knownTechs.add("invention");

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    // Place 3 Warriors in the city (3 * 50g = 150g backlog > 90g treasury)
    for (let i = 0; i < 3; i++) {
      state.units.set(state.nextUnitId, {
        id: state.nextUnitId++,
        ownerId: 1,
        type: "warriors",
        col: city.col,
        row: city.row,
        hp: 10,
        movesLeft: UNIT_TYPES.warriors.moveRate,
        fortified: true,
        veteranLevel: 0,
        homeCityId: city.id,
        workerTask: null,
        fuelLeft: 0,
        transportId: null,
        cargoIds: [],
        standingOrder: null,
        actedThisTurn: false,
      });
    }

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const known = new Set<TechId>(view.self.knownTechs);

    const backlog = summarizeUpgradeBacklog(view, ownCities, ownUnits, known);
    expect(backlog.highLeverageCount).toBeGreaterThanOrEqual(3);

    const draft = new OrderDraft(view.turn);
    planDynamicTaxRates(draft, view, ownCities, ownUnits, known);
    const rates = draft.toTurnOrders().empire?.taxRates;
    expect(rates).toBeDefined();
    expect(rates!.tax).toBeGreaterThan(20);
    expect(rates!.tax).toBeLessThanOrEqual(50);
  });

  test("computeMilitaryDeficit weights ancient Warriors below modern Musketeers", () => {
    const state = makeModState(403);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    // Spawn 2 Warriors as defenders for 1 city (desiredDefenders = 1 + 1 = 2)
    for (let i = 0; i < 2; i++) {
      state.units.set(state.nextUnitId, {
        id: state.nextUnitId++,
        ownerId: 1,
        type: "warriors",
        col: city.col,
        row: city.row,
        hp: 10,
        movesLeft: 3,
        fortified: true,
        veteranLevel: 0,
        homeCityId: city.id,
        workerTask: null,
        fuelLeft: 0,
        transportId: null,
        cargoIds: [],
        standingOrder: null,
        actedThisTurn: false,
      });
    }

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const onlyWarriors = view.units.filter((u) => u.ownerId === 1 && u.type === "warriors");
    const roles = new Map(ownCities.map((c) => [c.id, "core" as const]));

    const ancientDeficit = computeMilitaryDeficit(ownCities, roles, onlyWarriors, null, false, new Set<TechId>());
    const gunpowderDeficit = computeMilitaryDeficit(
      ownCities,
      roles,
      onlyWarriors,
      null,
      false,
      new Set<TechId>(["gunpowder"]),
    );

    expect(computeUnitCombatPower("musketeers")).toBeGreaterThan(computeUnitCombatPower("warriors") * 3);
    expect(gunpowderDeficit.defender).toBeGreaterThan(ancientDeficit.defender);
  });

  test("preserves upgrade orders during executeMilitaryGroups and recalls obsolete field units to cities", () => {
    const state = makeModState(405);
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("gunpowder");
    p1.knownTechs.add("invention");
    p1.gold = 300;

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    // Place an unfortified Warrior inside the city (would previously have its upgrade overwritten by fortify!)
    const inCityWarriorId = state.nextUnitId++;
    state.units.set(inCityWarriorId, {
      id: inCityWarriorId,
      ownerId: 1,
      type: "warriors",
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: UNIT_TYPES.warriors.moveRate,
      fortified: false,
      veteranLevel: 0,
      homeCityId: city.id,
      workerTask: null,
      fuelLeft: 0,
      transportId: null,
      cargoIds: [],
      standingOrder: null,
      actedThisTurn: false,
    });

    // Place a second Warrior on a passable land tile outside the city
    const landNeighbor = hexNeighbors(city, state.topology).find((n) => {
      const t = state.tiles[n.row * state.topology.width + n.col];
      return t && !TERRAINS[t.terrain].isWater && t.terrain !== "inaccessible";
    })!;
    const fieldWarriorId = state.nextUnitId++;
    state.units.set(fieldWarriorId, {
      id: fieldWarriorId,
      ownerId: 1,
      type: "warriors",
      col: landNeighbor.col,
      row: landNeighbor.row,
      hp: 10,
      movesLeft: UNIT_TYPES.warriors.moveRate,
      fortified: true,
      veteranLevel: 0,
      homeCityId: city.id,
      workerTask: null,
      fuelLeft: 0,
      transportId: null,
      cargoIds: [],
      standingOrder: null,
      actedThisTurn: false,
    });

    const view = buildPlayerView(state, 1);
    const agent = new StrategicAgent("Rome");
    const orders = agent.decideTurn(view, []);

    // 1. In-city warrior's upgrade order must NOT be overwritten by garrison fortify
    const inCityOrder = orders.units.find((u) => u.unitId === inCityWarriorId);
    expect(inCityOrder?.action?.kind).toBe("upgrade");

    // 2. Field warrior must be recalled back to the city to upgrade
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const gm = new UnitGroupManager();
    const recallDraft = new OrderDraft(view.turn);
    const landmasses = computeKnownLandmasses(view);
    const roles = new Map(ownCities.map((c) => [c.id, "core" as const]));
    gm.executeMilitaryGroups(
      recallDraft,
      view,
      landmasses,
      ownCities,
      roles,
      ownUnits,
      [],
      [],
      null,
      new Set(),
      new Set([inCityWarriorId]),
    );
    const recallOrder = recallDraft.toTurnOrders().units.find((u) => u.unitId === fieldWarriorId);
    expect(recallOrder?.path?.length).toBeGreaterThan(0);
    const dest = recallOrder!.path![recallOrder!.path!.length - 1]!;
    expect(dest.col).toBe(city.col);
    expect(dest.row).toBe(city.row);
  });
});
