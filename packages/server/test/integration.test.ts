import { describe, expect, it } from "bun:test";
import { HeuristicAgent, HeuristicBot, runHeadlessSimulation } from "@metis/bot";
import { createEmptyTurnOrders, hashGameState, OrderDraft } from "@metis/engine";
import {
  AgentClient,
  createMemoryTransportPair,
  flushMemoryTransports,
  type PlayerAgent,
  PROTOCOL_VERSION,
  type ServerMessage,
  WebSocketClientTransport,
} from "@metis/protocol";
import { GameRoom, startWebSocketServer } from "@metis/server";

describe("server & bot WeGo integration", () => {
  it("runs a 30-turn headless WeGo bot-vs-bot simulation deterministically over MemoryTransport", async () => {
    const stateA = await runHeadlessSimulation({
      seed: 2026,
      turns: 30,
      botCount: 2,
      width: 22,
      height: 16,
    });
    const stateB = await runHeadlessSimulation({
      seed: 2026,
      turns: 30,
      botCount: 2,
      width: 22,
      height: 16,
    });

    expect(stateA.gameOver).toBe(true);
    expect(hashGameState(stateA)).toBe(hashGameState(stateB));
    expect(stateA.cities.size).toBeGreaterThanOrEqual(2);
  });

  it("supports draft overwrite, uncommit, and simultaneous resolution once all players commit", async () => {
    const flush = () => flushMemoryTransports();
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 99,
        width: 18,
        height: 12,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 20,
      },
    });

    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    const p1Msgs: ServerMessage[] = [];
    const p2Msgs: ServerMessage[] = [];
    p1Pair.client.onMessage((m) => p1Msgs.push(m));
    p2Pair.client.onMessage((m) => p2Msgs.push(m));

    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    p1Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Human", isBot: false });
    p2Pair.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Script", isBot: true });
    p1Pair.client.send({ type: "ready", ready: true });
    p2Pair.client.send({ type: "ready", ready: true });
    await flush();

    expect(room.isStarted()).toBe(true);
    expect(room.getState()!.turn).toBe(1);

    // P1 submits a draft (ready=false) -> turn does not advance
    const d1 = new OrderDraft(1);
    d1.patchEmpireOrder({ research: "pottery" });
    p1Pair.client.send({ type: "submit_orders", seq: 1, turn: 1, orders: d1.toTurnOrders(), ready: false });
    await flush();
    expect(room.getReadyPlayerIds()).toEqual([]);
    expect(room.getState()!.turn).toBe(1);

    // P1 commits, then uncommits and overwrites research to bronze_working
    p1Pair.client.send({ type: "submit_orders", seq: 2, turn: 1, orders: d1.toTurnOrders(), ready: true });
    await flush();
    expect(room.getReadyPlayerIds()).toEqual([1]);

    const d1Revised = new OrderDraft(1);
    d1Revised.patchEmpireOrder({ research: "bronze_working" });
    p1Pair.client.send({ type: "submit_orders", seq: 3, turn: 1, orders: d1Revised.toTurnOrders(), ready: false });
    await flush();
    expect(room.getReadyPlayerIds()).toEqual([]);

    // P1 re-commits revised orders, P2 commits -> turn resolves to turn 2 with bronze_working!
    p1Pair.client.send({ type: "submit_orders", seq: 4, turn: 1, orders: d1Revised.toTurnOrders(), ready: true });
    p2Pair.client.send({ type: "submit_orders", seq: 1, turn: 1, orders: createEmptyTurnOrders(1), ready: true });
    await flush();

    expect(room.getState()!.turn).toBe(2);
    expect(room.getState()!.players.get(1)!.currentResearch).toBe("bronze_working");
    expect(p1Msgs.some((m) => m.type === "state_update" && m.view.turn === 2)).toBe(true);
    expect(p2Msgs.some((m) => m.type === "state_update" && m.view.turn === 2)).toBe(true);
  });

  it("treats scripted PlayerAgent and HeuristicAgent identically over AgentClient", async () => {
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => {
      resolveDone = r;
    });

    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 55,
        width: 18,
        height: 12,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 6,
      },
      onGameOver() {
        resolveDone();
      },
    });

    const customScriptAgent: PlayerAgent = {
      name: "ScriptedPlayer",
      isBot: false,
      decideTurn(view) {
        const draft = new OrderDraft(view.turn);
        const settler = view.units.find((u) => u.ownerId === view.self.id && u.type === "settlers");
        if (settler && view.cities.filter((c) => c.ownerId === view.self.id).length === 0) {
          draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Scriptopolis" } });
        }
        return draft.toTurnOrders();
      },
    };

    const p1 = createMemoryTransportPair("script");
    const p2 = createMemoryTransportPair("bot");
    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    const c1 = new AgentClient(customScriptAgent, p1.client);
    const c2 = new AgentClient(new HeuristicAgent("Heuristic"), p2.client);
    c1.start();
    c2.start();
    await done;

    const finalState = room.getState()!;
    expect(finalState.gameOver).toBe(true);
    expect([...finalState.cities.values()].some((c) => c.name === "Scriptopolis")).toBe(true);
  });

  it("runs a live multi-bot WeGo game over Bun.serve WebSockets", async () => {
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => {
      resolveDone = r;
    });

    const srv = startWebSocketServer(0, {
      minPlayers: 2,
      config: {
        seed: 77,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 10,
      },
      onGameOver() {
        resolveDone();
      },
    });

    const t1 = new WebSocketClientTransport(srv.url);
    const t2 = new WebSocketClientTransport(srv.url);
    const bot1 = new HeuristicBot("WsBot-1", t1);
    const bot2 = new HeuristicBot("WsBot-2", t2);

    try {
      bot1.start();
      bot2.start();
      await done;

      const finalState = srv.room.getState();
      expect(finalState).not.toBeNull();
      expect(finalState!.gameOver).toBe(true);
      expect(finalState!.cities.size).toBeGreaterThanOrEqual(2);
    } finally {
      t1.close();
      t2.close();
      srv.stop();
    }
  });
});
