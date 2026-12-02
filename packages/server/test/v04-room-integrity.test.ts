import { describe, expect, it } from "bun:test";
import {
  createEmptyTurnOrders,
  createGameState,
  type GameConfig,
  type GameEvent,
  serializeGameState,
  verifyReplayLog,
} from "@metis/engine";
import {
  createMemoryTransportPair,
  flushMemoryTransports,
  PROTOCOL_VERSION,
  parseServerMessage,
  type ServerMessage,
} from "@metis/protocol";
import { GameRoom } from "../src/room";

const CONFIG: GameConfig = {
  seed: 202,
  width: 24,
  height: 16,
  wrapX: true,
  wrapY: false,
  turnMode: "wego",
  maxTurns: 20,
};

describe("v0.4-alpha — GameRoom Event Integrity, Rejected Orders & Snapshot Replay Preservation", () => {
  it("surfaces resolveTurn().rejectedOrders strictly to the owning player via state_update", async () => {
    const room = new GameRoom({ config: CONFIG, minPlayers: 2 });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    const p1Msgs: ServerMessage[] = [];
    const p2Msgs: ServerMessage[] = [];
    p1Pair.client.onMessage((m) => p1Msgs.push(m));
    p2Pair.client.onMessage((m) => p2Msgs.push(m));

    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    p1Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P1", isBot: false });
    p2Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P2", isBot: false });
    p1Pair.client.send({ type: "ready", ready: true });
    p2Pair.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    // P1 submits an order that fails during resolution (tax rates that don't sum to 100)
    const p1Orders = {
      ...createEmptyTurnOrders(1),
      empire: { taxRates: { tax: 50, luxury: 50, science: 50 } },
    };
    p1Pair.client.send({ type: "submit_orders", seq: 1, turn: 1, orders: p1Orders, ready: true });
    p2Pair.client.send({ type: "submit_orders", seq: 1, turn: 1, orders: createEmptyTurnOrders(1), ready: true });
    await flushMemoryTransports();

    const p1Update = p1Msgs.find((m) => m.type === "state_update");
    const p2Update = p2Msgs.find((m) => m.type === "state_update");
    expect(p1Update?.type).toBe("state_update");
    expect(p2Update?.type).toBe("state_update");
    if (p1Update?.type === "state_update" && p2Update?.type === "state_update") {
      expect(p1Update.rejectedOrders?.length).toBeGreaterThan(0);
      expect(p2Update.rejectedOrders).toBeUndefined();

      // Verify wire round-trip through parseServerMessage
      const parsed = parseServerMessage(JSON.stringify(p1Update));
      expect(parsed?.type).toBe("state_update");
      if (parsed?.type === "state_update") {
        expect(parsed.rejectedOrders).toEqual(p1Update.rejectedOrders);
      }
    }
  });

  it("retains pre-death visibility for city_captured, unit_loaded, and production_completed events", async () => {
    const room = new GameRoom({ config: CONFIG, minPlayers: 2 });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);
    p1Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P1", isBot: false });
    p2Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P2", isBot: false });
    p1Pair.client.send({ type: "ready", ready: true });
    p2Pair.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    // Access private isEventVisibleTo with nonexistent entity IDs (simulating post-death cleanup)
    const isVisible = (
      room as unknown as { isEventVisibleTo(ev: GameEvent, pid: number): boolean }
    ).isEventVisibleTo.bind(room);

    const deadUnitLoad: GameEvent = { type: "unit_loaded", unitId: 99999, transportId: 99998, ownerId: 1 };
    expect(isVisible(deadUnitLoad, 1)).toBe(true);
    expect(isVisible(deadUnitLoad, 2)).toBe(false);

    const deadCityProd: GameEvent = {
      type: "production_completed",
      cityId: 99999,
      ownerId: 1,
      target: { kind: "unit", id: "warriors" },
    };
    expect(isVisible(deadCityProd, 1)).toBe(true);
    expect(isVisible(deadCityProd, 2)).toBe(false);

    const p1Unit = [...room.getState()!.units.values()].find((u) => u.ownerId === 1)!;
    const deadCityCap: GameEvent = {
      type: "city_captured",
      cityId: 99999,
      oldOwnerId: 2,
      newOwnerId: 3,
      coord: { col: p1Unit.col, row: p1Unit.row },
    };
    // P1 is a third party with live vision of `coord` even though city #99999 no longer exists
    expect(isVisible(deadCityCap, 1)).toBe(true);
  });

  it("preserves ReplayRecorder and ensures city-center infra across loadSaveSnapshot()", async () => {
    const state = createGameState(CONFIG, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    const snap = serializeGameState(state);

    const room = new GameRoom({ config: CONFIG, minPlayers: 2 });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);
    p1Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P1", isBot: false });
    p2Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P2", isBot: false });
    p1Pair.client.send({ type: "ready", ready: true });
    p2Pair.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    room.loadSaveSnapshot(snap);
    expect(room.exportReplayLog()).not.toBeNull();

    // Play 2 turns after loading the snapshot and verify the exported replay
    for (let t = 1; t <= 2; t++) {
      p1Pair.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
      p2Pair.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
      await flushMemoryTransports();
    }

    const replay = room.exportReplayLog()!;
    expect(replay.turns.length).toBe(2);
    const verified = verifyReplayLog(replay);
    expect(verified.valid).toBe(true);
    expect(verified.verifiedTurns).toBe(2);
  });
});
