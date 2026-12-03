import { describe, expect, test } from "bun:test";
import { applyPlayerViewDelta, createEmptyTurnOrders, type PlayerView } from "@metis/engine";
import {
  createMemoryTransportPair,
  flushMemoryTransports,
  PROTOCOL_VERSION,
  type ServerMessage,
  WebSocketClientTransport,
} from "@metis/protocol";
import { GameRoom, startWebSocketServer } from "../src";

const TEST_CONFIG = {
  seed: 42,
  width: 20,
  height: 14,
  wrapX: true,
  wrapY: false,
  turnMode: "wego" as const,
  maxTurns: 30,
};

describe("v0.8-alpha Multiplayer GameRoom", () => {
  test("waiting-room lobby: host authority, lobby_update, ready toggles, start_game, and cancel_lobby", async () => {
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 2,
      autoStartWhenAllReady: false,
    });

    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    const p1Msgs: ServerMessage[] = [];
    const p2Msgs: ServerMessage[] = [];
    p1.client.onMessage((m) => p1Msgs.push(m));
    p2.client.onMessage((m) => p2Msgs.push(m));

    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Host", isBot: false });
    p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Guest", isBot: false });
    await flushMemoryTransports();

    const w1 = p1Msgs.find((m) => m.type === "welcome");
    const w2 = p2Msgs.find((m) => m.type === "welcome");
    expect(w1?.type === "welcome" && w1.isHost).toBe(true);
    expect(w1?.type === "welcome" && Boolean(w1.reconnectToken)).toBe(true);
    expect(w2?.type === "welcome" && w2.isHost).toBe(false);

    // Update nation/leader in waiting room
    p2.client.send({ type: "lobby_update", nationId: "rome", leaderId: "julius_caesar" });
    await flushMemoryTransports();

    const lastLobby = [...p1Msgs].reverse().find((m) => m.type === "lobby_state");
    expect(lastLobby?.type === "lobby_state").toBe(true);
    if (lastLobby?.type === "lobby_state") {
      const guest = lastLobby.players.find((p) => p.name === "Guest");
      expect(guest?.nationId).toBe("rome");
      expect(guest?.leaderId).toBe("julius_caesar");
      expect(lastLobby.hostPlayerId).toBe(1);
    }

    // Both ready -> should NOT auto-start because autoStartWhenAllReady is false
    p1.client.send({ type: "ready", ready: true });
    p2.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();
    expect(room.isStarted()).toBe(false);

    // Non-host start_game is rejected
    p2.client.send({ type: "start_game" });
    await flushMemoryTransports();
    expect(room.isStarted()).toBe(false);
    expect(p2Msgs.some((m) => m.type === "error" && m.message.includes("host"))).toBe(true);

    // Host start_game starts the match
    p1.client.send({ type: "start_game" });
    await flushMemoryTransports();
    expect(room.isStarted()).toBe(true);
    expect(p1Msgs.some((m) => m.type === "game_start")).toBe(true);
    expect(p2Msgs.some((m) => m.type === "game_start")).toBe(true);
    room.dispose();
  });

  test("cancel_lobby notifies guests and clears the room", async () => {
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 2,
      autoStartWhenAllReady: false,
    });
    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    const p2Msgs: ServerMessage[] = [];
    let p2Closed = false;
    p2.client.onMessage((m) => p2Msgs.push(m));
    p2.client.onClose(() => {
      p2Closed = true;
    });

    room.attachConnection(p1.server);
    room.attachConnection(p2.server);
    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Host", isBot: false });
    p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Guest", isBot: false });
    await flushMemoryTransports();

    p1.client.send({ type: "cancel_lobby" });
    await flushMemoryTransports();

    expect(p2Msgs.some((m) => m.type === "lobby_state" && m.cancelled === true)).toBe(true);
    expect(p2Closed).toBe(true);
    expect(room.getHostPlayerId()).toBeNull();
    room.dispose();
  });

  test("mid-game disconnect, reconnect with session token, and delta continuity", async () => {
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 2,
      useDeltaUpdates: true,
    });

    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    const p1Msgs: ServerMessage[] = [];
    const p2Msgs: ServerMessage[] = [];
    p1.client.onMessage((m) => p1Msgs.push(m));
    p2.client.onMessage((m) => p2Msgs.push(m));

    room.attachConnection(p1.server);
    room.attachConnection(p2.server);
    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P1", isBot: false });
    p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P2", isBot: false });
    await flushMemoryTransports();

    const w2 = p2Msgs.find((m) => m.type === "welcome");
    const token2 = w2?.type === "welcome" ? w2.reconnectToken : undefined;
    expect(token2).toBeDefined();

    p1.client.send({ type: "ready", ready: true });
    p2.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    // P2 disconnects mid-game
    p2.client.close();
    await flushMemoryTransports();
    expect(room.getDisconnectedPlayerIds()).toEqual([2]);
    expect(p1Msgs.some((m) => m.type === "player_connection_update" && m.playerId === 2 && !m.connected)).toBe(true);

    // P1 commits turn 1 -> room should NOT deadlock because P2 is disconnected without timer/takeover
    p1.client.send({
      type: "submit_orders",
      seq: 1,
      turn: 1,
      orders: createEmptyTurnOrders(1),
      ready: true,
    });
    await flushMemoryTransports();
    expect(room.getState()?.turn).toBe(2);
    expect(p1Msgs.some((m) => m.type === "state_delta" && m.delta.turn === 2)).toBe(true);

    // Invalid reconnect token is rejected
    const badPair = createMemoryTransportPair("bad");
    const badMsgs: ServerMessage[] = [];
    badPair.client.onMessage((m) => badMsgs.push(m));
    room.attachConnection(badPair.server);
    badPair.client.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: "P2",
      isBot: false,
      reconnectToken: "00000000000000000000000000000000",
    });
    await flushMemoryTransports();
    expect(badMsgs.some((m) => m.type === "error")).toBe(true);

    // Valid reconnect token rejoins cleanly with full PlayerView resync
    const p2Rejoin = createMemoryTransportPair("p2-rejoin");
    const p2RejoinMsgs: ServerMessage[] = [];
    p2Rejoin.client.onMessage((m) => p2RejoinMsgs.push(m));
    room.attachConnection(p2Rejoin.server);
    p2Rejoin.client.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: "P2",
      isBot: false,
      reconnectToken: token2,
    });
    await flushMemoryTransports();

    expect(room.getDisconnectedPlayerIds()).toEqual([]);
    expect(p2RejoinMsgs.some((m) => m.type === "welcome" && m.reconnected === true && m.playerId === 2)).toBe(true);
    const resync = p2RejoinMsgs.find((m) => m.type === "game_start");
    expect(resync?.type === "game_start" && resync.view.turn === 2).toBe(true);

    // Both commit turn 2 -> P2 receives state_delta from turn 2 to turn 3 and reconstructs cleanly
    p1.client.send({ type: "submit_orders", seq: 2, turn: 2, orders: createEmptyTurnOrders(2), ready: true });
    p2Rejoin.client.send({ type: "submit_orders", seq: 1, turn: 2, orders: createEmptyTurnOrders(2), ready: true });
    await flushMemoryTransports();

    const delta3 = p2RejoinMsgs.find((m) => m.type === "state_delta");
    expect(delta3?.type === "state_delta" && delta3.delta.turn === 3).toBe(true);
    if (resync?.type === "game_start" && delta3?.type === "state_delta") {
      const reconstructed: PlayerView = applyPlayerViewDelta(resync.view, delta3.delta);
      expect(reconstructed.turn).toBe(3);
    }
    room.dispose();
  });

  test("turn timer auto-commits unready players preserving their latest draft", async () => {
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 2,
      turnTimerSec: 0.15,
    });

    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P1", isBot: false });
    p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P2", isBot: false });
    await flushMemoryTransports();
    p1.client.send({ type: "ready", ready: true });
    p2.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    expect(room.getState()?.turn).toBe(1);
    expect(room.getTurnTimerState()?.turn).toBe(1);

    // P1 submits a draft (ready=false) setting research; P2 does nothing
    p1.client.send({
      type: "submit_orders",
      seq: 1,
      turn: 1,
      orders: { ...createEmptyTurnOrders(1), empire: { research: "bronze_working" } },
      ready: false,
    });
    await flushMemoryTransports();

    // Wait for timer expiry
    await new Promise((r) => setTimeout(r, 250));
    expect(room.getState()?.turn).toBeGreaterThanOrEqual(2);
    expect(room.getState()?.players.get(1)?.currentResearch).toBe("bronze_working");
    room.dispose();
  });

  test("disconnected-player AI takeover submits orders and hands back on reconnect", async () => {
    let takeoverCalls = 0;
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 2,
      botTakeoverOnDisconnect: true,
      createTakeoverAgent: ({ name }) => ({
        name,
        decideTurn(view) {
          takeoverCalls++;
          return { ...createEmptyTurnOrders(view.turn), empire: { research: "alphabet" } };
        },
      }),
    });

    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    const p2Msgs: ServerMessage[] = [];
    p2.client.onMessage((m) => p2Msgs.push(m));
    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P1", isBot: false });
    p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "P2", isBot: false });
    await flushMemoryTransports();

    const token2 =
      p2Msgs.find((m) => m.type === "welcome")?.type === "welcome"
        ? (p2Msgs.find((m) => m.type === "welcome") as Extract<ServerMessage, { type: "welcome" }>).reconnectToken
        : undefined;

    p1.client.send({ type: "ready", ready: true });
    p2.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    // P2 disconnects -> takeover agent immediately submits for turn 1
    p2.client.close();
    await flushMemoryTransports();
    expect(takeoverCalls).toBe(1);
    expect(room.getReadyPlayerIds()).toEqual([2]);

    // P1 commits -> resolves turn 1, takeover agent runs for turn 2
    p1.client.send({ type: "submit_orders", seq: 1, turn: 1, orders: createEmptyTurnOrders(1), ready: true });
    await flushMemoryTransports();
    expect(room.getState()?.turn).toBe(2);
    expect(room.getState()?.players.get(2)?.currentResearch).toBe("alphabet");
    expect(takeoverCalls).toBe(2);

    // P2 reconnects on turn 2 -> takeover stops for turn 3
    const p2Rejoin = createMemoryTransportPair("p2-rejoin");
    room.attachConnection(p2Rejoin.server);
    p2Rejoin.client.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: "P2",
      isBot: false,
      reconnectToken: token2,
    });
    await flushMemoryTransports();

    p1.client.send({ type: "submit_orders", seq: 2, turn: 2, orders: createEmptyTurnOrders(2), ready: true });
    await flushMemoryTransports();
    expect(room.getState()?.turn).toBe(3);
    // Still 2 calls because human reconnected and takeover is no longer active
    expect(takeoverCalls).toBe(2);
    room.dispose();
  });

  test("live WebSocket end-to-end: delta updates and token-gated remote spectator with POV switching", async () => {
    const srv = startWebSocketServer(0, {
      config: TEST_CONFIG,
      minPlayers: 2,
      allowSpectators: true,
      spectatorToken: "watch-secret",
    });

    try {
      const c1 = new WebSocketClientTransport(srv.url);
      const c2 = new WebSocketClientTransport(srv.url);
      const badSpec = new WebSocketClientTransport(srv.url);
      const spec = new WebSocketClientTransport(srv.url);

      const c1Msgs: ServerMessage[] = [];
      const badSpecMsgs: ServerMessage[] = [];
      const specMsgs: ServerMessage[] = [];
      c1.onMessage((m) => c1Msgs.push(m));
      badSpec.onMessage((m) => badSpecMsgs.push(m));
      spec.onMessage((m) => specMsgs.push(m));

      c1.send({ type: "hello", version: PROTOCOL_VERSION, name: "Alice", isBot: false });
      c2.send({ type: "hello", version: PROTOCOL_VERSION, name: "Bob", isBot: false });
      badSpec.send({
        type: "hello",
        version: PROTOCOL_VERSION,
        name: "Intruder",
        isBot: false,
        role: "spectator",
        spectatorToken: "wrong",
      });
      spec.send({
        type: "hello",
        version: PROTOCOL_VERSION,
        name: "Caster",
        isBot: false,
        role: "spectator",
        spectatorToken: "watch-secret",
      });

      const waitUntil = async (cond: () => boolean, timeoutMs = 3000) => {
        const deadline = Date.now() + timeoutMs;
        while (!cond() && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 15));
        }
        if (!cond()) throw new Error("Timed out waiting for WebSocket condition");
      };

      await waitUntil(
        () =>
          c1Msgs.some((m) => m.type === "welcome") &&
          badSpecMsgs.some((m) => m.type === "error") &&
          specMsgs.some((m) => m.type === "welcome" && m.isSpectator === true),
      );

      c1.send({ type: "ready", ready: true });
      c2.send({ type: "ready", ready: true });
      await waitUntil(
        () => c1Msgs.some((m) => m.type === "game_start") && specMsgs.some((m) => m.type === "game_start"),
      );

      // Spectator cannot submit orders
      spec.send({ type: "submit_orders", seq: 1, turn: 1, orders: createEmptyTurnOrders(1), ready: true });
      await waitUntil(() => specMsgs.some((m) => m.type === "error" && m.message.includes("read-only")));

      // Spectator can switch POV to player 1
      spec.send({ type: "set_spectator_pov", pov: 1, combinedFog: false });
      await waitUntil(() => specMsgs.some((m) => m.type === "state_update" && m.view.self.id === 1));

      // Advance a turn -> both player and spectator receive state_delta over WebSocket
      c1.send({ type: "submit_orders", seq: 1, turn: 1, orders: createEmptyTurnOrders(1), ready: true });
      c2.send({ type: "submit_orders", seq: 1, turn: 1, orders: createEmptyTurnOrders(1), ready: true });
      await waitUntil(
        () =>
          c1Msgs.some((m) => m.type === "state_delta" && m.delta.turn === 2) &&
          specMsgs.some((m) => m.type === "state_delta" && m.delta.turn === 2),
      );

      c1.close();
      c2.close();
      badSpec.close();
      spec.close();
    } finally {
      srv.stop();
    }
  });
});
