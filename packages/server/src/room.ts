import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildObserverView,
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  deserializeGameState,
  diffPlayerViews,
  ensureCityCenterInfra,
  type GameConfig,
  type GameEvent,
  type GameReplayLog,
  type GameSaveSnapshot,
  type GameState,
  hashGameState,
  isValidatedTurnOrders,
  type PlayerView,
  parseTurnOrders,
  ReplayRecorder,
  resolveTurn,
  serializeGameState,
  stringifyReplayLog,
  stringifySaveSnapshot,
  type TurnOrders,
} from "@metis/engine";
import {
  type ClientMessage,
  type LobbyConfigSummary,
  type LobbyPlayerSummary,
  type PlayerAgent,
  PROTOCOL_VERSION,
  type ServerClientConnection,
  type TurnTimerState,
} from "@metis/protocol";

import { BARBARIAN_PLAYER_ID, LEADERS, type LeaderId, type NationId } from "@metis/shared";

interface ConnectedSlot {
  readonly playerId: number;
  name: string;
  isBot: boolean;
  ready: boolean;
  connected: boolean;
  readonly reconnectToken: string;
  nationId?: NationId;
  leaderId?: LeaderId;
  conn: ServerClientConnection | null;
  lastSentView: PlayerView | null;
  takeoverAgent: PlayerAgent | null;
  takeoverSubmittedTurn: number;
}

interface RemoteSpectatorSlot {
  readonly connectionId: string;
  readonly name: string;
  readonly conn: ServerClientConnection;
  pov: ObserverPov;
  combinedFog: boolean;
  lastSentView: PlayerView | null;
}

export interface TakeoverAgentContext {
  readonly playerId: number;
  readonly name: string;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
}

export interface RoomOptions {
  readonly config: GameConfig;
  readonly minPlayers: number;
  /** Optional upper bound on lobby player slots (defaults to unlimited for new games, or loaded player count for saves). */
  readonly maxPlayers?: number;
  /** When false, the host must explicitly send `start_game` once all players are ready (default: true). */
  readonly autoStartWhenAllReady?: boolean;
  /** Configurable WeGo turn timer in seconds (0 or omitted = disabled). */
  readonly turnTimerSec?: number;
  /** When true and `createTakeoverAgent` is provided, an AI agent submits orders for disconnected humans. */
  readonly botTakeoverOnDisconnect?: boolean;
  /** Injected factory for takeover agents (keeps `@metis/server` decoupled from `@metis/bot`). */
  readonly createTakeoverAgent?: (ctx: TakeoverAgentContext) => PlayerAgent;
  /** Allow remote WebSocket spectators to connect (default: false). */
  readonly allowSpectators?: boolean;
  /** Optional secret token required for remote spectators when `allowSpectators` is true. */
  readonly spectatorToken?: string;
  /** Send sparse `state_delta` updates after `game_start` (default: false for in-memory rooms, true for WS servers). */
  readonly useDeltaUpdates?: boolean;
  readonly onGameOver?: (state: GameState) => void;
  /** Optional pre-loaded GameState (from a save file) to resume when players connect. */
  readonly initialState?: GameState;
  /** Optional directory for `/save` chat command and HTTP `/save?file=...` writes. */
  readonly saveDir?: string;
}

export interface SavedFilesResult {
  readonly savePath: string;
  readonly replayPath: string | null;
  readonly turn: number;
  readonly stateHash: string;
}

/** Local or remote spectator point-of-view: a single player's fog, or the omniscient observer. */
export type ObserverPov = number | "observer";

export interface ObserverUpdate {
  readonly view: PlayerView;
  readonly events: readonly GameEvent[];
}

export interface LoadedRoomPlayer {
  readonly id: number;
  readonly name: string;
  readonly isBot: boolean;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
}

export interface LoadedRoomInfo {
  readonly room: GameRoom;
  readonly config: GameConfig;
  readonly players: readonly LoadedRoomPlayer[];
}

function sanitizeFileBase(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return cleaned || `save-${Date.now()}`;
}

function generateReconnectToken(): string {
  return randomBytes(16).toString("hex");
}

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Authoritative WeGo GameRoom managing lobby slots, host authority, reconnect tokens,
 * configurable turn timers, optional disconnected-player AI takeover, delta broadcasts,
 * remote spectators, deterministic replay recording, save/load snapshots,
 * and strictly fog-of-war-filtered state broadcasts.
 */
export class GameRoom {
  private readonly options: RoomOptions;
  private readonly slots = new Map<number, ConnectedSlot>();
  private readonly spectators = new Map<string, RemoteSpectatorSlot>();
  private hostPlayerId: number | null = null;
  private nextPlayerId = 1;
  private state: GameState | null = null;
  private pendingLoadedState: GameState | null = null;
  private pendingOrders = new Map<number, TurnOrders>();
  private readyPlayers = new Set<number>();
  private replayRecorder: ReplayRecorder | null = null;
  private readonly observerCallbacks = new Set<(update: ObserverUpdate) => void>();
  private observerPov: ObserverPov = "observer";
  private observerCombinedFog = true;
  private turnTimerHandle: ReturnType<typeof setTimeout> | null = null;
  private turnDeadlineMs: number | null = null;
  private disposed = false;

  constructor(options: RoomOptions) {
    this.options = options;
    if (options.initialState) {
      this.pendingLoadedState = options.initialState;
    }
  }

  getState(): GameState | null {
    return this.state;
  }

  isStarted(): boolean {
    return this.state !== null;
  }

  getHostPlayerId(): number | null {
    return this.hostPlayerId;
  }

  getReadyPlayerIds(): number[] {
    return [...this.readyPlayers].sort((a, b) => a - b);
  }

  getDisconnectedPlayerIds(): number[] {
    const ids: number[] = [];
    for (const s of this.slots.values()) {
      if (!s.connected && !s.isBot) ids.push(s.playerId);
    }
    return ids.sort((a, b) => a - b);
  }

  getTurnTimerState(): TurnTimerState | null {
    const durationSec = this.options.turnTimerSec ?? 0;
    if (!this.state || this.state.gameOver || durationSec <= 0 || this.turnDeadlineMs === null) {
      return null;
    }
    return {
      turn: this.state.turn,
      durationSec,
      remainingMs: Math.max(0, this.turnDeadlineMs - Date.now()),
    };
  }

  /**
   * Shuts down the room, clears any active turn timer, closes all attached client/bot/spectator
   * connections, and prevents any queued messages or disconnect callbacks from advancing turns.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTurnTimer();

    const conns: ServerClientConnection[] = [];
    for (const s of this.slots.values()) {
      if (s.conn) {
        conns.push(s.conn);
        s.conn = null;
      }
      s.connected = false;
      s.takeoverAgent = null;
    }
    for (const sp of this.spectators.values()) {
      conns.push(sp.conn);
    }

    this.slots.clear();
    this.spectators.clear();
    this.observerCallbacks.clear();
    this.pendingOrders.clear();
    this.readyPlayers.clear();
    this.hostPlayerId = null;

    for (const c of conns) {
      try {
        c.close();
      } catch {
        // Best-effort teardown
      }
    }
  }

  private clearTurnTimer(): void {
    if (this.turnTimerHandle !== null) {
      clearTimeout(this.turnTimerHandle);
      this.turnTimerHandle = null;
    }
    this.turnDeadlineMs = null;
  }

  private startTurnTimer(): void {
    this.clearTurnTimer();
    const durationSec = this.options.turnTimerSec ?? 0;
    if (!this.state || this.state.gameOver || durationSec <= 0) return;
    const expectedTurn = this.state.turn;
    const durationMs = Math.max(100, Math.round(durationSec * 1000));
    this.turnDeadlineMs = Date.now() + durationMs;
    this.turnTimerHandle = setTimeout(() => {
      this.onTurnTimerExpired(expectedTurn);
    }, durationMs);
  }

  private onTurnTimerExpired(expectedTurn: number): void {
    this.turnTimerHandle = null;
    this.turnDeadlineMs = null;
    if (this.disposed || !this.state || this.state.gameOver || this.state.turn !== expectedTurn) return;

    // Auto-commit every alive player who hasn't committed yet using their latest draft (or empty orders).
    for (const pid of this.state.playerOrder) {
      const player = this.state.players.get(pid);
      if (!player?.alive || this.readyPlayers.has(pid)) continue;
      if (!this.pendingOrders.has(pid)) {
        this.pendingOrders.set(pid, createEmptyTurnOrders(this.state.turn));
      }
      this.readyPlayers.add(pid);
      player.turnReady = true;
    }

    this.resolveCurrentTurn();
  }

  exportSaveSnapshot(): GameSaveSnapshot {
    if (!this.state) {
      throw new Error("Cannot export save snapshot: game has not started");
    }
    return serializeGameState(this.state);
  }

  exportReplayLog(): GameReplayLog | null {
    return this.replayRecorder ? this.replayRecorder.toReplayLog() : null;
  }

  saveToDisk(fileBaseName?: string): SavedFilesResult {
    if (!this.state) {
      throw new Error("Cannot save game: game has not started");
    }
    const dir = this.options.saveDir ?? "saves";
    mkdirSync(dir, { recursive: true });
    const base = sanitizeFileBase(fileBaseName?.trim() || `metis-turn-${this.state.turn}-${Date.now()}`);
    const savePath = join(dir, `${base}.metis-save.json`);
    writeFileSync(savePath, stringifySaveSnapshot(this.state), "utf8");

    const replayPath = this.saveReplayToDisk(base, dir);

    return {
      savePath,
      replayPath,
      turn: this.state.turn,
      stateHash: hashGameState(this.state),
    };
  }

  /** Writes the recorded replay log to `dir` (defaults to the room save directory). */
  saveReplayToDisk(fileBaseName?: string, dir = this.options.saveDir ?? "saves"): string | null {
    if (!this.state || !this.replayRecorder) return null;
    mkdirSync(dir, { recursive: true });
    const base = sanitizeFileBase(fileBaseName?.trim() || `metis-turn-${this.state.turn}-${Date.now()}`);
    const path = join(dir, `${base}.metis-replay.json`);
    writeFileSync(path, stringifyReplayLog(this.replayRecorder.toReplayLog()), "utf8");
    return path;
  }

  /**
   * Registers a local spectator callback (never a network peer).
   * Receives an omniscient/fog-limited `PlayerView` on start, after every resolution,
   * and immediately with the current view when the game has already started.
   */
  subscribeObserver(cb: (update: ObserverUpdate) => void): () => void {
    this.observerCallbacks.add(cb);
    if (this.state) this.emitObserverUpdate([]);
    return () => {
      this.observerCallbacks.delete(cb);
    };
  }

  setObserverPov(pov: ObserverPov, combinedFog: boolean): void {
    this.observerPov = pov;
    this.observerCombinedFog = combinedFog;
    if (this.state) this.emitObserverUpdate([]);
  }

  /** Player ids available for a spectator POV switcher (barbarians included when present). */
  getObserverPovIds(): readonly number[] {
    if (!this.state) return [];
    const ids: number[] = [...this.state.playerOrder];
    if (this.state.players.has(BARBARIAN_PLAYER_ID)) ids.push(BARBARIAN_PLAYER_ID);
    return ids;
  }

  /**
   * Loads a validated `GameSaveSnapshot` into this room.
   * If players are already connected and matching, broadcasts fresh `state_update`s immediately.
   * If the game has not started yet, stages the loaded state for connecting players.
   */
  loadSaveSnapshot(rawSnapshot: unknown): { turn: number; stateHash: string } {
    const loaded = deserializeGameState(rawSnapshot);
    ensureCityCenterInfra(loaded);
    this.clearTurnTimer();
    this.pendingOrders.clear();
    this.readyPlayers.clear();
    this.replayRecorder = ReplayRecorder.fromSnapshot(serializeGameState(loaded));

    if (this.state !== null || this.slots.size >= loaded.playerOrder.length) {
      this.state = loaded;
      this.pendingLoadedState = null;
      for (const s of this.slots.values()) s.lastSentView = null;
      for (const sp of this.spectators.values()) sp.lastSentView = null;
      this.startTurnTimer();
      this.broadcastStateUpdate([], undefined, true);
    } else {
      this.pendingLoadedState = loaded;
    }

    return {
      turn: loaded.turn,
      stateHash: hashGameState(loaded),
    };
  }

  private allocatePlayerIdForJoin(name: string, isBot: boolean): number {
    if (this.pendingLoadedState) {
      const unclaimed = this.pendingLoadedState.playerOrder.filter((pid) => !this.slots.has(pid));
      // 1. Exact match by isBot + name
      const exact = unclaimed.find((pid) => {
        const p = this.pendingLoadedState!.players.get(pid);
        return p && p.isBot === isBot && p.name === name;
      });
      if (exact !== undefined) return exact;
      // 2. Match by isBot flag
      const byRole = unclaimed.find((pid) => {
        const p = this.pendingLoadedState!.players.get(pid);
        return p && p.isBot === isBot;
      });
      if (byRole !== undefined) return byRole;
      // 3. Fallback to first unclaimed slot
      if (unclaimed.length > 0) return unclaimed[0]!;
    }
    return this.nextPlayerId++;
  }

  private ensureHostAssigned(): void {
    if (this.hostPlayerId !== null) {
      const current = this.slots.get(this.hostPlayerId);
      if (current && !current.isBot && current.connected) return;
    }
    const humans = [...this.slots.values()]
      .filter((s) => !s.isBot && s.connected)
      .sort((a, b) => a.playerId - b.playerId);
    this.hostPlayerId = humans[0]?.playerId ?? null;
  }

  private buildLobbyConfigSummary(): LobbyConfigSummary {
    const cfg = this.pendingLoadedState?.config ?? this.options.config;
    const minPlayers = this.pendingLoadedState ? this.pendingLoadedState.playerOrder.length : this.options.minPlayers;
    const maxPlayers = this.pendingLoadedState ? this.pendingLoadedState.playerOrder.length : this.options.maxPlayers;
    const side = cfg.hexRadius * 2 + 1;
    return {
      mapScript: cfg.mapGen?.script ?? "pangaea",
      width: side,
      height: side,
      maxTurns: cfg.maxTurns,
      minPlayers,
      ...(maxPlayers !== undefined ? { maxPlayers } : {}),
      turnTimerSec: this.options.turnTimerSec ?? 0,
      allowSpectators: this.options.allowSpectators === true,
      botTakeover: Boolean(this.options.botTakeoverOnDisconnect && this.options.createTakeoverAgent),
    };
  }

  private buildLobbyPlayers(): LobbyPlayerSummary[] {
    return [...this.slots.values()]
      .sort((a, b) => a.playerId - b.playerId)
      .map((s) => ({
        id: s.playerId,
        name: s.name,
        isBot: s.isBot,
        ready: s.ready,
        connected: s.connected,
        ...(s.nationId ? { nationId: s.nationId } : {}),
        ...(s.leaderId ? { leaderId: s.leaderId } : {}),
      }));
  }

  private buildSpectatorView(spec: RemoteSpectatorSlot): PlayerView {
    if (!this.state) {
      throw new Error("Cannot build spectator view before game starts");
    }
    return spec.pov === "observer"
      ? buildObserverView(this.state, undefined, spec.combinedFog)
      : buildPlayerView(this.state, spec.pov);
  }

  attachConnection(conn: ServerClientConnection): void {
    if (this.disposed) {
      try {
        conn.close();
      } catch {
        // Best-effort close on already-disposed room
      }
      return;
    }
    let slot: ConnectedSlot | null = null;
    let spectator: RemoteSpectatorSlot | null = null;

    conn.onMessage((msg: ClientMessage) => {
      if (this.disposed) return;
      if (msg.type === "hello") {
        if (slot !== null || spectator !== null) {
          conn.send({ type: "error", message: "Already registered" });
          return;
        }
        if (msg.version !== PROTOCOL_VERSION) {
          conn.send({
            type: "error",
            message: `Protocol version mismatch: expected ${PROTOCOL_VERSION}, got ${msg.version}`,
          });
          conn.close();
          return;
        }

        // Remote spectator registration
        if (msg.role === "spectator") {
          if (!this.options.allowSpectators) {
            conn.send({ type: "error", message: "Spectators are disabled for this room" });
            conn.close();
            return;
          }
          if (this.options.spectatorToken) {
            if (!msg.spectatorToken || !tokensEqual(msg.spectatorToken, this.options.spectatorToken)) {
              conn.send({ type: "error", message: "Invalid spectator token" });
              conn.close();
              return;
            }
          }
          spectator = {
            connectionId: conn.connectionId,
            name: msg.name.slice(0, 32) || "Spectator",
            conn,
            pov: "observer",
            combinedFog: true,
            lastSentView: null,
          };
          this.spectators.set(conn.connectionId, spectator);
          conn.send({
            type: "welcome",
            version: PROTOCOL_VERSION,
            playerId: 0,
            isSpectator: true,
          });
          if (this.state) {
            const view = this.buildSpectatorView(spectator);
            spectator.lastSentView = view;
            conn.send({
              type: "game_start",
              view,
              turnTimer: this.getTurnTimerState(),
              disconnectedPlayerIds: this.getDisconnectedPlayerIds(),
            });
          } else {
            conn.send({
              type: "lobby_state",
              players: this.buildLobbyPlayers(),
              started: false,
              hostPlayerId: this.hostPlayerId,
              config: this.buildLobbyConfigSummary(),
            });
          }
          return;
        }

        // Reconnect flow with session token
        if (msg.reconnectToken) {
          const matched = [...this.slots.values()].find(
            (s) => !s.isBot && tokensEqual(s.reconnectToken, msg.reconnectToken!),
          );
          if (!matched) {
            conn.send({ type: "error", message: "Invalid reconnect token" });
            conn.close();
            return;
          }
          const prevConn = matched.conn;
          matched.conn = conn;
          matched.connected = true;
          matched.takeoverAgent = null;
          matched.takeoverSubmittedTurn = -1;
          matched.lastSentView = null;
          slot = matched;

          if (prevConn && prevConn !== conn) {
            try {
              prevConn.close();
            } catch {
              // ignore close error on superseded connection
            }
          }

          this.ensureHostAssigned();
          conn.send({
            type: "welcome",
            version: PROTOCOL_VERSION,
            playerId: matched.playerId,
            reconnectToken: matched.reconnectToken,
            isHost: matched.playerId === this.hostPlayerId,
            reconnected: true,
          });

          if (this.state?.players.has(matched.playerId)) {
            const view = buildPlayerView(this.state, matched.playerId);
            matched.lastSentView = view;
            conn.send({
              type: "game_start",
              view,
              turnTimer: this.getTurnTimerState(),
              disconnectedPlayerIds: this.getDisconnectedPlayerIds(),
            });
            this.broadcastPlayerConnection(matched.playerId, true, false);
          } else {
            this.broadcastLobby();
          }
          return;
        }

        if (this.state !== null) {
          conn.send({ type: "error", message: "Game already in progress" });
          conn.close();
          return;
        }
        const effectiveMaxPlayers = this.pendingLoadedState
          ? this.pendingLoadedState.playerOrder.length
          : this.options.maxPlayers;
        if (effectiveMaxPlayers !== undefined && this.slots.size >= effectiveMaxPlayers) {
          conn.send({ type: "error", message: "Room is full" });
          conn.close();
          return;
        }
        const safeName = msg.name.slice(0, 32) || "Player";
        const playerId = this.allocatePlayerIdForJoin(safeName, msg.isBot);
        const reconnectToken = msg.isBot ? "" : generateReconnectToken();
        slot = {
          playerId,
          name: safeName || `Player ${playerId}`,
          isBot: msg.isBot,
          ready: false,
          connected: true,
          reconnectToken,
          ...(msg.nationId ? { nationId: msg.nationId } : {}),
          ...(msg.leaderId ? { leaderId: msg.leaderId } : {}),
          conn,
          lastSentView: null,
          takeoverAgent: null,
          takeoverSubmittedTurn: -1,
        };
        this.slots.set(playerId, slot);
        this.ensureHostAssigned();
        conn.send({
          type: "welcome",
          version: PROTOCOL_VERSION,
          playerId,
          ...(reconnectToken ? { reconnectToken } : {}),
          isHost: playerId === this.hostPlayerId,
        });
        this.broadcastLobby();
        return;
      }

      // Remote spectator messages
      if (spectator) {
        if (msg.type === "set_spectator_pov") {
          if (!this.state) {
            conn.send({ type: "error", message: "Game has not started" });
            return;
          }
          if (msg.pov !== "observer" && !this.state.players.has(msg.pov)) {
            conn.send({ type: "error", message: `Unknown player POV ${msg.pov}` });
            return;
          }
          spectator.pov = msg.pov;
          spectator.combinedFog = msg.combinedFog;
          const view = this.buildSpectatorView(spectator);
          spectator.lastSentView = view;
          conn.send({
            type: "state_update",
            view,
            events: [],
            turnTimer: this.getTurnTimerState(),
            disconnectedPlayerIds: this.getDisconnectedPlayerIds(),
          });
          return;
        }
        conn.send({ type: "error", message: "Spectators are read-only" });
        return;
      }

      if (!slot) {
        conn.send({ type: "error", message: "Must send hello first" });
        return;
      }

      if (msg.type === "lobby_update") {
        if (this.state !== null) {
          conn.send({ type: "error", message: "Cannot change nation after game has started" });
          return;
        }
        if (msg.nationId !== undefined) {
          if (msg.nationId === null) {
            delete slot.nationId;
            delete slot.leaderId;
          } else {
            slot.nationId = msg.nationId;
            if (slot.leaderId && LEADERS[slot.leaderId].nationId !== msg.nationId) {
              delete slot.leaderId;
            }
          }
        }
        if (msg.leaderId !== undefined) {
          if (msg.leaderId === null) {
            delete slot.leaderId;
          } else {
            const leaderDef = LEADERS[msg.leaderId];
            if (!leaderDef) {
              conn.send({ type: "error", message: `Unknown leaderId: ${msg.leaderId}` });
              return;
            }
            slot.leaderId = msg.leaderId;
            slot.nationId = leaderDef.nationId;
          }
        }
        this.broadcastLobby();
        return;
      }

      if (msg.type === "ready") {
        if (this.state !== null) return;
        slot.ready = msg.ready;
        this.broadcastLobby();
        if (this.options.autoStartWhenAllReady !== false) {
          this.tryStartGame();
        }
        return;
      }

      if (msg.type === "start_game") {
        if (this.state !== null) return;
        if (slot.playerId !== this.hostPlayerId) {
          conn.send({ type: "error", message: "Only the host can start the game" });
          return;
        }
        const started = this.tryStartGame();
        if (!started) {
          conn.send({
            type: "error",
            message: "Cannot start: wait until enough players have joined and everyone is ready",
          });
        }
        return;
      }

      if (msg.type === "cancel_lobby") {
        if (this.state !== null) return;
        if (slot.playerId !== this.hostPlayerId) {
          conn.send({ type: "error", message: "Only the host can cancel the lobby" });
          return;
        }
        this.cancelLobby("Lobby cancelled by host");
        return;
      }

      if (msg.type === "chat") {
        const trimmed = msg.text.trim();
        if (trimmed === "/save" || trimmed.startsWith("/save ")) {
          const arg = trimmed.slice("/save".length).trim();
          if (!this.state) {
            slot.conn?.send({ type: "chat", fromPlayerId: 0, text: "[Server] Cannot save: game has not started." });
            return;
          }
          try {
            const saved = this.saveToDisk(arg || undefined);
            const notice = `[Server] Saved Turn ${saved.turn} (${saved.stateHash}) -> ${saved.savePath}`;
            for (const s of this.slots.values()) {
              s.conn?.send({ type: "chat", fromPlayerId: 0, text: notice });
            }
          } catch (err) {
            slot.conn?.send({
              type: "chat",
              fromPlayerId: 0,
              text: `[Server] Save failed: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
          return;
        }
        for (const s of this.slots.values()) {
          s.conn?.send({ type: "chat", fromPlayerId: slot.playerId, text: msg.text });
        }
        return;
      }

      if (msg.type === "submit_orders") {
        if (!this.state) {
          conn.send({ type: "orders_rejected", seq: msg.seq, reason: "Game has not started" });
          return;
        }
        if (this.state.gameOver) {
          conn.send({ type: "orders_rejected", seq: msg.seq, reason: "Game is already over" });
          return;
        }
        const player = this.state.players.get(slot.playerId);
        if (!player?.alive) {
          conn.send({ type: "orders_rejected", seq: msg.seq, reason: "Player is not active" });
          return;
        }
        if (msg.turn !== this.state.turn || msg.orders.turn !== this.state.turn) {
          conn.send({
            type: "orders_rejected",
            seq: msg.seq,
            reason: `Turn mismatch: expected turn ${this.state.turn}, got ${msg.turn}`,
          });
          return;
        }
        const parsed = isValidatedTurnOrders(msg.orders) ? msg.orders : parseTurnOrders(msg.orders);
        if (!parsed) {
          conn.send({ type: "orders_rejected", seq: msg.seq, reason: "Malformed TurnOrders payload" });
          return;
        }

        this.pendingOrders.set(slot.playerId, parsed);
        if (msg.ready) {
          this.readyPlayers.add(slot.playerId);
          player.turnReady = true;
        } else {
          this.readyPlayers.delete(slot.playerId);
          player.turnReady = false;
        }

        const readyIds = this.getReadyPlayerIds();
        conn.send({
          type: "orders_accepted",
          seq: msg.seq,
          turn: this.state.turn,
          ready: msg.ready,
          readyPlayerIds: readyIds,
        });
        this.broadcastTurnReady(readyIds);
        this.checkAndResolveTurn();
      }
    });

    conn.onClose(() => {
      if (this.disposed) return;
      if (spectator) {
        this.spectators.delete(spectator.connectionId);
        return;
      }
      if (!slot) return;
      // Ignore close from an old connection already replaced by a reconnect
      if (slot.conn !== conn) return;

      if (this.state === null) {
        this.slots.delete(slot.playerId);
        this.ensureHostAssigned();
        this.broadcastLobby();
        return;
      }

      // Mid-game disconnect: keep slot alive for reconnect
      slot.connected = false;
      slot.conn = null;
      let takeoverActive = false;
      if (this.options.botTakeoverOnDisconnect && this.options.createTakeoverAgent && !slot.isBot) {
        slot.takeoverAgent = this.options.createTakeoverAgent({
          playerId: slot.playerId,
          name: slot.name,
          ...(slot.nationId ? { nationId: slot.nationId } : {}),
          ...(slot.leaderId ? { leaderId: slot.leaderId } : {}),
        });
        slot.takeoverSubmittedTurn = -1;
        takeoverActive = true;
      }
      this.broadcastPlayerConnection(slot.playerId, false, takeoverActive);

      if (takeoverActive) {
        this.runTakeoverForSlot(slot, []);
      } else {
        this.checkAndResolveTurn();
      }
    });
  }

  private cancelLobby(reason: string): void {
    const players = this.buildLobbyPlayers();
    const config = this.buildLobbyConfigSummary();
    for (const s of this.slots.values()) {
      s.conn?.send({
        type: "lobby_state",
        players,
        started: false,
        hostPlayerId: null,
        config,
        cancelled: true,
        cancelReason: reason,
      });
    }
    for (const sp of this.spectators.values()) {
      sp.conn.send({
        type: "lobby_state",
        players,
        started: false,
        hostPlayerId: null,
        config,
        cancelled: true,
        cancelReason: reason,
      });
    }
    const conns: ServerClientConnection[] = [];
    for (const s of this.slots.values()) {
      if (s.conn) conns.push(s.conn);
    }
    for (const sp of this.spectators.values()) {
      conns.push(sp.conn);
    }
    this.slots.clear();
    this.spectators.clear();
    this.hostPlayerId = null;
    for (const c of conns) {
      try {
        c.close();
      } catch {
        // ignore
      }
    }
  }

  private runTakeoverForSlot(slot: ConnectedSlot, events: readonly GameEvent[]): void {
    if (this.disposed || !this.state || this.state.gameOver || slot.connected || !slot.takeoverAgent) return;
    const player = this.state.players.get(slot.playerId);
    if (!player?.alive || this.readyPlayers.has(slot.playerId)) return;
    if (slot.takeoverSubmittedTurn === this.state.turn) return;

    const turn = this.state.turn;
    slot.takeoverSubmittedTurn = turn;
    const view = buildPlayerView(this.state, slot.playerId);
    const visibleEvents = events.filter((ev) => this.isEventVisibleTo(ev, slot.playerId));

    const applyOrders = (orders: TurnOrders): void => {
      if (this.disposed || !this.state || this.state.gameOver || this.state.turn !== turn) return;
      if (slot.connected) return; // Human reconnected before async takeover finished
      const p = this.state.players.get(slot.playerId);
      if (!p?.alive) return;
      const parsed = isValidatedTurnOrders(orders) ? orders : parseTurnOrders(orders);
      this.pendingOrders.set(slot.playerId, parsed ?? createEmptyTurnOrders(turn));
      this.readyPlayers.add(slot.playerId);
      p.turnReady = true;
      this.broadcastTurnReady(this.getReadyPlayerIds());
      this.checkAndResolveTurn();
    };

    try {
      const result = slot.takeoverAgent.decideTurn(view, visibleEvents);
      if (result instanceof Promise) {
        result.then(
          (orders) => applyOrders(orders),
          () => applyOrders(createEmptyTurnOrders(turn)),
        );
      } else {
        applyOrders(result);
      }
    } catch {
      applyOrders(createEmptyTurnOrders(turn));
    }
  }

  private checkAndResolveTurn(): void {
    if (this.disposed || !this.state || this.state.gameOver) return;

    // Pause auto-advancing in human+bot games when zero alive humans are connected
    // (unless an AI takeover agent is actively playing for a disconnected human).
    let hasAliveHuman = false;
    let hasActiveHuman = false;
    for (const pid of this.state.playerOrder) {
      const p = this.state.players.get(pid);
      if (!p?.alive) continue;
      const slot = this.slots.get(pid);
      if (slot && !slot.isBot) {
        hasAliveHuman = true;
        if (slot.connected || slot.takeoverAgent) {
          hasActiveHuman = true;
          break;
        }
      }
    }
    if (hasAliveHuman && !hasActiveHuman) return;

    const hasTimer = (this.options.turnTimerSec ?? 0) > 0;
    const allAliveReady = this.state.playerOrder.every((pid) => {
      const p = this.state!.players.get(pid)!;
      if (!p.alive) return true;
      if (this.readyPlayers.has(pid)) return true;
      // If a human disconnected with no takeover agent and no turn timer, don't deadlock WeGo
      // once every connected alive player has committed.
      const slot = this.slots.get(pid);
      if (slot && !slot.connected && !slot.takeoverAgent && !hasTimer) {
        return true;
      }
      return false;
    });

    if (!allAliveReady) return;

    // Ensure disconnected non-takeover players have at least empty orders when auto-advancing
    for (const pid of this.state.playerOrder) {
      const p = this.state.players.get(pid);
      if (!p?.alive || this.readyPlayers.has(pid)) continue;
      if (!this.pendingOrders.has(pid)) {
        this.pendingOrders.set(pid, createEmptyTurnOrders(this.state.turn));
      }
      this.readyPlayers.add(pid);
      p.turnReady = true;
    }

    this.resolveCurrentTurn();
  }

  private resolveCurrentTurn(): void {
    if (this.disposed || !this.state || this.state.gameOver) return;
    this.clearTurnTimer();
    const turnResolved = this.state.turn;
    const ordersToResolve = new Map(this.pendingOrders);
    this.pendingOrders.clear();
    this.readyPlayers.clear();

    const res = resolveTurn(this.state, ordersToResolve);
    this.replayRecorder?.recordTurn(turnResolved, ordersToResolve, this.state);
    if (!this.state.gameOver) {
      this.startTurnTimer();
    }
    this.broadcastStateUpdate(res.events, res.rejectedOrders);
    if (this.state.gameOver) {
      this.options.onGameOver?.(this.state);
      return;
    }

    // Trigger AI takeover agents for any disconnected human slots on the newly started turn
    for (const s of this.slots.values()) {
      if (!s.connected && s.takeoverAgent) {
        this.runTakeoverForSlot(s, res.events);
      }
    }
  }

  tryStartGame(): boolean {
    if (this.disposed || this.state !== null) return false;
    const requiredPlayers = this.pendingLoadedState
      ? this.pendingLoadedState.playerOrder.length
      : this.options.minPlayers;
    if (this.slots.size < requiredPlayers) return false;
    for (const s of this.slots.values()) {
      if (!s.ready) return false;
    }

    if (this.pendingLoadedState) {
      this.state = this.pendingLoadedState;
      this.pendingLoadedState = null;
      ensureCityCenterInfra(this.state);
      this.replayRecorder = ReplayRecorder.fromSnapshot(serializeGameState(this.state));
    } else {
      const setups = [...this.slots.values()]
        .sort((a, b) => a.playerId - b.playerId)
        .map((s) => ({
          id: s.playerId,
          name: s.name,
          isBot: s.isBot,
          ...(s.nationId ? { nationId: s.nationId } : {}),
          ...(s.leaderId ? { leaderId: s.leaderId } : {}),
        }));

      this.state = createGameState(this.options.config, setups);
      this.replayRecorder = new ReplayRecorder(this.options.config, setups, this.state);
    }

    this.pendingOrders.clear();
    this.readyPlayers.clear();
    this.startTurnTimer();
    const turnTimer = this.getTurnTimerState();
    const disconnectedPlayerIds = this.getDisconnectedPlayerIds();

    for (const s of this.slots.values()) {
      if (!this.state.players.has(s.playerId)) continue;
      const view = buildPlayerView(this.state, s.playerId);
      s.lastSentView = view;
      s.conn?.send({
        type: "game_start",
        view,
        ...(turnTimer !== null ? { turnTimer } : {}),
        ...(disconnectedPlayerIds.length > 0 ? { disconnectedPlayerIds } : {}),
      });
    }
    for (const sp of this.spectators.values()) {
      const view = this.buildSpectatorView(sp);
      sp.lastSentView = view;
      sp.conn.send({
        type: "game_start",
        view,
        ...(turnTimer !== null ? { turnTimer } : {}),
        ...(disconnectedPlayerIds.length > 0 ? { disconnectedPlayerIds } : {}),
      });
    }
    this.emitObserverUpdate([]);
    return true;
  }

  private broadcastLobby(): void {
    const players = this.buildLobbyPlayers();
    const config = this.buildLobbyConfigSummary();
    const msg = {
      type: "lobby_state" as const,
      players,
      started: this.state !== null,
      hostPlayerId: this.hostPlayerId,
      config,
    };
    for (const s of this.slots.values()) {
      s.conn?.send(msg);
    }
    for (const sp of this.spectators.values()) {
      sp.conn.send(msg);
    }
  }

  private broadcastPlayerConnection(playerId: number, connected: boolean, botTakeover: boolean): void {
    const disconnectedPlayerIds = this.getDisconnectedPlayerIds();
    const msg = {
      type: "player_connection_update" as const,
      playerId,
      connected,
      botTakeover,
      disconnectedPlayerIds,
    };
    for (const s of this.slots.values()) {
      s.conn?.send(msg);
    }
    for (const sp of this.spectators.values()) {
      sp.conn.send(msg);
    }
  }

  private broadcastTurnReady(readyPlayerIds: readonly number[]): void {
    if (!this.state) return;
    for (const s of this.slots.values()) {
      s.conn?.send({ type: "turn_ready_update", turn: this.state.turn, readyPlayerIds });
    }
    for (const sp of this.spectators.values()) {
      sp.conn.send({ type: "turn_ready_update", turn: this.state.turn, readyPlayerIds });
    }
  }

  private broadcastStateUpdate(
    events: readonly GameEvent[],
    rejectedOrdersByPlayer?: ReadonlyMap<number, readonly string[]>,
    forceFull = false,
  ): void {
    if (!this.state) return;
    const useDelta = this.options.useDeltaUpdates === true && !forceFull;
    const turnTimer = this.getTurnTimerState();
    const disconnectedPlayerIds = this.getDisconnectedPlayerIds();

    for (const s of this.slots.values()) {
      if (!this.state.players.has(s.playerId)) continue;
      if (!s.conn) continue;
      const view = buildPlayerView(this.state, s.playerId);
      const visibleEvents = events.filter((ev) => this.isEventVisibleTo(ev, s.playerId));
      const rejected = rejectedOrdersByPlayer?.get(s.playerId);

      if (useDelta && s.lastSentView && s.lastSentView.turn < view.turn) {
        const delta = diffPlayerViews(s.lastSentView, view);
        s.lastSentView = view;
        s.conn.send({
          type: "state_delta",
          delta,
          events: visibleEvents,
          ...(rejected && rejected.length > 0 ? { rejectedOrders: [...rejected] } : {}),
          ...(turnTimer !== null ? { turnTimer } : {}),
          ...(disconnectedPlayerIds.length > 0 ? { disconnectedPlayerIds } : {}),
        });
      } else {
        s.lastSentView = view;
        s.conn.send({
          type: "state_update",
          view,
          events: visibleEvents,
          ...(rejected && rejected.length > 0 ? { rejectedOrders: [...rejected] } : {}),
          ...(turnTimer !== null ? { turnTimer } : {}),
          ...(disconnectedPlayerIds.length > 0 ? { disconnectedPlayerIds } : {}),
        });
      }
    }

    for (const sp of this.spectators.values()) {
      const view = this.buildSpectatorView(sp);
      const specEvents =
        sp.pov === "observer" ? events : events.filter((ev) => this.isEventVisibleTo(ev, sp.pov as number));
      if (useDelta && sp.lastSentView && sp.lastSentView.turn < view.turn) {
        const delta = diffPlayerViews(sp.lastSentView, view);
        sp.lastSentView = view;
        sp.conn.send({
          type: "state_delta",
          delta,
          events: specEvents,
          ...(turnTimer !== null ? { turnTimer } : {}),
          ...(disconnectedPlayerIds.length > 0 ? { disconnectedPlayerIds } : {}),
        });
      } else {
        sp.lastSentView = view;
        sp.conn.send({
          type: "state_update",
          view,
          events: specEvents,
          ...(turnTimer !== null ? { turnTimer } : {}),
          ...(disconnectedPlayerIds.length > 0 ? { disconnectedPlayerIds } : {}),
        });
      }
    }

    this.emitObserverUpdate(events);
  }

  /**
   * Pushes a fresh spectator `PlayerView` to local observer callbacks.
   */
  private emitObserverUpdate(events: readonly GameEvent[]): void {
    if (!this.state) return;
    const view =
      this.observerPov === "observer"
        ? buildObserverView(this.state, undefined, this.observerCombinedFog)
        : buildPlayerView(this.state, this.observerPov);
    for (const cb of this.observerCallbacks) {
      try {
        cb({ view, events });
      } catch (err) {
        console.error("[GameRoom] observer callback failed", err);
      }
    }
  }

  private isEventVisibleTo(ev: GameEvent, playerId: number): boolean {
    if (!this.state) return false;
    switch (ev.type) {
      case "turn_started":
      case "game_over":
      case "player_eliminated":
      case "spaceship_launched":
      case "spaceship_destroyed":
      case "global_warming":
      case "nuclear_winter":
        return true;
      case "wonder_built":
        return ev.ownerId === playerId;
      case "wonder_destroyed": {
        if (ev.previousOwnerId === playerId || ev.conquerorId === playerId) return true;
        const city = this.state.cities.get(ev.cityId);
        if (!city) return false;
        const p = this.state.players.get(playerId);
        const idx = city.row * this.state.topology.width + city.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "tech_researched":
      case "government_changed":
      case "spaceship_part_built":
      case "barbarian_ransom":
        return ev.playerId === playerId;
      case "barbarian_camp_cleared": {
        if (ev.playerId === playerId) return true;
        const p = this.state.players.get(playerId);
        const idx = ev.coord.row * this.state.topology.width + ev.coord.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "tile_pillaged": {
        const idx = ev.coord.row * this.state.topology.width + ev.coord.col;
        const tile = this.state.tiles[idx];
        if (tile?.ownerId === playerId) return true;
        const p = this.state.players.get(playerId);
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "city_investigated":
        return ev.viewerId === playerId;
      case "spy_action":
        return ev.actorPlayerId === playerId || ev.targetPlayerId === playerId;
      case "unit_upgraded":
      case "unit_disbanded":
      case "unit_home_changed":
      case "production_bought":
      case "unit_crashed_fuel":
        return ev.ownerId === playerId;
      case "unit_loaded": {
        if (ev.ownerId !== undefined) return ev.ownerId === playerId;
        const u = this.state.units.get(ev.unitId);
        return u?.ownerId === playerId;
      }
      case "unit_unloaded":
      case "unit_paradropped": {
        const p = this.state.players.get(playerId);
        const toIdx = ev.to.row * this.state.topology.width + ev.to.col;
        return (p?.vision.levels[toIdx] ?? 0) === 2;
      }
      case "nuke_detonated":
        return true;
      case "first_contact":
      case "diplomacy_changed":
      case "open_borders_changed":
        return ev.playerA === playerId || ev.playerB === playerId;
      case "embassy_established":
        return ev.viewerId === playerId || ev.targetId === playerId;
      case "treaty_proposed":
      case "treaty_accepted":
      case "treaty_rejected":
      case "treaty_expired":
      case "gpt_deal_ended":
        return ev.fromPlayerId === playerId || ev.toPlayerId === playerId;
      case "city_traded": {
        if (ev.fromPlayerId === playerId || ev.toPlayerId === playerId) return true;
        const p = this.state.players.get(playerId);
        const idx = ev.coord.row * this.state.topology.width + ev.coord.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "trade_route_established":
        return ev.ownerAId === playerId || ev.ownerBId === playerId;
      case "trade_route_canceled": {
        if (ev.ownerAId !== undefined || ev.ownerBId !== undefined) {
          return ev.ownerAId === playerId || ev.ownerBId === playerId;
        }
        const cA = this.state.cities.get(ev.cityAId);
        const cB = this.state.cities.get(ev.cityBId);
        return cA?.ownerId === playerId || cB?.ownerId === playerId;
      }
      case "building_sold":
      case "unit_disbanded_upkeep":
        return ev.ownerId === playerId;
      case "production_completed": {
        if (ev.ownerId !== undefined) return ev.ownerId === playerId;
        const city = this.state.cities.get(ev.cityId);
        return city !== undefined && city.ownerId === playerId;
      }
      case "city_founded": {
        if (ev.ownerId === playerId) return true;
        const p = this.state.players.get(playerId);
        const idx = ev.coord.row * this.state.topology.width + ev.coord.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "city_captured": {
        if (ev.oldOwnerId === playerId || ev.newOwnerId === playerId) return true;
        const coord = ev.coord ?? this.state.cities.get(ev.cityId);
        if (!coord) return false;
        const p = this.state.players.get(playerId);
        const idx = coord.row * this.state.topology.width + coord.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "city_grew":
      case "city_disorder":
      case "city_celebrating": {
        const city = this.state.cities.get(ev.cityId);
        if (!city) return false;
        if (city.ownerId === playerId) return true;
        const p = this.state.players.get(playerId);
        const idx = city.row * this.state.topology.width + city.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
      case "unit_moved": {
        const p = this.state.players.get(playerId);
        const toIdx = ev.to.row * this.state.topology.width + ev.to.col;
        return (p?.vision.levels[toIdx] ?? 0) === 2;
      }
      case "combat_resolved":
      case "tile_bombarded":
      case "tile_improved":
      case "terrain_transformed":
      case "tile_polluted":
      case "barbarian_camp_spawned":
      case "barbarian_uprising": {
        const p = this.state.players.get(playerId);
        const idx = ev.coord.row * this.state.topology.width + ev.coord.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
    }
  }
}

/**
 * Rebuilds a resumable `GameRoom` from a `.metis-save.json` file.
 * Callers get the room plus a plain player roster (id/name/isBot/nation/leader) so they can
 * reconnect humans and bots without ever touching the authoritative `GameState`.
 */
export function loadRoomFromSaveFile(path: string, options: { readonly saveDir?: string } = {}): LoadedRoomInfo {
  const raw = readFileSync(path, "utf8");
  const state = deserializeGameState(JSON.parse(raw));
  ensureCityCenterInfra(state);
  const room = new GameRoom({
    config: state.config,
    minPlayers: state.playerOrder.length,
    initialState: state,
    ...(options.saveDir ? { saveDir: options.saveDir } : {}),
  });
  const players: LoadedRoomPlayer[] = state.playerOrder.map((pid) => {
    const p = state.players.get(pid)!;
    return {
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      ...(p.nationId ? { nationId: p.nationId } : {}),
      ...(p.leaderId ? { leaderId: p.leaderId } : {}),
    };
  });
  return { room, config: state.config, players };
}
