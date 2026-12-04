import {
  applyPlayerViewDelta,
  CITY_GOVERNOR_FOCUSES,
  type CityGovernorFocus,
  type CityView,
  canEnterForeignTerritoryFromView,
  type DiplomatActionKind,
  type EffectiveUnitPlan,
  findHexPath,
  type GameEvent,
  getStepMoveCost,
  type InvestigatedCityReport,
  OrderDraft,
  type PlanningPreview,
  type PlayerView,
  type ProductionTarget,
  previewTurnOrders,
  type TileView,
  type TreatyClause,
  type TurnOrders,
  type UnitOrder,
  type UnitView,
  type WorkerTaskKind,
} from "@metis/engine";
import {
  type ClientTransport,
  type LobbyConfigSummary,
  type LobbyPlayerSummary,
  PROTOCOL_VERSION,
  type ServerMessage,
  type SpectatorPovTarget,
  type TurnTimerState,
} from "@metis/protocol";
import {
  BUILDINGS,
  type BuildingId,
  type CivilopediaRef,
  type DialogueTrigger,
  GOVERNMENTS,
  type GovernmentId,
  getAvailableTechs,
  type HexCoord,
  hasSmallWonderBit,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  isSeaClass,
  type LeaderId,
  type NationId,
  SINGLE_MOVE,
  type SpecialistId,
  TECHS,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  type TechId,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import type { SoundEffectId } from "./audio";
import { CivilopediaState } from "./civilopedia-modal";
import { EmpireModalState, type EmpireModalTab } from "./empire-modal";
import {
  createDefaultEventFilters,
  createEmptyEventFilters,
  createMajorEventFilters,
  type EventFilterKey,
  type EventFilterState,
  type EventLogEntry,
  filterEventEntries,
  formatGameEvent,
} from "./event-feed";
import { buildMovementTrails, type UnitMovementTrail } from "./movement-trails";
import { TurnResolutionAnimator } from "./turn-animation";

export interface SpyModalTarget {
  readonly unitId: number;
  readonly targetCityId?: number;
  readonly targetUnitId?: number;
}

/**
 * Discriminated union of mutually exclusive main modals.
 * Civilopedia is intentionally separate so it can stack cleanly on top of any active modal.
 */
export type ActiveModal =
  | { readonly kind: "city"; readonly cityId: number }
  | { readonly kind: "tech" }
  | { readonly kind: "gov" }
  | { readonly kind: "diplo" }
  | { readonly kind: "space" }
  | { readonly kind: "empire" }
  | { readonly kind: "options" }
  | { readonly kind: "keybinds" }
  | { readonly kind: "events" }
  | { readonly kind: "spy"; readonly target: SpyModalTarget }
  | { readonly kind: "investigation"; readonly report: InvestigatedCityReport };

const VETERAN_MULTS = [1.0, 1.5, 1.75, 2.0] as const;

export interface HoverOddsPreview {
  readonly winPct: number;
  readonly attackerName: string;
  readonly defenderName: string;
  readonly isBombard: boolean;
}

export interface MapEventMarker {
  readonly coord: HexCoord;
  readonly kind: "combat_win" | "combat_loss" | "bombard" | "capture" | "founded" | "nuke" | "wonder";
  readonly label: string;
  readonly turn: number;
}

export interface ClientOptions {
  showTileBorders: boolean;
  showNationalBorders: boolean;
  showMinimap: boolean;
  transparentPlanningArrows: boolean;
  showMovementTrails: boolean;
  animateTurnResolution: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  uiScale: number;
  fullscreen: boolean;
}

export interface ProjectedPathMovement {
  /** 0 = arrives on the current turn; N >= 1 = arrives in N turns. */
  readonly arrivalTurns: number;
  /** Remaining movement fragments (SINGLE_MOVE = 3) upon reaching destination. */
  readonly movesLeftOnArrival: number;
}

/**
 * Projects remaining movement fragments and arrival turn count for a planned path
 * strictly from fog-safe `PlayerView` using the engine's exact `getStepMoveCost()`.
 */
export function projectPathMovement(
  view: PlayerView,
  unit: UnitView,
  path: readonly HexCoord[],
): ProjectedPathMovement {
  const maxMoves = UNIT_TYPES[unit.type].moveRate * SINGLE_MOVE;
  let movesLeft = unit.movesLeft;
  let turns = 0;
  let prev: HexCoord = { col: unit.col, row: unit.row };

  for (const step of path) {
    const fromTile = view.tiles[hexToIndex(prev, view.topology)];
    const toTile = view.tiles[hexToIndex(step, view.topology)];
    const rawCost = getStepMoveCost(
      unit.type,
      { terrain: fromTile?.terrain, extras: fromTile?.extras },
      { terrain: toTile?.terrain, extras: toTile?.extras },
    );
    const cost = Number.isFinite(rawCost) ? rawCost : SINGLE_MOVE;
    if (movesLeft <= 0) {
      turns++;
      movesLeft = maxMoves;
    }
    movesLeft = Math.max(0, movesLeft - cost);
    prev = step;
  }

  return { arrivalTurns: turns, movesLeftOnArrival: movesLeft };
}

/**
 * Pure TypeScript WeGo client state & planning controller.
 * Operates strictly on fog-filtered `PlayerView` over `ClientTransport`.
 * All player actions edit a local `OrderDraft` with live `PlanningPreview`,
 * supporting undo, per-unit cancellation, full turn reset, and commit/uncommit.
 */
export class ClientController {
  readonly playerName: string;
  private transport: ClientTransport;
  private seq = 1;

  playerId: number | null = null;
  view: PlayerView | null = null;
  draft: OrderDraft = new OrderDraft(1);
  preview: PlanningPreview | null = null;
  committed = false;
  readyPlayerIds: number[] = [];

  selectedUnitId: number | null = null;
  selectedCityId: number | null = null;
  activeModal: ActiveModal | null = null;
  cityCatalogScroll = 0;
  selectedDiploPlayerId: number | null = null;
  lastDiploEventByPlayer: Map<number, { readonly trigger: DialogueTrigger; readonly turn: number }> = new Map();
  readonly civilopedia = new CivilopediaState();
  readonly empireModal = new EmpireModalState();
  onTextInputChange?: (active: boolean) => void;
  onStateChange?: () => void;
  viewRevision = 0;
  draftRevision = 0;
  stateRevision = 0;
  paradropMode = false;
  options: ClientOptions = {
    showTileBorders: false,
    showNationalBorders: true,
    showMinimap: true,
    transparentPlanningArrows: false,
    showMovementTrails: true,
    animateTurnResolution: true,
    soundEnabled: true,
    soundVolume: 0.8,
    uiScale: 1.0,
    fullscreen: true,
  };
  eventLog: EventLogEntry[] = [];
  recentMapMarkers: MapEventMarker[] = [];
  recentMovementTrails: readonly UnitMovementTrail[] = [];
  readonly turnAnimator = new TurnResolutionAnimator();
  private nextEventLogId = 1;
  eventFeedExpanded = false;
  eventFeedScroll = 0;
  eventFilters: EventFilterState = createDefaultEventFilters();
  eventLogModalScroll = 0;
  onSoundEffect?: (sfx: SoundEffectId) => void;
  onSoundEnabledChange?: (enabled: boolean) => void;
  onSoundVolumeChange?: (volume: number) => void;
  onUiScaleChange?: (scale: number) => void;
  onFullscreenChange?: (fullscreen: boolean) => void;
  onOptionsChange?: (options: Readonly<ClientOptions>) => void;
  onRegenerateMap?: () => void;
  onSaveGame?: () => string | null;
  onReturnToMainMenu?: () => void;
  onReconnectToken?: (token: string, playerId: number) => void;
  onConnectionLost?: () => void;
  onManualReconnect?: () => void;
  hoveredHex: HexCoord | null = null;
  hoverPath: HexCoord[] = [];
  hoverOdds: HoverOddsPreview | null = null;
  statusMessage = "Connecting...";
  onFirstView?: (view: PlayerView) => void;
  private notifiedFirstView = false;

  // v0.8-alpha Multiplayer state (waiting room, reconnect, turn timer, remote spectator)
  reconnectToken: string | null = null;
  isHost = false;
  isSpectator = false;
  spectatorPov: SpectatorPovTarget = "observer";
  spectatorCombinedFog = true;
  lobbyPlayers: readonly LobbyPlayerSummary[] = [];
  lobbyHostPlayerId: number | null = null;
  lobbyConfig: LobbyConfigSummary | null = null;
  lobbyCancelledReason: string | null = null;
  disconnectedPlayerIds: number[] = [];
  turnTimer: {
    readonly turn: number;
    readonly durationSec: number;
    readonly remainingMs: number;
    readonly receivedAtMs: number;
  } | null = null;
  connectionState: "connecting" | "connected" | "disconnected" | "reconnecting" = "connecting";

  private readonly autoReady: boolean;
  private readonly initialReconnectToken?: string;
  private readonly spectatorToken?: string;
  private readonly nationId?: NationId;
  private readonly leaderId?: LeaderId;

  constructor(
    playerName: string,
    transport: ClientTransport,
    opts?: {
      readonly nationId?: NationId;
      readonly leaderId?: LeaderId;
      readonly autoReady?: boolean;
      readonly reconnectToken?: string;
      readonly asSpectator?: boolean;
      readonly spectatorToken?: string;
    },
  ) {
    this.playerName = playerName;
    this.transport = transport;
    this.nationId = opts?.nationId;
    this.leaderId = opts?.leaderId;
    this.autoReady = opts?.autoReady ?? true;
    this.initialReconnectToken = opts?.reconnectToken;
    this.isSpectator = opts?.asSpectator ?? false;
    this.spectatorToken = opts?.spectatorToken;
    this.attachTransportHandlers(transport);
  }

  private attachTransportHandlers(transport: ClientTransport): void {
    transport.onMessage((msg) => {
      if (this.transport !== transport) return;
      this.handleMessage(msg);
    });
    transport.onClose(() => {
      if (this.transport !== transport) return;
      if (this.connectionState !== "disconnected") {
        this.connectionState = "disconnected";
        if (this.lobbyCancelledReason) {
          this.statusMessage = this.lobbyCancelledReason;
        } else if (this.view) {
          this.statusMessage = "Connection lost — attempting to reconnect...";
        } else {
          this.statusMessage = "Disconnected from server.";
        }
        this.notifyStateChange();
        this.onConnectionLost?.();
      }
    });
    transport.onError?.((reason) => {
      if (this.transport !== transport) return;
      this.statusMessage = `Connection error: ${reason}`;
      this.notifyStateChange();
    });
  }

  /** Swaps in a new `ClientTransport` and sends a reconnect `hello` using the stored session token. */
  reattachTransport(nextTransport: ClientTransport): void {
    this.transport = nextTransport;
    this.connectionState = "reconnecting";
    this.statusMessage = "Reconnecting to server...";
    this.attachTransportHandlers(nextTransport);
    this.connect();
    this.notifyStateChange();
  }

  connect(): void {
    const token = this.reconnectToken ?? this.initialReconnectToken;
    this.transport.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: this.playerName,
      isBot: false,
      ...(this.nationId ? { nationId: this.nationId } : {}),
      ...(this.leaderId ? { leaderId: this.leaderId } : {}),
      ...(token && !this.isSpectator ? { reconnectToken: token } : {}),
      ...(this.isSpectator ? { role: "spectator" as const } : {}),
      ...(this.isSpectator && this.spectatorToken ? { spectatorToken: this.spectatorToken } : {}),
    });
  }

  setLobbyReady(ready: boolean): void {
    if (this.view !== null || this.isSpectator) return;
    this.transport.send({ type: "ready", ready });
  }

  setLobbyNationLeader(nationId: NationId | null, leaderId: LeaderId | null): void {
    if (this.view !== null || this.isSpectator) return;
    this.transport.send({ type: "lobby_update", nationId, leaderId });
  }

  requestStartGame(): void {
    if (this.view !== null || !this.isHost) return;
    this.transport.send({ type: "start_game" });
  }

  requestCancelLobby(): void {
    if (this.view !== null || !this.isHost) return;
    this.transport.send({ type: "cancel_lobby" });
  }

  setSpectatorPov(pov: SpectatorPovTarget, combinedFog: boolean): void {
    if (!this.isSpectator) return;
    this.spectatorPov = pov;
    this.spectatorCombinedFog = combinedFog;
    this.transport.send({ type: "set_spectator_pov", pov, combinedFog });
  }

  getRemainingTurnTimerSec(nowMs = Date.now()): number | null {
    if (!this.turnTimer || !this.view || this.view.gameOver) return null;
    if (this.turnTimer.turn !== this.view.turn) return null;
    const elapsed = Math.max(0, nowMs - this.turnTimer.receivedAtMs);
    return Math.max(0, Math.ceil((this.turnTimer.remainingMs - elapsed) / 1000));
  }

  private applyTurnTimer(timer: TurnTimerState | null | undefined): void {
    if (timer === undefined) return;
    if (timer === null) {
      this.turnTimer = null;
      return;
    }
    this.turnTimer = {
      turn: timer.turn,
      durationSec: timer.durationSec,
      remainingMs: timer.remainingMs,
      receivedAtMs: Date.now(),
    };
  }

  notifyStateChange(): void {
    this.stateRevision++;
    this.onStateChange?.();
  }

  hasBlockingModal(): boolean {
    return this.civilopedia.open || this.activeModal !== null;
  }

  private setActiveModal(next: ActiveModal | null): void {
    if (this.activeModal?.kind === "empire" && next?.kind !== "empire") {
      this.empireModal.close();
    }
    this.activeModal = next;
    if (next !== null) {
      this.hoverPath = [];
      this.hoverOdds = null;
    }
    this.notifyStateChange();
  }

  closeActiveModal(): void {
    if (this.civilopedia.open) {
      this.closeCivilopedia();
      return;
    }
    this.setActiveModal(null);
  }

  openCivilopedia(ref?: CivilopediaRef): void {
    this.civilopedia.openTo(ref);
    this.onTextInputChange?.(true);
    this.notifyStateChange();
  }

  closeCivilopedia(): void {
    this.civilopedia.close();
    this.onTextInputChange?.(false);
    this.notifyStateChange();
  }

  toggleCivilopedia(ref?: CivilopediaRef): void {
    if (this.civilopedia.open && !ref) {
      this.closeCivilopedia();
    } else {
      this.openCivilopedia(ref);
    }
  }

  openEmpireModal(tab: EmpireModalTab = "cities"): void {
    this.empireModal.openTo(tab);
    this.setActiveModal({ kind: "empire" });
  }

  closeEmpireModal(): void {
    this.empireModal.close();
    if (this.activeModal?.kind === "empire") {
      this.setActiveModal(null);
    }
  }

  toggleEmpireModal(tab: EmpireModalTab = "cities"): void {
    if (this.activeModal?.kind === "empire" && this.empireModal.tab === tab) {
      this.closeEmpireModal();
    } else {
      this.openEmpireModal(tab);
    }
  }

  cycleCityGovernorFocus(cityId: number): void {
    const view = this.getPreviewView();
    const city = view?.cities.find((c) => c.id === cityId && c.ownerId === view.self.id);
    if (!city?.ownDetails) return;
    const idx = CITY_GOVERNOR_FOCUSES.indexOf(city.ownDetails.governorFocus);
    const next = CITY_GOVERNOR_FOCUSES[(idx + 1) % CITY_GOVERNOR_FOCUSES.length]!;
    this.setCityGovernorFocus(cityId, next);
  }

  requestSaveGame(): boolean {
    if (!this.onSaveGame) {
      this.statusMessage = "Save is only available for local or hosted games (use /save on dedicated servers).";
      return false;
    }
    try {
      const savedPath = this.onSaveGame();
      if (savedPath) {
        this.statusMessage = `Saved game -> ${savedPath}`;
        this.onSoundEffect?.("complete");
        return true;
      }
      this.statusMessage = "Game not started yet — nothing to save.";
      return false;
    } catch (err) {
      this.statusMessage = `Save failed: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    }
  }

  private submitOrders(ready: boolean): void {
    if (!this.view) return;
    const orders: TurnOrders = this.draft.toTurnOrders();
    this.transport.send({
      type: "submit_orders",
      seq: this.seq++,
      turn: this.view.turn,
      orders,
      ready,
    });
  }

  private refreshPreview(): void {
    if (!this.view) {
      this.preview = null;
      return;
    }
    this.preview = previewTurnOrders(this.view, this.draft.toTurnOrders());
    this.viewRevision++;
  }

  private onDraftMutated(message?: string): void {
    if (this.committed) {
      this.committed = false;
      this.submitOrders(false);
    }
    this.draftRevision++;
    this.refreshPreview();
    if (message) this.statusMessage = message;
    this.notifyStateChange();
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "welcome":
        this.playerId = msg.playerId;
        this.connectionState = "connected";
        this.isHost = msg.isHost === true;
        if (msg.isSpectator !== undefined) {
          this.isSpectator = msg.isSpectator;
        }
        if (msg.reconnectToken) {
          this.reconnectToken = msg.reconnectToken;
          this.onReconnectToken?.(msg.reconnectToken, msg.playerId);
        }
        this.statusMessage = msg.isSpectator
          ? `Connected as Spectator (${this.playerName})`
          : msg.reconnected
            ? `Reconnected as ${this.playerName} (Player ${msg.playerId})`
            : `Joined as ${this.playerName} (Player ${msg.playerId})`;
        if (this.autoReady && !this.isSpectator && !msg.reconnected) {
          this.transport.send({ type: "ready", ready: true });
        }
        break;
      case "lobby_state":
        this.lobbyPlayers = msg.players;
        this.lobbyHostPlayerId = msg.hostPlayerId ?? null;
        if (msg.config) this.lobbyConfig = msg.config;
        this.isHost = this.playerId !== null && this.lobbyHostPlayerId === this.playerId;
        if (msg.cancelled) {
          this.lobbyCancelledReason = msg.cancelReason ?? "Lobby cancelled by host";
          this.statusMessage = this.lobbyCancelledReason;
        }
        break;
      case "game_start":
        this.connectionState = "connected";
        this.view = msg.view;
        this.draft.reset(msg.view.turn);
        this.committed = false;
        this.readyPlayerIds = msg.view.players.filter((p) => p.turnReady).map((p) => p.id);
        this.recentMovementTrails = [];
        this.applyTurnTimer(msg.turnTimer);
        if (msg.disconnectedPlayerIds) {
          this.disconnectedPlayerIds = [...msg.disconnectedPlayerIds];
        }
        this.refreshPreview();
        this.statusMessage = this.isSpectator
          ? `Spectating Turn ${msg.view.turn}`
          : `Turn ${msg.view.turn} — Plan orders, then press [Enter] to commit.`;
        if (!this.notifiedFirstView) {
          this.notifiedFirstView = true;
          this.onFirstView?.(msg.view);
        }
        break;
      case "state_update":
        this.applyIncomingStateUpdate(
          msg.view,
          msg.events,
          msg.rejectedOrders,
          msg.turnTimer,
          msg.disconnectedPlayerIds,
        );
        break;
      case "state_delta":
        if (this.view) {
          try {
            const reconstructed = applyPlayerViewDelta(this.view, msg.delta);
            this.applyIncomingStateUpdate(
              reconstructed,
              msg.events,
              msg.rejectedOrders,
              msg.turnTimer,
              msg.disconnectedPlayerIds,
            );
          } catch (err) {
            this.statusMessage = `Sync error: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
        break;
      case "player_connection_update": {
        this.disconnectedPlayerIds = [...msg.disconnectedPlayerIds];
        const pName = this.view?.players.find((p) => p.id === msg.playerId)?.name ?? `Player ${msg.playerId}`;
        this.statusMessage = msg.connected
          ? `${pName} reconnected.`
          : msg.botTakeover
            ? `${pName} disconnected (AI takeover active).`
            : `${pName} disconnected.`;
        break;
      }
      case "turn_timer_update":
        this.applyTurnTimer(msg.timer);
        break;
      case "orders_accepted":
        this.committed = msg.ready;
        this.readyPlayerIds = [...msg.readyPlayerIds];
        this.statusMessage = msg.ready
          ? `Turn ${msg.turn} committed (${msg.readyPlayerIds.length} ready) — press [Enter] to uncommit.`
          : `Turn ${msg.turn} uncommitted — editing orders.`;
        break;
      case "turn_ready_update":
        if (this.view && msg.turn === this.view.turn) {
          this.readyPlayerIds = [...msg.readyPlayerIds];
        }
        break;
      case "orders_rejected":
        this.committed = false;
        this.onSoundEffect?.("error");
        this.statusMessage = `Orders rejected: ${msg.reason}`;
        break;
      case "error":
        this.statusMessage = `Error: ${msg.message}`;
        break;
      default:
        break;
    }
    this.notifyStateChange();
  }

  private applyIncomingStateUpdate(
    nextView: PlayerView,
    events: readonly GameEvent[],
    rejectedOrders?: readonly string[],
    turnTimer?: TurnTimerState | null,
    disconnectedPlayerIds?: readonly number[],
  ): void {
    const msg = { view: nextView, events, rejectedOrders };
    this.applyTurnTimer(turnTimer);
    if (disconnectedPlayerIds) {
      this.disconnectedPlayerIds = [...disconnectedPlayerIds];
    }
    this.view = msg.view;
    this.draft.reset(msg.view.turn);
    this.committed = false;
    this.readyPlayerIds = msg.view.players.filter((p) => p.turnReady).map((p) => p.id);
    this.refreshPreview();
    if (this.selectedUnitId !== null && !msg.view.units.some((u) => u.id === this.selectedUnitId)) {
      this.selectedUnitId = null;
    }
    if (this.selectedCityId !== null && !msg.view.cities.some((c) => c.id === this.selectedCityId)) {
      this.selectedCityId = null;
    }
    if (this.activeModal?.kind === "city") {
      const openCityId = this.activeModal.cityId;
      if (!msg.view.cities.some((c) => c.id === openCityId && c.ownerId === msg.view.self.id)) {
        this.activeModal = null;
      }
    }
    this.recentMapMarkers = [];
    this.recentMovementTrails = buildMovementTrails(msg.events, msg.view);
    if (this.options.animateTurnResolution && msg.view.turn > 1) {
      this.turnAnimator.start(msg.events, msg.view, performance.now());
    } else {
      this.turnAnimator.skip();
    }
    let highPriorityStatus: string | null = null;
    const setHighPriorityStatus = (text: string): void => {
      highPriorityStatus = text;
      this.statusMessage = text;
    };
    const playedSfx = new Set<SoundEffectId>();
    const cueSfx = (sfx: SoundEffectId) => {
      if (!playedSfx.has(sfx)) {
        playedSfx.add(sfx);
        this.onSoundEffect?.(sfx);
      }
    };
    for (const ev of msg.events) {
      const logEntry = formatGameEvent(ev, msg.view, this.nextEventLogId++);
      if (logEntry) {
        this.eventLog.unshift(logEntry);
        if (this.eventLog.length > 100) this.eventLog.pop();
      }
      if (ev.type === "combat_resolved") {
        cueSfx("combat");
        this.recentMapMarkers.push({
          coord: ev.coord,
          kind: ev.attackerWon ? "combat_win" : "combat_loss",
          label: ev.attackerWon ? "ATK WIN" : "DEF HELD",
          turn: msg.view.turn,
        });
        this.statusMessage = ev.attackerWon
          ? `Victory! Attacker survived (${ev.attackerHpLeft} HP)`
          : `Defeat! Defender survived (${ev.defenderHpLeft} HP)`;
      } else if (ev.type === "tile_bombarded") {
        cueSfx("combat");
        this.recentMapMarkers.push({
          coord: ev.coord,
          kind: "bombard",
          label: "BOMBARD",
          turn: msg.view.turn,
        });
      } else if (ev.type === "city_captured") {
        cueSfx("city_captured");
        const capCity = msg.view.cities.find((c) => c.id === ev.cityId);
        if (capCity) {
          this.recentMapMarkers.push({
            coord: { col: capCity.col, row: capCity.row },
            kind: "capture",
            label: "CAPTURED",
            turn: msg.view.turn,
          });
        }
      } else if (ev.type === "city_founded") {
        cueSfx("city_founded");
        this.recentMapMarkers.push({
          coord: ev.coord,
          kind: "founded",
          label: "FOUNDED",
          turn: msg.view.turn,
        });
        this.statusMessage = `Founded ${ev.name}!`;
      } else if (ev.type === "tech_researched") {
        cueSfx("tech");
        setHighPriorityStatus(`Discovered ${TECHS[ev.techId]?.name ?? ev.techId}!`);
      } else if (ev.type === "production_completed" || ev.type === "city_grew") {
        cueSfx("complete");
      } else if (ev.type === "government_changed") {
        cueSfx("fanfare");
        setHighPriorityStatus(`Government changed to ${GOVERNMENTS[ev.government].name}!`);
      } else if (ev.type === "city_disorder") {
        cueSfx("error");
        setHighPriorityStatus(`Civil Disorder in city #${ev.cityId}!`);
      } else if (ev.type === "first_contact") {
        cueSfx("diplomacy");
        const otherId = ev.playerA === msg.view.self.id ? ev.playerB : ev.playerA;
        this.lastDiploEventByPlayer.set(otherId, { trigger: "first_contact", turn: msg.view.turn });
        if (this.selectedDiploPlayerId === null) this.selectedDiploPlayerId = otherId;
        setHighPriorityStatus(`First contact established with a foreign nation! Press [F4] for Diplomacy.`);
      } else if (ev.type === "diplomacy_changed") {
        if (ev.state === "war") cueSfx("war");
        else cueSfx("diplomacy");
        const otherId = ev.playerA === msg.view.self.id ? ev.playerB : ev.playerA;
        const trigger: DialogueTrigger | null =
          ev.state === "war"
            ? "war_declared"
            : ev.state === "cease_fire"
              ? "cease_fire_agreed"
              : ev.state === "armistice" || ev.state === "peace"
                ? "peace_agreed"
                : ev.state === "alliance"
                  ? "alliance_agreed"
                  : null;
        if (trigger) {
          this.lastDiploEventByPlayer.set(otherId, { trigger, turn: msg.view.turn });
        }
        if (ev.state === "war") {
          setHighPriorityStatus(`War declared! Press [F4] for Diplomacy.`);
        }
      } else if (ev.type === "treaty_proposed") {
        cueSfx("diplomacy");
        setHighPriorityStatus(`New treaty proposal received! Press [F4] to review.`);
      } else if (ev.type === "treaty_accepted") {
        cueSfx("diplomacy");
        const otherId = ev.fromPlayerId === msg.view.self.id ? ev.toPlayerId : ev.fromPlayerId;
        this.lastDiploEventByPlayer.set(otherId, { trigger: "treaty_accepted", turn: msg.view.turn });
        setHighPriorityStatus(`Treaty accepted! Press [F4] for Diplomacy.`);
      } else if (ev.type === "treaty_rejected") {
        const otherId = ev.fromPlayerId === msg.view.self.id ? ev.toPlayerId : ev.fromPlayerId;
        this.lastDiploEventByPlayer.set(otherId, { trigger: "treaty_rejected", turn: msg.view.turn });
      } else if (ev.type === "open_borders_changed") {
        cueSfx("diplomacy");
        setHighPriorityStatus(`Open Borders ${ev.active ? "established" : "closed"}.`);
      } else if (ev.type === "city_traded") {
        cueSfx("diplomacy");
        setHighPriorityStatus(`City transferred via treaty!`);
      } else if (ev.type === "trade_route_established") {
        cueSfx("complete");
        this.statusMessage = `Trade route established! +${ev.oneTimeGold}g bonus (+${ev.tradePerTurn} trade/turn)`;
      } else if (ev.type === "embassy_established") {
        cueSfx("diplomacy");
        this.statusMessage = `Embassy established!`;
      } else if (ev.type === "unit_upgraded") {
        cueSfx("promotion");
        this.statusMessage = `Upgraded ${UNIT_TYPES[ev.fromType].name} -> ${UNIT_TYPES[ev.toType].name} (${ev.costGold}g)`;
      } else if (ev.type === "production_bought") {
        cueSfx("complete");
        this.statusMessage = `Rush-bought production for ${ev.costGold}g!`;
      } else if (ev.type === "wonder_built") {
        cueSfx("wonder");
        const wCity = msg.view.cities.find((c) => c.id === ev.cityId);
        if (wCity) {
          this.recentMapMarkers.push({
            coord: { col: wCity.col, row: wCity.row },
            kind: "wonder",
            label: "WONDER",
            turn: msg.view.turn,
          });
        }
        setHighPriorityStatus(`${BUILDINGS[ev.buildingId].name} has been completed!`);
      } else if (ev.type === "nuke_detonated") {
        cueSfx("explosion");
        this.recentMapMarkers.push({
          coord: ev.coord,
          kind: "nuke",
          label: ev.interceptedBySdi ? "SDI BLOCK" : "NUKE!",
          turn: msg.view.turn,
        });
        setHighPriorityStatus(
          ev.interceptedBySdi
            ? `Nuclear missile intercepted by SDI Defense!`
            : `Nuclear strike detonated! (${ev.destroyedUnitIds.length} units destroyed)`,
        );
      } else if (ev.type === "spy_action") {
        setHighPriorityStatus(ev.detail);
      } else if (ev.type === "city_investigated" && ev.viewerId === msg.view.self.id) {
        this.setActiveModal({ kind: "investigation", report: ev.report });
      } else if (ev.type === "unit_crashed_fuel") {
        cueSfx("combat");
        setHighPriorityStatus(`Air unit ran out of fuel and crashed!`);
      } else if (ev.type === "barbarian_camp_cleared" && ev.playerId === this.playerId) {
        cueSfx("complete");
        setHighPriorityStatus(`Barbarian Camp conquered! Plundered +${ev.gold}g!`);
      } else if (ev.type === "tile_pillaged") {
        cueSfx("combat");
        this.statusMessage = `Barbarians pillaged ${ev.extra}!`;
      } else if (ev.type === "spaceship_launched") {
        cueSfx("fanfare");
        setHighPriorityStatus(`Player ${ev.playerId} launched a spaceship (ETA Turn ${ev.arrivalTurn})!`);
      } else if (ev.type === "global_warming") {
        setHighPriorityStatus(`Global Warming! ${ev.changedTiles} tiles degraded.`);
      } else if (ev.type === "nuclear_winter") {
        setHighPriorityStatus(`Nuclear Winter! ${ev.changedTiles} tiles cooled.`);
      } else if (ev.type === "barbarian_ransom" && ev.playerId === this.playerId) {
        cueSfx("complete");
        setHighPriorityStatus(`Captured Barbarian Leader for ${ev.gold}g ransom!`);
      } else if (ev.type === "turn_started") {
        cueSfx("turn");
        if (highPriorityStatus === null) {
          this.statusMessage = `Turn ${ev.turn} — Plan orders & press [Enter] to commit.`;
        }
      } else if (ev.type === "game_over") {
        cueSfx("fanfare");
        const vLabel = ev.victoryType ? ev.victoryType.replace("_", " ").toUpperCase() : "OVER";
        setHighPriorityStatus(
          `Game Over (${vLabel})! Winner(s): ${ev.winnerIds.length > 0 ? ev.winnerIds.map((id) => `Player ${id}`).join(", ") : "None"}`,
        );
      }
    }
    if (msg.rejectedOrders && msg.rejectedOrders.length > 0) {
      for (const reason of msg.rejectedOrders) {
        this.eventLog.unshift({
          id: this.nextEventLogId++,
          turn: msg.view.turn,
          category: "info",
          text: `Order rejected: ${reason}`,
        });
        if (this.eventLog.length > 100) this.eventLog.pop();
      }
      if (msg.rejectedOrders.length === 1) {
        this.statusMessage = `Order rejected: ${msg.rejectedOrders[0]}`;
      } else {
        this.statusMessage = `${msg.rejectedOrders.length} orders rejected (${msg.rejectedOrders[0]})`;
      }
    }
    this.recomputeHover();
  }

  getPreviewView(): PlayerView | null {
    return this.preview?.view ?? this.view;
  }

  selectDiploPlayer(playerId: number): void {
    this.selectedDiploPlayerId = playerId;
  }

  getUnitPlans(): ReadonlyMap<number, EffectiveUnitPlan> {
    return this.preview?.unitPlans ?? new Map();
  }

  getSelectedUnit(): UnitView | null {
    const v = this.getPreviewView();
    if (!v || this.selectedUnitId === null) return null;
    return v.units.find((u) => u.id === this.selectedUnitId) ?? null;
  }

  getSelectedCity(): CityView | null {
    const v = this.getPreviewView();
    if (!v || this.selectedCityId === null) return null;
    return v.cities.find((c) => c.id === this.selectedCityId) ?? null;
  }

  getOpenModalCity(): CityView | null {
    const v = this.getPreviewView();
    if (!v || this.activeModal?.kind !== "city") return null;
    const cityId = this.activeModal.cityId;
    return v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id) ?? null;
  }

  isMyTurn(): boolean {
    if (this.isSpectator || !this.view || this.view.gameOver || !this.view.self.alive) return false;
    return !this.committed;
  }

  canEditOrders(): boolean {
    return Boolean(!this.isSpectator && this.view && !this.view.gameOver && this.view.self.alive);
  }

  /** True when the player must pick a technology before the turn may be committed. */
  needsResearchSelection(): boolean {
    const v = this.getPreviewView();
    if (!v || v.gameOver || !v.self.alive) return false;
    if (v.self.currentResearch !== null) return false;
    return getAvailableTechs(new Set(v.self.knownTechs)).length > 0;
  }

  /** Returns owned manual-worker cities that currently have unassigned citizens. */
  getManualCitiesWithUnassignedCitizens(): CityView[] {
    const v = this.getPreviewView();
    if (!v || v.gameOver || !v.self.alive) return [];
    const result: CityView[] = [];
    for (const c of v.cities) {
      if (c.ownerId !== v.self.id || !c.ownDetails?.manualWorkers) continue;
      const d = c.ownDetails;
      const assigned =
        d.workedTileIndices.length + d.specialists.entertainer + d.specialists.taxman + d.specialists.scientist;
      if (assigned < c.size) {
        result.push(c);
      }
    }
    return result;
  }

  /** True when any manual city has unassigned citizens that must be placed before ending turn. */
  needsManualCitizenAssignment(): boolean {
    return this.getManualCitiesWithUnassignedCitizens().length > 0;
  }

  clearSelection(): void {
    this.selectedUnitId = null;
    this.selectedCityId = null;
    this.paradropMode = false;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  cancelSelectedUnitOrder(): void {
    if (!this.canEditOrders() || this.selectedUnitId === null) return;
    this.draft.clearUnitOrder(this.selectedUnitId, true);
    const cancelled = this.view?.units.find((u) => u.id === this.selectedUnitId);
    this.onDraftMutated(
      cancelled?.workerTask
        ? `Cancelled ${cancelled.workerTask.kind} task for unit #${this.selectedUnitId}.`
        : `Cleared order for unit #${this.selectedUnitId}.`,
    );
  }

  canUndo(): boolean {
    return this.canEditOrders() && this.draft.canUndo();
  }

  canRedo(): boolean {
    return this.canEditOrders() && this.draft.canRedo();
  }

  undoLastOrder(): void {
    if (!this.canEditOrders()) return;
    if (this.draft.undo()) {
      this.onDraftMutated("Undid last planned order.");
    } else {
      this.statusMessage = "Nothing to undo.";
    }
  }

  redoLastOrder(): void {
    if (!this.canEditOrders()) return;
    if (this.draft.redo()) {
      this.onDraftMutated("Redid planned order.");
    } else {
      this.statusMessage = "Nothing to redo.";
    }
  }

  skipTurnAnimation(): boolean {
    if (!this.turnAnimator.isActive()) return false;
    this.turnAnimator.skip();
    this.notifyStateChange();
    return true;
  }

  resetTurn(): void {
    if (!this.canEditOrders() || !this.view) return;
    this.draft.reset(this.view.turn);
    this.onDraftMutated(`Turn ${this.view.turn} orders reset.`);
  }

  toggleCommitTurn(): void {
    if (!this.canEditOrders()) return;
    const nextReady = !this.committed;
    if (nextReady && this.needsResearchSelection()) {
      this.statusMessage = "Research required — select a technology [F3] before committing the turn.";
      return;
    }
    const unassignedCities = nextReady ? this.getManualCitiesWithUnassignedCitizens() : [];
    if (unassignedCities.length > 0) {
      const first = unassignedCities[0]!;
      this.statusMessage = `Unassigned citizens in ${first.name} — assign all citizens before committing the turn.`;
      return;
    }
    this.committed = nextReady;
    this.submitOrders(nextReady);
  }

  /** Backward-compatible alias for committing the turn. */
  endTurn(): void {
    this.toggleCommitTurn();
  }

  openCityModal(cityId: number): void {
    const v = this.getPreviewView();
    if (!v) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city) return;
    this.selectedCityId = city.id;
    this.selectedUnitId = null;
    this.setActiveModal({ kind: "city", cityId: city.id });
  }

  closeCityModal(): void {
    if (this.activeModal?.kind === "city") this.setActiveModal(null);
  }

  openOptionsModal(): void {
    this.setActiveModal({ kind: "options" });
  }

  closeOptionsModal(): void {
    if (this.activeModal?.kind === "options") this.setActiveModal(null);
  }

  toggleOptionsModal(): void {
    if (this.activeModal?.kind === "options") this.closeOptionsModal();
    else this.openOptionsModal();
  }

  openKeybindsModal(): void {
    this.setActiveModal({ kind: "keybinds" });
  }

  closeKeybindsModal(): void {
    if (this.activeModal?.kind === "keybinds") this.setActiveModal(null);
  }

  toggleKeybindsModal(): void {
    if (this.activeModal?.kind === "keybinds") this.closeKeybindsModal();
    else this.openKeybindsModal();
  }

  openTechModal(): void {
    this.setActiveModal({ kind: "tech" });
  }

  closeTechModal(): void {
    if (this.activeModal?.kind === "tech") this.setActiveModal(null);
  }

  toggleTechModal(): void {
    if (this.activeModal?.kind === "tech") this.closeTechModal();
    else this.openTechModal();
  }

  openGovModal(): void {
    this.setActiveModal({ kind: "gov" });
  }

  closeGovModal(): void {
    if (this.activeModal?.kind === "gov") this.setActiveModal(null);
  }

  toggleGovModal(): void {
    if (this.activeModal?.kind === "gov") this.closeGovModal();
    else this.openGovModal();
  }

  openDiploModal(): void {
    this.setActiveModal({ kind: "diplo" });
  }

  closeDiploModal(): void {
    if (this.activeModal?.kind === "diplo") this.setActiveModal(null);
  }

  toggleDiploModal(): void {
    if (this.activeModal?.kind === "diplo") this.closeDiploModal();
    else this.openDiploModal();
  }

  openSpaceModal(): void {
    this.setActiveModal({ kind: "space" });
  }

  closeSpaceModal(): void {
    if (this.activeModal?.kind === "space") this.setActiveModal(null);
  }

  toggleSpaceModal(): void {
    if (this.activeModal?.kind === "space") this.closeSpaceModal();
    else this.openSpaceModal();
  }

  toggleLaunchSpaceship(): void {
    if (!this.canEditOrders() || !this.view?.self.spaceship.canLaunch) return;
    const currentlyQueued = Boolean(this.draft.toTurnOrders().empire?.launchSpaceship);
    this.draft.patchEmpireOrder({ launchSpaceship: !currentlyQueued });
    this.onDraftMutated(
      !currentlyQueued ? "Queued Spaceship Launch for turn resolution!" : "Canceled queued Spaceship Launch.",
    );
  }

  proposeTreaty(toPlayerId: number, clauses: readonly TreatyClause[]): void {
    if (!this.canEditOrders()) return;
    this.draft.addProposeTreaty(toPlayerId, clauses);
    this.onDraftMutated("Queued treaty proposal for turn resolution.");
  }

  respondTreaty(treatyId: number, accept: boolean): void {
    if (!this.canEditOrders()) return;
    this.draft.addRespondTreaty(treatyId, accept);
    this.onDraftMutated(accept ? "Queued treaty acceptance." : "Queued treaty rejection.");
  }

  declareWar(targetPlayerId: number): void {
    if (!this.canEditOrders()) return;
    this.draft.addDeclareWar(targetPlayerId);
    this.onDraftMutated(`Queued war declaration against Player ${targetPlayerId}.`);
  }

  cancelOpenBorders(targetPlayerId: number): void {
    if (!this.canEditOrders()) return;
    this.draft.addCancelOpenBorders(targetPlayerId);
    this.onDraftMutated(`Queued closing Open Borders with Player ${targetPlayerId}.`);
  }

  removeQueuedTreatyProposal(index: number): void {
    if (!this.canEditOrders()) return;
    this.draft.removeProposeTreaty(index);
    this.onDraftMutated("Removed queued treaty proposal.");
  }

  removeQueuedDeclareWar(targetPlayerId: number): void {
    if (!this.canEditOrders()) return;
    this.draft.removeDeclareWar(targetPlayerId);
    this.onDraftMutated("Removed queued war declaration.");
  }

  removeQueuedCancelOpenBorders(targetPlayerId: number): void {
    if (!this.canEditOrders()) return;
    this.draft.removeCancelOpenBorders(targetPlayerId);
    this.onDraftMutated("Removed queued Open Borders cancellation.");
  }

  establishAdjacentAction(): void {
    if (!this.view || !this.canEditOrders()) return;
    const unit = this.getSelectedUnit();
    if (!unit) return;
    const uDef = UNIT_TYPES[unit.type];
    const foreignCity = this.view.cities.find(
      (c) => c.ownerId !== this.view!.self.id && hexDistance(unit, c, this.view!.topology) <= 1,
    );
    if (!foreignCity) {
      this.statusMessage = "Move adjacent to a foreign city first.";
      return;
    }
    if (uDef.canEstablishTradeRoute) {
      this.draft.setUnitOrder({
        unitId: unit.id,
        action: { kind: "establish_trade_route", targetCityId: foreignCity.id },
      });
      this.onDraftMutated(`Queued Trade Route to ${foreignCity.name}.`);
    } else if (uDef.canEstablishEmbassy) {
      this.draft.setUnitOrder({
        unitId: unit.id,
        action: { kind: "establish_embassy", targetCityId: foreignCity.id },
      });
      this.onDraftMutated(`Queued Embassy in ${foreignCity.name}.`);
    }
  }

  adjustTaxRate(rate: "tax" | "luxury" | "science", delta: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const self = v.self;
    if (self.government === "anarchy") return;
    const maxRate = GOVERNMENTS[self.government].maxRatePct;

    let tax = self.taxRate;
    let lux = self.luxuryRate;
    let sci = self.scienceRate;

    const cur = rate === "tax" ? tax : rate === "luxury" ? lux : sci;
    const next = Math.max(0, Math.min(maxRate, cur + delta));
    const actualDelta = next - cur;
    if (actualDelta === 0) return;

    if (rate === "tax") tax = next;
    else if (rate === "luxury") lux = next;
    else sci = next;

    let rem = -actualDelta;
    const others: Array<"tax" | "luxury" | "science"> =
      rate === "tax" ? ["science", "luxury"] : rate === "luxury" ? ["science", "tax"] : ["tax", "luxury"];
    for (const o of others) {
      if (rem === 0) break;
      const val = o === "tax" ? tax : o === "luxury" ? lux : sci;
      const clamped = Math.max(0, Math.min(maxRate, val + rem));
      const diff = clamped - val;
      if (o === "tax") tax = clamped;
      else if (o === "luxury") lux = clamped;
      else sci = clamped;
      rem -= diff;
    }

    if (tax + lux + sci === 100) {
      this.draft.patchEmpireOrder({ taxRates: { tax, luxury: lux, science: sci } });
      this.onDraftMutated(`Planned rates: Tax ${tax}% / Lux ${lux}% / Sci ${sci}%`);
    }
  }

  startRevolution(targetGovernment: Exclude<GovernmentId, "anarchy">): void {
    if (!this.canEditOrders()) return;
    this.draft.patchEmpireOrder({ revolution: targetGovernment });
    this.onDraftMutated(`Queued revolution toward ${GOVERNMENTS[targetGovernment].name}.`);
  }

  adjustCitySpecialist(cityId: number, kind: SpecialistId, delta: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;
    const sp = { ...city.ownDetails.specialists };
    const worked = [...city.ownDetails.workedTileIndices];
    const nextVal = sp[kind] + delta;
    if (nextVal < 0) return;

    if (delta > 0) {
      const curSpecTotal = sp.entertainer + sp.taxman + sp.scientist;
      if (curSpecTotal + delta > city.size) return;
      sp[kind] = nextVal;
      // Consume free unassigned citizens first; only unwork a tile if all citizens were already assigned
      while (worked.length + (sp.entertainer + sp.taxman + sp.scientist) > city.size && worked.length > 0) {
        worked.pop();
      }
    } else if (delta < 0) {
      // Lowering a specialist frees that citizen as unassigned (manual assignment required before End Turn)
      sp[kind] = nextVal;
    }

    this.draft.patchCityOrder(cityId, { workedTileIndices: worked, specialists: sp });
    this.onDraftMutated();
  }

  setResearch(techId: TechId): void {
    if (!this.canEditOrders()) return;
    this.draft.patchEmpireOrder({ research: techId });
    this.onDraftMutated(`Planned research: ${TECHS[techId]?.name ?? techId}`);
  }

  setResearchGoal(techId: TechId | null): void {
    if (!this.canEditOrders()) return;
    this.draft.patchEmpireOrder({ researchGoal: techId });
    this.onDraftMutated(techId ? `Planned research goal: ${TECHS[techId]?.name ?? techId}` : "Cleared research goal.");
  }

  toggleTileBorders(): void {
    this.options.showTileBorders = !this.options.showTileBorders;
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Tile borders: ${this.options.showTileBorders ? "ON" : "OFF"}`;
  }

  toggleNationalBorders(): void {
    this.options.showNationalBorders = !this.options.showNationalBorders;
    this.onOptionsChange?.(this.options);
    this.statusMessage = `National borders: ${this.options.showNationalBorders ? "ON" : "OFF"}`;
  }

  toggleMinimap(): void {
    this.options.showMinimap = !this.options.showMinimap;
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Minimap: ${this.options.showMinimap ? "ON" : "OFF"}`;
  }

  toggleTransparentPlanningArrows(): void {
    this.options.transparentPlanningArrows = !this.options.transparentPlanningArrows;
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Planning arrows: ${this.options.transparentPlanningArrows ? "Transparent" : "Opaque"}`;
  }

  toggleMovementTrails(): void {
    this.options.showMovementTrails = !this.options.showMovementTrails;
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Movement trails: ${this.options.showMovementTrails ? "ON" : "OFF"}`;
  }

  toggleAnimateTurnResolution(): void {
    this.options.animateTurnResolution = !this.options.animateTurnResolution;
    if (!this.options.animateTurnResolution) {
      this.turnAnimator.skip();
    }
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Turn animations: ${this.options.animateTurnResolution ? "ON" : "OFF"}`;
  }

  toggleSound(): void {
    this.options.soundEnabled = !this.options.soundEnabled;
    this.onSoundEnabledChange?.(this.options.soundEnabled);
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Sound effects: ${this.options.soundEnabled ? "ON" : "OFF"}`;
  }

  setSoundVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
    this.options.soundVolume = clamped;
    if (clamped > 0 && !this.options.soundEnabled) {
      this.options.soundEnabled = true;
      this.onSoundEnabledChange?.(true);
    }
    this.onSoundVolumeChange?.(clamped);
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Sound volume: ${Math.round(clamped * 100)}%`;
  }

  adjustSoundVolume(delta: number): void {
    this.setSoundVolume(this.options.soundVolume + delta);
  }

  setUiScale(scale: number): void {
    const snapped = Math.max(0.75, Math.min(2.0, Math.round(scale * 20) / 20));
    this.options.uiScale = snapped;
    this.onUiScaleChange?.(snapped);
    this.onOptionsChange?.(this.options);
    this.statusMessage = `UI Scale: ${Math.round(snapped * 100)}%`;
  }

  adjustUiScale(delta: number): void {
    this.setUiScale(this.options.uiScale + delta);
  }

  toggleFullscreen(): void {
    this.options.fullscreen = !this.options.fullscreen;
    this.onFullscreenChange?.(this.options.fullscreen);
    this.onOptionsChange?.(this.options);
    this.statusMessage = `Display: ${this.options.fullscreen ? "Fullscreen" : "Windowed"}`;
  }

  playTestSound(): void {
    if (!this.options.soundEnabled) {
      this.statusMessage = "Audio is muted — unmute to test sound.";
      return;
    }
    this.onSoundEffect?.("complete");
    this.statusMessage = `Test sound (${Math.round(this.options.soundVolume * 100)}%)`;
  }

  applyOptions(opts: Partial<ClientOptions>): void {
    if (typeof opts.showTileBorders === "boolean") this.options.showTileBorders = opts.showTileBorders;
    if (typeof opts.showNationalBorders === "boolean") this.options.showNationalBorders = opts.showNationalBorders;
    if (typeof opts.showMinimap === "boolean") this.options.showMinimap = opts.showMinimap;
    if (typeof opts.transparentPlanningArrows === "boolean") {
      this.options.transparentPlanningArrows = opts.transparentPlanningArrows;
    }
    if (typeof opts.showMovementTrails === "boolean") {
      this.options.showMovementTrails = opts.showMovementTrails;
    }
    if (typeof opts.animateTurnResolution === "boolean") {
      this.options.animateTurnResolution = opts.animateTurnResolution;
      if (!opts.animateTurnResolution) {
        this.turnAnimator.skip();
      }
    }
    if (typeof opts.soundEnabled === "boolean") {
      this.options.soundEnabled = opts.soundEnabled;
      this.onSoundEnabledChange?.(opts.soundEnabled);
    }
    if (typeof opts.soundVolume === "number") {
      const clamped = Math.max(0, Math.min(1, Math.round(opts.soundVolume * 100) / 100));
      this.options.soundVolume = clamped;
      this.onSoundVolumeChange?.(clamped);
    }
    if (typeof opts.uiScale === "number") {
      const snapped = Math.max(0.75, Math.min(2.0, Math.round(opts.uiScale * 20) / 20));
      this.options.uiScale = snapped;
      this.onUiScaleChange?.(snapped);
    }
    if (typeof opts.fullscreen === "boolean") {
      this.options.fullscreen = opts.fullscreen;
    }
  }

  canRegenerateMap(): boolean {
    return Boolean(this.onRegenerateMap) && (this.view?.turn ?? 0) === 1;
  }

  requestRegenerateMap(): boolean {
    if (!this.canRegenerateMap()) return false;
    this.closeOptionsModal();
    this.onRegenerateMap?.();
    return true;
  }

  getSelectionCoord(): HexCoord | null {
    const unit = this.getSelectedUnit();
    if (unit) return { col: unit.col, row: unit.row };
    const city = this.getSelectedCity();
    if (city) return { col: city.col, row: city.row };
    if (!this.view) return null;
    const ownCity = this.view.cities.find((c) => c.ownerId === this.view!.self.id);
    if (ownCity) return { col: ownCity.col, row: ownCity.row };
    const ownUnit = this.view.units.find((u) => u.ownerId === this.view!.self.id);
    return ownUnit ? { col: ownUnit.col, row: ownUnit.row } : null;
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

  scrollEventFeed(deltaRows: number): void {
    const maxScroll = Math.max(0, this.getFilteredEventLog().length - 8);
    this.eventFeedScroll = Math.max(0, Math.min(maxScroll, this.eventFeedScroll + deltaRows));
  }

  openEventLogModal(): void {
    this.eventLogModalScroll = 0;
    this.setActiveModal({ kind: "events" });
  }

  closeEventLogModal(): void {
    if (this.activeModal?.kind === "events") {
      this.setActiveModal(null);
    }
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

  scrollEventLogModal(deltaRows: number, maxScroll: number): void {
    this.eventLogModalScroll = Math.max(0, Math.min(maxScroll, this.eventLogModalScroll + deltaRows));
  }

  selectUnitById(unitId: number): void {
    const v = this.getPreviewView();
    if (!v) return;
    const u = v.units.find((unit) => unit.id === unitId && unit.ownerId === v.self.id);
    if (!u) return;
    this.selectedUnitId = u.id;
    this.selectedCityId = null;
    this.paradropMode = false;
    this.recomputeHover();
  }

  getUnitsAtSelectedHex(): UnitView[] {
    const v = this.getPreviewView();
    if (!v) return [];
    const selUnit = this.getSelectedUnit();
    const selCity = this.getSelectedCity();
    const coord = selUnit
      ? { col: selUnit.col, row: selUnit.row }
      : selCity
        ? { col: selCity.col, row: selCity.row }
        : null;
    if (!coord) return [];
    return v.units
      .filter((u) => u.col === coord.col && u.row === coord.row && u.transportId == null)
      .sort((a, b) => (a.ownerId === v.self.id ? -1 : 1) - (b.ownerId === v.self.id ? -1 : 1) || a.id - b.id);
  }

  toggleUnitAutomation(): void {
    if (!this.canEditOrders()) return;
    const unit = this.getSelectedUnit();
    if (!unit) return;
    const currentPlan = this.getUnitPlans().get(unit.id);
    if (currentPlan?.autoMode) {
      this.draft.clearUnitOrder(unit.id, true);
      this.onSoundEffect?.("order");
      this.onDraftMutated(`Cleared automation for ${UNIT_TYPES[unit.type].name} #${unit.id}.`);
      return;
    }
    const isWorker = unit.type === "settlers" || unit.type === "workers" || unit.type === "engineers";
    const actionKind = isWorker ? "auto_worker" : "auto_explore";
    this.draft.setUnitOrder({ unitId: unit.id, action: { kind: actionKind } });
    this.onSoundEffect?.("order");
    this.onDraftMutated(
      isWorker
        ? `Enabled Auto-Worker for ${UNIT_TYPES[unit.type].name} #${unit.id}.`
        : `Enabled Auto-Explore for ${UNIT_TYPES[unit.type].name} #${unit.id}.`,
    );
  }

  toggleAutoConnect(): void {
    if (!this.canEditOrders()) return;
    const unit = this.getSelectedUnit();
    if (!unit || !UNIT_TYPES[unit.type].canWorkTiles) return;
    const currentPlan = this.getUnitPlans().get(unit.id);
    if (currentPlan?.autoMode === "connect") {
      this.draft.clearUnitOrder(unit.id, true);
      this.onSoundEffect?.("order");
      this.onDraftMutated(`Cleared Auto-Connect for ${UNIT_TYPES[unit.type].name} #${unit.id}.`);
      return;
    }
    this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_connect" } });
    this.onSoundEffect?.("order");
    this.onDraftMutated(`Enabled Auto-Connect for ${UNIT_TYPES[unit.type].name} #${unit.id}.`);
  }

  disbandSelectedUnit(): void {
    if (!this.canEditOrders()) return;
    const unit = this.getSelectedUnit();
    if (!unit) return;
    this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "disband" } });
    this.onSoundEffect?.("order");
    this.onDraftMutated(`Queued Disband for ${UNIT_TYPES[unit.type].name} #${unit.id}.`);
  }

  setSelectedUnitHomeCity(): void {
    if (!this.canEditOrders() || !this.view) return;
    const unit = this.getSelectedUnit();
    if (!unit) return;
    const ownCityHere = this.view.cities.find(
      (c) => c.ownerId === this.view!.self.id && c.col === unit.col && c.row === unit.row,
    );
    if (!ownCityHere) {
      this.onDraftMutated("Unit must be inside a friendly city to set home city.");
      return;
    }
    this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "set_home_city" } });
    this.onSoundEffect?.("order");
    this.onDraftMutated(`Queued Set Home City (${ownCityHere.name}) for ${UNIT_TYPES[unit.type].name} #${unit.id}.`);
  }

  selectHex(coord: HexCoord): void {
    if (!this.view) return;
    const ownUnitsHere = this.view.units.filter(
      (u) => u.ownerId === this.view!.self.id && u.col === coord.col && u.row === coord.row,
    );
    const ownCityHere = this.view.cities.find(
      (c) => c.ownerId === this.view!.self.id && c.col === coord.col && c.row === coord.row,
    );

    if (ownUnitsHere.length > 0) {
      const curIdx = ownUnitsHere.findIndex((u) => u.id === this.selectedUnitId);
      if (curIdx !== -1 && curIdx === ownUnitsHere.length - 1 && ownCityHere) {
        this.openCityModal(ownCityHere.id);
        return;
      }
      const nextUnit = ownUnitsHere[(curIdx + 1) % ownUnitsHere.length]!;
      this.selectedUnitId = nextUnit.id;
      this.selectedCityId = null;
    } else if (ownCityHere) {
      this.openCityModal(ownCityHere.id);
      return;
    } else {
      this.clearSelection();
      return;
    }
    this.recomputeHover();
  }

  setHoveredHex(coord: HexCoord | null): void {
    if (this.hoveredHex?.col === coord?.col && this.hoveredHex?.row === coord?.row) {
      return;
    }
    this.hoveredHex = coord;
    this.recomputeHover();
  }

  private recomputeHover(): void {
    this.hoverPath = [];
    this.hoverOdds = null;
    if (!this.view || !this.hoveredHex || this.hasBlockingModal()) return;

    const unit = this.getSelectedUnit();
    if (!unit || unit.ownerId !== this.view.self.id) return;

    const enemyHere = this.view.units.find(
      (u) => u.ownerId !== this.view!.self.id && u.col === this.hoveredHex!.col && u.row === this.hoveredHex!.row,
    );
    const uDef = UNIT_TYPES[unit.type];

    if (enemyHere && hexDistance(unit, this.hoveredHex, this.view.topology) === 1 && uDef.attack > 0) {
      this.hoverPath = [this.hoveredHex];
      this.hoverOdds = this.estimateClientCombatOdds(unit, enemyHere);
      return;
    }

    const enemySet = new Set(
      this.view.units.filter((u) => u.ownerId !== this.view!.self.id).map((u) => hexToIndex(u, this.view!.topology)),
    );
    const goalIdx = hexToIndex(this.hoveredHex, this.view.topology);
    const path = findHexPath(
      { col: unit.col, row: unit.row },
      this.hoveredHex,
      unit.type,
      this.view.topology,
      (idx) => {
        const t: TileView = this.view!.tiles[idx]!;
        const borderBlocked = !canEnterForeignTerritoryFromView(this.view!, t.ownerId, unit.type);
        return {
          terrain: t.terrain,
          extras: t.extras,
          blocked: borderBlocked || (idx !== goalIdx && enemySet.has(idx)),
        };
      },
      120,
      { knownTechs: this.view.self.knownTechs },
    );
    if (path) {
      this.hoverPath = path;
      if (enemyHere && uDef.attack > 0) {
        this.hoverOdds = this.estimateClientCombatOdds(unit, enemyHere);
      }
    }
  }

  private estimateClientCombatOdds(attacker: UnitView, defender: UnitView): HoverOddsPreview {
    const aDef = UNIT_TYPES[attacker.type];
    const dDef = UNIT_TYPES[defender.type];
    const tile = this.view!.tiles[hexToIndex(defender, this.view!.topology)]!;
    const city = this.view!.cities.find((c) => c.col === defender.col && c.row === defender.row) ?? null;

    const atk = aDef.attack * 10 * (VETERAN_MULTS[attacker.veteranLevel] ?? 1);
    // No tired-attack penalty in WeGo (all units with movesLeft > 0 attack at full strength)

    let def = dDef.defense * 10 * (VETERAN_MULTS[defender.veteranLevel] ?? 1);
    if (isLandClass(dDef.unitClass) && tile.terrain && TERRAINS[tile.terrain].isWater) {
      def = 10;
    } else {
      if (tile.terrain) def *= 1 + TERRAINS[tile.terrain].defenseBonusPct / 100;
      if (tile.extras?.includes("river")) def *= 1.25;
      if (isLandClass(dDef.unitClass) && (defender.fortified || city !== null)) def *= 1.5;
    }

    const pHit = atk / Math.max(1, atk + def);
    const aSteps = Math.ceil(attacker.hp / Math.max(1, dDef.firepower));
    const dSteps = Math.ceil(defender.hp / Math.max(1, aDef.firepower));
    const dp: number[][] = Array.from({ length: aSteps + 1 }, () => new Array<number>(dSteps + 1).fill(0));
    for (let i = 1; i <= aSteps; i++) dp[i]![0] = 1;
    for (let i = 1; i <= aSteps; i++) {
      for (let j = 1; j <= dSteps; j++) {
        dp[i]![j] = pHit * dp[i]![j - 1]! + (1 - pHit) * dp[i - 1]![j]!;
      }
    }

    return {
      winPct: Math.round(dp[aSteps]![dSteps]! * 100),
      attackerName: aDef.name,
      defenderName: dDef.name,
      isBombard: aDef.bombardRate > 0,
    };
  }

  rightClickHex(target: HexCoord): void {
    if (!this.view || !this.canEditOrders() || this.hasBlockingModal()) return;
    const unit = this.getSelectedUnit();
    if (!unit || unit.movesLeft <= 0) return;

    if (this.paradropMode) {
      this.paradropMode = false;
      this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "paradrop", to: target } });
      this.onDraftMutated(`Queued paradrop to (${target.col}, ${target.row}).`);
      return;
    }

    const enemyHere = this.view.units.some(
      (u) => u.ownerId !== this.view!.self.id && u.col === target.col && u.row === target.row,
    );
    const dist = hexDistance(unit, target, this.view.topology);
    if (dist === 0) {
      this.draft.clearUnitOrder(unit.id, true);
      this.onDraftMutated(`Cleared path for ${UNIT_TYPES[unit.type].name}.`);
      return;
    }

    if (dist === 1) {
      if (unit.transportId != null) {
        if (enemyHere && UNIT_TYPES[unit.type].marines) {
          this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "attack", target } });
          this.onDraftMutated(`Queued amphibious assault on (${target.col}, ${target.row}).`);
        } else {
          this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "unload", to: target } });
          this.onDraftMutated(`Queued unload to (${target.col}, ${target.row}).`);
        }
        return;
      }
      if (enemyHere) {
        const uDef = UNIT_TYPES[unit.type];
        if (uDef.isNuclear) {
          this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "detonate_nuke", target } });
          this.onDraftMutated(`Queued Nuclear Strike on (${target.col}, ${target.row})!`);
        } else if (uDef.bombardRate > 0) {
          this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "bombard", target } });
          this.onDraftMutated(`Queued Bombard on (${target.col}, ${target.row}).`);
        } else {
          this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "attack", target } });
          this.onDraftMutated(`Queued Attack on (${target.col}, ${target.row}).`);
        }
      } else {
        this.draft.setUnitOrder({ unitId: unit.id, path: [target] });
        this.onDraftMutated(`Queued Move to (${target.col}, ${target.row}).`);
      }
      return;
    }

    // Multi-step path (including into fogged/unknown hexes)
    this.setHoveredHex(target);
    if (this.hoverPath.length > 0) {
      const pathCopy = this.hoverPath.map((h) => ({ col: h.col, row: h.row }));
      let order: UnitOrder = { unitId: unit.id, path: pathCopy };
      if (enemyHere && UNIT_TYPES[unit.type].attack > 0 && pathCopy.length >= 2) {
        const approachPath = pathCopy.slice(0, -1);
        const uDef = UNIT_TYPES[unit.type];
        order = {
          unitId: unit.id,
          path: approachPath,
          action: uDef.bombardRate > 0 ? { kind: "bombard", target } : { kind: "attack", target },
        };
      }
      this.draft.setUnitOrder(order);
      this.onDraftMutated(`Queued ${pathCopy.length}-hex path to (${target.col}, ${target.row}).`);
    }
  }

  issueUnitOrder(
    kind:
      | "found_city"
      | "fortify"
      | "irrigate"
      | "mine"
      | "road"
      | "fortress"
      | "airbase"
      | "transform"
      | "clean"
      | "skip",
  ): void {
    const unit = this.getSelectedUnit();
    if (!unit || !this.canEditOrders() || !this.view) return;
    const existingPlan = this.getUnitPlans().get(unit.id);
    const existingPath =
      existingPlan && existingPlan.path.length > 0
        ? existingPlan.path.map((h) => ({ col: h.col, row: h.row }))
        : undefined;
    const destCoord: HexCoord = existingPath ? existingPath[existingPath.length - 1]! : unit;
    const tile = this.view.tiles[hexToIndex(destCoord, this.view.topology)];
    const extras = tile?.extras ?? [];
    const withPath = existingPath ? { path: existingPath } : {};
    const destSuffix = existingPath ? ` at (${destCoord.col}, ${destCoord.row})` : "";
    const prefix = existingPath ? "Queued Move + " : "Queued ";

    switch (kind) {
      case "found_city":
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "found_city" } });
        this.onDraftMutated(`${prefix}Found City${destSuffix}.`);
        break;
      case "fortify":
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "fortify" } });
        this.onDraftMutated(`${prefix}Fortify${destSuffix}.`);
        break;
      case "irrigate": {
        const task: WorkerTaskKind = extras.includes("irrigation") ? "farmland" : "irrigation";
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task } });
        this.onDraftMutated(`${prefix}${task}${destSuffix}.`);
        break;
      }
      case "mine":
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task: "mine" } });
        this.onDraftMutated(`${prefix}Mine${destSuffix}.`);
        break;
      case "road": {
        const task: WorkerTaskKind = extras.includes("railroad")
          ? "maglev"
          : extras.includes("road")
            ? "railroad"
            : "road";
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task } });
        this.onDraftMutated(`${prefix}${task}${destSuffix}.`);
        break;
      }
      case "fortress":
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task: "fortress" } });
        this.onDraftMutated(`${prefix}Fortress${destSuffix}.`);
        break;
      case "airbase": {
        const isWater = tile?.terrain ? TERRAINS[tile.terrain].isWater : false;
        const task: WorkerTaskKind = isWater ? "buoy" : "airbase";
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task } });
        this.onDraftMutated(`${prefix}${task}${destSuffix}.`);
        break;
      }
      case "transform": {
        if (!tile?.terrain) break;
        const spec = TERRAIN_TRANSFORMS[tile.terrain];
        const task: WorkerTaskKind =
          UNIT_TYPES[unit.type].canTransformTerrain && spec.transformResult
            ? "transform_terrain"
            : spec.clearResult
              ? "clear_terrain"
              : "plant_forest";
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task } });
        this.onDraftMutated(`${prefix}${task}${destSuffix}.`);
        break;
      }
      case "clean": {
        const task: WorkerTaskKind = extras.includes("fallout") ? "clean_fallout" : "clean_pollution";
        this.draft.setUnitOrder({ unitId: unit.id, ...withPath, action: { kind: "work_tile", task } });
        this.onDraftMutated(`${prefix}${task}${destSuffix}.`);
        break;
      }
      case "skip":
        this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
        this.onDraftMutated("Queued Skip.");
        this.autoSelectNextUnit();
        break;
    }
  }

  upgradeSelectedUnit(): void {
    const unit = this.getSelectedUnit();
    if (!unit || !this.canEditOrders()) return;
    this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "upgrade" } });
    this.onDraftMutated(`Queued Upgrade for ${UNIT_TYPES[unit.type].name}.`);
  }

  buyCityProduction(cityId: number): void {
    if (!this.view || !this.canEditOrders()) return;
    this.draft.patchCityOrder(cityId, { buyProduction: true });
    this.onDraftMutated("Queued Rush-Buy production.");
  }

  loadOrUnloadSelectedUnit(): void {
    const unit = this.getSelectedUnit();
    if (!unit || !this.canEditOrders() || !this.view) return;
    if (unit.transportId != null) {
      for (const n of hexNeighbors(unit, this.view.topology)) {
        const t = this.view.tiles[hexToIndex(n, this.view.topology)];
        if (t?.terrain && !TERRAINS[t.terrain].isWater) {
          this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "unload", to: n } });
          this.onDraftMutated(`Queued Unload to (${n.col}, ${n.row}).`);
          return;
        }
      }
      this.statusMessage = "No adjacent land tile to unload onto";
      return;
    }
    const uCls = UNIT_TYPES[unit.type].unitClass;
    const tr = this.view.units.find(
      (other) =>
        other.id !== unit.id &&
        other.ownerId === this.view!.self.id &&
        hexDistance(unit, other, this.view!.topology) <= 1 &&
        UNIT_TYPES[other.type].cargoCapacity > other.cargoIds.length &&
        UNIT_TYPES[other.type].cargoClasses?.includes(uCls),
    );
    if (tr) {
      this.draft.setUnitOrder({ unitId: unit.id, action: { kind: "load", transportId: tr.id } });
      this.onDraftMutated(`Queued Load onto ${UNIT_TYPES[tr.type].name}.`);
    } else {
      this.statusMessage = "No adjacent transport with capacity found";
    }
  }

  toggleParadropMode(): void {
    const unit = this.getSelectedUnit();
    if (!unit || !UNIT_TYPES[unit.type].paratroopersRange) return;
    this.paradropMode = !this.paradropMode;
    this.statusMessage = this.paradropMode
      ? "Paradrop mode: Right-click target land tile (within 10 hexes)"
      : "Paradrop cancelled";
  }

  openSpyModal(): boolean {
    const unit = this.getSelectedUnit();
    if (!unit || !this.view || !UNIT_TYPES[unit.type].isDiplomat) return false;
    const adjCity = this.view.cities.find(
      (c) => c.ownerId !== this.view!.self.id && hexDistance(unit, c, this.view!.topology) <= 1,
    );
    if (adjCity) {
      this.setActiveModal({ kind: "spy", target: { unitId: unit.id, targetCityId: adjCity.id } });
      return true;
    }
    const adjUnit = this.view.units.find(
      (u) => u.ownerId !== this.view!.self.id && hexDistance(unit, u, this.view!.topology) <= 1,
    );
    if (adjUnit) {
      this.setActiveModal({ kind: "spy", target: { unitId: unit.id, targetUnitId: adjUnit.id } });
      return true;
    }
    return false;
  }

  executeSpyAction(action: DiplomatActionKind): void {
    if (this.activeModal?.kind !== "spy" || !this.canEditOrders()) return;
    const target = this.activeModal.target;
    this.setActiveModal(null);
    this.draft.setUnitOrder({
      unitId: target.unitId,
      action: {
        kind: "diplomat_action",
        action,
        ...(target.targetCityId !== undefined ? { targetCityId: target.targetCityId } : {}),
        ...(target.targetUnitId !== undefined ? { targetUnitId: target.targetUnitId } : {}),
      },
    });
    this.onDraftMutated(`Queued espionage mission: ${action}.`);
  }

  closeSpyModal(): void {
    if (this.activeModal?.kind === "spy") this.setActiveModal(null);
  }

  closeInvestigatedCity(): void {
    if (this.activeModal?.kind === "investigation") this.setActiveModal(null);
  }

  /**
   * The single canonical definition of an idle unit: owned, has moves left, not cargo,
   * no worker task, not fortified, no standing order, and no drafted order.
   */
  getIdleUnits(): UnitView[] {
    const v = this.view;
    if (!v) return [];
    const plans = this.getUnitPlans();
    return v.units.filter(
      (u) =>
        u.ownerId === v.self.id &&
        u.movesLeft > 0 &&
        u.transportId == null &&
        !u.workerTask &&
        !u.fortified &&
        !u.standingOrder &&
        !plans.has(u.id),
    );
  }

  getIdleUnitCount(): number {
    return this.getIdleUnits().length;
  }

  cycleUnit(delta: 1 | -1 = 1, idleOnly = false): UnitView | null {
    if (!this.view) return null;
    const own = this.view.units.filter((u) => u.ownerId === this.view!.self.id);
    const pool = idleOnly ? this.getIdleUnits() : own;
    if (pool.length === 0) return null;
    const curIdx = pool.findIndex((u) => u.id === this.selectedUnitId);
    const nextIdx = curIdx === -1 ? (delta > 0 ? 0 : pool.length - 1) : (curIdx + delta + pool.length) % pool.length;
    const next = pool[nextIdx]!;
    this.selectedUnitId = next.id;
    this.selectedCityId = null;
    this.paradropMode = false;
    this.recomputeHover();
    return next;
  }

  cycleIdleUnit(delta: 1 | -1 = 1): UnitView | null {
    return this.cycleUnit(delta, true);
  }

  cycleAnyUnit(delta: 1 | -1 = 1): UnitView | null {
    return this.cycleUnit(delta, false);
  }

  autoSelectNextUnit(): UnitView | null {
    return this.cycleIdleUnit(1);
  }

  getAvailableProductionOptions(city: CityView): ProductionTarget[] {
    const v = this.getPreviewView();
    if (!v || !city.ownDetails) return [];
    const known = new Set<TechId>(v.self.knownTechs);
    const built = new Set<BuildingId>(city.ownDetails.buildings);
    const inProgressOtherCities = new Set<BuildingId>();
    for (const c of v.cities) {
      if (c.ownerId === v.self.id && c.id !== city.id && c.ownDetails?.production.kind === "building") {
        if (BUILDINGS[c.ownDetails.production.id].isSmallWonder) {
          inProgressOtherCities.add(c.ownDetails.production.id);
        }
      }
    }
    const hasWaterAdj = hexNeighbors(city, v.topology).some((n) => {
      const t = v.tiles[hexToIndex(n, v.topology)]?.terrain;
      return t === "ocean" || t === "deep_ocean" || t === "lake";
    });
    const hasOceanAdj = hexNeighbors(city, v.topology).some((n) => {
      const t = v.tiles[hexToIndex(n, v.topology)]?.terrain;
      return t === "ocean" || t === "deep_ocean";
    });

    const options: ProductionTarget[] = [];
    for (const id of Object.keys(UNIT_TYPES) as UnitTypeId[]) {
      const def = UNIT_TYPES[id];
      if (def.unbuildable) continue;
      if (def.techReq && !known.has(def.techReq)) continue;
      if (def.govReq && v.self.government !== def.govReq) continue;
      if (def.isNuclear && !known.has("nuclear_fission")) continue;
      if (isSeaClass(def.unitClass) && !hasWaterAdj) continue;
      if (def.obsoleteBy) {
        const obs = UNIT_TYPES[def.obsoleteBy];
        if (!obs.unbuildable && (!obs.techReq || known.has(obs.techReq))) continue;
      }
      options.push({ kind: "unit", id });
    }
    for (const id of Object.keys(BUILDINGS) as BuildingId[]) {
      const def = BUILDINGS[id];
      if (!def.isCapitalization && built.has(id)) continue;
      if (def.techReq && !known.has(def.techReq)) continue;
      if (def.buildingReq && !built.has(def.buildingReq)) continue;
      if (def.isSmallWonder) {
        if (id !== "palace" && hasSmallWonderBit(v.self.smallWonderMask, id)) continue;
        if (inProgressOtherCities.has(id)) continue;
      }
      if (def.requiresAdjacentOcean && !hasOceanAdj) continue;
      if (def.minCitySize && city.size < def.minCitySize) continue;
      if (def.isSpacePart && !known.has("space_flight")) continue;
      options.push({ kind: "building", id });
    }
    return options;
  }

  cycleCityProduction(cityId: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;
    const options = this.getAvailableProductionOptions(city);
    if (options.length === 0) return;

    const cur = city.ownDetails.production;
    const curIdx = options.findIndex((o) => o.kind === cur.kind && o.id === cur.id);
    const next = options[(curIdx + 1) % options.length]!;
    this.draft.patchCityOrder(cityId, { production: next });
    this.onDraftMutated();
  }

  toggleCityWorkerTile(cityId: number, tileIdx: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;

    const current = [...city.ownDetails.workedTileIndices];
    const sp = { ...city.ownDetails.specialists };
    const existingPos = current.indexOf(tileIdx);
    if (existingPos !== -1) {
      // Unworking a tile frees that citizen as unassigned (no automatic entertainer conversion)
      current.splice(existingPos, 1);
      this.draft.patchCityOrder(cityId, { workedTileIndices: current, specialists: sp });
      this.onDraftMutated();
      return;
    }

    if (!city.ownDetails.workableTileIndices.includes(tileIdx)) {
      this.statusMessage = "Tile is not workable by this city";
      return;
    }

    // Working a new tile pulls a citizen from specialists first (Ent -> Tax -> Sci), else shifts the oldest worked tile
    const specTotal = sp.entertainer + sp.taxman + sp.scientist;
    if (current.length + specTotal >= city.size) {
      if (sp.entertainer > 0) {
        sp.entertainer -= 1;
      } else if (sp.taxman > 0) {
        sp.taxman -= 1;
      } else if (sp.scientist > 0) {
        sp.scientist -= 1;
      } else if (current.length > 0) {
        current.shift();
      }
    }
    current.push(tileIdx);
    this.draft.patchCityOrder(cityId, { workedTileIndices: current, specialists: sp });
    this.onDraftMutated();
  }

  resetCityAutoGovernor(cityId: number): void {
    if (!this.canEditOrders()) return;
    this.draft.patchCityOrder(cityId, { workedTileIndices: null });
    this.onDraftMutated();
  }

  setCityGovernorFocus(cityId: number, focus: CityGovernorFocus): void {
    if (!this.canEditOrders()) return;
    this.draft.patchCityOrder(cityId, { governorFocus: focus, workedTileIndices: null });
    this.onDraftMutated(`Governor focus set to ${focus}.`);
  }

  setCityCultureTarget(cityId: number, tileIdx: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;

    if (city.ownDetails.cultureTargetTileIdx === tileIdx) {
      this.draft.patchCityOrder(cityId, { cultureTargetTileIdx: null });
      this.statusMessage = `${city.name}: cleared next culture expansion tile (auto)`;
      this.onDraftMutated();
      return;
    }

    if (!city.ownDetails.cultureExpandableTileIndices.includes(tileIdx)) {
      this.statusMessage = "Tile is not eligible for cultural border expansion";
      return;
    }

    this.draft.patchCityOrder(cityId, { cultureTargetTileIdx: tileIdx });
    const tile = v.tiles[tileIdx];
    this.statusMessage = tile
      ? `${city.name}: next culture border target set to (${tile.col},${tile.row})`
      : `${city.name}: next culture border target selected`;
    this.onDraftMutated();
  }

  enqueueCityProduction(cityId: number, target: ProductionTarget): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;
    const nextQueue = [...city.ownDetails.buildQueue, target];
    this.draft.patchCityOrder(cityId, { production: city.ownDetails.production, buildQueue: nextQueue });
    this.onDraftMutated();
  }

  setImmediateProduction(cityId: number, target: ProductionTarget): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;
    const filteredQueue =
      target.kind === "building"
        ? city.ownDetails.buildQueue.filter((q) => !(q.kind === "building" && q.id === target.id))
        : [...city.ownDetails.buildQueue];
    this.draft.patchCityOrder(cityId, { production: target, buildQueue: filteredQueue });
    this.onDraftMutated();
  }

  removeQueueItem(cityId: number, queueIndex: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;
    const nextQueue = [...city.ownDetails.buildQueue];
    if (queueIndex < 0 || queueIndex >= nextQueue.length) return;
    nextQueue.splice(queueIndex, 1);
    this.draft.patchCityOrder(cityId, { production: city.ownDetails.production, buildQueue: nextQueue });
    this.onDraftMutated();
  }

  moveQueueItemUp(cityId: number, queueIndex: number): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const city = v.cities.find((c) => c.id === cityId && c.ownerId === v.self.id);
    if (!city?.ownDetails) return;
    const nextQueue = [...city.ownDetails.buildQueue];
    if (queueIndex < 0 || queueIndex >= nextQueue.length) return;

    if (queueIndex === 0) {
      const promoted = nextQueue[0]!;
      nextQueue[0] = city.ownDetails.production;
      this.draft.patchCityOrder(cityId, { production: promoted, buildQueue: nextQueue });
    } else {
      const tmp = nextQueue[queueIndex - 1]!;
      nextQueue[queueIndex - 1] = nextQueue[queueIndex]!;
      nextQueue[queueIndex] = tmp;
      this.draft.patchCityOrder(cityId, { production: city.ownDetails.production, buildQueue: nextQueue });
    }
    this.onDraftMutated();
  }

  cycleResearch(): void {
    const v = this.getPreviewView();
    if (!v || !this.canEditOrders()) return;
    const known = new Set<TechId>(v.self.knownTechs);
    const avail = getAvailableTechs(known);
    if (avail.length === 0) return;
    const curIdx = v.self.currentResearch ? avail.indexOf(v.self.currentResearch) : -1;
    const next = avail[(curIdx + 1) % avail.length]!;
    this.setResearch(next);
  }
}
