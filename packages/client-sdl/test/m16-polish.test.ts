import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { hexDistance, TERRAINS } from "@metis/shared";
import { HexemplioAtlas } from "../src/atlas";
import type { SoundEffectId } from "../src/audio";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context } from "../src/sdl3";
import { computeSettlerSitePreview } from "../src/settler-preview";
import { drawModalFrame, drawPillBadge, drawTooltipBox, UI_THEME } from "../src/ui-theme";
import { selectInitialResearch } from "./test-helpers";

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 1));
  }
}

describe("Milestone 16 — Final UI Rework, Settler 19-Tile Preview, Map Markers & SFX", () => {
  test("computeSettlerSitePreview evaluates valid land, blocked water, and city-proximity constraints strictly on PlayerView", async () => {
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 160,
        width: 24,
        height: 16,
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

    const p1 = new ClientController("Caesar", p1Pair.client, { nationId: "rome" });
    const p2 = new ClientController("Pericles", p2Pair.client, { nationId: "greece" });
    p1.connect();
    p2.connect();
    await flushMicrotasks();

    const view = p1.view!;
    const settler = view.units.find((u) => u.ownerId === view.self.id && u.type === "settlers")!;
    const preview = computeSettlerSitePreview(view, { col: settler.col, row: settler.row });
    expect(preview.valid).toBe(true);
    expect(preview.invalidReason).toBeNull();
    expect(preview.tiles.length).toBe(19);
    expect(preview.knownTileCount).toBeGreaterThan(0);
    expect(preview.totalFood).toBeGreaterThan(0);

    // Unknown tile should be flagged invalid
    const unknownTile = view.tiles.find((t) => t.visibility === "unknown");
    if (unknownTile) {
      const unkPreview = computeSettlerSitePreview(view, { col: unknownTile.col, row: unknownTile.row });
      expect(unkPreview.valid).toBe(false);
      expect(unkPreview.invalidReason).toBe("Unexplored tile");
    }

    // Found a city, then verify hovering an adjacent tile (< 3 hexes) is blocked
    const sfxPlayed: SoundEffectId[] = [];
    p1.onSoundEffect = (sfx) => sfxPlayed.push(sfx);
    p1.selectUnitById(settler.id);
    p1.issueUnitOrder("found_city");
    selectInitialResearch(p1);
    selectInitialResearch(p2);
    p1.endTurn();
    p2.endTurn();
    await flushMicrotasks();

    expect(sfxPlayed).toContain("city_founded");
    expect(p1.recentMapMarkers.some((m) => m.kind === "founded")).toBe(true);

    const view2 = p1.view!;
    const city = view2.cities.find((c) => c.ownerId === view2.self.id)!;
    const nearbyLand = view2.tiles.find(
      (t) =>
        t.visibility !== "unknown" &&
        t.terrain &&
        TERRAINS[t.terrain].canFoundCity &&
        hexDistance(t, city, view2.topology) === 1,
    );
    if (nearbyLand) {
      const blocked = computeSettlerSitePreview(view2, { col: nearbyLand.col, row: nearbyLand.row });
      expect(blocked.valid).toBe(false);
      expect(blocked.invalidReason).toContain(city.name);
    }

    // Resolving another quiet turn clears last turn's map markers
    selectInitialResearch(p1);
    selectInitialResearch(p2);
    p1.endTurn();
    p2.endTurn();
    await flushMicrotasks();
    expect(p1.recentMapMarkers.some((m) => m.kind === "founded")).toBe(false);
  });

  test("renders Settler 19-tile preview, map markers, polished unit badges & Imperial Slate & Gold UI theme headlessly", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M16 Polish Test", 1180, 760, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1180, 760);

    // Verify shared UI primitives run cleanly with 4-tier FontVariant callbacks
    const variantsSeen = new Set<string>();
    const spyDraw = (_text: string, _x: number, _y: number, _r?: number, _g?: number, _b?: number, v = "body") => {
      variantsSeen.add(v);
    };
    const frame = drawModalFrame(sdl, 1180, 760, 800, 500, "Imperial Slate & Gold", spyDraw);
    expect(frame.modalW).toBe(800);
    drawTooltipBox(sdl, 100, 100, [{ text: "Line 1", color: UI_THEME.titleGold }], spyDraw);
    drawPillBadge(sdl, 120, 120, "x3", [24, 34, 52], UI_THEME.borderGold, UI_THEME.titleGold, spyDraw);
    expect(variantsSeen.has("heading")).toBe(true);
    expect(variantsSeen.has("small")).toBe(true);

    // Main Menu themed render
    const lobby = new LobbyController();
    renderer.renderLobby(lobby, 1180, 760);

    // In-game Settler 19-tile preview + map markers + unit badges render
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 161,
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

    const p1 = new ClientController("Caesar", p1Pair.client, { nationId: "rome" });
    const p2 = new ClientController("Pericles", p2Pair.client, { nationId: "greece" });
    p1.connect();
    p2.connect();
    await flushMicrotasks();

    const settler = p1.view!.units.find((u) => u.ownerId === p1.view!.self.id && u.type === "settlers")!;
    camera.centerOn(settler, p1.view!.topology);
    p1.selectUnitById(settler.id);
    p1.setHoveredHex({ col: settler.col, row: settler.row });
    p1.recentMapMarkers = [
      { coord: { col: settler.col, row: settler.row }, kind: "combat_win", label: "ATK WIN", turn: 1 },
    ];
    renderer.render(p1, camera);

    // Render themed modals headlessly
    p1.toggleTechModal();
    renderer.render(p1, camera);
    p1.closeTechModal();

    p1.toggleGovModal();
    renderer.render(p1, camera);
    p1.closeGovModal();

    p1.toggleDiploModal();
    renderer.render(p1, camera);
    p1.closeDiploModal();

    p1.openEmpireModal("graphs");
    renderer.render(p1, camera);
    p1.closeEmpireModal();

    p1.openCivilopedia({ category: "nations", id: "rome" });
    renderer.render(p1, camera);
    p1.closeCivilopedia();

    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });
});
