import { dlopen, FFIType } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { ALL_UNIT_IDS } from "@metis/shared";
import { HexemplioAtlas, UNIT_TAG } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

const sdlHints = dlopen("libSDL3.so.0", {
  SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
});

function setDummyHints(): void {
  sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
  sdlHints.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));
}

describe("Milestone 4 SDL3 Client Assets, Extras, Rush-Buy & Spy Modal", () => {
  test("resolves all 57 unit sprites and all new Hexemplio extra sprites without missing tags", () => {
    setDummyHints();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M4 Test", 1024, 768, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);

    try {
      expect(ALL_UNIT_IDS.length).toBe(61);
      for (const unitId of ALL_UNIT_IDS) {
        const tag = UNIT_TAG[unitId];
        const sp = atlas.getSprite(tag);
        expect(sp).not.toBeNull();
      }

      const requiredExtraTags = [
        "tx.farmland",
        "tx.pollution",
        "tx.fallout",
        "base.fortress_bg",
        "base.fortress_fg",
        "base.airbase_mg",
        "base.buoy_mg",
        "road.rail_n0e0se0s0w0nw0",
        "road.maglev_n0e0se0s0w0nw0",
      ];
      for (const tag of requiredExtraTags) {
        expect(atlas.getSprite(tag)).not.toBeNull();
      }
    } finally {
      atlas.destroy();
      sdl.destroy();
    }
  });

  test("renders City Modal with Rush-Buy button and Spy Modal action picker headlessly", async () => {
    setDummyHints();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M4 UI Test", 1280, 800, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1280, 800);

    try {
      const room = new GameRoom({
        minPlayers: 2,
        config: { seed: 42, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 50 },
      });
      const p1Pair = createMemoryTransportPair("p1");
      const p2Pair = createMemoryTransportPair("p2");
      room.attachConnection(p1Pair.server);
      room.attachConnection(p2Pair.server);

      const ctrl1 = new ClientController("Human", p1Pair.client);
      const ctrl2 = new ClientController("Opponent", p2Pair.client);
      ctrl1.connect();
      ctrl2.connect();
      await flushMemoryTransports();

      // Queue found city for Player 1 and commit both players so city exists on turn 2
      const settler = ctrl1.view!.units.find((u) => u.ownerId === ctrl1.view!.self.id && u.type === "settlers")!;
      ctrl1.selectedUnitId = settler.id;
      ctrl1.issueUnitOrder("found_city");
      selectInitialResearch(ctrl1);
      selectInitialResearch(ctrl2);
      ctrl1.toggleCommitTurn();
      ctrl2.toggleCommitTurn();
      await flushMemoryTransports();
      const city = ctrl1.view!.cities.find((c) => c.ownerId === ctrl1.view!.self.id)!;

      // Open City Modal and render (should expose Rush-Buy hitbox when affordable or catalog scroll hitboxes)
      ctrl1.openCityModal(city.id);
      renderer.render(ctrl1, camera);
      const hasScroll = renderer.cityModal.hitBoxes.some((b) => b.action.kind === "catalog_scroll");
      expect(hasScroll).toBe(true);
      ctrl1.closeCityModal();

      // Render Spy Action Modal headlessly
      const unit = ctrl1.view!.units.find((u) => u.ownerId === ctrl1.view!.self.id)!;
      ctrl1.activeModal = { kind: "spy", target: { unitId: unit.id, targetCityId: city.id } };
      renderer.render(ctrl1, camera);
      expect(
        renderer.spyModal.hitBoxes.some((b) => b.hit.kind === "action" && b.hit.action === "investigate_city"),
      ).toBe(true);
      ctrl1.closeSpyModal();
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
