import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { setDiplomaticRelation } from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas, UNIT_TAG } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

describe("Phase 3B SDL3 UI (Diplomacy Modal & Caravan/Freight Sprites)", () => {
  it("loads Caravan/Freight sprites and renders the Diplomacy Modal with contacted nations & treaty hitboxes", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const room = new GameRoom({
      minPlayers: 2,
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
    const p1 = createMemoryTransportPair("p1");
    const p2 = createMemoryTransportPair("p2");
    room.attachConnection(p1.server);
    room.attachConnection(p2.server);

    const c1 = new ClientController("Rome", p1.client);
    const c2 = new ClientController("Carthage", p2.client);
    c1.connect();
    c2.connect();
    await new Promise((r) => setTimeout(r, 20));

    // Establish first contact & queue a treaty proposal, then commit both players so P2 receives it on turn 2
    const state = room.getState()!;
    setDiplomaticRelation(state, 1, 2, "war", 0);
    c1.proposeTreaty(2, [{ kind: "cease_fire" }]);
    selectInitialResearch(c1);
    selectInitialResearch(c2);
    c1.toggleCommitTurn();
    c2.toggleCommitTurn();
    await new Promise((r) => setTimeout(r, 20));

    const sdl = Sdl3Context.create("Headless M3B Test", 1024, 680, null);
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);

    try {
      // Verify Caravan & Freight sprites resolve from Amplio2 atlas
      expect(atlas.getSprite(UNIT_TAG.caravan)).not.toBeNull();
      expect(atlas.getSprite(UNIT_TAG.freight)).not.toBeNull();

      // Render main HUD and verify Diplo [P] button
      renderer.render(c1, camera);
      expect(renderer.hudButtons.some((b) => b.id === "open_diplo")).toBe(true);

      // Render Diplomacy Modal for P2 (incoming treaty -> Accept/Reject hitboxes)
      c2.openDiploModal();
      renderer.render(c2, camera);
      const acceptHits = renderer.diploModal.hitBoxes.filter((b) => b.action.kind === "respond" && b.action.accept);
      const rejectHits = renderer.diploModal.hitBoxes.filter((b) => b.action.kind === "respond" && !b.action.accept);
      const proposeHits = renderer.diploModal.hitBoxes.filter((b) => b.action.kind === "propose");
      expect(acceptHits.length).toBe(1);
      expect(rejectHits.length).toBe(1);
      expect(proposeHits.length).toBeGreaterThanOrEqual(2);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
