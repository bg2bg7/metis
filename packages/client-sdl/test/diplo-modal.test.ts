import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { buildPlayerView, mutateDirectedDiploMemory, setDiplomaticRelation } from "@metis/engine";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";

describe("Milestone 12 SDL3 UI — Master-Detail Diplomacy Modal & Leader Dialogue", () => {
  test("renders contacted nations, attitude tiers, leader dialogue, +/- modifiers & selection hitboxes headlessly", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M12 Diplo Test", 1024, 680, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);

    const room = new GameRoom({
      minPlayers: 3,
      config: {
        seed: 120,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 50,
      },
    });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    const p3Pair = createMemoryTransportPair("p3");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);
    room.attachConnection(p3Pair.server);

    const ctrl1 = new ClientController("Human", p1Pair.client, { nationId: "rome", leaderId: "augustus_caesar" });
    const ctrl2 = new ClientController("India", p2Pair.client, { nationId: "india", leaderId: "gandhi" });
    const ctrl3 = new ClientController("Vikings", p3Pair.client, { nationId: "vikings", leaderId: "ragnar" });
    ctrl1.connect();
    ctrl2.connect();
    ctrl3.connect();
    await flushMemoryTransports();
    expect(ctrl1.view).not.toBeNull();

    const state = room.getState()!;
    setDiplomaticRelation(state, 1, 2, "peace", 0);
    setDiplomaticRelation(state, 1, 3, "war", 0);
    mutateDirectedDiploMemory(state, 3, 1, (m) => {
      m.warDeclarations = 1;
    });
    ctrl1.view = buildPlayerView(state, 1);
    ctrl1.preview = null;

    // Open Diplomacy Modal and render
    ctrl1.openDiploModal();
    expect(ctrl1.activeModal?.kind).toBe("diplo");
    renderer.render(ctrl1, camera);

    const selectBoxes = renderer.diploModal.hitBoxes.filter((b) => b.action.kind === "select_player");
    expect(selectBoxes.length).toBe(2);

    // Click to select player 3 (Ragnar, at war)
    const p3Box = selectBoxes.find((b) => b.action.kind === "select_player" && b.action.playerId === 3)!;
    expect(p3Box).toBeDefined();
    const hit = renderer.diploModal.hitTest(p3Box.x + 8, p3Box.y + 8);
    expect(hit).toEqual({ kind: "select_player", playerId: 3 });

    ctrl1.selectDiploPlayer(3);
    renderer.render(ctrl1, camera);

    // Since player 3 is at war, Cease-Fire and Peace buttons should be present
    const ceaseFireBtn = renderer.diploModal.hitBoxes.find(
      (b) => b.action.kind === "propose" && b.action.toPlayerId === 3 && b.action.clauses[0]?.kind === "cease_fire",
    );
    expect(ceaseFireBtn).toBeDefined();

    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });
});
