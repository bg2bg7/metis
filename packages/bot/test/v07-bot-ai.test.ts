import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  OrderDraft,
  type PlayerView,
  resolveTurn,
  setDiplomaticRelation,
} from "@metis/engine";
import { isInsideHexWorld, type TechId, UNIT_TYPES } from "@metis/shared";
import { canReturnSafelyAfterStrike, findAirBase, selectAirMission } from "../src/air-ops";
import { DecisionTraceBuffer, formatDecisionTraceSummary } from "../src/decision-trace";
import {
  detectRunawayLeader,
  isOnDiploCooldown,
  planSmartDiplomacy,
  priceTechInGold,
  setDiploCooldown,
} from "../src/diplomacy";
import { createCitySiteTurnCache, findBestCitySiteDynamic, hasOpenCitySiteDynamic } from "../src/expansion";
import { createStrategicMemory } from "../src/macro";
import { computeMilitaryDeficit } from "../src/military-deficit";
import { StrategicAgent } from "../src/strategic-agent";
import { computeKnownLandmasses, getOrComputeKnownLandmasses, hasRemoteOverseasTargets } from "../src/tactics";
import { computeDagTechValues } from "../src/valuation";
import { assessNeighbors, updateWarPlan } from "../src/war-planner";

function makeBaseState(seed = 101, playerCount = 3) {
  const players = Array.from({ length: playerCount }, (_, i) => ({
    id: i + 1,
    name: `Civ-${i + 1}`,
    isBot: true,
  }));
  return createGameState(
    {
      seed,
      hexRadius: 12,
      turnMode: "wego",
      maxTurns: 120,
      barbarians: false,
    },
    players,
  );
}

describe("v0.7-alpha — DecisionTrace observability & determinism", () => {
  test("DecisionTraceBuffer enforces bounded ring capacity", () => {
    const buf = new DecisionTraceBuffer(3);
    for (let t = 1; t <= 5; t++) {
      buf.push({
        turn: t,
        playerId: 1,
        posture: "expand",
        victoryGoal: "space_race",
        postureReasons: [],
        tech: null,
        production: [],
        warPlan: { activeFronts: [], targetScores: [], runawayPlayerId: null },
        diplomacy: [],
        computeMs: 0.5,
      });
    }
    expect(buf.size).toBe(3);
    expect(buf.getAll().map((e) => e.turn)).toEqual([3, 4, 5]);
    expect(buf.getByTurn(2)).toBeNull();
    expect(buf.getByTurn(4)?.turn).toBe(4);
    expect(buf.getLatest()?.turn).toBe(5);
  });

  test("StrategicAgent produces bit-identical TurnOrders with traceEnabled true vs false", () => {
    const state = makeBaseState(42, 2);
    const agentNoTrace = new StrategicAgent("A", { traceEnabled: false });
    const agentWithTrace = new StrategicAgent("A", { traceEnabled: true, traceCapacity: 16 });

    for (let t = 0; t < 4; t++) {
      const view1 = buildPlayerView(state, 1);
      const ordersOff = agentNoTrace.decideTurn(view1, []);
      const ordersOn = agentWithTrace.decideTurn(view1, []);
      expect(ordersOn).toEqual(ordersOff);

      const view2 = buildPlayerView(state, 2);
      const orders2 = new StrategicAgent("B").decideTurn(view2, []);
      resolveTurn(
        state,
        new Map([
          [1, ordersOn],
          [2, orders2],
        ]),
      );
    }

    expect(agentNoTrace.getDecisionTraces().length).toBe(0);
    const traces = agentWithTrace.getDecisionTraces();
    expect(traces.length).toBe(4);
    expect(traces[0]!.tech).not.toBeNull();
    expect(traces[0]!.tech!.topCandidates.length).toBeGreaterThan(0);
    expect(formatDecisionTraceSummary(traces[0]!)).toContain("[T1]");
  });
});

describe("v0.7-alpha — ROI diplomacy, cooldowns & anti-runaway coalitions", () => {
  test("priceTechInGold scales dynamically with DAG value & bulb cost instead of flat 45-50g", () => {
    const state = makeBaseState(77, 2);
    const view = buildPlayerView(state, 1);
    const known = new Set<TechId>(view.self.knownTechs);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const dag = computeDagTechValues(view, known, ownCities, ownUnits, {
      posture: "develop",
      warIntensity: 0,
      hasRemoteOverseasTargets: false,
      expansionNeeded: false,
      knownTechs: known,
      builtWondersGlobal: new Set(),
      ownWonders: new Set(),
    });
    const earlyPrice = priceTechInGold("alphabet", view, dag);
    const latePrice = priceTechInGold("flight", view, dag);
    expect(earlyPrice).toBeGreaterThanOrEqual(30);
    expect(latePrice).toBeGreaterThan(earlyPrice);
  });

  test("proactively proposes tech-for-tech swap and respects per-partner cooldowns", () => {
    const state = makeBaseState(88, 2);
    setDiplomaticRelation(state, 1, 2, "peace");
    state.players.get(1)!.knownTechs.add("alphabet");
    state.players.get(2)!.knownTechs.add("masonry");
    state.players.get(1)!.embassies.add(2);
    state.players.get(2)!.embassies.add(1);
    // Mark open borders so the agent moves directly to tech trade
    const rel = state.diplomacy.get("1:2");
    if (rel) rel.openBorders = true;

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const landmasses = computeKnownLandmasses(view);
    const neighbors = assessNeighbors(view, landmasses, ownCities, ownUnits);
    const mem = createStrategicMemory();

    const draft1 = new OrderDraft(view.turn);
    planSmartDiplomacy(draft1, view, ownCities, ownUnits, [], [], neighbors, null, new Set(), null, "space_race", mem);
    const proposals1 = draft1.toTurnOrders().diplomacy?.proposeTreaties ?? [];
    expect(proposals1.length).toBe(1);
    expect(proposals1[0]!.clauses.some((c) => c.kind === "tech")).toBe(true);
    expect(isOnDiploCooldown(mem, 2, "tech_trade", view.turn + 1)).toBe(true);

    // Next turn within cooldown should NOT spam another tech proposal
    const draft2 = new OrderDraft(view.turn + 1);
    planSmartDiplomacy(
      draft2,
      { ...view, turn: view.turn + 1 },
      ownCities,
      ownUnits,
      [],
      [],
      neighbors,
      null,
      new Set(),
      null,
      "space_race",
      mem,
    );
    expect(draft2.toTurnOrders().diplomacy?.proposeTreaties?.length ?? 0).toBe(0);
    setDiploCooldown(mem, 2, "tech_trade", view.turn);
    expect(isOnDiploCooldown(mem, 2, "tech_trade", view.turn)).toBe(false);
  });

  test("detectRunawayLeader triggers on spaceship launch or >1.35x median score after T40", () => {
    const state = makeBaseState(99, 4);
    state.turn = 50;
    const baseView = buildPlayerView(state, 1);
    const boostedPlayers = baseView.players.map((p) => (p.id === 3 ? { ...p, score: 600 } : { ...p, score: 200 }));
    const runawayView: PlayerView = { ...baseView, players: boostedPlayers, self: { ...baseView.self, score: 200 } };
    expect(detectRunawayLeader(runawayView)).toBe(3);

    // Also triggers immediately when a rival launches a spaceship even before T40
    const launchedPlayers = baseView.players.map((p) =>
      p.id === 2 ? { ...p, spaceship: { ...p.spaceship, launched: true } } : p,
    );
    expect(detectRunawayLeader({ ...baseView, turn: 10, players: launchedPlayers })).toBe(2);

    // WarPlan records runaway target score boost in traceOut
    const ownCities = runawayView.cities.filter((c) => c.ownerId === 1);
    const ownUnits = runawayView.units.filter((u) => u.ownerId === 1);
    const lm = computeKnownLandmasses(runawayView);
    const neighbors = assessNeighbors(runawayView, lm, ownCities, ownUnits);
    const targetScores: { id: string; label: string; score: number; reason?: string }[] = [];
    updateWarPlan(null, runawayView, lm, ownCities, ownUnits, neighbors, null, "space_race", 3, targetScores);
    const runawayRow = targetScores.find((s) => s.id === "P3");
    if (runawayRow) {
      expect(runawayRow.reason).toBe("runaway_target");
    }
  });
});

describe("v0.7-alpha — Ruleset purity, tactical bugfixes & caching", () => {
  test("computeMilitaryDeficit separates carriers from land transports and derives air/carrier eligibility from ruleset", () => {
    const state = makeBaseState(12, 2);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const roles = new Map(ownCities.map((c) => [c.id, "core" as const]));

    // With only starting techs, neither fighters, bombers, nor carriers are buildable
    const earlyDef = computeMilitaryDeficit(ownCities, roles, [], null, true, new Set<TechId>(), "despotism");
    expect(earlyDef.carrier).toBe(0);
    expect(earlyDef.air_fighter).toBe(0);
    expect(earlyDef.air_bomber).toBe(0);

    // A carrier must NOT satisfy land transport demand
    const fakeCarrier = {
      id: 900,
      ownerId: 1,
      type: "carrier" as const,
      col: 0,
      row: 0,
      hp: UNIT_TYPES.carrier.hitpoints,
      movesLeft: 5,
      veteranLevel: 0,
      fortified: false,
      homeCityId: null,
      transportId: null,
      cargoIds: [],
      workerTask: null,
      fuelLeft: 0,
      actedThisTurn: false,
    };
    const techSet = new Set<TechId>(["map_making", "navigation", "industrialization", "flight", "advanced_flight"]);
    const fakeWarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive" as const,
          phase: "active" as const,
          startedTurn: 1,
          rallyCoord: { col: 0, row: 0 },
          objective: {
            coord: { col: 10, row: 5 },
            targetCityId: 2,
            targetPlayerId: 2,
            requiresNaval: true,
            priority: 100,
          },
          requiresNaval: true,
          targetAssaultSize: 4,
        },
      ],
    };
    const lateDef = computeMilitaryDeficit(ownCities, roles, [fakeCarrier], fakeWarPlan, true, techSet, "democracy");
    expect(lateDef.carrier).toBe(0); // Already have 1 carrier
    expect(lateDef.transport).toBeGreaterThan(0); // Carrier did NOT count as a land transport!
    expect(lateDef.air_fighter).toBeGreaterThan(0);
    expect(lateDef.air_bomber).toBeGreaterThan(0);
  });

  test("hasRemoteOverseasTargets returns false on an all-land inland map even after turn 20 with >= 2 cities", () => {
    const state = makeBaseState(33, 2);
    state.turn = 35;
    for (const t of state.tiles) {
      t.terrain = "grassland";
    }
    const R = state.topology.hexRadius;
    const baseView = buildPlayerView(state, 1);
    const allVisibleTiles = baseView.tiles.map((t) => ({
      ...t,
      visibility: "visible" as const,
      terrain: isInsideHexWorld(t, state.topology) ? ("grassland" as const) : ("inaccessible" as const),
    }));
    const inlandView: PlayerView = { ...baseView, turn: 35, tiles: allVisibleTiles };
    const lm = computeKnownLandmasses(inlandView);
    const fakeOwnCities = [
      { id: 1, name: "A", ownerId: 1, col: R, row: R, size: 3 },
      { id: 2, name: "B", ownerId: 1, col: R + 3, row: R, size: 3 },
    ];
    expect(hasRemoteOverseasTargets(inlandView, lm, fakeOwnCities, [])).toBe(false);
  });

  test("selectAirMission enforces round-trip fuel safety so 1-fuel fighters never strike outside base", () => {
    const state = makeBaseState(55, 2);
    for (const t of state.tiles) t.terrain = "plains";
    const baseView = buildPlayerView(state, 1);
    const visibleTiles = baseView.tiles.map((t) => ({
      ...t,
      visibility: "visible" as const,
      terrain: "plains" as const,
    }));

    const homeCity = { id: 10, name: "Airfield", ownerId: 1, col: 5, row: 5, size: 4 };
    const fighter = {
      id: 100,
      ownerId: 1,
      type: "fighter" as const,
      col: 5,
      row: 5,
      hp: UNIT_TYPES.fighter.hitpoints,
      movesLeft: UNIT_TYPES.fighter.moveRate,
      veteranLevel: 0,
      fortified: false,
      homeCityId: 10,
      transportId: null,
      cargoIds: [],
      workerTask: null,
      fuelLeft: 1,
      actedThisTurn: false,
    };
    // Enemy 4 tiles away: fighter (fuel=1) can reach adjacent tile at dist 3, but would end turn off-base and crash!
    const farEnemy = {
      id: 200,
      ownerId: 2,
      type: "warriors" as const,
      col: 9,
      row: 5,
      hp: 10,
      movesLeft: 2,
      veteranLevel: 0,
      fortified: false,
      homeCityId: null,
      transportId: null,
      cargoIds: [],
      workerTask: null,
      fuelLeft: 0,
      actedThisTurn: false,
    };
    const airView: PlayerView = {
      ...baseView,
      tiles: visibleTiles,
      cities: [homeCity],
      units: [fighter, farEnemy],
    };

    expect(canReturnSafelyAfterStrike(airView, fighter, { col: 8, row: 5 }, [homeCity], [fighter])).toBe(false);
    expect(canReturnSafelyAfterStrike(airView, fighter, { col: 5, row: 5 }, [homeCity], [fighter])).toBe(true);

    const base = findAirBase(airView, fighter, [homeCity], [fighter], null)!;
    const mission = selectAirMission(airView, fighter, base, [farEnemy], [], null);
    expect(mission.kind).toBe("hold");
  });

  test("LandmassCache and CitySiteTurnCache produce identical results to uncached computations", () => {
    const state = makeBaseState(66, 2);
    const view = buildPlayerView(state, 1);

    const uncachedLm = computeKnownLandmasses(view);
    const first = getOrComputeKnownLandmasses(view, null);
    expect(Array.from(first.landmasses)).toEqual(Array.from(uncachedLm));

    // Second call with identical view returns exact same Int32Array reference (cache hit)
    const second = getOrComputeKnownLandmasses(view, first.cache);
    expect(second.landmasses).toBe(first.landmasses);

    // Revealing a new land tile invalidates the cache
    const mutatedTiles = view.tiles.map((t, idx) =>
      idx === 0 && !t.terrain ? { ...t, visibility: "visible" as const, terrain: "grassland" as const } : t,
    );
    const viewRevealed: PlayerView = { ...view, tiles: mutatedTiles };
    const third = getOrComputeKnownLandmasses(viewRevealed, second.cache);
    expect(Array.from(third.landmasses)).toEqual(Array.from(computeKnownLandmasses(viewRevealed)));

    // CitySiteTurnCache matches uncached expansion queries
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const allCoords = view.cities.map((c) => ({ col: c.col, row: c.row }));
    const siteCache = createCitySiteTurnCache(allCoords);
    expect(hasOpenCitySiteDynamic(view, ownCities, allCoords, first.landmasses, false, siteCache)).toBe(
      hasOpenCitySiteDynamic(view, ownCities, allCoords, first.landmasses, false),
    );
    const from = ownCities[0] ?? { col: 4, row: 4 };
    expect(findBestCitySiteDynamic(view, from, allCoords, [], undefined, first.landmasses, false, siteCache)).toEqual(
      findBestCitySiteDynamic(view, from, allCoords, [], undefined, first.landmasses, false),
    );
  });
});
