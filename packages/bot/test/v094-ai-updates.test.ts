import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  type CityView,
  createGameState,
  execFoundCity,
  OrderDraft,
  type PlayerView,
  type UnitView,
} from "@metis/engine";
import { GOVERNMENTS, hexDistance, hexNeighbors, hexToIndex, LEADERS, TERRAINS } from "@metis/shared";
import { planCivilianAndAutomationUnits } from "../src/civilians";
import { detectRunawayLeader, planSmartDiplomacy } from "../src/diplomacy";
import { planSurplusDefenderRecycling } from "../src/economy";
import { findNearestHealCoord, getVeteranRetreatHpPct, pickCityScreenCoord } from "../src/land-tactics";
import { computeCityMinGarrison, computeMilitaryDeficit } from "../src/military-deficit";
import { computeKnownLandmasses } from "../src/tactics";
import { UnitGroupManager } from "../src/unit-groups";
import { pickBestGovernmentSwitch } from "../src/valuation";
import { assessNeighbors, type NeighborAssessment } from "../src/war-planner";

function makeBasicState(seed: number, numPlayers = 3) {
  return createGameState(
    {
      seed,
      hexRadius: 8,
      turnMode: "wego",
      maxTurns: 200,
      barbarians: false,
      mapGen: { script: "pangaea" },
    },
    Array.from({ length: numPlayers }, (_, i) => ({
      id: i + 1,
      name: `Bot-${i + 1}`,
      isBot: true,
    })),
  );
}

function withPlayerScores(view: PlayerView, scores: Record<number, number>): PlayerView {
  return {
    ...view,
    self: {
      ...view.self,
      score: scores[view.self.id] ?? view.self.score,
    },
    players: view.players.map((p) => ({
      ...p,
      score: scores[p.id] ?? p.score,
    })),
  };
}

describe("v0.9.4 AI Updates — Alliances, War Ratio, Escorts, MP, ZoC Screening & Veterancy", () => {
  test("tightened alliance gating rejects Cautious coalition alliances and top-2 rival alliances", () => {
    const state = makeBasicState(9401, 4);
    state.turn = 60;

    const rawView = buildPlayerView(state, 1);
    const view = withPlayerScores(rawView, { 1: 120, 2: 115, 3: 100, 4: 260 });
    expect(detectRunawayLeader(view)).toBe(4);

    // Incoming alliance from Cautious peer (even during runaway coalition) MUST be rejected
    const viewWithCautiousProposal: PlayerView = {
      ...view,
      treaties: [
        {
          id: 101,
          fromPlayerId: 2,
          toPlayerId: 1,
          createdTurn: 60,
          clauses: [{ kind: "alliance" }],
        },
      ],
    };
    const neighbors: NeighborAssessment[] = [
      {
        playerId: 2,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: 0,
        attitudeTier: "cautious",
        theirScore: 115,
        powerRatio: 1.05,
        nearestDist: 6,
        sameLandmass: true,
        visibleCities: [],
        visibleMilitary: 2,
      },
      {
        playerId: 4,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: -4,
        attitudeTier: "annoyed",
        theirScore: 260,
        powerRatio: 0.6,
        nearestDist: 8,
        sameLandmass: true,
        visibleCities: [],
        visibleMilitary: 4,
      },
    ];

    const draft = new OrderDraft(60);
    planSmartDiplomacy(
      draft,
      viewWithCautiousProposal,
      [],
      view.units.filter((u) => u.ownerId === 1),
      [],
      [],
      neighbors,
      null,
      new Set(),
      LEADERS.pericles.personality,
      "space_race",
      undefined,
      4,
    );
    const resp = draft.toTurnOrders().diplomacy?.respondTreaties?.find((o) => o.treatyId === 101);
    expect(resp).toBeDefined();
    expect(resp?.accept).toBe(false);

    // Top-2 score rivals should NOT ally each other when no spaceship has launched
    const viewTopTwo = withPlayerScores(rawView, { 1: 220, 2: 210, 3: 100, 4: 95 });
    const viewTopTwoProposal: PlayerView = {
      ...viewTopTwo,
      treaties: [
        {
          id: 102,
          fromPlayerId: 2,
          toPlayerId: 1,
          createdTurn: 60,
          clauses: [{ kind: "alliance" }],
        },
      ],
    };
    const friendlyTopTwo: NeighborAssessment[] = [
      {
        playerId: 2,
        relation: "peace",
        turnsLeft: 0,
        attitudeScore: 10,
        attitudeTier: "friendly",
        theirScore: 210,
        powerRatio: 1.05,
        nearestDist: 6,
        sameLandmass: true,
        visibleCities: [],
        visibleMilitary: 2,
      },
    ];
    const draft2 = new OrderDraft(60);
    planSmartDiplomacy(
      draft2,
      viewTopTwoProposal,
      [],
      viewTopTwo.units.filter((u) => u.ownerId === 1),
      [],
      [],
      friendlyTopTwo,
      null,
      new Set(),
      LEADERS.washington.personality,
      "space_race",
      undefined,
      null,
    );
    const resp2 = draft2.toTurnOrders().diplomacy?.respondTreaties?.find((o) => o.treatyId === 102);
    expect(resp2).toBeDefined();
    expect(resp2?.accept).toBe(false);
  });

  test("assessNeighbors reflects real military advantage instead of compressing powerRatio", () => {
    const state = makeBasicState(9402, 2);
    // Make contact between P1 and P2
    state.diplomacy.set("1:2", {
      state: "peace",
      turnsLeft: 0,
      openBorders: false,
    });

    // Give P1 a large army of 8 veteran Legions
    const p1Unit = [...state.units.values()].find((u) => u.ownerId === 1)!;
    for (let i = 0; i < 8; i++) {
      const id = state.nextUnitId++;
      state.units.set(id, {
        id,
        ownerId: 1,
        type: "legion",
        col: p1Unit.col,
        row: p1Unit.row,
        hp: 10,
        movesLeft: 6,
        veteranLevel: 1,
        fortified: false,
        homeCityId: null,
        transportId: null,
        workerTask: null,
        standingOrder: null,
        actedThisTurn: false,
      });
    }

    const view = withPlayerScores(buildPlayerView(state, 1), { 1: 60, 2: 60 });
    const landmasses = computeKnownLandmasses(view);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const neighbors = assessNeighbors(view, landmasses, ownCities, ownUnits);
    expect(neighbors.length).toBe(1);
    // With 8 veteran Legions against a score-60 rival, powerRatio must clearly exceed 2.0
    expect(neighbors[0]!.powerRatio).toBeGreaterThan(2.0);
  });

  test("computeCityMinGarrison and computeMilitaryDeficit account for Martial Law Military Police", () => {
    const state = makeBasicState(9403, 2);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "MPTest", []);
    const view = buildPlayerView(state, 1);
    const baseCity = view.cities.find((c) => c.ownerId === 1)!;
    const unhappyCity: CityView = {
      ...baseCity,
      size: 6,
      ownDetails: {
        ...baseCity.ownDetails!,
        summary: {
          ...baseCity.ownDetails!.summary,
          unhappyCitizens: 2,
          martialLawPacified: 1,
          inDisorder: true,
        },
      },
    };

    // Despotism allows up to 3 MP units (each pacifying 1 unhappy citizen)
    const minGarrison = computeCityMinGarrison(unhappyCity, "core", GOVERNMENTS.despotism, false);
    expect(minGarrison).toBe(3);

    const deficit = computeMilitaryDeficit(
      [unhappyCity],
      new Map([[unhappyCity.id, "core"]]),
      [],
      null,
      false,
      new Set(),
      "despotism",
    );
    // Desired defenders = 3 (MP) + 1 (homeland reserve) = 4
    expect(deficit.defender).toBeGreaterThanOrEqual(4);
  });

  test("Settler without escort waits instead of stepping outside own borders or auto_exploring", () => {
    const state = makeBasicState(9404, 2);
    const p1Settlers = [...state.units.values()].filter((u) => u.ownerId === 1 && u.type === "settlers");
    // Found capital with first settler, remove all P1 combat units so second settler has NO escort
    execFoundCity(state, 1, p1Settlers[0]!.id, "Home", []);
    for (const u of [...state.units.values()]) {
      if (u.ownerId === 1 && u.id !== p1Settlers[1]!.id) {
        state.units.delete(u.id);
      }
    }

    const view = buildPlayerView(state, 1);
    const landmasses = computeKnownLandmasses(view);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const draft = new OrderDraft(view.turn);
    const ordered = new Set<number>();

    planCivilianAndAutomationUnits(
      draft,
      view,
      ownCities,
      ownUnits,
      [],
      ordered,
      new Set(),
      [],
      false,
      landmasses,
      false,
    );

    const settlerOrder = draft.toTurnOrders().units.find((o) => o.unitId === p1Settlers[1]!.id);
    expect(settlerOrder).toBeDefined();
    // Never auto_explore a Settler
    expect(settlerOrder?.action?.kind).not.toBe("auto_explore");
    // If a path was issued, every step must remain strictly inside own borders
    if (settlerOrder?.path && settlerOrder.path.length > 0) {
      const nextTile = view.tiles[hexToIndex(settlerOrder.path[0]!, view.topology)];
      expect(nextTile?.ownerId).toBe(1);
    }
  });

  test("pickCityScreenCoord selects defensive terrain interposing between city and approaching enemies", () => {
    const state = makeBasicState(9405, 2);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Bastion", []);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;

    // Pick a passable land neighbor 2 hexes away for an approaching enemy
    const ring1 = hexNeighbors(city, state.topology).filter((h) => {
      const t = state.tiles[hexToIndex(h, state.topology)]!;
      return !TERRAINS[t.terrain].isWater && !TERRAINS[t.terrain].isImpassable;
    });
    expect(ring1.length).toBeGreaterThan(0);
    const interposeHex = ring1[0]!;
    state.tiles[hexToIndex(interposeHex, state.topology)]!.terrain = "hills";

    const enemyCoord = hexNeighbors(interposeHex, state.topology).find(
      (h) =>
        hexDistance(h, city, state.topology) === 2 &&
        !TERRAINS[state.tiles[hexToIndex(h, state.topology)]!.terrain].isWater,
    );
    expect(enemyCoord).toBeDefined();

    const view = buildPlayerView(state, 1);
    const cityView = view.cities.find((c) => c.id === city.id)!;
    const defender = view.units.find((u) => u.ownerId === 1 && u.type === "phalanx")!;
    const syntheticEnemy: UnitView = {
      ...defender,
      id: 9999,
      ownerId: 2,
      type: "horsemen",
      col: enemyCoord!.col,
      row: enemyCoord!.row,
    };

    const screen = pickCityScreenCoord(view, defender, cityView, [syntheticEnemy], [defender], new Set());
    expect(screen).not.toBeNull();
    expect(hexDistance(screen!, syntheticEnemy, view.topology)).toBeLessThan(
      hexDistance(cityView, syntheticEnemy, view.topology),
    );
  });

  test("veteran retreat thresholds, heal target selection, and no-upkeep Phalanx recycling protection", () => {
    expect(getVeteranRetreatHpPct(0)).toBe(0.4);
    expect(getVeteranRetreatHpPct(1)).toBe(0.55);
    expect(getVeteranRetreatHpPct(2)).toBe(0.6);

    const state = makeBasicState(9406, 2);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Haven", []);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const phalanx = ownUnits.find((u) => u.type === "phalanx")!;
    expect(phalanx.homeCityId).toBeNull();

    const healCoord = findNearestHealCoord(view, phalanx, ownCities);
    expect(healCoord).toEqual({ col: ownCities[0]!.col, row: ownCities[0]!.row });

    // Even if there are many units, planSurplusDefenderRecycling must NEVER disband no-upkeep (homeCityId === null) Phalanxes
    const draft = new OrderDraft(view.turn);
    const ordered = new Set<number>();
    const cityRoles = new Map([[ownCities[0]!.id, "core" as const]]);
    const extraNoUpkeep: UnitView[] = Array.from({ length: 12 }, (_, idx) => ({
      ...phalanx,
      id: 500 + idx,
      homeCityId: null,
    }));
    planSurplusDefenderRecycling(draft, view, ownCities, cityRoles, extraNoUpkeep, [], ordered);
    const disbands = draft.toTurnOrders().units.filter((o) => o.action?.kind === "disband");
    expect(disbands.length).toBe(0);
  });

  test("UnitGroupManager reserves same-hex Phalanx escort for Settler lockstep movement", () => {
    const state = makeBasicState(9407, 2);
    const settlers = [...state.units.values()].filter((u) => u.ownerId === 1 && u.type === "settlers");
    execFoundCity(state, 1, settlers[0]!.id, "Alpha", []);
    // Move second settler + 1 phalanx to an adjacent land tile outside the city
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const adj = hexNeighbors(city, state.topology).find(
      (h) => !TERRAINS[state.tiles[hexToIndex(h, state.topology)]!.terrain].isWater,
    )!;
    const phalanxes = [...state.units.values()].filter((u) => u.ownerId === 1 && u.type === "phalanx");
    settlers[1]!.col = adj.col;
    settlers[1]!.row = adj.row;
    phalanxes[1]!.col = adj.col;
    phalanxes[1]!.row = adj.row;

    const view = buildPlayerView(state, 1);
    const landmasses = computeKnownLandmasses(view);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const mgr = new UnitGroupManager();
    const draft = new OrderDraft(view.turn);
    const milOrdered = mgr.executeMilitaryGroups(
      draft,
      view,
      landmasses,
      ownCities,
      new Map([[ownCities[0]!.id, "core"]]),
      ownUnits,
      [],
      [],
      null,
      new Set(),
    );

    // The paired Phalanx on the Settler's hex should be reserved (NOT ordered away by military groups)
    expect(milOrdered.has(phalanxes[1]!.id)).toBe(false);
  });

  test("pickBestGovernmentSwitch enforces 20-turn revolution cooldown for advanced governments", () => {
    const state = makeBasicState(9408, 2);
    state.turn = 50;
    const p1 = state.players.get(1)!;
    p1.government = "monarchy";
    p1.knownTechs.add("monarchy");
    p1.knownTechs.add("the_republic");
    p1.knownTechs.add("democracy");
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Capital", []);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const known = new Set(view.self.knownTechs);

    // Within 20 turns of last revolution (turn 40 -> 50 = 10 turns), must NOT revolt again
    expect(pickBestGovernmentSwitch(view, known, ownCities, ownUnits, 0, LEADERS.pericles.personality, 40)).toBeNull();
  });
});
