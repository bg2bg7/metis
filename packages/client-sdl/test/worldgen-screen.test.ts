import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { createGameState, WORLDGEN_TERRAIN_ORDER } from "@arete/engine";
import { HexemplioAtlas } from "../src/atlas";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context, SDLK_ESCAPE, SDLK_LEFT, SDLK_R, SDLK_RIGHT } from "../src/sdl3";
import {
  computeWorldGenLayout,
  pickWorldGenTile,
  WorldGenController,
  type WorldGenRendererLike,
} from "../src/worldgen-screen";

const noHits: WorldGenRendererLike = { hitTest: () => null };

function createHeadlessSdl(): Sdl3Context {
  const lib = dlopen("libSDL3.so.0", {
    SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  });
  lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
  lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));
  return Sdl3Context.create("Arete WorldGen Headless Test", 1280, 800, null);
}

describe("World Generator screen", () => {
  test("main menu exposes World Generator and signals openWorldGen", () => {
    const lobby = new LobbyController();
    const res = lobby.handleHit({ kind: "open_worldgen" });
    expect(res.openWorldGen).toBe(true);
    expect(res.launch).toBeNull();
  });

  test("regenerate rolls a new seed, rerun keeps it, settings changes keep the seed", () => {
    const c = new WorldGenController({ seed: 1234, mapSize: "small", players: 3 });
    const first = [...c.preview.terrain];
    c.handleHit({ kind: "rerun" });
    expect(c.seed).toBe(1234);
    expect([...c.preview.terrain]).toEqual(first);
    c.handleHit({ kind: "cycle", field: "temperature", delta: 1 });
    expect(c.seed).toBe(1234);
    c.processEvents([{ type: "key_down", key: SDLK_R, repeat: false }], noHits);
    expect(c.seed).not.toBe(1234);
    expect(c.stageIndex).toBe(0);
    expect(c.playing).toBe(true);
  });

  test("stage stepping, playback and seed editing", () => {
    const c = new WorldGenController({ seed: 77, mapSize: "small", players: 2 });
    expect(c.stageCount).toBe(10);
    c.processEvents([{ type: "key_down", key: SDLK_RIGHT, repeat: false }], noHits);
    expect(c.stageIndex).toBe(1);
    expect(c.playing).toBe(false);
    c.processEvents([{ type: "key_down", key: SDLK_LEFT, repeat: false }], noHits);
    expect(c.stageIndex).toBe(0);

    c.handleHit({ kind: "toggle_play" });
    c.update(0);
    c.update(200);
    c.update(400);
    c.update(600);
    c.update(800);
    expect(c.stageIndex).toBeGreaterThan(0);

    c.handleHit({ kind: "focus_seed" });
    c.processEvents([{ type: "text_input", text: "9a8" }], noHits);
    expect(c.seedText.endsWith("98")).toBe(true);
    c.seedText = "555";
    c.processEvents([{ type: "key_down", key: 0x0d, repeat: false }], noHits); // Enter re-runs focused seed
    expect(c.seed).toBe(555);
    expect(c.seedFocused).toBe(false);
  });

  test("Play This World launches a local game that reproduces the previewed map", () => {
    const c = new WorldGenController({ seed: 31337, mapSize: "small", players: 3, playerName: "Tester" });
    const res = c.handleHit({ kind: "play" });
    expect(res.launch?.kind).toBe("start_local");
    if (res.launch?.kind !== "start_local") throw new Error("expected start_local");
    expect(res.launch.seed).toBe(31337);
    expect(res.launch.bots + 1).toBe(3);
    const state = createGameState(
      {
        seed: res.launch.seed,
        width: res.launch.width,
        height: res.launch.height,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: res.launch.maxTurns,
        barbarians: res.launch.barbarians,
        mapGen: res.launch.mapGen,
      },
      [
        { id: 1, name: "A", isBot: false },
        { id: 2, name: "B", isBot: true },
        { id: 3, name: "C", isBot: true },
      ],
    );
    expect(state.tiles.map((t) => WORLDGEN_TERRAIN_ORDER.indexOf(t.terrain))).toEqual([...c.preview.terrain]);
    for (let i = 0; i < c.preview.starts.length; i++) {
      const unit = [...state.units.values()].find((u) => u.ownerId === state.playerOrder[i]);
      expect(c.preview.starts[i]).toMatchObject({ col: unit!.col, row: unit!.row });
    }
  });

  test("Escape returns to the menu", () => {
    const c = new WorldGenController({ seed: 5, mapSize: "small", players: 2 });
    const res = c.processEvents([{ type: "key_down", key: SDLK_ESCAPE, repeat: false }], noHits);
    expect(res.back).toBe(true);
  });

  test("layout picks the tile under the cursor and zoom keeps the point fixed", () => {
    const c = new WorldGenController({ seed: 9, mapSize: "small", players: 2 });
    c.mapRect = { x: 300, y: 44, w: 700, h: 600 };
    const { width, height } = c.preview;
    const layout = computeWorldGenLayout(width, height, c.mapRect, c.view);
    const col = 5;
    const row = 7;
    const x = layout.ox + col * layout.cw + layout.cw / 2;
    const y = layout.oy + row * layout.ch + (col % 2 === 1 ? layout.ch / 2 : 0) + layout.ch / 2;
    expect(pickWorldGenTile(layout, width, height, x, y)).toEqual({ col, row });

    c.processEvents([{ type: "mouse_wheel", y: 1, mouseX: x, mouseY: y }], noHits);
    expect(c.view.zoom).toBeGreaterThan(1);
    const l2 = computeWorldGenLayout(width, height, c.mapRect, c.view);
    expect(pickWorldGenTile(l2, width, height, x, y)).toEqual({ col, row });

    // World wrap picking wraps East/West across seam when wrapX=true, returns null when wrapX=false
    const wrappedX = x + width * layout.cw;
    expect(pickWorldGenTile(layout, width, height, wrappedX, y, true)).toEqual({ col, row });
    expect(pickWorldGenTile(layout, width, height, wrappedX, y, false)).toBeNull();
  });

  test("World Shape cycles Cylindrical, Flat, Hex (All-Wrap), and Hex (Ice Wall) and propagates to Play This World", () => {
    const c = new WorldGenController({ seed: 4242, mapSize: "small", players: 3 });
    expect(c.worldShape).toBe("cylindrical");
    expect(c.preview.wrapX).toBe(true);

    // Cycle to Flat
    c.handleHit({ kind: "cycle", field: "worldShape", delta: 1 });
    expect(c.worldShape).toBe("flat");
    expect(c.preview.wrapX).toBe(false);
    expect(c.seed).toBe(4242);

    // Cycle to Hex (All-Wrap)
    c.handleHit({ kind: "cycle", field: "worldShape", delta: 1 });
    expect(c.worldShape).toBe("hex_wrap");
    expect(c.preview.hexRadius).toBe(14);
    expect(c.preview.hexWrap).toBe(true);
    expect(c.preview.width).toBe(29);
    expect(c.preview.height).toBe(29);

    const wrapRes = c.handleHit({ kind: "play" });
    expect(wrapRes.launch?.kind).toBe("start_local");
    if (wrapRes.launch?.kind !== "start_local") throw new Error("expected start_local");
    const wrapState = createGameState(
      {
        seed: wrapRes.launch.seed,
        width: wrapRes.launch.width,
        height: wrapRes.launch.height,
        wrapX: wrapRes.launch.wrapX ?? false,
        wrapY: false,
        turnMode: "wego",
        maxTurns: wrapRes.launch.maxTurns,
        barbarians: wrapRes.launch.barbarians,
        mapGen: wrapRes.launch.mapGen,
      },
      [
        { id: 1, name: "A", isBot: false },
        { id: 2, name: "B", isBot: true },
        { id: 3, name: "C", isBot: true },
      ],
    );
    expect(wrapState.topology.hexRadius).toBe(14);
    expect(wrapState.topology.hexWrap).toBe(true);
    expect(wrapState.tiles.map((t) => WORLDGEN_TERRAIN_ORDER.indexOf(t.terrain))).toEqual([...c.preview.terrain]);

    // Cycle to Hex (Ice Wall)
    c.handleHit({ kind: "cycle", field: "worldShape", delta: 1 });
    expect(c.worldShape).toBe("hex_ice_wall");
    expect(c.preview.hexRadius).toBe(14);
    expect(c.preview.hexWrap).toBe(false);
    // Rim tiles must be impassable ice wall ("inaccessible")
    const northRimIdx = 0 * c.preview.width + 14;
    expect(WORLDGEN_TERRAIN_ORDER[c.preview.terrain[northRimIdx]!]).toBe("inaccessible");
  });

  test("renders every stage headlessly with start markers and overlays", () => {
    const sdl = createHeadlessSdl();
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    try {
      const c = new WorldGenController({ seed: 2024, mapSize: "medium", players: 4 });
      c.showRadius = true;
      c.alwaysShowStarts = true;
      for (let i = 0; i < c.stageCount; i++) {
        c.setStage(i);
        renderer.renderWorldGen(c, 1280, 800, 1.0);
      }
      // Also exercise zoomed-in Hexemplio sprite rendering path
      c.view.zoom = 2.5;
      c.setStage(c.stageCount - 1);
      renderer.renderWorldGen(c, 1280, 800, 1.0);
      let hits = 0;
      for (let x = 0; x < 1280; x += 10) {
        for (let y = 0; y < 800; y += 10) {
          if (renderer.worldGenRenderer.hitTest(x, y)) hits++;
        }
      }
      expect(hits).toBeGreaterThan(20);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
