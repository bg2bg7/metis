import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { Camera, ClientController, HexemplioAtlas, HEX_TILE_H, HEX_TILE_W, hexToWorldTopLeft } from "@metis/client-sdl";
import { ClientRenderer, type RenderedTextSpan } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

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

describe("SDL3 Hexemplio rendering artifact regression", () => {
  it("renders a 5x6 hex patch at fractional zoom/pan with zero gaps and zero green border bleed", () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
      SDL_RenderReadPixels: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
      SDL_ReadSurfacePixel: {
        args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
        returns: FFIType.bool,
      },
      SDL_DestroySurface: { args: [FFIType.ptr], returns: FFIType.void },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const sdl = Sdl3Context.create("ArtifactCheck", 400, 300, null);
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const sp = atlas.getSprite("t.l0.grassland1")!;
    expect(sp).toBeDefined();

    for (const z of [0.55, 0.87, 1.0, 1.15, 1.5]) {
      const camX = 11.4;
      const camY = 7.3;
      const tileW = Math.ceil(HEX_TILE_W * z);
      const tileH = Math.ceil(HEX_TILE_H * z);

      sdl.setDrawColor(14, 18, 26, 255);
      sdl.clear();

      for (let row = 0; row < 6; row++) {
        for (let parity = 0; parity <= 1; parity++) {
          for (let col = parity; col < 8; col += 2) {
            const tl = hexToWorldTopLeft({ col, row });
            const sx = Math.floor((tl.x - camX) * z);
            const sy = Math.floor((tl.y - camY) * z);
            sdl.drawTexture(sp.tex, sp.rect.x, sp.rect.y, sp.rect.w, sp.rect.h, sx - 1, sy, tileW + 2, tileH + 1);
          }
        }
      }

      const surf = lib.symbols.SDL_RenderReadPixels(sdl.renderer, null);
      const r = new Uint8Array(1);
      const g = new Uint8Array(1);
      const b = new Uint8Array(1);
      const a = new Uint8Array(1);

      let bgPixels = 0;
      let brightGreen = 0;
      const maxX = Math.min(260, Math.floor(300 * z));
      const maxY = Math.min(200, Math.floor(240 * z));
      for (let y = 70; y < maxY; y++) {
        for (let x = 70; x < maxX; x++) {
          lib.symbols.SDL_ReadSurfacePixel(surf, x, y, ptr(r), ptr(g), ptr(b), ptr(a));
          if (r[0] === 14 && g[0] === 18 && b[0] === 26) bgPixels++;
          if (r[0]! < 20 && g[0]! > 220 && b[0]! < 20) brightGreen++;
        }
      }
      lib.symbols.SDL_DestroySurface(surf);
      expect(bgPixels).toBe(0);
      expect(brightGreen).toBe(0);
    }

    atlas.destroy();
    sdl.destroy();
  });

  it("renders city labels on top of southern hex terrain and tile borders without clipping", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
      SDL_RenderReadPixels: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
      SDL_ReadSurfacePixel: {
        args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
        returns: FFIType.bool,
      },
      SDL_DestroySurface: { args: [FFIType.ptr], returns: FFIType.void },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const sdl = Sdl3Context.create("CityLabelZ", 800, 600, null);
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(800, 600);

    const room = new GameRoom({
      minPlayers: 1,
      config: { seed: 42, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
    });
    const pair = createMemoryTransportPair("p1");
    room.attachConnection(pair.server);
    const ctrl = new ClientController("Human", pair.client);
    ctrl.connect();
    await new Promise((r) => setTimeout(r, 10));

    const settler = ctrl.view!.units.find((u) => u.type === "settlers")!;
    ctrl.selectedUnitId = settler.id;
    ctrl.issueUnitOrder("found_city");
    selectInitialResearch(ctrl);
    ctrl.toggleCommitTurn();
    await new Promise((r) => setTimeout(r, 10));

    const city = ctrl.view!.cities[0]!;
    ctrl.options.showTileBorders = true;
    camera.centerOn(city, ctrl.view!.topology);
    renderer.render(ctrl, camera);

    // Sample the bottom half of the city label banner (which overlaps the southern hex!)
    const tl = hexToWorldTopLeft(city);
    const sx = Math.floor(tl.x - camera.x);
    const sy = Math.floor(tl.y - camera.y);
    const labelCenterX = Math.floor(sx + HEX_TILE_W * 0.5);
    const labelBottomY = Math.floor(sy + HEX_TILE_H * 0.72 + 16);

    const surf = lib.symbols.SDL_RenderReadPixels(sdl.renderer, null);
    const r = new Uint8Array(1);
    const g = new Uint8Array(1);
    const b = new Uint8Array(1);
    const a = new Uint8Array(1);
    lib.symbols.SDL_ReadSurfacePixel(surf, labelCenterX, labelBottomY, ptr(r), ptr(g), ptr(b), ptr(a));

    lib.symbols.SDL_DestroySurface(surf);
    renderer.destroy();
    atlas.destroy();
    sdl.destroy();

    // Dark banner background (approx 16..35, 20..40, 28..50) must be on top — NOT bright green grassland!
    expect(r[0]!).toBeLessThan(60);
    expect(g[0]!).toBeLessThan(60);
    expect(b[0]!).toBeLessThan(70);
  });

  it("renders the Tech Tree modal with DAG nodes, hover inspection, and Close/Goal hitboxes", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const sdl = Sdl3Context.create("TechModalSmoke", 1280, 800, null);
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 800);

    const room = new GameRoom({
      minPlayers: 1,
      config: { seed: 42, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
    });
    const pair = createMemoryTransportPair("p1");
    room.attachConnection(pair.server);
    const ctrl = new ClientController("Human", pair.client);
    ctrl.connect();
    await new Promise((r) => setTimeout(r, 10));

    ctrl.setResearchGoal("the_republic");
    await new Promise((r) => setTimeout(r, 10));
    ctrl.openTechModal();
    renderer.techModal.hoveredTechId = "the_republic";
    renderer.render(ctrl, camera);

    expect(renderer.techModal.hitBoxes.some((b) => b.action.kind === "close")).toBe(true);
    expect(renderer.techModal.hitBoxes.some((b) => b.action.kind === "clear_goal")).toBe(true);
    expect(renderer.techModal.hitBoxes.filter((b) => b.action.kind === "tech").length).toBeGreaterThan(10);

    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });

  it("blocks committing without research and renders the bottom-left notification until a tech is picked", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const sdl = Sdl3Context.create("ResearchGateHud", 1024, 680, findSystemFont());
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);

    const room = new GameRoom({
      minPlayers: 1,
      config: { seed: 42, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
    });
    const pair = createMemoryTransportPair("p1");
    room.attachConnection(pair.server);
    const ctrl = new ClientController("Human", pair.client);
    ctrl.connect();
    await settle(() => ctrl.view !== null);

    try {
      expect(ctrl.needsResearchSelection()).toBe(true);
      const spans: RenderedTextSpan[] = [];
      renderer.onTextDraw = (span) => spans.push(span);
      renderer.render(ctrl, camera);
      expect(spans.some((s) => s.variant === "small" && s.text.includes("Research required"))).toBe(true);

      ctrl.toggleCommitTurn();
      expect(ctrl.committed).toBe(false);

      selectInitialResearch(ctrl);
      expect(ctrl.needsResearchSelection()).toBe(false);
      spans.length = 0;
      renderer.render(ctrl, camera);
      expect(spans.some((s) => s.text.includes("Research required"))).toBe(false);
    } finally {
      renderer.onTextDraw = null;
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
