import { describe, expect, test } from "bun:test";
import { createEmptyTurnOrders } from "@metis/engine";
import {
  AgentClient,
  createMemoryTransportPair,
  flushMemoryTransports,
  type PlayerAgent,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "@metis/protocol";
import { GameRoom } from "../src";

const TEST_CONFIG = {
  seed: 42,
  width: 20,
  height: 14,
  wrapX: true,
  wrapY: false,
  turnMode: "wego" as const,
  maxTurns: 25,
};

function createInstantBotAgent(name: string): PlayerAgent {
  return {
    name,
    isBot: true,
    decideTurn(view) {
      return createEmptyTurnOrders(view.turn);
    },
  };
}

describe("GameRoom lifecycle & disconnect safety", () => {
  test("dispose() closes all connections and prevents zombie bot microtask loops", async () => {
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 4,
      autoStartWhenAllReady: true,
    });

    const human = createMemoryTransportPair("human-1");
    let humanClosed = false;
    human.client.onClose(() => {
      humanClosed = true;
    });
    room.attachConnection(human.server);

    const botClosed: boolean[] = [];
    for (let i = 0; i < 3; i++) {
      const botPair = createMemoryTransportPair(`bot-${i + 1}`);
      botClosed.push(false);
      const idx = i;
      const origClose = botPair.server.close.bind(botPair.server);
      botPair.server.close = () => {
        botClosed[idx] = true;
        origClose();
      };
      room.attachConnection(botPair.server);
      const botClient = new AgentClient(createInstantBotAgent(`Bot-${i + 1}`), botPair.client);
      botClient.start();
    }

    human.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Human", isBot: false });
    human.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    expect(room.isStarted()).toBe(true);
    expect(room.getState()?.turn).toBe(1);

    // Simulate Regenerate Map / Return to Main Menu teardown
    room.dispose();
    human.client.close();
    await flushMemoryTransports();

    // Room must remain frozen on Turn 1 (never auto-playing turns 2..maxTurns)
    expect(room.getState()?.turn).toBe(1);
    expect(humanClosed).toBe(true);
    expect(botClosed).toEqual([true, true, true]);

    // Idempotent second dispose() and rejected late attachConnection()
    room.dispose();
    const late = createMemoryTransportPair("late-1");
    let lateClosed = false;
    late.client.onClose(() => {
      lateClosed = true;
    });
    room.attachConnection(late.server);
    await flushMemoryTransports();
    expect(lateClosed).toBe(true);
  });

  test("pauses turn auto-advance when all alive humans disconnect in a human+bot game", async () => {
    const room = new GameRoom({
      config: TEST_CONFIG,
      minPlayers: 3,
      autoStartWhenAllReady: true,
    });

    const human = createMemoryTransportPair("human-1");
    const humanMsgs: ServerMessage[] = [];
    human.client.onMessage((m) => humanMsgs.push(m));
    room.attachConnection(human.server);

    for (let i = 0; i < 2; i++) {
      const botPair = createMemoryTransportPair(`bot-${i + 1}`);
      room.attachConnection(botPair.server);
      new AgentClient(createInstantBotAgent(`Bot-${i + 1}`), botPair.client).start();
    }

    human.client.send({ type: "hello", version: PROTOCOL_VERSION, name: "Human", isBot: false });
    human.client.send({ type: "ready", ready: true });
    await flushMemoryTransports();

    const welcome = humanMsgs.find((m) => m.type === "welcome");
    expect(welcome?.type).toBe("welcome");
    const token = welcome?.type === "welcome" ? welcome.reconnectToken : undefined;
    expect(token).toBeDefined();
    expect(room.getState()?.turn).toBe(1);

    // Human disconnects without disposing the room (e.g. network drop)
    human.client.close();
    await flushMemoryTransports();

    // Bots must NOT sprint through turns while 0 humans are connected
    expect(room.getState()?.turn).toBe(1);

    // Human reconnects and commits Turn 1 -> room advances cleanly to Turn 2
    const human2 = createMemoryTransportPair("human-2");
    room.attachConnection(human2.server);
    human2.client.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: "Human",
      isBot: false,
      reconnectToken: token,
    });
    await flushMemoryTransports();

    human2.client.send({
      type: "submit_orders",
      seq: 1,
      turn: 1,
      orders: createEmptyTurnOrders(1),
      ready: true,
    });
    await flushMemoryTransports();

    expect(room.getState()?.turn).toBe(2);
    room.dispose();
  });

  test("all-bot rooms without human slots continue advancing turns normally", async () => {
    const room = new GameRoom({
      config: { ...TEST_CONFIG, maxTurns: 3 },
      minPlayers: 2,
      autoStartWhenAllReady: true,
    });

    for (let i = 0; i < 2; i++) {
      const botPair = createMemoryTransportPair(`bot-${i + 1}`);
      room.attachConnection(botPair.server);
      new AgentClient(createInstantBotAgent(`Bot-${i + 1}`), botPair.client).start();
    }

    await flushMemoryTransports();
    expect(room.getState()?.turn).toBeGreaterThanOrEqual(3);
    expect(room.getState()?.gameOver).toBe(true);
    room.dispose();
  });
});
