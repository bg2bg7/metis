import { describe, expect, test } from "bun:test";
import {
  BARBARIAN_PLAYER_ID,
  BARBARIAN_RANSOM_GOLD,
  CULTURE_VICTORY_MIN_POINTS,
  evaluateSpaceship,
  hexNeighbors,
  hexToIndex,
  SINGLE_MOVE,
  UNIT_TYPES,
  type TechId,
} from "@arete/shared";
import {
  addSpaceshipPart,
  buildPlayerView,
  canBuildBuildingInCity,
  computeCityPlagueRiskPct,
  computeCityPollution,
  createEmptyTurnOrders,
  createGameState,
  evaluateVictoryConditions,
  execAttackUnit,
  execFoundCity,
  execLaunchSpaceship,
  execMoveUnit,
  execWorkTile,
  hashGameState,
  processCityDisastersAndPlague,
  processCityTurn,
  processClimateDegradation,
  resolveGoodyHutEntry,
  resolveTurn,
  setDiplomaticRelation,
  spawnBarbariansAt,
  type GameConfig,
  type GameEvent,
  type GameState,
  type TurnOrders,
} from "../src/index";

function makeBaseConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return {
    seed: 1234,
    width: 20,
    height: 14,
    wrapX: true,
    wrapY: false,
    turnMode: "wego",
    maxTurns: 100,
    ...overrides,
  };
}

function createTwoPlayerState(overrides: Partial<GameConfig> = {}): GameState {
  return createGameState(makeBaseConfig(overrides), [
    { id: 1, name: "Rome", isBot: false },
    { id: 2, name: "Greece", isBot: false },
  ]);
}

function foundFirstCityFor(state: GameState, playerId: number): number {
  const settler = [...state.units.values()].find((u) => u.ownerId === playerId && u.type === "settlers")!;
  const events: GameEvent[] = [];
  const res = execFoundCity(state, playerId, settler.id, undefined, events);
  expect(res.ok).toBe(true);
  const founded = events.find((e) => e.type === "city_founded");
  expect(founded).toBeDefined();
  return founded && founded.type === "city_founded" ? founded.cityId : -1;
}

describe("Milestone 5 — Space Race & All 5 Victory Modes", () => {
  test("Space Race enforces Apollo + 4 city buildings, auto-balances parts, launches, and wins on arrival", () => {
    const state = createTwoPlayerState({ barbarians: false, goodyHuts: false, disasters: false });
    const p1 = state.players.get(1)!;
    const cityId = foundFirstCityFor(state, 1);
    const city = state.cities.get(cityId)!;

    // Grant space techs
    for (const t of ["space_flight", "superconductors", "environmentalism"] as TechId[]) {
      p1.knownTechs.add(t);
    }

    // Without Apollo or required buildings -> rejected
    expect(canBuildBuildingInCity(state, city, p1, "space_structural").ok).toBe(false);

    // Add Apollo Program in world + required buildings (factory, library, university, research_lab)
    state.builtWonders.set("apollo_program", { cityId, ownerId: 1 });
    city.buildings.add("factory");
    city.buildings.add("library");
    city.buildings.add("university");
    city.buildings.add("research_lab");

    expect(canBuildBuildingInCity(state, city, p1, "space_structural").ok).toBe(true);
    expect(canBuildBuildingInCity(state, city, p1, "space_component").ok).toBe(true);
    expect(canBuildBuildingInCity(state, city, p1, "space_module").ok).toBe(true);

    // Build a repeatable space_structural via processCityTurn
    city.production = { kind: "building", id: "space_structural" };
    city.shieldStock = 150;
    const prodEvents = processCityTurn(state, city, p1);
    expect(p1.spaceship.structurals).toBe(1);
    expect(city.buildings.has("space_structural")).toBe(false); // repeatable, not stored in city.buildings
    expect(prodEvents.some((e) => e.type === "spaceship_part_built" && e.part === "structural")).toBe(true);

    // Auto-balanced part placement: add 4 more structurals, 2 components (propulsion+fuel), 3 modules (hab+life+solar)
    for (let i = 0; i < 4; i++) addSpaceshipPart(p1, "structural");
    expect(addSpaceshipPart(p1, "component")).toBe("propulsion");
    expect(addSpaceshipPart(p1, "component")).toBe("fuel");
    expect(addSpaceshipPart(p1, "module")).toBe("habitation");
    expect(addSpaceshipPart(p1, "module")).toBe("life_support");
    expect(addSpaceshipPart(p1, "module")).toBe("solar_panel");

    const evalRes = evaluateSpaceship(p1.spaceship);
    expect(evalRes.canLaunch).toBe(true);
    expect(evalRes.successPct).toBe(100);
    expect(evalRes.travelTurns).toBeGreaterThanOrEqual(4);

    // Launch via WeGo EmpireOrder
    const orders = new Map<number, TurnOrders>([
      [1, { ...createEmptyTurnOrders(state.turn), empire: { launchSpaceship: true } }],
      [2, createEmptyTurnOrders(state.turn)],
    ]);
    const launchRes = resolveTurn(state, orders);
    expect(p1.spaceship.launched).toBe(true);
    expect(p1.spaceship.arrivalTurn).toBeGreaterThan(state.turn);
    expect(launchRes.events.some((e) => e.type === "spaceship_launched" && e.playerId === 1)).toBe(true);

    // Advance until arrivalTurn -> Space Race Victory!
    while (!state.gameOver && state.turn <= (p1.spaceship.arrivalTurn ?? 0) + 2) {
      resolveTurn(
        state,
        new Map([
          [1, createEmptyTurnOrders(state.turn)],
          [2, createEmptyTurnOrders(state.turn)],
        ]),
      );
    }
    expect(state.gameOver).toBe(true);
    expect(state.victoryType).toBe("space_race");
    expect(state.winnerId).toBe(1);
    expect(state.winnerIds).toEqual([1]);
  });

  test("Capturing a player's capital destroys their spaceship", () => {
    const state = createTwoPlayerState({ barbarians: false, goodyHuts: false, disasters: false });
    const p1 = state.players.get(1)!;
    const capId = foundFirstCityFor(state, 1);
    const cap = state.cities.get(capId)!;
    expect(cap.buildings.has("palace")).toBe(true);

    // Assemble & launch P1's ship
    for (let i = 0; i < 5; i++) addSpaceshipPart(p1, "structural");
    addSpaceshipPart(p1, "component");
    addSpaceshipPart(p1, "component");
    addSpaceshipPart(p1, "module");
    addSpaceshipPart(p1, "module");
    addSpaceshipPart(p1, "module");
    expect(execLaunchSpaceship(state, 1, []).ok).toBe(true);
    expect(p1.spaceship.launched).toBe(true);

    // Clear P1 units at capital and move P2 warrior onto undefended capital while at war
    for (const u of [...state.units.values()]) {
      if (u.ownerId === 1 && u.col === cap.col && u.row === cap.row) {
        state.units.delete(u.id);
      }
    }
    setDiplomaticRelation(state, 1, 2, "war", 0);
    const adjLand = hexNeighbors(cap, state.topology).find(
      (h) => state.tiles[hexToIndex(h, state.topology)]!.terrain !== "ocean" &&
        state.tiles[hexToIndex(h, state.topology)]!.terrain !== "deep_ocean" &&
        state.tiles[hexToIndex(h, state.topology)]!.terrain !== "lake",
    )!;
    const p2Unit = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "warriors")!;
    p2Unit.col = adjLand.col;
    p2Unit.row = adjLand.row;
    p2Unit.movesLeft = 3 * SINGLE_MOVE;

    const events: GameEvent[] = [];
    const moveRes = execMoveUnit(state, 2, p2Unit.id, { col: cap.col, row: cap.row }, events);
    expect(moveRes.ok).toBe(true);
    expect(cap.ownerId).toBe(2);
    expect(p1.spaceship.launched).toBe(false);
    expect(p1.spaceship.structurals).toBe(0);
    expect(events.some((e) => e.type === "spaceship_destroyed" && e.playerId === 1 && e.reason === "capital_lost")).toBe(true);
  });

  test("Allied Victory triggers when all remaining alive normal players are mutually allied", () => {
    const state = createTwoPlayerState({ barbarians: true, goodyHuts: false, disasters: false });
    // Even with Barbarians alive in players map, Allied Victory counts only normal players
    setDiplomaticRelation(state, 1, 2, "alliance", 0);
    const events: GameEvent[] = [];
    evaluateVictoryConditions(state, events);
    expect(state.gameOver).toBe(true);
    expect(state.victoryType).toBe("allied");
    expect(state.winnerIds).toEqual([1, 2]);
    expect(events.some((e) => e.type === "game_over" && e.victoryType === "allied")).toBe(true);
  });

  test("Culture Victory requires >= 20,000 culture AND >= 2x second-best player", () => {
    const state = createTwoPlayerState({ barbarians: false, goodyHuts: false, disasters: false });
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;

    // 20,000 vs 12,000 -> NOT enough lead (< 24,000)
    p1.culture = CULTURE_VICTORY_MIN_POINTS;
    p2.culture = 12000;
    evaluateVictoryConditions(state, []);
    expect(state.gameOver).toBe(false);

    // 24,000 vs 12,000 -> exact 100% lead -> Culture Victory!
    p1.culture = 24000;
    const events: GameEvent[] = [];
    evaluateVictoryConditions(state, events);
    expect(state.gameOver).toBe(true);
    expect(state.victoryType).toBe("culture");
    expect(state.winnerId).toBe(1);
    expect(events.some((e) => e.type === "game_over" && e.victoryType === "culture")).toBe(true);
  });

  test("Turn-Limit Score Victory crowns highest-scoring normal player", () => {
    const state = createTwoPlayerState({ maxTurns: 5, barbarians: false, goodyHuts: false, disasters: false });
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("pottery");
    p1.knownTechs.add("writing");
    foundFirstCityFor(state, 1);

    state.turn = 6;
    const events: GameEvent[] = [];
    evaluateVictoryConditions(state, events);
    expect(state.gameOver).toBe(true);
    expect(state.victoryType).toBe("score");
    expect(state.winnerId).toBe(1);
  });
});

describe("Milestone 5 — Pollution, Global Warming & Nuclear Winter", () => {
  test("computes exact civ2civ3 city pollution and allows Transport to clean ocean pollution", () => {
    const state = createTwoPlayerState({ barbarians: false, goodyHuts: false, disasters: false });
    const p1 = state.players.get(1)!;
    const cityId = foundFirstCityFor(state, 1);
    const city = state.cities.get(cityId)!;
    city.size = 16;

    // Base: 30 shields -> 30 - 20 = 10
    expect(computeCityPollution(state, city, p1, 30)).toBe(10);

    // Add Factory (+25% pop -> 16 * 25% = 4) and Mfg Plant (+25% pop -> 16 * 50% = 8): 30 + 8 - 20 = 18
    city.buildings.add("factory");
    city.buildings.add("mfg_plant");
    expect(computeCityPollution(state, city, p1, 30)).toBe(18);

    // Add Mass Transit (-50% pop -> cancels Factory + Mfg Plant): 30 + 0 - 20 = 10
    city.buildings.add("mass_transit");
    expect(computeCityPollution(state, city, p1, 30)).toBe(10);

    // Add Solar Plant (-75% prod -> floor(30 * 25%)=7) -> max(0, 7 - 20) = 0
    city.buildings.add("solar_plant");
    expect(computeCityPollution(state, city, p1, 30)).toBe(0);

    // Transport can clean ocean pollution (civ2civ3 rule)
    const oceanTile = state.tiles.find((t) => t.terrain === "ocean");
    if (oceanTile) {
      oceanTile.extras.add("pollution");
      const transportId = state.nextUnitId++;
      state.units.set(transportId, {
        id: transportId,
        type: "transport",
        ownerId: 1,
        col: oceanTile.col,
        row: oceanTile.row,
        hp: UNIT_TYPES.transport.hitpoints,
        movesLeft: UNIT_TYPES.transport.moveRate * SINGLE_MOVE,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: false,
        homeCityId: null,
        workerTask: null,
      });
      const res = execWorkTile(state, 1, transportId, "clean_pollution");
      expect(res.ok).toBe(true);
    }
  });

  test("triggers Global Warming from pollution and Nuclear Winter from fallout", () => {
    const state = createTwoPlayerState({ barbarians: false, goodyHuts: false, disasters: false });

    // Place pollution on 25 tiles to cross map warming threshold in 1 turn
    let added = 0;
    for (const t of state.tiles) {
      if (t.terrain === "grassland" || t.terrain === "plains") {
        t.extras.add("pollution");
        added++;
        if (added >= 25) break;
      }
    }
    const gwEvents: GameEvent[] = [];
    processClimateDegradation(state, gwEvents);
    expect(state.globalWarmingEvents).toBe(1);
    expect(gwEvents.some((e) => e.type === "global_warming" && e.changedTiles > 0)).toBe(true);

    // Now test Nuclear Winter from fallout
    for (const t of state.tiles) t.extras.delete("pollution");
    let falloutAdded = 0;
    for (const t of state.tiles) {
      if (t.terrain === "grassland" || t.terrain === "plains" || t.terrain === "tundra") {
        t.extras.add("fallout");
        falloutAdded++;
        if (falloutAdded >= 25) break;
      }
    }
    const nwEvents: GameEvent[] = [];
    processClimateDegradation(state, nwEvents);
    expect(state.nuclearWinterEvents).toBe(1);
    expect(nwEvents.some((e) => e.type === "nuclear_winter" && e.changedTiles > 0)).toBe(true);
  });
});

describe("Milestone 5 — Goody Huts, Barbarians & City Disasters", () => {
  test("Goody Huts seed deterministically, resolve on entry, and frighten on air overflight", () => {
    const state = createTwoPlayerState({ goodyHuts: true, barbarians: true, disasters: false });
    const huts = state.tiles.filter((t) => t.extras.has("hut"));
    expect(huts.length).toBeGreaterThanOrEqual(2);

    // Land unit enters hut -> hut consumed and hut_entered event emitted
    const hutTile = huts[0]!;
    const explorer = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "explorer")!;
    explorer.col = hutTile.col;
    explorer.row = hutTile.row;
    const events: GameEvent[] = [];
    resolveGoodyHutEntry(state, explorer, events);
    expect(hutTile.extras.has("hut")).toBe(false);
    expect(events.some((e) => e.type === "hut_entered" && e.playerId === 1)).toBe(true);

    // Air unit overflight frightens tribe
    const hutTile2 = huts[1]!;
    const fighterId = state.nextUnitId++;
    const fighter = {
      id: fighterId,
      type: "fighter" as const,
      ownerId: 1,
      col: hutTile2.col,
      row: hutTile2.row,
      hp: UNIT_TYPES.fighter.hitpoints,
      movesLeft: UNIT_TYPES.fighter.moveRate * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
      fuelLeft: 1,
    };
    state.units.set(fighterId, fighter);
    const airEvents: GameEvent[] = [];
    resolveGoodyHutEntry(state, fighter, airEvents);
    expect(hutTile2.extras.has("hut")).toBe(false);
    expect(airEvents.some((e) => e.type === "hut_entered" && e.outcome === "frightened")).toBe(true);
  });

  test("Engine-owned Barbarians (playerId=0) are excluded from playerOrder and award 100g leader ransom", () => {
    const state = createTwoPlayerState({ barbarians: true, goodyHuts: false, disasters: false });
    expect(state.playerOrder).toEqual([1, 2]);
    expect(state.players.get(BARBARIAN_PLAYER_ID)?.isBarbarian).toBe(true);

    const p1 = state.players.get(1)!;
    const startGold = p1.gold;
    const warrior = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "warriors")!;
    const adjLand = hexNeighbors(warrior, state.topology).find(
      (h) => !["ocean", "deep_ocean", "lake"].includes(state.tiles[hexToIndex(h, state.topology)]!.terrain),
    )!;

    // Spawn a lone Barbarian Leader adjacent to P1 warrior and capture it
    const spawned = spawnBarbariansAt(state, adjLand, 0, true, []);
    const leader = spawned.find((u) => u.type === "barbarian_leader")!;
    expect(leader).toBeDefined();
    leader.col = adjLand.col;
    leader.row = adjLand.row;

    const events: GameEvent[] = [];
    const atkRes = execAttackUnit(state, 1, warrior.id, adjLand, events);
    expect(atkRes.ok).toBe(true);
    expect(p1.gold).toBe(startGold + BARBARIAN_RANSOM_GOLD);
    expect(events.some((e) => e.type === "barbarian_ransom" && e.gold === BARBARIAN_RANSOM_GOLD)).toBe(true);
  });

  test("City Disasters & Plague respect civ2civ3 health reductions and GameConfig toggle", () => {
    // High disasterFrequency to guarantee deterministic trigger in test
    const state = createTwoPlayerState({
      barbarians: false,
      goodyHuts: false,
      disasters: true,
      disasterFrequency: 100000,
    });
    const p1 = state.players.get(1)!;
    const cityId = foundFirstCityFor(state, 1);
    const city = state.cities.get(cityId)!;
    city.size = 10;
    city.shieldStock = 50;
    city.foodStock = 40;
    city.buildings.add("marketplace");
    city.buildings.add("mfg_plant");
    city.buildings.add("nuclear_plant");

    const centerTile = state.tiles[hexToIndex(city, state.topology)]!;
    centerTile.terrain = "hills";
    centerTile.extras.add("river");

    // Verify health reductions lower plague risk
    const riskBefore = computeCityPlagueRiskPct(state, city, p1);
    expect(riskBefore).toBeGreaterThan(0);
    city.buildings.add("aqueduct");
    city.buildings.add("sewer_system");
    p1.knownTechs.add("medicine");
    const riskAfter = computeCityPlagueRiskPct(state, city, p1);
    expect(riskAfter).toBeLessThan(riskBefore);

    const events: GameEvent[] = [];
    processCityDisastersAndPlague(state, city, p1, events);
    // Fire may have destroyed nuclear_plant before nuclear_accident checked; re-add to test nuclear_accident too
    if (!city.buildings.has("nuclear_plant")) {
      city.buildings.add("nuclear_plant");
      processCityDisastersAndPlague(state, city, p1, events);
    }
    const kinds = new Set(events.filter((e) => e.type === "city_disaster").map((e) => e.kind));
    expect(kinds.has("earthquake")).toBe(true);
    expect(kinds.has("flood")).toBe(true);
    expect(kinds.has("fire")).toBe(true);
    expect(kinds.has("industrial_accident")).toBe(true);
    expect(kinds.has("nuclear_accident")).toBe(true);

    // Disabled config produces zero disasters
    const offState = createTwoPlayerState({ disasters: false, disasterFrequency: 100000 });
    const offCityId = foundFirstCityFor(offState, 1);
    const offCity = offState.cities.get(offCityId)!;
    offCity.size = 12;
    const offEvents: GameEvent[] = [];
    processCityDisastersAndPlague(offState, offCity, offState.players.get(1)!, offEvents);
    expect(offEvents.length).toBe(0);
  });

  test("All Milestone 5 systems preserve bit-identical determinism via hashGameState()", () => {
    const runSim = () => {
      const s = createTwoPlayerState({ seed: 777, goodyHuts: true, barbarians: true, disasters: true, globalWarming: true });
      for (let t = 0; t < 10; t++) {
        resolveTurn(
          s,
          new Map([
            [1, createEmptyTurnOrders(s.turn)],
            [2, createEmptyTurnOrders(s.turn)],
          ]),
        );
      }
      const view = buildPlayerView(s, 1);
      expect(view.maxTurns).toBe(100);
      expect(view.self.spaceship).toBeDefined();
      return hashGameState(s);
    };

    expect(runSim()).toBe(runSim());
  });
});
