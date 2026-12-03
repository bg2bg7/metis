import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { buildPlayerView, createGameState } from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { hexNeighbors, hexToIndex } from "@metis/shared";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer, computeHexConnectionMask } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";

const sdlHintLib = dlopen("libSDL3.so.0", {
  SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
});

function cstr(s: string): Uint8Array {
  return Buffer.from(`${s}\0`, "utf8");
}

describe("Hexemplio 6-Direction River, Road, Railroad & Maglev Connections", () => {
  it("maps odd-q flat-top neighbors (N, NE, SE, S, SW, NW) to exact Hexemplio iso-hex directions (nw, n, e, se, s, w)", () => {
    const state = createGameState({ seed: 7, hexRadius: 6, turnMode: "wego", maxTurns: 20 }, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ]);
    // Reveal entire map for player 1
    state.players.get(1)!.vision.levels.fill(2);

    // Clear all rivers first and set terrain to grassland
    for (const t of state.tiles) {
      t.terrain = "grassland";
      t.extras.clear();
    }

    // Even column (col=4, row=4): N=(4,3), NE=(5,3), SE=(5,4), S=(4,5), SW=(3,4), NW=(3,3)
    const evenCenter = { col: 4, row: 4 };
    state.tiles[hexToIndex(evenCenter, state.topology)]!.extras.add("river");
    state.tiles[hexToIndex({ col: 4, row: 3 }, state.topology)]!.extras.add("river"); // N -> nw
    state.tiles[hexToIndex({ col: 5, row: 3 }, state.topology)]!.extras.add("river"); // NE -> n
    state.tiles[hexToIndex({ col: 4, row: 5 }, state.topology)]!.extras.add("river"); // S -> se

    // Odd column (col=7, row=4): N=(7,3), NE=(8,4), SE=(8,5), S=(7,5), SW=(6,5), NW=(6,4)
    const oddCenter = { col: 7, row: 4 };
    state.tiles[hexToIndex(oddCenter, state.topology)]!.extras.add("road");
    state.tiles[hexToIndex({ col: 8, row: 5 }, state.topology)]!.extras.add("road"); // SE -> e
    state.tiles[hexToIndex({ col: 6, row: 5 }, state.topology)]!.extras.add("railroad"); // SW -> s
    state.tiles[hexToIndex({ col: 6, row: 4 }, state.topology)]!.extras.add("maglev"); // NW -> w

    // 6-way Eisenstein hex-wrap seam test: northern rim tile wraps NW across the hex boundary
    const R = state.topology.hexRadius;
    const northRim = { col: R, row: 0 };
    const rimNeighbors = hexNeighbors(northRim, state.topology);
    const nwNeighbor = rimNeighbors[5]!; // index 5 = NW (clockwise from N)
    state.tiles[hexToIndex(northRim, state.topology)]!.extras.add("river");
    state.tiles[hexToIndex(nwNeighbor, state.topology)]!.terrain = "lake"; // NW -> w

    const view = buildPlayerView(state, 1);

    const evenMask = computeHexConnectionMask(view, view.tiles[hexToIndex(evenCenter, state.topology)]!, (nt) =>
      Boolean(nt.extras?.includes("river")),
    );
    expect(evenMask).toEqual({ nw: 1, n: 1, e: 0, se: 1, s: 0, w: 0 });

    const oddMask = computeHexConnectionMask(view, view.tiles[hexToIndex(oddCenter, state.topology)]!, (nt) =>
      Boolean(nt.extras?.includes("road") || nt.extras?.includes("railroad") || nt.extras?.includes("maglev")),
    );
    expect(oddMask).toEqual({ nw: 0, n: 0, e: 1, se: 0, s: 1, w: 1 });

    const wrapMask = computeHexConnectionMask(
      view,
      view.tiles[hexToIndex(northRim, state.topology)]!,
      (nt) => nt.terrain === "lake",
    );
    expect(wrapMask).toEqual({ nw: 0, n: 0, e: 0, se: 0, s: 0, w: 1 });
  });

  it("resolves all 64 river/rail/maglev bitmask sprites, 6 river outlets, and 6 road arms in HexemplioAtlas", () => {
    sdlHintLib.symbols.SDL_SetHint(cstr("SDL_VIDEO_DRIVER"), cstr("dummy"));
    sdlHintLib.symbols.SDL_SetHint(cstr("SDL_RENDER_DRIVER"), cstr("software"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("TileConnTest", 640, 480, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    try {
      for (const n of [0, 1]) {
        for (const e of [0, 1]) {
          for (const se of [0, 1]) {
            for (const s of [0, 1]) {
              for (const w of [0, 1]) {
                for (const nw of [0, 1]) {
                  const suffix = `n${n}e${e}se${se}s${s}w${w}nw${nw}`;
                  expect(atlas.getSprite(`road.river_s_${suffix}`)).not.toBeNull();
                  expect(atlas.getSprite(`road.rail_${suffix}`)).not.toBeNull();
                  expect(atlas.getSprite(`road.maglev_${suffix}`)).not.toBeNull();
                  expect(atlas.getSprite(`t.l2.hills_${suffix}`)).not.toBeNull();
                  expect(atlas.getSprite(`t.l2.mountains_${suffix}`)).not.toBeNull();
                  expect(atlas.getSprite(`t.l2.forest_${suffix}`)).not.toBeNull();
                  expect(atlas.getSprite(`t.l2.jungle_${suffix}`)).not.toBeNull();
                }
              }
            }
          }
        }
      }
      for (const dir of ["nw", "n", "e", "se", "s", "w"]) {
        expect(atlas.getSprite(`road.river_outlet_${dir}`)).not.toBeNull();
        expect(atlas.getSprite(`road.road_${dir}`)).not.toBeNull();
      }
      expect(atlas.getSprite("road.road_isolated")).not.toBeNull();

      // Smoke-render a map with connected rivers, lake outlets, roads, railroads, and maglev
      const state = createGameState(
        {
          seed: 42,
          hexRadius: 12,
          turnMode: "wego",
          maxTurns: 20,
          mapGen: { script: "lakes" },
        },
        [
          { id: 1, name: "P1", isBot: false },
          { id: 2, name: "P2", isBot: true },
        ],
      );
      state.players.get(1)!.vision.levels.fill(2);
      state.tiles[hexToIndex({ col: 4, row: 4 }, state.topology)]!.extras.add("road");
      state.tiles[hexToIndex({ col: 4, row: 5 }, state.topology)]!.extras.add("railroad");
      state.tiles[hexToIndex({ col: 4, row: 6 }, state.topology)]!.extras.add("maglev");

      const view = buildPlayerView(state, 1);
      const pair = createMemoryTransportPair("tile-conn");
      const ctrl = new ClientController("P1", pair.client);
      ctrl.playerId = 1;
      ctrl.view = view;
      const cam = new Camera(640, 480);
      renderer.render(ctrl, cam);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
