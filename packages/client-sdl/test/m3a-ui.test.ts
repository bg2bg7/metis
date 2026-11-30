import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

describe("Phase 3A SDL3 UI (National Borders, City Specialists, Gov/Tax Modal)", () => {
  it("renders national borders, upgraded City Modal, Options toggle, and Gov/Tax Modal headlessly", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const room = new GameRoom({
      minPlayers: 1,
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
    const pair = createMemoryTransportPair("p1");
    room.attachConnection(pair.server);

    const controller = new ClientController("Human", pair.client);
    controller.connect();
    await new Promise((r) => setTimeout(r, 15));

    expect(controller.view).not.toBeNull();
    // Queue found city and commit turn so national borders & City Modal are active
    const settler = controller.view!.units.find((u) => u.type === "settlers")!;
    controller.selectedUnitId = settler.id;
    controller.issueUnitOrder("found_city");
    selectInitialResearch(controller);
    controller.toggleCommitTurn();
    await new Promise((r) => setTimeout(r, 15));

    const city = controller.view!.cities.find((c) => c.ownerId === controller.view!.self.id)!;
    expect(city).toBeDefined();

    const sdl = Sdl3Context.create("Headless M3A Test", 1024, 680, null);
    const atlas = new HexemplioAtlas(sdl, resolve(import.meta.dir, "../../../assets/hexemplio"));
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1024, 680);
    camera.centerOn(city, controller.view!.topology);

    try {
      // 1. Render map with National Borders ON
      expect(controller.options.showNationalBorders).toBe(true);
      renderer.render(controller, camera);
      expect(renderer.hudButtons.some((b) => b.id === "open_gov")).toBe(true);

      // 2. Render upgraded City Modal and verify specialist hitboxes exist
      controller.openCityModal(city.id);
      renderer.render(controller, camera);
      const specHits = renderer.cityModal.hitBoxes.filter((b) => b.action.kind === "specialist");
      expect(specHits.length).toBe(6); // +/- for Entertainer, Taxman, Scientist

      // 3. Render Gov & Tax Rate Modal and verify rate + revolution hitboxes
      controller.openGovModal();
      renderer.render(controller, camera);
      const rateHits = renderer.govModal.hitBoxes.filter((b) => b.action.kind === "rate_delta");
      expect(rateHits.length).toBe(6);
      const revHits = renderer.govModal.hitBoxes.filter((b) => b.action.kind === "revolution");
      expect(revHits.length).toBeGreaterThanOrEqual(1); // Tribal is unlocked at start

      // 4. Render Options Modal and verify National Borders toggle hitbox
      controller.openOptionsModal();
      renderer.render(controller, camera);
      expect(renderer.optionsModal.hitBoxes.some((b) => b.action.kind === "toggle_national_borders")).toBe(true);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
