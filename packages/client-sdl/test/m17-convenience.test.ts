import { dlopen, FFIType } from "bun:ffi";
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  AudioManager,
  Camera,
  ClientController,
  type ClientOptions,
  DEFAULT_CLIENT_OPTIONS,
  DEFAULT_KEYBINDS,
  HexemplioAtlas,
  KEYBIND_CATEGORIES,
  KeybindsModalRenderer,
  loadClientConfig,
  matchKeybind,
  saveClientConfig,
} from "../src/index";
import { InputHandler } from "../src/input";
import { ClientRenderer } from "../src/renderer";
import {
  SDLK_A,
  SDLK_COMMA,
  SDLK_F1,
  SDLK_F3,
  SDLK_F4,
  SDLK_F5,
  SDLK_F6,
  SDLK_LCTRL,
  SDLK_LEFT,
  SDLK_LSHIFT,
  SDLK_M,
  SDLK_PERIOD,
  SDLK_QUESTION,
  SDLK_R,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_W,
  Sdl3Context,
} from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

const ASSETS_ROOT = resolve(import.meta.dir, "../../../assets/hexemplio");
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function createHeadlessSession() {
  const room = new GameRoom({
    minPlayers: 2,
    config: {
      seed: 1701,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 100,
    },
  });
  const p1 = createMemoryTransportPair("p1");
  const p2 = createMemoryTransportPair("p2");
  room.attachConnection(p1.server);
  room.attachConnection(p2.server);

  const c1 = new ClientController("Alice", p1.client);
  const c2 = new ClientController("Bob", p2.client);
  c1.connect();
  c2.connect();
  await flushMemoryTransports();
  return { room, c1, c2 };
}

describe("Milestone 17 — Player Convenience, Audio Controls & Hotkey Architecture", () => {
  it("KeybindRegistry has zero chord collisions and respects Ctrl/Shift precedence", () => {
    const seen = new Set<string>();
    for (const entry of DEFAULT_KEYBINDS) {
      expect(KEYBIND_CATEGORIES.includes(entry.category)).toBe(true);
      expect(entry.chords.length).toBeGreaterThan(0);
      for (const chord of entry.chords) {
        const sig = `${chord.key}:${Boolean(chord.ctrl)}:${Boolean(chord.shift)}`;
        expect(seen.has(sig)).toBe(false);
        seen.add(sig);
      }
    }

    // Modifier precedence checks
    expect(matchKeybind(SDLK_R, false, false)).toBe("road");
    expect(matchKeybind(SDLK_R, true, false)).toBe("reset_turn");
    expect(matchKeybind(SDLK_R, true, true)).toBe("regenerate_map");
    expect(matchKeybind(SDLK_TAB, false, false)).toBe("next_unit");
    expect(matchKeybind(SDLK_TAB, false, true)).toBe("prev_unit");
    expect(matchKeybind(SDLK_W, false, false)).toBe("next_unit");
    expect(matchKeybind(SDLK_PERIOD, false, false)).toBe("next_unit_all");
    expect(matchKeybind(SDLK_COMMA, false, false)).toBe("prev_unit_all");
    expect(matchKeybind(SDLK_A, false, false)).toBe("toggle_auto");
    expect(matchKeybind(SDLK_M, false, false)).toBe("mine");
    expect(matchKeybind(SDLK_M, true, false)).toBe("toggle_mute");
    expect(matchKeybind(SDLK_F1, false, false)).toBe("open_civilopedia");
    expect(matchKeybind(SDLK_F3, false, false)).toBe("open_tech");
    expect(matchKeybind(SDLK_F4, false, false)).toBe("open_diplo");
    expect(matchKeybind(SDLK_F5, false, false)).toBe("open_gov");
    expect(matchKeybind(SDLK_F6, false, false)).toBe("open_space");
    expect(matchKeybind(SDLK_QUESTION, false, true)).toBe("open_keybinds");
  });

  it("cycles idle units forward/backward, skips ordered units, re-centers camera, and uses Arrow-only pan", async () => {
    const { c1 } = await createHeadlessSession();
    const view = c1.view!;
    const ownUnits = view.units.filter((u) => u.ownerId === view.self.id);
    expect(ownUnits.length).toBe(5);

    // Spread two units across the map in view to test camera re-centering
    const u0 = ownUnits[0]!;
    const u1 = ownUnits[1]!;
    (u1 as { col: number; row: number }).col = (u0.col + 8) % view.topology.width;
    (u1 as { col: number; row: number }).row = Math.min(view.topology.height - 2, u0.row + 4);

    const camera = new Camera(1280, 720);
    const input = new InputHandler();
    const dummyRenderer = {} as never;

    // Select first idle unit with 'W' (must NOT pan camera as WASD)
    input.processEvents(
      [
        { type: "key_down", key: SDLK_W, repeat: false },
        { type: "key_up", key: SDLK_W },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    const firstId = c1.selectedUnitId;
    expect(firstId).not.toBeNull();
    const camAfterFirst = { x: camera.x, y: camera.y };

    // Cycle next with '.' -> moves to second unit and re-centers camera
    input.processEvents(
      [
        { type: "key_down", key: SDLK_PERIOD, repeat: false },
        { type: "key_up", key: SDLK_PERIOD },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(c1.selectedUnitId).toBe(u1.id);
    expect(camera.x !== camAfterFirst.x || camera.y !== camAfterFirst.y).toBe(true);

    // Cycle previous with ',' -> returns to first unit and re-centers camera back
    input.processEvents(
      [
        { type: "key_down", key: SDLK_COMMA, repeat: false },
        { type: "key_up", key: SDLK_COMMA },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(c1.selectedUnitId).toBe(firstId);
    expect(Math.abs(camera.x - camAfterFirst.x)).toBeLessThan(1);
    expect(Math.abs(camera.y - camAfterFirst.y)).toBeLessThan(1);

    // Skip current unit with Space -> queues skip, advances to next idle unit, re-centers
    input.processEvents(
      [
        { type: "key_down", key: SDLK_SPACE, repeat: false },
        { type: "key_up", key: SDLK_SPACE },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(c1.getUnitPlans().has(firstId!)).toBe(true);
    expect(c1.selectedUnitId).toBe(u1.id);

    // Idle pool excludes the planned unit
    expect(c1.getIdleUnitCount()).toBe(ownUnits.length - 1);

    // Tab and Shift+Tab only reach idle units: never the unit with a drafted order
    for (let i = 0; i < ownUnits.length; i++) {
      input.processEvents(
        [
          { type: "key_down", key: SDLK_TAB, repeat: false },
          { type: "key_up", key: SDLK_TAB },
        ],
        c1,
        camera,
        [],
        dummyRenderer,
        dummyRenderer,
        dummyRenderer,
      );
      expect(c1.selectedUnitId).not.toBe(firstId);
    }
    for (let i = 0; i < ownUnits.length; i++) {
      input.processEvents(
        [
          { type: "key_down", key: SDLK_LSHIFT, repeat: false },
          { type: "key_down", key: SDLK_TAB, repeat: false },
          { type: "key_up", key: SDLK_TAB },
          { type: "key_up", key: SDLK_LSHIFT },
        ],
        c1,
        camera,
        [],
        dummyRenderer,
        dummyRenderer,
        dummyRenderer,
      );
      expect(c1.selectedUnitId).not.toBe(firstId);
    }

    // '.' and ',' cycle every owned unit, so the busy unit is reachable in both directions
    let reachedBusy = false;
    for (let i = 0; i < ownUnits.length; i++) {
      input.processEvents(
        [
          { type: "key_down", key: SDLK_PERIOD, repeat: false },
          { type: "key_up", key: SDLK_PERIOD },
        ],
        c1,
        camera,
        [],
        dummyRenderer,
        dummyRenderer,
        dummyRenderer,
      );
      if (c1.selectedUnitId === firstId) {
        reachedBusy = true;
        break;
      }
    }
    expect(reachedBusy).toBe(true);

    // Reverse all-unit cycle with ',' moves off firstId and can cycle back to it
    input.processEvents(
      [
        { type: "key_down", key: SDLK_COMMA, repeat: false },
        { type: "key_up", key: SDLK_COMMA },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(c1.selectedUnitId).not.toBe(firstId);

    // When 0 units are idle, Tab / Shift+Tab do NOT fall back to busy units
    for (const u of ownUnits) {
      c1.selectedUnitId = u.id;
      c1.issueUnitOrder("skip");
    }
    expect(c1.getIdleUnitCount()).toBe(0);
    c1.clearSelection();
    input.processEvents(
      [
        { type: "key_down", key: SDLK_TAB, repeat: false },
        { type: "key_up", key: SDLK_TAB },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(c1.selectedUnitId).toBeNull();
    // '.' still selects a unit when 0 units are idle
    input.processEvents(
      [
        { type: "key_down", key: SDLK_PERIOD, repeat: false },
        { type: "key_up", key: SDLK_PERIOD },
      ],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(c1.selectedUnitId).not.toBeNull();

    // Clearing drafted orders makes every unit idle again
    c1.resetTurn();
    expect(c1.getIdleUnitCount()).toBe(ownUnits.length);

    // Arrow key pans camera
    const beforePanX = camera.x;
    input.processEvents(
      [{ type: "key_down", key: SDLK_LEFT, repeat: false }],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
    expect(camera.x).not.toBe(beforePanX);
    input.processEvents(
      [{ type: "key_up", key: SDLK_LEFT }],
      c1,
      camera,
      [],
      dummyRenderer,
      dummyRenderer,
      dummyRenderer,
    );
  });

  it("manages AudioManager volume/mute and round-trips ClientOptions config persistence", () => {
    const audio = AudioManager.createNoop();
    expect(audio.getVolume()).toBe(0.8);
    audio.setVolume(1.5);
    expect(audio.getVolume()).toBe(1);
    audio.setVolume(-0.25);
    expect(audio.getVolume()).toBe(0);
    audio.setVolume(0.45);
    expect(audio.getVolume()).toBe(0.45);
    audio.setEnabled(false);
    expect(audio.isEnabled()).toBe(false);
    audio.destroy();

    const dir = mkdtempSync(join(tmpdir(), "metis-cfg-"));
    tempDirs.push(dir);
    const cfgPath = join(dir, "client.json");
    expect(loadClientConfig(cfgPath)).toEqual(DEFAULT_CLIENT_OPTIONS);

    const custom: ClientOptions = {
      showTileBorders: true,
      showNationalBorders: false,
      showMinimap: false,
      transparentPlanningArrows: true,
      showMovementTrails: false,
      soundEnabled: false,
      soundVolume: 0.35,
      uiScale: 1.25,
      fullscreen: false,
    };
    expect(saveClientConfig(custom, cfgPath)).toBe(true);
    expect(loadClientConfig(cfgPath)).toEqual(custom);
  });

  it("gates Regenerate Map to Turn 1 single-player and renders Options + Keybinds modals headlessly", async () => {
    const sdlHints = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const { c1, c2 } = await createHeadlessSession();
    let regenCalls = 0;

    // Unwired -> cannot regenerate
    expect(c1.canRegenerateMap()).toBe(false);
    c1.onRegenerateMap = () => {
      regenCalls++;
    };
    // Turn 1 + wired -> can regenerate
    expect(c1.canRegenerateMap()).toBe(true);

    const sdl = Sdl3Context.create("M17 Test", 1280, 720, null);
    const atlas = new HexemplioAtlas(sdl, ASSETS_ROOT);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 720);
    const input = new InputHandler();

    try {
      // Open Options modal and verify volume, test, keybinds, and regenerate hitboxes
      c1.openOptionsModal();
      renderer.render(c1, camera);
      const regenBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "regenerate_map");
      const keybindsBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "open_keybinds");
      const testSoundBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "test_sound");
      const volUpBox = renderer.optionsModal.hitBoxes.find(
        (b) => b.action.kind === "adjust_sound_volume" && b.action.delta > 0,
      );
      expect(regenBox).toBeDefined();
      expect(keybindsBox).toBeDefined();
      expect(testSoundBox).toBeDefined();
      expect(volUpBox).toBeDefined();

      // Adjust volume via Options modal click
      const initialVol = c1.options.soundVolume;
      input.processEvents(
        [{ type: "mouse_down", button: 1, x: volUpBox!.x + 4, y: volUpBox!.y + 4 }],
        c1,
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
        renderer.civilopediaModal,
        renderer.empireModal,
        renderer.keybindsModal,
      );
      expect(c1.options.soundVolume).toBeCloseTo(Math.min(1, initialVol + 0.1), 2);

      // Open Keybinds Reference modal via Options button and render it headlessly
      input.processEvents(
        [{ type: "mouse_down", button: 1, x: keybindsBox!.x + 10, y: keybindsBox!.y + 10 }],
        c1,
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
        renderer.civilopediaModal,
        renderer.empireModal,
        renderer.keybindsModal,
      );
      expect(c1.keybindsModalOpen).toBe(true);
      expect(c1.optionsModalOpen).toBe(false);
      renderer.render(c1, camera);
      expect(renderer.keybindsModal instanceof KeybindsModalRenderer).toBe(true);
      expect(renderer.keybindsModal.hitBoxes.some((b) => b.action.kind === "close")).toBe(true);

      // Close Keybinds modal and trigger Regenerate Map via Ctrl+Shift+R on Turn 1
      c1.closeKeybindsModal();
      input.processEvents(
        [
          { type: "key_down", key: SDLK_LCTRL, repeat: false },
          { type: "key_down", key: SDLK_LSHIFT, repeat: false },
          { type: "key_down", key: SDLK_R, repeat: false },
          { type: "key_up", key: SDLK_R },
          { type: "key_up", key: SDLK_LSHIFT },
          { type: "key_up", key: SDLK_LCTRL },
        ],
        c1,
        camera,
        renderer.hudButtons,
        renderer.cityModal,
        renderer.techModal,
        renderer.optionsModal,
      );
      expect(regenCalls).toBe(1);

      // Advance to Turn 2 -> Regenerate Map must be disabled and hidden from Options
      selectInitialResearch(c1);
      selectInitialResearch(c2);
      c1.endTurn();
      c2.endTurn();
      await flushMemoryTransports();
      expect(c1.view?.turn).toBe(2);
      expect(c1.canRegenerateMap()).toBe(false);
      expect(c1.requestRegenerateMap()).toBe(false);
      c1.openOptionsModal();
      renderer.render(c1, camera);
      expect(renderer.optionsModal.hitBoxes.some((b) => b.action.kind === "regenerate_map")).toBe(false);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
