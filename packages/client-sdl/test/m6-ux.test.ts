import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { AudioManager } from "../src/audio";
import { ClientController } from "../src/client-state";
import { formatGameEvent } from "../src/event-feed";
import { Camera } from "../src/hex-projection";
import { InputHandler } from "../src/input";
import { LobbyController } from "../src/lobby-screen";
import { computeMinimapViewportBoxes, getMinimapRect, minimapPixelToHex } from "../src/minimap";
import { BOTTOM_BAR_H, ClientRenderer } from "../src/renderer";
import { SDLK_A, SDLK_Q, Sdl3Context } from "../src/sdl3";

describe("Milestone 6 — Client UX & Modernization", () => {
  test("Minimap coordinate conversion and cylindrical X-wrap viewport box splitting", () => {
    const topo = { width: 32, height: 22, wrapX: true, wrapY: false };
    const rect = getMinimapRect(1280, 800, BOTTOM_BAR_H);

    // Center of minimap maps near center of map
    const mid = minimapPixelToHex(rect.mapX + rect.mapW * 0.5, rect.mapY + rect.mapH * 0.5, rect, topo);
    expect(mid).not.toBeNull();
    expect(mid!.col).toBe(16);
    expect(mid!.row).toBe(11);

    // Outside minimap returns null
    expect(minimapPixelToHex(0, 0, rect, topo)).toBeNull();

    // Camera straddling the X-wrap seam produces 2 split viewport boxes
    const camera = new Camera(1280, 800);
    camera.x = topo.width * 63 - 300; // straddles right edge -> wraps to col 0
    camera.y = 100;
    const boxes = computeMinimapViewportBoxes(camera, rect, topo);
    expect(boxes.length).toBe(2);
    expect(boxes[0]!.x).toBeGreaterThan(rect.mapX);
    expect(boxes[1]!.x).toBe(rect.mapX);
  });

  test("LobbyController form editing, validation, and Local/Host/Join launch actions", () => {
    const lobby = new LobbyController();
    lobby.focusedField = "playerName";
    lobby.backspace();
    lobby.appendText("Z");
    expect(lobby.playerName).toBe("PlayeZ");

    // Local launch
    lobby.setTab("local");
    lobby.adjustBots(2);
    const localAction = lobby.buildLaunchAction();
    expect(localAction?.kind).toBe("start_local");
    if (localAction?.kind === "start_local") {
      expect(localAction.bots).toBe(5);
      expect(localAction.playerName).toBe("PlayeZ");
    }

    // Host validation + launch
    lobby.setTab("host");
    lobby.hostPortText = "80"; // invalid (< 1024)
    expect(lobby.buildLaunchAction()).toBeNull();
    lobby.hostPortText = "7788";
    lobby.adjustTotalPlayers(2);
    lobby.adjustBots(1);
    const hostAction = lobby.buildLaunchAction();
    expect(hostAction?.kind).toBe("host_server");
    if (hostAction?.kind === "host_server") {
      expect(hostAction.port).toBe(7788);
      expect(hostAction.totalPlayers).toBe(4);
      expect(hostAction.bots).toBe(1);
    }

    // Join validation + launch
    lobby.setTab("join");
    lobby.joinUrl = "http://invalid";
    expect(lobby.buildLaunchAction()).toBeNull();
    lobby.joinUrl = "ws://127.0.0.1:7788/ws";
    const joinAction = lobby.buildLaunchAction();
    expect(joinAction?.kind).toBe("join_server");
  });

  test("AudioManager degrades safely to no-op in headless dummy mode", () => {
    const prev = process.env.SDL_AUDIODRIVER;
    process.env.SDL_AUDIODRIVER = "dummy";
    try {
      const audio = AudioManager.create(resolve(import.meta.dir, "../../../assets/sounds"));
      expect(audio.isAvailable()).toBe(false);
      expect(audio.isEnabled()).toBe(true);
      audio.setEnabled(false);
      expect(audio.isEnabled()).toBe(false);
      expect(audio.play("combat")).toBe(false);
      audio.destroy();
    } finally {
      if (prev === undefined) delete process.env.SDL_AUDIODRIVER;
      else process.env.SDL_AUDIODRIVER = prev;
    }
  });

  test("Headless SDL3 integration: Minimap, Event Feed, Stack Selector, Auto-Explore/Worker, Lobby & Options", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M6 Test", 1280, 800, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 800);
    const input = new InputHandler();

    // 1. Render Lobby screen headlessly
    const lobby = new LobbyController();
    renderer.renderLobby(lobby, camera.viewportW, camera.viewportH);
    lobby.setTab("host");
    renderer.renderLobby(lobby, camera.viewportW, camera.viewportH);
    lobby.setTab("join");
    renderer.renderLobby(lobby, camera.viewportW, camera.viewportH);

    // 2. Start a real in-memory WeGo game
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 77,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
    });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    const ctrl1 = new ClientController("Human", p1Pair.client);
    const ctrl2 = new ClientController("Rival", p2Pair.client);
    ctrl1.connect();
    ctrl2.connect();
    await flushMemoryTransports();
    expect(ctrl1.view).not.toBeNull();

    // 3. Test Stack Selector panel by stacking P1's starting units on the same hex
    const ownUnits = ctrl1.view!.units.filter((u) => u.ownerId === ctrl1.view!.self.id);
    expect(ownUnits.length).toBeGreaterThanOrEqual(2);
    ctrl1.selectUnitById(ownUnits[0]!.id);
    expect(ctrl1.selectedUnitId).toBe(ownUnits[0]!.id);
    expect(ctrl1.getUnitsAtSelectedHex().length).toBeGreaterThanOrEqual(2);

    // 4. Test Event Feed formatting & toggle [Q]
    const evEntry = formatGameEvent(
      {
        type: "combat_resolved",
        attackerId: 1,
        defenderId: 2,
        attackerWon: true,
        attackerHpLeft: 8,
        defenderHpLeft: 0,
        coord: { col: ownUnits[0]!.col, row: ownUnits[0]!.row },
      },
      ctrl1.view!,
      1,
    );
    expect(evEntry).not.toBeNull();
    expect(evEntry!.category).toBe("combat");
    expect(evEntry!.coord).toEqual({ col: ownUnits[0]!.col, row: ownUnits[0]!.row });
    ctrl1.eventLog.unshift(evEntry!);

    // Render with collapsed Event Feed, Minimap, and Stack Panel
    renderer.render(ctrl1, camera);

    // Press [Q] to expand Event Feed and [A] to toggle unit automation
    input.processEvents(
      [
        { type: "key_down", key: SDLK_Q, repeat: false },
        { type: "key_down", key: SDLK_A, repeat: false },
      ],
      ctrl1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
    );
    expect(ctrl1.eventFeedExpanded).toBe(true);
    expect(ctrl1.getUnitPlans().get(ownUnits[0]!.id)?.autoMode).toBeDefined();

    // Render expanded Event Feed + Stack Panel + Minimap
    renderer.render(ctrl1, camera);

    // Click second unit in Stack Panel -> switches selection
    const secondUnit = ownUnits[1]!;
    const stackY = camera.viewportH - BOTTOM_BAR_H - (22 + ownUnits.length * 26 + 6) - 10 + 22 + 26 + 8;
    const stackHit = renderer.stackPanel.hitTest(30, stackY);
    expect(stackHit?.unitId).toBe(secondUnit.id);

    // Click Minimap -> centers camera
    const mmRect = renderer.minimap.lastRect!;
    expect(mmRect).not.toBeNull();
    const mmHit = renderer.minimap.hitTest(mmRect.mapX + 10, mmRect.mapY + 10, ctrl1.view!.topology);
    expect(mmHit?.kind).toBe("map");

    // Open Options modal and verify Minimap + Sound toggles render
    ctrl1.openOptionsModal();
    renderer.render(ctrl1, camera);
    expect(renderer.optionsModal.hitBoxes.some((b) => b.action.kind === "toggle_minimap")).toBe(true);
    expect(renderer.optionsModal.hitBoxes.some((b) => b.action.kind === "toggle_sound")).toBe(true);

    // Open Gov & Diplo modals and render
    ctrl1.openGovModal();
    renderer.render(ctrl1, camera);
    ctrl1.openDiploModal();
    renderer.render(ctrl1, camera);

    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });
});
