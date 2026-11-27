import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HeuristicAgent, StrategicAgent } from "@arete/bot";
import {
  buildObserverView,
  buildPlayerView,
  createGameState,
  ReplayRecorder,
  resolveTurn,
  stringifyReplayLog,
  type GameConfig,
  type GameEvent,
  type GameState,
  type PlayerSetup,
  type PlayerView,
  type TurnOrders,
} from "@arete/engine";
import type { PlayerAgent } from "@arete/protocol";
import {
  BARBARIAN_PLAYER_ID,
  BUILDINGS,
  DEFAULT_DIFFICULTY,
  DIFFICULTY_PRESETS,
  GOVERNMENTS,
  LEADERS,
  NATIONS,
  resolveDifficultyId,
  type DifficultyId,
  type LeaderId,
  type MapGenParams,
  type NationId,
} from "@arete/shared";
import type { DrawTextFn } from "./city-modal";
import { buildMovementTrails, type UnitMovementTrail } from "./movement-trails";
import { EmpireModalState, type EmpireModalRenderer } from "./empire-modal";
import type { EventFeedRenderer, EventLogEntry } from "./event-feed";
import type { Camera } from "./hex-projection";
import { getMinimapRect, minimapPixelToHex } from "./minimap";
import {
  SDLK_A,
  SDLK_D,
  SDLK_ESCAPE,
  SDLK_F,
  SDLK_F9,
  SDLK_N,
  SDLK_O,
  SDLK_Q,
  SDLK_RIGHT,
  SDLK_S,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_W,
  type Sdl3Context,
  type SdlEvent,
} from "./sdl3";
import { UI_THEME } from "./ui-theme";

export type TournamentPov = "observer" | number;
/** 1 = 1x (~800ms/turn), 2 = 2x (~350ms), 4 = 4x (~120ms), 0 = Max (as fast as possible). */
export type TournamentSpeed = 1 | 2 | 4 | 0;

export interface TournamentSlotConfig {
  readonly name?: string;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
}

export interface TournamentConfig {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly wrapX: boolean;
  readonly mapGen: MapGenParams;
  readonly maxTurns: number;
  readonly barbarians: boolean;
  readonly difficulty: DifficultyId;
  readonly slots: readonly TournamentSlotConfig[];
  readonly saveDir?: string;
}

export type TournamentHudHit =
  | { readonly kind: "toggle_play" }
  | { readonly kind: "step_turn" }
  | { readonly kind: "cycle_speed" }
  | { readonly kind: "set_pov"; readonly pov: TournamentPov }
  | { readonly kind: "toggle_omniscient" }
  | { readonly kind: "toggle_observer_fog" }
  | { readonly kind: "toggle_graphs" }
  | { readonly kind: "save_replay" }
  | { readonly kind: "exit" };

interface TournamentHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: TournamentHudHit;
}

export const TOURNAMENT_TOP_BAR_H = 42;
export const TOURNAMENT_BOTTOM_BAR_H = 74;

const SPEEDS: readonly TournamentSpeed[] = [1, 2, 4, 0];
const MAX_TOURNAMENT_EVENT_LOG = 200;

function spectatorCivLabel(state: GameState, playerId: number): string {
  if (playerId === BARBARIAN_PLAYER_ID) return "Barbarians";
  const p = state.players.get(playerId);
  if (!p) return `Civ ${playerId}`;
  return p.nationId ? NATIONS[p.nationId].name : p.name;
}

/**
 * Formats high-signal geopolitical & strategic events for AI Spectator mode.
 * Filters out routine per-turn spam (unit movement, routine builds, minor combat)
 * so spectators see headline milestones with full civ names and click-to-center coordinates.
 */
export function formatSpectatorImportantEvent(
  ev: GameEvent,
  state: GameState,
  turn: number,
  id: number,
): EventLogEntry | null {
  switch (ev.type) {
    case "city_founded":
      return {
        id,
        turn,
        category: "city",
        text: `${spectatorCivLabel(state, ev.ownerId)} founded ${ev.name}`,
        coord: ev.coord,
      };
    case "city_captured": {
      const city = state.cities.get(ev.cityId);
      const cName = city?.name ?? `City #${ev.cityId}`;
      return {
        id,
        turn,
        category: "combat",
        text: `${spectatorCivLabel(state, ev.newOwnerId)} captured ${cName} from ${spectatorCivLabel(state, ev.oldOwnerId)}!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "wonder_built": {
      const city = state.cities.get(ev.cityId);
      return {
        id,
        turn,
        category: "city",
        text: `${spectatorCivLabel(state, ev.ownerId)} built ${BUILDINGS[ev.buildingId].name}!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "first_contact":
      return {
        id,
        turn,
        category: "diplo",
        text: `${spectatorCivLabel(state, ev.playerA)} met ${spectatorCivLabel(state, ev.playerB)}`,
      };
    case "diplomacy_changed": {
      const a = spectatorCivLabel(state, ev.playerA);
      const b = spectatorCivLabel(state, ev.playerB);
      const label = ev.state === "war" ? "WAR!" : ev.state.replace(/_/g, " ").toUpperCase();
      return {
        id,
        turn,
        category: ev.state === "war" ? "combat" : "diplo",
        text: `${a} & ${b}: ${label}`,
      };
    }
    case "government_changed":
      return {
        id,
        turn,
        category: "info",
        text: `${spectatorCivLabel(state, ev.playerId)} adopted ${GOVERNMENTS[ev.government].name}`,
      };
    case "nuke_detonated":
      return {
        id,
        turn,
        category: "combat",
        text: ev.interceptedBySdi
          ? "Nuclear missile intercepted by SDI!"
          : `Nuclear strike! ${ev.destroyedUnitIds.length} units destroyed`,
        coord: ev.coord,
      };
    case "spaceship_launched":
      return {
        id,
        turn,
        category: "world",
        text: `${spectatorCivLabel(state, ev.playerId)} launched spaceship (ETA T${ev.arrivalTurn})!`,
      };
    case "player_eliminated":
      return {
        id,
        turn,
        category: "world",
        text: `${spectatorCivLabel(state, ev.playerId)} has been eliminated!`,
      };
    case "city_disaster":
      return {
        id,
        turn,
        category: "world",
        text: ev.detail,
        coord: ev.coord,
      };
    case "global_warming":
      return {
        id,
        turn,
        category: "world",
        text: `Global Warming! ${ev.changedTiles} tiles degraded`,
      };
    case "nuclear_winter":
      return {
        id,
        turn,
        category: "world",
        text: `Nuclear Winter! ${ev.changedTiles} tiles cooled`,
      };
    case "barbarian_camp_cleared":
      return {
        id,
        turn,
        category: "world",
        text: `${spectatorCivLabel(state, ev.playerId)} cleared Barbarian Camp (+${ev.gold}g)`,
        coord: ev.coord,
      };
    case "game_over": {
      const winner = ev.winnerId != null ? spectatorCivLabel(state, ev.winnerId) : "None";
      const vType = ev.victoryType ? ev.victoryType.replace(/_/g, " ").toUpperCase() : "END";
      return {
        id,
        turn,
        category: "world",
        text: `Game Over (${vType}) — Winner: ${winner}!`,
      };
    }
    default:
      return null;
  }
}

/**
 * Live forward-only AI-only Tournament spectator controller.
 * - Every AI agent receives strictly fog-of-war-filtered `PlayerView` via `buildPlayerView()`.
 * - Starts spectating in Civ 1's fog-of-war POV with instant switching between any AI civ
 *   and an optional Omniscient (No Fog) view.
 * - Records every turn via `ReplayRecorder` for optional `.arete-replay.json` export.
 */
export class TournamentController {
  readonly state: GameState;
  readonly agents: Map<number, PlayerAgent>;
  readonly recorder: ReplayRecorder;
  readonly empireModal = new EmpireModalState();
  readonly saveDir: string;

  pov: TournamentPov;
  private lastCivPov: number;
  /** When in Omniscient ("observer") POV, restricts vision to the union of all players' fog of war (default ON). */
  observerFogOfWar = true;
  playing = false;
  speed: TournamentSpeed = 1;
  statusMessage = "";
  eventLog: EventLogEntry[] = [];
  eventFeedExpanded = true;
  eventFeedScroll = 0;

  private lastTurnEvents: readonly GameEvent[] = [];
  private nextEventId = 1;
  private lastStepAtMs = 0;
  private draggingMap = false;
  private draggingMinimap = false;

  constructor(config: TournamentConfig) {
    const difficulty = resolveDifficultyId(config.difficulty ?? DEFAULT_DIFFICULTY);
    const botBrain = DIFFICULTY_PRESETS[difficulty].botBrain;
    const slotCount = Math.max(2, Math.min(8, config.slots.length));
    this.saveDir = config.saveDir ?? "saves";

    const setups: PlayerSetup[] = [];
    for (let i = 0; i < slotCount; i++) {
      const slot = config.slots[i];
      const pid = i + 1;
      const leaderName = slot?.leaderId ? LEADERS[slot.leaderId].name : undefined;
      const nationName = slot?.nationId ? NATIONS[slot.nationId].name : undefined;
      setups.push({
        id: pid,
        name: slot?.name ?? (leaderName && nationName ? `${leaderName} (${nationName})` : `AI-${pid}`),
        isBot: true,
        ...(slot?.nationId ? { nationId: slot.nationId } : {}),
        ...(slot?.leaderId ? { leaderId: slot.leaderId } : {}),
      });
    }

    const gameConfig: GameConfig = {
      seed: config.seed,
      width: config.width,
      height: config.height,
      wrapX: config.wrapX,
      wrapY: false,
      turnMode: "wego",
      maxTurns: config.maxTurns,
      barbarians: config.barbarians,
      difficulty,
      mapGen: config.mapGen,
    };

    this.state = createGameState(gameConfig, setups);
    this.recorder = new ReplayRecorder(gameConfig, setups, this.state);
    this.agents = new Map();
    for (const pid of this.state.playerOrder) {
      const p = this.state.players.get(pid);
      const agentName = p?.name ?? `AI-${pid}`;
      this.agents.set(
        pid,
        botBrain === "heuristic"
          ? new HeuristicAgent(agentName)
          : new StrategicAgent(agentName, {
              ...(p?.nationId ? { nationId: p.nationId } : {}),
              ...(p?.leaderId ? { leaderId: p.leaderId } : {}),
            }),
      );
    }

    const firstCiv = this.state.playerOrder[0] ?? 1;
    this.pov = "observer";
    this.lastCivPov = firstCiv;
    this.statusMessage = `AI Tournament (${slotCount} civs, ${DIFFICULTY_PRESETS[difficulty].name}) — Paused [Space to Play]`;
  }

  getCurrentView(): PlayerView {
    if (this.pov === "observer") {
      return buildObserverView(this.state, undefined, this.observerFogOfWar);
    }
    if (this.state.players.has(this.pov)) {
      return buildPlayerView(this.state, this.pov);
    }
    return buildObserverView(this.state, undefined, this.observerFogOfWar);
  }

  getRecentMovementTrails(view: PlayerView = this.getCurrentView()): readonly UnitMovementTrail[] {
    return buildMovementTrails(this.lastTurnEvents, view);
  }

  getAvailablePovs(): TournamentPov[] {
    const povs: TournamentPov[] = [...this.state.playerOrder];
    if (this.state.players.has(BARBARIAN_PLAYER_ID)) {
      povs.push(BARBARIAN_PLAYER_ID);
    }
    povs.push("observer");
    return povs;
  }

  setPov(pov: TournamentPov): void {
    this.pov = pov;
    if (typeof pov === "number") {
      this.lastCivPov = pov;
    }
  }

  cyclePov(): void {
    const povs = this.getAvailablePovs();
    const idx = povs.indexOf(this.pov);
    this.setPov(povs[(idx + 1) % povs.length]!);
  }

  toggleOmniscient(): void {
    if (this.pov === "observer") {
      this.pov = this.lastCivPov;
    } else {
      this.pov = "observer";
    }
  }

  toggleObserverFog(): void {
    this.observerFogOfWar = !this.observerFogOfWar;
    if (this.pov !== "observer") {
      this.pov = "observer";
    }
  }

  togglePlay(nowMs = Date.now()): void {
    if (this.state.gameOver) {
      this.playing = false;
      return;
    }
    this.playing = !this.playing;
    this.lastStepAtMs = nowMs;
  }

  cycleSpeed(): void {
    const idx = SPEEDS.indexOf(this.speed);
    this.speed = SPEEDS[(idx + 1) % SPEEDS.length]!;
  }

  getSpeedLabel(): string {
    return this.speed === 0 ? "Max" : `${this.speed}x`;
  }

  toggleEventFeed(): void {
    this.eventFeedExpanded = !this.eventFeedExpanded;
    if (this.eventFeedExpanded) {
      this.eventFeedScroll = 0;
    }
  }

  scrollEventFeed(delta: number): void {
    const maxScroll = Math.max(0, this.eventLog.length - 1);
    this.eventFeedScroll = Math.max(0, Math.min(maxScroll, this.eventFeedScroll + delta));
  }

  /** Advances the live AI-only match by 1 full simultaneous WeGo turn. */
  stepTurn(): boolean {
    if (this.state.gameOver) {
      this.playing = false;
      return false;
    }

    const turnOrders = new Map<number, TurnOrders>();
    const emptyEvents: readonly GameEvent[] = [];
    for (const pid of this.state.playerOrder) {
      const p = this.state.players.get(pid);
      if (!p || !p.alive) continue;
      const agent = this.agents.get(pid);
      if (!agent) continue;
      const fogView = buildPlayerView(this.state, pid);
      const planned = agent.decideTurn(fogView, emptyEvents);
      if (!(planned instanceof Promise)) {
        turnOrders.set(pid, planned);
      }
    }

    const turnNumber = this.state.turn;
    const { events } = resolveTurn(this.state, turnOrders);
    this.lastTurnEvents = events;
    this.recorder.recordTurn(turnNumber, turnOrders, this.state);

    for (const ev of events) {
      const entry = formatSpectatorImportantEvent(ev, this.state, turnNumber, this.nextEventId);
      if (entry) {
        this.nextEventId++;
        this.eventLog.unshift(entry);
        if (this.eventLog.length > MAX_TOURNAMENT_EVENT_LOG) {
          this.eventLog.pop();
        }
      }
    }

    if (this.state.gameOver) {
      this.playing = false;
      const winner = this.state.winnerId != null ? this.state.players.get(this.state.winnerId) : null;
      const vType = this.state.victoryType ? this.state.victoryType.replace(/_/g, " ") : "game over";
      this.statusMessage = winner
        ? `Winner: ${winner.name} (${vType}) on Turn ${this.state.turn}`
        : `Match complete (${vType}) on Turn ${this.state.turn}`;
    }

    return true;
  }

  /** Asynchronous frame tick — advances at most 1 turn per interval to keep SDL3 60fps responsive. */
  tick(nowMs = Date.now()): boolean {
    if (!this.playing || this.state.gameOver) return false;
    const intervalMs =
      this.speed === 0 ? 16 : this.speed === 4 ? 120 : this.speed === 2 ? 350 : 800;
    if (nowMs - this.lastStepAtMs >= intervalMs) {
      this.lastStepAtMs = nowMs;
      return this.stepTurn();
    }
    return false;
  }

  saveReplay(dir = this.saveDir): string {
    mkdirSync(dir, { recursive: true });
    const filename = `tournament-${this.state.config.seed}-t${this.state.turn}.arete-replay.json`;
    const path = join(dir, filename);
    const json = stringifyReplayLog(this.recorder.toReplayLog());
    writeFileSync(path, json, "utf8");
    this.statusMessage = `Saved replay: ${filename}`;
    return path;
  }

  handleHit(hit: TournamentHudHit): { exit: boolean } {
    switch (hit.kind) {
      case "toggle_play":
        this.togglePlay();
        return { exit: false };
      case "step_turn":
        this.playing = false;
        this.stepTurn();
        return { exit: false };
      case "cycle_speed":
        this.cycleSpeed();
        return { exit: false };
      case "set_pov":
        this.setPov(hit.pov);
        return { exit: false };
      case "toggle_omniscient":
        this.toggleOmniscient();
        return { exit: false };
      case "toggle_observer_fog":
        this.toggleObserverFog();
        return { exit: false };
      case "toggle_graphs":
        if (this.empireModal.open) this.empireModal.close();
        else this.empireModal.openTo("graphs");
        return { exit: false };
      case "save_replay":
        try {
          this.saveReplay();
        } catch (err) {
          this.statusMessage = `Save failed: ${err instanceof Error ? err.message : String(err)}`;
        }
        return { exit: false };
      case "exit":
        return { exit: true };
    }
  }

  processEvents(
    events: readonly SdlEvent[],
    camera: Camera,
    hud: TournamentHudRenderer,
    uiW: number,
    uiH: number,
    empireModal?: EmpireModalRenderer,
    uiScale = 1.0,
    eventFeed?: EventFeedRenderer,
  ): { quit: boolean; exitTournament: boolean } {
    const view = this.getCurrentView();
    const miniRect = getMinimapRect(uiW, uiH, TOURNAMENT_BOTTOM_BAR_H);

    for (const ev of events) {
      if (ev.type === "quit") return { quit: true, exitTournament: false };
      if (ev.type === "window_resized") {
        camera.resize(ev.width, ev.height);
        continue;
      }

      if (this.empireModal.open) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE || ev.key === SDLK_F9) {
            this.empireModal.close();
          }
        } else if (ev.type === "mouse_wheel" && empireModal) {
          this.empireModal.scrollBy(-ev.y * 36, empireModal.maxScroll);
        } else if (ev.type === "mouse_down" && ev.button === 1 && empireModal) {
          const hit = empireModal.hitTest(ev.x, ev.y);
          if (hit) {
            if (hit.kind === "close") this.empireModal.close();
            else if (hit.kind === "tab") this.empireModal.setTab(hit.tab);
            else if (hit.kind === "sort_city") this.empireModal.toggleCitySort(hit.col);
            else if (hit.kind === "graph_metric") this.empireModal.setGraphMetric(hit.metric);
          }
        }
        continue;
      }

      if (ev.type === "key_down") {
        // WASD pans the map (arrow keys are intentionally unbound from map movement)
        if (ev.key === SDLK_W) {
          camera.pan(0, 140, view.topology);
          continue;
        } else if (ev.key === SDLK_S) {
          camera.pan(0, -140, view.topology);
          continue;
        } else if (ev.key === SDLK_A) {
          camera.pan(140, 0, view.topology);
          continue;
        } else if (ev.key === SDLK_D) {
          camera.pan(-140, 0, view.topology);
          continue;
        }

        if (!ev.repeat) {
          if (ev.key === SDLK_ESCAPE) {
            return { quit: false, exitTournament: true };
          } else if (ev.key === SDLK_F9) {
            this.empireModal.openTo("graphs");
          } else if (ev.key === SDLK_SPACE) {
            this.togglePlay();
          } else if (ev.key === SDLK_RIGHT || ev.key === SDLK_N) {
            this.playing = false;
            this.stepTurn();
          } else if (ev.key === SDLK_TAB) {
            this.cyclePov();
          } else if (ev.key === SDLK_O) {
            this.toggleOmniscient();
          } else if (ev.key === SDLK_F) {
            this.toggleObserverFog();
          } else if (ev.key === SDLK_Q) {
            this.toggleEventFeed();
          }
        }
      } else if (ev.type === "mouse_wheel") {
        if (eventFeed && this.eventFeedExpanded && eventFeed.isInside(ev.mouseX, ev.mouseY)) {
          this.scrollEventFeed(ev.y > 0 ? -1 : 1);
          continue;
        }
        camera.zoomAt(ev.y > 0 ? 1.12 : 0.89, camera.viewportW / 2, camera.viewportH / 2, view.topology);
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = hud.hitTest(ev.x, ev.y);
        if (hit) {
          const res = this.handleHit(hit);
          if (res.exit) return { quit: false, exitTournament: true };
          continue;
        }
        if (eventFeed) {
          const feedHit = eventFeed.hitTest(ev.x, ev.y);
          if (feedHit) {
            if (feedHit.kind === "toggle") this.toggleEventFeed();
            else if (feedHit.kind === "center") camera.centerOn(feedHit.coord, view.topology);
            continue;
          }
        }
        const miniHex = minimapPixelToHex(ev.x, ev.y, miniRect, view.topology);
        if (miniHex) {
          this.draggingMinimap = true;
          camera.centerOn(miniHex, view.topology);
          continue;
        }
        this.draggingMap = true;
      } else if (ev.type === "mouse_up" && ev.button === 1) {
        this.draggingMap = false;
        this.draggingMinimap = false;
      } else if (ev.type === "mouse_motion") {
        if (this.draggingMinimap) {
          const miniHex = minimapPixelToHex(ev.x, ev.y, miniRect, view.topology);
          if (miniHex) camera.centerOn(miniHex, view.topology);
        } else if (this.draggingMap) {
          camera.pan(ev.dx * uiScale, ev.dy * uiScale, view.topology);
        }
      }
    }

    return { quit: false, exitTournament: false };
  }
}

export class TournamentHudRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: TournamentHitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): TournamentHudHit | null {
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
    bg: readonly [number, number, number],
    border: readonly [number, number, number],
    hit: TournamentHudHit,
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
      shrinkToFit: true,
    });
    this.hitBoxes.push({ x, y, w, h, hit });
  }

  render(
    tournament: TournamentController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const state = tournament.state;

    // Top bar
    sdl.setDrawColor(16, 22, 34, 242);
    sdl.fillRect(0, 0, viewportW, TOURNAMENT_TOP_BAR_H);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 200);
    sdl.fillRect(0, 0, viewportW, 2);
    sdl.setDrawColor(70, 95, 135, 255);
    sdl.drawLine(0, TOURNAMENT_TOP_BAR_H, viewportW, TOURNAMENT_TOP_BAR_H);

    const povPlayer = typeof tournament.pov === "number" ? state.players.get(tournament.pov) : null;
    const povBadge =
      tournament.pov === "observer"
        ? tournament.observerFogOfWar
          ? "[OMNISCIENT — SHARED FOG]"
          : "[OMNISCIENT — FULL MAP]"
        : `[FOG POV: ${povPlayer?.name ?? `Civ ${tournament.pov}`}]`;

    drawText(
      `AI TOURNAMENT | Turn ${state.turn}/${state.config.maxTurns} | ${povBadge}`,
      14,
      11,
      250,
      230,
      150,
      "body",
      { maxWidth: Math.max(120, viewportW - 380), shrinkToFit: true },
    );

    const rightStart = viewportW - 354;
    this.drawBtn(rightStart, 7, 114, 28, "Save Replay", [38, 68, 56], [110, 195, 150], { kind: "save_replay" }, drawText);
    this.drawBtn(rightStart + 122, 7, 108, 28, "Graphs [F9]", [42, 64, 104], [125, 175, 245], { kind: "toggle_graphs" }, drawText);
    this.drawBtn(rightStart + 238, 7, 104, 28, "Menu [Esc]", [82, 42, 48], [195, 120, 128], { kind: "exit" }, drawText);

    // Bottom bar
    const by = viewportH - TOURNAMENT_BOTTOM_BAR_H;
    sdl.setDrawColor(16, 22, 34, 242);
    sdl.fillRect(0, by, viewportW, TOURNAMENT_BOTTOM_BAR_H);
    sdl.setDrawColor(70, 95, 135, 255);
    sdl.drawLine(0, by, viewportW, by);

    // Row 1: Playback controls + status
    const r1y = by + 8;
    this.drawBtn(
      12,
      r1y,
      112,
      26,
      tournament.playing ? "Pause [Space]" : "Play [Space]",
      tournament.playing ? [116, 78, 34] : [38, 96, 62],
      tournament.playing ? [235, 190, 95] : [115, 220, 150],
      { kind: "toggle_play" },
      drawText,
    );
    this.drawBtn(132, r1y, 88, 26, "+1 Turn [N]", [38, 52, 76], [110, 145, 198], { kind: "step_turn" }, drawText);
    this.drawBtn(
      228,
      r1y,
      98,
      26,
      `Speed: ${tournament.getSpeedLabel()}`,
      [44, 56, 82],
      [130, 165, 220],
      { kind: "cycle_speed" },
      drawText,
    );
    this.drawBtn(
      334,
      r1y,
      124,
      26,
      tournament.pov === "observer" ? "Omniscient: ON" : "Omniscient: OFF",
      tournament.pov === "observer" ? [92, 64, 136] : [34, 44, 66],
      tournament.pov === "observer" ? [196, 152, 250] : [100, 128, 172],
      { kind: "toggle_omniscient" },
      drawText,
    );
    this.drawBtn(
      466,
      r1y,
      114,
      26,
      tournament.observerFogOfWar ? "Fog [F]: ON" : "Fog [F]: OFF",
      tournament.observerFogOfWar ? [42, 74, 96] : [58, 42, 68],
      tournament.observerFogOfWar ? [125, 195, 235] : [180, 130, 210],
      { kind: "toggle_observer_fog" },
      drawText,
    );

    if (tournament.statusMessage) {
      drawText(tournament.statusMessage, 592, r1y + 5, 190, 210, 232, "small", {
        maxWidth: Math.max(80, viewportW - 608),
        shrinkToFit: true,
      });
    }

    // Row 2: Per-civ Fog-of-War POV switcher chips (including Barbarians when enabled)
    const r2y = by + 40;
    drawText("POV [Tab]:", 12, r2y + 5, 175, 195, 222, "small");
    const chipIds: number[] = [...state.playerOrder];
    if (state.players.has(BARBARIAN_PLAYER_ID)) {
      chipIds.push(BARBARIAN_PLAYER_ID);
    }
    let px = 90;
    const maxChipW = Math.min(132, Math.floor((viewportW - 110) / Math.max(1, chipIds.length)) - 6);
    for (const pid of chipIds) {
      const p = state.players.get(pid);
      if (!p) continue;
      const isBarb = pid === BARBARIAN_PLAYER_ID;
      const active = tournament.pov === pid;
      const natColor = isBarb
        ? ([198, 46, 54] as const)
        : p.nationId
          ? NATIONS[p.nationId].color
          : ([110, 155, 220] as const);
      const shortName = isBarb ? "Barbarians" : p.nationId ? NATIONS[p.nationId].name : p.name;
      const label = p.alive ? shortName : `${shortName} (X)`;
      const bg: [number, number, number] = active
        ? [Math.min(255, Math.floor(natColor[0] * 0.55)), Math.min(255, Math.floor(natColor[1] * 0.55)), Math.min(255, Math.floor(natColor[2] * 0.55))]
        : isBarb
          ? [52, 24, 28]
          : p.alive
            ? [28, 36, 54]
            : [36, 26, 30];
      const border: [number, number, number] = active
        ? [255, 232, 145]
        : [natColor[0], natColor[1], natColor[2]];
      this.drawBtn(px, r2y, Math.max(72, maxChipW), 26, label, bg, border, { kind: "set_pov", pov: pid }, drawText);
      px += Math.max(72, maxChipW) + 6;
    }

    // Victory Banner overlay when gameOver
    if (state.gameOver && !tournament.empireModal.open) {
      const bw = Math.min(520, viewportW - 40);
      const bh = 112;
      const bx = Math.floor((viewportW - bw) / 2);
      const btop = TOURNAMENT_TOP_BAR_H + 18;
      sdl.setDrawColor(14, 18, 28, 240);
      sdl.fillRect(bx, btop, bw, bh);
      sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
      sdl.drawRect(bx, btop, bw, bh);
      const winner = state.winnerId != null ? state.players.get(state.winnerId) : null;
      const vLabel = state.victoryType ? state.victoryType.replace(/_/g, " ").toUpperCase() : "GAME OVER";
      drawText(`TOURNAMENT COMPLETE — ${vLabel}`, bx + 16, btop + 14, 250, 226, 130, "heading", {
        maxWidth: bw - 32,
        align: "center",
      });
      drawText(
        winner ? `Champion: ${winner.name} (Turn ${state.turn})` : `Finished on Turn ${state.turn}`,
        bx + 16,
        btop + 46,
        225,
        235,
        250,
        "body",
        { maxWidth: bw - 32, align: "center" },
      );
      this.drawBtn(bx + 40, btop + 74, 130, 26, "View Graphs [F9]", [42, 68, 114], [130, 180, 245], { kind: "toggle_graphs" }, drawText);
      this.drawBtn(bx + 195, btop + 74, 130, 26, "Save Replay", [38, 86, 62], [115, 220, 155], { kind: "save_replay" }, drawText);
      this.drawBtn(bx + 350, btop + 74, 130, 26, "Main Menu", [86, 42, 48], [200, 125, 132], { kind: "exit" }, drawText);
    }
  }
}
