import { describe, expect, test } from "bun:test";
import {
  applyPlayerViewDelta,
  buildObserverView,
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  diffPlayerViews,
  resolveTurn,
  type TurnOrders,
} from "../src";

describe("PlayerViewDelta", () => {
  test("lossless round-trip across multiple turns (player view & observer view)", () => {
    const state = createGameState(
      {
        seed: 101,
        width: 24,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
      [
        { id: 1, name: "Alpha", isBot: false },
        { id: 2, name: "Beta", isBot: true },
      ],
    );

    let prevP1 = buildPlayerView(state, 1);
    let prevObs = buildObserverView(state, undefined, true);

    for (let t = 0; t < 8; t++) {
      const orders = new Map<number, TurnOrders>();
      // Found city on turn 1 for both players so cities, borders, and turnHistory evolve
      if (t === 0) {
        for (const pid of [1, 2]) {
          const settler = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers");
          if (settler) {
            orders.set(pid, {
              ...createEmptyTurnOrders(state.turn),
              units: [{ unitId: settler.id, action: { kind: "found_city", name: `Cap-${pid}` } }],
            });
          }
        }
      }
      resolveTurn(state, orders);

      const nextP1 = buildPlayerView(state, 1);
      const deltaP1 = diffPlayerViews(prevP1, nextP1);
      const reconstructedP1 = applyPlayerViewDelta(prevP1, deltaP1);
      expect(reconstructedP1).toEqual(nextP1);

      const nextObs = buildObserverView(state, undefined, true);
      const deltaObs = diffPlayerViews(prevObs, nextObs);
      const reconstructedObs = applyPlayerViewDelta(prevObs, deltaObs);
      expect(reconstructedObs).toEqual(nextObs);

      // On quiet turns after Turn 2, delta JSON should be significantly smaller than full PlayerView JSON
      if (t >= 2) {
        const fullBytes = JSON.stringify(nextP1).length;
        const deltaBytes = JSON.stringify(deltaP1).length;
        expect(deltaBytes).toBeLessThan(fullBytes * 0.5);
        expect(deltaP1.turnHistoryAppends.length).toBeLessThanOrEqual(1);
        expect(deltaP1.turnHistoryReset).toBeUndefined();
      }

      prevP1 = nextP1;
      prevObs = nextObs;
    }
  });

  test("throws on baseTurn mismatch and handles turnHistoryReset when history shrinks", () => {
    const state = createGameState(
      {
        seed: 7,
        width: 16,
        height: 12,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: false },
      ],
    );

    const v1 = buildPlayerView(state, 1);
    resolveTurn(state, new Map());
    const v2 = buildPlayerView(state, 1);
    resolveTurn(state, new Map());
    const v3 = buildPlayerView(state, 1);

    const delta2to3 = diffPlayerViews(v2, v3);
    expect(() => applyPlayerViewDelta(v1, delta2to3)).toThrow("baseTurn mismatch");

    // Simulate a history rewind (e.g. from v3 back to v1)
    const rewindDelta = diffPlayerViews(v3, v1);
    expect(rewindDelta.turnHistoryReset).toBe(true);
    expect(applyPlayerViewDelta(v3, rewindDelta)).toEqual(v1);
  });
});
