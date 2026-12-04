import { describe, expect, it } from "bun:test";
import { computeRulesetHash, hexNeighbors, hexToIndex, RULESET_HASH } from "@metis/shared";
import {
  assignCityWorkers,
  createCityTurnContext,
  createEmptyTurnOrders,
  createGameState,
  deserializeGameState,
  evaluateCity,
  execFoundCity,
  execLoadUnit,
  type GameConfig,
  type GameEvent,
  getSharedBorderTileCount,
  getWorkableTileIndices,
  hashGameState,
  migrateSave,
  parseReplayLog,
  ReplayRecorder,
  ReplaySession,
  recomputeBorders,
  resolveTurn,
  SAVE_FORMAT_VERSION,
  serializeGameState,
  stringifyReplayLog,
  type TurnOrders,
  verifyReplayLog,
} from "../src";

const BASE_CONFIG: GameConfig = {
  seed: 101,
  hexRadius: 12,
  turnMode: "wego",
  maxTurns: 40,
};

describe("v0.4-alpha — Engine Performance, Fairness, Migrations & Replays", () => {
  it("produces a deterministic 16-char hex RULESET_HASH", () => {
    expect(RULESET_HASH).toMatch(/^[0-9a-f]{16}$/);
    expect(computeRulesetHash()).toBe(RULESET_HASH);
  });

  it("border-contact matrix matches full-map scan exactly", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "A", isBot: false },
      { id: 2, name: "B", isBot: false },
    ]);
    // Place two cities close enough to share borders
    const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const s2 = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "settlers")!;
    // Find two land tiles 3 hexes apart
    const landTile = state.tiles.find((t) => t.terrain === "grassland" || t.terrain === "plains")!;
    s1.col = landTile.col;
    s1.row = landTile.row;
    const events: GameEvent[] = [];
    execFoundCity(state, 1, s1.id, "Alpha", events);

    const nearby = state.tiles.find(
      (t) =>
        (t.terrain === "grassland" || t.terrain === "plains") &&
        Math.abs(t.col - landTile.col) + Math.abs(t.row - landTile.row) === 3,
    );
    if (nearby) {
      s2.col = nearby.col;
      s2.row = nearby.row;
      execFoundCity(state, 2, s2.id, "Beta", events);
    }
    recomputeBorders(state);

    for (const [obs, sub] of [
      [1, 2],
      [2, 1],
    ] as const) {
      let expected = 0;
      for (const tile of state.tiles) {
        if (tile.ownerId !== obs) continue;
        for (const nb of hexNeighbors(tile, state.topology)) {
          if (state.tiles[hexToIndex(nb, state.topology)]?.ownerId === sub) {
            expected++;
            break;
          }
        }
      }
      expect(getSharedBorderTileCount(state, obs, sub)).toBe(expected);
    }
  });

  it("CityTurnContext produces identical results to unindexed city functions", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    const events: GameEvent[] = [];
    for (const u of [...state.units.values()]) {
      if (u.type === "settlers") {
        execFoundCity(state, u.ownerId, u.id, undefined, events);
      }
    }
    const ctx = createCityTurnContext(state);
    for (const city of state.cities.values()) {
      expect(getWorkableTileIndices(state, city, ctx)).toEqual(getWorkableTileIndices(state, city));
      expect(evaluateCity(state, city, ctx)).toEqual(evaluateCity(state, city));
      const summary = assignCityWorkers(state, city, ctx);
      expect(summary).toEqual(evaluateCity(state, city));
    }
  });

  it("Phase 1/2/7 resolution is invariant to playerOrder permutation", () => {
    const makeState = (reverseOrder: boolean) => {
      const s = createGameState(BASE_CONFIG, [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: false },
      ]);
      if (reverseOrder) {
        s.playerOrder.reverse();
      }
      return s;
    };

    const sA = makeState(false);
    const sB = makeState(true);

    const o1 = createEmptyTurnOrders(1);
    const o2 = createEmptyTurnOrders(1);
    const mapA = new Map<number, TurnOrders>([
      [1, o1],
      [2, o2],
    ]);
    const mapB = new Map<number, TurnOrders>([
      [2, o2],
      [1, o1],
    ]);

    resolveTurn(sA, mapA);
    resolveTurn(sB, mapB);

    // Restore playerOrder to compare full state hashes (playerOrder itself is hashed)
    sB.playerOrder.reverse();
    expect(hashGameState(sA)).toBe(hashGameState(sB));
  });

  it("populates pre-death metadata on unit_loaded and production_completed events", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    const events: GameEvent[] = [];
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Port", events);
    const city = [...state.cities.values()][0]!;

    // Test unit_loaded ownerId metadata (Carrier loading Fighter)
    const transportId = state.nextUnitId++;
    const warriorId = state.nextUnitId++;
    state.units.set(transportId, {
      id: transportId,
      type: "carrier",
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 40,
      movesLeft: 30,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
      fuelLeft: 0,
      transportId: null,
      cargoIds: [],
    });
    state.units.set(warriorId, {
      id: warriorId,
      type: "fighter",
      ownerId: 1,
      col: city.col,
      row: city.row,
      hp: 20,
      movesLeft: 30,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: city.id,
      workerTask: null,
      fuelLeft: 1,
      transportId: null,
      cargoIds: [],
    });
    const loadRes = execLoadUnit(state, 1, warriorId, transportId, events);
    expect(loadRes.ok).toBe(true);
    const loadedEv = events.find((e) => e.type === "unit_loaded");
    expect(loadedEv?.type === "unit_loaded" && loadedEv.ownerId).toBe(1);

    // Test production_completed ownerId metadata
    city.shieldStock = 100;
    const turnRes = resolveTurn(state, new Map());
    const prodEv = turnRes.events.find((e) => e.type === "production_completed" && e.cityId === city.id);
    expect(prodEv?.type === "production_completed" && prodEv.ownerId).toBe(1);
  });

  it("enforces v5 save format, rejects legacy v2-v4 saves and mismatched rulesetHash, and validates enum IDs", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    const v5Snap = serializeGameState(state);
    expect(v5Snap.version).toBe(SAVE_FORMAT_VERSION);
    expect(v5Snap.rulesetHash).toBe(RULESET_HASH);

    // Reject legacy v2..v4 saves after v5 hex-only topology break
    for (const oldVer of [2, 3, 4]) {
      expect(() => migrateSave({ ...v5Snap, version: oldVer })).toThrow(/Unsupported save version/);
    }

    // Strict rulesetHash rejection on v5 save
    const badHashSnap = { ...v5Snap, rulesetHash: "0000000000000000" };
    expect(() => deserializeGameState(badHashSnap)).toThrow(/rulesetHash mismatch/);

    // Invalid enum IDs rejected before reconstruction
    const badTerrainSnap = {
      ...v5Snap,
      tiles: v5Snap.tiles.map((t, i) => (i === 0 ? { ...t, terrain: "lava_world" } : t)),
    };
    expect(() => deserializeGameState(badTerrainSnap)).toThrow(/unknown terrain/);

    const badUnitSnap = {
      ...v5Snap,
      units: v5Snap.units.map((u, i) => (i === 0 ? { ...u, type: "space_marine" } : u)),
    };
    expect(() => deserializeGameState(badUnitSnap)).toThrow(/unknown unit type/);

    const badGovSnap = {
      ...v5Snap,
      players: v5Snap.players.map((p, i) => (i === 0 ? { ...p, government: "technocracy" } : p)),
    };
    expect(() => deserializeGameState(badGovSnap)).toThrow(/unknown government/);
  });

  it("caps ReplaySession keyframes memory and supports snapshot-anchored replays", () => {
    const state = createGameState(BASE_CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    // Advance 2 turns before saving a mid-game snapshot
    resolveTurn(state, new Map());
    resolveTurn(state, new Map());
    const midSnap = serializeGameState(state);

    // Record 8 turns from the mid-game snapshot
    const recorder = ReplayRecorder.fromSnapshot(midSnap);
    for (let i = 0; i < 8; i++) {
      const turn = state.turn;
      const orders = new Map<number, TurnOrders>([
        [1, createEmptyTurnOrders(turn)],
        [2, createEmptyTurnOrders(turn)],
      ]);
      resolveTurn(state, orders);
      recorder.recordTurn(turn, orders, state);
    }

    const rawLog = stringifyReplayLog(recorder.toReplayLog());
    const parsedLog = parseReplayLog(rawLog);
    expect(parsedLog.version).toBe(6);
    expect(parsedLog.rulesetHash).toBe(RULESET_HASH);
    expect(parsedLog.initialSnapshot).toBeDefined();

    // Strict rulesetHash rejection on v3 replay
    const badReplay = JSON.stringify({ ...parsedLog, rulesetHash: "deadbeefdeadbeef" });
    expect(() => parseReplayLog(badReplay)).toThrow(/rulesetHash mismatch/);

    // Verify full snapshot-anchored replay
    const verify = verifyReplayLog(parsedLog);
    expect(verify.valid).toBe(true);
    expect(verify.verifiedTurns).toBe(8);
    expect(hashGameState(verify.finalState)).toBe(hashGameState(state));

    // Bounded keyframe LRU cap in ReplaySession
    const session = new ReplaySession(parsedLog, 1, 3);
    for (let i = 0; i < 8; i++) {
      expect(session.stepForward()).toBe(true);
      expect(session.isHashValid()).toBe(true);
      expect(session.getCachedKeyframeCount()).toBeLessThanOrEqual(3);
    }
    expect(session.jumpToStep(2)).toBe(true);
    expect(session.isHashValid()).toBe(true);
    expect(session.getStepIndex()).toBe(2);
    expect(session.getCachedKeyframeCount()).toBeLessThanOrEqual(3);
  });
});
