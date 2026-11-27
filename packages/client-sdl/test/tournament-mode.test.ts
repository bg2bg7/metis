import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { parseReplayLog, verifyReplayLog } from "@arete/engine";
import { DEFAULT_MAPGEN_PARAMS } from "@arete/shared";
import { HexemplioAtlas } from "../src/atlas";
import { Camera } from "../src/hex-projection";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context, SDLK_F9, SDLK_O, SDLK_SPACE, SDLK_TAB } from "../src/sdl3";
import { TournamentController } from "../src/tournament-mode";

function createHeadlessSdl(): Sdl3Context {
  const lib = dlopen("libSDL3.so.0", {
    SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  });
  lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
  lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));
  return Sdl3Context.create("Arete Tournament Headless Test", 1280, 720, null);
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

  test("TournamentController starts in Civ 1 fog-of-war POV, switches POVs + Omniscient, steps AI turns, and saves hash-verified replay", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "arete-tourn-"));
    try {
      const t = new TournamentController({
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

      // Starts in Civ 1 strict fog-of-war POV (must have unknown tiles)
      expect(t.pov).toBe(1);
      const civ1View = t.getCurrentView();
      expect(civ1View.self.id).toBe(1);
      expect(civ1View.tiles.some((tile) => tile.visibility === "unknown")).toBe(true);

      // Switch to Omniscient -> zero unknown tiles
      t.toggleOmniscient();
      expect(t.pov).toBe("observer");
      const obsView = t.getCurrentView();
      expect(obsView.tiles.every((tile) => tile.visibility === "visible")).toBe(true);

      // Toggle back to Civ 1 fog POV
      t.toggleOmniscient();
      expect(t.pov).toBe(1);

      // Cycle POV to Civ 2
      t.cyclePov();
      expect(t.pov).toBe(2);
      expect(t.getCurrentView().self.id).toBe(2);

      // Advance 5 live AI-only turns
      for (let i = 0; i < 5; i++) {
        expect(t.stepTurn()).toBe(true);
      }
      expect(t.state.turn).toBe(6);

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

  test("renders AI Tournament Setup and live Tournament Viewer (fog POV, Omniscient, Graphs) headlessly", () => {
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
      const t = new TournamentController({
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
      t.stepTurn();
      renderer.renderTournament(t, camera, 1.0);

      // Exercise keyboard controls: Space (pause), Tab (cycle POV), O (omniscient), F9 (graphs)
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
      expect(t.playing).toBe(false);
      expect(t.pov).toBe("observer");
      expect(t.empireModal.open).toBe(true);

      renderer.renderTournament(t, camera, 1.0);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
