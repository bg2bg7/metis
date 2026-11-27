import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createEmptyTurnOrders,
  deserializeGameState,
  hashGameState,
  verifyReplayLog,
  type GameReplayLog,
  type GameSaveSnapshot,
} from "@metis/engine";
import { createMemoryTransportPair, PROTOCOL_VERSION, type ServerMessage } from "@metis/protocol";
import { GameRoom, startWebSocketServer } from "../src";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Milestone 7 — Server Save / Load & Replay Endpoints", () => {
  test("HTTP POST /save, POST /load, GET /replay and /save chat command", async () => {
    const saveDir = mkdtempSync(join(tmpdir(), "metis-srv-test-"));
    tempDirs.push(saveDir);

    const srv = startWebSocketServer(0, {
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
    });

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
      await new Promise((r) => setTimeout(r, 10));

      expect(srv.room.isStarted()).toBe(true);

      // Advance 2 turns
      for (let t = 1; t <= 2; t++) {
        p1.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
        p2.client.send({ type: "submit_orders", seq: t, turn: t, orders: createEmptyTurnOrders(t), ready: true });
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(srv.room.getState()!.turn).toBe(3);

      // 1. POST /save returns valid GameSaveSnapshot JSON
      const saveRes = await fetch(`${srv.httpUrl}/save`, { method: "POST" });
      expect(saveRes.status).toBe(200);
      const snap = (await saveRes.json()) as GameSaveSnapshot;
      expect(snap.format).toBe("metis-save");
      expect(snap.turn).toBe(3);
      expect(snap.stateHash).toBe(hashGameState(srv.room.getState()!));

      // 2. GET /replay returns deterministic log that verifies 100%
      const repRes = await fetch(`${srv.httpUrl}/replay`);
      expect(repRes.status).toBe(200);
      const replay = (await repRes.json()) as GameReplayLog;
      expect(replay.format).toBe("metis-replay");
      expect(replay.turns.length).toBe(2);
      const check = verifyReplayLog(replay);
      expect(check.valid).toBe(true);

      // 3. In-game `/save quick` chat command writes files to saveDir
      p1.client.send({ type: "chat", text: "/save quick" });
      await new Promise((r) => setTimeout(r, 10));
      expect(existsSync(join(saveDir, "quick.metis-save.json"))).toBe(true);
      expect(existsSync(join(saveDir, "quick.metis-replay.json"))).toBe(true);
      expect(p1Msgs.some((m) => m.type === "chat" && m.text.includes("Saved Turn 3"))).toBe(true);

      // 4. Advance 1 more turn, then POST /load to rewind back to Turn 3 snapshot
      p1.client.send({ type: "submit_orders", seq: 3, turn: 3, orders: createEmptyTurnOrders(3), ready: true });
      p2.client.send({ type: "submit_orders", seq: 3, turn: 3, orders: createEmptyTurnOrders(3), ready: true });
      await new Promise((r) => setTimeout(r, 10));
      expect(srv.room.getState()!.turn).toBe(4);

      const loadRes = await fetch(`${srv.httpUrl}/load`, {
        method: "POST",
        headers: { "content-type": "application/json" },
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
      await new Promise((r) => setTimeout(r, 10));
      expect(r1Turn).toBe(3);
    } finally {
      srv.stop();
    }
  });
});
