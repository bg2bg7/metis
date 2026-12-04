import type { PlayerView } from "@metis/engine";
import { canResearchTech } from "@metis/shared";
import type { CityModalRenderer } from "./city-modal";
import type { CivilopediaModalRenderer } from "./civilopedia-modal";
import type { ActiveModal, ClientController } from "./client-state";
import type { DiploModalRenderer } from "./diplo-modal";
import type { EmpireModalRenderer } from "./empire-modal";
import type { EventFeedRenderer, EventLogModalRenderer } from "./event-feed";
import type { GovModalRenderer } from "./gov-modal";
import type { Camera } from "./hex-projection";
import type { KeybindsModalRenderer } from "./keybinds-modal";
import type { MinimapRenderer } from "./minimap";
import type { OptionsModalRenderer } from "./options-modal";
import type { HudButtonRect } from "./renderer";
import {
  SDLK_DOWN,
  SDLK_ESCAPE,
  SDLK_F1,
  SDLK_F2,
  SDLK_F3,
  SDLK_F4,
  SDLK_F5,
  SDLK_F6,
  SDLK_F9,
  SDLK_F10,
  SDLK_G,
  SDLK_LSHIFT,
  SDLK_N,
  SDLK_O,
  SDLK_QUESTION,
  SDLK_RETURN,
  SDLK_RSHIFT,
  SDLK_SLASH,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_UP,
  type SdlEvent,
} from "./sdl3";
import type { SpaceModalRenderer } from "./space-modal";
import type { SpyModalRenderer } from "./spy-modal";
import type { StackPanelRenderer } from "./stack-panel";
import type { TechModalRenderer } from "./tech-modal";
import type { DrawTextFn } from "./ui-theme";

export interface ModalEventContext {
  readonly controller: ClientController;
  readonly camera: Camera;
  readonly view: PlayerView | null;
  readonly pressedKeys: ReadonlySet<number>;
}

/**
 * Unified contract implemented by each mutually exclusive modal host.
 * Both `ClientRenderer` (for drawing) and `InputHandler` (for input dispatch)
 * route through this interface keyed by `ActiveModal["kind"]`.
 */
export interface ModalHost<T extends ActiveModal = ActiveModal> {
  readonly kind: T["kind"];
  render(
    modal: T,
    view: PlayerView,
    controller: ClientController,
    uiW: number,
    uiH: number,
    drawText: DrawTextFn,
  ): void;
  handleEvent(modal: T, ev: SdlEvent, ctx: ModalEventContext): void;
  resetTransientState?(): void;
}

export interface ModalRendererBundle {
  readonly cityModal?: CityModalRenderer;
  readonly techModal?: TechModalRenderer;
  readonly optionsModal?: OptionsModalRenderer;
  readonly govModal?: GovModalRenderer;
  readonly diploModal?: DiploModalRenderer;
  readonly spyModal?: SpyModalRenderer;
  readonly spaceModal?: SpaceModalRenderer;
  readonly empireModal?: EmpireModalRenderer;
  readonly keybindsModal?: KeybindsModalRenderer;
  readonly eventLogModal?: EventLogModalRenderer;
}

export interface InputUiContext {
  readonly hudButtons: readonly HudButtonRect[];
  readonly minimap?: MinimapRenderer;
  readonly eventFeed?: EventFeedRenderer;
  readonly stackPanel?: StackPanelRenderer;
  readonly civilopediaModal?: CivilopediaModalRenderer;
  readonly modalHosts: ReadonlyMap<ActiveModal["kind"], ModalHost>;
  readonly pixelDensity?: number;
  readonly getClipboardText?: () => string;
}

function handleFocusKey<TAction>(
  ev: SdlEvent,
  pressedKeys: ReadonlySet<number>,
  focus: {
    move(delta: number, count: number): void;
    getFocused<A>(items: readonly { readonly action: A }[]): { readonly action: A } | null;
  },
  items: readonly { readonly action: TAction }[],
  onActivate: (action: TAction) => void,
): boolean {
  if (ev.type !== "key_down" || ev.repeat) return false;
  const shift = pressedKeys.has(SDLK_LSHIFT) || pressedKeys.has(SDLK_RSHIFT);
  if (ev.key === SDLK_TAB) {
    focus.move(shift ? -1 : 1, items.length);
    return true;
  }
  if (ev.key === SDLK_DOWN) {
    focus.move(1, items.length);
    return true;
  }
  if (ev.key === SDLK_UP) {
    focus.move(-1, items.length);
    return true;
  }
  if (ev.key === SDLK_RETURN || ev.key === SDLK_SPACE) {
    const focused = focus.getFocused(items);
    if (focused) {
      onActivate(focused.action);
      return true;
    }
  }
  return false;
}

function registerHost<T extends ActiveModal>(map: Map<ActiveModal["kind"], ModalHost>, host: ModalHost<T>): void {
  map.set(host.kind, host as unknown as ModalHost);
}

/**
 * Builds the canonical map of `ModalHost` instances for all 10 mutually exclusive modals.
 * Individual renderers are optional so unit tests can supply only the renderers they exercise.
 */
export function createModalHosts(renderers: ModalRendererBundle): Map<ActiveModal["kind"], ModalHost> {
  const hosts = new Map<ActiveModal["kind"], ModalHost>();

  // 1. City Modal
  registerHost<Extract<ActiveModal, { readonly kind: "city" }>>(hosts, {
    kind: "city",
    render(_modal, view, controller, uiW, uiH, drawText) {
      const city = controller.getOpenModalCity();
      if (city && renderers.cityModal) {
        renderers.cityModal.render(view, city, controller, uiW, uiH, drawText);
      }
    },
    handleEvent(modal, ev, { controller }) {
      const cityModal = renderers.cityModal;
      if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
        cityModal?.clearHover();
        controller.closeCityModal();
      } else if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_F1) {
        controller.openCivilopedia();
      } else if (ev.type === "mouse_motion" && cityModal) {
        cityModal.updateHover(ev.x, ev.y);
      } else if (ev.type === "mouse_wheel") {
        controller.cityCatalogScroll = Math.max(0, controller.cityCatalogScroll + (ev.y > 0 ? -1 : 1));
      } else if (ev.type === "mouse_down" && (ev.button === 1 || ev.button === 3) && cityModal) {
        const hit = cityModal.hitTest(ev.x, ev.y);
        if (!hit) return;
        const cid = modal.cityId;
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
            if (ev.button === 3) controller.setImmediateProduction(cid, hit.target);
            else controller.enqueueCityProduction(cid, hit.target);
            break;
          case "pedia":
            controller.openCivilopedia(hit.ref);
            break;
        }
      }
    },
    resetTransientState() {
      renderers.cityModal?.clearHover();
    },
  });

  // 2. Tech Tree Modal
  let techDragging = false;
  let techDragMoved = false;
  let techDragStartX = 0;
  let techDragStartY = 0;
  registerHost<Extract<ActiveModal, { readonly kind: "tech" }>>(hosts, {
    kind: "tech",
    render(_modal, view, controller, uiW, uiH, drawText) {
      renderers.techModal?.render(view, controller, uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller, view }) {
      const techModal = renderers.techModal;
      if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F3) {
          techDragging = false;
          controller.closeTechModal();
        } else if (ev.key === SDLK_F1) {
          controller.openCivilopedia(
            techModal?.hoveredTechId ? { category: "techs", id: techModal.hoveredTechId } : undefined,
          );
        }
      } else if (ev.type === "mouse_wheel" && techModal) {
        techModal.scrollBy(-ev.y * 56, 0);
      } else if (ev.type === "mouse_down" && ev.button === 3 && techModal) {
        const hit = techModal.hitTest(ev.x, ev.y);
        if (hit?.kind === "tech") {
          controller.openCivilopedia({ category: "techs", id: hit.techId });
        }
      } else if (ev.type === "mouse_down" && ev.button === 1 && techModal) {
        if (techModal.isInsideDag(ev.x, ev.y)) {
          techDragging = true;
          techDragMoved = false;
          techDragStartX = ev.x;
          techDragStartY = ev.y;
        } else {
          const hit = techModal.hitTest(ev.x, ev.y);
          if (hit?.kind === "close") controller.closeTechModal();
          else if (hit?.kind === "clear_goal") controller.setResearchGoal(null);
          else if (hit?.kind === "pedia") controller.openCivilopedia(hit.ref);
        }
      } else if (ev.type === "mouse_motion" && techModal) {
        if (techDragging) {
          const dist = Math.hypot(ev.x - techDragStartX, ev.y - techDragStartY);
          if (dist > 5) techDragMoved = true;
          techModal.scrollBy(-ev.dx, -ev.dy);
        } else {
          techModal.updateHover(ev.x, ev.y);
        }
      } else if (ev.type === "mouse_up" && ev.button === 1 && techModal) {
        if (techDragging && !techDragMoved && view) {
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
        techDragging = false;
      }
    },
    resetTransientState() {
      techDragging = false;
      techDragMoved = false;
    },
  });

  // 3. Government & Tax Rate Modal
  registerHost<Extract<ActiveModal, { readonly kind: "gov" }>>(hosts, {
    kind: "gov",
    render(_modal, view, _controller, uiW, uiH, drawText) {
      renderers.govModal?.render(view, uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller, view, pressedKeys }) {
      const govModal = renderers.govModal;
      const dispatchGovHit = (hit: ReturnType<NonNullable<typeof govModal>["hitTest"]>) => {
        if (!hit) return;
        if (hit.kind === "close") controller.closeGovModal();
        else if (hit.kind === "rate_delta") controller.adjustTaxRate(hit.rate, hit.delta);
        else if (hit.kind === "revolution") controller.startRevolution(hit.government);
        else if (hit.kind === "pedia") controller.openCivilopedia(hit.ref);
      };
      if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F5) {
          controller.closeGovModal();
        } else if (ev.key === SDLK_F1) {
          controller.openCivilopedia(view ? { category: "governments", id: view.self.government } : undefined);
        } else if (govModal) {
          handleFocusKey(ev, pressedKeys, govModal.focus, govModal.hitBoxes, dispatchGovHit);
        }
      } else if (ev.type === "mouse_down" && ev.button === 3 && govModal) {
        const govId = govModal.hitTestRow(ev.x, ev.y);
        if (govId) controller.openCivilopedia({ category: "governments", id: govId });
      } else if (ev.type === "mouse_down" && ev.button === 1 && govModal) {
        govModal.focus.reset();
        dispatchGovHit(govModal.hitTest(ev.x, ev.y));
      }
    },
    resetTransientState() {
      renderers.govModal?.focus.reset();
    },
  });

  // 4. Diplomacy Modal
  let diploMouseX = 0;
  let diploMouseY = 0;
  registerHost<Extract<ActiveModal, { readonly kind: "diplo" }>>(hosts, {
    kind: "diplo",
    render(_modal, view, controller, uiW, uiH, drawText) {
      renderers.diploModal?.render(
        view,
        uiW,
        uiH,
        drawText,
        controller.selectedDiploPlayerId,
        controller.lastDiploEventByPlayer,
        controller.draft.toTurnOrders(),
      );
    },
    handleEvent(_modal, ev, { controller, view, pressedKeys }) {
      const diploModal = renderers.diploModal;
      const dispatchDiploHit = (hit: ReturnType<NonNullable<typeof diploModal>["hitTest"]>) => {
        if (!hit || !diploModal) return;
        const selfId = view?.self.id ?? 0;
        const partnerId =
          controller.selectedDiploPlayerId ?? view?.diplomacy.find((d) => d.state !== "no_contact")?.playerId ?? null;
        switch (hit.kind) {
          case "close":
            diploModal.resetTransientState();
            controller.closeDiploModal();
            break;
          case "select_player":
            controller.selectDiploPlayer(hit.playerId);
            diploModal.syncPartner(hit.playerId);
            break;
          case "propose":
            controller.proposeTreaty(hit.toPlayerId, hit.clauses);
            break;
          case "respond":
            controller.respondTreaty(hit.treatyId, hit.accept);
            break;
          case "request_declare_war":
            diploModal.confirmDeclareWarTargetId = hit.targetPlayerId;
            diploModal.focus.reset();
            break;
          case "confirm_declare_war":
            diploModal.confirmDeclareWarTargetId = null;
            controller.declareWar(hit.targetPlayerId);
            break;
          case "cancel_declare_war":
            diploModal.confirmDeclareWarTargetId = null;
            diploModal.focus.reset();
            break;
          case "cancel_open_borders":
            controller.cancelOpenBorders(hit.targetPlayerId);
            break;
          case "remove_queued_proposal":
            controller.removeQueuedTreatyProposal(hit.index);
            break;
          case "remove_queued_war":
            controller.removeQueuedDeclareWar(hit.targetPlayerId);
            break;
          case "remove_queued_cancel_ob":
            controller.removeQueuedCancelOpenBorders(hit.targetPlayerId);
            break;
          case "open_composer":
            diploModal.mode = "composer";
            diploModal.focus.reset();
            break;
          case "close_composer":
            diploModal.mode = "detail";
            diploModal.focus.reset();
            break;
          case "composer_clear":
            diploModal.clearComposer();
            break;
          case "composer_toggle_bilateral":
            if (partnerId !== null) diploModal.toggleBilateralPact(hit.pact, selfId, partnerId);
            break;
          case "composer_adjust_gold":
            if (partnerId !== null && view) {
              const maxG = hit.side === "offer" ? view.self.gold : 5000;
              diploModal.adjustSideGold(hit.side, hit.delta, selfId, partnerId, maxG);
            }
            break;
          case "composer_adjust_gpt":
            if (partnerId !== null) diploModal.adjustSideGpt(hit.side, hit.delta, selfId, partnerId);
            break;
          case "composer_toggle_city":
            if (partnerId !== null) diploModal.toggleSideCity(hit.side, hit.cityId, selfId, partnerId);
            break;
          case "composer_submit": {
            const clauses = diploModal.getComposerClauses();
            if (clauses.length > 0) {
              controller.proposeTreaty(hit.toPlayerId, clauses);
              diploModal.clearComposer();
              diploModal.mode = "detail";
              diploModal.focus.reset();
            }
            break;
          }
          case "pedia":
            controller.openCivilopedia(hit.ref);
            break;
        }
      };

      if (ev.type === "mouse_motion") {
        diploMouseX = ev.x;
        diploMouseY = ev.y;
      } else if (ev.type === "mouse_wheel" && diploModal) {
        diploModal.handleWheel(diploMouseX, diploMouseY, ev.y);
      } else if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE) {
          if (diploModal && diploModal.confirmDeclareWarTargetId !== null) {
            diploModal.confirmDeclareWarTargetId = null;
            diploModal.focus.reset();
          } else if (diploModal && diploModal.mode === "composer") {
            diploModal.mode = "detail";
            diploModal.focus.reset();
          } else {
            diploModal?.resetTransientState();
            controller.closeDiploModal();
          }
        } else if (ev.key === SDLK_F4) {
          diploModal?.resetTransientState();
          controller.closeDiploModal();
        } else if (ev.key === SDLK_F1) {
          controller.openCivilopedia();
        } else if (diploModal) {
          handleFocusKey(ev, pressedKeys, diploModal.focus, diploModal.hitBoxes, dispatchDiploHit);
        }
      } else if (ev.type === "mouse_down" && ev.button === 3 && diploModal && view) {
        const hit = diploModal.hitTest(ev.x, ev.y);
        if (hit?.kind === "select_player") {
          const pInfo = view.players.find((p) => p.id === hit.playerId);
          if (pInfo?.leaderId) controller.openCivilopedia({ category: "leaders", id: pInfo.leaderId });
          else if (pInfo?.nationId) controller.openCivilopedia({ category: "nations", id: pInfo.nationId });
        }
      } else if (ev.type === "mouse_down" && ev.button === 1 && diploModal) {
        diploModal.focus.reset();
        dispatchDiploHit(diploModal.hitTest(ev.x, ev.y));
      }
    },
    resetTransientState() {
      renderers.diploModal?.resetTransientState();
    },
  });

  // 5. Space Race & Victory Modal
  registerHost<Extract<ActiveModal, { readonly kind: "space" }>>(hosts, {
    kind: "space",
    render(_modal, view, controller, uiW, uiH, drawText) {
      renderers.spaceModal?.render(view, controller, uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller, pressedKeys }) {
      const spaceModal = renderers.spaceModal;
      const dispatchSpaceHit = (hit: ReturnType<NonNullable<typeof spaceModal>["hitTest"]>) => {
        if (hit?.kind === "close") controller.closeSpaceModal();
        else if (hit?.kind === "launch_spaceship") controller.toggleLaunchSpaceship();
      };
      if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F6) {
          controller.closeSpaceModal();
        } else if (spaceModal) {
          handleFocusKey(ev, pressedKeys, spaceModal.focus, spaceModal.hitBoxes, dispatchSpaceHit);
        }
      } else if (ev.type === "mouse_down" && ev.button === 1 && spaceModal) {
        spaceModal.focus.reset();
        dispatchSpaceHit(spaceModal.hitTest(ev.x, ev.y));
      }
    },
    resetTransientState() {
      renderers.spaceModal?.focus.reset();
    },
  });

  // 6. Empire Advisors, Demographics & Graphs Modal
  registerHost<Extract<ActiveModal, { readonly kind: "empire" }>>(hosts, {
    kind: "empire",
    render(_modal, view, controller, uiW, uiH, drawText) {
      renderers.empireModal?.render(view, controller.empireModal, uiW, uiH, drawText, false, controller.getUnitPlans());
    },
    handleEvent(_modal, ev, { controller, camera, view }) {
      const empireModal = renderers.empireModal;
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
        if (!hit) return;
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
    },
  });

  // 7. Options Modal
  registerHost<Extract<ActiveModal, { readonly kind: "options" }>>(hosts, {
    kind: "options",
    render(_modal, _view, controller, uiW, uiH, drawText) {
      renderers.optionsModal?.render(controller, uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller, pressedKeys }) {
      const optionsModal = renderers.optionsModal;
      const dispatchOptionsHit = (hit: ReturnType<NonNullable<typeof optionsModal>["hitTest"]>) => {
        if (!hit) return;
        switch (hit.kind) {
          case "close":
            controller.closeOptionsModal();
            break;
          case "toggle_tile_borders":
            controller.toggleTileBorders();
            break;
          case "toggle_national_borders":
            controller.toggleNationalBorders();
            break;
          case "toggle_minimap":
            controller.toggleMinimap();
            break;
          case "toggle_transparent_arrows":
            controller.toggleTransparentPlanningArrows();
            break;
          case "toggle_movement_trails":
            controller.toggleMovementTrails();
            break;
          case "toggle_animate_turn_resolution":
            controller.toggleAnimateTurnResolution();
            break;
          case "toggle_fullscreen":
            controller.toggleFullscreen();
            break;
          case "adjust_ui_scale":
            controller.adjustUiScale(hit.delta);
            break;
          case "set_ui_scale":
            controller.setUiScale(hit.scale);
            break;
          case "toggle_sound":
            controller.toggleSound();
            break;
          case "adjust_sound_volume":
            controller.adjustSoundVolume(hit.delta);
            break;
          case "set_sound_volume":
            controller.setSoundVolume(hit.volume);
            break;
          case "test_sound":
            controller.playTestSound();
            break;
          case "open_keybinds":
            controller.openKeybindsModal();
            break;
          case "regenerate_map":
            controller.requestRegenerateMap();
            break;
          case "save_game":
            controller.requestSaveGame();
            controller.closeOptionsModal();
            break;
          case "return_to_main_menu":
            controller.closeOptionsModal();
            controller.onReturnToMainMenu?.();
            break;
        }
      };

      if (ev.type === "mouse_wheel" && optionsModal) {
        optionsModal.handleWheel(ev.y);
      } else if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE || ev.key === SDLK_O || ev.key === SDLK_F10) {
          controller.closeOptionsModal();
        } else if (ev.key === SDLK_G) {
          controller.toggleTileBorders();
        } else if (ev.key === SDLK_N) {
          controller.toggleNationalBorders();
        } else if (optionsModal) {
          handleFocusKey(ev, pressedKeys, optionsModal.focus, optionsModal.hitBoxes, dispatchOptionsHit);
        }
      } else if (ev.type === "mouse_down" && ev.button === 1 && optionsModal) {
        optionsModal.focus.reset();
        dispatchOptionsHit(optionsModal.hitTest(ev.x, ev.y));
      }
    },
    resetTransientState() {
      renderers.optionsModal?.resetTransientState();
    },
  });

  // 8. Keybinds Reference Modal
  registerHost<Extract<ActiveModal, { readonly kind: "keybinds" }>>(hosts, {
    kind: "keybinds",
    render(_modal, _view, _controller, uiW, uiH, drawText) {
      renderers.keybindsModal?.render(uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller, pressedKeys }) {
      const keybindsModal = renderers.keybindsModal;
      if (ev.type === "key_down" && !ev.repeat) {
        const shiftDown = pressedKeys.has(SDLK_LSHIFT) || pressedKeys.has(SDLK_RSHIFT);
        if (ev.key === SDLK_ESCAPE || ev.key === SDLK_QUESTION || (shiftDown && ev.key === SDLK_SLASH)) {
          controller.closeKeybindsModal();
        }
      } else if (ev.type === "mouse_down" && ev.button === 1 && keybindsModal) {
        const hit = keybindsModal.hitTest(ev.x, ev.y);
        if (hit?.kind === "close") controller.closeKeybindsModal();
      }
    },
  });

  // 9. Spy Action Picker Modal
  registerHost<Extract<ActiveModal, { readonly kind: "spy" }>>(hosts, {
    kind: "spy",
    render(modal, view, _controller, uiW, uiH, drawText) {
      renderers.spyModal?.renderActionPicker(view, modal.target, uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller, pressedKeys }) {
      const spyModal = renderers.spyModal;
      const dispatchSpyHit = (hit: ReturnType<NonNullable<typeof spyModal>["hitTest"]>) => {
        if (hit?.kind === "close") controller.closeSpyModal();
        else if (hit?.kind === "action") controller.executeSpyAction(hit.action);
      };
      if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE) {
          controller.closeSpyModal();
        } else if (spyModal) {
          handleFocusKey(
            ev,
            pressedKeys,
            spyModal.focus,
            spyModal.hitBoxes.map((b) => ({ action: b.hit })),
            dispatchSpyHit,
          );
        }
      } else if (ev.type === "mouse_down" && ev.button === 1 && spyModal) {
        spyModal.focus.reset();
        dispatchSpyHit(spyModal.hitTest(ev.x, ev.y));
      }
    },
    resetTransientState() {
      renderers.spyModal?.focus.reset();
    },
  });

  // 10. City Investigation Report Modal
  registerHost<Extract<ActiveModal, { readonly kind: "investigation" }>>(hosts, {
    kind: "investigation",
    render(modal, _view, _controller, uiW, uiH, drawText) {
      renderers.spyModal?.renderInvestigationReport(modal.report, uiW, uiH, drawText);
    },
    handleEvent(_modal, ev, { controller }) {
      const spyModal = renderers.spyModal;
      if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
        controller.closeInvestigatedCity();
      } else if (ev.type === "mouse_down" && ev.button === 1 && spyModal) {
        const hit = spyModal.hitTest(ev.x, ev.y);
        if (hit?.kind === "close") controller.closeInvestigatedCity();
      }
    },
  });

  // 11. Expanded Events Log & Filter Options Modal
  registerHost<Extract<ActiveModal, { readonly kind: "events" }>>(hosts, {
    kind: "events",
    render(_modal, _view, controller, uiW, uiH, drawText) {
      renderers.eventLogModal?.render(
        controller.eventLog,
        controller.eventFilters,
        controller.eventLogModalScroll,
        uiW,
        uiH,
        drawText,
      );
    },
    handleEvent(_modal, ev, { controller, camera, view }) {
      const eventLogModal = renderers.eventLogModal;
      if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
        controller.closeEventLogModal();
      } else if (ev.type === "mouse_wheel" && eventLogModal) {
        controller.scrollEventLogModal(ev.y > 0 ? -1 : 1, eventLogModal.maxScroll);
      } else if (ev.type === "mouse_down" && ev.button === 1 && eventLogModal) {
        const hit = eventLogModal.hitTest(ev.x, ev.y);
        if (!hit || hit.kind === "close") {
          controller.closeEventLogModal();
        } else if (hit.kind === "toggle_filter") {
          controller.toggleEventFilter(hit.key);
        } else if (hit.kind === "preset") {
          controller.applyEventFilterPreset(hit.preset);
        } else if (hit.kind === "center" && view) {
          camera.centerOn(hit.coord, view.topology);
          controller.closeEventLogModal();
        }
      }
    },
  });

  return hosts;
}
