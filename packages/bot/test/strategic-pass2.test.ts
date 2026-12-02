import { describe, expect, test } from "bun:test";
import {
  assignCityWorkers,
  buildPlayerView,
  createGameState,
  execFoundCity,
  type GameEvent,
  OrderDraft,
  recomputePlayerVision,
  setDiplomaticRelation,
} from "@metis/engine";
import {
  chooseCityGovernorFocus,
  chooseCityProductionDynamic,
  hasOpenCitySiteDynamic,
  pickDeficitMilitaryRole,
  planDynamicTaxRates,
  planHomeCityRebalancing,
  planSurplusDefenderRecycling,
  runLeaderBenchmark,
  StrategicAgent,
  scoreBuildingForCity,
  scoreCitySiteDynamic,
  scoreGovernmentForEmpire,
  scoreTech,
  UnitGroupManager,
  updateWarPlan,
  type ValuationContext,
} from "../src/index";
import {
  computeKnownLandmasses,
  estimateViewCombatWinProb,
  planNavalOperations,
  planSiegeBombardments,
  selectViewBestDefender,
  slicePathByMoveBudget,
} from "../src/tactics";

describe("Milestone 13 — Strategic AI Pass 2 (Multi-Front, Naval Deficit & Leader Benchmark)", () => {
  test("multi-front WarPlanner prioritizes the war opponent threatening our cities closest", () => {
    const state = createGameState(
      { seed: 131, width: 28, height: 18, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "FarEnemy", isBot: true },
        { id: 3, name: "NearEnemy", isBot: true },
      ],
    );
    const events: GameEvent[] = [];
    for (const pid of [1, 2, 3]) {
      const s = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
      execFoundCity(state, pid, s.id, undefined, events);
    }
    setDiplomaticRelation(state, 1, 2, "war", 0);
    setDiplomaticRelation(state, 1, 3, "war", 0);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);

    // Place synthetic visible enemy cities & an immediate threat unit from Player 3 right next to P1's city
    const farCity = { id: 902, name: "Far", ownerId: 2, col: (p1City.col + 12) % 28, row: p1City.row, size: 3 };
    const nearCity = { id: 903, name: "Near", ownerId: 3, col: (p1City.col + 5) % 28, row: p1City.row, size: 3 };
    const threatUnit = {
      ...ownUnits[0]!,
      id: 999,
      ownerId: 3,
      type: "warriors" as const,
      col: (p1City.col + 2) % 28,
      row: p1City.row,
    };
    const augmentedView = {
      ...view,
      cities: [...view.cities, farCity, nearCity],
      units: [...view.units, threatUnit],
    };

    const neighbors = [
      {
        playerId: 2,
        relation: "war",
        turnsLeft: 0,
        attitudeScore: -6,
        attitudeTier: "annoyed" as const,
        theirScore: 40,
        powerRatio: 1.0,
        nearestDist: 12,
        sameLandmass: true,
        visibleCities: [farCity],
        visibleMilitary: 1,
      },
      {
        playerId: 3,
        relation: "war",
        turnsLeft: 0,
        attitudeScore: -6,
        attitudeTier: "annoyed" as const,
        theirScore: 40,
        powerRatio: 1.0,
        nearestDist: 2,
        sameLandmass: true,
        visibleCities: [nearCity],
        visibleMilitary: 2,
      },
    ];

    const plan = updateWarPlan(null, augmentedView, landmasses, ownCities, ownUnits, neighbors);
    expect(plan).not.toBeNull();
    expect(plan!.fronts[0]!.targetPlayerId).toBe(3);
  });

  test("UnitGroupManager scales naval transport and escort deficits when remote targets exist", () => {
    const gm = new UnitGroupManager();
    const dummyCities = Array.from({ length: 4 }, (_, i) => ({
      id: i + 1,
      name: `C${i + 1}`,
      ownerId: 1,
      col: i * 3,
      row: 4,
      size: 4,
    }));
    const roles = new Map<number, "core" | "naval_hub">([
      [1, "core"],
      [2, "naval_hub"],
      [3, "core"],
      [4, "core"],
    ]);

    const peaceRemote = gm.computeMilitaryDeficit(dummyCities, roles, [], null, true, new Set());
    expect(peaceRemote.transport).toBe(2);
    expect(peaceRemote.naval_escort).toBe(1);

    const warNaval = gm.computeMilitaryDeficit(
      dummyCities,
      roles,
      [],
      {
        fronts: [
          {
            targetPlayerId: 2,
            role: "offensive",
            phase: "active",
            startedTurn: 20,
            rallyCoord: { col: 0, row: 4 },
            objective: {
              targetCityId: 9,
              targetPlayerId: 2,
              coord: { col: 15, row: 4 },
              priority: 20,
              requiresNaval: true,
            },
            requiresNaval: true,
            targetAssaultSize: 6,
          },
        ],
      },
      true,
      new Set(),
    );
    expect(warNaval.transport).toBe(3);
    expect(warNaval.naval_escort).toBe(2);
  });

  test("runLeaderBenchmark executes deterministically across contrasting leaders on Continents", async () => {
    const rows = await runLeaderBenchmark({
      seeds: [11],
      turns: 20,
      leaders: ["alexander", "gandhi", "ramesses_ii", "elizabeth"],
      mapGen: { script: "continents" },
    });
    expect(rows.length).toBe(4);
    for (const r of rows) {
      expect(r.games).toBe(1);
      expect(r.avgScore).toBeGreaterThan(0);
    }
  });

  test("happiness valuation & luxury rate respond to Auto-Governor forced Entertainers without oscillating", () => {
    const state = createGameState(
      { seed: 77, width: 28, height: 18, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    const events: GameEvent[] = [];
    const s = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, s.id, undefined, events);
    const player = state.players.get(1)!;
    player.government = "republic";
    player.taxRate = 20;
    player.luxuryRate = 0;
    player.scienceRate = 80;
    player.knownTechs.add("ceremonial_burial");
    player.knownTechs.add("mysticism");
    player.knownTechs.add("the_republic");

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.size = 7;
    assignCityWorkers(state, city);

    // Auto-Governor should have converted workers to Entertainers to prevent disorder
    expect(city.specialists.entertainer).toBeGreaterThanOrEqual(1);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const cityView = ownCities[0]!;
    expect(cityView.ownDetails!.summary.inDisorder).toBe(false);
    expect(cityView.ownDetails!.specialists.entertainer).toBeGreaterThanOrEqual(1);

    // 1. Building valuation should strongly value Temple when forced Entertainers are active
    const ctx: ValuationContext = {
      posture: "develop",
      warIntensity: 0,
      hasRemoteOverseasTargets: false,
      expansionNeeded: false,
      knownTechs: player.knownTechs,
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
    };
    const templeScore = scoreBuildingForCity("temple", view, cityView, ownCities, "core", ctx, true, new Set());
    expect(templeScore).toBeGreaterThan(15);

    // 2. Luxury rate planner should raise luxury rate above 0% even though inDisorder is false
    const draft = new OrderDraft(view.turn);
    planDynamicTaxRates(draft, view, ownCities);
    const orders = draft.toTurnOrders();
    expect(orders.empire?.taxRates?.luxury).toBeGreaterThanOrEqual(10);

    // 3. Growing mid-size core city (size 7 < 10) should NOT be forced into "celebrate" focus
    const viewWithLux = {
      ...view,
      self: { ...view.self, luxuryRate: 20, scienceRate: 60 },
    };
    expect(chooseCityGovernorFocus(viewWithLux, cityView, "core", "develop")).toBe("balanced");
  });

  test("StrategicAgent keeps warriors for Homeland Defense rather than sending all combat units on auto_explore", () => {
    const state = createGameState(
      { seed: 88, width: 32, height: 22, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    const events: GameEvent[] = [];
    const settlers = [...state.units.values()].filter((u) => u.ownerId === 1 && u.type === "settlers");
    execFoundCity(state, 1, settlers[0]!.id, undefined, events);
    const view = buildPlayerView(state, 1);

    const agent = new StrategicAgent("P1");
    const orders = agent.decideTurn(view, []);
    const warriorIds = new Set(view.units.filter((u) => u.ownerId === 1 && u.type === "warriors").map((u) => u.id));
    const warriorAutoExplore = orders.units.filter(
      (o) => warriorIds.has(o.unitId) && o.action?.kind === "auto_explore",
    );
    // With 1 city and 2 starting warriors, combat units should stay for garrison/defense instead of auto_explore
    expect(warriorAutoExplore.length).toBe(0);
  });

  test("UnitGroupManager routes retreating wounded units around enemy Zone of Control (ZoC)", () => {
    const state = createGameState(
      { seed: 91, width: 20, height: 14, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    // Flatten tiles to grassland for clean deterministic ZoC pathing
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
    }
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    for (const u of p1Units) state.units.delete(u.id);
    const p2Units = [...state.units.values()].filter((u) => u.ownerId === 2);
    for (const u of p2Units) state.units.delete(u.id);

    // Place P1 capital at (5, 7), wounded warrior at (9, 7), and hostile barbarian at (7, 7) directly between them
    const settlerId = state.nextUnitId++;
    state.units.set(settlerId, {
      id: settlerId,
      type: "settlers",
      ownerId: 1,
      col: 5,
      row: 7,
      hp: 20,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    execFoundCity(state, 1, settlerId, undefined, []);

    const woundedId = state.nextUnitId++;
    state.units.set(woundedId, {
      id: woundedId,
      type: "warriors",
      ownerId: 1,
      col: 9,
      row: 7,
      hp: 3, // < 45% of 10 HP -> must retreat to capital
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    const enemyId = state.nextUnitId++;
    state.units.set(enemyId, {
      id: enemyId,
      type: "legion",
      ownerId: 2,
      col: 7,
      row: 7,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    setDiplomaticRelation(state, 1, 2, "war", 0);

    // Reveal the corridor so P1 sees the enemy Legion
    const p1 = state.players.get(1)!;
    p1.vision.levels.fill(2);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const enemyUnits = view.units.filter((u) => u.ownerId === 2);
    const landmasses = computeKnownLandmasses(view);

    const gm = new UnitGroupManager();
    const draft = new OrderDraft(view.turn);
    gm.executeMilitaryGroups(
      draft,
      view,
      landmasses,
      ownCities,
      new Map([[ownCities[0]!.id, "core"]]),
      ownUnits,
      enemyUnits,
      [],
      null,
      new Set(),
    );
    const order = draft.toTurnOrders().units.find((o) => o.unitId === woundedId);
    expect(order?.path?.length).toBeGreaterThan(0);
    const firstStep = order!.path![0]!;
    // First step must NOT enter enemy ZoC (distance 1 from enemy at 7,7)
    const distToEnemy = Math.max(Math.abs(firstStep.col - 7), Math.abs(firstStep.row - 7));
    expect(distToEnemy).toBeGreaterThan(1);
  });

  test("UnitGroupManager bombards adjacent enemies with idle catapults and stations ZoC outposts", () => {
    const state = createGameState(
      {
        seed: 139,
        width: 20,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
    }
    const events: GameEvent[] = [];
    const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    s1.col = 4;
    s1.row = 4;
    execFoundCity(state, 1, s1.id, "Front", events);

    // Put an idle catapult adjacent to an enemy warrior at (6, 4)
    const catId = state.nextUnitId++;
    state.units.set(catId, {
      id: catId,
      type: "catapult",
      ownerId: 1,
      col: 5,
      row: 4,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });
    const enemyId = state.nextUnitId++;
    state.units.set(enemyId, {
      id: enemyId,
      type: "warriors",
      ownerId: 2,
      col: 6,
      row: 4,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });
    setDiplomaticRelation(state, 1, 2, "war");
    recomputePlayerVision(state, 1);

    const view = buildPlayerView(state, 1);
    const landmasses = computeKnownLandmasses(view);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const enemyUnits = view.units.filter((u) => u.ownerId === 2);
    const enemyCities = view.cities.filter((c) => c.ownerId === 2);

    const mgr = new UnitGroupManager();
    const draft = new OrderDraft(1);
    mgr.executeMilitaryGroups(
      draft,
      view,
      landmasses,
      ownCities,
      new Map([[ownCities[0]!.id, "frontier"]]),
      ownUnits,
      enemyUnits,
      enemyCities,
      null,
      new Set(),
    );

    const catOrder = draft.toTurnOrders().units.find((o) => o.unitId === catId);
    expect(catOrder?.action?.kind).toBe("bombard");
  });

  test("planHomeCityRebalancing re-homes units from over-encumbered cities to cities with free upkeep slots", () => {
    const state = createGameState(
      {
        seed: 140,
        width: 20,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
    }
    const events: GameEvent[] = [];
    const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    s1.col = 4;
    s1.row = 4;
    execFoundCity(state, 1, s1.id, "CityA", events);
    const cityA = [...state.cities.values()].find((c) => c.ownerId === 1)!;

    const s2Id = state.nextUnitId++;
    state.units.set(s2Id, {
      id: s2Id,
      type: "settlers",
      ownerId: 1,
      col: 9,
      row: 4,
      hp: 20,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      fuelLeft: undefined,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      isCampGarrison: false,
      workerTask: null,
      standingOrder: null,
    });
    execFoundCity(state, 1, s2Id, "CityB", events);
    const cityB = [...state.cities.values()].find((c) => c.ownerId === 1 && c.id !== cityA.id)!;

    // Home 5 warriors to CityA (over Despotism's 3 freeUnits), with one standing in CityB
    let targetUnitId = -1;
    for (let i = 0; i < 5; i++) {
      const uid = state.nextUnitId++;
      if (i === 4) targetUnitId = uid;
      state.units.set(uid, {
        id: uid,
        type: "warriors",
        ownerId: 1,
        col: i === 4 ? cityB.col : cityA.col,
        row: i === 4 ? cityB.row : cityA.row,
        hp: 10,
        movesLeft: 3,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: false,
        homeCityId: cityA.id,
        fuelLeft: undefined,
        transportId: null,
        cargoIds: [],
        paradroppedThisTurn: false,
        isCampGarrison: false,
        workerTask: null,
        standingOrder: null,
      });
    }
    recomputePlayerVision(state, 1);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const draft = new OrderDraft(1);
    const ordered = new Set<number>();

    planHomeCityRebalancing(draft, view, ownCities, ownUnits, ordered);
    const rehomeOrder = draft.toTurnOrders().units.find((o) => o.unitId === targetUnitId);
    expect(rehomeOrder?.action?.kind).toBe("set_home_city");
  });

  test("pickDeficitMilitaryRole selects raiders proportionally instead of starving them behind attackers", () => {
    // 1 attacker deficit out of 4 desired (25%), 2 raider deficit out of 3 desired (67%) -> picks raider
    const role = pickDeficitMilitaryRole(
      {
        defender: 0,
        attacker: 1,
        siege: 0,
        raider: 2,
        transport: 0,
        carrier: 0,
        naval_escort: 0,
        air_fighter: 0,
        air_bomber: 0,
        desiredAttacker: 4,
        desiredRaider: 3,
        desiredSiege: 3,
      },
      "core",
    );
    expect(role).toBe("raider");
  });

  test("scoreGovernmentForEmpire organically favors Communism for wide wartime empires and Democracy/Federation for compact peaceful empires", () => {
    const state = createGameState(
      {
        seed: 141,
        width: 36,
        height: 24,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
    }
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("trade");
    p1.knownTechs.add("the_republic");
    p1.knownTechs.add("communism");
    p1.knownTechs.add("democracy");
    p1.knownTechs.add("economics");
    p1.knownTechs.add("theology");

    // Create 12 spread-out cities with 1-gold buildings and 45 military units
    state.cities.clear();
    state.units.clear();
    for (let i = 0; i < 12; i++) {
      const cid = state.nextCityId++;
      state.cities.set(cid, {
        id: cid,
        name: `C${i}`,
        ownerId: 1,
        col: (i * 3) % 36,
        row: 4 + (i % 3) * 6,
        size: 6,
        foodStock: 0,
        shieldStock: 0,
        production: { kind: "unit", id: "riflemen" },
        buildQueue: [],
        buildings: new Set(
          i === 0
            ? ["palace", "temple", "library", "marketplace", "courthouse", "cathedral"]
            : ["temple", "library", "marketplace", "courthouse", "cathedral"],
        ),
        workedTileIndices: [0],
        manualWorkers: false,
        governorFocus: "balanced",
        specialists: { entertainer: 0, taxman: 0, scientist: 0 },
        disorderTurns: 0,
        celebrating: false,
        inDisorder: false,
        boughtThisTurn: false,
        culture: 0,
        cultureTargetTileIdx: null,
        tradeRoutes: [],
      });
    }
    for (let i = 0; i < 45; i++) {
      const uid = state.nextUnitId++;
      state.units.set(uid, {
        id: uid,
        type: "riflemen",
        ownerId: 1,
        col: 0,
        row: 4,
        hp: 20,
        movesLeft: 3,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: false,
        homeCityId: 1,
        fuelLeft: undefined,
        transportId: null,
        cargoIds: [],
        paradroppedThisTurn: false,
        isCampGarrison: false,
        workerTask: null,
        standingOrder: null,
      });
    }
    recomputePlayerVision(state, 1);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);

    // Wide wartime empire: Communism beats Democracy and Republic organically
    const commWar = scoreGovernmentForEmpire("communism", view, ownCities, ownUnits, 2, null);
    const demWar = scoreGovernmentForEmpire("democracy", view, ownCities, ownUnits, 2, null);
    const repWar = scoreGovernmentForEmpire("republic", view, ownCities, ownUnits, 2, null);
    expect(commWar).toBeGreaterThan(demWar);
    expect(commWar).toBeGreaterThan(repWar);

    // Compact peaceful empire (first 4 cities, 6 units): Democracy/Federation beat Communism
    const compactCities = ownCities.slice(0, 4);
    const compactUnits = ownUnits.slice(0, 6);
    const commPeace = scoreGovernmentForEmpire("communism", view, compactCities, compactUnits, 0, null);
    const demPeace = scoreGovernmentForEmpire("democracy", view, compactCities, compactUnits, 0, null);
    expect(demPeace).toBeGreaterThan(commPeace);
  });

  test("planSurplusDefenderRecycling disbands excess non-veteran defenders in safe core cities near unit cap", () => {
    const state = createGameState(
      {
        seed: 142,
        width: 20,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
    }
    const events: GameEvent[] = [];
    const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    s1.col = 5;
    s1.row = 5;
    execFoundCity(state, 1, s1.id, "CoreCap", events);
    const cap = [...state.cities.values()].find((c) => c.ownerId === 1)!;

    // Place 8 warriors inside CoreCap (over 85% of cap=8) — 1 should be recycled via disband
    for (let i = 0; i < 8; i++) {
      const uid = state.nextUnitId++;
      state.units.set(uid, {
        id: uid,
        type: "warriors",
        ownerId: 1,
        col: cap.col,
        row: cap.row,
        hp: 10,
        movesLeft: 3,
        veteranLevel: 0,
        fortified: true,
        actedThisTurn: false,
        homeCityId: cap.id,
        fuelLeft: undefined,
        transportId: null,
        cargoIds: [],
        paradroppedThisTurn: false,
        isCampGarrison: false,
        workerTask: null,
        standingOrder: null,
      });
    }
    recomputePlayerVision(state, 1);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const draft = new OrderDraft(1);
    const ordered = new Set<number>();

    planSurplusDefenderRecycling(draft, view, ownCities, new Map([[cap.id, "core"]]), ownUnits, [], ordered);

    const disbands = draft.toTurnOrders().units.filter((o) => o.action?.kind === "disband");
    expect(disbands.length).toBe(1);
  });

  test("tactical pass: road fragment path slicing, City Walls odds, stack best-defender, and Move+Bombard", () => {
    const state = createGameState(
      {
        seed: 707,
        width: 24,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    state.units.clear();
    state.cities.clear();
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
      t.extras.add("road");
      t.ownerId = null;
    }
    setDiplomaticRelation(state, 1, 2, "war", 0);

    // 1. P1 Rifleman on roaded grassland (moveRate=2 -> 6 fragments -> 6 road hexes in 1 turn)
    const rifleId = state.nextUnitId++;
    state.units.set(rifleId, {
      id: rifleId,
      type: "riflemen",
      ownerId: 1,
      col: 4,
      row: 6,
      hp: 20,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    // 2. P1 Catapult 2 hexes away from P2 Pikeman -> should Move+Bombard in 1 turn
    const catId = state.nextUnitId++;
    state.units.set(catId, {
      id: catId,
      type: "catapult",
      ownerId: 1,
      col: 8,
      row: 6,
      hp: 10,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    // 3. P2 stack at (10, 6): Worker + fortified Pikeman
    const p2WorkerId = state.nextUnitId++;
    state.units.set(p2WorkerId, {
      id: p2WorkerId,
      type: "workers",
      ownerId: 2,
      col: 10,
      row: 6,
      hp: 10,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    const p2PikeId = state.nextUnitId++;
    state.units.set(p2PikeId, {
      id: p2PikeId,
      type: "pikemen",
      ownerId: 2,
      col: 10,
      row: 6,
      hp: 10,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: true,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    recomputePlayerVision(state, 1);
    const view = buildPlayerView(state, 1);
    const rifle = view.units.find((u) => u.id === rifleId)!;
    const p2Pike = view.units.find((u) => u.id === p2PikeId)!;

    // Road fragment budget: 6-step road path fits completely in 1 turn (previously truncated to 2!)
    const sixStepRoad = [
      { col: 5, row: 6 },
      { col: 6, row: 6 },
      { col: 7, row: 6 },
      { col: 8, row: 6 },
      { col: 9, row: 6 },
      { col: 10, row: 6 },
    ];
    const sliced = slicePathByMoveBudget(view, rifle, sixStepRoad, 0);
    expect(sliced.steps.length).toBe(6);

    // Stack best-defender: must select fortified Pikeman, NOT the stacked Worker
    const enemyUnits = view.units.filter((u) => u.ownerId === 2);
    const bestDef = selectViewBestDefender(view, { col: 10, row: 6 }, rifle, enemyUnits);
    expect(bestDef?.id).toBe(p2PikeId);

    // City Walls combat odds: walled enemy city reduces win probability significantly
    const probNoWalls = estimateViewCombatWinProb(view, rifle, p2Pike);
    const walledView = {
      ...view,
      cities: [...view.cities, { id: 99, name: "Fort", ownerId: 2, col: 10, row: 6, size: 3, hasWalls: true }],
    };
    const probWalled = estimateViewCombatWinProb(walledView, rifle, p2Pike);
    expect(probWalled).toBeLessThan(probNoWalls - 0.15);

    // Move + Bombard: Catapult at (8, 6) moves adjacent to (10, 6) and bombards in the same turn
    const draft = new OrderDraft(1);
    const ordered = new Set<number>();
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const bombarded = planSiegeBombardments(draft, view, ownUnits, enemyUnits, [], ordered);
    expect(bombarded.size).toBe(1);
    const catOrder = draft.toTurnOrders().units.find((o) => o.unitId === catId);
    expect(catOrder?.action?.kind).toBe("bombard");
    expect((catOrder?.path?.length ?? 0) >= 1).toBe(true);

    // Bridge Building tech ROI scales with unbridged river tiles in our cities
    const bbState = createGameState(
      {
        seed: 708,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    const settler = [...bbState.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    for (const t of bbState.tiles) t.extras.delete("river");
    execFoundCity(bbState, 1, settler.id, "Riverdale", []);
    recomputePlayerVision(bbState, 1);
    const dryView = buildPlayerView(bbState, 1);
    const dryCities = dryView.cities.filter((c) => c.ownerId === 1);
    const dryUnits = dryView.units.filter((u) => u.ownerId === 1);
    const dryKnown = new Set(dryView.self.knownTechs);
    const baseCtx: ValuationContext = {
      posture: "develop",
      warIntensity: 0,
      hasRemoteOverseasTargets: false,
      expansionNeeded: false,
      knownTechs: dryKnown,
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
    };
    const scoreDry = scoreTech("bridge_building", dryView, dryKnown, dryCities, dryUnits, baseCtx);
    // Add unbridged rivers to workable tiles of P1's city
    for (const idx of dryCities[0]!.ownDetails!.workableTileIndices) {
      bbState.tiles[idx]!.extras.add("river");
      bbState.tiles[idx]!.extras.delete("road");
    }
    const wetView = buildPlayerView(bbState, 1);
    const scoreWet = scoreTech(
      "bridge_building",
      wetView,
      dryKnown,
      wetView.cities.filter((c) => c.ownerId === 1),
      wetView.units.filter((u) => u.ownerId === 1),
      baseCtx,
    );
    expect(scoreWet).toBeGreaterThan(scoreDry * 1.25);
  });

  test("late-game settling: tech-unlocked site scoring, full-map discovery, core-city Settler build, and overseas embarkation", () => {
    const state = createGameState(
      {
        seed: 709,
        width: 32,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    state.units.clear();
    state.cities.clear();
    // Create a main continent (cols 2..16) and a remote empty island (cols 22..28) separated by ocean
    for (const t of state.tiles) {
      t.extras.clear();
      t.ownerId = null;
      t.resource = null;
      if (t.col >= 2 && t.col <= 16 && t.row >= 2 && t.row <= 14) {
        t.terrain = t.col <= 4 ? "hills" : "grassland";
      } else if (t.col >= 22 && t.col <= 28 && t.row >= 4 && t.row <= 12) {
        t.terrain = "grassland";
      } else {
        t.terrain = "ocean";
      }
    }
    // Reveal full map to P1
    const p1 = state.players.get(1)!;
    p1.vision.levels.fill(2);

    // 1. Tech-unlocked site scoring: coastal hills site (col 2, row 8) scores much higher with late-game techs
    const earlyView = buildPlayerView(state, 1);
    const earlyScore = scoreCitySiteDynamic(earlyView, { col: 2, row: 8 }, []);

    p1.knownTechs.add("seafaring");
    p1.knownTechs.add("railroad");
    p1.knownTechs.add("miniaturization");
    p1.knownTechs.add("refrigeration");
    p1.knownTechs.add("automobile");
    p1.knownTechs.add("navigation");
    const lateView = buildPlayerView(state, 1);
    const lateScore = scoreCitySiteDynamic(lateView, { col: 2, row: 8 }, []);
    expect(lateScore).toBeGreaterThan(earlyScore + 15);

    // 2. Full-map site discovery & core-city Settler production with 7 existing cities
    p1.government = "republic";
    p1.gold = 300;
    const cityCoords = [
      { col: 4, row: 4 },
      { col: 8, row: 4 },
      { col: 12, row: 4 },
      { col: 4, row: 8 },
      { col: 8, row: 8 },
      { col: 12, row: 8 },
      { col: 16, row: 8 },
    ];
    for (let i = 0; i < cityCoords.length; i++) {
      const cc = cityCoords[i]!;
      const sId = state.nextUnitId++;
      state.units.set(sId, {
        id: sId,
        type: "settlers",
        ownerId: 1,
        col: cc.col,
        row: cc.row,
        hp: 10,
        movesLeft: 6,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: false,
        homeCityId: null,
        workerTask: null,
      });
      execFoundCity(state, 1, sId, `City-${i + 1}`, []);
      // Garrison each city and grow it to size 4 so it's a healthy core city
      const c = [...state.cities.values()].find((x) => x.col === cc.col && x.row === cc.row)!;
      c.size = 4;
      assignCityWorkers(state, c);
      const dId = state.nextUnitId++;
      state.units.set(dId, {
        id: dId,
        type: "phalanx",
        ownerId: 1,
        col: cc.col,
        row: cc.row,
        hp: 10,
        movesLeft: 6,
        veteranLevel: 0,
        fortified: true,
        actedThisTurn: false,
        homeCityId: c.id,
        workerTask: null,
      });
    }
    p1.vision.levels.fill(2);
    const view7 = buildPlayerView(state, 1);
    const ownCities7 = view7.cities.filter((c) => c.ownerId === 1);
    const ownUnits7 = view7.units.filter((u) => u.ownerId === 1);
    const landmasses = computeKnownLandmasses(view7);
    const allCityCoords = view7.cities.map((c) => ({ col: c.col, row: c.row }));

    // Open land exists on the remote island (>7 hexes away!) when overseas settling is enabled
    expect(hasOpenCitySiteDynamic(view7, ownCities7, allCityCoords, landmasses, true)).toBe(true);

    // Core city at 7 cities can still produce a Settler when economy is healthy and open sites exist
    const ctx: ValuationContext = {
      posture: "develop",
      warIntensity: 0,
      hasRemoteOverseasTargets: true,
      expansionNeeded: false,
      knownTechs: new Set(view7.self.knownTechs),
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
    };
    const prod = chooseCityProductionDynamic(
      view7,
      ownCities7[0]!,
      "core",
      ownCities7,
      ownUnits7,
      [],
      ctx,
      {
        defender: 0,
        attacker: 0,
        siege: 0,
        raider: 0,
        transport: 0,
        carrier: 0,
        naval_escort: 0,
        air_fighter: 0,
        air_bomber: 0,
      },
      false,
      new Set(),
      0,
      0,
      0,
      0.1,
      true,
    );
    expect(prod.kind).toBe("unit");
    expect(prod.id).toBe("settlers");

    // 3. Overseas Settler boarding: transport on coastal water (col 17, row 8) calls Settler at (col 12, row 8) to walk toward pickup coast
    const settlerId = state.nextUnitId++;
    state.units.set(settlerId, {
      id: settlerId,
      type: "settlers",
      ownerId: 1,
      col: 12,
      row: 8,
      hp: 10,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    const shipId = state.nextUnitId++;
    state.units.set(shipId, {
      id: shipId,
      type: "caravel",
      ownerId: 1,
      col: 17,
      row: 8,
      hp: 10,
      movesLeft: 18,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
      cargoIds: [],
    });
    p1.vision.levels.fill(2);
    const navView = buildPlayerView(state, 1);
    const navDraft = new OrderDraft(1);
    const navOrdered = planNavalOperations(
      navDraft,
      navView,
      computeKnownLandmasses(navView),
      navView.cities.filter((c) => c.ownerId === 1),
      navView.units.filter((u) => u.ownerId === 1),
      [],
      [],
      null,
    );
    expect(navOrdered.has(settlerId)).toBe(true);
    const settlerOrder = navDraft.toTurnOrders().units.find((o) => o.unitId === settlerId);
    expect((settlerOrder?.path?.length ?? 0) >= 1).toBe(true);
  });

  test("planDynamicTaxRates uses hysteresis deadband and +/-10% stepping without oscillating", () => {
    const state = createGameState(
      {
        seed: 710,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Capital", []);
    // Remove away military units so Republic has zero unhappy citizens and isolates tax hysteresis
    for (const u of [...state.units.values()]) {
      if (u.ownerId === 1) state.units.delete(u.id);
    }
    const p1 = state.players.get(1)!;
    p1.government = "republic";
    p1.taxRate = 20;
    p1.luxuryRate = 0;
    p1.scienceRate = 80;
    p1.gold = 110;
    recomputePlayerVision(state, 1);
    const baseView = buildPlayerView(state, 1);
    const ownCities = baseView.cities.filter((c) => c.ownerId === 1);

    // 1. Mild deficit at gold=110: steps tax up by only +10% (20 -> 30, never 20 -> 40)
    const deficitView = {
      ...baseView,
      self: { ...baseView.self, gold: 110, netGoldPerTurn: -2, taxRate: 20, luxuryRate: 0, scienceRate: 80 },
    };
    const d1 = new OrderDraft(1);
    planDynamicTaxRates(d1, deficitView, ownCities);
    const r1 = d1.toTurnOrders().empire?.taxRates;
    expect(r1).toBeDefined();
    expect(r1!.tax).toBe(30);
    expect(Math.abs(r1!.luxury - 0)).toBeLessThanOrEqual(10);

    // 2. Next turn at tax=30 with moderate surplus (+8/t, gold=118): stays steady in deadband (no snap back to 20!)
    const steadyView = {
      ...baseView,
      self: {
        ...baseView.self,
        gold: 118,
        netGoldPerTurn: 8,
        taxRate: r1!.tax,
        luxuryRate: r1!.luxury,
        scienceRate: r1!.science,
      },
    };
    const d2 = new OrderDraft(2);
    planDynamicTaxRates(d2, steadyView, ownCities);
    expect(d2.toTurnOrders().empire?.taxRates).toBeUndefined();
  });

  test("scoreCitySiteDynamic accounts for Swamp/Jungle terrain-clearing potential (higher with Engineers)", () => {
    const state = createGameState(
      {
        seed: 711,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
      ],
    );
    state.units.clear();
    state.cities.clear();
    for (const t of state.tiles) {
      t.terrain = "swamp";
      t.extras.clear();
      t.resource = null;
      t.ownerId = null;
    }
    // Single grassland founding tile surrounded by swamp
    const site = { col: 10, row: 7 };
    state.tiles[site.row * 20 + site.col]!.terrain = "grassland";
    const p1 = state.players.get(1)!;
    p1.vision.levels.fill(2);

    const earlyScore = scoreCitySiteDynamic(buildPlayerView(state, 1), site, []);
    expect(earlyScore).toBeGreaterThanOrEqual(20);

    // Unlocking Explosives (Engineers) + Railroad makes swampy land even more attractive to colonize & drain
    p1.knownTechs.add("explosives");
    p1.knownTechs.add("railroad");
    const lateScore = scoreCitySiteDynamic(buildPlayerView(state, 1), site, []);
    expect(lateScore).toBeGreaterThan(earlyScore + 10);
  });
});
