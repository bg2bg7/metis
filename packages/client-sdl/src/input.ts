import type { ClientController } from "./client-state";
import { worldToHex, type Camera } from "./hex-projection";
import { BOTTOM_BAR_H, TOP_BAR_H, type HudButtonRect } from "./renderer";
import {
  SDLK_A,
  SDLK_B,
  SDLK_D,
  SDLK_DOWN,
  SDLK_ESCAPE,
  SDLK_F,
  SDLK_I,
  SDLK_LEFT,
  SDLK_M,
  SDLK_R,
  SDLK_RETURN,
  SDLK_RIGHT,
  SDLK_S,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_UP,
  SDLK_W,
  type SdlEvent,
} from "./sdl3";

export class InputHandler {
  private readonly pressedKeys = new Set<number>();
  private dragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;

  processEvents(
    events: readonly SdlEvent[],
    controller: ClientController,
    camera: Camera,
    hudButtons: readonly HudButtonRect[],
  ): { quit: boolean } {
    const view = controller.view;

    for (const ev of events) {
      switch (ev.type) {
        case "quit":
          return { quit: true };

        case "window_resized":
          camera.resize(ev.width, ev.height);
          break;

        case "key_down":
          this.pressedKeys.add(ev.key);
          if (!ev.repeat) {
            if (ev.key === SDLK_ESCAPE) {
              if (controller.selectedUnitId !== null || controller.selectedCityId !== null) {
                controller.selectedUnitId = null;
                controller.selectedCityId = null;
              } else {
                return { quit: true };
              }
            } else if (ev.key === SDLK_B) {
              controller.issueUnitOrder("found_city");
            } else if (ev.key === SDLK_F) {
              controller.issueUnitOrder("fortify");
            } else if (ev.key === SDLK_I) {
              controller.issueUnitOrder("irrigate");
            } else if (ev.key === SDLK_M) {
              controller.issueUnitOrder("mine");
            } else if (ev.key === SDLK_R) {
              controller.issueUnitOrder("road");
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
          if (view) {
            const factor = ev.y > 0 ? 1.15 : 1 / 1.15;
            camera.zoomAt(factor, ev.mouseX, ev.mouseY, view.topology);
          }
          break;

        case "mouse_down":
          if (ev.button === 1 || ev.button === 2) {
            // Check HUD buttons first on left click
            if (ev.button === 1) {
              const hit = hudButtons.find(
                (b) => ev.x >= b.x && ev.x <= b.x + b.w && ev.y >= b.y && ev.y <= b.y + b.h,
              );
              if (hit) {
                if (hit.id === "end_turn") controller.endTurn();
                else if (hit.id === "cycle_research") controller.cycleResearch();
                else if (hit.id === "cycle_production" && controller.selectedCityId !== null) {
                  controller.cycleCityProduction(controller.selectedCityId);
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
          if (this.dragging && view) {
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

    // Continuous WASD / Arrow camera pan
    if (view) {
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
