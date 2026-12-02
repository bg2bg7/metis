import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  hashGameState,
  OrderDraft,
  resolveTurn,
  type TurnOrders,
} from "@metis/engine";
import { type TechId, UNIT_TYPES } from "@metis/shared";
import {
  chooseCityGovernorFocus,
  chooseCityProductionDynamic,
  chooseVictoryGoal,
  classifyCityRoles,
  classifyUnitRoles,
  computeDagTechValues,
  pickBestAvailableTech,
  pickBestUnitForRole,
  planSmartDiplomacy,
  runHeadlessBenchmark,
  runHeadlessSimulation,
  StrategicAgent,
  scoreGovernmentForEmpire,
  scoreUnitForRole,
  type ValuationContext,
} from "../src";

describe("Milestone 10 — Competent Ruleset-Driven StrategicAgent", () => {
  test("Dynamic unit role classification & scoring derive strictly from UNIT_TYPES stats", () => {
    expect(classifyUnitRoles(UNIT_TYPES.catapult)).toContain("siege");
    expect(classifyUnitRoles(UNIT_TYPES.workers)).toContain("worker");
    expect(classifyUnitRoles(UNIT_TYPES.settlers)).toContain("settler");
    expect(classifyUnitRoles(UNIT_TYPES.galleon)).toContain("transport");
    expect(classifyUnitRoles(UNIT_TYPES.caravan)).toContain("trade");
    expect(classifyUnitRoles(UNIT_TYPES.spy)).toContain("diplomat");

    // Balance-perturbation check: higher attack/HP yields higher attacker score without hardcoded IDs
    const weakSynthetic = { ...UNIT_TYPES.warriors, attack: 2, buildCost: 30 };
    const strongSynthetic = { ...UNIT_TYPES.warriors, attack: 6, buildCost: 30 };
    expect(scoreUnitForRole(strongSynthetic, "attacker")).toBeGreaterThan(scoreUnitForRole(weakSynthetic, "attacker"));

    const earlyTechs = new Set<TechId>(["bronze_working", "horseback_riding"]);
    const lateTechs = new Set<TechId>([
      "bronze_working",
      "iron_working",
      "gunpowder",
      "conscription",
      "mobile_warfare",
      "tactics",
    ]);
    const earlyDef = pickBestUnitForRole("defender", earlyTechs, "despotism");
    const lateDef = pickBestUnitForRole("defender", lateTechs, "republic");
    expect(earlyDef).toBe("phalanx");
    expect(lateDef).not.toBe("phalanx");
    expect(UNIT_TYPES[lateDef!].defense).toBeGreaterThan(UNIT_TYPES[earlyDef!].defense);
  });

  test("Dynamic government simulation & tech DAG valuation adapt to empire state", () => {
    const state = createGameState(
      {
        seed: 55,
        width: 24,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 40,
        barbarians: false,
      },
      [
        { id: 1, name: "Strat", isBot: true },
        { id: 2, name: "Rival", isBot: true },
      ],
    );
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "CoreCity" } });
    resolveTurn(state, new Map<number, TurnOrders>([[1, draft.toTurnOrders()]]));

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);

    // Republic beats Despotism in peace once unlocked
    const despScore = scoreGovernmentForEmpire("despotism", view, ownCities, ownUnits, 0);
    const repScore = scoreGovernmentForEmpire("republic", view, ownCities, ownUnits, 0);
    expect(repScore).toBeGreaterThan(despScore);

    // Dynamic tech selection picks a valid available tech without hardcoded tech lists
    const known = new Set<TechId>(view.self.knownTechs);
    const ctx: ValuationContext = {
      posture: "expand",
      warIntensity: 0,
      hasRemoteOverseasTargets: false,
      expansionNeeded: true,
      knownTechs: known,
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
    };
    const techPick = pickBestAvailableTech(view, known, ownCities, ownUnits, ctx);
    expect(techPick).not.toBeNull();
  });

  test("StrategicAgent delegates workers to auto_worker, explorers to auto_explore, and sets governorFocus", () => {
    const state = createGameState(
      {
        seed: 66,
        width: 24,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 40,
        barbarians: false,
      },
      [
        { id: 1, name: "Strat", isBot: true },
        { id: 2, name: "Rival", isBot: true },
      ],
    );
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Alpha" } });
    resolveTurn(state, new Map<number, TurnOrders>([[1, draft.toTurnOrders()]]));

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    // Add a worker and an explorer to verify engine automation delegation
    const workerId = state.nextUnitId++;
    state.units.set(workerId, {
      id: workerId,
      type: "workers",
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
    });
    const expId = state.nextUnitId++;
    state.units.set(expId, {
      id: expId,
      type: "explorer",
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: 6,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
    });

    const view = buildPlayerView(state, 1);
    const agent = new StrategicAgent("Strat");
    const orders = agent.decideTurn(view, []);

    const workerOrder = orders.units.find((u) => u.unitId === workerId);
    const expOrder = orders.units.find((u) => u.unitId === expId);
    expect(workerOrder?.action?.kind).toBe("auto_worker");
    expect(expOrder?.action?.kind).toBe("auto_explore");

    // City role & governorFocus assigned
    const roles = classifyCityRoles(
      view,
      view.cities.filter((c) => c.ownerId === 1),
      [],
      [],
      false,
    );
    expect(roles.get(city.id)).toBe("core");
    const focus = chooseCityGovernorFocus(view, view.cities.find((c) => c.id === city.id)!, "core", "expand");
    expect(focus).toBe("growth");
  });

  test("StrategicBot simulation is strictly deterministic and completes A/B benchmark cleanly", async () => {
    const s1 = await runHeadlessSimulation({ seed: 19, turns: 20, botCount: 2, botKinds: "strategic" });
    const s2 = await runHeadlessSimulation({ seed: 19, turns: 20, botCount: 2, botKinds: "strategic" });
    expect(hashGameState(s1)).toBe(hashGameState(s2));

    const bench = await runHeadlessBenchmark({ seeds: [11], turns: 25, mapGen: { script: "pangaea" } });
    expect(bench.length).toBe(1);
    expect(bench[0]!.strategicAvgScore).toBeGreaterThan(0);
  });

  test("Production inertia never locks a city onto overflowing/obsolete fallback warriors", () => {
    const state = createGameState(
      {
        seed: 71,
        width: 24,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 40,
        barbarians: false,
      },
      [
        { id: 1, name: "Strat", isBot: true },
        { id: 2, name: "Rival", isBot: true },
      ],
    );
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("bronze_working");
    p1.knownTechs.add("pottery");
    p1.knownTechs.add("alphabet");
    p1.knownTechs.add("writing");
    p1.knownTechs.add("literacy");
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Cap" } });
    resolveTurn(state, new Map<number, TurnOrders>([[1, draft.toTurnOrders()]]));

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.size = 4;
    // Simulate advanceCityQueue falling back to `warriors` with overflowing shieldStock
    city.production = { kind: "unit", id: "warriors" };
    city.shieldStock = 25;
    // Ensure city has a garrison so it doesn't trigger emergency garrison rule
    const gId = state.nextUnitId++;
    state.units.set(gId, {
      id: gId,
      type: "phalanx",
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: true,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
    });

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const ctx: ValuationContext = {
      posture: "develop",
      warIntensity: 0,
      hasRemoteOverseasTargets: false,
      expansionNeeded: false,
      knownTechs: new Set(view.self.knownTechs),
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
      victoryGoal: "space_race",
    };

    const chosen = chooseCityProductionDynamic(
      view,
      ownCities[0]!,
      "core",
      ownCities,
      ownUnits,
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
      true,
      new Set(),
      0,
      2,
      1,
      0.1,
      false,
    );
    expect(chosen.id).not.toBe("warriors");
  });

  test("Full-DAG tech valuation propagates multi-hop value to Alphabet/Writing and Space Race prereqs", () => {
    const state = createGameState(
      {
        seed: 72,
        width: 24,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 40,
        barbarians: false,
      },
      [
        { id: 1, name: "Strat", isBot: true },
        { id: 2, name: "Rival", isBot: true },
      ],
    );
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Scholar" } });
    resolveTurn(state, new Map<number, TurnOrders>([[1, draft.toTurnOrders()]]));

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const known = new Set<TechId>();

    const spaceCtx: ValuationContext = {
      posture: "develop",
      warIntensity: 0,
      hasRemoteOverseasTargets: false,
      expansionNeeded: false,
      knownTechs: known,
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
      victoryGoal: "space_race",
    };
    const dag = computeDagTechValues(view, known, ownCities, ownUnits, spaceCtx);
    // Alphabet unlocks nothing directly, yet must inherit strong multi-hop value from Literacy/Republic/University
    expect(dag.get("alphabet")!).toBeGreaterThan(30);
    expect(dag.get("writing")!).toBeGreaterThan(dag.get("alphabet")!);
    expect(
      chooseVictoryGoal(view, [], {
        aggression: 80,
        expansion: 60,
        science: 40,
        infrastructure: 40,
        wonderAffinity: 30,
        navalAffinity: 40,
        diplomacyTrust: 30,
        preferredGovStyle: "military",
        archetype: "Conqueror",
      }),
    ).toBe("conquest");
    expect(
      chooseVictoryGoal(view, [], {
        aggression: 30,
        expansion: 50,
        science: 80,
        infrastructure: 75,
        wonderAffinity: 50,
        navalAffinity: 40,
        diplomacyTrust: 50,
        preferredGovStyle: "economic",
        archetype: "Technocrat",
      }),
    ).toBe("space_race");
  });

  test("Alliance anti-gridlock rejects a second alliance when not pursuing Allied Victory", () => {
    const state = createGameState(
      {
        seed: 73,
        width: 24,
        height: 18,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 40,
        barbarians: false,
      },
      [
        { id: 1, name: "P1", isBot: true },
        { id: 2, name: "P2", isBot: true },
        { id: 3, name: "P3", isBot: true },
      ],
    );
    const view = buildPlayerView(state, 1);
    const augmentedView = {
      ...view,
      treaties: [
        {
          id: 99,
          fromPlayerId: 3,
          toPlayerId: 1,
          createdTurn: view.turn,
          clauses: [{ kind: "alliance" as const }],
        },
      ],
    };
    const neighbors = [
      {
        playerId: 2,
        relation: "alliance",
        turnsLeft: 0,
        attitudeScore: 10,
        attitudeTier: "friendly" as const,
        theirScore: 100,
        powerRatio: 1.0,
        nearestDist: 6,
        sameLandmass: true,
        visibleCities: [],
        visibleMilitary: 2,
      },
      {
        playerId: 3,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: 10,
        attitudeTier: "friendly" as const,
        theirScore: 100,
        powerRatio: 1.0,
        nearestDist: 8,
        sameLandmass: true,
        visibleCities: [],
        visibleMilitary: 2,
      },
    ];

    const draft = new OrderDraft(view.turn);
    planSmartDiplomacy(draft, augmentedView, [], [], [], [], neighbors, null, new Set(), null, "space_race");
    const resp = draft.toTurnOrders().diplomacy?.respondTreaties?.find((r) => r.treatyId === 99);
    expect(resp?.accept).toBe(false);
  });
});
