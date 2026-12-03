import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  Camera,
  ClientController,
  FocusNavState,
  LobbyController,
  LobbyRenderer,
  OptionsModalRenderer,
  TURN_ANIM_MOVE_MS,
  TURN_ANIM_TOTAL_MS,
  TurnResolutionAnimator,
} from "../src";
import { HexemplioAtlas } from "../src/atlas";
import { CivilopediaModalRenderer, CivilopediaState } from "../src/civilopedia-modal";
import { DiploModalRenderer } from "../src/diplo-modal";
import { fontPath, resourceRoot } from "../src/platform";
import { ClientRenderer } from "../src/renderer";
import { SDLK_LCTRL, SDLK_TAB, SDLK_V, Sdl3Context, setSdlHint } from "../src/sdl3";
import type { DrawTextFn } from "../src/ui-theme";

function createHeadlessSdl(w = 1280, h = 720): Sdl3Context {
  setSdlHint("SDL_VIDEO_DRIVER", "dummy");
  setSdlHint("SDL_RENDER_DRIVER", "software");
  return Sdl3Context.create("Metis v0.6 Test", w, h, fontPath());
}

async function createTwoPlayerController() {
  const room = new GameRoom({
    minPlayers: 2,
    config: {
      seed: 42,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 100,
      barbarians: false,
    },
  });
  const p1Pair = createMemoryTransportPair("p1");
  const p2Pair = createMemoryTransportPair("p2");
  room.attachConnection(p1Pair.server);
  room.attachConnection(p2Pair.server);

  const c1 = new ClientController("Human", p1Pair.client);
  const c2 = new ClientController("Rival", p2Pair.client);
  c1.connect();
  c2.connect();
  await flushMemoryTransports();
  return { room, c1, c2, p1Pair, p2Pair };
}

describe("v0.6-alpha Diplomacy Modal, Turn Animations & UX Ergonomics", () => {
  test("ClientController undo/redo, [F4] diplo hint, and high-priority status preservation across turn_started", async () => {
    const { c1, p1Pair } = await createTwoPlayerController();
    expect(c1.view).not.toBeNull();

    // Undo / Redo flow
    expect(c1.canUndo()).toBe(false);
    expect(c1.canRedo()).toBe(false);
    c1.proposeTreaty(2, [{ kind: "open_borders" }]);
    expect(c1.canUndo()).toBe(true);
    expect(c1.draft.toTurnOrders().diplomacy?.proposeTreaties?.length).toBe(1);

    c1.undoLastOrder();
    expect(c1.canUndo()).toBe(false);
    expect(c1.canRedo()).toBe(true);
    expect(c1.draft.toTurnOrders().diplomacy?.proposeTreaties).toBeUndefined();

    c1.redoLastOrder();
    expect(c1.canUndo()).toBe(true);
    expect(c1.canRedo()).toBe(false);
    expect(c1.draft.toTurnOrders().diplomacy?.proposeTreaties?.length).toBe(1);

    // High-priority first_contact must NOT be clobbered by trailing turn_started and must use [F4]
    p1Pair.server.send({
      type: "state_update",
      view: c1.view!,
      events: [
        { type: "first_contact", playerA: 1, playerB: 2 },
        { type: "turn_started", turn: 2 },
      ],
    });
    await flushMemoryTransports();
    expect(c1.statusMessage).toContain("[F4]");
    expect(c1.statusMessage).not.toContain("[P]");
    expect(c1.statusMessage).toContain("First contact");
  });

  test("TurnResolutionAnimator interpolates movement, enters combat phase, and skips cleanly", async () => {
    const { c1 } = await createTwoPlayerController();
    const view = c1.view!;
    const ownUnit = view.units.find((u) => u.ownerId === view.self.id)!;
    const fromCoord = { col: Math.max(0, ownUnit.col - 1), row: ownUnit.row };
    const toCoord = { col: ownUnit.col, row: ownUnit.row };

    const animator = new TurnResolutionAnimator();
    const started = animator.start(
      [
        { type: "unit_moved", unitId: ownUnit.id, from: fromCoord, to: toCoord },
        {
          type: "combat_resolved",
          attackerId: ownUnit.id,
          defenderId: 999,
          attackerWon: true,
          attackerHpLeft: 8,
          defenderHpLeft: 0,
          coord: toCoord,
        },
      ],
      view,
      1000,
    );
    expect(started).toBe(true);
    expect(animator.isActive()).toBe(true);

    // Mid-movement glide (Phase 1)
    expect(animator.update(1000 + TURN_ANIM_MOVE_MS / 2)).toBe(true);
    expect(animator.getAnimatedUnitWorldPos(ownUnit.id)).not.toBeNull();
    expect(animator.getActiveCombatOverlays()).toBeNull();

    // Combat flash phase (Phase 2)
    expect(animator.update(1000 + TURN_ANIM_MOVE_MS + 100)).toBe(true);
    const overlays = animator.getActiveCombatOverlays();
    expect(overlays).not.toBeNull();
    expect(overlays!.events.length).toBe(1);

    // Instant skip
    animator.skip();
    expect(animator.isActive()).toBe(false);
    expect(animator.getAnimatedUnitWorldPos(ownUnit.id)).toBeNull();

    // Completes automatically after TURN_ANIM_TOTAL_MS
    animator.start([{ type: "unit_moved", unitId: ownUnit.id, from: fromCoord, to: toCoord }], view, 2000);
    expect(animator.update(2000 + TURN_ANIM_TOTAL_MS + 50)).toBe(false);
    expect(animator.isActive()).toBe(false);
  });

  test("FocusNavState cycles forward/backward and wraps cleanly", () => {
    const nav = new FocusNavState();
    const items = [
      { x: 0, y: 0, w: 50, h: 20, action: "a" },
      { x: 0, y: 25, w: 50, h: 20, action: "b" },
      { x: 0, y: 50, w: 50, h: 20, action: "c" },
    ];
    nav.move(1, items.length);
    expect(nav.getFocused(items)?.action).toBe("a");
    nav.move(1, items.length);
    expect(nav.getFocused(items)?.action).toBe("b");
    nav.move(-1, items.length);
    expect(nav.getFocused(items)?.action).toBe("a");
    nav.move(-1, items.length);
    expect(nav.getFocused(items)?.action).toBe("c");
    nav.reset();
    expect(nav.getFocused(items)).toBeNull();
  });

  test("Headless SDL3: DiploModal composer, OptionsModal scrolling at 2.0x scale, Top-bar HUD, and Ctrl+V paste", async () => {
    const sdl = createHeadlessSdl(1280, 720);
    try {
      const { c1 } = await createTwoPlayerController();
      const view = c1.view!;

      // 1. DiploModal composer + Declare War confirmation + queued proposals
      const diploModal = new DiploModalRenderer(sdl);
      const contactedView = {
        ...view,
        diplomacy: view.diplomacy.map((d) => ({
          ...d,
          state: "peace" as const,
          tradableTechsFromSelf: ["alphabet" as const],
          tradableTechsFromOther: ["bronze_working" as const],
        })),
      };
      c1.proposeTreaty(2, [{ kind: "open_borders" }]);
      diploModal.syncPartner(2);
      diploModal.mode = "composer";
      diploModal.toggleBilateralPact("open_borders", view.self.id, 2);
      diploModal.adjustSideGold("offer", 50, view.self.id, 2, 100);
      diploModal.adjustSideGpt("demand", 5, view.self.id, 2);
      diploModal.toggleSideTech("offer", "alphabet", view.self.id, 2);
      expect(diploModal.getComposerClauses().length).toBe(4);

      const drawText: DrawTextFn = (text, x, y, r = 255, g = 255, b = 255) => {
        sdl.setDrawColor(r, g, b, 255);
        sdl.drawRect(x, y, Math.max(1, text.length * 6), 12);
      };

      diploModal.render(contactedView, 1280, 720, drawText, 2, undefined, c1.draft.toTurnOrders());
      expect(diploModal.hitBoxes.some((b) => b.action.kind === "composer_submit")).toBe(true);
      expect(diploModal.hitBoxes.some((b) => b.action.kind === "remove_queued_proposal")).toBe(true);

      // Declare War confirmation overlay isolates hitBoxes to Confirm / Cancel only
      diploModal.confirmDeclareWarTargetId = 2;
      diploModal.render(contactedView, 1280, 720, drawText, 2, undefined, c1.draft.toTurnOrders());
      expect(diploModal.hitBoxes.length).toBe(2);
      expect(diploModal.hitBoxes.some((b) => b.action.kind === "confirm_declare_war")).toBe(true);
      expect(diploModal.hitBoxes.some((b) => b.action.kind === "cancel_declare_war")).toBe(true);

      // 2. OptionsModal at high uiScale (2.0x -> 640x360 logical viewport) enables scrolling without overflow
      const optModal = new OptionsModalRenderer(sdl);
      c1.onSaveGame = () => "/tmp/save.json";
      c1.onReturnToMainMenu = () => {};
      optModal.render(c1, 640, 360, drawText);
      expect(optModal.maxScroll).toBeGreaterThan(0);
      optModal.handleWheel(-1);
      expect(optModal.scrollY).toBeGreaterThan(0);
      for (const box of optModal.hitBoxes) {
        expect(box.y + box.h).toBeLessThanOrEqual(360);
      }

      // 3. ClientRenderer HUD at 1.0x, 1.5x, and 2.0x scale exposes Undo, Redo, and clickable pills without overlap/clipping
      const atlas = new HexemplioAtlas(sdl, join(resourceRoot(), "assets", "hexemplio"));
      const renderer = new ClientRenderer(sdl, atlas);
      const cam = new Camera(1280, 720);
      for (const scale of [1.0, 1.5, 2.0]) {
        c1.setUiScale(scale);
        renderer.render(c1, cam);
        const ids = renderer.hudButtons.map((b) => b.id);
        expect(ids).toContain("undo_order");
        expect(ids).toContain("redo_order");
        expect(ids).toContain("cycle_idle_unit");
        expect(ids).toContain("open_tech");
        const uiW = Math.floor(1280 / scale);
        for (const btn of renderer.hudButtons) {
          expect(btn.x).toBeGreaterThanOrEqual(0);
          expect(btn.x + btn.w).toBeLessThanOrEqual(uiW);
        }
      }

      // 4. Ctrl+V clipboard paste & Tab focus cycling in Lobby and Civilopedia
      const lobby = new LobbyController();
      lobby.navigate("multiplayer_join");
      const lobbyRenderer = new LobbyRenderer(sdl);
      lobbyRenderer.render(lobby, 1280, 720, drawText);
      lobby.processEvents(
        [
          { type: "key_down", key: SDLK_TAB, repeat: false },
          { type: "key_down", key: SDLK_LCTRL, repeat: false },
          { type: "key_down", key: SDLK_V, repeat: false },
        ],
        lobbyRenderer,
        () => "TestPaste",
      );
      expect(lobby.focusedField).not.toBeNull();
      expect(lobby.playerName.endsWith("TestPaste") || lobby.joinUrl.endsWith("TestPaste")).toBe(true);

      const pedia = new CivilopediaState();
      pedia.openTo();
      const pediaRenderer = new CivilopediaModalRenderer(sdl, atlas);
      pedia.processEvents(
        [
          { type: "key_down", key: SDLK_LCTRL, repeat: false },
          { type: "key_down", key: SDLK_V, repeat: false },
        ],
        pediaRenderer,
        () => "Phalanx",
      );
      expect(pedia.searchQuery).toBe("Phalanx");

      renderer.destroy();
      atlas.destroy();
    } finally {
      sdl.destroy();
    }
  });
});
