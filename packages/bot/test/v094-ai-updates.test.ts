import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  type CityView,
  createGameState,
  execDeclareWar,
  execFoundCity,
  execPillageTile,
  type GameEvent,
  OrderDraft,
  type PlayerView,
  recomputePlayerVision,
  resolveTurn,
  setDiplomaticRelation,
  type UnitView,
} from "@metis/engine";
import { GOVERNMENTS, hexDistance, hexNeighbors, hexToIndex, LEADERS, TERRAINS } from "@metis/shared";
import { orderAssaultGroup } from "../src/assault-ops";
import { planCivilianAndAutomationUnits } from "../src/civilians";
import { detectRunawayLeader, planSmartDiplomacy } from "../src/diplomacy";
import { planSurplusDefenderRecycling } from "../src/economy";
import { findNearestHealCoord, getVeteranRetreatHpPct, pickCityScreenCoord } from "../src/land-tactics";
import { computeCityMinGarrison, computeMilitaryDeficit } from "../src/military-deficit";
import { chooseCityGovernorFocus } from "../src/production";
import { computeKnownLandmasses } from "../src/tactics";
import { type UnitGroup, UnitGroupManager } from "../src/unit-groups";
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

  test("execPillageTile and resolveSimultaneousTurn pillage enemy improvements at war and reject peaceful/own tiles", () => {
    const state = makeBasicState(9409, 2);
    const p1Settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const p2Settler = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "settlers")!;
    execFoundCity(state, 1, p1Settler.id, "Rome", []);
    execFoundCity(state, 2, p2Settler.id, "Carthage", []);

    const p2City = [...state.cities.values()].find((c) => c.ownerId === 2)!;
    const targetHex = hexNeighbors(p2City, state.topology).find(
      (h) => !TERRAINS[state.tiles[hexToIndex(h, state.topology)]!.terrain].isWater,
    )!;
    const tile = state.tiles[hexToIndex(targetHex, state.topology)]!;
    tile.ownerId = 2;
    tile.extras.add("irrigation");
    tile.extras.add("road");

    const raider = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "phalanx")!;
    raider.col = targetHex.col;
    raider.row = targetHex.row;
    raider.movesLeft = 4;

    // At peace / no_contact: must reject
    setDiplomaticRelation(state, 1, 2, "peace");
    const peaceRes = execPillageTile(state, 1, raider.id, []);
    expect(peaceRes.ok).toBe(false);

    // Declare war: pillage removes highest-priority extra (irrigation before road), awards gold, and emits tile_pillaged
    execDeclareWar(state, 1, 2, []);
    const goldBefore = state.players.get(1)!.gold;
    const events: GameEvent[] = [];
    const warRes = execPillageTile(state, 1, raider.id, events);
    expect(warRes.ok).toBe(true);
    expect(tile.extras.has("irrigation")).toBe(false);
    expect(tile.extras.has("road")).toBe(true);
    expect(state.players.get(1)!.gold).toBe(goldBefore + 15);
    expect(raider.movesLeft).toBe(3);
    expect(events.some((e) => e.type === "tile_pillaged" && e.extra === "irrigation" && e.goldGained === 15)).toBe(
      true,
    );

    // Resolve via simultaneous turn order to pillage the remaining road (+5 gold)
    const d1 = new OrderDraft(state.turn);
    d1.setUnitOrder({ unitId: raider.id, action: { kind: "pillage" } });
    const d2 = new OrderDraft(state.turn);
    const res = resolveTurn(
      state,
      new Map([
        [1, d1.toTurnOrders()],
        [2, d2.toTurnOrders()],
      ]),
    );
    expect(tile.extras.has("road")).toBe(false);
    expect(res.events.some((e) => e.type === "tile_pillaged" && e.extra === "road" && e.goldGained === 5)).toBe(true);
  });

  test("idle late-game Settler disbands in city when no valid city sites remain", () => {
    const state = makeBasicState(9410, 2);
    state.turn = 80;
    const settlers = [...state.units.values()].filter((u) => u.ownerId === 1 && u.type === "settlers");
    execFoundCity(state, 1, settlers[0]!.id, "Cap", []);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    // Place second settler inside the city and convert all other land tiles to ocean so zero sites exist
    settlers[1]!.col = city.col;
    settlers[1]!.row = city.row;
    const cityIdx = hexToIndex(city, state.topology);
    for (let i = 0; i < state.tiles.length; i++) {
      if (i !== cityIdx) {
        state.tiles[i]!.terrain = "ocean";
      }
    }

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const draft = new OrderDraft(view.turn);
    const ordered = new Set<number>();
    planCivilianAndAutomationUnits(draft, view, ownCities, ownUnits, [], ordered, new Set());

    const settlerOrder = draft.toTurnOrders().units.find((o) => o.unitId === settlers[1]!.id);
    expect(settlerOrder?.action?.kind).toBe("disband");
  });

  test("orderAssaultGroup pillages enemy-owned improved tiles during active war", () => {
    const state = makeBasicState(9411, 2);
    const p1Settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const p2Settler = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "settlers")!;
    execFoundCity(state, 1, p1Settler.id, "Athens", []);
    execFoundCity(state, 2, p2Settler.id, "Sparta", []);
    setDiplomaticRelation(state, 1, 2, "war");

    const p2City = [...state.cities.values()].find((c) => c.ownerId === 2)!;
    const tileHex = hexNeighbors(p2City, state.topology).find(
      (h) => !TERRAINS[state.tiles[hexToIndex(h, state.topology)]!.terrain].isWater,
    )!;
    const tile = state.tiles[hexToIndex(tileHex, state.topology)]!;
    tile.ownerId = 2;
    tile.extras.add("mine");

    // Put a friendly raider on the enemy improved tile and a strong enemy defender inside Sparta
    const raider = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "phalanx")!;
    raider.type = "horsemen";
    raider.col = tileHex.col;
    raider.row = tileHex.row;
    raider.movesLeft = 4;
    const p2Units = [...state.units.values()].filter((u) => u.ownerId === 2);
    const p2Def = p2Units.find((u) => u.type === "phalanx")!;
    for (const u of p2Units) {
      if (u.id !== p2Def.id) state.units.delete(u.id);
    }
    p2Def.type = "riflemen";
    p2Def.hp = 20;
    p2Def.col = p2City.col;
    p2Def.row = p2City.row;
    p2Def.fortified = true;
    recomputePlayerVision(state, 1);

    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const enemyUnits = view.units.filter((u) => u.ownerId === 2);
    const enemyCities = view.cities.filter((c) => c.ownerId === 2);
    const raiderView = ownUnits.find((u) => u.id === raider.id)!;

    const group: UnitGroup = {
      id: 1,
      kind: "assault",
      targetPlayerId: 2,
      targetCityId: p2City.id,
      targetAssaultSize: 4,
      objective: { col: p2City.col, row: p2City.row },
      rallyCoord: { col: tileHex.col, row: tileHex.row },
      regroupCoord: { col: tileHex.col, row: tileHex.row },
      memberIds: [raider.id],
      state: "besieging",
    };

    const draft = new OrderDraft(view.turn);
    const ordered = new Set<number>();
    orderAssaultGroup(
      draft,
      view,
      group,
      [raiderView],
      ownCities,
      ownUnits,
      enemyUnits,
      enemyCities,
      new Set(),
      ordered,
    );

    const raiderOrder = draft.toTurnOrders().units.find((o) => o.unitId === raider.id);
    expect(raiderOrder?.action?.kind).toBe("pillage");
  });

  test("chooseCityGovernorFocus switches size-6 core cities to production during war/mobilize", () => {
    const state = makeBasicState(9412, 2);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Forge", []);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    city.size = 6;
    const view = buildPlayerView(state, 1);
    const cityView = view.cities.find((c) => c.id === city.id)!;

    expect(chooseCityGovernorFocus(view, cityView, "core", "war")).toBe("production");
    expect(chooseCityGovernorFocus(view, cityView, "core", "mobilize")).toBe("production");
    expect(chooseCityGovernorFocus(view, cityView, "fringe", "war")).toBe("production");
  });
});
