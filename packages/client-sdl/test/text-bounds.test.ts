import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { buildPlayerView, createGameState, resolveTurn } from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { LobbyController } from "../src/lobby-screen";
import { ClientRenderer, TOP_BAR_H, type RenderedTextSpan } from "../src/renderer";
import { Sdl3Context, type FontVariant } from "../src/sdl3";
import { fitTextToWidth, measureText, wrapTextToWidth, type DrawTextFn } from "../src/ui-theme";

const sdlHintLib = dlopen("libSDL3.so.0", {
  SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
});

function cstr(s: string): Uint8Array {
  return Buffer.from(`${s}\0`, "utf8");
}

function findSystemFont(): string | null {
  const candidates = [
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

describe("SDL3 UI Text Measurement & Bounding-Box Integrity", () => {
  it("fits and wraps strings within exact TTF pixel widths across all font variants", () => {
    sdlHintLib.symbols.SDL_SetHint(cstr("SDL_VIDEO_DRIVER"), cstr("dummy"));
    sdlHintLib.symbols.SDL_SetHint(cstr("SDL_RENDER_DRIVER"), cstr("software"));

    const fontPath = findSystemFont();
    const sdl = Sdl3Context.create("TextBoundsUnit", 640, 480, fontPath);
    try {
      const stubDraw: DrawTextFn = Object.assign(() => {}, {
        measure: (text: string, variant: FontVariant = "body") => sdl.measureText(text, variant),
      });

      const variants: FontVariant[] = ["small", "body", "heading", "title"];
      const longStr = "WWW Combined Arms Fundamentalism — Constantinople (Size 18) [+42 Science/turn]";

      for (const variant of variants) {
        for (const maxW of [48, 96, 160, 240]) {
          const fitted = fitTextToWidth(stubDraw, longStr, maxW, variant);
          expect(fitted.length).toBeGreaterThan(0);
          expect(measureText(stubDraw, fitted, variant).w).toBeLessThanOrEqual(maxW);
        }

        const wrapped = wrapTextToWidth(stubDraw, longStr, 180, variant);
        expect(wrapped.length).toBeGreaterThan(1);
        for (const line of wrapped) {
          expect(measureText(stubDraw, line, variant).w).toBeLessThanOrEqual(180);
        }
      }
    } finally {
      sdl.destroy();
    }
  });

  it("keeps HUD buttons, top-left status, lobby, and modals within bounds at 1280x720 and 1024x680", () => {
    sdlHintLib.symbols.SDL_SetHint(cstr("SDL_VIDEO_DRIVER"), cstr("dummy"));
    sdlHintLib.symbols.SDL_SetHint(cstr("SDL_RENDER_DRIVER"), cstr("software"));

    const fontPath = findSystemFont();
    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("TextBoundsHeadless", 1280, 720, fontPath);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);

    try {
      const state = createGameState(
        { seed: 42, width: 32, height: 22, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
        [
          { id: 1, name: "Julius Caesar", isBot: false, nationId: "rome", leaderId: "julius_caesar" },
          { id: 2, name: "Queen Elizabeth", isBot: true, nationId: "england", leaderId: "elizabeth" },
        ],
      );
      // Found a city and set a long research + government name to stress HUD widths
      const p1 = state.players.get(1)!;
      p1.government = "fundamentalism";
      p1.currentResearch = "horseback_riding";
      const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
      resolveTurn(
        state,
        new Map([
          [1, { version: 1, turn: 1, units: [{ unitId: settler.id, action: { kind: "found_city" } }], cities: [] }],
          [2, { version: 1, turn: 1, units: [], cities: [] }],
        ]),
      );

      const view = buildPlayerView(state, 1);
      const pair = createMemoryTransportPair("text-bounds-test");
      const controller = new ClientController("Julius Caesar", pair.client);
      controller.playerId = 1;
      controller.view = view;
      const city = view.cities.find((c) => c.ownerId === 1)!;

      for (const [vw, vh] of [
        [1280, 720],
        [1024, 680],
      ] as const) {
        const camera = new Camera(vw, vh);
        const spans: RenderedTextSpan[] = [];
        renderer.onTextDraw = (s) => spans.push(s);

        // 1. Live HUD (with no modal)
        renderer.render(controller, camera);
        const idleCount = controller.getIdleUnitCount();
        expect(idleCount).toBeGreaterThan(0);
        expect(spans.some((s) => s.text === `Idle Units: ${idleCount}`)).toBe(true);
        const topBarBtns = renderer.hudButtons.filter((b) => b.y < TOP_BAR_H).sort((a, b) => a.x - b.x);
        expect(topBarBtns.map((b) => b.id)).toEqual([
          "open_civilopedia",
          "open_empire",
          "open_tech",
          "open_diplo",
          "open_gov",
          "open_space",
          "options",
          "toggle_sound",
          "reset_turn",
          "end_turn",
        ]);
        const leftmostBtn = topBarBtns[0]!;
        const topBarSpans = spans.filter((s) => s.y >= 0 && s.y < TOP_BAR_H);
        const topLeftSpan = topBarSpans.find((s) => s.text.startsWith("Turn "));
        expect(topLeftSpan).toBeDefined();
        // Top-left status text must never collide with the leftmost HUD button (Civilopedia [F1])
        expect(topLeftSpan!.x + topLeftSpan!.w).toBeLessThanOrEqual(leftmostBtn.x - 4);

        // Every HUD button label must fit strictly inside its button box
        for (const btn of renderer.hudButtons) {
          const btnSpans = spans.filter(
            (s) => s.x >= btn.x - 2 && s.x <= btn.x + btn.w && s.y >= btn.y - 2 && s.y <= btn.y + btn.h,
          );
          for (const s of btnSpans) {
            expect(s.x + s.w).toBeLessThanOrEqual(btn.x + btn.w + 1);
            expect(s.y + s.h).toBeLessThanOrEqual(btn.y + btn.h + 2);
          }
        }

        // 1b. When a multi-unit hex is selected, bottom-left pills must stack strictly above the Stack Panel
        const ownUnits = controller.view!.units.filter((u) => u.ownerId === controller.view!.self.id);
        const stackUnit = ownUnits.find(
          (u) => ownUnits.filter((o) => o.col === u.col && o.row === u.row).length >= 2,
        );
        if (stackUnit) {
          controller.selectedUnitId = stackUnit.id;
          spans.length = 0;
          renderer.render(controller, camera);
          const stackRect = renderer.stackPanel.getRect();
          expect(stackRect).not.toBeNull();
          const idleSpan = spans.find((s) => s.text.startsWith("Idle Units:"));
          expect(idleSpan).toBeDefined();
          expect(idleSpan!.y + idleSpan!.h).toBeLessThanOrEqual(stackRect!.y);
          controller.clearSelection();
        }

        // 2. Render every major modal and assert zero text bleeds outside viewport
        const modalChecks: Array<() => void> = [
          () => {
            controller.openCityModalId = city.id;
            renderer.render(controller, camera);
            controller.openCityModalId = null;
          },
          () => {
            controller.techModalOpen = true;
            renderer.render(controller, camera);
            controller.techModalOpen = false;
          },
          () => {
            controller.diploModalOpen = true;
            renderer.render(controller, camera);
            controller.diploModalOpen = false;
          },
          () => {
            controller.govModalOpen = true;
            renderer.render(controller, camera);
            controller.govModalOpen = false;
          },
          () => {
            controller.spaceModalOpen = true;
            renderer.render(controller, camera);
            controller.spaceModalOpen = false;
          },
          () => {
            controller.optionsModalOpen = true;
            renderer.render(controller, camera);
            controller.optionsModalOpen = false;
          },
          () => {
            controller.empireModal.open = true;
            for (const tab of ["cities", "military", "demographics", "graphs"] as const) {
              controller.empireModal.tab = tab;
              renderer.render(controller, camera);
            }
            controller.empireModal.open = false;
          },
          () => {
            controller.civilopedia.open = true;
            renderer.render(controller, camera);
            controller.civilopedia.open = false;
          },
        ];

        for (const runCheck of modalChecks) {
          spans.length = 0;
          runCheck();
          // Verify all UI text stays within horizontal viewport bounds
          for (const s of spans) {
            if (s.y < 0 || s.y > vh) continue;
            expect(s.x + s.w).toBeLessThanOrEqual(vw + 2);
          }
        }

        // 3. Lobby / Main Menu + New Game screens
        const lobby = new LobbyController();
        for (const screen of ["main_menu", "new_game", "multiplayer_host"] as const) {
          lobby.screen = screen;
          spans.length = 0;
          renderer.renderLobby(lobby, vw, vh);
          for (const s of spans) {
            expect(s.x).toBeGreaterThanOrEqual(0);
            expect(s.x + s.w).toBeLessThanOrEqual(vw + 2);
          }
        }
      }
    } finally {
      renderer.onTextDraw = null;
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    }
  });
});
