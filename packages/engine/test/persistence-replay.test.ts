import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildObserverView,
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  deserializeGameState,
  hashGameState,
  parseReplayLog,
  parseSaveSnapshot,
  ReplayRecorder,
  ReplaySession,
  resolveTurn,
  serializeGameState,
  stringifyReplayLog,
  stringifySaveSnapshot,
  verifyReplayLog,
  type GameConfig,
  type TurnOrders,
} from "../src";

const TEST_CONFIG: GameConfig = {
  seed: 777,
  width: 24,
  height: 16,
  wrapX: true,
  wrapY: false,
  turnMode: "wego",
  maxTurns: 50,
};

const TEST_PLAYERS = [
  { id: 1, name: "Rome", isBot: false },
  { id: 2, name: "Carthage", isBot: true },
];

describe("Milestone 7 — Engine Persistence & Deterministic Replays", () => {
  test("serializeGameState / deserializeGameState round-trip preserves exact hash and future determinism", () => {
    const state = createGameState(TEST_CONFIG, TEST_PLAYERS);

    // Advance 3 turns with real actions (founding cities, setting research)
    for (let t = 0; t < 3; t++) {
      const orders = new Map<number, TurnOrders>();
      for (const pid of state.playerOrder) {
        const settlers = [...state.units.values()].filter((u) => u.ownerId === pid && u.type === "settlers");
        orders.set(pid, {
          version: 1,
          turn: state.turn,
          units:
            t === 0 && settlers[0]
              ? [{ unitId: settlers[0].id, action: { kind: "found_city" } }]
              : [],
          cities: [],
          empire: t === 0 ? { research: "pottery" } : undefined,
        });
      }
      resolveTurn(state, orders);
    }

    const hashBefore = hashGameState(state);
    const json = stringifySaveSnapshot(state);
    const parsedSnap = parseSaveSnapshot(json);
    const restored = deserializeGameState(parsedSnap);

    expect(hashGameState(restored)).toBe(hashBefore);
    expect(restored.turn).toBe(state.turn);
    expect(restored.rng.getState()).toBe(state.rng.getState());
    expect(restored.cities.size).toBe(state.cities.size);
    expect(restored.units.size).toBe(state.units.size);

    // Advancing both original and restored by 2 more turns must produce bit-identical hashes
    for (let i = 0; i < 2; i++) {
      const empty = new Map<number, TurnOrders>([
        [1, createEmptyTurnOrders(state.turn)],
        [2, createEmptyTurnOrders(state.turn)],
      ]);
      resolveTurn(state, empty);
      resolveTurn(restored, empty);
      expect(hashGameState(restored)).toBe(hashGameState(state));
    }
  });

  test("deserializeGameState rejects corrupted snapshots via stateHash verification", () => {
    const state = createGameState(TEST_CONFIG, TEST_PLAYERS);
    const snap = serializeGameState(state);
    const tampered = {
      ...snap,
      players: snap.players.map((p, idx) => (idx === 0 ? { ...p, gold: p.gold + 999 } : p)),
    };
    expect(() => deserializeGameState(tampered)).toThrow(/integrity check failed/i);
  });

  test("ReplayRecorder, verifyReplayLog, ReplaySession scrubbing, and buildObserverView", () => {
    const state = createGameState(TEST_CONFIG, TEST_PLAYERS);
    const recorder = new ReplayRecorder(TEST_CONFIG, TEST_PLAYERS, state);

    for (let step = 0; step < 6; step++) {
      const turn = state.turn;
      const orders = new Map<number, TurnOrders>();
      for (const pid of state.playerOrder) {
        const settlers = [...state.units.values()].filter((u) => u.ownerId === pid && u.type === "settlers");
        orders.set(pid, {
          version: 1,
          turn,
          units: step === 0 && settlers[0] ? [{ unitId: settlers[0].id, action: { kind: "found_city" } }] : [],
          cities: [],
          empire: step === 0 ? { research: "bronze_working" } : undefined,
        });
      }
      resolveTurn(state, orders);
      recorder.recordTurn(turn, orders, state);
    }

    const expectedFinalHash = hashGameState(state);
    const serialized = stringifyReplayLog(recorder.toReplayLog());
    const log = parseReplayLog(serialized);

    const verification = verifyReplayLog(log);
    expect(verification.valid).toBe(true);
    expect(verification.verifiedTurns).toBe(6);
    expect(hashGameState(verification.finalState)).toBe(expectedFinalHash);

    // Interactive ReplaySession stepping forward, jumping backward, and verifying hashes
    const session = new ReplaySession(log, 2);
    expect(session.getStepIndex()).toBe(0);
    expect(session.isHashValid()).toBe(true);

    while (session.stepForward()) {
      expect(session.isHashValid()).toBe(true);
    }
    expect(session.getStepIndex()).toBe(6);
    expect(session.getActualHash()).toBe(expectedFinalHash);

    expect(session.stepBackward()).toBe(true);
    expect(session.getStepIndex()).toBe(5);
    expect(session.isHashValid()).toBe(true);

    expect(session.jumpToStep(2)).toBe(true);
    expect(session.getStepIndex()).toBe(2);
    expect(session.isHashValid()).toBe(true);

    // Observer view reveals 100% of tiles while PlayerView remains fogged
    const obsView = buildObserverView(session.getState());
    const p1View = buildPlayerView(session.getState(), 1);
    expect(obsView.tiles.every((t) => t.visibility === "visible")).toBe(true);
    expect(p1View.tiles.some((t) => t.visibility === "unknown")).toBe(true);
    expect(obsView.cities.length).toBeGreaterThanOrEqual(p1View.cities.length);
  });

  test("committed demo fixture verifies: replay log hashes and save snapshot stateHash", () => {
    const savesDir = join(import.meta.dir, "../../../saves");
    const replayRaw = readFileSync(join(savesDir, "demo.metis-replay.json"), "utf8");
    const saveRaw = readFileSync(join(savesDir, "demo.metis-save.json"), "utf8");

    const log = parseReplayLog(replayRaw);
    const verification = verifyReplayLog(log);
    expect(verification.valid).toBe(true);
    expect(verification.verifiedTurns).toBe(log.turns.length);
    expect(log.turns.length).toBeGreaterThan(0);

    const snapshot = parseSaveSnapshot(saveRaw);
    expect(hashGameState(deserializeGameState(snapshot))).toBe(snapshot.stateHash);
  });
});
