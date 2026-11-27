import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmptyTurnOrders, parseReplayLog, verifyReplayLog, type GameConfig } from "@metis/engine";
import { createMemoryTransportPair, ManualAgentClient, type PlayerAgent } from "@metis/protocol";
import { GameRoom, type ObserverUpdate } from "../src/room";

const CONFIG: GameConfig = {
  seed: 99,
  width: 24,
  height: 16,
  wrapX: true,
  wrapY: false,
  turnMode: "wego",
  maxTurns: 20,
  barbarians: false,
};

function passiveAgent(name: string): PlayerAgent {
  return {
    name,
    isBot: true,
    decideTurn: (view) => createEmptyTurnOrders(view.turn),
  };
}

describe("GameRoom local observer callbacks", () => {
  test("publishes PlayerView updates on start and after resolution, switches POV, and saves a valid replay", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "metis-observer-"));
    try {
      const room = new GameRoom({ config: CONFIG, minPlayers: 2, saveDir: tmpDir });
      const updates: ObserverUpdate[] = [];
      const firstUpdate = Promise.withResolvers<ObserverUpdate>();
      room.subscribeObserver((update) => {
        updates.push(update);
        firstUpdate.resolve(update);
      });

      const drivers: ManualAgentClient[] = [];
      for (const name of ["Observer One", "Observer Two"]) {
        const pair = createMemoryTransportPair(name);
        room.attachConnection(pair.server);
        drivers.push(new ManualAgentClient(passiveAgent(name), pair.client));
      }
      for (const driver of drivers) driver.start();

      // Memory transports dispatch through microtasks; await the start broadcast itself.
      await firstUpdate.promise;

      // Start published exactly one spectator view for the first turn.
      expect(room.isStarted()).toBe(true);
      expect(updates.length).toBe(1);
      const startView = updates[0]!.view;
      expect(startView.turn).toBe(1);
      expect(startView.tiles.length).toBeGreaterThan(0);
      expect(startView.players.map((p) => p.id)).toEqual([1, 2]);
      expect(room.getObserverPovIds()).toEqual([1, 2]);

      // POV switching republishes the same turn from a single player's fog.
      room.setObserverPov(1, false);
      expect(updates.length).toBe(2);
      expect(updates[1]!.view.self.id).toBe(1);
      expect(updates[1]!.view.tiles.some((tile) => tile.visibility === "unknown")).toBe(true);

      // Resolving a turn republishes a fresh spectator view.
      await Promise.all(drivers.map((driver) => driver.submitTurn()));
      const resolved = updates[updates.length - 1]!;
      expect(resolved.view.turn).toBe(2);

      const replayPath = room.saveReplayToDisk("observer-room");
      expect(replayPath).not.toBeNull();
      const log = parseReplayLog(readFileSync(replayPath!, "utf8"));
      const verification = verifyReplayLog(log);
      expect(verification.valid).toBe(true);
      expect(verification.verifiedTurns).toBe(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
