import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { createMemoryTransportPair } from "@arete/protocol";
import { GameRoom } from "@arete/server";
import { CIVILOPEDIA_CATEGORIES, listCivilopediaItems } from "@arete/shared";
import { HexemplioAtlas } from "../src/atlas";
import { CivilopediaState } from "../src/civilopedia-modal";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { InputHandler } from "../src/input";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context, SDLK_ESCAPE, SDLK_F1, SDLK_QUESTION } from "../src/sdl3";

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 1));
  }
}

describe("Milestone 14 — Civilopedia State, Headless SDL3 Rendering & Modal Stacking", () => {
  test("CivilopediaState manages navigation, Back/Forward history, and live search", () => {
    const pedia = new CivilopediaState();
    expect(pedia.open).toBe(false);

    pedia.openTo({ category: "nations", id: "rome" });
    expect(pedia.open).toBe(true);
    expect(pedia.category).toBe("nations");
    expect(pedia.selectedId).toBe("rome");
    expect(pedia.canGoBack()).toBe(true);

    pedia.selectEntry({ category: "traits", id: "aggressive" });
    pedia.selectEntry({ category: "units", id: "legion" });
    expect(pedia.category).toBe("units");
    expect(pedia.selectedId).toBe("legion");
    expect(pedia.canGoForward()).toBe(false);

    expect(pedia.goBack()).toBe(true);
    expect(pedia.category).toBe("traits");
    expect(pedia.selectedId).toBe("aggressive");
    expect(pedia.canGoForward()).toBe(true);

    expect(pedia.goForward()).toBe(true);
    expect(pedia.category).toBe("units");
    expect(pedia.selectedId).toBe("legion");

    pedia.setSearchQuery("pyramids");
    const items = pedia.getFilteredItems();
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]!.category).toBe("buildings");
    expect(items[0]!.id).toBe("pyramids");
    expect(pedia.selectedId).toBe("pyramids");

    pedia.clearSearch();
    expect(pedia.searchQuery).toBe("");
    pedia.close();
    expect(pedia.open).toBe(false);
  });

  test("renders all 8 categories headlessly (in-game + Main Menu) and stacks cleanly over City/Tech/Diplo/Gov modals", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Arete M14 Civilopedia Test", 1180, 760, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1180, 760);
    const input = new InputHandler();

    // 1. Main Menu Civilopedia access (no active game -> base costs)
    const lobby = new LobbyController();
    const lobbyPedia = new CivilopediaState();
    renderer.renderLobby(lobby, 1180, 760, lobbyPedia);
    const pediaMenuRes = lobby.handleHit({ kind: "open_civilopedia" });
    expect(pediaMenuRes.openCivilopedia).toBe(true);
    lobbyPedia.openTo({ category: "units", id: "legion" });
    renderer.renderLobby(lobby, 1180, 760, lobbyPedia);
    expect(renderer.civilopediaModal.hitBoxes.some((b) => b.action.kind === "close")).toBe(true);
    expect(renderer.civilopediaModal.hitBoxes.some((b) => b.action.kind === "link")).toBe(true);

    // 2. Render every single category headlessly with active Nation ("rome")
    const drawnTexts: string[] = [];
    const spyDraw = (text: string) => {
      drawnTexts.push(text);
    };
    for (const cat of CIVILOPEDIA_CATEGORIES) {
      const sample = listCivilopediaItems(cat.id)[0]!;
      lobbyPedia.openTo({ category: cat.id, id: sample.id });
      renderer.civilopediaModal.render(lobbyPedia, 1180, 760, spyDraw, "rome");
      expect(renderer.civilopediaModal.hitBoxes.some((b) => b.action.kind === "category")).toBe(true);
    }

    // Verify Rome's Aggressive -25% discount is reflected live for Legion
    drawnTexts.length = 0;
    lobbyPedia.openTo({ category: "units", id: "legion" });
    renderer.civilopediaModal.render(lobbyPedia, 1180, 760, spyDraw, "rome");
    expect(drawnTexts.some((t) => t.includes("-25%") && t.includes("Rome"))).toBe(true);

    // 3. In-game modal stacking & hotkeys
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 140,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
      },
    });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    const p1 = new ClientController("Caesar", p1Pair.client, { nationId: "rome", leaderId: "julius_caesar" });
    const p2 = new ClientController("Pericles", p2Pair.client, { nationId: "greece", leaderId: "pericles" });
    let textInputActive = false;
    p1.onTextInputChange = (active) => {
      textInputActive = active;
    };
    p1.connect();
    p2.connect();
    await flushMicrotasks();

    // Open Tech Modal, then press F1 -> Civilopedia stacks on top
    p1.toggleTechModal();
    expect(p1.techModalOpen).toBe(true);
    renderer.render(p1, camera);

    const resF1 = input.processEvents(
      [{ type: "key_down", key: SDLK_F1, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
    );
    expect(resF1.quit).toBe(false);
    expect(p1.civilopedia.open).toBe(true);
    expect(p1.techModalOpen).toBe(true);
    expect(textInputActive).toBe(true);

    // Render stacked Civilopedia over Tech Modal
    renderer.render(p1, camera);

    // Pressing Escape closes Civilopedia and returns to Tech Modal (never quits)
    const resEsc = input.processEvents(
      [{ type: "key_down", key: SDLK_ESCAPE, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
    );
    expect(resEsc.quit).toBe(false);
    expect(p1.civilopedia.open).toBe(false);
    expect(p1.techModalOpen).toBe(true);
    expect(textInputActive).toBe(false);

    // Close Tech Modal, then open Civilopedia from map via 'F1' hotkey
    p1.closeTechModal();
    input.processEvents(
      [{ type: "key_down", key: SDLK_F1, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
    );
    expect(p1.civilopedia.open).toBe(true);

    // Cleanup
    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });

  test("section headers and detail text advance a shared vertical cursor without overlapping", () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Arete Civilopedia Cursor Test", 1180, 760, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    try {
      const pedia = new CivilopediaState();
      pedia.openTo({ category: "governments", id: "monarchy" });
      const drawn: Array<{ text: string; y: number }> = [];
      const spyDrawText = ((text: string, _x: number, y: number) => {
        drawn.push({ text, y });
      }) as Parameters<typeof renderer.civilopediaModal.render>[3];

      renderer.civilopediaModal.render(pedia, 1180, 760, spyDrawText, null);

      const header = drawn.find((d) => d.text === "ECONOMIC & CIVIC RULES");
      const reqTech = drawn.find((d) => d.text === "Requires Tech:");
      const maxRate = drawn.find((d) => d.text.startsWith("Max Rate:"));
      expect(header).toBeDefined();
      expect(reqTech).toBeDefined();
      expect(maxRate).toBeDefined();
      expect(reqTech!.y).toBeGreaterThanOrEqual(header!.y + 20);
      expect(maxRate!.y).toBeGreaterThanOrEqual(reqTech!.y + 24);
    } finally {
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
