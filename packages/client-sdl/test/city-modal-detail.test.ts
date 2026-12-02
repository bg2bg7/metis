import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { CITY_RADIUS } from "@metis/engine";
import { hexSpiral, hexToIndex } from "@metis/shared";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { getTileBorderEdges } from "../src/hex-ownership";
import { InputHandler } from "../src/input";
import { ClientRenderer, type RenderedTextSpan } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

const sdlLib = dlopen("libSDL3.so.0", {
  SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  SDL_RenderReadPixels: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  SDL_ReadSurfacePixel: {
    args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
    returns: FFIType.bool,
  },
  SDL_DestroySurface: { args: [FFIType.ptr], returns: FFIType.void },
});

function cstr(s: string): Uint8Array {
  return Buffer.from(`${s}\0`, "utf8");
}

function findSystemFont(): string | null {
  const candidates = [
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

/** Yields microtask turns (the in-memory transport delivers via `queueMicrotask`) until `ready`. */
async function settle(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) {
    await Promise.resolve();
  }
  if (!ready()) throw new Error("timed out waiting for state");
}

/** Boots a one-player room, founds a city, and returns the live controller. */
async function setupCity(): Promise<{ controller: ClientController; cityId: number }> {
  const room = new GameRoom({
    minPlayers: 1,
    config: {
      seed: 42,
      width: 16,
      height: 12,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 50,
    },
  });
  const pair = createMemoryTransportPair("p1");
  room.attachConnection(pair.server);

  const controller = new ClientController("Human", pair.client);
  controller.connect();
  await settle(() => controller.view !== null);

  const settler = controller.view!.units.find((u) => u.type === "settlers")!;
  controller.selectedUnitId = settler.id;
  controller.issueUnitOrder("found_city");
  selectInitialResearch(controller);
  controller.toggleCommitTurn();
  await settle(() => controller.view!.cities.some((c) => c.ownerId === controller.view!.self.id));

  const city = controller.view!.cities.find((c) => c.ownerId === controller.view!.self.id)!;
  return { controller, cityId: city.id };
}

describe("City screen production detail, worked-tile glow, and national borders", () => {
  it("shows the active item in the detail panel and switches to a hovered catalog unit", async () => {
    sdlLib.symbols.SDL_SetHint(cstr("SDL_VIDEO_DRIVER"), cstr("dummy"));
    sdlLib.symbols.SDL_SetHint(cstr("SDL_RENDER_DRIVER"), cstr("software"));

    const { controller, cityId } = await setupCity();
    const sdl = Sdl3Context.create("CityDetailPanel", 1024, 680, findSystemFont());
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);
    const spans: RenderedTextSpan[] = [];
    renderer.onTextDraw = (span) => spans.push(span);

    try {
      controller.openCityModal(cityId);
      renderer.render(controller, camera);
      expect(spans.some((s) => s.text.includes("Culture: 2 (+2/t) (2/5)"))).toBe(true);
      expect(spans.some((s) => s.text.includes("PRODUCTION DETAIL"))).toBe(true);
      expect(spans.some((s) => s.text.includes("ACTIVE"))).toBe(true);

      const modalCity = controller.getOpenModalCity()!;
      const unitTarget = controller
        .getAvailableProductionOptions(modalCity)
        .find((o) => o.kind === "unit")!;
      expect(unitTarget).toBeDefined();

      const catalogHit = renderer.cityModal.hitBoxes.find(
        (b) =>
          b.action.kind === "catalog_item" &&
          b.action.target.kind === unitTarget.kind &&
          b.action.target.id === unitTarget.id,
      )!;
      expect(catalogHit).toBeDefined();

      const input = new InputHandler();
      input.processEvents(
        [
          {
            type: "mouse_motion",
            x: catalogHit.x + catalogHit.w / 2,
            y: catalogHit.y + catalogHit.h / 2,
            dx: 0,
            dy: 0,
            buttons: 0,
          },
        ],
        controller,
        camera,
        renderer.hudButtons,
        renderer.cityModal,
        renderer.techModal,
        renderer.optionsModal,
      );
      expect(renderer.cityModal.hoveredProduction).toEqual(unitTarget);

      spans.length = 0;
      renderer.render(controller, camera);
      expect(spans.some((s) => s.text.includes("PRODUCTION DETAIL · HOVER"))).toBe(true);
      expect(spans.some((s) => s.text.startsWith("Attack "))).toBe(true);
    } finally {
      renderer.onTextDraw = null;
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });

  it("returns national border edges for owned tiles and none for unowned tiles", async () => {
    const { controller, cityId } = await setupCity();
    const view = controller.view!;
    const city = view.cities.find((c) => c.id === cityId)!;
    const centerIdx = hexToIndex({ col: city.col, row: city.row }, view.topology);
    const ring = hexSpiral({ col: city.col, row: city.row }, CITY_RADIUS, view.topology);

    let ownedTileIdx: number | null = null;
    for (const h of ring) {
      const idx = hexToIndex(h, view.topology);
      if (idx === centerIdx) continue;
      const tile = view.tiles[idx]!;
      if (tile.ownerId === city.ownerId && tile.terrain) {
        ownedTileIdx = idx;
        break;
      }
    }
    expect(ownedTileIdx).not.toBeNull();
    const edges = getTileBorderEdges(view.tiles[ownedTileIdx!]!, view);
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.length).toBeLessThan(6);

    const unownedIdx = view.tiles.findIndex((t) => t.ownerId == null);
    expect(unownedIdx).toBeGreaterThanOrEqual(0);
    expect(getTileBorderEdges(view.tiles[unownedIdx]!, view)).toEqual([]);
  });

  it("renders worked city tiles measurably brighter than unworked ones", async () => {
    sdlLib.symbols.SDL_SetHint(cstr("SDL_VIDEO_DRIVER"), cstr("dummy"));
    sdlLib.symbols.SDL_SetHint(cstr("SDL_RENDER_DRIVER"), cstr("software"));

    const { controller, cityId } = await setupCity();
    const sdl = Sdl3Context.create("CityWorkedGlow", 1024, 680, findSystemFont());
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);

    const sampleTile = (tileIdx: number): number => {
      const box = renderer.cityModal.hitBoxes.find(
        (b) => b.action.kind === "tile" && b.action.tileIdx === tileIdx,
      )!;
      expect(box).toBeDefined();
      const x = Math.round(box.x + box.w * 0.35);
      const y = Math.round(box.y + box.h * 0.78);
      const surf = sdlLib.symbols.SDL_RenderReadPixels(sdl.renderer, null);
      const r = new Uint8Array(1);
      const g = new Uint8Array(1);
      const b = new Uint8Array(1);
      const a = new Uint8Array(1);
      sdlLib.symbols.SDL_ReadSurfacePixel(surf, x, y, ptr(r), ptr(g), ptr(b), ptr(a));
      sdlLib.symbols.SDL_DestroySurface(surf);
      return r[0]! + g[0]! + b[0]!;
    };

    try {
      controller.openCityModal(cityId);
      renderer.render(controller, camera);

      const modalCity = controller.getOpenModalCity()!;
      const details = modalCity.ownDetails!;
      const tileBox = renderer.cityModal.hitBoxes.find((b) => b.action.kind === "tile");
      expect(tileBox).toBeDefined();
      if (tileBox?.action.kind !== "tile") throw new Error("expected a tile hitbox");
      const tileIdx = tileBox.action.tileIdx;

      // Normalize to a known state: the tile must start unworked.
      if (details.workedTileIndices.includes(tileIdx)) {
        controller.toggleCityWorkerTile(cityId, tileIdx);
        renderer.render(controller, camera);
      }
      const unworkedSum = sampleTile(tileIdx);

      controller.toggleCityWorkerTile(cityId, tileIdx);
      expect(controller.getOpenModalCity()!.ownDetails!.workedTileIndices).toContain(tileIdx);
      renderer.render(controller, camera);
      const workedSum = sampleTile(tileIdx);

      expect(workedSum).toBeGreaterThanOrEqual(unworkedSum + 15);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
