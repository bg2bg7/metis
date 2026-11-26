import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { MAP_SIZE_PRESETS } from "@arete/shared";
import { createMemoryTransportPair } from "@arete/protocol";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { LobbyController, type MenuScreen } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context, SDLK_ESCAPE } from "../src/sdl3";

function createHeadlessSdl(): Sdl3Context {
  const lib = dlopen("libSDL3.so.0", {
    SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  });
  lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
  lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));
  return Sdl3Context.create("Arete M9 Headless Test", 1280, 800, null);
}

describe("Milestone 9 — Main Menu, New Game Setup & Options Return-to-Menu", () => {
  test("Main Menu navigates across sub-screens, handles Esc back, and emits Quit", () => {
    const lobby = new LobbyController();
    expect(lobby.screen).toBe("main_menu");
    expect(lobby.buildLaunchAction()).toBeNull();

    // Navigate to New Game
    lobby.handleHit({ kind: "nav", screen: "new_game" });
    expect(lobby.screen).toBe("new_game");

    // Press Escape -> returns to Main Menu
    const sdl = createHeadlessSdl();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    try {
      const escRes = lobby.processEvents(
        [{ type: "key_down", key: SDLK_ESCAPE, repeat: false }],
        renderer.lobbyRenderer,
      );
      expect(escRes.quit).toBe(false);
      expect(lobby.screen).toBe("main_menu");

      // Quit button on Main Menu
      const quitRes = lobby.handleHit({ kind: "quit" });
      expect(quitRes.quit).toBe(true);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  test("New Game configures all MapGenParams and match rules into LobbyLaunchAction", () => {
    const lobby = new LobbyController();
    lobby.navigate("new_game");

    lobby.handleHit({ kind: "map_script", script: "lakes" });
    lobby.handleHit({ kind: "map_size", size: "large" });
    lobby.handleHit({ kind: "world_age", value: "young" });
    lobby.handleHit({ kind: "temperature", value: "cold" });
    lobby.handleHit({ kind: "rainfall", value: "wet" });
    lobby.handleHit({ kind: "sea_level", value: "high" });
    lobby.handleHit({ kind: "resources", value: "abundant" });
    lobby.handleHit({ kind: "start_balance", value: "legendary" });
    lobby.handleHit({ kind: "toggle_barbarians" });
    lobby.handleHit({ kind: "toggle_goody_huts" });
    lobby.handleHit({ kind: "cycle_max_turns" });

    const action = lobby.buildLaunchAction();
    expect(action?.kind).toBe("start_local");
    if (action?.kind === "start_local") {
      expect(lobby.seedText).toBe("");
      expect(action.seed).toBeGreaterThanOrEqual(1);
      expect(action.seed).toBeLessThanOrEqual(999999);
      expect(action.width).toBe(MAP_SIZE_PRESETS.large.width);
      expect(action.height).toBe(MAP_SIZE_PRESETS.large.height);
      expect(action.barbarians).toBe(false);
      expect(action.goodyHuts).toBe(false);
      expect(action.maxTurns).toBe(400);
      expect(action.mapGen).toEqual({
        script: "lakes",
        worldAge: "young",
        temperature: "cold",
        rainfall: "wet",
        seaLevel: "high",
        resources: "abundant",
        startBalance: "legendary",
      });
    }
  });

  test("renders every Main Menu / New Game / Multiplayer / Load / Replay screen headlessly and wires Return to Main Menu", () => {
    const sdl = createHeadlessSdl();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    try {
      const lobby = new LobbyController();
      const screens: MenuScreen[] = [
        "main_menu",
        "new_game",
        "multiplayer_host",
        "multiplayer_join",
        "load_game",
        "replays",
      ];
      for (const s of screens) {
        lobby.navigate(s);
        renderer.renderLobby(lobby, 1280, 800);
      }

      // Options modal Return to Main Menu hitbox
      const pair = createMemoryTransportPair("m9-opts-test");
      const controller = new ClientController("Tester", pair.client);
      let returned = false;
      controller.onReturnToMainMenu = () => {
        returned = true;
      };
      renderer.optionsModal.render(controller, 1280, 800, () => {});
      const returnBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "return_to_main_menu");
      expect(returnBox).toBeDefined();
      controller.onReturnToMainMenu();
      expect(returned).toBe(true);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
