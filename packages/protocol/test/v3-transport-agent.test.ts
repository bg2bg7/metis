import { describe, expect, test } from "bun:test";
import { buildPlayerView, createEmptyTurnOrders, createGameState, diffPlayerViews, resolveTurn } from "@metis/engine";
import {
  AgentClient,
  createMemoryTransportPair,
  flushMemoryTransports,
  PROTOCOL_VERSION,
  parseClientMessage,
  parseServerMessage,
  type ServerMessage,
} from "../src";

describe("Protocol v3 message parsing", () => {
  test("parses hello with reconnectToken, role, and spectatorToken", () => {
    const raw = JSON.stringify({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: "Alice",
      isBot: false,
      reconnectToken: "abcdef1234567890",
      role: "spectator",
      spectatorToken: "secret-spec",
    });
    const parsed = parseClientMessage(raw);
    expect(parsed).toEqual({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: "Alice",
      isBot: false,
      reconnectToken: "abcdef1234567890",
      role: "spectator",
      spectatorToken: "secret-spec",
    });

    // Reject invalid role and oversized tokens
    expect(
      parseClientMessage(
        JSON.stringify({ type: "hello", version: PROTOCOL_VERSION, name: "X", isBot: false, role: "admin" }),
      ),
    ).toBeNull();
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "hello",
          version: PROTOCOL_VERSION,
          name: "X",
          isBot: false,
          reconnectToken: "a".repeat(200),
        }),
      ),
    ).toBeNull();
  });

  test("parses lobby_update, start_game, cancel_lobby, and set_spectator_pov", () => {
    expect(parseClientMessage(JSON.stringify({ type: "lobby_update", nationId: "rome", leaderId: null }))).toEqual({
      type: "lobby_update",
      nationId: "rome",
      leaderId: null,
    });
    expect(parseClientMessage(JSON.stringify({ type: "lobby_update", nationId: "invalid_nation" }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "start_game" }))).toEqual({ type: "start_game" });
    expect(parseClientMessage(JSON.stringify({ type: "cancel_lobby" }))).toEqual({ type: "cancel_lobby" });
    expect(
      parseClientMessage(JSON.stringify({ type: "set_spectator_pov", pov: "observer", combinedFog: true })),
    ).toEqual({
      type: "set_spectator_pov",
      pov: "observer",
      combinedFog: true,
    });
    expect(parseClientMessage(JSON.stringify({ type: "set_spectator_pov", pov: 2, combinedFog: false }))).toEqual({
      type: "set_spectator_pov",
      pov: 2,
      combinedFog: false,
    });
    expect(parseClientMessage(JSON.stringify({ type: "set_spectator_pov", pov: -1, combinedFog: true }))).toBeNull();
  });

  test("parses v3 ServerMessages (welcome, lobby_state, state_delta, player_connection_update, turn_timer_update)", () => {
    const welcome = parseServerMessage(
      JSON.stringify({
        type: "welcome",
        version: PROTOCOL_VERSION,
        playerId: 1,
        reconnectToken: "tok123",
        isHost: true,
        reconnected: false,
        isSpectator: false,
      }),
    );
    expect(welcome).toEqual({
      type: "welcome",
      version: PROTOCOL_VERSION,
      playerId: 1,
      reconnectToken: "tok123",
      isHost: true,
      reconnected: false,
      isSpectator: false,
    });

    const connUpdate = parseServerMessage(
      JSON.stringify({
        type: "player_connection_update",
        playerId: 2,
        connected: false,
        botTakeover: true,
        disconnectedPlayerIds: [2],
      }),
    );
    expect(connUpdate).toEqual({
      type: "player_connection_update",
      playerId: 2,
      connected: false,
      botTakeover: true,
      disconnectedPlayerIds: [2],
    });

    const timerUpdate = parseServerMessage(
      JSON.stringify({
        type: "turn_timer_update",
        timer: { turn: 3, durationSec: 120, remainingMs: 45000 },
      }),
    );
    expect(timerUpdate).toEqual({
      type: "turn_timer_update",
      timer: { turn: 3, durationSec: 120, remainingMs: 45000 },
    });
    expect(parseServerMessage(JSON.stringify({ type: "turn_timer_update", timer: null }))).toEqual({
      type: "turn_timer_update",
      timer: null,
    });
  });
});

describe("AgentClient resilience & delta support", () => {
  test("recovers from sync/async decideTurn errors by submitting empty orders and applies state_delta", async () => {
    const state = createGameState(
      { seed: 11, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
      [
        { id: 1, name: "Bot", isBot: true },
        { id: 2, name: "Other", isBot: true },
      ],
    );
    const v1 = buildPlayerView(state, 1);
    resolveTurn(state, new Map());
    const v2 = buildPlayerView(state, 1);
    const delta1to2 = diffPlayerViews(v1, v2);

    const pair = createMemoryTransportPair("agent-test");
    const submittedTurns: number[] = [];
    const errors: number[] = [];

    pair.server.onMessage((msg) => {
      if (msg.type === "submit_orders") {
        submittedTurns.push(msg.turn);
      }
    });

    let callCount = 0;
    const agentClient = new AgentClient(
      {
        name: "FlakyBot",
        decideTurn(view) {
          callCount++;
          if (callCount === 1) throw new Error("sync boom");
          return Promise.reject(new Error(`async boom turn ${view.turn}`));
        },
      },
      pair.client,
      {
        onError(_err, turn) {
          errors.push(turn);
        },
      },
    );
    agentClient.start();
    pair.server.send({ type: "welcome", version: PROTOCOL_VERSION, playerId: 1 });
    pair.server.send({ type: "game_start", view: v1 });
    await flushMemoryTransports();

    const deltaMsg: ServerMessage = { type: "state_delta", delta: delta1to2, events: [] };
    pair.server.send(deltaMsg);
    await flushMemoryTransports();

    expect(errors).toEqual([1, 2]);
    expect(submittedTurns).toEqual([1, 2]);
    expect(createEmptyTurnOrders(1).turn).toBe(1);
  });
});
