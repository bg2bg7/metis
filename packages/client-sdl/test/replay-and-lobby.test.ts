import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import {
  createEmptyTurnOrders,
  createGameState,
  ReplayRecorder,
  resolveTurn,
  stringifyReplayLog,
  stringifySaveSnapshot,
  type GameConfig,
  type TurnOrders,
} from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { ReplayViewerController } from "../src/replay-viewer";
import { Sdl3Context } from "../src/sdl3";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createHeadlessSdl(): Sdl3Context {
  const sdl = dlopen("libSDL3.so.0", {
    SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  });
  sdl.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
  sdl.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));
  return Sdl3Context.create("Metis Headless M7 Test", 1024, 700, null);
}

describe("Milestone 7 — Client Lobby Load/Replay, Options Save & SDL3 Replay Viewer", () => {
  test("LobbyController Load / Replay tab discovers saves & replays and emits launch actions", () => {
    const dir = mkdtempSync(join(tmpdir(), "metis-lobby-m7-"));
    tempDirs.push(dir);

    const cfg: GameConfig = {
      seed: 12,
      width: 20,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 20,
    };
    const players = [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ];
    const state = createGameState(cfg, players);
    const recorder = new ReplayRecorder(cfg, players, state);
    writeFileSync(join(dir, "match1.metis-save.json"), stringifySaveSnapshot(state), "utf8");
    writeFileSync(join(dir, "match1.metis-replay.json"), stringifyReplayLog(recorder.toReplayLog()), "utf8");

    const lobby = new LobbyController(dir);
    lobby.setTab("load");
    expect(lobby.discoveredFiles.length).toBe(2);

    lobby.handleHit({ kind: "select_file", path: join(dir, "match1.metis-replay.json") });
    const replayLaunch = lobby.buildLaunchAction();
    expect(replayLaunch?.kind).toBe("open_replay");

    lobby.handleHit({ kind: "select_file", path: join(dir, "match1.metis-save.json") });
    const saveLaunch = lobby.buildLaunchAction();
    expect(saveLaunch?.kind).toBe("load_save");
  });

  test("Options modal exposes Save Game button when onSaveGame callback is wired", () => {
    const sdl = createHeadlessSdl();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const pair = createMemoryTransportPair("ui-save-test");
    const controller = new ClientController("Human", pair.client);
    let savedCalled = false;
    controller.onSaveGame = () => {
      savedCalled = true;
      return "saves/test.metis-save.json";
    };

    try {
      renderer.optionsModal.render(controller, 1024, 700, () => {});
      const saveBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "save_game");
      expect(saveBox).toBeDefined();
      expect(controller.requestSaveGame()).toBe(true);
      expect(savedCalled).toBe(true);
      expect(controller.statusMessage).toContain("saves/test.metis-save.json");
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  test("ReplayViewerController steps turns, toggles Omniscient vs Player POV, and renders headlessly", () => {
    const cfg: GameConfig = {
      seed: 99,
      width: 20,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 15,
    };
    const players = [
      { id: 1, name: "Rome", isBot: false },
      { id: 2, name: "Greece", isBot: true },
    ];
    const state = createGameState(cfg, players);
    const recorder = new ReplayRecorder(cfg, players, state);
    for (let t = 1; t <= 3; t++) {
      const orders = new Map<number, TurnOrders>([
        [1, createEmptyTurnOrders(t)],
        [2, createEmptyTurnOrders(t)],
      ]);
      resolveTurn(state, orders);
      recorder.recordTurn(t, orders, state);
    }

    const viewer = new ReplayViewerController(recorder.toReplayLog(), "test.metis-replay.json");
    expect(viewer.pov).toBe("observer");
    expect(viewer.session.getStepIndex()).toBe(0);
    expect(viewer.session.isHashValid()).toBe(true);

    expect(viewer.stepForward()).toBe(true);
    expect(viewer.session.getStepIndex()).toBe(1);
    expect(viewer.session.isHashValid()).toBe(true);

    viewer.cyclePov();
    expect(viewer.pov).toBe(1);
    expect(viewer.getCurrentView().tiles.some((t) => t.visibility === "unknown")).toBe(true);

    viewer.setPov("observer");
    expect(viewer.getCurrentView().tiles.every((t) => t.visibility === "visible")).toBe(true);

    const sdl = createHeadlessSdl();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 700);
    try {
      renderer.renderReplay(viewer, camera);
      const nextHit = renderer.replayHud.hitTest(240, 700 - 40);
      expect(nextHit).not.toBeNull();
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
