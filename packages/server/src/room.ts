import {
  applyCommand,
  buildPlayerView,
  createGameState,
  type GameConfig,
  type GameEvent,
  type GameState,
} from "@arete/engine";
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type LobbyPlayerSummary,
  type ServerClientConnection,
} from "@arete/protocol";

interface ConnectedSlot {
  readonly playerId: number;
  name: string;
  isBot: boolean;
  ready: boolean;
  readonly conn: ServerClientConnection;
}

export interface RoomOptions {
  readonly config: GameConfig;
  readonly minPlayers: number;
  readonly autoStartWhenAllReady?: boolean;
  readonly onGameOver?: (state: GameState) => void;
}

/**
 * Authoritative GameRoom managing lobby slots, command dispatch,
 * and strictly fog-of-war-filtered state broadcasts.
 */
export class GameRoom {
  private readonly options: RoomOptions;
  private readonly slots = new Map<number, ConnectedSlot>();
  private nextPlayerId = 1;
  private state: GameState | null = null;

  constructor(options: RoomOptions) {
    this.options = options;
  }

  getState(): GameState | null {
    return this.state;
  }

  isStarted(): boolean {
    return this.state !== null;
  }

  attachConnection(conn: ServerClientConnection): void {
    let slot: ConnectedSlot | null = null;

    conn.onMessage((msg: ClientMessage) => {
      if (msg.type === "hello") {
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
        const playerId = this.nextPlayerId++;
        slot = {
          playerId,
          name: msg.name.slice(0, 32) || `Player ${playerId}`,
          isBot: msg.isBot,
          ready: false,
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
        for (const s of this.slots.values()) {
          s.conn.send({ type: "chat", fromPlayerId: slot.playerId, text: msg.text });
        }
        return;
      }

      if (msg.type === "command") {
        if (!this.state) {
          conn.send({ type: "command_rejected", seq: msg.seq, reason: "Game has not started" });
          return;
        }
        const result = applyCommand(this.state, slot.playerId, msg.command);
        if (!result.ok) {
          conn.send({ type: "command_rejected", seq: msg.seq, reason: result.reason });
          return;
        }
        this.broadcastStateUpdate(result.events);
        if (this.state.gameOver) {
          this.options.onGameOver?.(this.state);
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
    if (this.slots.size < this.options.minPlayers) return false;
    for (const s of this.slots.values()) {
      if (!s.ready) return false;
    }

    const setups = [...this.slots.values()]
      .sort((a, b) => a.playerId - b.playerId)
      .map((s) => ({ id: s.playerId, name: s.name, isBot: s.isBot }));

    this.state = createGameState(this.options.config, setups);

    for (const s of this.slots.values()) {
      const view = buildPlayerView(this.state, s.playerId);
      s.conn.send({ type: "game_start", view });
    }
    return true;
  }

  private broadcastLobby(): void {
    const players: LobbyPlayerSummary[] = [...this.slots.values()]
      .sort((a, b) => a.playerId - b.playerId)
      .map((s) => ({ id: s.playerId, name: s.name, isBot: s.isBot, ready: s.ready }));
    for (const s of this.slots.values()) {
      s.conn.send({ type: "lobby_state", players, started: this.state !== null });
    }
  }

  private broadcastStateUpdate(events: readonly GameEvent[]): void {
    if (!this.state) return;
    for (const s of this.slots.values()) {
      const view = buildPlayerView(this.state, s.playerId);
      // Filter events so hidden tile/unit events are not leaked outside player's vision
      const visibleEvents = events.filter((ev) => this.isEventVisibleTo(ev, s.playerId));
      s.conn.send({ type: "state_update", view, events: visibleEvents });
    }
  }

  private isEventVisibleTo(ev: GameEvent, playerId: number): boolean {
    if (!this.state) return false;
    switch (ev.type) {
      case "turn_started":
      case "game_over":
      case "player_eliminated":
      case "wonder_built":
        return true;
      case "tech_researched":
      case "government_changed":
        return ev.playerId === playerId;
      case "city_investigated":
        return ev.viewerId === playerId;
      case "spy_action":
        return ev.actorPlayerId === playerId || ev.targetPlayerId === playerId;
      case "unit_upgraded":
      case "production_bought":
      case "unit_crashed_fuel":
        return ev.ownerId === playerId;
      case "unit_loaded": {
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
        return ev.playerA === playerId || ev.playerB === playerId;
      case "embassy_established":
        return ev.viewerId === playerId || ev.targetId === playerId;
      case "treaty_proposed":
      case "treaty_accepted":
      case "treaty_rejected":
        return ev.fromPlayerId === playerId || ev.toPlayerId === playerId;
      case "trade_route_established":
        return ev.ownerAId === playerId || ev.ownerBId === playerId;
      case "trade_route_canceled": {
        const cA = this.state.cities.get(ev.cityAId);
        const cB = this.state.cities.get(ev.cityBId);
        return cA?.ownerId === playerId || cB?.ownerId === playerId;
      }
      case "building_sold":
      case "unit_disbanded_upkeep":
        return ev.ownerId === playerId;
      case "city_founded":
      case "city_captured":
      case "city_grew":
      case "city_disorder":
      case "city_celebrating":
      case "production_completed": {
        const city = this.state.cities.get(ev.cityId);
        if (!city) return true;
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
      case "terrain_transformed": {
        const p = this.state.players.get(playerId);
        const idx = ev.coord.row * this.state.topology.width + ev.coord.col;
        return (p?.vision.levels[idx] ?? 0) === 2;
      }
    }
  }
}
