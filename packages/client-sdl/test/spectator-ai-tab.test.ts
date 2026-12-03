import { describe, expect, test } from "bun:test";
import { DEFAULT_MAPGEN_PARAMS } from "@metis/shared";
import { Sdl3Context, setSdlHint } from "../src/sdl3";
import { SpectatorInspectorRenderer } from "../src/spectator-inspector";
import { TournamentController } from "../src/tournament-mode";

function createHeadlessSdl(): Sdl3Context {
  setSdlHint("SDL_VIDEO_DRIVER", "dummy");
  setSdlHint("SDL_RENDER_DRIVER", "software");
  return Sdl3Context.create("Metis AI Brain Tab Test", 1280, 720, null);
}

describe("TournamentMode & SpectatorInspector AI Brain tab", () => {
  test("captures StrategicAgent DecisionTraces and renders the AI Brain tab with turn scrubbing", async () => {
    const tournament = await TournamentController.create({
      seed: 104,
      width: 24,
      height: 16,
      wrapX: true,
      mapGen: DEFAULT_MAPGEN_PARAMS,
      maxTurns: 20,
      barbarians: false,
      slots: [
        { name: "Alpha", nationId: "rome", leaderId: "julius_caesar" },
        { name: "Beta", nationId: "greece", leaderId: "pericles" },
      ],
    });

    await tournament.stepTurn();
    await tournament.stepTurn();

    const traces = tournament.getAllDecisionTraces();
    expect(traces.size).toBe(2);
    expect(traces.get(1)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(traces.get(2)?.length ?? 0).toBeGreaterThanOrEqual(2);

    const sdl = createHeadlessSdl();
    try {
      const inspectorRenderer = new SpectatorInspectorRenderer(sdl, null);
      tournament.inspector.openTo("ai");
      tournament.inspector.selectAiCiv(1);

      const drawText = () => {};
      inspectorRenderer.render(
        tournament.getCurrentView(),
        tournament.inspector,
        1280,
        720,
        drawText,
        tournament.deltaTracker,
        { playing: false, speedLabel: "1x", povLabel: "Omniscient" },
        traces,
      );

      // Step backward through the ring buffer turns and re-render
      const turns = (traces.get(1) ?? []).map((t) => t.turn);
      tournament.inspector.stepAiTurn(-1, turns);
      expect(tournament.inspector.aiSelectedTurn).toBe(turns[turns.length - 2]!);
      inspectorRenderer.render(
        tournament.getCurrentView(),
        tournament.inspector,
        1280,
        720,
        drawText,
        tournament.deltaTracker,
        { playing: false, speedLabel: "1x", povLabel: "Omniscient" },
        traces,
      );

      tournament.inspector.resetAiTurnLatest();
      expect(tournament.inspector.aiSelectedTurn).toBeNull();
    } finally {
      sdl.destroy();
    }
  });
});
