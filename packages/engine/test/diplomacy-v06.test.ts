import { describe, expect, test } from "bun:test";
import { DIPLO_MEMORY_DECAY_INTERVAL, GPT_TREATY_TURNS, TREATY_PROPOSAL_EXPIRY_TURNS } from "@metis/shared";
import {
  advanceDiplomacyTurn,
  computeDiplomaticAttitude,
  createGameState,
  deserializeGameState,
  diploKey,
  execCancelOpenBorders,
  execDeclareWar,
  execFoundCity,
  execMoveUnit,
  execProposeTreaty,
  execRespondTreaty,
  type GameEvent,
  getDirectedDiploMemory,
  hashGameState,
  hasOpenBorders,
  migrateSave,
  mutateDirectedDiploMemory,
  OrderDraft,
  parseTurnOrders,
  recomputeBorders,
  SAVE_FORMAT_VERSION,
  serializeGameState,
  setDiplomaticRelation,
} from "../src";

function makeTwoPlayerState(seed = 101) {
  const state = createGameState(
    {
      seed,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 200,
      barbarians: false,
    },
    [
      { id: 1, name: "Rome", isBot: false },
      { id: 2, name: "Egypt", isBot: false },
    ],
  );
  setDiplomaticRelation(state, 1, 2, "peace", 0);
  return state;
}

describe("v0.6-alpha Engine Diplomacy Depth & OrderDraft Redo", () => {
  test("chained tech trades succeed regardless of clause order, and missing prereqs still fail", () => {
    const state = makeTwoPlayerState(101);
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.knownTechs.clear();
    p2.knownTechs.clear();
    p1.knownTechs.add("alphabet");
    p1.knownTechs.add("writing"); // requires alphabet

    const events: GameEvent[] = [];
    // Dependent tech listed BEFORE prerequisite tech
    const propRes = execProposeTreaty(
      state,
      1,
      2,
      [
        { kind: "tech", fromPlayerId: 1, toPlayerId: 2, techId: "writing" },
        { kind: "tech", fromPlayerId: 1, toPlayerId: 2, techId: "alphabet" },
      ],
      events,
    );
    expect(propRes.ok).toBe(true);
    const tid = state.nextTreatyId - 1;
    const accRes = execRespondTreaty(state, 2, tid, true, events);
    expect(accRes.ok).toBe(true);
    expect(p2.knownTechs.has("alphabet")).toBe(true);
    expect(p2.knownTechs.has("writing")).toBe(true);

    // Missing prereq (literacy requires writing + code_of_laws) must fail
    p1.knownTechs.add("code_of_laws");
    p1.knownTechs.add("literacy");
    execProposeTreaty(state, 1, 2, [{ kind: "tech", fromPlayerId: 1, toPlayerId: 2, techId: "literacy" }], events);
    const tid2 = state.nextTreatyId - 1;
    const failRes = execRespondTreaty(state, 2, tid2, true, events);
    expect(failRes.ok).toBe(false);
    expect(p2.knownTechs.has("literacy")).toBe(false);
  });

  test("treaty proposals expire silently after TREATY_PROPOSAL_EXPIRY_TURNS without rejection penalty", () => {
    const state = makeTwoPlayerState(102);
    const events: GameEvent[] = [];
    execProposeTreaty(state, 1, 2, [{ kind: "open_borders" }], events);
    const tid = state.nextTreatyId - 1;
    expect(state.treaties.has(tid)).toBe(true);

    for (let i = 0; i < TREATY_PROPOSAL_EXPIRY_TURNS - 1; i++) {
      state.turn += 1;
      advanceDiplomacyTurn(state, events);
      expect(state.treaties.has(tid)).toBe(true);
    }

    state.turn += 1;
    advanceDiplomacyTurn(state, events);
    expect(state.treaties.has(tid)).toBe(false);
    expect(events.some((e) => e.type === "treaty_expired" && e.treatyId === tid)).toBe(true);
    expect(getDirectedDiploMemory(state, 1, 2).treatiesRejected).toBe(0);
  });

  test("negative DirectedDiploMemory decays every DIPLO_MEMORY_DECAY_INTERVAL non-war turns and resets on war", () => {
    const state = makeTwoPlayerState(103);
    const events: GameEvent[] = [];
    mutateDirectedDiploMemory(state, 2, 1, (m) => {
      m.warDeclarations = 2;
      m.brokenCeaseFires = 1;
      m.spiesCaught = 1;
      m.treatiesRejected = 2;
    });

    for (let i = 0; i < DIPLO_MEMORY_DECAY_INTERVAL - 1; i++) {
      advanceDiplomacyTurn(state, events);
    }
    expect(getDirectedDiploMemory(state, 2, 1).warDeclarations).toBe(2);

    advanceDiplomacyTurn(state, events);
    const decayed = getDirectedDiploMemory(state, 2, 1);
    expect(decayed.warDeclarations).toBe(1);
    expect(decayed.brokenCeaseFires).toBe(0);
    expect(decayed.spiesCaught).toBe(0);
    expect(decayed.treatiesRejected).toBe(1);

    // Declaring war resets nonWarTurns
    execDeclareWar(state, 1, 2, events);
    expect(getDirectedDiploMemory(state, 2, 1).nonWarTurns).toBe(0);
  });

  test("Gold-Per-Turn (GPT) runs for 20 turns, cancels on insolvency, and cancels on war", () => {
    const state = makeTwoPlayerState(104);
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.gold = 200;
    p2.gold = 50;
    const events: GameEvent[] = [];

    execProposeTreaty(
      state,
      1,
      2,
      [{ kind: "gold_per_turn", fromPlayerId: 1, toPlayerId: 2, amountPerTurn: 5 }],
      events,
    );
    expect(execRespondTreaty(state, 2, state.nextTreatyId - 1, true, events).ok).toBe(true);
    expect(state.goldPerTurnDeals.length).toBe(1);
    expect(state.goldPerTurnDeals[0]!.turnsLeft).toBe(GPT_TREATY_TURNS);

    for (let i = 0; i < GPT_TREATY_TURNS; i++) {
      advanceDiplomacyTurn(state, events);
    }
    expect(state.goldPerTurnDeals.length).toBe(0);
    expect(p1.gold).toBe(100);
    expect(p2.gold).toBe(150);
    expect(events.some((e) => e.type === "gpt_deal_ended" && e.reason === "completed")).toBe(true);

    // Insolvency cancels deal
    p1.gold = 3;
    execProposeTreaty(
      state,
      1,
      2,
      [{ kind: "gold_per_turn", fromPlayerId: 1, toPlayerId: 2, amountPerTurn: 10 }],
      events,
    );
    execRespondTreaty(state, 2, state.nextTreatyId - 1, true, events);
    advanceDiplomacyTurn(state, events);
    expect(state.goldPerTurnDeals.length).toBe(0);
    expect(p1.gold).toBe(3);
    expect(events.some((e) => e.type === "gpt_deal_ended" && e.reason === "insolvent")).toBe(true);

    // War cancels deal
    p1.gold = 100;
    execProposeTreaty(
      state,
      1,
      2,
      [{ kind: "gold_per_turn", fromPlayerId: 1, toPlayerId: 2, amountPerTurn: 5 }],
      events,
    );
    execRespondTreaty(state, 2, state.nextTreatyId - 1, true, events);
    expect(state.goldPerTurnDeals.length).toBe(1);
    execDeclareWar(state, 1, 2, events);
    expect(state.goldPerTurnDeals.length).toBe(0);
    expect(events.some((e) => e.type === "gpt_deal_ended" && e.reason === "war")).toBe(true);
  });

  test("Open Borders blocks military units during peace, exempts Explorers/Diplomats, allows passage when active, and bounces on close", () => {
    const state = makeTwoPlayerState(105);
    const events: GameEvent[] = [];

    // Prepare a clean strip of grassland tiles: (5,5) unowned, (6,5) owned by Player 2
    const tFrom = state.tiles[5 * state.topology.width + 5]!;
    const tTo = state.tiles[5 * state.topology.width + 6]!;
    tFrom.terrain = "grassland";
    tTo.terrain = "grassland";
    tFrom.ownerId = null;
    tTo.ownerId = 2;

    const warriorId = state.nextUnitId++;
    state.units.set(warriorId, {
      id: warriorId,
      type: "warriors",
      ownerId: 1,
      col: 5,
      row: 5,
      hp: 10,
      movesLeft: 9,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    const explorerId = state.nextUnitId++;
    state.units.set(explorerId, {
      id: explorerId,
      type: "explorer",
      ownerId: 1,
      col: 5,
      row: 5,
      hp: 10,
      movesLeft: 9,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    });

    // Without Open Borders: Warrior blocked, Explorer exempt
    const wBlocked = execMoveUnit(state, 1, warriorId, { col: 6, row: 5 }, events);
    expect(wBlocked.ok).toBe(false);
    const eAllowed = execMoveUnit(state, 1, explorerId, { col: 6, row: 5 }, events);
    expect(eAllowed.ok).toBe(true);

    // Sign Open Borders
    const attBefore = computeDiplomaticAttitude(state, 2, 1).score;
    execProposeTreaty(state, 1, 2, [{ kind: "open_borders" }], events);
    expect(execRespondTreaty(state, 2, state.nextTreatyId - 1, true, events).ok).toBe(true);
    expect(hasOpenBorders(state, 1, 2)).toBe(true);
    expect(computeDiplomaticAttitude(state, 2, 1).score).toBe(attBefore + 1);

    // Warrior can now enter Player 2's territory
    const wAllowed = execMoveUnit(state, 1, warriorId, { col: 6, row: 5 }, events);
    expect(wAllowed.ok).toBe(true);
    expect(state.units.get(warriorId)!.col).toBe(6);

    // Closing Open Borders ejects the Warrior out of Player 2's tile (Explorer remains exempt)
    const cancelRes = execCancelOpenBorders(state, 1, 2, events);
    expect(cancelRes.ok).toBe(true);
    expect(hasOpenBorders(state, 1, 2)).toBe(false);
    const wAfter = state.units.get(warriorId)!;
    expect(state.tiles[wAfter.row * state.topology.width + wAfter.col]!.ownerId).not.toBe(2);
    expect(state.units.get(explorerId)!.col).toBe(6);
  });

  test("City trading transfers non-capital cities, rejects capitals/last city, and bounces garrisons", () => {
    const state = makeTwoPlayerState(106);
    const events: GameEvent[] = [];

    // Found 2 cities for Player 1
    const p1Units = [...state.units.values()].filter((u) => u.ownerId === 1);
    const settler = p1Units.find((u) => u.type === "settlers")!;
    const capRes = execFoundCity(state, 1, settler.id, "Rome", events);
    expect(capRes.ok).toBe(true);
    const capital = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    expect(capital.buildings.has("palace")).toBe(true);

    // Trading only/capital city fails
    execProposeTreaty(state, 1, 2, [{ kind: "city", fromPlayerId: 1, toPlayerId: 2, cityId: capital.id }], events);
    expect(execRespondTreaty(state, 2, state.nextTreatyId - 1, true, events).ok).toBe(false);

    // Create a second non-capital city for Player 1 with a garrison
    const secondCityId = state.nextCityId++;
    const tile = state.tiles[4 * state.topology.width + 4]!;
    tile.terrain = "grassland";
    state.cities.set(secondCityId, {
      id: secondCityId,
      name: "Antium",
      ownerId: 1,
      col: 4,
      row: 4,
      size: 2,
      foodStock: 0,
      shieldStock: 0,
      production: { kind: "unit", id: "warriors" },
      buildQueue: [],
      buildings: new Set(),
      workedTileIndices: [],
      specialists: { entertainer: 0, taxman: 0, scientist: 0 },
      manualWorkers: false,
      culture: 0,
      celebrating: false,
      inDisorder: false,
      disorderTurns: 0,
      tradeRoutes: [],
    });
    recomputeBorders(state);

    const garrisonId = state.nextUnitId++;
    state.units.set(garrisonId, {
      id: garrisonId,
      type: "warriors",
      ownerId: 1,
      col: 4,
      row: 4,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: true,
      actedThisTurn: false,
      homeCityId: secondCityId,
      workerTask: null,
    });

    execProposeTreaty(state, 1, 2, [{ kind: "city", fromPlayerId: 1, toPlayerId: 2, cityId: secondCityId }], events);
    const tradeRes = execRespondTreaty(state, 2, state.nextTreatyId - 1, true, events);
    expect(tradeRes.ok).toBe(true);
    expect(state.cities.get(secondCityId)!.ownerId).toBe(2);
    expect(events.some((e) => e.type === "city_traded" && e.cityId === secondCityId)).toBe(true);
    // Garrison bounced out of traded city
    const garrison = state.units.get(garrisonId)!;
    expect(garrison.col !== 4 || garrison.row !== 4).toBe(true);
  });

  test("OrderDraft supports undo, redo, redo invalidation, and parses new diplomacy clauses", () => {
    const draft = new OrderDraft(1);
    expect(draft.canUndo()).toBe(false);
    expect(draft.canRedo()).toBe(false);

    draft.addProposeTreaty(2, [
      { kind: "open_borders" },
      { kind: "gold_per_turn", fromPlayerId: 1, toPlayerId: 2, amountPerTurn: 4 },
    ]);
    draft.addCancelOpenBorders(2);
    expect(draft.canUndo()).toBe(true);
    expect(draft.toTurnOrders().diplomacy?.cancelOpenBorders).toEqual([2]);

    expect(draft.undo()).toBe(true);
    expect(draft.toTurnOrders().diplomacy?.cancelOpenBorders).toBeUndefined();
    expect(draft.canRedo()).toBe(true);

    expect(draft.redo()).toBe(true);
    expect(draft.toTurnOrders().diplomacy?.cancelOpenBorders).toEqual([2]);
    expect(draft.canRedo()).toBe(false);

    // New mutation clears redo stack
    expect(draft.undo()).toBe(true);
    expect(draft.canRedo()).toBe(true);
    draft.addDeclareWar(2);
    expect(draft.canRedo()).toBe(false);

    // parseTurnOrders validates new clauses & cancelOpenBorders
    const parsed = parseTurnOrders(draft.toTurnOrders());
    expect(parsed).not.toBeNull();
    expect(parsed!.diplomacy?.proposeTreaties?.[0]?.clauses.length).toBe(2);
  });

  test("v3 -> v4 save migration and hashGameState sensitivity for new diplomacy fields", () => {
    const state = makeTwoPlayerState(107);
    const snapV4 = serializeGameState(state);
    expect(snapV4.version).toBe(SAVE_FORMAT_VERSION);
    expect(SAVE_FORMAT_VERSION).toBe(4);

    // Simulate a v3 save (without goldPerTurnDeals / nextGptDealId)
    const rawV3: Record<string, unknown> = { ...snapV4, version: 3 };
    delete rawV3.goldPerTurnDeals;
    delete rawV3.nextGptDealId;

    const migrated = migrateSave(rawV3);
    expect(migrated.version).toBe(4);
    expect(migrated.goldPerTurnDeals).toEqual([]);
    const restored = deserializeGameState(rawV3);
    expect(hashGameState(restored)).toBe(hashGameState(state));

    // Verify hash sensitivity to openBorders, goldPerTurnDeals, nextGptDealId, and nonWarTurns
    const baseHash = hashGameState(restored);
    restored.diplomacy.get(diploKey(1, 2))!.openBorders = true;
    const obHash = hashGameState(restored);
    expect(obHash).not.toBe(baseHash);

    restored.goldPerTurnDeals.push({ id: 1, fromPlayerId: 1, toPlayerId: 2, amountPerTurn: 3, turnsLeft: 20 });
    const gptHash = hashGameState(restored);
    expect(gptHash).not.toBe(obHash);

    restored.nextGptDealId += 1;
    const gptIdHash = hashGameState(restored);
    expect(gptIdHash).not.toBe(gptHash);

    mutateDirectedDiploMemory(restored, 1, 2, (m) => {
      m.nonWarTurns = 5;
    });
    expect(hashGameState(restored)).not.toBe(gptIdHash);
  });
});
