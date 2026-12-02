import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { addSpaceshipPart, buildPlayerView } from "@metis/engine";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";

describe("Milestone 5 SDL3 UI — Space & Victory Modal, Hut Sprite & Game Over Banner", () => {
  test("resolves tx.village hut sprite and renders Space/Victory modal & Game Over banner headlessly", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M5 Test", 1024, 680, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);

    // Verify tx.village sprite exists for Barbarian Camps
    expect(atlas.getSprite("tx.village")).not.toBeNull();

    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 55,
        width: 18,
        height: 12,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
    });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    const ctrl1 = new ClientController("Human", p1Pair.client);
    const ctrl2 = new ClientController("Rival", p2Pair.client);
    ctrl1.connect();
    ctrl2.connect();
    await flushMemoryTransports();
    expect(ctrl1.view).not.toBeNull();

    // Assemble a launchable spaceship on P1 and refresh view
    const state = room.getState()!;
    const p1 = state.players.get(1)!;
    for (let i = 0; i < 5; i++) addSpaceshipPart(p1, "structural");
    addSpaceshipPart(p1, "component");
    addSpaceshipPart(p1, "component");
    addSpaceshipPart(p1, "module");
    addSpaceshipPart(p1, "module");
    addSpaceshipPart(p1, "module");
    ctrl1.view = buildPlayerView(state, 1);
    ctrl1.preview = null;

    // Open Space & Victory modal and render
    ctrl1.openSpaceModal();
    expect(ctrl1.activeModal?.kind).toBe("space");
    renderer.render(ctrl1, camera);

    // Hitboxes should include both Close and Launch Spaceship
    const closeBox = renderer.spaceModal.hitBoxes.find((b) => b.action.kind === "close");
    const launchBox = renderer.spaceModal.hitBoxes.find((b) => b.action.kind === "launch_spaceship");
    expect(closeBox).toBeDefined();
    expect(launchBox).toBeDefined();
    expect(renderer.spaceModal.hitTest(launchBox!.x + 4, launchBox!.y + 4)?.kind).toBe("launch_spaceship");

    // Queue launch via controller
    ctrl1.toggleLaunchSpaceship();
    expect(ctrl1.draft.toTurnOrders().empire?.launchSpaceship).toBe(true);

    // Close modal and render Game Over banner
    ctrl1.closeSpaceModal();
    state.gameOver = true;
    state.winnerId = 1;
    state.winnerIds = [1];
    state.victoryType = "culture";
    ctrl1.view = buildPlayerView(state, 1);
    ctrl1.preview = null;
    renderer.render(ctrl1, camera);

    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });
});
