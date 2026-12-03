import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmptyTurnOrders } from "@metis/engine";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  ClientController,
  clearReconnectSession,
  loadMultiplayerPrefs,
  recordRecentServer,
  saveMultiplayerPrefs,
  saveReconnectSession,
  WaitingRoomRenderer,
} from "../src";
import { fontPath, resolveLibPath } from "../src/platform";
import { Sdl3Context } from "../src/sdl3";

describe("v0.8-alpha Client Multiplayer & Waiting Room", () => {
  test("persists recent servers, reconnect session, and host prefs in multiplayer.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "metis-mp-prefs-"));
    const cfgPath = join(dir, "multiplayer.json");
    try {
      expect(loadMultiplayerPrefs(cfgPath).recentServers).toEqual([]);
      recordRecentServer("ws://127.0.0.1:7777/ws", cfgPath);
      recordRecentServer("ws://10.0.0.2:7777/ws", cfgPath);
      recordRecentServer("ws://127.0.0.1:7777/ws", cfgPath); // deduplicated & moved to front
      saveReconnectSession(
        {
          url: "ws://127.0.0.1:7777/ws",
          playerName: "Alice",
          playerId: 1,
          reconnectToken: "tok-abc",
          savedAt: 123456,
        },
        cfgPath,
      );
      saveMultiplayerPrefs({ hostTurnTimerSec: 120, hostAllowSpectators: true, hostBotTakeover: false }, cfgPath);

      const loaded = loadMultiplayerPrefs(cfgPath);
      expect(loaded.recentServers).toEqual(["ws://127.0.0.1:7777/ws", "ws://10.0.0.2:7777/ws"]);
      expect(loaded.lastSession?.reconnectToken).toBe("tok-abc");
      expect(loaded.hostTurnTimerSec).toBe(120);
      expect(loaded.hostAllowSpectators).toBe(true);
      expect(loaded.hostBotTakeover).toBe(false);

      clearReconnectSession(cfgPath);
      expect(loadMultiplayerPrefs(cfgPath).lastSession).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ClientController waiting room, delta updates, turn timer, and reattachTransport reconnect", async () => {
    const room = new GameRoom({
      config: {
        seed: 55,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
      },
      minPlayers: 2,
      autoStartWhenAllReady: false,
      useDeltaUpdates: true,
      turnTimerSec: 120,
    });

    const p1 = createMemoryTransportPair("host");
    const p2 = createMemoryTransportPair("guest");
    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    const c1 = new ClientController("Host", p1.client, { autoReady: false });
    const c2 = new ClientController("Guest", p2.client, { autoReady: false });
    c1.connect();
    c2.connect();
    await flushMemoryTransports();

    expect(c1.isHost).toBe(true);
    expect(c2.isHost).toBe(false);
    expect(c1.reconnectToken).toBeTruthy();
    expect(c2.reconnectToken).toBeTruthy();
    expect(c1.lobbyPlayers.length).toBe(2);
    expect(c1.lobbyPlayers.every((p) => !p.ready)).toBe(true);

    // Waiting-room nation update & ready toggle
    c2.setLobbyNationLeader("egypt", "hatshepsut");
    c1.setLobbyReady(true);
    c2.setLobbyReady(true);
    await flushMemoryTransports();

    expect(c1.lobbyPlayers.find((p) => p.name === "Guest")?.nationId).toBe("egypt");
    expect(room.isStarted()).toBe(false);

    // Host starts game
    c1.requestStartGame();
    await flushMemoryTransports();
    expect(c1.view?.turn).toBe(1);
    expect(c2.view?.turn).toBe(1);
    expect(c1.getRemainingTurnTimerSec()).toBeGreaterThan(0);

    // Both select research & commit turn 1 -> ClientController reconstructs turn 2 from state_delta
    c1.cycleResearch();
    c2.cycleResearch();
    c1.toggleCommitTurn();
    c2.toggleCommitTurn();
    await flushMemoryTransports();
    expect(c1.view?.turn).toBe(2);
    expect(c2.view?.turn).toBe(2);

    // Guest drops and reconnects via reattachTransport
    p2.client.close();
    await flushMemoryTransports();
    expect(c2.connectionState).toBe("disconnected");
    expect(c1.disconnectedPlayerIds).toEqual([2]);

    const p2Reconnect = createMemoryTransportPair("guest-2");
    room.attachConnection(p2Reconnect.server);
    c2.reattachTransport(p2Reconnect.client);
    await flushMemoryTransports();

    expect(c2.connectionState).toBe("connected");
    expect(c1.disconnectedPlayerIds).toEqual([]);
    expect(c2.view?.turn).toBe(2);

    // Confirm turn 2 -> 3 works after reconnect
    p1.client.send({ type: "submit_orders", seq: 99, turn: 2, orders: createEmptyTurnOrders(2), ready: true });
    c2.toggleCommitTurn();
    await flushMemoryTransports();
    expect(c2.view?.turn).toBe(3);

    room.dispose();
  });

  test("WaitingRoomRenderer renders headlessly and exposes interactive hitboxes", async () => {
    const lib = dlopen(resolveLibPath("SDL3"), {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const sdl = Sdl3Context.create("Metis WaitingRoom Test", 1024, 680, fontPath(), { fullscreen: false });
    const room = new GameRoom({
      config: { seed: 7, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
      minPlayers: 2,
      autoStartWhenAllReady: false,
    });
    try {
      const p1 = createMemoryTransportPair("h1");
      const p2 = createMemoryTransportPair("g1");
      room.attachConnection(p1.server);
      room.attachConnection(p2.server);

      const c1 = new ClientController("Host", p1.client, { autoReady: false });
      const c2 = new ClientController("Guest", p2.client, { autoReady: false });
      c1.connect();
      c2.connect();
      c1.setLobbyReady(true);
      c2.setLobbyReady(true);
      await flushMemoryTransports();

      const wr = new WaitingRoomRenderer(sdl);
      wr.render(c1, "ws://127.0.0.1:7777/ws", 1024, 680, () => {}, false);

      const kinds = new Set(wr.getHitBoxes().map((h) => h.hit.kind));
      expect(kinds.has("copy_url")).toBe(true);
      expect(kinds.has("cycle_nation")).toBe(true);
      expect(kinds.has("cycle_leader")).toBe(true);
      expect(kinds.has("toggle_ready")).toBe(true);
      expect(kinds.has("start_game")).toBe(true);
      expect(kinds.has("cancel_lobby")).toBe(true);
    } finally {
      room.dispose();
      sdl.destroy();
    }
  });
});
