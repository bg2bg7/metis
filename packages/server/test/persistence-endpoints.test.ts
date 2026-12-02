import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createEmptyTurnOrders,
  deserializeGameState,
  type GameReplayLog,
  type GameSaveSnapshot,
  hashGameState,
  verifyReplayLog,
} from "@metis/engine";
import {
  createMemoryTransportPair,
  flushMemoryTransports,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "@metis/protocol";
import { GameRoom, startWebSocketServer } from "../src";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Server Save / Load, Replay Auth & Lobby Hardening", () => {
  test("HTTP POST /save, POST /load, GET /replay with Bearer auth and /save chat command", async () => {
    const saveDir = mkdtempSync(join(tmpdir(), "metis-srv-test-"));
    tempDirs.push(saveDir);
    const adminToken = "test-secret-token-123";
    const authHeaders = { authorization: `Bearer ${adminToken}` };

    const srv = startWebSocketServer(
      0,
      {
        minPlayers: 2,
        saveDir,
        config: {
          seed: 101,
          width: 24,
          height: 16,
          wrapX: true,
          wrapY: false,
          turnMode: "wego",
          maxTurns: 30,
        },
      },
      { adminToken },
    );

    try {
      const p1 = createMemoryTransportPair("p1");
      const p2 = createMemoryTransportPair("p2");
      const p1Msgs: ServerMessage[] = [];
      p1.client.onMessage((m) => p1Msgs.push(m));
      p2.client.onMessage(() => {});

      srv.room.attachConnection(p1.server);
      srv.room.attachConnection(p2.server);

      p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Alice", isBot: false });
      p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Bob", isBot: false });
      p1.client.send({ type: "ready", ready: true });
      p2.client.send({ type: "ready", ready: true });
      await flushMemoryTransports();

      expect(srv.room.isStarted()).toBe(true);

      // Advance 2 turns
      for (let t = 1; t <= 2; t++) {
        p1.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
        p2.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
        await flushMemoryTransports();
      }
      expect(srv.room.getState()!.turn).toBe(3);

      // Unauthenticated requests are rejected with 401
      expect((await fetch(`${srv.httpUrl}/save`, { method: "POST" })).status).toBe(401);
      expect((await fetch(`${srv.httpUrl}/replay`)).status).toBe(401);
      expect(
        (await fetch(`${srv.httpUrl}/save`, { method: "POST", headers: { authorization: "Bearer wrong" } })).status,
      ).toBe(401);

      // 1. POST /save with valid Bearer token returns valid GameSaveSnapshot JSON
      const saveRes = await fetch(`${srv.httpUrl}/save`, { method: "POST", headers: authHeaders });
      expect(saveRes.status).toBe(200);
      const snap = (await saveRes.json()) as GameSaveSnapshot;
      expect(snap.format).toBe("metis-save");
      expect(snap.turn).toBe(3);
      expect(snap.stateHash).toBe(hashGameState(srv.room.getState()!));

      // 2. GET /replay with valid Bearer token returns deterministic log that verifies 100%
      const repRes = await fetch(`${srv.httpUrl}/replay`, { headers: authHeaders });
      expect(repRes.status).toBe(200);
      const replay = (await repRes.json()) as GameReplayLog;
      expect(replay.format).toBe("metis-replay");
      expect(replay.turns.length).toBe(2);
      const check = verifyReplayLog(replay);
      expect(check.valid).toBe(true);

      // 3. In-game `/save quick` chat command writes files to saveDir
      p1.client.send({ type: "chat", text: "/save quick" });
      await flushMemoryTransports();
      expect(existsSync(join(saveDir, "quick.metis-save.json"))).toBe(true);
      expect(existsSync(join(saveDir, "quick.metis-replay.json"))).toBe(true);
      expect(p1Msgs.some((m) => m.type === "chat" && m.text.includes("Saved Turn 3"))).toBe(true);

      // 4. Advance 1 more turn, then POST /load to rewind back to Turn 3 snapshot
      p1.client.send({ type: "submit_orders", seq: 3, turn: 3, orders: createEmptyTurnOrders(3), ready: true });
      p2.client.send({ type: "submit_orders", seq: 3, turn: 3, orders: createEmptyTurnOrders(3), ready: true });
      await flushMemoryTransports();
      expect(srv.room.getState()!.turn).toBe(4);

      const loadRes = await fetch(`${srv.httpUrl}/load`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify(snap),
      });
      expect(loadRes.status).toBe(200);
      expect(srv.room.getState()!.turn).toBe(3);
      expect(hashGameState(srv.room.getState()!)).toBe(snap.stateHash);

      // 5. Boot a fresh GameRoom from initialState and verify slot resumption
      const resumedRoom = new GameRoom({
        minPlayers: 2,
        config: snap.config,
        initialState: deserializeGameState(snap),
      });
      const r1 = createMemoryTransportPair("r1");
      const r2 = createMemoryTransportPair("r2");
      let r1Turn = 0;
      r1.client.onMessage((m) => {
        if (m.type === "game_start") r1Turn = m.view.turn;
      });
      r2.client.onMessage(() => {});
      resumedRoom.attachConnection(r1.server);
      resumedRoom.attachConnection(r2.server);
      r1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Alice", isBot: false });
      r2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Bob", isBot: false });
      r1.client.send({ type: "ready", ready: true });
      r2.client.send({ type: "ready", ready: true });
      await flushMemoryTransports();
      expect(r1Turn).toBe(3);
    } finally {
      srv.stop();
    }
  });

  test("returns 403 when adminToken is unconfigured, 413 on oversized /load, and allows unauthenticated /replay after gameOver", async () => {
    const srv = startWebSocketServer(
      0,
      {
        minPlayers: 2,
        config: {
          seed: 55,
          width: 20,
          height: 14,
          wrapX: true,
          wrapY: false,
          turnMode: "wego",
          maxTurns: 2,
        },
      },
      { maxHttpBodyBytes: 256 },
    );

    try {
      const p1 = createMemoryTransportPair("p1");
      const p2 = createMemoryTransportPair("p2");
      p1.client.onMessage(() => {});
      p2.client.onMessage(() => {});
      srv.room.attachConnection(p1.server);
      srv.room.attachConnection(p2.server);
      p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "A", isBot: false });
      p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "B", isBot: false });
      p1.client.send({ type: "ready", ready: true });
      p2.client.send({ type: "ready", ready: true });
      await flushMemoryTransports();

      // Unconfigured adminToken -> 403 on /save, /load, and mid-game /replay
      expect((await fetch(`${srv.httpUrl}/save`, { method: "POST" })).status).toBe(403);
      expect((await fetch(`${srv.httpUrl}/load`, { method: "POST", body: "{}" })).status).toBe(403);
      expect((await fetch(`${srv.httpUrl}/replay`)).status).toBe(403);

      // Advance until gameOver (maxTurns = 2)
      for (let t = 1; t <= 2; t++) {
        p1.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
        p2.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
        await flushMemoryTransports();
      }
      expect(srv.room.getState()!.gameOver).toBe(true);

      // Post-gameOver GET /replay is publicly readable without token
      const postGameReplay = await fetch(`${srv.httpUrl}/replay`);
      expect(postGameReplay.status).toBe(200);
    } finally {
      srv.stop();
    }

    // Separate server with tiny maxHttpBodyBytes + adminToken -> 413 on oversized /load
    const limitedSrv = startWebSocketServer(
      0,
      {
        minPlayers: 1,
        config: { seed: 1, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 10 },
      },
      { adminToken: "tok", maxHttpBodyBytes: 64 },
    );
    try {
      const res = await fetch(`${limitedSrv.httpUrl}/load`, {
        method: "POST",
        headers: { authorization: "Bearer tok", "content-type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(200) }),
      });
      expect(res.status).toBe(413);
    } finally {
      limitedSrv.stop();
    }
  });

  test("prevents duplicate hello ghost slots and enforces maxPlayers in GameRoom", async () => {
    const room = new GameRoom({
      minPlayers: 2,
      maxPlayers: 2,
      config: { seed: 9, width: 20, height: 14, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
    });

    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    const p3 = createMemoryTransportPair("p3");
    const p1Msgs: ServerMessage[] = [];
    const p3Msgs: ServerMessage[] = [];
    let p3Closed = false;

    p1.client.onMessage((m) => p1Msgs.push(m));
    p2.client.onMessage(() => {});
    p3.client.onMessage((m) => p3Msgs.push(m));
    p3.client.onClose(() => {
      p3Closed = true;
    });

    room.attachConnection(p1.server);
    room.attachConnection(p2.server);
    room.attachConnection(p3.server);

    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Alice", isBot: false });
    // Duplicate hello on same connection must be rejected and not create a ghost slot
    p1.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "AliceClone", isBot: false });
    p2.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Bob", isBot: false });
    p3.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Charlie", isBot: false });
    await flushMemoryTransports();

    expect(p1Msgs.some((m) => m.type === "error" && m.message.includes("Already registered"))).toBe(true);
    expect(p3Msgs.some((m) => m.type === "error" && m.message.includes("Room is full"))).toBe(true);
    expect(p3Closed).toBe(true);

    // P1 and P2 can still ready up and start cleanly (proving no ghost slot blocks auto-start)
    p1.client.send({ type: "ready", ready: true });
    p2.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();
    expect(room.isStarted()).toBe(true);
    expect(room.getState()!.playerOrder.length).toBe(2);
  });
});
