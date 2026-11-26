import { describe, expect, it } from "bun:test";
import { dlopen, FFIType } from "bun:ffi";
import { resolve } from "node:path";
import { hexNeighbors, hexToIndex, SINGLE_MOVE } from "@arete/shared";
import { createMemoryTransportPair } from "@arete/protocol";
import { GameRoom } from "@arete/server";
import {
  Camera,
  ClientController,
  HexemplioAtlas,
  matchKeybind,
  projectPathMovement,
} from "../src/index";
import { InputHandler } from "../src/input";
import { ClientRenderer } from "../src/renderer";
import { SDLK_V, Sdl3Context } from "../src/sdl3";

const ASSETS_ROOT = resolve(import.meta.dir, "../../../assets/hexemplio");

async function createSession() {
  const room = new GameRoom({
    minPlayers: 2,
    config: {
      seed: 5150,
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

  const c1 = new ClientController("Planner", p1.client);
  const c2 = new ClientController("Rival", p2.client);
  c1.connect();
  c2.connect();
  await new Promise((r) => setTimeout(r, 20));
  return { room, c1, c2 };
}

describe("Move + Act Planning Mode & Transparent Planning Arrows", () => {
  it("preserves existing path when issuing a unit order and inspects destination tile extras", async () => {
    const { c1 } = await createSession();
    const view = c1.view!;
    const worker = view.units.find((u) => u.ownerId === view.self.id && u.type === "workers")!;
    c1.selectUnitById(worker.id);

    // Find an adjacent land tile and mark it with an existing road + irrigation
    const neighbors = hexNeighbors(worker, view.topology);
    const dest = neighbors.find((n) => {
      const t = view.tiles[hexToIndex(n, view.topology)];
      return t?.terrain && t.terrain !== "ocean" && t.terrain !== "deep_ocean" && t.terrain !== "lake" && t.terrain !== "mountains";
    })!;
    const destTile = view.tiles[hexToIndex(dest, view.topology)] as { extras?: string[] };
    destTile.extras = ["road", "irrigation"];

    // Step 1: right-click to queue Move
    c1.rightClickHex(dest);
    expect(c1.getUnitPlans().get(worker.id)?.path).toEqual([dest]);

    // Step 2: press Irrigate -> preserves path AND detects destination already has irrigation -> queues farmland
    c1.issueUnitOrder("irrigate");
    const plan = c1.getUnitPlans().get(worker.id)!;
    expect(plan.path).toEqual([dest]);
    expect(plan.action).toEqual({ kind: "work_tile", task: "farmland" });

    // Step 3: press Road -> preserves path AND detects destination already has road -> queues railroad
    c1.issueUnitOrder("road");
    const plan2 = c1.getUnitPlans().get(worker.id)!;
    expect(plan2.path).toEqual([dest]);
    expect(plan2.action).toEqual({ kind: "work_tile", task: "railroad" });

    // Step 4: projectPathMovement reports remaining moves accurately when start+dest both have roads
    const startTile = view.tiles[hexToIndex(worker, view.topology)] as { extras?: string[] };
    startTile.extras = ["road"];
    const proj = projectPathMovement(view, worker, [dest]);
    expect(proj.arrivalTurns).toBe(0);
    expect(proj.movesLeftOnArrival).toBe(SINGLE_MOVE - 1);
  });

  it("toggles Transparent Planning Arrows via [V] and renders thick arrows, ghosts, and pills headlessly", async () => {
    const sdlHints = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    expect(matchKeybind(SDLK_V, false, false)).toBe("toggle_transparent_arrows");

    const { c1 } = await createSession();
    const view = c1.view!;
    const worker = view.units.find((u) => u.ownerId === view.self.id && u.type === "workers")!;
    const dest = hexNeighbors(worker, view.topology).find((n) => {
      const t = view.tiles[hexToIndex(n, view.topology)];
      return t?.terrain && t.terrain !== "ocean" && t.terrain !== "deep_ocean" && t.terrain !== "lake";
    })!;

    c1.selectUnitById(worker.id);
    c1.rightClickHex(dest);
    c1.issueUnitOrder("irrigate");

    const sdl = Sdl3Context.create("Planning Test", 1280, 720, null);
    const atlas = new HexemplioAtlas(sdl, ASSETS_ROOT);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 720);
    const input = new InputHandler();

    try {
      // Render in opaque mode (default)
      expect(c1.options.transparentPlanningArrows).toBe(false);
      camera.centerOn(worker, view.topology);
      renderer.render(c1, camera);

      // Press [V] to toggle transparent arrows
      input.processEvents(
        [{ type: "key_down", key: SDLK_V, repeat: false }, { type: "key_up", key: SDLK_V }],
        c1,
        camera,
        renderer.hudButtons,
        renderer.cityModal,
        renderer.techModal,
        renderer.optionsModal,
      );
      expect(c1.options.transparentPlanningArrows).toBe(true);
      renderer.render(c1, camera);

      // Verify Options modal exposes the Transparent Planning Arrows checkbox
      c1.openOptionsModal();
      renderer.render(c1, camera);
      const transBox = renderer.optionsModal.hitBoxes.find((b) => b.action.kind === "toggle_transparent_arrows");
      expect(transBox).toBeDefined();
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
