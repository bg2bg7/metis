import type { ClientController } from "./client-state";
import { type Camera, worldToHex } from "./hex-projection";
import { matchKeybind } from "./keybinds";
import type { InputUiContext } from "./modal-host";
import { BOTTOM_BAR_H, TOP_BAR_H } from "./renderer";
import {
  SDLK_DOWN,
  SDLK_ESCAPE,
  SDLK_F1,
  SDLK_F11,
  SDLK_LCTRL,
  SDLK_LEFT,
  SDLK_LSHIFT,
  SDLK_RCTRL,
  SDLK_RIGHT,
  SDLK_RSHIFT,
  SDLK_SPACE,
  SDLK_UP,
  type SdlEvent,
} from "./sdl3";

const PAN_KEYS = new Set<number>([SDLK_LEFT, SDLK_RIGHT, SDLK_UP, SDLK_DOWN]);

export class InputHandler {
  private readonly pressedKeys = new Set<number>();
  private dragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private minimapDragging = false;
  private wasModalOpen = false;

  /** Clears held keys and drag flags (called on modal open or window focus loss). */
  resetInputState(ui?: InputUiContext): void {
    this.pressedKeys.clear();
    this.dragging = false;
    this.dragMoved = false;
    this.minimapDragging = false;
    if (ui) {
      for (const host of ui.modalHosts.values()) {
        host.resetTransientState?.();
      }
    }
  }

  /** True while any arrow pan key is currently held (used by the dirty-frame loop). */
  hasActivePanKeys(): boolean {
    for (const k of PAN_KEYS) {
      if (this.pressedKeys.has(k)) return true;
    }
    return false;
  }

  processEvents(
    events: readonly SdlEvent[],
    controller: ClientController,
    camera: Camera,
    ui: InputUiContext,
  ): { readonly quit: boolean; readonly dirty: boolean } {
    const view = controller.view;
    const uiScale = Math.max(0.75, Math.min(2.0, controller.options.uiScale ?? 1.0));
    const pixelDensity = Math.max(1.0, ui.pixelDensity ?? 1.0);
    let dirty = events.length > 0;

    const scaleEventForUi = (ev: SdlEvent): SdlEvent => {
      if (uiScale === 1.0) return ev;
      switch (ev.type) {
        case "mouse_down":
        case "mouse_up":
          return { ...ev, x: ev.x / uiScale, y: ev.y / uiScale };
        case "mouse_motion":
          return {
            ...ev,
            x: ev.x / uiScale,
            y: ev.y / uiScale,
            dx: ev.dx / uiScale,
            dy: ev.dy / uiScale,
          };
        case "mouse_wheel":
          return { ...ev, mouseX: ev.mouseX / uiScale, mouseY: ev.mouseY / uiScale };
        default:
          return ev;
      }
    };

    const syncModalTransition = () => {
      const modalOpen = controller.hasBlockingModal();
      if (modalOpen && !this.wasModalOpen) {
        // Clear pan/drag state immediately so keys held when a modal opens never stick.
        this.pressedKeys.clear();
        this.dragging = false;
        this.dragMoved = false;
        this.minimapDragging = false;
      }
      this.wasModalOpen = modalOpen;
    };

    syncModalTransition();

    for (const rawEv of events) {
      if (rawEv.type === "quit") return { quit: true, dirty: true };
      if (rawEv.type === "window_focus_lost") {
        this.resetInputState(ui);
        continue;
      }
      if (rawEv.type === "window_pixel_size_changed") {
        camera.resize(rawEv.width, rawEv.height);
        continue;
      }
      if (rawEv.type === "window_resized") {
        camera.resize(Math.round(rawEv.width * pixelDensity), Math.round(rawEv.height * pixelDensity));
        continue;
      }
      if (rawEv.type === "window_exposed" || rawEv.type === "window_display_scale_changed") {
        continue;
      }
      // Always track key_up globally so releasing a key while a modal is open never leaves it stuck.
      if (rawEv.type === "key_up") {
        this.pressedKeys.delete(rawEv.key);
      }
      // Global F11 fullscreen toggle works even while any modal is open
      if (rawEv.type === "key_down" && !rawEv.repeat && rawEv.key === SDLK_F11) {
        controller.toggleFullscreen();
        continue;
      }

      const ev = scaleEventForUi(rawEv);

      // 1. Civilopedia overlay intercepts input first (stacks on top of any open modal)
      if (controller.civilopedia.open) {
        if (ui.civilopediaModal) {
          const pRes = controller.civilopedia.processEvents([ev], ui.civilopediaModal, ui.getClipboardText);
          if (pRes.quit) return { quit: true, dirty: true };
          if (pRes.closed) controller.onTextInputChange?.(false);
        } else if (ev.type === "key_down" && !ev.repeat && (ev.key === SDLK_ESCAPE || ev.key === SDLK_F1)) {
          controller.closeCivilopedia();
        }
        syncModalTransition();
        continue;
      }

      // 2. Active mutually exclusive modal intercepts all remaining input via ModalHost
      if (controller.activeModal) {
        if (ev.type === "key_down") {
          this.pressedKeys.add(ev.key);
        }
        const host = ui.modalHosts.get(controller.activeModal.kind);
        if (host) {
          host.handleEvent(controller.activeModal, ev, {
            controller,
            camera,
            view,
            pressedKeys: this.pressedKeys,
          });
        } else if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
          controller.closeActiveModal();
        }
        syncModalTransition();
        continue;
      }

      // 3. Map & HUD input when no modal is open
      if (
        controller.turnAnimator.isActive() &&
        ((ev.type === "mouse_down" && ev.button === 1) ||
          (ev.type === "key_down" && !ev.repeat && (ev.key === SDLK_ESCAPE || ev.key === SDLK_SPACE)))
      ) {
        controller.skipTurnAnimation();
        continue;
      }

      const topBarPx = TOP_BAR_H * uiScale * pixelDensity;
      const bottomBarPx = BOTTOM_BAR_H * uiScale * pixelDensity;

      switch (ev.type) {
        case "key_down":
          this.pressedKeys.add(ev.key);
          if (!ev.repeat) {
            const ctrlDown = this.pressedKeys.has(SDLK_LCTRL) || this.pressedKeys.has(SDLK_RCTRL);
            const shiftDown = this.pressedKeys.has(SDLK_LSHIFT) || this.pressedKeys.has(SDLK_RSHIFT);
            const action = matchKeybind(ev.key, ctrlDown, shiftDown);
            switch (action) {
              case "open_civilopedia":
                controller.toggleCivilopedia();
                break;
              case "open_empire":
                controller.toggleEmpireModal("cities");
                break;
              case "open_demographics":
                controller.toggleEmpireModal("demographics");
                break;
              case "open_tech":
                controller.toggleTechModal();
                break;
              case "open_diplo":
                controller.toggleDiploModal();
                break;
              case "open_gov":
                controller.toggleGovModal();
                break;
              case "open_space":
                controller.toggleSpaceModal();
                break;
              case "open_options":
                controller.toggleOptionsModal();
                break;
              case "open_keybinds":
                controller.toggleKeybindsModal();
                break;
              case "undo_order":
                controller.undoLastOrder();
                break;
              case "redo_order":
                controller.redoLastOrder();
                break;
              case "save_game":
                controller.requestSaveGame();
                break;
              case "reset_turn":
                controller.resetTurn();
                break;
              case "regenerate_map":
                controller.requestRegenerateMap();
                break;
              case "toggle_mute":
                controller.toggleSound();
                break;
              case "toggle_fullscreen":
                controller.toggleFullscreen();
                break;
              case "toggle_event_feed":
                controller.toggleEventFeed();
                break;
              case "toggle_tile_borders":
                controller.toggleTileBorders();
                break;
              case "toggle_national_borders":
                controller.toggleNationalBorders();
                break;
              case "toggle_transparent_arrows":
                controller.toggleTransparentPlanningArrows();
                break;
              case "cancel_unit_order":
                controller.cancelSelectedUnitOrder();
                break;
              case "cancel_selection":
                // Escape ALWAYS cancels selection & clears pathing (never quits the window)
                controller.clearSelection();
                break;
              case "center_selection":
                if (controller.selectedCityId !== null) {
                  controller.openCityModal(controller.selectedCityId);
                } else if (view) {
                  const coord = controller.getSelectionCoord();
                  if (coord) camera.centerOn(coord, view.topology);
                }
                break;
              case "next_unit": {
                const next = controller.cycleIdleUnit(1);
                if (next && view) camera.centerOn(next, view.topology);
                break;
              }
              case "prev_unit": {
                const prev = controller.cycleIdleUnit(-1);
                if (prev && view) camera.centerOn(prev, view.topology);
                break;
              }
              case "next_unit_all": {
                const next = controller.cycleAnyUnit(1);
                if (next && view) camera.centerOn(next, view.topology);
                break;
              }
              case "prev_unit_all": {
                const prev = controller.cycleAnyUnit(-1);
                if (prev && view) camera.centerOn(prev, view.topology);
                break;
              }
              case "skip_unit": {
                controller.issueUnitOrder("skip");
                const next = controller.getSelectedUnit();
                if (next && view) camera.centerOn(next, view.topology);
                break;
              }
              case "found_city":
                controller.issueUnitOrder("found_city");
                break;
              case "fortify":
                controller.issueUnitOrder("fortify");
                break;
              case "toggle_auto":
                controller.toggleUnitAutomation();
                break;
              case "auto_connect":
                controller.toggleAutoConnect();
                break;
              case "disband_unit":
                controller.disbandSelectedUnit();
                break;
              case "set_home_city":
                controller.setSelectedUnitHomeCity();
                break;
              case "irrigate":
                controller.issueUnitOrder("irrigate");
                break;
              case "mine":
                controller.issueUnitOrder("mine");
                break;
              case "road":
                controller.issueUnitOrder("road");
                break;
              case "fortress":
                controller.issueUnitOrder("fortress");
                break;
              case "airbase":
                controller.issueUnitOrder("airbase");
                break;
              case "transform":
                controller.issueUnitOrder("transform");
                break;
              case "upgrade_unit":
                controller.upgradeSelectedUnit();
                break;
              case "load_unload":
                controller.loadOrUnloadSelectedUnit();
                break;
              case "paradrop_mode":
                controller.toggleParadropMode();
                break;
              case "special_action":
                if (!controller.openSpyModal()) {
                  controller.establishAdjacentAction();
                }
                break;
              case "end_turn":
                controller.endTurn();
                break;
              case null:
                break;
            }
          }
          break;

        case "key_up":
          break;

        case "mouse_wheel":
          if (ui.eventFeed && controller.eventFeedExpanded && ui.eventFeed.isInside(ev.mouseX, ev.mouseY)) {
            controller.scrollEventFeed(ev.y > 0 ? -1 : 1);
          } else if (view && rawEv.type === "mouse_wheel") {
            const factor = rawEv.y > 0 ? 1.15 : 1 / 1.15;
            camera.zoomAt(factor, rawEv.mouseX * pixelDensity, rawEv.mouseY * pixelDensity, view.topology);
          }
          break;

        case "mouse_down":
          if (ev.button === 1 || ev.button === 2) {
            if (ev.button === 1) {
              // Event Feed overlay
              if (ui.eventFeed) {
                const feedHit = ui.eventFeed.hitTest(ev.x, ev.y);
                if (feedHit) {
                  if (feedHit.kind === "toggle") controller.toggleEventFeed();
                  else if (feedHit.kind === "expand") controller.openEventLogModal();
                  else if (feedHit.kind === "center" && view) camera.centerOn(feedHit.coord, view.topology);
                  break;
                }
              }

              // Minimap overlay (left-click/drag pans camera; [C] recenters minimap on camera)
              if (ui.minimap && controller.options.showMinimap && view) {
                const mmHit = ui.minimap.hitTest(ev.x, ev.y, view.topology);
                if (mmHit) {
                  if (mmHit.kind === "hide") {
                    controller.toggleMinimap();
                  } else if (mmHit.kind === "recenter") {
                    ui.minimap.recenterOnCamera(camera, view.topology);
                  } else {
                    camera.centerOn(mmHit.hex, view.topology);
                    this.minimapDragging = true;
                  }
                  break;
                }
                if (ui.minimap.isInside(ev.x, ev.y)) break;
              }

              // Unit Stack Selector panel
              if (ui.stackPanel) {
                const stHit = ui.stackPanel.hitTest(ev.x, ev.y);
                if (stHit) {
                  controller.selectUnitById(stHit.unitId);
                  break;
                }
                if (ui.stackPanel.isInside(ev.x, ev.y)) break;
              }

              const hit = ui.hudButtons.find(
                (b) => ev.x >= b.x && ev.x <= b.x + b.w && ev.y >= b.y && ev.y <= b.y + b.h,
              );
              if (hit) {
                if (hit.id === "end_turn") controller.toggleCommitTurn();
                else if (hit.id === "reset_turn") controller.resetTurn();
                else if (hit.id === "undo_order") controller.undoLastOrder();
                else if (hit.id === "redo_order") controller.redoLastOrder();
                else if (hit.id === "cycle_idle_unit") {
                  const u = controller.cycleIdleUnit(1);
                  if (u && view) camera.centerOn(u, view.topology);
                } else if (hit.id === "open_unassigned_city") {
                  const first = controller.getManualCitiesWithUnassignedCitizens()[0];
                  if (first) {
                    if (view) camera.centerOn(first, view.topology);
                    controller.openCityModal(first.id);
                  }
                } else if (hit.id === "open_tech") controller.toggleTechModal();
                else if (hit.id === "open_gov") controller.toggleGovModal();
                else if (hit.id === "open_diplo") controller.toggleDiploModal();
                else if (hit.id === "open_space") controller.toggleSpaceModal();
                else if (hit.id === "open_empire") controller.toggleEmpireModal("cities");
                else if (hit.id === "open_civilopedia") controller.toggleCivilopedia();
                else if (hit.id === "toggle_sound") controller.toggleSound();
                else if (hit.id === "options") controller.toggleOptionsModal();
                else if (hit.id === "toggle_auto") controller.toggleUnitAutomation();
                else if (hit.id === "open_city" && controller.selectedCityId !== null) {
                  controller.openCityModal(controller.selectedCityId);
                } else if (hit.id === "reconnect_now") {
                  controller.onManualReconnect?.();
                } else if (hit.id === "return_main_menu") {
                  controller.onReturnToMainMenu?.();
                } else if (hit.id === "spectator_next_pov" && view) {
                  const povOrder: Array<number | "observer"> = ["observer", ...view.players.map((p) => p.id)];
                  const curIdx = povOrder.indexOf(controller.spectatorPov);
                  const nextPov = povOrder[(curIdx + 1) % povOrder.length] ?? "observer";
                  controller.setSpectatorPov(nextPov, controller.spectatorCombinedFog);
                } else if (hit.id === "spectator_toggle_fog") {
                  controller.setSpectatorPov(controller.spectatorPov, !controller.spectatorCombinedFog);
                }
                break;
              }
            }
            if (rawEv.type === "mouse_down") {
              this.dragging = true;
              this.dragMoved = false;
              this.dragStartX = rawEv.x * pixelDensity;
              this.dragStartY = rawEv.y * pixelDensity;
            }
          } else if (ev.button === 3 && view && rawEv.type === "mouse_down") {
            // Right-click on minimap: recenter minimap on clicked hex (or reset if clicking [C])
            if (ui.minimap && controller.options.showMinimap && ui.minimap.isInside(ev.x, ev.y)) {
              const mmHit = ui.minimap.hitTest(ev.x, ev.y, view.topology);
              if (mmHit?.kind === "map") {
                ui.minimap.recenterOn(mmHit.hex, view.topology);
              } else if (mmHit?.kind === "recenter") {
                ui.minimap.resetCenter();
              }
              break;
            }
            const mapX = rawEv.x * pixelDensity;
            const mapY = rawEv.y * pixelDensity;
            if (mapY > topBarPx && mapY < camera.viewportH - bottomBarPx) {
              const wpt = camera.screenToWorld(mapX, mapY);
              const hex = worldToHex(wpt.x, wpt.y, view.topology);
              if (hex) controller.rightClickHex(hex);
            }
          }
          break;

        case "mouse_motion":
          if (this.minimapDragging && ui.minimap && view) {
            const mmHit = ui.minimap.hitTest(ev.x, ev.y, view.topology);
            if (mmHit?.kind === "map") {
              camera.centerOn(mmHit.hex, view.topology);
            }
          } else if (this.dragging && view && rawEv.type === "mouse_motion") {
            const mapX = rawEv.x * pixelDensity;
            const mapY = rawEv.y * pixelDensity;
            const dist = Math.hypot(mapX - this.dragStartX, mapY - this.dragStartY);
            if (dist > 5 * pixelDensity) this.dragMoved = true;
            camera.pan(rawEv.dx * pixelDensity, rawEv.dy * pixelDensity, view.topology);
          } else if (
            view &&
            rawEv.type === "mouse_motion" &&
            rawEv.y * pixelDensity > topBarPx &&
            rawEv.y * pixelDensity < camera.viewportH - bottomBarPx
          ) {
            const wpt = camera.screenToWorld(rawEv.x * pixelDensity, rawEv.y * pixelDensity);
            controller.setHoveredHex(worldToHex(wpt.x, wpt.y, view.topology));
          } else {
            controller.setHoveredHex(null);
          }
          break;

        case "mouse_up":
          if (ev.button === 1) {
            if (this.minimapDragging) {
              this.minimapDragging = false;
              break;
            }
            const mapX = rawEv.type === "mouse_up" ? rawEv.x * pixelDensity : 0;
            const mapY = rawEv.type === "mouse_up" ? rawEv.y * pixelDensity : 0;
            if (
              this.dragging &&
              !this.dragMoved &&
              view &&
              rawEv.type === "mouse_up" &&
              mapY > topBarPx &&
              mapY < camera.viewportH - bottomBarPx
            ) {
              const wpt = camera.screenToWorld(mapX, mapY);
              const hex = worldToHex(wpt.x, wpt.y, view.topology);
              if (hex) controller.selectHex(hex);
            }
            this.dragging = false;
          } else if (ev.button === 2) {
            this.dragging = false;
          }
          break;
      }

      syncModalTransition();
    }

    if (view && !controller.hasBlockingModal()) {
      const panSpeed = 14 * pixelDensity;
      let dx = 0;
      let dy = 0;
      if (this.pressedKeys.has(SDLK_LEFT)) dx += panSpeed;
      if (this.pressedKeys.has(SDLK_RIGHT)) dx -= panSpeed;
      if (this.pressedKeys.has(SDLK_UP)) dy += panSpeed;
      if (this.pressedKeys.has(SDLK_DOWN)) dy -= panSpeed;
      if (dx !== 0 || dy !== 0) {
        camera.pan(dx, dy, view.topology);
        dirty = true;
      }
    }

    return { quit: false, dirty };
  }
}
