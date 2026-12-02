import type { GameReplayLog, PlayerView } from "@metis/engine";
import { ReplaySpectator, type ReplayPov } from "@metis/server";
import type { DrawTextFn } from "./city-modal";
import type { Camera } from "./hex-projection";
import {
  SDLK_A,
  SDLK_D,
  SDLK_DOWN,
  SDLK_ESCAPE,
  SDLK_F2,
  SDLK_F3,
  SDLK_F4,
  SDLK_F9,
  SDLK_I,
  SDLK_LEFT,
  SDLK_RIGHT,
  SDLK_S,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_U,
  SDLK_UP,
  SDLK_W,
  type Sdl3Context,
  type SdlEvent,
} from "./sdl3";
import {
  SpectatorInspectorState,
  type SpectatorInspectorRenderer,
  type SpectatorTab,
} from "./spectator-inspector";

export type { ReplayPov };

export type ReplayHudHit =
  | { readonly kind: "first" }
  | { readonly kind: "prev" }
  | { readonly kind: "toggle_play" }
  | { readonly kind: "next" }
  | { readonly kind: "last" }
  | { readonly kind: "cycle_speed" }
  | { readonly kind: "set_pov"; readonly pov: ReplayPov }
  | { readonly kind: "open_inspector"; readonly tab: SpectatorTab }
  | { readonly kind: "toggle_graphs" }
  | { readonly kind: "exit" };

interface ReplayHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: ReplayHudHit;
}

export const REPLAY_TOP_BAR_H = 42;
export const REPLAY_BOTTOM_BAR_H = 74;

/**
 * Interactive Replay Viewer state controller wrapping `ReplaySpectator`.
 * Supports stepping forward/backward, auto-play with speed control,
 * switching between Omniscient Observer and any Player's fog-of-war POV,
 * and live `hashGameState()` checkpoint verification.
 */
export class ReplayViewerController {
  readonly session: ReplaySpectator;
  readonly sourceLabel: string;
  readonly inspector = new SpectatorInspectorState();
  pov: ReplayPov = "observer";
  playing = false;
  speedMultiplier: 1 | 2 | 4 = 1;
  private lastStepAtMs = 0;
  private dragging = false;

  constructor(log: GameReplayLog, sourceLabel = "Replay") {
    this.session = new ReplaySpectator(log);
    this.sourceLabel = sourceLabel;
  }

  getCurrentView(): PlayerView {
    return this.session.getView(this.pov);
  }

  getAvailablePovs(): readonly ReplayPov[] {
    return this.session.getAvailablePovs();
  }

  cyclePov(): void {
    const povs = this.getAvailablePovs();
    const idx = povs.indexOf(this.pov);
    this.pov = povs[(idx + 1) % povs.length]!;
  }

  setPov(pov: ReplayPov): void {
    this.pov = pov;
  }

  togglePlay(nowMs = Date.now()): void {
    this.playing = !this.playing;
    this.lastStepAtMs = nowMs;
  }

  cycleSpeed(): void {
    this.speedMultiplier = this.speedMultiplier === 1 ? 2 : this.speedMultiplier === 2 ? 4 : 1;
  }

  stepForward(): boolean {
    const moved = this.session.stepForward();
    if (!moved) this.playing = false;
    return moved;
  }

  stepBackward(): boolean {
    this.playing = false;
    return this.session.stepBackward();
  }

  jumpToStart(): void {
    this.playing = false;
    this.session.jumpToStep(0);
  }

  jumpToEnd(): void {
    this.playing = false;
    this.session.jumpToStep(this.session.getTotalSteps());
  }

  tick(nowMs = Date.now()): void {
    if (!this.playing) return;
    const intervalMs = Math.floor(800 / this.speedMultiplier);
    if (nowMs - this.lastStepAtMs >= intervalMs) {
      this.lastStepAtMs = nowMs;
      if (!this.session.stepForward()) {
        this.playing = false;
      }
    }
  }

  handleHit(hit: ReplayHudHit): { exit: boolean } {
    switch (hit.kind) {
      case "first":
        this.jumpToStart();
        return { exit: false };
      case "prev":
        this.stepBackward();
        return { exit: false };
      case "toggle_play":
        this.togglePlay();
        return { exit: false };
      case "next":
        this.stepForward();
        return { exit: false };
      case "last":
        this.jumpToEnd();
        return { exit: false };
      case "cycle_speed":
        this.cycleSpeed();
        return { exit: false };
      case "set_pov":
        this.setPov(hit.pov);
        return { exit: false };
      case "open_inspector":
        if (this.inspector.open && this.inspector.tab === hit.tab) this.inspector.close();
        else this.inspector.openTo(hit.tab);
        return { exit: false };
      case "toggle_graphs":
        if (this.inspector.open && this.inspector.tab === "graphs") this.inspector.close();
        else this.inspector.openTo("graphs");
        return { exit: false };
      case "exit":
        return { exit: true };
    }
  }

  processEvents(
    events: readonly SdlEvent[],
    camera: Camera,
    hud: ReplayHudRenderer,
    inspectorRenderer?: SpectatorInspectorRenderer,
  ): { quit: boolean; exitReplay: boolean } {
    const view = this.getCurrentView();

    for (const ev of events) {
      if (ev.type === "quit") return { quit: true, exitReplay: false };
      if (ev.type === "window_resized") {
        camera.resize(ev.width, ev.height);
        continue;
      }

      if (this.inspector.open) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE) {
            this.inspector.close();
          } else if (ev.key === SDLK_I || ev.key === SDLK_F2) {
            if (this.inspector.tab === "overview") this.inspector.close();
            else this.inspector.setTab("overview");
          } else if (ev.key === SDLK_F3 || ev.key === SDLK_U) {
            if (this.inspector.tab === "units") this.inspector.close();
            else this.inspector.setTab("units");
          } else if (ev.key === SDLK_F4) {
            if (this.inspector.tab === "diplomacy") this.inspector.close();
            else this.inspector.setTab("diplomacy");
          } else if (ev.key === SDLK_F9) {
            if (this.inspector.tab === "graphs") this.inspector.close();
            else this.inspector.setTab("graphs");
          } else if (ev.key === SDLK_SPACE) {
            this.togglePlay();
          } else if (ev.key === SDLK_RIGHT) {
            this.stepForward();
          } else if (ev.key === SDLK_LEFT) {
            this.stepBackward();
          } else if (ev.key === SDLK_TAB) {
            this.cyclePov();
          }
        } else if (ev.type === "mouse_wheel" && inspectorRenderer) {
          this.inspector.scrollBy(-ev.y * 36, inspectorRenderer.maxScroll);
        } else if (ev.type === "mouse_down" && ev.button === 1 && inspectorRenderer) {
          const hit = inspectorRenderer.hitTest(ev.x, ev.y);
          if (hit) {
            if (hit.kind === "close") this.inspector.close();
            else if (hit.kind === "tab") this.inspector.setTab(hit.tab);
            else if (hit.kind === "toggle_play") this.togglePlay();
            else if (hit.kind === "step_turn") this.stepForward();
            else if (hit.kind === "step_back") this.stepBackward();
            else if (hit.kind === "cycle_speed") this.cycleSpeed();
            else if (hit.kind === "sort_overview") this.inspector.toggleOverviewSort(hit.col);
            else if (hit.kind === "select_civ") this.setPov(this.pov === hit.playerId ? "observer" : hit.playerId);
            else if (hit.kind === "unit_role_filter") this.inspector.setUnitRoleFilter(hit.filter);
            else if (hit.kind === "toggle_barbarians") this.inspector.toggleBarbarians();
            else if (hit.kind === "locate_unit_cell") {
              const coord = this.inspector.pickNextUnitCoord(view, hit.playerId, hit.unitType);
              if (coord) {
                this.inspector.close();
                camera.centerOn(coord, view.topology);
              }
            } else if (hit.kind === "select_diplo_pair") {
              this.inspector.selectDiploPair(hit.fromPlayerId, hit.toPlayerId);
            } else if (hit.kind === "graph_metric") this.inspector.setGraphMetric(hit.metric);
            else if (hit.kind === "sort_city") this.inspector.toggleCitySort(hit.col);
            else if (hit.kind === "center_coord") {
              this.inspector.close();
              camera.centerOn(hit.coord, view.topology);
            }
          }
        }
        continue;
      }

      if (ev.type === "key_down" && !ev.repeat) {
        if (ev.key === SDLK_ESCAPE) {
          return { quit: false, exitReplay: true };
        } else if (ev.key === SDLK_I || ev.key === SDLK_F2) {
          this.inspector.openTo("overview");
        } else if (ev.key === SDLK_F3 || ev.key === SDLK_U) {
          this.inspector.openTo("units");
        } else if (ev.key === SDLK_F4) {
          this.inspector.openTo("diplomacy");
        } else if (ev.key === SDLK_F9) {
          this.inspector.openTo("graphs");
        } else if (ev.key === SDLK_SPACE) {
          this.togglePlay();
        } else if (ev.key === SDLK_RIGHT) {
          this.stepForward();
        } else if (ev.key === SDLK_LEFT) {
          this.stepBackward();
        } else if (ev.key === SDLK_TAB) {
          this.cyclePov();
        } else if (ev.key === SDLK_W || ev.key === SDLK_UP) {
          camera.pan(0, -120, view.topology);
        } else if (ev.key === SDLK_S || ev.key === SDLK_DOWN) {
          camera.pan(0, 120, view.topology);
        } else if (ev.key === SDLK_A) {
          camera.pan(-120, 0, view.topology);
        } else if (ev.key === SDLK_D) {
          camera.pan(120, 0, view.topology);
        }
      } else if (ev.type === "mouse_wheel") {
        camera.zoomAt(ev.y > 0 ? 1.12 : 0.89, camera.viewportW / 2, camera.viewportH / 2, view.topology);
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = hud.hitTest(ev.x, ev.y);
        if (hit) {
          const res = this.handleHit(hit);
          if (res.exit) return { quit: false, exitReplay: true };
        } else {
          this.dragging = true;
        }
      } else if (ev.type === "mouse_up" && ev.button === 1) {
        this.dragging = false;
      } else if (ev.type === "mouse_motion" && this.dragging) {
        camera.pan(-ev.dx / camera.zoom, -ev.dy / camera.zoom, view.topology);
      }
    }

    return { quit: false, exitReplay: false };
  }
}

export class ReplayHudRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: ReplayHitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): ReplayHudHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
      }
    }
    return null;
  }

  private drawBtn(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    bg: [number, number, number],
    border: [number, number, number],
    hit: ReplayHudHit,
    drawText: DrawTextFn,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 4, y, 240, 246, 255, "small", {
      maxWidth: Math.max(8, w - 8),
      align: "center",
      centerHeight: h,
    });
    this.hitBoxes.push({ x, y, w, h, hit });
  }

  render(
    replay: ReplayViewerController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const session = replay.session;
    const view = replay.getCurrentView();
    const turn = session.getTurn();

    // Top Bar
    sdl.setDrawColor(16, 22, 34, 240);
    sdl.fillRect(0, 0, viewportW, REPLAY_TOP_BAR_H);
    sdl.setDrawColor(70, 95, 135, 255);
    sdl.drawLine(0, REPLAY_TOP_BAR_H, viewportW, REPLAY_TOP_BAR_H);

    drawText(
      `REPLAY | Step ${session.getStepIndex()}/${session.getTotalSteps()} (Turn ${turn})`,
      14,
      11,
      250,
      235,
      165,
    );

    // Hash verification badge
    const hashOk = session.isHashValid();
    const badgeX = 330;
    const badgeW = 240;
    sdl.setDrawColor(hashOk ? 24 : 115, hashOk ? 78 : 28, hashOk ? 44 : 32, 255);
    sdl.fillRect(badgeX, 7, badgeW, 28);
    sdl.setDrawColor(hashOk ? 95 : 235, hashOk ? 225 : 95, hashOk ? 130 : 95, 255);
    sdl.drawRect(badgeX, 7, badgeW, 28);
    const badgeText = hashOk
      ? `HASH VERIFIED (${session.getActualHash()})`
      : `HASH MISMATCH (${session.getActualHash()})`;
    drawText(badgeText, badgeX + 10, 12, hashOk ? 190 : 255, hashOk ? 255 : 195, hashOk ? 205 : 195);

    // POV selector buttons on top right
    const povs = replay.getAvailablePovs();
    let px = viewportW - 14;
    for (let i = povs.length - 1; i >= 0; i--) {
      const p = povs[i]!;
      const label = p === "observer" ? "Omniscient" : `P${p}`;
      const w = p === "observer" ? 98 : 42;
      px -= w;
      const active = replay.pov === p;
      this.drawBtn(
        px,
        7,
        w,
        28,
        label,
        active ? [46, 86, 134] : [28, 36, 52],
        active ? [145, 210, 255] : [75, 92, 124],
        { kind: "set_pov", pov: p },
        drawText,
      );
      px -= 6;
    }

    // Graphs [F9] button to the left of POV buttons
    const graphBtnW = 98;
    px -= graphBtnW;
    this.drawBtn(
      px,
      7,
      graphBtnW,
      28,
      "Graphs [F9]",
      replay.inspector.open ? [46, 86, 134] : [36, 52, 78],
      replay.inspector.open ? [145, 210, 255] : [115, 160, 220],
      { kind: "toggle_graphs" },
      drawText,
    );

    // Bottom transport bar
    const barY = viewportH - REPLAY_BOTTOM_BAR_H;
    sdl.setDrawColor(16, 22, 34, 240);
    sdl.fillRect(0, barY, viewportW, REPLAY_BOTTOM_BAR_H);
    sdl.setDrawColor(70, 95, 135, 255);
    sdl.drawLine(0, barY, viewportW, barY);

    let bx = 16;
    const by = barY + 18;
    this.drawBtn(bx, by, 44, 34, "|<", [34, 46, 68], [115, 145, 190], { kind: "first" }, drawText);
    bx += 52;
    this.drawBtn(bx, by, 54, 34, "< Prev", [34, 46, 68], [115, 145, 190], { kind: "prev" }, drawText);
    bx += 62;
    this.drawBtn(
      bx,
      by,
      96,
      34,
      replay.playing ? "Pause [Spc]" : "Play [Spc]",
      replay.playing ? [118, 78, 32] : [36, 94, 58],
      replay.playing ? [245, 190, 105] : [115, 225, 145],
      { kind: "toggle_play" },
      drawText,
    );
    bx += 104;
    this.drawBtn(bx, by, 62, 34, "Next >", [34, 46, 68], [115, 145, 190], { kind: "next" }, drawText);
    bx += 70;
    this.drawBtn(bx, by, 44, 34, ">|", [34, 46, 68], [115, 145, 190], { kind: "last" }, drawText);
    bx += 54;
    this.drawBtn(
      bx,
      by,
      68,
      34,
      `${replay.speedMultiplier}x Spd`,
      [40, 52, 74],
      [130, 165, 215],
      { kind: "cycle_speed" },
      drawText,
    );

    const povLabel =
      replay.pov === "observer"
        ? "POV: Omniscient"
        : `POV: ${view.players.find((p) => p.id === replay.pov)?.name ?? `Player ${replay.pov}`}`;
    drawText(
      `${povLabel}  |  [Left/Right] Step  [Space] Play  [Tab] Switch POV  [Drag/WASD] Pan`,
      bx + 84,
      by + 9,
      180,
      198,
      224,
    );

    this.drawBtn(
      viewportW - 118,
      by,
      104,
      34,
      "Exit [Esc]",
      [110, 42, 46],
      [220, 120, 125],
      { kind: "exit" },
      drawText,
    );
  }
}
