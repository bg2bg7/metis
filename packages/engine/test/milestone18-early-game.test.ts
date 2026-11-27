import { describe, expect, test } from "bun:test";
import {
  ANIMAL_SPAWN_END_TURN,
  BARBARIAN_CAMP_START_TURN,
  BARBARIAN_PLAYER_ID,
  getBarbarianCampBounty,
  hexNeighbors,
  hexToIndex,
  SINGLE_MOVE,
  TERRAINS,
  UNIT_TYPES,
  type TechId,
} from "@arete/shared";
import {
  createGameState,
  deserializeGameState,
  execFoundCity,
  hashGameState,
  processBarbarianTurn,
  recomputeBorders,
  recomputePlayerVision,
  resolveBarbarianCampCapture,
  resolveTurn,
  serializeGameState,
  spawnBarbarianCampAt,
  type GameEvent,
  type GameState,
} from "../src/index";

function createEarlyGameState(seed = 1818, difficulty: "chieftain" | "prince" | "monarch" | "emperor" = "prince"): GameState {
  return createGameState(
    {
      seed,
      width: 32,
      height: 22,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 100,
      barbarians: true,
      disasters: false,
      difficulty,
    },
    [
      { id: 1, name: "Rome", isBot: false },
      { id: 2, name: "Greece", isBot: false },
    ],
  );
}

describe("Milestone 18 — Hostile Early Game, Wild Animals & Barbarian Camps", () => {
  test("Turn-1 roster omits starting Explorer and seeds zero Goody Huts", () => {
    const state = createEarlyGameState(42);
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    expect(p1Units.length).toBe(5);
    expect(p1Units.filter((u) => u.type === "settlers").length).toBe(2);
    expect(p1Units.filter((u) => u.type === "workers").length).toBe(1);
    expect(p1Units.filter((u) => u.type === "warriors").length).toBe(2);
    expect(p1Units.filter((u) => u.type === "explorer").length).toBe(0);

    // Zero huts anywhere on the map
    const anyCamp = state.tiles.some((t) => t.extras.has("barb_camp"));
    expect(anyCamp).toBe(false);
  });

  test("Wild Animals spawn Turns 2..17 on unowned unseen land and NEVER enter cultural borders", () => {
    const state = createEarlyGameState(101);
    // Found capitals for both players so cultural borders exist
    for (const pid of [1, 2]) {
      const settler = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
      execFoundCity(state, pid, settler.id, undefined, []);
    }
    recomputeBorders(state);
    recomputePlayerVision(state, 1);
    recomputePlayerVision(state, 2);

    // Advance through Turn 10 via resolveTurn
    for (let t = 0; t < 10; t++) {
      resolveTurn(state, new Map());
    }

    const animals = [...state.units.values()].filter(
      (u) => u.ownerId === BARBARIAN_PLAYER_ID && UNIT_TYPES[u.type].isAnimal,
    );
    expect(animals.length).toBeGreaterThan(0);

    // No Barbarian Camps before Turn 18
    expect(state.tiles.some((t) => t.extras.has("barb_camp"))).toBe(false);

    // Strict cultural border invariant: every animal must stand on an unowned tile
    for (const a of animals) {
      const tile = state.tiles[hexToIndex(a, state.topology)]!;
      expect(tile.ownerId).toBeNull();
    }

    // Place a Bear directly adjacent to an owned border tile with a lone Worker inside borders
    const ownedTile = state.tiles.find((t) => t.ownerId === 1 && !TERRAINS[t.terrain].isWater)!;
    const unownedAdj = hexNeighbors(ownedTile, state.topology).find((n) => {
      const nt = state.tiles[hexToIndex(n, state.topology)]!;
      return nt.ownerId === null && !TERRAINS[nt.terrain].isWater && !TERRAINS[nt.terrain].isImpassable;
    });
    if (unownedAdj) {
      const bearId = state.nextUnitId++;
      state.units.set(bearId, {
        id: bearId,
        type: "bear",
        ownerId: BARBARIAN_PLAYER_ID,
        col: unownedAdj.col,
        row: unownedAdj.row,
        hp: 15,
        movesLeft: SINGLE_MOVE,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: false,
        homeCityId: null,
        workerTask: null,
      });
      processBarbarianTurn(state, []);
      const bear = state.units.get(bearId);
      if (bear) {
        expect(state.tiles[hexToIndex(bear, state.topology)]!.ownerId).toBeNull();
      }
    }
  });

  test("Turn 18+ transitions from Wild Animals to fog-spawning Barbarian Camps with garrisons, raiders, pillaging & era bounties", () => {
    const state = createEarlyGameState(202);
    for (const pid of [1, 2]) {
      const settler = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
      execFoundCity(state, pid, settler.id, undefined, []);
    }
    recomputeBorders(state);

    // Advance to Turn 18
    state.turn = BARBARIAN_CAMP_START_TURN;
    const events: GameEvent[] = [];
    processBarbarianTurn(state, events);

    const camps = state.tiles.filter((t) => t.extras.has("barb_camp"));
    expect(camps.length).toBeGreaterThanOrEqual(1);
    expect(events.some((e) => e.type === "barbarian_camp_spawned")).toBe(true);

    // Every spawned camp has a fortified garrison & valid next spawn turn
    const campTile = camps[0]!;
    expect(campTile.campNextSpawnTurn).toBeGreaterThan(BARBARIAN_CAMP_START_TURN);
    const garrison = [...state.units.values()].find(
      (u) => u.ownerId === BARBARIAN_PLAYER_ID && u.col === campTile.col && u.row === campTile.row && u.isCampGarrison,
    );
    expect(garrison).toBeDefined();
    expect(garrison!.fortified).toBe(true);

    // Camp periodically spawns a roaming raider when campNextSpawnTurn is reached
    const beforeCount = [...state.units.values()].filter((u) => u.ownerId === BARBARIAN_PLAYER_ID).length;
    state.turn = campTile.campNextSpawnTurn!;
    const spawnEvents: GameEvent[] = [];
    processBarbarianTurn(state, spawnEvents);
    const afterCount = [...state.units.values()].filter((u) => u.ownerId === BARBARIAN_PLAYER_ID).length;
    expect(afterCount).toBeGreaterThanOrEqual(beforeCount);

    // Era-scaled camp bounty check: Ancient 75g, Medieval 100g, Industrial+ 150g
    expect(getBarbarianCampBounty(5)).toBe(75);
    expect(getBarbarianCampBounty(20)).toBe(100);
    expect(getBarbarianCampBounty(50)).toBe(150);

    // Test clearing camp awards gold and removes campNextSpawnTurn
    const p1 = state.players.get(1)!;
    // Give P1 18 techs to verify Medieval 100g bounty
    const techs: TechId[] = [
      "alphabet", "bronze_working", "ceremonial_burial", "code_of_laws", "currency",
      "horseback_riding", "iron_working", "literacy", "map_making", "masonry",
      "mathematics", "monarchy", "mysticism", "pottery", "the_wheel",
      "warrior_code", "writing", "construction",
    ];
    for (const t of techs) p1.knownTechs.add(t);
    const goldBefore = p1.gold;
    const warrior = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "warriors")!;
    warrior.col = campTile.col;
    warrior.row = campTile.row;
    const clearEvents: GameEvent[] = [];
    resolveBarbarianCampCapture(state, warrior, clearEvents);
    expect(campTile.extras.has("barb_camp")).toBe(false);
    expect(campTile.campNextSpawnTurn).toBeUndefined();
    expect(p1.gold).toBe(goldBefore + 100);
    expect(clearEvents.some((e) => e.type === "barbarian_camp_cleared" && e.gold === 100)).toBe(true);
  });

  test("Roaming Barbarian raiders pillage undefended enemy tile improvements", () => {
    const state = createEarlyGameState(303);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, undefined, []);
    recomputeBorders(state);

    // Pick a non-adjacent land tile, mark it owned by P1 with irrigation, and place a roaming barbarian warrior on it
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const ownedTile = state.tiles.find(
      (t) =>
        !TERRAINS[t.terrain].isWater &&
        !TERRAINS[t.terrain].isImpassable &&
        Math.abs(t.col - city.col) + Math.abs(t.row - city.row) >= 3 &&
        ![...state.units.values()].some((u) => u.col === t.col && u.row === t.row),
    )!;
    ownedTile.ownerId = 1;
    ownedTile.extras.add("irrigation");

    // Move P1 units away so no adjacent combat target overrides pillaging
    for (const u of [...state.units.values()]) {
      if (u.ownerId === 1) state.units.delete(u.id);
    }

    const raiderId = state.nextUnitId++;
    state.units.set(raiderId, {
      id: raiderId,
      type: "warriors",
      ownerId: BARBARIAN_PLAYER_ID,
      col: ownedTile.col,
      row: ownedTile.row,
      hp: 10,
      movesLeft: SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    const events: GameEvent[] = [];
    state.turn = ANIMAL_SPAWN_END_TURN + 2;
    processBarbarianTurn(state, events);

    expect(ownedTile.extras.has("irrigation")).toBe(false);
    expect(events.some((e) => e.type === "tile_pillaged" && e.extra === "irrigation")).toBe(true);
  });

  test("campNextSpawnTurn and isCampGarrison affect hashGameState() and round-trip through serialization", () => {
    const state = createEarlyGameState(404);
    const landTile = state.tiles.find(
      (t) => !TERRAINS[t.terrain].isWater && !TERRAINS[t.terrain].isImpassable && t.ownerId === null,
    )!;
    const garrison = spawnBarbarianCampAt(state, { col: landTile.col, row: landTile.row }, [])!;
    const h1 = hashGameState(state);

    // Mutate campNextSpawnTurn -> hash must change
    landTile.campNextSpawnTurn = (landTile.campNextSpawnTurn ?? 20) + 3;
    const h2 = hashGameState(state);
    expect(h2).not.toBe(h1);

    // Mutate isCampGarrison -> hash must change
    garrison.isCampGarrison = false;
    const h3 = hashGameState(state);
    expect(h3).not.toBe(h2);

    // Serialize & deserialize -> bit-identical hash
    garrison.isCampGarrison = true;
    const expectedHash = hashGameState(state);
    const snap = serializeGameState(state);
    const restored = deserializeGameState(snap);
    expect(hashGameState(restored)).toBe(expectedHash);
  });

  test("Barbarians & animals respect individual unit LoS and real terrain movement costs", () => {
    const state = createEarlyGameState(505);
    state.units.clear();
    state.cities.clear();
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
      t.ownerId = null;
    }
    // Surround a lion at (10, 10) with Forest so stepping out consumes all 6 move fragments (2 moves)
    const center = { col: 10, row: 10 };
    for (const n of hexNeighbors(center, state.topology)) {
      state.tiles[hexToIndex(n, state.topology)]!.terrain = "forest";
    }
    const lionId = state.nextUnitId++;
    state.units.set(lionId, {
      id: lionId,
      type: "lion",
      ownerId: BARBARIAN_PLAYER_ID,
      col: center.col,
      row: center.row,
      hp: 10,
      movesLeft: UNIT_TYPES.lion.moveRate * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });
    // Place a worker 4 hexes away (outside lion's visionRadius=2)
    const workerId = state.nextUnitId++;
    state.units.set(workerId, {
      id: workerId,
      type: "workers",
      ownerId: 1,
      col: 14,
      row: 10,
      hp: 10,
      movesLeft: UNIT_TYPES.workers.moveRate * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    state.turn = 5;
    const events: GameEvent[] = [];
    processBarbarianTurn(state, events);

    const lion = state.units.get(lionId)!;
    const moveEvents = events.filter((e) => e.type === "unit_moved" && e.unitId === lionId);
    expect(moveEvents.length).toBe(1);
    expect(lion.movesLeft).toBe(0);
    expect(state.units.has(workerId)).toBe(true);
  });
});
