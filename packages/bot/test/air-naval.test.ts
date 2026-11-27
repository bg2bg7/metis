import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  execFoundCity,
  OrderDraft,
  type CityView,
  type GameEvent,
  type PlayerView,
  type UnitView,
} from "@metis/engine";
import {
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";
import {
  findAirBase,
  pickDeficitMilitaryRole,
  selectAirMission,
  UnitGroupManager,
  type WarPlan,
} from "../src/index";
import {
  classifySeaFleet,
  computeKnownLandmasses,
  pickLandingBeach,
  pickNavalPickupCity,
  planNavalOperations,
} from "../src/tactics";

function gameWithCities(seed: number, script: "archipelago" | "pangaea" = "archipelago") {
  const state = createGameState(
    {
      seed,
      width: 32,
      height: 22,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 100,
      mapGen: { script },
    },
    [
      { id: 1, name: "P1", isBot: true },
      { id: 2, name: "P2", isBot: true },
    ],
  );
  const events: GameEvent[] = [];
  for (const pid of [1, 2]) {
    const s = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
    execFoundCity(state, pid, s.id, undefined, events);
  }
  for (const pid of [1, 2]) state.players.get(pid)!.vision.levels.fill(2);
  return state;
}

function makeUnit(
  base: UnitView,
  id: number,
  type: UnitView["type"],
  col: number,
  row: number,
  overrides: Partial<UnitView> = {},
): UnitView {
  return {
    ...base,
    id,
    type,
    col,
    row,
    hp: UNIT_TYPES[type].hitpoints,
    movesLeft: UNIT_TYPES[type].moveRate,
    transportId: null,
    cargoIds: [],
    workerTask: null,
    ...overrides,
  };
}

function waterNeighbor(view: PlayerView, land: { col: number; row: number }) {
  return hexNeighbors(land, view.topology).find((n) => {
    const t = view.tiles[hexToIndex(n, view.topology)];
    return t?.terrain !== undefined && TERRAINS[t.terrain].isWater;
  });
}

describe("Naval fleets and air wings", () => {
  test("classifySeaFleet puts every ship in exactly one bucket", () => {
    const state = gameWithCities(201);
    const view = buildPlayerView(state, 1);
    const base = view.units.find((u) => u.ownerId === 1)!;
    const ships = [
      makeUnit(base, 1, "transport", 0, 0),
      makeUnit(base, 2, "carrier", 0, 0),
      makeUnit(base, 3, "submarine", 0, 0),
      makeUnit(base, 4, "battleship", 0, 0),
    ];
    const fleet = classifySeaFleet(ships);
    const buckets = [
      fleet.troopTransports.map((u) => u.id),
      fleet.carriers.map((u) => u.id),
      fleet.missileSubs.map((u) => u.id),
      fleet.escorts.map((u) => u.id),
    ];
    expect(buckets[0]).toEqual([1]);
    expect(buckets[1]).toEqual([2]);
    expect(buckets[2]).toEqual([3]);
    expect(buckets[3]).toEqual([4]);
    expect(new Set(buckets.flat()).size).toBe(buckets.flat().length);
  });

  test("landing beach and pickup city are deterministic and geographically valid", () => {
    const state = gameWithCities(202);
    const view = buildPlayerView(state, 1);
    const base = view.units.find((u) => u.ownerId === 1)!;
    const ship = makeUnit(base, 50, "carrier", 0, 0);

    const coastalLand = view.tiles.find((t) => {
      if (!t.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) return false;
      return waterNeighbor(view, t) !== undefined;
    })!;
    const objective = { col: coastalLand.col, row: coastalLand.row };
    const beachA = pickLandingBeach(view, ship, objective, [], []);
    const beachB = pickLandingBeach(view, ship, objective, [], []);
    expect(beachA).not.toBeNull();
    expect(beachB).toEqual(beachA);
    expect(TERRAINS[view.tiles[hexToIndex(beachA!.water, view.topology)]!.terrain!].isWater).toBe(true);
    expect(hexDistance(beachA!.water, beachA!.land, view.topology)).toBe(1);

    const city: CityView = { id: 77, name: "Port", ownerId: 1, col: coastalLand.col, row: coastalLand.row, size: 4 };
    const pickupA = pickNavalPickupCity(view, [city], objective);
    const pickupB = pickNavalPickupCity(view, [city], objective);
    expect(pickupA?.id).toBe(77);
    expect(pickupB?.id).toBe(77);
  });

  test("deficit asks for carriers and aircraft once flight techs and a war front exist", () => {
    const gm = new UnitGroupManager();
    const cities: CityView[] = Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      name: `C${i + 1}`,
      ownerId: 1,
      col: i * 3,
      row: 4,
      size: 4,
    }));
    const roles = new Map(cities.map((c) => [c.id, "core" as const]));
    const plan: WarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive",
          phase: "active",
          startedTurn: 10,
          rallyCoord: { col: 0, row: 4 },
          objective: { targetCityId: 9, targetPlayerId: 2, coord: { col: 15, row: 4 }, priority: 20, requiresNaval: true },
          requiresNaval: true,
          targetAssaultSize: 6,
        },
      ],
    };
    const deficit = gm.computeMilitaryDeficit(
      cities,
      roles,
      [],
      plan,
      true,
      new Set(["flight", "advanced_flight"]),
    );
    expect(deficit.carrier).toBeGreaterThan(0);
    expect(deficit.air_fighter).toBeGreaterThan(0);
    expect(deficit.air_bomber).toBeGreaterThan(0);
    expect(
      pickDeficitMilitaryRole(
        { ...deficit, transport: 0, naval_escort: 0, carrier: 1 },
        "naval_hub",
      ),
    ).toBe("carrier");
  });

  test("air missions bombard cities, return on fumes, and never strike out of range", () => {
    const state = gameWithCities(203);
    const view = buildPlayerView(state, 1);
    const base = view.units.find((u) => u.ownerId === 1)!;
    const city = view.cities.find((c) => c.ownerId === 1)!;
    const adj = hexNeighbors(city, view.topology).find((h) => {
      const t = view.tiles[hexToIndex(h, view.topology)];
      return t?.terrain !== undefined && !TERRAINS[t.terrain].isImpassable;
    })!;
    const enemyCity: CityView = { id: 80, name: "Target", ownerId: 2, col: adj.col, row: adj.row, size: 5 };

    const bomber = makeUnit(base, 60, "bomber", city.col, city.row, { fuelLeft: 4 });
    const bomberMission = selectAirMission(
      { ...view, cities: [...view.cities, enemyCity] },
      bomber,
      { coord: { col: city.col, row: city.row }, cityId: city.id, carrierId: null },
      [],
      [enemyCity],
      null,
    );
    expect(bomberMission.kind).toBe("bombard");
    expect(bomberMission.target).toEqual({ col: adj.col, row: adj.row });

    const farTile = hexSpiral(city, 3, view.topology).find((h) => {
      if (hexDistance(h, city, view.topology) === 0) return false;
      const t = view.tiles[hexToIndex(h, view.topology)];
      return t?.terrain !== undefined && !TERRAINS[t.terrain].isImpassable;
    })!;
    const fighter = makeUnit(base, 61, "fighter", farTile.col, farTile.row, { fuelLeft: 1, movesLeft: 3 });
    const returnMission = selectAirMission(
      view,
      fighter,
      { coord: { col: city.col, row: city.row }, cityId: city.id, carrierId: null },
      [],
      [],
      null,
    );
    expect(returnMission.kind).toBe("return");

    const farEnemy = makeUnit(base, 62, "warriors", (farTile.col + 6) % 32, farTile.row, { ownerId: 2 });
    const outOfRange = makeUnit(base, 63, "fighter", farTile.col, farTile.row, { fuelLeft: 5, movesLeft: 2 });
    const noStrike = selectAirMission(
      view,
      outOfRange,
      { coord: { col: city.col, row: city.row }, cityId: city.id, carrierId: null },
      [farEnemy],
      [],
      null,
    );
    expect(noStrike.kind).not.toBe("attack");
    expect(noStrike.kind).not.toBe("bombard");

    // Carrier-based air units resolve their base through the carrier stack.
    const carrier = makeUnit(base, 64, "carrier", farTile.col, farTile.row);
    expect(findAirBase(view, { ...bomber, transportId: carrier.id }, view.cities, [...view.units, carrier], null)).toEqual({
      coord: { col: farTile.col, row: farTile.row },
      cityId: null,
      carrierId: carrier.id,
    });
  });

  test("only troop transports load and unload; carriers and submarines never do", () => {
    const state = gameWithCities(204);
    const view = buildPlayerView(state, 1);
    const base = view.units.find((u) => u.ownerId === 1)!;
    const landmasses = computeKnownLandmasses(view);
    const ownLandIds = new Set(
      view.cities
        .filter((c) => c.ownerId === 1)
        .map((c) => landmasses[hexToIndex(c, view.topology)] ?? 0)
        .filter((id) => id > 0),
    );
    const remoteLand = view.tiles.find((t) => {
      if (!t.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) return false;
      const lm = landmasses[hexToIndex(t, view.topology)] ?? 0;
      return lm > 0 && !ownLandIds.has(lm) && waterNeighbor(view, t) !== undefined;
    })!;
    const water = waterNeighbor(view, remoteLand)!;

    const carrier = makeUnit(base, 501, "carrier", water.col, water.row);
    const submarine = makeUnit(base, 502, "submarine", water.col, water.row);
    const transport = makeUnit(base, 503, "transport", water.col, water.row, { cargoIds: [504] });
    const cargo = makeUnit(base, 504, "legion", water.col, water.row, { transportId: 503 });
    const augmented: PlayerView = {
      ...view,
      units: [...view.units, carrier, submarine, transport, cargo],
    };
    const plan: WarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive",
          phase: "active",
          startedTurn: 10,
          rallyCoord: { col: remoteLand.col, row: remoteLand.row },
          objective: {
            targetCityId: 90,
            targetPlayerId: 2,
            coord: { col: remoteLand.col, row: remoteLand.row },
            priority: 20,
            requiresNaval: true,
          },
          requiresNaval: true,
          targetAssaultSize: 4,
        },
      ],
    };

    const draft = new OrderDraft(view.turn);
    planNavalOperations(
      draft,
      augmented,
      landmasses,
      view.cities.filter((c) => c.ownerId === 1),
      augmented.units.filter((u) => u.ownerId === 1),
      [],
      [],
      plan,
    );

    const orders = draft.toTurnOrders().units;
    const cargoOrder = orders.find((o) => o.unitId === 504);
    expect(cargoOrder?.action?.kind).toBe("unload");
    for (const o of orders) {
      if (o.action?.kind === "load" || o.action?.kind === "unload") {
        expect(o.unitId).not.toBe(501);
        expect(o.unitId).not.toBe(502);
        if (o.action.kind === "load") {
          expect(o.action.transportId).not.toBe(501);
          expect(o.action.transportId).not.toBe(502);
        }
      }
    }
  });
});
