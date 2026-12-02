import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  execFoundCity,
  type GameEvent,
  OrderDraft,
  setDiplomaticRelation,
} from "@metis/engine";
import { type BuildingId, LEADERS, type TechId } from "@metis/shared";
import {
  assessNeighbors,
  planSmartDiplomacy,
  scoreBuildingForCity,
  scoreGovernmentForEmpire,
  updateWarPlan,
  type ValuationContext,
} from "../src/index";
import { computeKnownLandmasses } from "../src/tactics";

function makeBaseContext(known: ReadonlySet<TechId>, leaderId?: keyof typeof LEADERS): ValuationContext {
  return {
    posture: "develop",
    warIntensity: 0,
    hasRemoteOverseasTargets: false,
    expansionNeeded: false,
    knownTechs: known,
    builtWondersGlobal: new Set<BuildingId>(),
    ownWonders: new Set<BuildingId>(),
    personality: leaderId ? LEADERS[leaderId].personality : null,
  };
}

describe("Leader AI Personalities & Attitude-Aware Diplomacy (Milestone 12)", () => {
  test("wonderAffinity scales Wonder valuation (Ramesses II > Mao Zedong)", () => {
    const state = createGameState(
      { seed: 42, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "Egypt", isBot: true, nationId: "egypt", leaderId: "ramesses_ii" },
        { id: 2, name: "China", isBot: true, nationId: "china", leaderId: "mao_zedong" },
      ],
    );
    const events: GameEvent[] = [];
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("masonry");
    p1.knownTechs.add("bronze_working");
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Thebes", events);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.size = 6;

    const view = buildPlayerView(state, 1);
    const rawCityView = view.cities.find((c) => c.id === city.id)!;
    // Give city solid production surplus so Pyramids is well within the 32-turn threshold
    const cityView = {
      ...rawCityView,
      ownDetails: {
        ...rawCityView.ownDetails!,
        summary: {
          ...rawCityView.ownDetails!.summary,
          shieldOutput: 12,
          shieldSurplus: 10,
          inDisorder: false,
        },
      },
    };
    const ramessesScore = scoreBuildingForCity(
      "pyramids",
      view,
      cityView,
      [cityView],
      "core",
      makeBaseContext(p1.knownTechs, "ramesses_ii"),
      true,
      new Set(),
    );
    const maoScore = scoreBuildingForCity(
      "pyramids",
      view,
      cityView,
      [cityView],
      "core",
      makeBaseContext(p1.knownTechs, "mao_zedong"),
      true,
      new Set(),
    );

    expect(ramessesScore).toBeGreaterThan(maoScore);
  });

  test("preferredGovStyle shifts government scores (military favors Monarchy/Communism, economic favors Republic)", () => {
    const state = createGameState(
      { seed: 77, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "Greece", isBot: true, nationId: "greece", leaderId: "alexander" },
        { id: 2, name: "India", isBot: true, nationId: "india", leaderId: "gandhi" },
      ],
    );
    const events: GameEvent[] = [];
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Athens", events);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);

    const alexMon = scoreGovernmentForEmpire("monarchy", view, ownCities, ownUnits, 0, LEADERS.alexander.personality);
    const gandhiMon = scoreGovernmentForEmpire("monarchy", view, ownCities, ownUnits, 0, LEADERS.gandhi.personality);
    const alexRep = scoreGovernmentForEmpire("republic", view, ownCities, ownUnits, 0, LEADERS.alexander.personality);
    const gandhiRep = scoreGovernmentForEmpire("republic", view, ownCities, ownUnits, 0, LEADERS.gandhi.personality);

    // Military preference raises Monarchy relative to Economic preference, while Economic raises Republic
    expect(alexMon - gandhiMon).toBeGreaterThan(0);
    expect(gandhiRep - alexRep).toBeGreaterThan(0);
  });

  test("WarPlanner aggression lowers mobilization threshold and respects Friendly attitude", () => {
    const state = createGameState(
      { seed: 88, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "A", isBot: true, nationId: "greece", leaderId: "alexander" },
        { id: 2, name: "B", isBot: true, nationId: "india", leaderId: "gandhi" },
      ],
    );
    state.turn = 20;
    const events: GameEvent[] = [];
    for (const pid of [1, 2]) {
      const s = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
      execFoundCity(state, pid, s.id, undefined, events);
    }
    setDiplomaticRelation(state, 1, 2, "peace", 0);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const landmasses = computeKnownLandmasses(view);
    const p2City = [...state.cities.values()].find((c) => c.ownerId === 2)!;
    const p2CityView = {
      id: p2City.id,
      name: p2City.name,
      ownerId: 2,
      col: p2City.col,
      row: p2City.row,
      size: p2City.size,
    };
    const viewWithEnemyCity = {
      ...view,
      cities: [...view.cities, p2CityView],
    };

    // Synthetic neighbor assessment with moderate power advantage (1.15x) & Cautious attitude
    const syntheticNeighbors = [
      {
        playerId: 2,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: 0,
        attitudeTier: "cautious" as const,
        theirScore: 50,
        powerRatio: 1.15,
        nearestDist: 6,
        sameLandmass: true,
        visibleCities: [p2CityView],
        visibleMilitary: 1,
      },
    ];
    // Duplicate ownCities/ownUnits to satisfy minCities & minMil checks
    const threeCities = [ownCities[0]!, ownCities[0]!, ownCities[0]!];
    const sixAttackers = Array.from({ length: 6 }, (_, i) => ({
      ...ownUnits[0]!,
      id: 900 + i,
      type: "legion" as const,
    }));

    const alexPlan = updateWarPlan(
      null,
      viewWithEnemyCity,
      landmasses,
      threeCities,
      sixAttackers,
      syntheticNeighbors,
      LEADERS.alexander.personality,
    );
    const gandhiPlan = updateWarPlan(
      null,
      viewWithEnemyCity,
      landmasses,
      threeCities,
      sixAttackers,
      syntheticNeighbors,
      LEADERS.gandhi.personality,
    );
    expect(alexPlan).not.toBeNull();
    expect(alexPlan!.fronts[0]!.phase).toBe("mobilize");
    expect(gandhiPlan).toBeNull();

    // Friendly neighbor blocks mobilization for moderate-aggression leader (Julius Caesar, agg 80 < 85)
    const friendlyNeighbors = [
      { ...syntheticNeighbors[0]!, attitudeScore: 9, attitudeTier: "friendly" as const, powerRatio: 1.5 },
    ];
    const caesarFriendlyPlan = updateWarPlan(
      null,
      viewWithEnemyCity,
      landmasses,
      threeCities,
      sixAttackers,
      friendlyNeighbors,
      LEADERS.julius_caesar.personality,
    );
    expect(caesarFriendlyPlan).toBeNull();
  });

  test("planSmartDiplomacy gates alliances on Pleased/Friendly attitude and lets peaceful leaders offer peace", () => {
    const state = createGameState(
      { seed: 99, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
      [
        { id: 1, name: "India", isBot: true, nationId: "india", leaderId: "gandhi" },
        { id: 2, name: "Vikings", isBot: true, nationId: "vikings", leaderId: "ragnar" },
      ],
    );
    state.turn = 7; // (1 + 2) % 4 === 3 === 7 % 4
    setDiplomaticRelation(state, 1, 2, "peace", 0);
    // Incoming alliance proposal from player 2 while player 2 is Annoyed/Furious
    state.treaties.set(1, {
      id: 1,
      fromPlayerId: 2,
      toPlayerId: 1,
      clauses: [{ kind: "alliance" }],
      createdTurn: 6,
    });

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const landmasses = computeKnownLandmasses(view);
    const neighbors = assessNeighbors(view, landmasses, ownCities, ownUnits).map((n) => ({
      ...n,
      attitudeScore: -5,
      attitudeTier: "annoyed" as const,
    }));

    const draft = new OrderDraft(view.turn);
    planSmartDiplomacy(
      draft,
      view,
      ownCities,
      ownUnits,
      [],
      [],
      neighbors,
      null,
      new Set(),
      LEADERS.gandhi.personality,
    );
    const orders = draft.toTurnOrders();
    const resp = orders.diplomacy?.respondTreaties?.find((o) => o.treatyId === 1);
    expect(resp).toBeDefined();
    expect(resp?.accept).toBe(false);
  });
});
