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
  it("keeps mouse pathing off until a unit is selected, clears on cancel, and drives City UI worker & queue controls", async () => {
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

    // No unit is auto-selected on start -> hovering does NOT show pathing
    expect(client.selectedUnitId).toBeNull();
    const settler = client.view!.units.find((u) => u.ownerId === client.view!.self.id && u.type === "settlers")!;
    client.setHoveredHex({ col: settler.col, row: Math.max(0, settler.row - 1) });
    expect(client.hoverPath).toHaveLength(0);

    // Selecting the settler activates hover pathing, and clearSelection() immediately turns it off
    client.selectedUnitId = settler.id;
    client.setHoveredHex({ col: settler.col, row: Math.min(13, settler.row + 1) });
    client.clearSelection();
    expect(client.selectedUnitId).toBeNull();
    expect(client.hoverPath).toHaveLength(0);

    // Found a city, open City UI modal, toggle citizens, and edit build queue
    client.selectedUnitId = settler.id;
    client.issueUnitOrder("found_city");
    await flushMicrotasks();

    const ownCity = client.view!.cities.find((c) => c.ownerId === client.view!.self.id)!;
    expect(ownCity).toBeDefined();
    expect(ownCity.ownDetails!.workableTileIndices.length).toBeGreaterThan(0);

    client.openCityModal(ownCity.id);
    expect(client.openCityModalId).toBe(ownCity.id);

    // Toggle a workable tile manually
    const altTile = ownCity.ownDetails!.workableTileIndices.find(
      (idx) => !ownCity.ownDetails!.workedTileIndices.includes(idx),
    )!;
    client.toggleCityWorkerTile(ownCity.id, altTile);
    await flushMicrotasks();
    const afterWorker = client.view!.cities.find((c) => c.id === ownCity.id)!;
    expect(afterWorker.ownDetails!.manualWorkers).toBe(true);
    expect(afterWorker.ownDetails!.workedTileIndices).toContain(altTile);

    // Enqueue Barracks and Workers, move Workers up, remove Barracks
    client.enqueueCityProduction(ownCity.id, { kind: "building", id: "barracks" });
    await flushMicrotasks();
    client.enqueueCityProduction(ownCity.id, { kind: "unit", id: "workers" });
    await flushMicrotasks();
    client.moveQueueItemUp(ownCity.id, 1);
    await flushMicrotasks();
    let qCity = client.view!.cities.find((c) => c.id === ownCity.id)!;
    expect(qCity.ownDetails!.buildQueue[0]).toEqual({ kind: "unit", id: "workers" });
    expect(qCity.ownDetails!.buildQueue[1]).toEqual({ kind: "building", id: "barracks" });

    client.removeQueueItem(ownCity.id, 1);
    await flushMicrotasks();
    qCity = client.view!.cities.find((c) => c.id === ownCity.id)!;
    expect(qCity.ownDetails!.buildQueue).toHaveLength(1);

    client.closeCityModal();
    expect(client.openCityModalId).toBeNull();

    // Options menu & Show Tile Borders toggle
    expect(client.options.showTileBorders).toBe(false);
    expect(client.optionsModalOpen).toBe(false);
    client.toggleOptionsModal();
    expect(client.optionsModalOpen).toBe(true);
    client.toggleTileBorders();
    expect(client.options.showTileBorders).toBe(true);
    client.closeOptionsModal();
    expect(client.optionsModalOpen).toBe(false);

    // Tech Tree modal & goal selection
    client.toggleTechModal();
    expect(client.techModalOpen).toBe(true);
    client.setResearchGoal("the_republic");
    await flushMicrotasks();
    expect(client.view!.self.researchGoal).toBe("the_republic");
    expect(client.view!.self.currentResearch).not.toBeNull();
    client.closeTechModal();
    expect(client.techModalOpen).toBe(false);

    // End turn -> bot plays -> turn advances to 2
    client.endTurn();
    await flushMicrotasks(20);
    expect(client.view!.turn).toBe(2);
    expect(client.isMyTurn()).toBe(true);
  });
});
