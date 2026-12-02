import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { AudioManager, probeMixerLibrary } from "../src/audio";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { InputHandler } from "../src/input";
import { fontPath } from "../src/platform";
import { ClientRenderer, type MapRenderContext } from "../src/renderer";
import { SDLK_ESCAPE, SDLK_F1, SDLK_F3, SDLK_LEFT, Sdl3Context, setSdlHint } from "../src/sdl3";
import { clearFitTextCache, type DrawTextFn, fitTextToWidth } from "../src/ui-theme";

const ASSETS_ROOT = resolve(import.meta.dir, "../../../assets/hexemplio");
const CLIENT_SRC_ROOT = resolve(import.meta.dir, "../src");

async function createHeadlessSession() {
  const room = new GameRoom({
    minPlayers: 2,
    config: { seed: 505, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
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

function initDummySdl(): Sdl3Context {
  setSdlHint("SDL_VIDEO_DRIVER", "dummy");
  setSdlHint("SDL_RENDER_DRIVER", "software");
  return Sdl3Context.create("v0.5 Arch Test", 1280, 800, fontPath());
}

describe("v0.5-alpha — Client Architecture & Rendering", () => {
  it("enforces modal exclusivity via activeModal while stacking Civilopedia cleanly", async () => {
    const { c1 } = await createHeadlessSession();
    const camera = new Camera(1280, 800);
    const input = new InputHandler();
    const ui = { hudButtons: [], modalHosts: new Map() };

    expect(c1.activeModal).toBeNull();
    expect(c1.hasBlockingModal()).toBe(false);

    c1.openTechModal();
    expect(c1.activeModal).toEqual({ kind: "tech" });

    // Opening another modal replaces the previous one (no overlap possible)
    c1.openGovModal();
    expect(c1.activeModal).toEqual({ kind: "gov" });

    c1.openEmpireModal("demographics");
    expect(c1.activeModal).toEqual({ kind: "empire" });
    expect(c1.empireModal.open).toBe(true);

    // Switching away from Empire syncs empireModal.open = false
    c1.openSpaceModal();
    expect(c1.activeModal).toEqual({ kind: "space" });
    expect(c1.empireModal.open).toBe(false);

    // Civilopedia stacks on top of Space modal
    c1.openCivilopedia();
    expect(c1.civilopedia.open).toBe(true);
    expect(c1.activeModal).toEqual({ kind: "space" });

    // First Escape closes Civilopedia only; second Escape closes Space modal; neither quits
    const r1 = input.processEvents([{ type: "key_down", key: SDLK_ESCAPE, repeat: false }], c1, camera, ui);
    expect(r1.quit).toBe(false);
    expect(c1.civilopedia.open).toBe(false);
    expect(c1.activeModal).toEqual({ kind: "space" });

    const r2 = input.processEvents([{ type: "key_down", key: SDLK_ESCAPE, repeat: false }], c1, camera, ui);
    expect(r2.quit).toBe(false);
    expect(c1.activeModal).toBeNull();
  });

  it("clears stuck pressedKeys on modal open and window_focus_lost", async () => {
    const { c1 } = await createHeadlessSession();
    const camera = new Camera(1280, 800);
    const input = new InputHandler();
    const ui = { hudButtons: [], modalHosts: new Map() };

    // 1. Hold Left arrow -> camera pans
    const startX = camera.x;
    input.processEvents([{ type: "key_down", key: SDLK_LEFT, repeat: false }], c1, camera, ui);
    expect(input.hasActivePanKeys()).toBe(true);
    expect(camera.x).not.toBe(startX);

    // 2. Open Tech modal via F3 WITHOUT releasing Left arrow -> pressedKeys cleared
    input.processEvents([{ type: "key_down", key: SDLK_F3, repeat: false }], c1, camera, ui);
    expect(c1.activeModal?.kind).toBe("tech");
    expect(input.hasActivePanKeys()).toBe(false);

    // Close Tech modal and verify camera does NOT continue panning on an empty frame
    c1.closeTechModal();
    const afterCloseX = camera.x;
    input.processEvents([], c1, camera, ui);
    expect(camera.x).toBe(afterCloseX);

    // 3. Hold Left arrow again, then receive window_focus_lost -> pressedKeys cleared
    input.processEvents([{ type: "key_down", key: SDLK_LEFT, repeat: false }], c1, camera, ui);
    expect(input.hasActivePanKeys()).toBe(true);
    const afterPanX = camera.x;
    input.processEvents([{ type: "window_focus_lost" }], c1, camera, ui);
    expect(input.hasActivePanKeys()).toBe(false);
    input.processEvents([], c1, camera, ui);
    expect(camera.x).toBe(afterPanX);

    // 4. F1 stacks Civilopedia while holding arrow key -> also clears pan keys
    input.processEvents([{ type: "key_down", key: SDLK_LEFT, repeat: false }], c1, camera, ui);
    input.processEvents([{ type: "key_down", key: SDLK_F1, repeat: false }], c1, camera, ui);
    expect(c1.civilopedia.open).toBe(true);
    expect(input.hasActivePanKeys()).toBe(false);
  });

  it("renders MapRenderContext cleanly with camera culling, per-view caches, and batched SDL_RenderGeometry arrows/trails", async () => {
    const { c1 } = await createHeadlessSession();
    const sdl = initDummySdl();
    const atlas = new HexemplioAtlas(sdl, ASSETS_ROOT);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 800);

    try {
      const view = c1.view!;
      const ownUnit = view.units.find((u) => u.ownerId === view.self.id)!;
      expect(ownUnit).toBeDefined();
      camera.centerOn(ownUnit, view.topology);

      // Queue a path on ownUnit so batched planning arrows & cached path projection run
      const dest = { col: (ownUnit.col + 1) % view.topology.width, row: ownUnit.row };
      c1.selectedUnitId = ownUnit.id;
      c1.rightClickHex(dest);
      expect(c1.getUnitPlans().size).toBeGreaterThan(0);

      // Render via narrow MapRenderContext (no ClientController cast needed)
      const mapCtx: MapRenderContext = {
        options: {
          showTileBorders: true,
          showNationalBorders: true,
          transparentPlanningArrows: false,
          showMovementTrails: true,
        },
        selectedUnitId: ownUnit.id,
        selectedCityId: null,
        hasOpenModal: false,
        recentMapMarkers: [],
        recentMovementTrails: [
          {
            unitId: ownUnit.id,
            ownerId: ownUnit.ownerId,
            steps: [{ col: ownUnit.col, row: ownUnit.row }, dest],
          },
        ],
        hoveredHex: dest,
        hoverPath: [dest],
        hoverOdds: null,
        draftRevision: c1.draftRevision,
        getUnitPlans: () => c1.getUnitPlans(),
        getSelectedUnit: () => ownUnit,
      };

      // Render twice on the same view to exercise per-view caches + batched geometry flush
      renderer.renderMap(view, mapCtx, camera);
      renderer.renderMap(view, mapCtx, camera);
      renderer.render(c1, camera);

      // Verify stateRevision / draftRevision incremented
      expect(c1.draftRevision).toBeGreaterThan(0);
      expect(c1.stateRevision).toBeGreaterThan(0);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  it("shares white-glyph text textures across colors, memoizes measureText/fitTextToWidth, and uses LRU eviction", () => {
    const sdl = initDummySdl();
    const atlas = new HexemplioAtlas(sdl, ASSETS_ROOT);
    const renderer = new ClientRenderer(sdl, atlas);

    try {
      // 1. measureText memoization
      const m1 = sdl.measureText("Constantinople [12]", "body");
      const cacheAfterFirst = sdl.getMeasureCacheSize();
      const m2 = sdl.measureText("Constantinople [12]", "body");
      expect(m2).toEqual(m1);
      expect(sdl.getMeasureCacheSize()).toBe(cacheAfterFirst);

      // 2. fitTextToWidth memoization (only measures once for repeated identical calls)
      let measureCalls = 0;
      const mockDraw: DrawTextFn = Object.assign(() => {}, {
        measure: (text: string) => {
          measureCalls++;
          return { w: text.length * 8, h: 16 };
        },
      });
      const fitted1 = fitTextToWidth(mockDraw, "A very long city name that overflows", 80, "body");
      const callsAfterFirst = measureCalls;
      expect(callsAfterFirst).toBeGreaterThan(0);
      const fitted2 = fitTextToWidth(mockDraw, "A very long city name that overflows", 80, "body");
      expect(fitted2).toBe(fitted1);
      expect(measureCalls).toBe(callsAfterFirst);
      clearFitTextCache(mockDraw);

      // 3. White-glyph LRU textCache: drawing same string in 3 different colors creates only 1 texture
      const drawText = (renderer as unknown as { drawText: DrawTextFn }).drawText;
      renderer.clearTextCache();
      drawText("Shared Label", 10, 10, 255, 0, 0, "body");
      drawText("Shared Label", 10, 30, 0, 255, 0, "body");
      drawText("Shared Label", 10, 50, 0, 0, 255, "body");
      expect(renderer.getTextCacheSize()).toBe(1);

      // 4. Bounded LRU eviction (does not clear the entire cache on overflow)
      for (let i = 0; i < 1100; i++) {
        drawText(`item-${i}`, 0, 0, 240, 240, 245, "small");
      }
      expect(renderer.getTextCacheSize()).toBe(1024);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  it("enforces idempotent Sdl3Context.destroy(), audio handle safety, and 64-bit pointer / cast guardrails", () => {
    // 1. Idempotent Sdl3Context.destroy()
    const sdl = initDummySdl();
    expect(sdl.isDestroyed()).toBe(false);
    sdl.destroy();
    expect(sdl.isDestroyed()).toBe(true);
    // Second destroy must be a safe no-op
    expect(() => sdl.destroy()).not.toThrow();

    // 2. AudioManager noop & probe safety
    const noop = AudioManager.createNoop();
    noop.destroy();
    noop.destroy();
    expect(typeof probeMixerLibrary()).toBe("boolean");

    // 3. Static guardrail: no 64-bit pointer truncation via Number(...) in sdl3.ts
    const sdlSrc = readFileSync(resolve(CLIENT_SRC_ROOT, "sdl3.ts"), "utf8");
    expect(sdlSrc).not.toMatch(/Number\([^)]*(?:winOut|renOut|getBigUint64)/);
    expect(sdlSrc).toContain("read.ptr(");
    expect(sdlSrc).toContain("SDL_WINDOW_HIGH_PIXEL_DENSITY");

    // 4. Static guardrail: no unsafe `as unknown as ClientController` mocks in renderer.ts
    const rendererSrc = readFileSync(resolve(CLIENT_SRC_ROOT, "renderer.ts"), "utf8");
    expect(rendererSrc).not.toContain("as unknown as ClientController");
  });
});
