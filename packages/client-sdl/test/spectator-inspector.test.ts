import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { buildObserverView, buildPlayerView, createGameState, setDiplomaticRelation } from "@metis/engine";
import { DEFAULT_MAPGEN_PARAMS } from "@metis/shared";
import { HexemplioAtlas } from "../src/atlas";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import {
  SDLK_ESCAPE,
  SDLK_F2,
  SDLK_F3,
  SDLK_F4,
  SDLK_F9,
  SDLK_L,
  SDLK_N,
  SDLK_SPACE,
  SDLK_TAB,
  Sdl3Context,
  setSdlHint,
} from "../src/sdl3";
import { SpectatorDeltaTracker } from "../src/spectator-deltas";
import { SpectatorInspectorState, type SpectatorTab } from "../src/spectator-inspector";
import { TournamentController } from "../src/tournament-mode";
import { TournamentStandingsRenderer } from "../src/tournament-standings";

function createHeadlessSdl(): Sdl3Context {
  setSdlHint("SDL_VIDEO_DRIVER", "dummy");
  setSdlHint("SDL_RENDER_DRIVER", "software");
  return Sdl3Context.create("Metis Spectator Inspector Test", 1280, 720, null);
}

describe("SpectatorDeltaTracker & SpectatorInspector", () => {
  test("tracks turn-over-turn metric deltas and emits attitude tier-shift events", () => {
    const state = createGameState(
      {
        seed: 77,
        hexRadius: 12,
        turnMode: "wego",
        maxTurns: 50,
        barbarians: false,
      },
      [
        { id: 1, name: "Rome", isBot: true },
        { id: 2, name: "Greece", isBot: true },
      ],
    );
    setDiplomaticRelation(state, 1, 2, "peace");

    const tracker = new SpectatorDeltaTracker();
    let nextId = 1;
    const v1 = buildObserverView(state);
    expect(tracker.ingest(v1, () => nextId++)).toEqual([]);

    // Advance turn, add gold, and declare war to force an attitude tier drop
    state.turn += 1;
    state.players.get(1)!.gold += 50;
    setDiplomaticRelation(state, 1, 2, "war");

    const v2 = buildObserverView(state);
    const shifts = tracker.ingest(v2, () => nextId++);
    expect(tracker.getPlayerDelta(1)?.gold).toBe(50);
    expect(tracker.getAttitudeDelta(1, 2)?.scoreDelta).toBeLessThan(0);
    expect(shifts.length).toBeGreaterThanOrEqual(1);
    expect(shifts[0]!.category).toBe("diplo");

    // Fog-POV view (no observerTelemetry) must be ignored without wiping deltas
    const fogView = buildPlayerView(state, 1);
    expect(tracker.ingest(fogView, () => nextId++)).toEqual([]);
    expect(tracker.getPlayerDelta(1)?.gold).toBe(50);
  });

  test("renders all 5 Inspector tabs & Live Standings in Omniscient and Fog POV, and supports live playback hotkeys", async () => {
    const sdl = createHeadlessSdl();
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 720);

    try {
      const t = await TournamentController.create({
        seed: 515,
        hexRadius: 12,
        mapGen: { ...DEFAULT_MAPGEN_PARAMS },
        maxTurns: 40,
        barbarians: true,
        slots: [{ name: "Rome" }, { name: "Greece" }, { name: "Egypt" }],
      });

      await t.stepTurn();
      await t.stepTurn();

      // Toggle Live Standings with [L]
      expect(t.standingsExpanded).toBe(true);
      t.processEvents(
        [{ type: "key_down", key: SDLK_L, repeat: false }],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.spectatorInspector,
        1.0,
        renderer.eventFeed,
        renderer.tournamentStandings,
      );
      expect(t.standingsExpanded).toBe(false);
      renderer.renderTournament(t, camera, 1.0);

      // Re-expand standings and open Inspector to Overview [F2]
      t.processEvents(
        [
          { type: "key_down", key: SDLK_L, repeat: false },
          { type: "key_down", key: SDLK_F2, repeat: false },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.spectatorInspector,
        1.0,
        renderer.eventFeed,
        renderer.tournamentStandings,
      );
      expect(t.standingsExpanded).toBe(true);
      expect(t.inspector.open).toBe(true);
      expect(t.inspector.tab).toBe("overview");

      // Render every tab in Omniscient POV
      const tabs: readonly SpectatorTab[] = ["overview", "units", "diplomacy", "graphs", "cities"];
      for (const tab of tabs) {
        t.inspector.setTab(tab);
        renderer.renderTournament(t, camera, 1.0);
      }

      // Live playback hotkeys work while Inspector is open (Space, F3, F4, F9, Tab)
      t.processEvents(
        [
          { type: "key_down", key: SDLK_SPACE, repeat: false },
          { type: "key_down", key: SDLK_F3, repeat: false },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.spectatorInspector,
        1.0,
        renderer.eventFeed,
        renderer.tournamentStandings,
      );
      expect(t.playing).toBe(true);
      expect(t.inspector.open).toBe(true);
      expect(t.inspector.tab).toBe("units");

      t.processEvents(
        [
          { type: "key_down", key: SDLK_F4, repeat: false },
          { type: "key_down", key: SDLK_TAB, repeat: false },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.spectatorInspector,
        1.0,
        renderer.eventFeed,
        renderer.tournamentStandings,
      );
      expect(t.inspector.tab).toBe("diplomacy");
      // Tab switched to a specific civ's Fog POV -> observerTelemetry must be undefined
      expect(typeof t.pov).toBe("number");
      expect(t.getCurrentView().observerTelemetry).toBeUndefined();

      // Render every tab in Fog POV cleanly
      for (const tab of tabs) {
        t.inspector.setTab(tab);
        renderer.renderTournament(t, camera, 1.0);
      }

      // Escape closes Inspector without exiting tournament
      const escRes = t.processEvents(
        [{ type: "key_down", key: SDLK_ESCAPE, repeat: false }],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.spectatorInspector,
        1.0,
        renderer.eventFeed,
        renderer.tournamentStandings,
      );
      expect(escRes.exitTournament).toBe(false);
      expect(t.inspector.open).toBe(false);

      // Verify state helper methods
      const st = new SpectatorInspectorState();
      st.toggleOverviewSort("power");
      expect(st.overviewSortCol).toBe("power");
      st.setUnitRoleFilter("Infantry");
      expect(st.unitRoleFilter).toBe("Infantry");
      void SDLK_F9;
      void SDLK_N;
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  test("TournamentStandingsRenderer displays both War and Alliance pills simultaneously when a civ has both", () => {
    const state = createGameState(
      { seed: 77, hexRadius: 8, turnMode: "wego", maxTurns: 50, mapGen: DEFAULT_MAPGEN_PARAMS },
      [
        { id: 1, name: "Civ1", isBot: true },
        { id: 2, name: "Civ2", isBot: true },
        { id: 3, name: "Civ3", isBot: true },
      ],
    );
    // Civ 1 is allied with Civ 2 AND at war with Civ 3
    setDiplomaticRelation(state, 1, 2, "alliance", 0);
    setDiplomaticRelation(state, 1, 3, "war", 0);
    const obsView = buildObserverView(state);

    const sdl = createHeadlessSdl();
    try {
      const standings = new TournamentStandingsRenderer(sdl);
      const drawn: Array<{ text: string; x: number; y: number }> = [];
      standings.render(obsView, true, 0, "observer", 36, 36, 720, (text, x, y) => {
        drawn.push({ text, x, y });
      });

      const warPills = drawn.filter((d) => d.text === "W:1");
      const allyPills = drawn.filter((d) => d.text === "A:1");
      expect(warPills.length).toBeGreaterThanOrEqual(1);
      expect(allyPills.length).toBeGreaterThanOrEqual(1);

      // Civ 1's row must have both W:1 and A:1 on the same y line at distinct non-overlapping x positions
      const sharedRow = warPills.find((w) => allyPills.some((a) => a.y === w.y && a.x !== w.x));
      expect(sharedRow).toBeDefined();
    } finally {
      sdl.destroy();
    }
  });
});
