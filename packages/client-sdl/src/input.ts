import { canResearchTech } from "@metis/shared";
import type { CityModalRenderer } from "./city-modal";
import type { CivilopediaModalRenderer } from "./civilopedia-modal";
import type { ClientController } from "./client-state";
import type { DiploModalRenderer } from "./diplo-modal";
import type { EmpireModalRenderer } from "./empire-modal";
import type { EventFeedRenderer } from "./event-feed";
import type { GovModalRenderer } from "./gov-modal";
import { worldToHex, type Camera } from "./hex-projection";
import { matchKeybind } from "./keybinds";
import type { KeybindsModalRenderer } from "./keybinds-modal";
import type { MinimapRenderer } from "./minimap";
import type { OptionsModalRenderer } from "./options-modal";
import { BOTTOM_BAR_H, TOP_BAR_H, type HudButtonRect } from "./renderer";
import type { SpaceModalRenderer } from "./space-modal";
import type { SpyModalRenderer } from "./spy-modal";
import type { StackPanelRenderer } from "./stack-panel";
import type { TechModalRenderer } from "./tech-modal";
import {
  SDLK_DOWN,
  SDLK_ESCAPE,
  SDLK_F1,
  SDLK_F10,
  SDLK_F11,
  SDLK_F2,
  SDLK_F3,
  SDLK_F4,
  SDLK_F5,
  SDLK_F6,
  SDLK_F9,
  SDLK_G,
  SDLK_LCTRL,
  SDLK_LEFT,
  SDLK_LSHIFT,
  SDLK_N,
  SDLK_O,
  SDLK_QUESTION,
  SDLK_RCTRL,
  SDLK_RIGHT,
  SDLK_RSHIFT,
  SDLK_SLASH,
  SDLK_UP,
  type SdlEvent,
} from "./sdl3";

export class InputHandler {
  private readonly pressedKeys = new Set<number>();
  private dragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private techDragging = false;
  private techDragMoved = false;
  private minimapDragging = false;

  processEvents(
    events: readonly SdlEvent[],
    controller: ClientController,
    camera: Camera,
    hudButtons: readonly HudButtonRect[],
    cityModal: CityModalRenderer,
    techModal: TechModalRenderer,
    optionsModal: OptionsModalRenderer,
    govModal?: GovModalRenderer,
    diploModal?: DiploModalRenderer,
    spyModal?: SpyModalRenderer,
    spaceModal?: SpaceModalRenderer,
    minimap?: MinimapRenderer,
    eventFeed?: EventFeedRenderer,
    stackPanel?: StackPanelRenderer,
    civilopediaModal?: CivilopediaModalRenderer,
    empireModal?: EmpireModalRenderer,
    keybindsModal?: KeybindsModalRenderer,
  ): { quit: boolean } {
    const view = controller.view;
    const uiScale = Math.max(0.75, Math.min(2.0, controller.options.uiScale ?? 1.0));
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

    for (const rawEv of events) {
      if (rawEv.type === "quit") return { quit: true };
      if (rawEv.type === "window_resized") {
        camera.resize(rawEv.width, rawEv.height);
        continue;
      }
      // Global F11 fullscreen toggle works even while any modal is open
      if (rawEv.type === "key_down" && !rawEv.repeat && rawEv.key === SDLK_F11) {
        controller.toggleFullscreen();
        continue;
      }

      const ev = scaleEventForUi(rawEv);

      // Civilopedia overlay intercepts input first (stacks on top of any open modal)
      if (controller.civilopedia.open) {
        if (civilopediaModal) {
          const pRes = controller.civilopedia.processEvents([ev], civilopediaModal);
          if (pRes.quit) return { quit: true };
          if (pRes.closed) controller.onTextInputChange?.(false);
        } else if (ev.type === "key_down" && !ev.repeat && (ev.key === SDLK_ESCAPE || ev.key === SDLK_F1)) {
          controller.closeCivilopedia();
        }
        continue;
      }

      // Empire Advisors, Demographics & Graphs modal intercepts input while open
      if (controller.empireModal.open) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE) {
            controller.closeEmpireModal();
          } else if (ev.key === SDLK_F1) {
            controller.openCivilopedia();
          } else if (ev.key === SDLK_F2) {
            controller.toggleEmpireModal("cities");
          } else if (ev.key === SDLK_F9) {
            controller.toggleEmpireModal("demographics");
          }
        } else if (ev.type === "mouse_wheel" && empireModal) {
          controller.empireModal.scrollBy(-ev.y * 36, empireModal.maxScroll);
        } else if (ev.type === "mouse_down" && ev.button === 1 && empireModal) {
          const hit = empireModal.hitTest(ev.x, ev.y);
          if (hit) {
            switch (hit.kind) {
              case "close":
                controller.closeEmpireModal();
                break;
              case "tab":
                controller.empireModal.setTab(hit.tab);
                break;
              case "sort_city":
                controller.empireModal.toggleCitySort(hit.col);
                break;
              case "open_city":
                controller.closeEmpireModal();
                controller.openCityModal(hit.cityId);
                break;
              case "cycle_focus":
                controller.cycleCityGovernorFocus(hit.cityId);
                break;
              case "toggle_unit_type":
                controller.empireModal.toggleUnitTypeExpanded(hit.unitType);
                break;
              case "center_unit_id":
                if (view) {
                  const u = view.units.find((unit) => unit.id === hit.unitId && unit.ownerId === view.self.id);
                  if (u) {
                    controller.closeEmpireModal();
                    controller.selectUnitById(u.id);
                    camera.centerOn(u, view.topology);
                  }
                }
                break;
              case "graph_metric":
                controller.empireModal.setGraphMetric(hit.metric);
                break;
            }
          }
        }
        continue;
      }

      // Keybinds Reference modal intercepts input while open
      if (controller.keybindsModalOpen) {
        if (ev.type === "key_down") {
          this.pressedKeys.add(ev.key);
          if (!ev.repeat) {
            const shiftDown = this.pressedKeys.has(SDLK_LSHIFT) || this.pressedKeys.has(SDLK_RSHIFT);
            if (
              ev.key === SDLK_ESCAPE ||
              ev.key === SDLK_QUESTION ||
              (shiftDown && ev.key === SDLK_SLASH)
            ) {
              controller.closeKeybindsModal();
            }
          }
        } else if (ev.type === "key_up") {
          this.pressedKeys.delete(ev.key);
        } else if (ev.type === "mouse_down" && ev.button === 1 && keybindsModal) {
          const hit = keybindsModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") controller.closeKeybindsModal();
        }
        continue;
      }

      // Tech Tree modal intercepts input while open
      if (controller.techModalOpen) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F3) {
            this.techDragging = false;
            controller.closeTechModal();
          } else if (ev.key === SDLK_F1) {
            controller.openCivilopedia(
              techModal.hoveredTechId ? { category: "techs", id: techModal.hoveredTechId } : undefined,
            );
          }
        } else if (ev.type === "mouse_wheel") {
          // Horizontal tree: wheel pans along the research-depth axis
          techModal.scrollBy(-ev.y * 56, 0);
        } else if (ev.type === "mouse_down" && ev.button === 3) {
          const hit = techModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "tech") {
            controller.openCivilopedia({ category: "techs", id: hit.techId });
          }
        } else if (ev.type === "mouse_down" && ev.button === 1) {
          if (techModal.isInsideDag(ev.x, ev.y)) {
            this.techDragging = true;
            this.techDragMoved = false;
            this.dragStartX = ev.x;
            this.dragStartY = ev.y;
          } else {
            const hit = techModal.hitTest(ev.x, ev.y);
            if (hit?.kind === "close") controller.closeTechModal();
            else if (hit?.kind === "clear_goal") controller.setResearchGoal(null);
            else if (hit?.kind === "pedia") controller.openCivilopedia(hit.ref);
          }
        } else if (ev.type === "mouse_motion") {
          if (this.techDragging) {
            const dist = Math.hypot(ev.x - this.dragStartX, ev.y - this.dragStartY);
            if (dist > 5) this.techDragMoved = true;
            techModal.scrollBy(-ev.dx, -ev.dy);
          } else {
            techModal.updateHover(ev.x, ev.y);
          }
        } else if (ev.type === "mouse_up" && ev.button === 1) {
          if (this.techDragging && !this.techDragMoved && view) {
            const hit = techModal.hitTest(ev.x, ev.y);
            if (hit?.kind === "tech") {
              const known = new Set(view.self.knownTechs);
              if (canResearchTech(hit.techId, known)) {
                controller.setResearch(hit.techId);
              } else if (!known.has(hit.techId)) {
                controller.setResearchGoal(hit.techId);
              }
            }
          }
          this.techDragging = false;
        }
        continue;
      }

      // Space Race & Victory modal intercepts input while open
      if (controller.spaceModalOpen) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F6) {
            controller.closeSpaceModal();
          }
        } else if (ev.type === "mouse_down" && ev.button === 1 && spaceModal) {
          const hit = spaceModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") controller.closeSpaceModal();
          else if (hit?.kind === "launch_spaceship") controller.toggleLaunchSpaceship();
        }
        continue;
      }

      // Diplomacy modal intercepts input while open
      if (controller.diploModalOpen) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F4) {
            controller.closeDiploModal();
          } else if (ev.key === SDLK_F1) {
            controller.openCivilopedia();
          }
        } else if (ev.type === "mouse_down" && ev.button === 3 && diploModal && view) {
          const hit = diploModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "select_player") {
            const pInfo = view.players.find((p) => p.id === hit.playerId);
            if (pInfo?.leaderId) controller.openCivilopedia({ category: "leaders", id: pInfo.leaderId });
            else if (pInfo?.nationId) controller.openCivilopedia({ category: "nations", id: pInfo.nationId });
          }
        } else if (ev.type === "mouse_down" && ev.button === 1 && diploModal) {
          const hit = diploModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") controller.closeDiploModal();
          else if (hit?.kind === "select_player") controller.selectDiploPlayer(hit.playerId);
          else if (hit?.kind === "propose") controller.proposeTreaty(hit.toPlayerId, hit.clauses);
          else if (hit?.kind === "respond") controller.respondTreaty(hit.treatyId, hit.accept);
          else if (hit?.kind === "declare_war") controller.declareWar(hit.targetPlayerId);
          else if (hit?.kind === "pedia") controller.openCivilopedia(hit.ref);
        }
        continue;
      }

      // Government & Tax Rate modal intercepts input while open
      if (controller.govModalOpen) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F5) {
            controller.closeGovModal();
          } else if (ev.key === SDLK_F1) {
            controller.openCivilopedia(
              view ? { category: "governments", id: view.self.government } : undefined,
            );
          }
        } else if (ev.type === "mouse_down" && ev.button === 3 && govModal) {
          const govId = govModal.hitTestRow(ev.x, ev.y);
          if (govId) controller.openCivilopedia({ category: "governments", id: govId });
        } else if (ev.type === "mouse_down" && ev.button === 1 && govModal) {
          const hit = govModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") controller.closeGovModal();
          else if (hit?.kind === "rate_delta") controller.adjustTaxRate(hit.rate, hit.delta);
          else if (hit?.kind === "revolution") controller.startRevolution(hit.government);
          else if (hit?.kind === "pedia") controller.openCivilopedia(hit.ref);
        }
        continue;
      }

      // Options modal intercepts input while open
      if (controller.optionsModalOpen) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_O || ev.key === SDLK_F10) {
            controller.closeOptionsModal();
          } else if (ev.key === SDLK_G) {
            controller.toggleTileBorders();
          } else if (ev.key === SDLK_N) {
            controller.toggleNationalBorders();
          }
        } else if (ev.type === "mouse_down" && ev.button === 1) {
          const hit = optionsModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") controller.closeOptionsModal();
          else if (hit?.kind === "toggle_tile_borders") controller.toggleTileBorders();
          else if (hit?.kind === "toggle_national_borders") controller.toggleNationalBorders();
          else if (hit?.kind === "toggle_minimap") controller.toggleMinimap();
          else if (hit?.kind === "toggle_transparent_arrows") controller.toggleTransparentPlanningArrows();
          else if (hit?.kind === "toggle_movement_trails") controller.toggleMovementTrails();
          else if (hit?.kind === "toggle_fullscreen") controller.toggleFullscreen();
          else if (hit?.kind === "adjust_ui_scale") controller.adjustUiScale(hit.delta);
          else if (hit?.kind === "set_ui_scale") controller.setUiScale(hit.scale);
          else if (hit?.kind === "toggle_sound") controller.toggleSound();
          else if (hit?.kind === "adjust_sound_volume") controller.adjustSoundVolume(hit.delta);
          else if (hit?.kind === "set_sound_volume") controller.setSoundVolume(hit.volume);
          else if (hit?.kind === "test_sound") controller.playTestSound();
          else if (hit?.kind === "open_keybinds") controller.openKeybindsModal();
          else if (hit?.kind === "regenerate_map") controller.requestRegenerateMap();
          else if (hit?.kind === "save_game") {
            controller.requestSaveGame();
            controller.closeOptionsModal();
          } else if (hit?.kind === "return_to_main_menu") {
            controller.closeOptionsModal();
            controller.onReturnToMainMenu?.();
          }
        }
        continue;
      }

      // Spy / Investigate City modals intercept input while open
      if (controller.spyModal || controller.investigatedCity) {
        if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
          controller.closeSpyModal();
          controller.closeInvestigatedCity();
        } else if (ev.type === "mouse_down" && ev.button === 1 && spyModal) {
          const hit = spyModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") {
            controller.closeSpyModal();
            controller.closeInvestigatedCity();
          } else if (hit?.kind === "action") {
            controller.executeSpyAction(hit.action);
          }
        }
        continue;
      }

      // If City UI modal is open, intercept input exclusively for the modal
      if (controller.openCityModalId !== null) {
        if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
          cityModal.clearHover();
          controller.closeCityModal();
        } else if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_F1) {
          controller.openCivilopedia();
        } else if (ev.type === "mouse_motion") {
          cityModal.updateHover(ev.x, ev.y);
        } else if (ev.type === "mouse_wheel") {
          controller.cityCatalogScroll = Math.max(0, controller.cityCatalogScroll + (ev.y > 0 ? -1 : 1));
        } else if (ev.type === "mouse_down" && (ev.button === 1 || ev.button === 3)) {
          const hit = cityModal.hitTest(ev.x, ev.y);
          if (hit) {
            const cid = controller.openCityModalId;
            switch (hit.kind) {
              case "close":
                cityModal.clearHover();
                controller.closeCityModal();
                break;
              case "auto_governor":
                controller.resetCityAutoGovernor(cid);
                break;
              case "governor_focus":
                controller.setCityGovernorFocus(cid, hit.focus);
                break;
              case "buy_production":
                controller.buyCityProduction(cid);
                break;
              case "catalog_scroll":
                controller.cityCatalogScroll = Math.max(0, controller.cityCatalogScroll + hit.delta);
                break;
              case "tile":
                controller.toggleCityWorkerTile(cid, hit.tileIdx);
                break;
              case "culture_target":
                controller.setCityCultureTarget(cid, hit.tileIdx);
                break;
              case "specialist":
                controller.adjustCitySpecialist(cid, hit.specialist, hit.delta);
                break;
              case "queue_up":
                controller.moveQueueItemUp(cid, hit.queueIndex);
                break;
              case "queue_remove":
                controller.removeQueueItem(cid, hit.queueIndex);
                break;
              case "catalog_item":
                if (ev.button === 3) {
                  controller.setImmediateProduction(cid, hit.target);
                } else {
                  controller.enqueueCityProduction(cid, hit.target);
                }
                break;
              case "pedia":
                controller.openCivilopedia(hit.ref);
                break;
            }
          }
        }
        continue;
      }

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
          this.pressedKeys.delete(ev.key);
          break;

        case "mouse_wheel":
          if (eventFeed && controller.eventFeedExpanded && eventFeed.isInside(ev.mouseX, ev.mouseY)) {
            controller.scrollEventFeed(ev.y > 0 ? -1 : 1);
          } else if (view && rawEv.type === "mouse_wheel") {
            const factor = rawEv.y > 0 ? 1.15 : 1 / 1.15;
            camera.zoomAt(factor, rawEv.mouseX, rawEv.mouseY, view.topology);
          }
          break;

        case "mouse_down":
          if (ev.button === 1 || ev.button === 2) {
            if (ev.button === 1) {
              // Event Feed overlay
              if (eventFeed) {
                const feedHit = eventFeed.hitTest(ev.x, ev.y);
                if (feedHit) {
                  if (feedHit.kind === "toggle") controller.toggleEventFeed();
                  else if (feedHit.kind === "center" && view) camera.centerOn(feedHit.coord, view.topology);
                  break;
                }
              }

              // Minimap overlay (left-click/drag pans camera; [C] recenters minimap on camera)
              if (minimap && controller.options.showMinimap && view) {
                const mmHit = minimap.hitTest(ev.x, ev.y, view.topology);
                if (mmHit) {
                  if (mmHit.kind === "hide") {
                    controller.toggleMinimap();
                  } else if (mmHit.kind === "recenter") {
                    minimap.recenterOnCamera(camera, view.topology);
                  } else {
                    camera.centerOn(mmHit.hex, view.topology);
                    this.minimapDragging = true;
                  }
                  break;
                }
                if (minimap.isInside(ev.x, ev.y)) break;
              }

              // Unit Stack Selector panel
              if (stackPanel) {
                const stHit = stackPanel.hitTest(ev.x, ev.y);
                if (stHit) {
                  controller.selectUnitById(stHit.unitId);
                  break;
                }
                if (stackPanel.isInside(ev.x, ev.y)) break;
              }

              const hit = hudButtons.find(
                (b) => ev.x >= b.x && ev.x <= b.x + b.w && ev.y >= b.y && ev.y <= b.y + b.h,
              );
              if (hit) {
                if (hit.id === "end_turn") controller.toggleCommitTurn();
                else if (hit.id === "reset_turn") controller.resetTurn();
                else if (hit.id === "undo_order") controller.undoLastOrder();
                else if (hit.id === "open_tech") controller.toggleTechModal();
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
                }
                break;
              }
            }
            if (rawEv.type === "mouse_down") {
              this.dragging = true;
              this.dragMoved = false;
              this.dragStartX = rawEv.x;
              this.dragStartY = rawEv.y;
            }
          } else if (ev.button === 3 && view && rawEv.type === "mouse_down") {
            // Right-click on minimap: recenter minimap on clicked hex (or reset if clicking [C])
            if (minimap && controller.options.showMinimap && minimap.isInside(ev.x, ev.y)) {
              const mmHit = minimap.hitTest(ev.x, ev.y, view.topology);
              if (mmHit?.kind === "map") {
                minimap.recenterOn(mmHit.hex, view.topology);
              } else if (mmHit?.kind === "recenter") {
                minimap.resetCenter();
              }
              break;
            }
            if (rawEv.y > TOP_BAR_H * uiScale && rawEv.y < camera.viewportH - BOTTOM_BAR_H * uiScale) {
              const wpt = camera.screenToWorld(rawEv.x, rawEv.y);
              const hex = worldToHex(wpt.x, wpt.y, view.topology);
              if (hex) controller.rightClickHex(hex);
            }
          }
          break;

        case "mouse_motion":
          if (this.minimapDragging && minimap && view) {
            const mmHit = minimap.hitTest(ev.x, ev.y, view.topology);
            if (mmHit?.kind === "map") {
              camera.centerOn(mmHit.hex, view.topology);
            }
          } else if (this.dragging && view && rawEv.type === "mouse_motion") {
            const dist = Math.hypot(rawEv.x - this.dragStartX, rawEv.y - this.dragStartY);
            if (dist > 5) this.dragMoved = true;
            camera.pan(rawEv.dx, rawEv.dy, view.topology);
          } else if (
            view &&
            rawEv.type === "mouse_motion" &&
            rawEv.y > TOP_BAR_H * uiScale &&
            rawEv.y < camera.viewportH - BOTTOM_BAR_H * uiScale
          ) {
            const wpt = camera.screenToWorld(rawEv.x, rawEv.y);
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
            if (
              this.dragging &&
              !this.dragMoved &&
              view &&
              rawEv.type === "mouse_up" &&
              rawEv.y > TOP_BAR_H * uiScale &&
              rawEv.y < camera.viewportH - BOTTOM_BAR_H * uiScale
            ) {
              const wpt = camera.screenToWorld(rawEv.x, rawEv.y);
              const hex = worldToHex(wpt.x, wpt.y, view.topology);
              if (hex) controller.selectHex(hex);
            }
            this.dragging = false;
          } else if (ev.button === 2) {
            this.dragging = false;
          }
          break;
      }
    }

    if (
      view &&
      controller.openCityModalId === null &&
      !controller.techModalOpen &&
      !controller.optionsModalOpen &&
      !controller.keybindsModalOpen &&
      !controller.govModalOpen &&
      !controller.diploModalOpen &&
      !controller.spaceModalOpen
    ) {
      const panSpeed = 14;
      let dx = 0;
      let dy = 0;
      if (this.pressedKeys.has(SDLK_LEFT)) dx += panSpeed;
      if (this.pressedKeys.has(SDLK_RIGHT)) dx -= panSpeed;
      if (this.pressedKeys.has(SDLK_UP)) dy += panSpeed;
      if (this.pressedKeys.has(SDLK_DOWN)) dy -= panSpeed;
      if (dx !== 0 || dy !== 0) {
        camera.pan(dx, dy, view.topology);
      }
    }

    return { quit: false };
  }
}
