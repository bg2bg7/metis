import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildObserverView,
  buildPlayerView,
  createGameState,
  deserializeGameState,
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
  type LobbyPlayerSummary,
  PROTOCOL_VERSION,
  type ServerClientConnection,
} from "@metis/protocol";

import { BARBARIAN_PLAYER_ID, type LeaderId, type NationId } from "@metis/shared";

interface ConnectedSlot {
  readonly playerId: number;
  name: string;
  isBot: boolean;
  ready: boolean;
  nationId?: NationId;
  leaderId?: LeaderId;
  readonly conn: ServerClientConnection;
}

export interface RoomOptions {
  readonly config: GameConfig;
  readonly minPlayers: number;
  /** Optional upper bound on lobby player slots (defaults to unlimited for new games, or loaded player count for saves). */
  readonly maxPlayers?: number;
  readonly autoStartWhenAllReady?: boolean;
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

/** Local spectator point-of-view: a single player's fog, or the omniscient observer. */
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

/**
 * Authoritative WeGo GameRoom managing lobby slots, uniform `submit_orders` handling,
 * simultaneous turn resolution, deterministic replay recording, save/load snapshots,
 * and strictly fog-of-war-filtered state broadcasts.
 * Treats human clients, AI bots, and external scripts 100% identically.
 */
export class GameRoom {
  private readonly options: RoomOptions;
  private readonly slots = new Map<number, ConnectedSlot>();
  private nextPlayerId = 1;
  private state: GameState | null = null;
  private pendingLoadedState: GameState | null = null;
  private pendingOrders = new Map<number, TurnOrders>();
  private readyPlayers = new Set<number>();
  private replayRecorder: ReplayRecorder | null = null;
  private readonly observerCallbacks = new Set<(update: ObserverUpdate) => void>();
  private observerPov: ObserverPov = "observer";
  private observerCombinedFog = true;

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

  getReadyPlayerIds(): number[] {
    return [...this.readyPlayers].sort((a, b) => a - b);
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
    this.pendingOrders.clear();
    this.readyPlayers.clear();
    this.replayRecorder = ReplayRecorder.fromSnapshot(serializeGameState(loaded));

    if (this.state !== null || this.slots.size >= loaded.playerOrder.length) {
      this.state = loaded;
      this.pendingLoadedState = null;
      this.broadcastStateUpdate([]);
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

  attachConnection(conn: ServerClientConnection): void {
    let slot: ConnectedSlot | null = null;

    conn.onMessage((msg: ClientMessage) => {
      if (msg.type === "hello") {
        if (slot !== null) {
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
        slot = {
          playerId,
          name: safeName || `Player ${playerId}`,
          isBot: msg.isBot,
          ready: false,
          ...(msg.nationId ? { nationId: msg.nationId } : {}),
          ...(msg.leaderId ? { leaderId: msg.leaderId } : {}),
          conn,
        };
        this.slots.set(playerId, slot);
        conn.send({ type: "welcome", version: PROTOCOL_VERSION, playerId });
        this.broadcastLobby();
        return;
      }

      if (!slot) {
        conn.send({ type: "error", message: "Must send hello first" });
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

      if (msg.type === "chat") {
        const trimmed = msg.text.trim();
        if (trimmed === "/save" || trimmed.startsWith("/save ")) {
          const arg = trimmed.slice("/save".length).trim();
          if (!this.state) {
            slot.conn.send({ type: "chat", fromPlayerId: 0, text: "[Server] Cannot save: game has not started." });
            return;
          }
          try {
            const saved = this.saveToDisk(arg || undefined);
            const notice = `[Server] Saved Turn ${saved.turn} (${saved.stateHash}) -> ${saved.savePath}`;
            for (const s of this.slots.values()) {
              s.conn.send({ type: "chat", fromPlayerId: 0, text: notice });
            }
          } catch (err) {
            slot.conn.send({
              type: "chat",
              fromPlayerId: 0,
              text: `[Server] Save failed: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
          return;
        }
        for (const s of this.slots.values()) {
          s.conn.send({ type: "chat", fromPlayerId: slot.playerId, text: msg.text });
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

        // If every alive player has committed, resolve the turn simultaneously
        const allAliveReady = this.state.playerOrder.every((pid) => {
          const p = this.state!.players.get(pid)!;
          return !p.alive || this.readyPlayers.has(pid);
        });
        if (allAliveReady) {
          const turnResolved = this.state.turn;
          const ordersToResolve = new Map(this.pendingOrders);
          this.pendingOrders.clear();
          this.readyPlayers.clear();

          const res = resolveTurn(this.state, ordersToResolve);
          this.replayRecorder?.recordTurn(turnResolved, ordersToResolve, this.state);
          this.broadcastStateUpdate(res.events, res.rejectedOrders);
          if (this.state.gameOver) {
            this.options.onGameOver?.(this.state);
          }
        }
      }
    });

    conn.onClose(() => {
      if (slot && this.state === null) {
        this.slots.delete(slot.playerId);
        this.broadcastLobby();
      }
    });
  }

  tryStartGame(): boolean {
    if (this.state !== null) return false;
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

    for (const s of this.slots.values()) {
      if (!this.state.players.has(s.playerId)) continue;
      const view = buildPlayerView(this.state, s.playerId);
      s.conn.send({ type: "game_start", view });
    }
    this.emitObserverUpdate([]);
    return true;
  }

  private broadcastLobby(): void {
    const players: LobbyPlayerSummary[] = [...this.slots.values()]
      .sort((a, b) => a.playerId - b.playerId)
      .map((s) => ({
        id: s.playerId,
        name: s.name,
        isBot: s.isBot,
        ready: s.ready,
        ...(s.nationId ? { nationId: s.nationId } : {}),
        ...(s.leaderId ? { leaderId: s.leaderId } : {}),
      }));
    for (const s of this.slots.values()) {
      s.conn.send({ type: "lobby_state", players, started: this.state !== null });
    }
  }

  private broadcastTurnReady(readyPlayerIds: readonly number[]): void {
    if (!this.state) return;
    for (const s of this.slots.values()) {
      s.conn.send({ type: "turn_ready_update", turn: this.state.turn, readyPlayerIds });
    }
  }

  private broadcastStateUpdate(
    events: readonly GameEvent[],
    rejectedOrdersByPlayer?: ReadonlyMap<number, readonly string[]>,
  ): void {
    if (!this.state) return;
    for (const s of this.slots.values()) {
      if (!this.state.players.has(s.playerId)) continue;
      const view = buildPlayerView(this.state, s.playerId);
      const visibleEvents = events.filter((ev) => this.isEventVisibleTo(ev, s.playerId));
      const rejected = rejectedOrdersByPlayer?.get(s.playerId);
      s.conn.send({
        type: "state_update",
        view,
        events: visibleEvents,
        ...(rejected && rejected.length > 0 ? { rejectedOrders: [...rejected] } : {}),
      });
    }
    this.emitObserverUpdate(events);
  }

  /**
   * Pushes a fresh spectator `PlayerView` to local observer callbacks.
   * Local-only: remote `/ws` clients keep receiving strictly player-scoped views.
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
      case "wonder_built":
      case "spaceship_launched":
      case "spaceship_destroyed":
      case "global_warming":
      case "nuclear_winter":
        return true;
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
      case "wonder_race_lost":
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
