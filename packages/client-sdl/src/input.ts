import { canResearchTech } from "@arete/shared";
import type { CityModalRenderer } from "./city-modal";
import type { CivilopediaModalRenderer } from "./civilopedia-modal";
import type { ClientController } from "./client-state";
import type { DiploModalRenderer } from "./diplo-modal";
import type { EmpireModalRenderer } from "./empire-modal";
import type { EventFeedRenderer } from "./event-feed";
import type { GovModalRenderer } from "./gov-modal";
import { worldToHex, type Camera } from "./hex-projection";
import type { MinimapRenderer } from "./minimap";
import type { OptionsModalRenderer } from "./options-modal";
import { BOTTOM_BAR_H, TOP_BAR_H, type HudButtonRect } from "./renderer";
import type { SpaceModalRenderer } from "./space-modal";
import type { SpyModalRenderer } from "./spy-modal";
import type { StackPanelRenderer } from "./stack-panel";
import type { TechModalRenderer } from "./tech-modal";
import {
  SDLK_A,
  SDLK_B,
  SDLK_BACKSPACE,
  SDLK_C,
  SDLK_D,
  SDLK_DELETE,
  SDLK_DOWN,
  SDLK_E,
  SDLK_ESCAPE,
  SDLK_F,
  SDLK_F1,
  SDLK_F2,
  SDLK_F9,
  SDLK_G,
  SDLK_H,
  SDLK_I,
  SDLK_J,
  SDLK_K,
  SDLK_L,
  SDLK_LCTRL,
  SDLK_LEFT,
  SDLK_LSHIFT,
  SDLK_M,
  SDLK_N,
  SDLK_O,
  SDLK_P,
  SDLK_Q,
  SDLK_QUESTION,
  SDLK_R,
  SDLK_RCTRL,
  SDLK_RETURN,
  SDLK_RIGHT,
  SDLK_RSHIFT,
  SDLK_S,
  SDLK_SLASH,
  SDLK_SPACE,
  SDLK_T,
  SDLK_TAB,
  SDLK_U,
  SDLK_UP,
  SDLK_V,
  SDLK_W,
  SDLK_X,
  SDLK_Y,
  SDLK_Z,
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
  ): { quit: boolean } {
    const view = controller.view;

    for (const ev of events) {
      if (ev.type === "quit") return { quit: true };
      if (ev.type === "window_resized") {
        camera.resize(ev.width, ev.height);
        continue;
      }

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
              case "center_unit":
                if (view) {
                  const u = view.units.find((unit) => unit.ownerId === view.self.id && unit.type === hit.unitType);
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

      // Tech Tree modal intercepts input while open
      if (controller.techModalOpen) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_T) {
            this.techDragging = false;
            controller.closeTechModal();
          } else if (ev.key === SDLK_F1) {
            controller.openCivilopedia(
              techModal.hoveredTechId ? { category: "techs", id: techModal.hoveredTechId } : undefined,
            );
          }
        } else if (ev.type === "mouse_wheel") {
          techModal.scrollBy(0, -ev.y * 56);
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
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_H) {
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
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_P) {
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
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_V) {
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
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_O) {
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
          else if (hit?.kind === "toggle_sound") controller.toggleSound();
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
          controller.closeCityModal();
        } else if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_F1) {
          controller.openCivilopedia();
        } else if (ev.type === "mouse_wheel") {
          controller.cityCatalogScroll = Math.max(0, controller.cityCatalogScroll + (ev.y > 0 ? -1 : 1));
        } else if (ev.type === "mouse_down" && (ev.button === 1 || ev.button === 3)) {
          const hit = cityModal.hitTest(ev.x, ev.y);
          if (hit) {
            const cid = controller.openCityModalId;
            switch (hit.kind) {
              case "close":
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
            if (ev.key === SDLK_F1 || ev.key === SDLK_QUESTION || (shiftDown && ev.key === SDLK_SLASH)) {
              controller.toggleCivilopedia();
            } else if (ev.key === SDLK_F2) {
              controller.toggleEmpireModal("cities");
            } else if (ev.key === SDLK_F9) {
              controller.toggleEmpireModal("demographics");
            } else if (ctrlDown && ev.key === SDLK_Z) {
              controller.undoLastOrder();
            } else if (ctrlDown && ev.key === SDLK_S) {
              controller.requestSaveGame();
            } else if (!ctrlDown && ev.key === SDLK_Z) {
              controller.toggleUnitAutomation();
            } else if (ev.key === SDLK_Q) {
              controller.toggleEventFeed();
            } else if (ctrlDown && ev.key === SDLK_R) {
              controller.resetTurn();
            } else if (ev.key === SDLK_BACKSPACE || ev.key === SDLK_DELETE) {
              controller.cancelSelectedUnitOrder();
            } else if (ev.key === SDLK_ESCAPE) {
              // Escape ALWAYS cancels selection & clears pathing (never quits the window)
              controller.clearSelection();
            } else if (ev.key === SDLK_C) {
              if (controller.selectedCityId !== null) {
                controller.openCityModal(controller.selectedCityId);
              } else {
                const u = controller.getSelectedUnit();
                if (u && view) {
                  const ownCity = view.cities.find(
                    (c) => c.ownerId === view.self.id && c.col === u.col && c.row === u.row,
                  );
                  if (ownCity) controller.openCityModal(ownCity.id);
                }
              }
            } else if (ev.key === SDLK_B) {
              controller.issueUnitOrder("found_city");
            } else if (ev.key === SDLK_F) {
              controller.issueUnitOrder("fortify");
            } else if (ev.key === SDLK_G) {
              controller.toggleTileBorders();
            } else if (ev.key === SDLK_N) {
              controller.toggleNationalBorders();
            } else if (ev.key === SDLK_O) {
              controller.toggleOptionsModal();
            } else if (ev.key === SDLK_T) {
              controller.toggleTechModal();
            } else if (ev.key === SDLK_V) {
              controller.toggleGovModal();
            } else if (ev.key === SDLK_P) {
              controller.toggleDiploModal();
            } else if (ev.key === SDLK_H) {
              controller.toggleSpaceModal();
            } else if (ev.key === SDLK_E) {
              if (!controller.openSpyModal()) {
                controller.establishAdjacentAction();
              }
            } else if (ev.key === SDLK_U) {
              controller.upgradeSelectedUnit();
            } else if (ev.key === SDLK_L) {
              controller.loadOrUnloadSelectedUnit();
            } else if (ev.key === SDLK_J) {
              controller.toggleParadropMode();
            } else if (ev.key === SDLK_X) {
              controller.issueUnitOrder("transform");
            } else if (ev.key === SDLK_Y) {
              controller.issueUnitOrder("airbase");
            } else if (ev.key === SDLK_I) {
              controller.issueUnitOrder("irrigate");
            } else if (ev.key === SDLK_M) {
              controller.issueUnitOrder("mine");
            } else if (ev.key === SDLK_R) {
              controller.issueUnitOrder("road");
            } else if (ev.key === SDLK_K) {
              controller.issueUnitOrder("fortress");
            } else if (ev.key === SDLK_SPACE) {
              controller.issueUnitOrder("skip");
            } else if (ev.key === SDLK_TAB) {
              const next = controller.autoSelectNextUnit();
              if (next && view) camera.centerOn(next, view.topology);
            } else if (ev.key === SDLK_RETURN) {
              controller.endTurn();
            }
          }
          break;

        case "key_up":
          this.pressedKeys.delete(ev.key);
          break;

        case "mouse_wheel":
          if (eventFeed && controller.eventFeedExpanded && eventFeed.isInside(ev.mouseX, ev.mouseY)) {
            controller.scrollEventFeed(ev.y > 0 ? -1 : 1);
          } else if (view) {
            const factor = ev.y > 0 ? 1.15 : 1 / 1.15;
            camera.zoomAt(factor, ev.mouseX, ev.mouseY, view.topology);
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

              // Minimap overlay (click or drag to pan camera)
              if (minimap && controller.options.showMinimap && view) {
                const mmHit = minimap.hitTest(ev.x, ev.y, view.topology);
                if (mmHit) {
                  if (mmHit.kind === "hide") {
                    controller.toggleMinimap();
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
                else if (hit.id === "options") controller.toggleOptionsModal();
                else if (hit.id === "toggle_auto") controller.toggleUnitAutomation();
                else if (hit.id === "open_city" && controller.selectedCityId !== null) {
                  controller.openCityModal(controller.selectedCityId);
                }
                break;
              }
            }
            this.dragging = true;
            this.dragMoved = false;
            this.dragStartX = ev.x;
            this.dragStartY = ev.y;
          } else if (ev.button === 3 && view) {
            if (ev.y > TOP_BAR_H && ev.y < camera.viewportH - BOTTOM_BAR_H) {
              const wpt = camera.screenToWorld(ev.x, ev.y);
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
          } else if (this.dragging && view) {
            const dist = Math.hypot(ev.x - this.dragStartX, ev.y - this.dragStartY);
            if (dist > 5) this.dragMoved = true;
            camera.pan(ev.dx, ev.dy, view.topology);
          } else if (view && ev.y > TOP_BAR_H && ev.y < camera.viewportH - BOTTOM_BAR_H) {
            const wpt = camera.screenToWorld(ev.x, ev.y);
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
            if (this.dragging && !this.dragMoved && view && ev.y > TOP_BAR_H && ev.y < camera.viewportH - BOTTOM_BAR_H) {
              const wpt = camera.screenToWorld(ev.x, ev.y);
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

    if (view && controller.openCityModalId === null && !controller.techModalOpen && !controller.optionsModalOpen && !controller.govModalOpen && !controller.diploModalOpen) {
      const panSpeed = 14;
      let dx = 0;
      let dy = 0;
      if (this.pressedKeys.has(SDLK_A) || this.pressedKeys.has(SDLK_LEFT)) dx += panSpeed;
      if (this.pressedKeys.has(SDLK_D) || this.pressedKeys.has(SDLK_RIGHT)) dx -= panSpeed;
      if (this.pressedKeys.has(SDLK_W) || this.pressedKeys.has(SDLK_UP)) dy += panSpeed;
      if (this.pressedKeys.has(SDLK_S) || this.pressedKeys.has(SDLK_DOWN)) dy -= panSpeed;
      if (dx !== 0 || dy !== 0) {
        camera.pan(dx, dy, view.topology);
      }
    }

    return { quit: false };
  }
}
