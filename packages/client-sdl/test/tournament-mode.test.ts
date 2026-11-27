import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { parseReplayLog, verifyReplayLog } from "@metis/engine";
import { BARBARIAN_PLAYER_ID, DEFAULT_MAPGEN_PARAMS } from "@metis/shared";
import { HexemplioAtlas } from "../src/atlas";
import { Camera } from "../src/hex-projection";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context, SDLK_D, SDLK_F9, SDLK_LEFT, SDLK_O, SDLK_Q, SDLK_SPACE, SDLK_TAB, SDLK_UP, SDLK_W } from "../src/sdl3";
import { formatSpectatorImportantEvent, TournamentController } from "../src/tournament-mode";

function createHeadlessSdl(): Sdl3Context {
  const lib = dlopen("libSDL3.so.0", {
    SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  });
  lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
  lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));
  return Sdl3Context.create("Metis Tournament Headless Test", 1280, 720, null);
}

describe("AI Tournament Mode", () => {
  test("Lobby AI Tournament setup configures AI count, per-slot leaders/nations, and emits start_tournament", () => {
    const lobby = new LobbyController();
    lobby.handleHit({ kind: "nav", screen: "ai_tournament" });
    expect(lobby.screen).toBe("ai_tournament");

    lobby.handleHit({ kind: "tournament_players_delta", delta: -1 });
    expect(lobby.tournamentPlayers).toBe(3);

    lobby.handleHit({ kind: "tournament_slot_nation", slot: 0, delta: 1 });
    expect(lobby.tournamentSlots[0]!.nationId).not.toBeNull();
    expect(lobby.tournamentSlots[0]!.leaderId).not.toBeNull();

    const firstLeader = lobby.tournamentSlots[0]!.leaderId;
    lobby.handleHit({ kind: "tournament_slot_leader", slot: 0, delta: 1 });
    expect(lobby.tournamentSlots[0]!.leaderId).not.toBe(firstLeader);

    lobby.seedText = "8888";
    const res = lobby.handleHit({ kind: "launch" });
    expect(res.launch?.kind).toBe("start_tournament");
    if (res.launch?.kind !== "start_tournament") throw new Error("expected start_tournament");
    expect(res.launch.seed).toBe(8888);
    expect(res.launch.slots.length).toBe(3);
    expect(res.launch.slots[0]!.nationId).toBe(lobby.tournamentSlots[0]!.nationId!);
    expect(res.launch.slots[0]!.leaderId).toBe(lobby.tournamentSlots[0]!.leaderId!);
  });

  test("TournamentController starts in Civ 1 fog-of-war POV, switches POVs + Omniscient, steps AI turns, and saves hash-verified replay", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "metis-tourn-"));
    try {
      const t = await TournamentController.create({
        seed: 7777,
        width: 24,
        height: 16,
        wrapX: true,
        mapGen: { ...DEFAULT_MAPGEN_PARAMS, script: "pangaea" },
        maxTurns: 40,
        barbarians: false,
        difficulty: "prince",
        slots: [{ nationId: "rome", leaderId: "julius_caesar" }, { nationId: "greece", leaderId: "alexander" }, {}],
        saveDir: tmpDir,
      });

      // Starts paused in Omniscient mode with Shared Fog of War ON by default
      expect(t.playing).toBe(false);
      expect(t.pov).toBe("observer");
      expect(t.observerFogOfWar).toBe(true);

      // Shared fog observer sees ALL players' starting areas while keeping unexplored tiles unknown
      const sharedFogView = t.getCurrentView();
      expect(sharedFogView.tiles.some((tile) => tile.visibility === "unknown")).toBe(true);
      expect(sharedFogView.units.some((u) => u.ownerId === 1)).toBe(true);
      expect(sharedFogView.units.some((u) => u.ownerId === 2)).toBe(true);

      // Toggle Fog OFF -> full omniscient map (zero unknown tiles)
      t.toggleObserverFog();
      expect(t.observerFogOfWar).toBe(false);
      const fullObsView = t.getCurrentView();
      expect(fullObsView.tiles.every((tile) => tile.visibility === "visible")).toBe(true);

      // Toggle Omniscient OFF -> switches to Civ 1 strict fog-of-war POV
      t.toggleOmniscient();
      expect(t.pov).toBe(1);
      const civ1View = t.getCurrentView();
      expect(civ1View.self.id).toBe(1);
      expect(civ1View.tiles.some((tile) => tile.visibility === "unknown")).toBe(true);

      // Cycle POV to Civ 2
      t.cyclePov();
      expect(t.pov).toBe(2);
      expect(t.getCurrentView().self.id).toBe(2);

      // Advance 5 live AI-only turns
      for (let i = 0; i < 5; i++) {
        expect(await t.stepTurn()).toBe(true);
      }
      expect(t.getTurn()).toBe(6);

      // Save replay and verify deterministic hashes
      const replayPath = t.saveReplay(tmpDir);
      const log = parseReplayLog(readFileSync(replayPath, "utf8"));
      const verification = verifyReplayLog(log);
      expect(verification.valid).toBe(true);
      expect(verification.verifiedTurns).toBe(5);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("renders AI Tournament Setup and live Tournament Viewer (fog POV, Omniscient, Graphs) headlessly", async () => {
    const sdl = createHeadlessSdl();
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 720);
    try {
      // 1. Render AI Tournament Setup screen in Lobby
      const lobby = new LobbyController();
      lobby.handleHit({ kind: "nav", screen: "ai_tournament" });
      renderer.renderLobby(lobby, 1280, 720, undefined, 1.0);

      // 2. Launch and render live Tournament Viewer in Fog POV, Omniscient POV, and F9 Graphs
      const t = await TournamentController.create({
        seed: 5150,
        width: 24,
        height: 16,
        wrapX: true,
        mapGen: DEFAULT_MAPGEN_PARAMS,
        maxTurns: 30,
        barbarians: false,
        difficulty: "prince",
        slots: [{}, {}, {}],
      });
      await t.stepTurn();
      renderer.renderTournament(t, camera, 1.0);

      // Exercise keyboard controls: Space (play), Tab (cycle POV -> 1), O (omniscient), F9 (graphs)
      const r1 = t.processEvents(
        [
          { type: "key_down", key: SDLK_SPACE, repeat: false },
          { type: "key_down", key: SDLK_TAB, repeat: false },
          { type: "key_down", key: SDLK_O, repeat: false },
          { type: "key_down", key: SDLK_F9, repeat: false },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.empireModal,
      );
      expect(r1.quit).toBe(false);
      expect(t.playing).toBe(true);
      expect(t.pov).toBe("observer");
      expect(t.empireModal.open).toBe(true);

      renderer.renderTournament(t, camera, 1.0);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  test("supports Barbarian POV with live vision, WASD-only keyboard pan (arrow keys unbound), and 1:1 map drag", async () => {
    const sdl = createHeadlessSdl();
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 720);
    try {
      const t = await TournamentController.create({
        seed: 2026,
        width: 24,
        height: 16,
        wrapX: true,
        mapGen: DEFAULT_MAPGEN_PARAMS,
        maxTurns: 40,
        barbarians: true,
        difficulty: "prince",
        slots: [{}, {}],
      });
      // Advance 3 turns so early wild animals spawn and Barbarian vision updates
      await t.stepTurn();
      await t.stepTurn();
      await t.stepTurn();

      expect(t.getAvailablePovs()).toContain(BARBARIAN_PLAYER_ID);
      t.setPov(BARBARIAN_PLAYER_ID);
      const barbView = t.getCurrentView();
      expect(barbView.self.id).toBe(BARBARIAN_PLAYER_ID);
      expect(barbView.tiles.some((tile) => tile.visibility === "visible")).toBe(true);
      renderer.renderTournament(t, camera, 1.0);

      // Position camera in interior and verify arrow keys do NOT pan, while WASD does
      camera.centerOn({ col: 12, row: 8 }, barbView.topology);
      const startX = camera.x;
      const startY = camera.y;
      t.processEvents(
        [
          { type: "key_down", key: SDLK_UP, repeat: false },
          { type: "key_down", key: SDLK_LEFT, repeat: false },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.empireModal,
        1.0,
      );
      expect(camera.x).toBe(startX);
      expect(camera.y).toBe(startY);

      t.processEvents(
        [
          { type: "key_down", key: SDLK_W, repeat: false },
          { type: "key_down", key: SDLK_D, repeat: false },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.empireModal,
        1.0,
      );
      expect(camera.y).toBeLessThan(startY);
      expect(camera.x).toBeGreaterThan(startX);

      // Verify mouse drag pulls the map 1:1 (dragging cursor right decreases camera.x)
      const beforeDragX = camera.x;
      t.processEvents(
        [
          { type: "mouse_down", button: 1, x: 500, y: 350 },
          { type: "mouse_motion", x: 550, y: 350, dx: 50, dy: 0, buttons: 1 },
          { type: "mouse_up", button: 1, x: 550, y: 350 },
        ],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.empireModal,
        1.0,
      );
      expect(camera.x).toBeLessThan(beforeDragX);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  test("records and renders Important Events log in AI Spectator mode with [Q] toggle and click-to-center", async () => {
    const sdl = createHeadlessSdl();
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 720);
    try {
      const t = await TournamentController.create({
        seed: 4242,
        width: 24,
        height: 16,
        wrapX: true,
        mapGen: DEFAULT_MAPGEN_PARAMS,
        maxTurns: 40,
        barbarians: false,
        difficulty: "prince",
        slots: [{ nationId: "rome", leaderId: "julius_caesar" }, { nationId: "greece", leaderId: "alexander" }],
      });

      expect(t.eventFeedExpanded).toBe(true);
      expect(t.eventLog.length).toBe(0);

      // Step turns so AI founds starting cities (recorded as Important Events)
      for (let i = 0; i < 4; i++) await t.stepTurn();
      expect(t.eventLog.length).toBeGreaterThan(0);
      expect(t.eventLog.some((e) => e.category === "city" && e.text.includes("founded"))).toBe(true);

      // Low-signal events are filtered out; high-signal war/wonder events are formatted with civ names
      expect(formatSpectatorImportantEvent({ type: "turn_started", turn: 5 }, t.getCurrentView(), 5, 99)).toBeNull();
      const warEntry = formatSpectatorImportantEvent(
        { type: "diplomacy_changed", playerA: 1, playerB: 2, state: "war" },
        t.getCurrentView(),
        5,
        100,
      );
      expect(warEntry?.category).toBe("combat");
      expect(warEntry?.text).toContain("Rome");
      expect(warEntry?.text).toContain("Greece");
      expect(warEntry?.text).toContain("WAR!");

      // Render with expanded Important Events feed, then toggle via [Q] and re-render collapsed
      renderer.renderTournament(t, camera, 1.0);
      t.processEvents(
        [{ type: "key_down", key: SDLK_Q, repeat: false }],
        camera,
        renderer.tournamentHud,
        1280,
        720,
        renderer.empireModal,
        1.0,
        renderer.eventFeed,
      );
      expect(t.eventFeedExpanded).toBe(false);
      renderer.renderTournament(t, camera, 1.0);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
