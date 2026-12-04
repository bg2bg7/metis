import { StrategicAgent, type TurnDecisionTrace } from "@metis/bot";
import type { GameConfig, GameEvent, PlayerView } from "@metis/engine";
import { createMemoryTransportPair, ManualAgentClient, type PlayerAgent } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  BARBARIAN_PLAYER_ID,
  BUILDINGS,
  GOVERNMENTS,
  LEADERS,
  type LeaderId,
  type MapGenParams,
  NATIONS,
  type NationId,
  TECHS,
} from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import {
  createDefaultEventFilters,
  createEmptyEventFilters,
  createMajorEventFilters,
  type EventFeedRenderer,
  type EventFilterKey,
  type EventFilterState,
  type EventLogEntry,
  type EventLogModalRenderer,
  filterEventEntries,
} from "./event-feed";
import type { Camera } from "./hex-projection";
import { getMinimapRect, minimapPixelToHex } from "./minimap";
import { buildMovementTrails, type UnitMovementTrail } from "./movement-trails";
import { defaultSaveDir } from "./platform";
import {
  SDLK_A,
  SDLK_D,
  SDLK_ESCAPE,
  SDLK_F,
  SDLK_F2,
  SDLK_F3,
  SDLK_F4,
  SDLK_F9,
  SDLK_I,
  SDLK_L,
  SDLK_N,
  SDLK_O,
  SDLK_Q,
  SDLK_RIGHT,
  SDLK_S,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_U,
  SDLK_W,
  type Sdl3Context,
  type SdlEvent,
} from "./sdl3";
import { SpectatorDeltaTracker } from "./spectator-deltas";
import { type SpectatorInspectorRenderer, SpectatorInspectorState, type SpectatorTab } from "./spectator-inspector";
import type { TournamentStandingsRenderer } from "./tournament-standings";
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
  readonly hexRadius: number;
  readonly mapGen: MapGenParams;
  readonly maxTurns: number;
  readonly barbarians: boolean;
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
  | { readonly kind: "open_inspector"; readonly tab: SpectatorTab }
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

function spectatorCivLabel(view: PlayerView, playerId: number): string {
  if (playerId === BARBARIAN_PLAYER_ID) return "Barbarians";
  const p = view.players.find((x) => x.id === playerId);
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
  view: PlayerView,
  turn: number,
  id: number,
): EventLogEntry | null {
  switch (ev.type) {
    case "city_founded":
      return {
        id,
        turn,
        category: "city",
        filterKey: "city",
        text: `${spectatorCivLabel(view, ev.ownerId)} founded ${ev.name}`,
        coord: ev.coord,
      };
    case "city_captured": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      const cName = city?.name ?? `City #${ev.cityId}`;
      return {
        id,
        turn,
        category: "combat",
        filterKey: "city_conquest",
        text: `${spectatorCivLabel(view, ev.newOwnerId)} captured ${cName} from ${spectatorCivLabel(view, ev.oldOwnerId)}!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "wonder_built": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "city",
        filterKey: "wonder",
        text: `${spectatorCivLabel(view, ev.ownerId)} built ${BUILDINGS[ev.buildingId].name}!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "tech_researched":
      return {
        id,
        turn,
        category: "tech",
        filterKey: "tech",
        text: `${spectatorCivLabel(view, ev.playerId)} discovered ${TECHS[ev.techId].name}`,
      };
    case "first_contact":
      return {
        id,
        turn,
        category: "diplo",
        filterKey: "diplomacy",
        text: `${spectatorCivLabel(view, ev.playerA)} met ${spectatorCivLabel(view, ev.playerB)}`,
      };
    case "diplomacy_changed": {
      const a = spectatorCivLabel(view, ev.playerA);
      const b = spectatorCivLabel(view, ev.playerB);
      const label = ev.state === "war" ? "WAR!" : ev.state.replace(/_/g, " ").toUpperCase();
      return {
        id,
        turn,
        category: ev.state === "war" ? "combat" : "diplo",
        filterKey: ev.state === "war" ? "war_dec" : "diplomacy",
        text: `${a} & ${b}: ${label}`,
      };
    }
    case "government_changed":
      return {
        id,
        turn,
        category: "info",
        filterKey: "world",
        text: `${spectatorCivLabel(view, ev.playerId)} adopted ${GOVERNMENTS[ev.government].name}`,
      };
    case "nuke_detonated":
      return {
        id,
        turn,
        category: "combat",
        filterKey: "combat",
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
        filterKey: "world",
        text: `${spectatorCivLabel(view, ev.playerId)} launched spaceship (ETA T${ev.arrivalTurn})!`,
      };
    case "player_eliminated":
      return {
        id,
        turn,
        category: "world",
        filterKey: "world",
        text: `${spectatorCivLabel(view, ev.playerId)} has been eliminated!`,
      };
    case "global_warming":
      return {
        id,
        turn,
        category: "world",
        filterKey: "world",
        text: `Global Warming! ${ev.changedTiles} tiles degraded`,
      };
    case "nuclear_winter":
      return {
        id,
        turn,
        category: "world",
        filterKey: "world",
        text: `Nuclear Winter! ${ev.changedTiles} tiles cooled`,
      };
    case "barbarian_camp_cleared":
      return {
        id,
        turn,
        category: "world",
        filterKey: "world",
        text: `${spectatorCivLabel(view, ev.playerId)} cleared Barbarian Camp (+${ev.gold}g)`,
        coord: ev.coord,
      };
    case "game_over": {
      const winner = ev.winnerId != null ? spectatorCivLabel(view, ev.winnerId) : "None";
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

interface TournamentWaiter {
  readonly turnAtStart: number;
  readonly resolve: () => void;
  settled: boolean;
}

/**
 * Live forward-only AI-only Tournament spectator controller.
 * - Runs an authoritative `GameRoom` in-process over memory transports: every AI agent connects
 *   through `ManualAgentClient` and only ever receives its own fog-filtered `PlayerView`.
 * - Spectating is a local `GameRoom` observer callback, so this client never touches authoritative state.
 * - The room's `ReplayRecorder` records every resolved turn for `.metis-replay.json` export.
 */
export class TournamentController {
  readonly config: TournamentConfig;
  readonly room: GameRoom;
  readonly drivers: readonly ManualAgentClient[];
  readonly agentsByPlayerId = new Map<number, StrategicAgent>();
  readonly inspector = new SpectatorInspectorState();
  readonly deltaTracker = new SpectatorDeltaTracker();
  readonly saveDir: string;

  pov: TournamentPov = "observer";
  private lastCivPov = 1;
  /** When in Omniscient ("observer") POV, restricts vision to the union of all players' fog of war (default ON). */
  observerFogOfWar = true;
  playing = false;
  speed: TournamentSpeed = 1;
  statusMessage = "";
  eventLog: EventLogEntry[] = [];
  eventFeedExpanded = true;
  eventFeedScroll = 0;
  eventFilters: EventFilterState = createDefaultEventFilters();
  eventLogModalOpen = false;
  eventLogModalScroll = 0;
  standingsExpanded = true;
  standingsScroll = 0;

  private view: PlayerView | null = null;
  private lastTurnEvents: readonly GameEvent[] = [];
  private nextEventId = 1;
  private lastStepAtMs = 0;
  private stepInFlight = false;
  private draggingMap = false;
  private draggingMinimap = false;
  private readonly updateWaiters = new Set<TournamentWaiter>();
  private readonly readyPromise: Promise<void>;
  private readyResolve: () => void = () => {};
  private cancelReadyTimer: () => void = () => {};

  private constructor(config: TournamentConfig, room: GameRoom, slotCount: number) {
    this.config = config;
    this.room = room;
    this.saveDir = config.saveDir ?? defaultSaveDir();

    const ready = Promise.withResolvers<void>();
    this.readyPromise = ready.promise;
    this.readyResolve = ready.resolve;
    const startTimer = setTimeout(() => {
      ready.reject(new Error("Tournament failed to start: server never broadcast the initial view"));
    }, 5000);
    this.cancelReadyTimer = () => {
      clearTimeout(startTimer);
    };

    this.room.subscribeObserver(({ view, events }) => this.handleObserverUpdate(view, events));

    const drivers: ManualAgentClient[] = [];
    for (let i = 0; i < slotCount; i++) {
      const slot = config.slots[i];
      const pid = i + 1;
      const leaderName = slot?.leaderId ? LEADERS[slot.leaderId].name : undefined;
      const nationName = slot?.nationId ? NATIONS[slot.nationId].name : undefined;
      const agentName = slot?.name ?? (leaderName && nationName ? `${leaderName} (${nationName})` : `AI-${pid}`);
      const brain = new StrategicAgent(agentName, {
        ...(slot?.nationId ? { nationId: slot.nationId } : {}),
        ...(slot?.leaderId ? { leaderId: slot.leaderId } : {}),
        traceEnabled: true,
      });
      this.agentsByPlayerId.set(pid, brain);
      // Slot nation/leader ride on the hello message, so they must reach the server for either brain.
      const agent: PlayerAgent = {
        name: agentName,
        isBot: true,
        ...(slot?.nationId ? { nationId: slot.nationId } : {}),
        ...(slot?.leaderId ? { leaderId: slot.leaderId } : {}),
        decideTurn: (view, events) => brain.decideTurn(view, events),
      };
      const pair = createMemoryTransportPair(`tournament-${pid}`);
      this.room.attachConnection(pair.server);
      drivers.push(new ManualAgentClient(agent, pair.client));
    }
    this.drivers = drivers;

    this.statusMessage = `AI Tournament (${slotCount} civs) — Paused [Space to Play]`;
  }

  /**
   * Boots a local AI tournament: server-owned room, memory-connected agents, observer subscription.
   * Resolves once the room has started and published the first spectator view.
   */
  static async create(config: TournamentConfig): Promise<TournamentController> {
    const slotCount = Math.max(2, Math.min(8, config.slots.length));
    const gameConfig: GameConfig = {
      seed: config.seed,
      hexRadius: config.hexRadius,
      turnMode: "wego",
      maxTurns: config.maxTurns,
      barbarians: config.barbarians,
      mapGen: config.mapGen,
    };
    const room = new GameRoom({
      config: gameConfig,
      minPlayers: slotCount,
      saveDir: config.saveDir ?? defaultSaveDir(),
      autoStartWhenAllReady: true,
    });
    const controller = new TournamentController(config, room, slotCount);
    for (const driver of controller.drivers) driver.start();
    await controller.readyPromise;
    controller.lastCivPov = controller.getAvailablePovs().find((p): p is number => typeof p === "number") ?? 1;
    return controller;
  }

  /** Stops playback and disposes the underlying local GameRoom and bot transports. */
  dispose(): void {
    this.playing = false;
    this.room.dispose();
  }

  private handleObserverUpdate(view: PlayerView, events: readonly GameEvent[]): void {
    this.view = view;
    this.lastTurnEvents = events;

    if (events.length > 0) {
      const eventTurn = Math.max(1, view.turn - 1);
      for (const ev of events) {
        const entry = formatSpectatorImportantEvent(ev, view, eventTurn, this.nextEventId);
        if (!entry) continue;
        this.nextEventId++;
        this.eventLog.unshift(entry);
        if (this.eventLog.length > MAX_TOURNAMENT_EVENT_LOG) {
          this.eventLog.pop();
        }
      }
    }

    const attitudeShiftEvents = this.deltaTracker.ingest(view, () => this.nextEventId++);
    for (const shift of attitudeShiftEvents) {
      this.eventLog.unshift(shift);
      if (this.eventLog.length > MAX_TOURNAMENT_EVENT_LOG) {
        this.eventLog.pop();
      }
    }

    if (view.gameOver) {
      this.playing = false;
      const winner = view.winnerId != null ? view.players.find((p) => p.id === view.winnerId) : undefined;
      const vType = view.victoryType ? view.victoryType.replace(/_/g, " ") : "game over";
      this.statusMessage = winner
        ? `Winner: ${winner.name} (${vType}) on Turn ${view.turn}`
        : `Match complete (${vType}) on Turn ${view.turn}`;
    }

    this.cancelReadyTimer();
    this.cancelReadyTimer = () => {};
    this.readyResolve();

    for (const waiter of [...this.updateWaiters]) {
      if (view.gameOver || view.turn !== waiter.turnAtStart || events.length > 0) {
        waiter.settled = true;
        this.updateWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  }

  private waitForUpdate(turnAtStart: number): { promise: Promise<void>; cancel: () => void } {
    const deferred = Promise.withResolvers<void>();
    const promise = deferred.promise;
    // Keep a handled branch so a cancelled waiter can never surface as an unhandled rejection.
    void promise.catch(() => {});
    const waiter: TournamentWaiter = { turnAtStart, resolve: deferred.resolve, settled: false };
    this.updateWaiters.add(waiter);
    const timer = setTimeout(() => {
      if (waiter.settled) return;
      waiter.settled = true;
      this.updateWaiters.delete(waiter);
      deferred.reject(new Error("Timed out waiting for the server to resolve the turn"));
    }, 10_000);
    return {
      promise,
      cancel: () => {
        clearTimeout(timer);
        if (waiter.settled) return;
        waiter.settled = true;
        this.updateWaiters.delete(waiter);
      },
    };
  }

  getCurrentView(): PlayerView {
    if (!this.view) throw new Error("Tournament has not started yet");
    return this.view;
  }

  getTurn(): number {
    return this.getCurrentView().turn;
  }

  getRecentMovementTrails(view: PlayerView = this.getCurrentView()): readonly UnitMovementTrail[] {
    return buildMovementTrails(this.lastTurnEvents, view);
  }

  getAvailablePovs(): TournamentPov[] {
    return [...this.room.getObserverPovIds(), "observer"];
  }

  getAllDecisionTraces(): ReadonlyMap<number, readonly TurnDecisionTrace[]> {
    const map = new Map<number, readonly TurnDecisionTrace[]>();
    for (const [pid, agent] of this.agentsByPlayerId) {
      map.set(pid, agent.getDecisionTraces());
    }
    return map;
  }

  setPov(pov: TournamentPov): void {
    this.pov = pov;
    if (typeof pov === "number") {
      this.lastCivPov = pov;
    }
    this.room.setObserverPov(pov, this.observerFogOfWar);
  }

  cyclePov(): void {
    const povs = this.getAvailablePovs();
    const idx = povs.indexOf(this.pov);
    this.setPov(povs[(idx + 1) % povs.length]!);
  }

  toggleOmniscient(): void {
    if (this.pov === "observer") {
      this.setPov(this.lastCivPov);
    } else {
      this.setPov("observer");
    }
  }

  toggleObserverFog(): void {
    this.observerFogOfWar = !this.observerFogOfWar;
    this.setPov("observer");
  }

  togglePlay(nowMs = Date.now()): void {
    if (this.getCurrentView().gameOver) {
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

  getFilteredEventLog(): EventLogEntry[] {
    return filterEventEntries(this.eventLog, this.eventFilters);
  }

  toggleEventFeed(): void {
    this.eventFeedExpanded = !this.eventFeedExpanded;
    if (this.eventFeedExpanded) {
      this.eventFeedScroll = 0;
    }
  }

  scrollEventFeed(delta: number): void {
    const maxScroll = Math.max(0, this.getFilteredEventLog().length - 1);
    this.eventFeedScroll = Math.max(0, Math.min(maxScroll, this.eventFeedScroll + delta));
  }

  openEventLogModal(): void {
    this.eventLogModalOpen = true;
    this.eventLogModalScroll = 0;
  }

  closeEventLogModal(): void {
    this.eventLogModalOpen = false;
  }

  toggleEventFilter(key: EventFilterKey): void {
    this.eventFilters = { ...this.eventFilters, [key]: !this.eventFilters[key] };
    this.eventFeedScroll = 0;
    this.eventLogModalScroll = 0;
  }

  applyEventFilterPreset(preset: "all" | "major" | "none"): void {
    this.eventFilters =
      preset === "all"
        ? createDefaultEventFilters()
        : preset === "major"
          ? createMajorEventFilters()
          : createEmptyEventFilters();
    this.eventFeedScroll = 0;
    this.eventLogModalScroll = 0;
  }

  scrollEventLogModal(delta: number, maxScroll: number): void {
    this.eventLogModalScroll = Math.max(0, Math.min(maxScroll, this.eventLogModalScroll + delta));
  }

  toggleStandings(): void {
    this.standingsExpanded = !this.standingsExpanded;
    if (this.standingsExpanded) {
      this.standingsScroll = 0;
    }
  }

  scrollStandings(deltaPx: number, maxScroll: number): void {
    this.standingsScroll = Math.max(0, Math.min(maxScroll, this.standingsScroll + deltaPx));
  }

  toggleInspectorTab(tab: SpectatorTab): void {
    if (this.inspector.open && this.inspector.tab === tab) {
      this.inspector.close();
    } else {
      this.inspector.openTo(tab);
    }
  }

  /** Asks every connected AI agent to commit orders, then waits for the server to resolve the turn. */
  async stepTurn(): Promise<boolean> {
    if (this.stepInFlight) return false;
    if (this.getCurrentView().gameOver) {
      this.playing = false;
      return false;
    }

    this.stepInFlight = true;
    const wait = this.waitForUpdate(this.getCurrentView().turn);
    try {
      await Promise.all(this.drivers.map((driver) => driver.submitTurn()));
      await wait.promise;
      return !this.getCurrentView().gameOver;
    } catch (err) {
      this.playing = false;
      this.statusMessage = `Tournament step failed: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    } finally {
      wait.cancel();
      this.stepInFlight = false;
    }
  }

  /** Asynchronous frame tick — advances at most 1 turn per interval to keep SDL3 60fps responsive. */
  tick(nowMs = Date.now()): boolean {
    if (!this.playing || this.stepInFlight || this.getCurrentView().gameOver) return false;
    const intervalMs = this.speed === 0 ? 16 : this.speed === 4 ? 120 : this.speed === 2 ? 350 : 800;
    if (nowMs - this.lastStepAtMs >= intervalMs) {
      this.lastStepAtMs = nowMs;
      void this.stepTurn();
      return true;
    }
    return false;
  }

  saveReplay(dir = this.saveDir): string {
    const path = this.room.saveReplayToDisk(`tournament-${this.config.seed}-t${this.getCurrentView().turn}`, dir);
    if (!path) throw new Error("Replay recorder unavailable: the tournament has not resolved a turn");
    this.statusMessage = `Saved replay: ${path}`;
    return path;
  }

  handleHit(hit: TournamentHudHit): { exit: boolean } {
    switch (hit.kind) {
      case "toggle_play":
        this.togglePlay();
        return { exit: false };
      case "step_turn":
        this.playing = false;
        void this.stepTurn();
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
      case "open_inspector":
        this.toggleInspectorTab(hit.tab);
        return { exit: false };
      case "toggle_graphs":
        this.toggleInspectorTab("graphs");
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
    inspectorRenderer?: SpectatorInspectorRenderer,
    uiScale = 1.0,
    eventFeed?: EventFeedRenderer,
    standingsRenderer?: TournamentStandingsRenderer,
    eventLogModal?: EventLogModalRenderer,
  ): { quit: boolean; exitTournament: boolean } {
    const view = this.getCurrentView();
    const miniRect = getMinimapRect(uiW, uiH, TOURNAMENT_BOTTOM_BAR_H);

    for (const ev of events) {
      if (ev.type === "quit") return { quit: true, exitTournament: false };
      if (ev.type === "window_resized") {
        camera.resize(ev.width, ev.height);
        continue;
      }

      if (this.eventLogModalOpen) {
        if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_ESCAPE) {
          this.closeEventLogModal();
        } else if (ev.type === "mouse_wheel" && eventLogModal) {
          this.scrollEventLogModal(ev.y > 0 ? -1 : 1, eventLogModal.maxScroll);
        } else if (ev.type === "mouse_down" && ev.button === 1 && eventLogModal) {
          const hit = eventLogModal.hitTest(ev.x, ev.y);
          if (!hit || hit.kind === "close") {
            this.closeEventLogModal();
          } else if (hit.kind === "toggle_filter") {
            this.toggleEventFilter(hit.key);
          } else if (hit.kind === "preset") {
            this.applyEventFilterPreset(hit.preset);
          } else if (hit.kind === "center") {
            camera.centerOn(hit.coord, view.topology);
            this.closeEventLogModal();
          }
        }
        continue;
      }

      if (this.inspector.open) {
        if (ev.type === "key_down" && !ev.repeat) {
          if (ev.key === SDLK_ESCAPE) {
            this.inspector.close();
          } else if (ev.key === SDLK_I || ev.key === SDLK_F2) {
            this.toggleInspectorTab("overview");
          } else if (ev.key === SDLK_F3 || ev.key === SDLK_U) {
            this.toggleInspectorTab("units");
          } else if (ev.key === SDLK_F4) {
            this.toggleInspectorTab("diplomacy");
          } else if (ev.key === SDLK_F9) {
            this.toggleInspectorTab("graphs");
          } else if (ev.key === SDLK_SPACE) {
            this.togglePlay();
          } else if (ev.key === SDLK_RIGHT || ev.key === SDLK_N) {
            this.playing = false;
            void this.stepTurn();
          } else if (ev.key === SDLK_TAB) {
            this.cyclePov();
          } else if (ev.key === SDLK_O) {
            this.toggleOmniscient();
          }
        } else if (ev.type === "mouse_wheel" && inspectorRenderer) {
          this.inspector.scrollBy(-ev.y * 36, inspectorRenderer.maxScroll);
        } else if (ev.type === "mouse_down" && ev.button === 1 && inspectorRenderer) {
          const hit = inspectorRenderer.hitTest(ev.x, ev.y);
          if (hit) {
            if (hit.kind === "close") this.inspector.close();
            else if (hit.kind === "tab") this.inspector.setTab(hit.tab);
            else if (hit.kind === "toggle_play") this.togglePlay();
            else if (hit.kind === "step_turn") {
              this.playing = false;
              void this.stepTurn();
            } else if (hit.kind === "cycle_speed") this.cycleSpeed();
            else if (hit.kind === "sort_overview") this.inspector.toggleOverviewSort(hit.col);
            else if (hit.kind === "select_civ") {
              this.setPov(this.pov === hit.playerId ? "observer" : hit.playerId);
            } else if (hit.kind === "unit_role_filter") this.inspector.setUnitRoleFilter(hit.filter);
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
            } else if (hit.kind === "ai_select_civ") {
              this.inspector.selectAiCiv(hit.playerId);
            } else if (hit.kind === "ai_step_turn") {
              const traces = this.getAllDecisionTraces();
              const pid =
                this.inspector.aiSelectedPlayerId !== null && traces.has(this.inspector.aiSelectedPlayerId)
                  ? this.inspector.aiSelectedPlayerId
                  : ([...traces.keys()].sort((a, b) => a - b)[0] ?? 1);
              const turns = (traces.get(pid) ?? []).map((t) => t.turn);
              this.inspector.stepAiTurn(hit.delta, turns);
            } else if (hit.kind === "ai_latest_turn") {
              this.inspector.resetAiTurnLatest();
            }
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
          } else if (ev.key === SDLK_I || ev.key === SDLK_F2) {
            this.inspector.openTo("overview");
          } else if (ev.key === SDLK_F3 || ev.key === SDLK_U) {
            this.inspector.openTo("units");
          } else if (ev.key === SDLK_F4) {
            this.inspector.openTo("diplomacy");
          } else if (ev.key === SDLK_F9) {
            this.inspector.openTo("graphs");
          } else if (ev.key === SDLK_L) {
            this.toggleStandings();
          } else if (ev.key === SDLK_SPACE) {
            this.togglePlay();
          } else if (ev.key === SDLK_RIGHT || ev.key === SDLK_N) {
            this.playing = false;
            void this.stepTurn();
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
        if (standingsRenderer && this.standingsExpanded && standingsRenderer.isInside(ev.mouseX, ev.mouseY)) {
          this.scrollStandings(-ev.y * 28, standingsRenderer.maxScroll);
          continue;
        }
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
        if (standingsRenderer) {
          const sHit = standingsRenderer.hitTest(ev.x, ev.y);
          if (sHit) {
            if (sHit.kind === "toggle") this.toggleStandings();
            else if (sHit.kind === "select_pov") {
              this.setPov(this.pov === sHit.playerId ? "observer" : sHit.playerId);
            } else if (sHit.kind === "open_inspector") {
              this.inspector.openTo(sHit.tab);
            }
            continue;
          }
        }
        if (eventFeed) {
          const feedHit = eventFeed.hitTest(ev.x, ev.y);
          if (feedHit) {
            if (feedHit.kind === "toggle") this.toggleEventFeed();
            else if (feedHit.kind === "expand") this.openEventLogModal();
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

  render(tournament: TournamentController, viewportW: number, viewportH: number, drawText: DrawTextFn): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const view = tournament.getCurrentView();

    // Top bar
    sdl.setDrawColor(16, 22, 34, 242);
    sdl.fillRect(0, 0, viewportW, TOURNAMENT_TOP_BAR_H);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 200);
    sdl.fillRect(0, 0, viewportW, 2);
    sdl.setDrawColor(70, 95, 135, 255);
    sdl.drawLine(0, TOURNAMENT_TOP_BAR_H, viewportW, TOURNAMENT_TOP_BAR_H);

    const povPlayer =
      typeof tournament.pov === "number" ? view.players.find((p) => p.id === tournament.pov) : undefined;
    const povName =
      tournament.pov === BARBARIAN_PLAYER_ID
        ? "Barbarians"
        : povPlayer?.nationId
          ? NATIONS[povPlayer.nationId].name
          : povPlayer?.name;
    const povBadge =
      tournament.pov === "observer"
        ? tournament.observerFogOfWar
          ? "[OMNISCIENT — SHARED FOG]"
          : "[OMNISCIENT — FULL MAP]"
        : `[FOG POV: ${povName ?? `Civ ${tournament.pov}`}]`;

    drawText(`AI TOURNAMENT | Turn ${view.turn}/${view.maxTurns} | ${povBadge}`, 14, 11, 250, 230, 150, "body", {
      maxWidth: Math.max(120, viewportW - 600),
      shrinkToFit: true,
    });

    const rightStart = viewportW - 586;
    this.drawBtn(
      rightStart,
      7,
      102,
      28,
      "Inspect [I]",
      [52, 74, 118],
      [148, 192, 250],
      { kind: "open_inspector", tab: "overview" },
      drawText,
    );
    this.drawBtn(
      rightStart + 108,
      7,
      86,
      28,
      "Units [F3]",
      [44, 62, 92],
      [125, 168, 232],
      { kind: "open_inspector", tab: "units" },
      drawText,
    );
    this.drawBtn(
      rightStart + 200,
      7,
      88,
      28,
      "Diplo [F4]",
      [64, 48, 96],
      [176, 138, 240],
      { kind: "open_inspector", tab: "diplomacy" },
      drawText,
    );
    this.drawBtn(
      rightStart + 294,
      7,
      94,
      28,
      "Graphs [F9]",
      [42, 64, 104],
      [125, 175, 245],
      { kind: "toggle_graphs" },
      drawText,
    );
    this.drawBtn(
      rightStart + 394,
      7,
      96,
      28,
      "Save Replay",
      [38, 68, 56],
      [110, 195, 150],
      { kind: "save_replay" },
      drawText,
    );
    this.drawBtn(rightStart + 496, 7, 82, 28, "Menu [Esc]", [82, 42, 48], [195, 120, 128], { kind: "exit" }, drawText);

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
    const chipIds = tournament.getAvailablePovs().filter((p): p is number => typeof p === "number");
    let px = 90;
    const maxChipW = Math.min(132, Math.floor((viewportW - 110) / Math.max(1, chipIds.length)) - 6);
    for (const pid of chipIds) {
      const p = view.players.find((x) => x.id === pid);
      const isBarb = pid === BARBARIAN_PLAYER_ID;
      if (!p && !isBarb) continue;
      const alive = p?.alive ?? true;
      const active = tournament.pov === pid;
      const natColor = isBarb
        ? ([198, 46, 54] as const)
        : p?.nationId
          ? NATIONS[p.nationId].color
          : ([110, 155, 220] as const);
      const shortName = isBarb ? "Barbarians" : p?.nationId ? NATIONS[p.nationId].name : (p?.name ?? `Civ ${pid}`);
      const label = alive ? shortName : `${shortName} (X)`;
      const bg: [number, number, number] = active
        ? [
            Math.min(255, Math.floor(natColor[0] * 0.55)),
            Math.min(255, Math.floor(natColor[1] * 0.55)),
            Math.min(255, Math.floor(natColor[2] * 0.55)),
          ]
        : isBarb
          ? [52, 24, 28]
          : alive
            ? [28, 36, 54]
            : [36, 26, 30];
      const border: [number, number, number] = active ? [255, 232, 145] : [natColor[0], natColor[1], natColor[2]];
      this.drawBtn(px, r2y, Math.max(72, maxChipW), 26, label, bg, border, { kind: "set_pov", pov: pid }, drawText);
      px += Math.max(72, maxChipW) + 6;
    }

    // Victory Banner overlay when gameOver
    if (view.gameOver && !tournament.inspector.open) {
      const bw = Math.min(520, viewportW - 40);
      const bh = 112;
      const bx = Math.floor((viewportW - bw) / 2);
      const btop = TOURNAMENT_TOP_BAR_H + 18;
      sdl.setDrawColor(14, 18, 28, 240);
      sdl.fillRect(bx, btop, bw, bh);
      sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
      sdl.drawRect(bx, btop, bw, bh);
      const winner = view.winnerId != null ? view.players.find((p) => p.id === view.winnerId) : undefined;
      const vLabel = view.victoryType ? view.victoryType.replace(/_/g, " ").toUpperCase() : "GAME OVER";
      drawText(`TOURNAMENT COMPLETE — ${vLabel}`, bx + 16, btop + 14, 250, 226, 130, "heading", {
        maxWidth: bw - 32,
        align: "center",
      });
      drawText(
        winner ? `Champion: ${winner.name} (Turn ${view.turn})` : `Finished on Turn ${view.turn}`,
        bx + 16,
        btop + 46,
        225,
        235,
        250,
        "body",
        { maxWidth: bw - 32, align: "center" },
      );
      this.drawBtn(
        bx + 40,
        btop + 74,
        130,
        26,
        "View Graphs [F9]",
        [42, 68, 114],
        [130, 180, 245],
        { kind: "toggle_graphs" },
        drawText,
      );
      this.drawBtn(
        bx + 195,
        btop + 74,
        130,
        26,
        "Save Replay",
        [38, 86, 62],
        [115, 220, 155],
        { kind: "save_replay" },
        drawText,
      );
      this.drawBtn(
        bx + 350,
        btop + 74,
        130,
        26,
        "Main Menu",
        [86, 42, 48],
        [200, 125, 132],
        { kind: "exit" },
        drawText,
      );
    }
  }
}
