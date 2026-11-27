import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReplayLog } from "@metis/engine";
import { ReplaySpectator } from "../src/replay-spectator";

const REPO_ROOT = join(import.meta.dir, "../../..");

function loadDemoSpectator(): ReplaySpectator {
  const raw = readFileSync(join(REPO_ROOT, "saves/demo.metis-replay.json"), "utf8");
  return new ReplaySpectator(parseReplayLog(raw));
}

describe("ReplaySpectator — server-owned replay views", () => {
  test("serves observer and player POVs from the committed demo replay", () => {
    const spectator = loadDemoSpectator();

    const observer = spectator.getView("observer");
    expect(observer.tiles.every((tile) => tile.visibility === "visible")).toBe(true);
    expect(observer.tiles.some((tile) => tile.visibility === "unknown")).toBe(false);

    const povs = spectator.getAvailablePovs();
    expect(povs).toContain("observer");
    expect(povs).toContain(1);

    const player = spectator.getView(1);
    expect(player.self.id).toBe(1);
    expect(player.tiles.some((tile) => tile.visibility === "unknown")).toBe(true);
    expect(player.tiles.length).toBe(observer.tiles.length);

    // Unknown POVs degrade to the omniscient view instead of throwing.
    expect(spectator.getView(9999).tiles.every((tile) => tile.visibility === "visible")).toBe(true);
  });

  test("steps through every recorded turn with hash checkpoints intact", () => {
    const spectator = loadDemoSpectator();
    expect(spectator.getStepIndex()).toBe(0);
    expect(spectator.getTotalSteps()).toBeGreaterThan(0);
    expect(spectator.isHashValid()).toBe(true);

    const startTurn = spectator.getTurn();
    while (spectator.stepForward()) {
      expect(spectator.isHashValid()).toBe(true);
      expect(spectator.getView(1).self.id).toBe(1);
    }
    expect(spectator.getStepIndex()).toBe(spectator.getTotalSteps());
    expect(spectator.getTurn()).toBeGreaterThan(startTurn);

    expect(spectator.stepBackward()).toBe(true);
    expect(spectator.isHashValid()).toBe(true);

    spectator.jumpToStep(0);
    expect(spectator.getStepIndex()).toBe(0);
    expect(spectator.isHashValid()).toBe(true);
    expect(spectator.getActualHash()).toMatch(/^[0-9a-z]+$/i);
  });
});
