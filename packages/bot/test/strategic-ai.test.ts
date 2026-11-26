import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  hashGameState,
  OrderDraft,
  resolveTurn,
  type TurnOrders,
} from "@arete/engine";
import { UNIT_TYPES, type TechId } from "@arete/shared";
import {
  chooseCityGovernorFocus,
  classifyCityRoles,
  classifyUnitRoles,
  pickBestAvailableTech,
  pickBestUnitForRole,
  runHeadlessBenchmark,
  runHeadlessSimulation,
  scoreGovernmentForEmpire,
  scoreUnitForRole,
  StrategicAgent,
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
    expect(scoreUnitForRole(strongSynthetic, "attacker")).toBeGreaterThan(
      scoreUnitForRole(weakSynthetic, "attacker"),
    );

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
    const roles = classifyCityRoles(view, view.cities.filter((c) => c.ownerId === 1), [], [], false);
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
});
