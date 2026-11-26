import { describe, expect, it } from "bun:test";
import { HeuristicBot } from "@arete/bot";
import { ClientController } from "@arete/client-sdl";
import { createMemoryTransportPair } from "@arete/protocol";
import { GameRoom } from "@arete/server";

async function flushMicrotasks(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 1));
  }
}

describe("ClientController end-to-end flow (headless)", () => {
  it("joins a GameRoom, selects units, founds a city, cycles production & research, and ends turn", async () => {
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 42,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "alternating",
        maxTurns: 20,
      },
    });

    const humanPair = createMemoryTransportPair("human");
    const botPair = createMemoryTransportPair("bot");
    room.attachConnection(humanPair.server);
    room.attachConnection(botPair.server);

    const client = new ClientController("Human", humanPair.client);
    const bot = new HeuristicBot("Bot", botPair.client);

    client.connect();
    bot.start();
    await flushMicrotasks();

    expect(client.view).not.toBeNull();
    expect(client.isMyTurn()).toBe(true);

    // Select a settler and found a city
    const settler = client.view!.units.find((u) => u.ownerId === client.view!.self.id && u.type === "settlers")!;
    expect(settler).toBeDefined();
    client.selectedUnitId = settler.id;
    client.issueUnitOrder("found_city");
    await flushMicrotasks();

    const ownCity = client.view!.cities.find((c) => c.ownerId === client.view!.self.id);
    expect(ownCity).toBeDefined();

    // Cycle city production & research
    const prodBefore = ownCity!.ownDetails!.production.id;
    client.cycleCityProduction(ownCity!.id);
    client.cycleResearch();
    await flushMicrotasks();

    const updatedCity = client.view!.cities.find((c) => c.id === ownCity!.id)!;
    expect(updatedCity.ownDetails!.production.id).not.toBe(prodBefore);
    expect(client.view!.self.currentResearch).not.toBeNull();

    // End turn -> bot plays -> turn advances to 2 and returns to human
    client.endTurn();
    await flushMicrotasks(20);
    expect(client.view!.turn).toBe(2);
    expect(client.isMyTurn()).toBe(true);
  });
});
