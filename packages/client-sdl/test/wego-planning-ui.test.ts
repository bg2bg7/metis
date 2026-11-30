import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { hexNeighbors } from "@metis/shared";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

describe("WeGo SDL3 Planning Overlay & Turn Controls", () => {
  it("renders queued unit paths, action badges, Reset Turn, and Commit/Uncommit HUD buttons headlessly", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const room = new GameRoom({
      minPlayers: 2,
      config: { seed: 42, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
    });
    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    const c1 = new ClientController("Human1", p1.client);
    const c2 = new ClientController("Human2", p2.client);
    c1.connect();
    c2.connect();
    await new Promise((r) => setTimeout(r, 15));

    const ownUnits = c1.view!.units.filter((u) => u.ownerId === c1.view!.self.id);
    const settler = ownUnits.find((u) => u.type === "settlers")!;
    const warrior = ownUnits.find((u) => u.type === "warriors")!;
    const neighbor = hexNeighbors(warrior, c1.view!.topology)[0]!;

    // Queue Found City on settler and Move on warrior (frozen GameState does not change!)
    c1.selectedUnitId = settler.id;
    c1.issueUnitOrder("found_city");
    c1.selectedUnitId = warrior.id;
    c1.rightClickHex(neighbor);

    expect(c1.getUnitPlans().size).toBe(2);
    expect(room.getState()!.cities.size).toBe(0);

    // Commit P1 (P2 hasn't committed yet -> still turn 1, P1 can uncommit!)
    selectInitialResearch(c1);
    c1.toggleCommitTurn();
    await new Promise((r) => setTimeout(r, 10));
    expect(c1.committed).toBe(true);
    expect(c1.readyPlayerIds).toEqual([1]);
    expect(c1.view!.turn).toBe(1);

    const sdl = Sdl3Context.create("WeGo Planning Smoke", 1280, 800, null);
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 800);
    camera.centerOn(warrior, c1.view!.topology);

    try {
      renderer.render(c1, camera);
      expect(renderer.hudButtons.some((b) => b.id === "reset_turn")).toBe(true);
      expect(renderer.hudButtons.some((b) => b.id === "end_turn")).toBe(true);

      // Editing an order while committed auto-uncommits cleanly
      c1.cancelSelectedUnitOrder();
      await new Promise((r) => setTimeout(r, 10));
      expect(c1.committed).toBe(false);
      expect(c1.getUnitPlans().has(warrior.id)).toBe(false);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
