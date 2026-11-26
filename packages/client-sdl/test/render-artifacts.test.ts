import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { HexemplioAtlas, HEX_TILE_H, HEX_TILE_W, hexToWorldTopLeft } from "@arete/client-sdl";
import { Sdl3Context } from "../src/sdl3";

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
});
