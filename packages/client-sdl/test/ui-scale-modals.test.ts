import { dlopen, FFIType } from "bun:ffi";
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  Camera,
  ClientController,
  type ClientOptions,
  clampUiScale,
  DEFAULT_CLIENT_OPTIONS,
  HexemplioAtlas,
  loadClientConfig,
  matchKeybind,
  saveClientConfig,
} from "../src/index";
import { InputHandler } from "../src/input";
import { ClientRenderer, getUnitFlagCode } from "../src/renderer";
import { SDLK_F11, Sdl3Context } from "../src/sdl3";

const ASSETS_ROOT = resolve(import.meta.dir, "../../../assets/hexemplio");
const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function createSession() {
  const room = new GameRoom({
    minPlayers: 2,
    config: {
      seed: 1920,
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

  const c1 = new ClientController("RomePlayer", p1.client, { nationId: "rome", leaderId: "julius_caesar" });
  const c2 = new ClientController("EgyptPlayer", p2.client, { nationId: "egypt", leaderId: "ramesses_ii" });
  c1.connect();
  c2.connect();
  await flushMemoryTransports();
  return { room, c1, c2 };
}

describe("Responsive High-Res Modals, UI Scale Slider, Default Fullscreen & Unit Flags", () => {
  it("clamps uiScale to [0.75, 2.0] in 5% steps, defaults fullscreen=true, and persists config", () => {
    expect(DEFAULT_CLIENT_OPTIONS.fullscreen).toBe(true);
    expect(DEFAULT_CLIENT_OPTIONS.uiScale).toBe(1.0);
    expect(clampUiScale(0.5)).toBe(0.75);
    expect(clampUiScale(2.5)).toBe(2.0);
    expect(clampUiScale(1.23)).toBe(1.25);
    expect(clampUiScale(1.37)).toBe(1.35);
    expect(matchKeybind(SDLK_F11, false, false)).toBe("toggle_fullscreen");

    const dir = mkdtempSync(join(tmpdir(), "metis-uiscale-"));
    tempDirs.push(dir);
    const cfgPath = join(dir, "client.json");
    const custom: ClientOptions = {
      ...DEFAULT_CLIENT_OPTIONS,
      uiScale: 1.5,
      fullscreen: false,
    };
    expect(saveClientConfig(custom, cfgPath)).toBe(true);
    expect(loadClientConfig(cfgPath)).toEqual(custom);
  });

  it("derives distinct 2-letter nation unit flag codes including Barbarians", async () => {
    const { c1 } = await createSession();
    const view = c1.view!;
    expect(getUnitFlagCode(0, view)).toBe("BB");
    expect(getUnitFlagCode(1, view)).toBe("RO");
    expect(getUnitFlagCode(2, view)).toBe("EG");
  });

  it("renders expanded modals at 1920x1080, scales UI hitboxes at 1.5x, toggles F11 fullscreen, and draws unit flags", async () => {
    const sdlHints = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const { c1 } = await createSession();
    const sdl = Sdl3Context.create("UI Scale Test", 1920, 1080, null, { fullscreen: false, uiScale: 1.0 });
    const atlas = new HexemplioAtlas(sdl, ASSETS_ROOT);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1920, 1080);
    const input = new InputHandler();

    let fsChanges = 0;
    c1.onFullscreenChange = () => {
      fsChanges++;
    };
    c1.onUiScaleChange = (s) => {
      sdl.setUiScale(s);
      renderer.clearTextCache();
    };

    try {
      // 1. Render map with Pass 4 unit flags at 1920x1080
      renderer.render(c1, camera);

      // 2. Verify expanded modals at 1920x1080 (uiScale=1.0)
      c1.openTechModal();
      renderer.render(c1, camera);
      const techClose = renderer.techModal.hitBoxes.find((b) => b.action.kind === "close");
      expect(techClose).toBeDefined();
      // Full-screen tech screen: Close button pinned to the right viewport edge
      expect(techClose!.x + techClose!.w).toBeGreaterThan(1650);
      c1.closeTechModal();

      c1.openKeybindsModal();
      renderer.render(c1, camera);
      const kbClose = renderer.keybindsModal.hitBoxes.find((b) => b.action.kind === "close");
      expect(kbClose).toBeDefined();
      expect(kbClose!.x + kbClose!.w).toBeGreaterThan(1400);
      c1.closeKeybindsModal();

      // 3. Open Options modal at uiScale = 1.5 and click the UI Scale '+' button using physical coordinates
      c1.setUiScale(1.5);
      expect(sdl.getUiScale()).toBe(1.5);
      c1.openOptionsModal();
      renderer.render(c1, camera);

      const fsBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "toggle_fullscreen");
      const scaleUpBox = renderer.optionsModal.hitBoxes.find(
        (b) => b.action.kind === "adjust_ui_scale" && b.action.delta > 0,
      );
      expect(fsBox).toBeDefined();
      expect(scaleUpBox).toBeDefined();

      // Convert logical hitbox center back to physical mouse coordinates (x * 1.5, y * 1.5)
      const physX = (scaleUpBox!.x + scaleUpBox!.w / 2) * 1.5;
      const physY = (scaleUpBox!.y + scaleUpBox!.h / 2) * 1.5;
      input.processEvents(
        [{ type: "mouse_down", button: 1, x: physX, y: physY }],
        c1,
        camera,
        renderer.hudButtons,
        renderer.cityModal,
        renderer.techModal,
        renderer.optionsModal,
      );
      expect(c1.options.uiScale).toBe(1.55);

      // 4. Global F11 toggles fullscreen even while Options modal is open
      const beforeFs = c1.options.fullscreen;
      input.processEvents(
        [
          { type: "key_down", key: SDLK_F11, repeat: false },
          { type: "key_up", key: SDLK_F11 },
        ],
        c1,
        camera,
        renderer.hudButtons,
        renderer.cityModal,
        renderer.techModal,
        renderer.optionsModal,
      );
      expect(c1.options.fullscreen).toBe(!beforeFs);
      expect(fsChanges).toBe(1);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
