import { describe, expect, it } from "bun:test";
import { HeuristicBot } from "@metis/bot";
import { ClientController } from "@metis/client-sdl";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";

import { selectInitialResearch } from "./test-helpers";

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
        turnMode: "wego",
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

    // Queue Found City, commit turn 1 -> city exists on turn 2!
    client.selectedUnitId = settler.id;
    client.issueUnitOrder("found_city");
    expect(client.getUnitPlans().get(settler.id)?.action?.kind).toBe("found_city");

    // Research gate: without an active technology the turn cannot be committed
    expect(client.needsResearchSelection()).toBe(true);
    client.toggleCommitTurn();
    expect(client.committed).toBe(false);
    expect(client.view!.turn).toBe(1);
    expect(client.statusMessage).toContain("Research required");
    selectInitialResearch(client);
    expect(client.needsResearchSelection()).toBe(false);

    client.toggleCommitTurn();
    await flushMicrotasks(20);
    expect(client.view!.turn).toBe(2);

    const ownCity = client.view!.cities.find((c) => c.ownerId === client.view!.self.id)!;
    expect(ownCity).toBeDefined();
    expect(ownCity.ownDetails!.workableTileIndices.length).toBeGreaterThan(0);

    client.openCityModal(ownCity.id);
    expect(client.openCityModalId).toBe(ownCity.id);

    // Toggle a workable tile manually -> reflected live in previewView!
    const altTile = ownCity.ownDetails!.workableTileIndices.find(
      (idx) => !ownCity.ownDetails!.workedTileIndices.includes(idx),
    )!;
    client.toggleCityWorkerTile(ownCity.id, altTile);
    const afterWorker = client.getPreviewView()!.cities.find((c) => c.id === ownCity.id)!;
    expect(afterWorker.ownDetails!.manualWorkers).toBe(true);
    expect(afterWorker.ownDetails!.workedTileIndices).toContain(altTile);

    // Select an unowned ring-2 tile as next cultural border expansion target -> reflected live in previewView!
    const cultTile = ownCity.ownDetails!.cultureExpandableTileIndices[0]!;
    expect(cultTile).toBeDefined();
    client.setCityCultureTarget(ownCity.id, cultTile);
    const afterCult = client.getPreviewView()!.cities.find((c) => c.id === ownCity.id)!;
    expect(afterCult.ownDetails!.cultureTargetTileIdx).toBe(cultTile);

    // Enqueue Barracks and Workers, move Workers up, remove Barracks -> reflected live in previewView!
    client.enqueueCityProduction(ownCity.id, { kind: "building", id: "barracks" });
    client.enqueueCityProduction(ownCity.id, { kind: "unit", id: "workers" });
    client.moveQueueItemUp(ownCity.id, 1);
    let qCity = client.getPreviewView()!.cities.find((c) => c.id === ownCity.id)!;
    expect(qCity.ownDetails!.buildQueue[0]).toEqual({ kind: "unit", id: "workers" });
    expect(qCity.ownDetails!.buildQueue[1]).toEqual({ kind: "building", id: "barracks" });

    client.removeQueueItem(ownCity.id, 1);
    qCity = client.getPreviewView()!.cities.find((c) => c.id === ownCity.id)!;
    expect(qCity.ownDetails!.buildQueue).toHaveLength(1);

    // Undo and Reset Turn work cleanly in planning mode
    client.undoLastOrder();
    qCity = client.getPreviewView()!.cities.find((c) => c.id === ownCity.id)!;
    expect(qCity.ownDetails!.buildQueue).toHaveLength(2);
    client.resetTurn();
    qCity = client.getPreviewView()!.cities.find((c) => c.id === ownCity.id)!;
    expect(qCity.ownDetails!.buildQueue).toHaveLength(0);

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

    // Tech Tree modal & goal selection (live preview + persisted on commit)
    client.toggleTechModal();
    expect(client.techModalOpen).toBe(true);
    client.setResearchGoal("the_republic");
    expect(client.getPreviewView()!.self.researchGoal).toBe("the_republic");
    expect(client.getPreviewView()!.self.currentResearch).not.toBeNull();
    client.closeTechModal();
    expect(client.techModalOpen).toBe(false);

    // Commit turn 2 -> bot plays -> turn advances to 3 with researchGoal persisted
    client.toggleCommitTurn();
    await flushMicrotasks(20);
    expect(client.view!.turn).toBe(3);
    expect(client.view!.self.researchGoal).toBe("the_republic");
    expect(client.isMyTurn()).toBe(true);
  });
});
