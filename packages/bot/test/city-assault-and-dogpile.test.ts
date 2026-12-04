import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  type CityView,
  createGameState,
  execFoundCity,
  type GameEvent,
  OrderDraft,
  setDiplomaticRelation,
  type UnitView,
} from "@metis/engine";
import { hexDistance, hexNeighbors, hexSpiral, hexToIndex, SINGLE_MOVE, TERRAINS, UNIT_TYPES } from "@metis/shared";
import {
  type CityIntelEntry,
  computeMilitaryDeficit,
  createStrategicMemory,
  detectRunawayLeader,
  planCivilianAndAutomationUnits,
  planSmartDiplomacy,
  UnitGroupManager,
  updateMemoryFromEvents,
  updateWarPlan,
  type WarPlan,
} from "../src/index";
import { computeKnownLandmasses } from "../src/tactics";
import { pickWarObjective } from "../src/war-planner";

function makeBaseState(seed = 202) {
  const state = createGameState({ seed, hexRadius: 14, turnMode: "wego", maxTurns: 100 }, [
    { id: 1, name: "P1", isBot: true },
    { id: 2, name: "P2", isBot: true },
    { id: 3, name: "P3", isBot: true },
  ]);
  const events: GameEvent[] = [];
  for (const pid of [1, 2, 3]) {
    const s = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
    execFoundCity(state, pid, s.id, undefined, events);
  }
  return state;
}

describe("City Assault Coordinator & Anti-Pullback Commitment", () => {
  test("executes siege-first coordinated wave attacks against a defended city without pulling back", () => {
    const state = makeBaseState(211);
    setDiplomaticRelation(state, 1, 2, "war", 0);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const p1City = ownCities[0]!;

    // Find a passable land tile outside homeland defense radius (dist >= 6 from p1City) with >= 2 passable neighbors
    const candidates = hexSpiral(p1City, 10, state.topology).filter((h) => {
      if (hexDistance(p1City, h, state.topology) < 6) return false;
      const t = state.tiles[hexToIndex(h, state.topology)];
      if (!t || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) {
        return false;
      }
      const nbs = hexNeighbors(h, state.topology).filter((n) => {
        const nt = state.tiles[hexToIndex(n, state.topology)];
        return nt !== undefined && !TERRAINS[nt.terrain].isWater && !TERRAINS[nt.terrain].isImpassable;
      });
      return nbs.length >= 2;
    });
    const targetCoord = candidates[0]!;
    const targetNeighbors = hexNeighbors(targetCoord, state.topology).filter((h) => {
      const t = state.tiles[hexToIndex(h, state.topology)];
      return t !== undefined && !TERRAINS[t.terrain].isWater && !TERRAINS[t.terrain].isImpassable;
    });
    expect(targetNeighbors.length).toBeGreaterThanOrEqual(2);

    // Reveal the siege area in the view (as it would be with our assault force adjacent)
    const visTiles = view.tiles.map((t, idx) =>
      hexDistance(t, targetCoord, view.topology) <= 2
        ? { ...t, terrain: state.tiles[idx]!.terrain, visibility: "visible" as const }
        : t,
    );
    const siegeView = { ...view, tiles: visTiles };
    const siegeLandmasses = computeKnownLandmasses(siegeView);

    const enemyCity: CityView = {
      id: 901,
      name: "Target",
      ownerId: 2,
      col: targetCoord.col,
      row: targetCoord.row,
      size: 4,
      hasWalls: true,
    };
    const baseUnit = view.units.find((u) => u.ownerId === 1)!;
    const enemyDefender: UnitView = {
      ...baseUnit,
      id: 950,
      ownerId: 2,
      type: "phalanx",
      col: targetCoord.col,
      row: targetCoord.row,
      hp: UNIT_TYPES.phalanx.hitpoints,
      movesLeft: UNIT_TYPES.phalanx.moveRate * SINGLE_MOVE,
      fortified: true,
      veteranLevel: 0,
    };

    const assaultUnits: UnitView[] = [
      {
        ...baseUnit,
        id: 801,
        type: "catapult",
        col: targetNeighbors[0]!.col,
        row: targetNeighbors[0]!.row,
        hp: UNIT_TYPES.catapult.hitpoints,
        movesLeft: UNIT_TYPES.catapult.moveRate * SINGLE_MOVE,
        fortified: false,
      },
      {
        ...baseUnit,
        id: 802,
        type: "legion",
        col: targetNeighbors[0]!.col,
        row: targetNeighbors[0]!.row,
        hp: UNIT_TYPES.legion.hitpoints,
        movesLeft: UNIT_TYPES.legion.moveRate * SINGLE_MOVE,
        fortified: false,
      },
      {
        ...baseUnit,
        id: 803,
        type: "legion",
        col: targetNeighbors[1]!.col,
        row: targetNeighbors[1]!.row,
        hp: UNIT_TYPES.legion.hitpoints,
        movesLeft: UNIT_TYPES.legion.moveRate * SINGLE_MOVE,
        fortified: false,
      },
      {
        ...baseUnit,
        id: 804,
        type: "legion",
        col: targetNeighbors[1]!.col,
        row: targetNeighbors[1]!.row,
        hp: UNIT_TYPES.legion.hitpoints,
        movesLeft: UNIT_TYPES.legion.moveRate * SINGLE_MOVE,
        fortified: false,
      },
    ];

    // Keep one garrison defender in p1City so assault units aren't pulled for 0-defender emergency
    const garrison: UnitView = {
      ...baseUnit,
      id: 800,
      type: "phalanx",
      col: p1City.col,
      row: p1City.row,
      hp: UNIT_TYPES.phalanx.hitpoints,
      movesLeft: UNIT_TYPES.phalanx.moveRate * SINGLE_MOVE,
      fortified: true,
    };

    const warPlan: WarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive",
          phase: "active",
          startedTurn: 1,
          rallyCoord: targetNeighbors[0]!,
          objective: {
            targetCityId: enemyCity.id,
            targetPlayerId: 2,
            coord: targetCoord,
            priority: 30,
            requiresNaval: false,
          },
          requiresNaval: false,
          targetAssaultSize: 4,
          targetHasWalls: true,
        },
      ],
    };

    const mgr = new UnitGroupManager();
    const draft = new OrderDraft(siegeView.turn);
    mgr.executeMilitaryGroups(
      draft,
      siegeView,
      siegeLandmasses,
      ownCities,
      new Map([[p1City.id, "core"]]),
      [garrison, ...assaultUnits],
      [enemyDefender],
      [enemyCity],
      warPlan,
      new Set(),
    );

    const orders = draft.toTurnOrders().units;
    const catOrder = orders.find((o) => o.unitId === 801);
    const legionAttacks = orders.filter(
      (o) => (o.unitId === 802 || o.unitId === 803 || o.unitId === 804) && o.action?.kind === "attack",
    );

    // Catapult bombards the target city and Legions coordinate wave attacks instead of retreating/pillaging
    expect(catOrder?.action?.kind).toBe("bombard");
    expect(legionAttacks.length).toBeGreaterThanOrEqual(2);
    const assaultGroup = mgr.getGroups().find((g) => g.kind === "assault");
    expect(assaultGroup?.state).toBe("besieging");
  });

  test("pickWarObjective applies target-city stickiness to avoid mid-march flip-flopping", () => {
    const state = makeBaseState(212);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);

    const cityA: CityView = {
      id: 701,
      name: "CityA",
      ownerId: 2,
      col: p1City.col + 4,
      row: p1City.row,
      size: 3,
      hasWalls: false,
    };
    const cityB: CityView = {
      id: 702,
      name: "CityB",
      ownerId: 2,
      col: p1City.col + 3,
      row: p1City.row,
      size: 3,
      hasWalls: false,
    };

    // Without stickiness, closer CityB wins; with stickiness on CityA, CityA stays locked
    const freshPick = pickWarObjective(view, landmasses, ownCities, 2, [cityA, cityB], []);
    const stickyPick = pickWarObjective(view, landmasses, ownCities, 2, [cityA, cityB], [], cityA.id);
    expect(freshPick?.targetCityId).toBe(cityB.id);
    expect(stickyPick?.targetCityId).toBe(cityA.id);
  });
});

describe("Hybrid Recon (Diplomats/Spies & CityIntel)", () => {
  test("dispatches Diplomat to investigate_city on war target, caches intel, and scales assault/siege needs", () => {
    const state = makeBaseState(221);
    setDiplomaticRelation(state, 1, 2, "war", 0);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);
    const adj = hexNeighbors(p1City, view.topology).find((h) => {
      const t = view.tiles[hexToIndex(h, view.topology)];
      return (
        t?.terrain !== null &&
        t?.terrain !== undefined &&
        !TERRAINS[t.terrain].isWater &&
        !TERRAINS[t.terrain].isImpassable
      );
    })!;

    const targetCity: CityView = {
      id: 910,
      name: "WalledFort",
      ownerId: 2,
      col: adj.col,
      row: adj.row,
      size: 5,
      hasWalls: false,
    };
    const baseUnit = view.units.find((u) => u.ownerId === 1)!;
    const diplomat: UnitView = {
      ...baseUnit,
      id: 850,
      type: "diplomat",
      col: p1City.col,
      row: p1City.row,
      movesLeft: UNIT_TYPES.diplomat.moveRate * SINGLE_MOVE,
    };

    const warPlan: WarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive",
          phase: "mobilize",
          startedTurn: 1,
          rallyCoord: p1City,
          objective: {
            targetCityId: targetCity.id,
            targetPlayerId: 2,
            coord: adj,
            priority: 25,
            requiresNaval: false,
          },
          requiresNaval: false,
          targetAssaultSize: 4,
        },
      ],
    };

    const viewWithTarget = {
      ...view,
      cities: [...view.cities, targetCity],
      units: [...view.units, diplomat],
    };

    const draft = new OrderDraft(view.turn);
    planCivilianAndAutomationUnits(
      draft,
      viewWithTarget,
      ownCities,
      [diplomat],
      [],
      new Set(),
      new Set(),
      undefined,
      true,
      landmasses,
      false,
      undefined,
      warPlan,
      new Map(),
    );

    const dipOrder = draft.toTurnOrders().units.find((o) => o.unitId === diplomat.id);
    expect(dipOrder?.action).toEqual({
      kind: "diplomat_action",
      action: "investigate_city",
      targetCityId: targetCity.id,
    });

    // Now feed a city_investigated event with City Walls + 4 defenders into StrategicMemory
    const memory = createStrategicMemory();
    const invEvent: GameEvent = {
      type: "city_investigated",
      viewerId: 1,
      report: {
        cityId: targetCity.id,
        name: targetCity.name,
        ownerId: 2,
        col: targetCity.col,
        row: targetCity.row,
        size: 5,
        foodStock: 10,
        shieldStock: 10,
        production: { kind: "unit", id: "phalanx" },
        buildings: ["city_walls", "barracks"],
        garrisonCount: 4,
        summary: ownCities[0]!.ownDetails!.summary,
      },
    };
    updateMemoryFromEvents(memory, view, [invEvent]);

    const cached = memory.cityIntel.get(targetCity.id);
    expect(cached).toBeDefined();
    expect(cached?.source).toBe("investigate");
    expect(cached?.hasWalls).toBe(true);
    expect(cached?.garrisonCount).toBe(4);

    // Walls + 4 defenders should scale assault size & add extra siege demand
    const intelMap = new Map<number, CityIntelEntry>([[targetCity.id, cached!]]);
    const updatedPlan = updateWarPlan(
      warPlan,
      viewWithTarget,
      landmasses,
      ownCities,
      view.units.filter((u) => u.ownerId === 1),
      [
        {
          playerId: 2,
          relation: "war",
          turnsLeft: 0,
          attitudeScore: -10,
          attitudeTier: "furious",
          theirScore: 50,
          powerRatio: 1.1,
          nearestDist: 2,
          sameLandmass: true,
          visibleCities: [targetCity],
          visibleMilitary: 4,
        },
      ],
      null,
      "conquest",
      null,
      undefined,
      intelMap,
    );
    expect(updatedPlan?.fronts[0]?.targetHasWalls).toBe(true);
    expect(updatedPlan?.fronts[0]?.targetAssaultSize).toBeGreaterThanOrEqual(9);

    const deficitNoWalls = computeMilitaryDeficit(
      ownCities,
      new Map([[p1City.id, "core"]]),
      [],
      warPlan,
      false,
      new Set(["mathematics"]),
    );
    const deficitWithWalls = computeMilitaryDeficit(
      ownCities,
      new Map([[p1City.id, "core"]]),
      [],
      updatedPlan,
      false,
      new Set(["mathematics"]),
    );
    expect(deficitWithWalls.desiredSiege!).toBeGreaterThan(deficitNoWalls.desiredSiege!);
  });
});

describe("Early Military Snowball Detection & Coalition Dogpiling", () => {
  test("detects Turn-20 military conqueror and enables weaker civs to mobilize & dogpile", () => {
    const state = makeBaseState(231);
    state.turn = 20;
    const baseView = buildPlayerView(state, 1);
    const ownCities = baseView.cities.filter((c) => c.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(baseView);

    const view = {
      ...baseView,
      turn: 20,
      self: { ...baseView.self, score: 80 },
      players: baseView.players.map((p) =>
        p.id === 2 ? { ...p, score: 105 } : p.id === 3 ? { ...p, score: 75 } : { ...p, score: 80 },
      ),
    };

    // Player 2 captured 2 cities recently -> detected as military snowballer at Turn 20
    const recentConquests = new Map<number, number[]>([[2, [14, 18]]]);
    const snowballId = detectRunawayLeader(view, recentConquests);
    expect(snowballId).toBe(2);

    // Player 1 is weaker solo (powerRatio 0.65), but Player 3 is already at war with Player 2 -> coalition dogpile!
    const knownActiveWars = new Set<string>(["2:3"]);
    const p2City: CityView = {
      id: 920,
      name: "ConquerorCap",
      ownerId: 2,
      col: p1City.col + 3,
      row: p1City.row,
      size: 4,
      hasWalls: false,
    };
    const neighbors = [
      {
        playerId: 2,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: -5,
        attitudeTier: "annoyed" as const,
        theirScore: 105,
        powerRatio: 0.65,
        nearestDist: 3,
        sameLandmass: true,
        visibleCities: [p2City],
        visibleMilitary: 3,
      },
      {
        playerId: 3,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: 2,
        attitudeTier: "pleased" as const,
        theirScore: 75,
        powerRatio: 1.05,
        nearestDist: 6,
        sameLandmass: true,
        visibleCities: [],
        visibleMilitary: 2,
      },
    ];

    const own3Cities: CityView[] = [p1City, { ...p1City, id: 102, name: "P1-B" }, { ...p1City, id: 103, name: "P1-C" }];
    const baseUnit = view.units.find((u) => u.ownerId === 1 && UNIT_TYPES[u.type].attack > 0)!;
    const milUnits: UnitView[] = Array.from({ length: 5 }, (_, i) => ({ ...baseUnit, id: 700 + i }));

    const plan = updateWarPlan(
      null,
      { ...view, cities: [...own3Cities, p2City] },
      landmasses,
      own3Cities,
      milUnits,
      neighbors,
      null,
      "conquest",
      snowballId,
      undefined,
      undefined,
      knownActiveWars,
    );
    expect(plan?.fronts[0]?.targetPlayerId).toBe(2);
    expect(plan?.fronts[0]?.phase).toBe("mobilize");

    // In diplomacy, Player 1 immediately dogpiles Player 2 (already at war with Player 3) even before full rally
    const draft = new OrderDraft(20);
    const diploView = {
      ...view,
      diplomacy: view.diplomacy.map((d) => ({ ...d, state: "peace" as const, turnsLeft: 0 })),
    };
    planSmartDiplomacy(
      draft,
      diploView,
      own3Cities,
      milUnits,
      [p2City],
      [],
      neighbors,
      plan,
      new Set(), // Not yet rallied, but P2 is already fighting P3!
      null,
      "conquest",
      createStrategicMemory(),
      snowballId,
      undefined,
      knownActiveWars,
    );

    const declaredWars = draft.toTurnOrders().diplomacy?.declareWars ?? [];
    expect(declaredWars.includes(2)).toBe(true);
  });
});
