import { type GameEvent, type PlayerView, type PlayerViewDelta, parseTurnOrders, type TurnOrders } from "@metis/engine";
import { isLeaderId, isNationId, type LeaderId, type NationId } from "@metis/shared";

export const PROTOCOL_VERSION = 3;

export type ClientRole = "player" | "spectator";
export type SpectatorPovTarget = number | "observer";

export type ClientMessage =
  | {
      readonly type: "hello";
      readonly version: number;
      readonly name: string;
      readonly isBot: boolean;
      readonly nationId?: NationId;
      readonly leaderId?: LeaderId;
      readonly reconnectToken?: string;
      readonly role?: ClientRole;
      readonly spectatorToken?: string;
    }
  | { readonly type: "ready"; readonly ready: boolean }
  | {
      readonly type: "lobby_update";
      readonly nationId?: NationId | null;
      readonly leaderId?: LeaderId | null;
    }
  | { readonly type: "start_game" }
  | { readonly type: "cancel_lobby" }
  | {
      readonly type: "set_spectator_pov";
      readonly pov: SpectatorPovTarget;
      readonly combinedFog: boolean;
    }
  | {
      readonly type: "submit_orders";
      readonly seq: number;
      readonly turn: number;
      readonly orders: TurnOrders;
      readonly ready: boolean;
    }
  | { readonly type: "chat"; readonly text: string };

export interface LobbyPlayerSummary {
  readonly id: number;
  readonly name: string;
  readonly isBot: boolean;
  readonly ready: boolean;
  readonly connected?: boolean;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
}

export interface LobbyConfigSummary {
  readonly mapScript: string;
  readonly width: number;
  readonly height: number;
  readonly maxTurns: number;
  readonly minPlayers: number;
  readonly maxPlayers?: number;
  readonly turnTimerSec: number;
  readonly allowSpectators: boolean;
  readonly botTakeover: boolean;
}

export interface TurnTimerState {
  readonly turn: number;
  readonly durationSec: number;
  readonly remainingMs: number;
}

export type ServerMessage =
  | {
      readonly type: "welcome";
      readonly version: number;
      readonly playerId: number;
      readonly reconnectToken?: string;
      readonly isHost?: boolean;
      readonly reconnected?: boolean;
      readonly isSpectator?: boolean;
    }
  | {
      readonly type: "lobby_state";
      readonly players: readonly LobbyPlayerSummary[];
      readonly started: boolean;
      readonly hostPlayerId?: number | null;
      readonly config?: LobbyConfigSummary;
      readonly cancelled?: boolean;
      readonly cancelReason?: string;
    }
  | {
      readonly type: "game_start";
      readonly view: PlayerView;
      readonly turnTimer?: TurnTimerState | null;
      readonly disconnectedPlayerIds?: readonly number[];
    }
  | {
      readonly type: "state_update";
      readonly view: PlayerView;
      readonly events: readonly GameEvent[];
      /** Per-player rejected order reasons from `resolveTurn()`, strictly scoped to the recipient. */
      readonly rejectedOrders?: readonly string[];
      readonly turnTimer?: TurnTimerState | null;
      readonly disconnectedPlayerIds?: readonly number[];
    }
  | {
      readonly type: "state_delta";
      readonly delta: PlayerViewDelta;
      readonly events: readonly GameEvent[];
      /** Per-player rejected order reasons from `resolveTurn()`, strictly scoped to the recipient. */
      readonly rejectedOrders?: readonly string[];
      readonly turnTimer?: TurnTimerState | null;
      readonly disconnectedPlayerIds?: readonly number[];
    }
  | {
      readonly type: "player_connection_update";
      readonly playerId: number;
      readonly connected: boolean;
      readonly botTakeover?: boolean;
      readonly disconnectedPlayerIds: readonly number[];
    }
  | {
      readonly type: "turn_timer_update";
      readonly timer: TurnTimerState | null;
    }
  | {
      readonly type: "orders_accepted";
      readonly seq: number;
      readonly turn: number;
      readonly ready: boolean;
      readonly readyPlayerIds: readonly number[];
    }
  | { readonly type: "orders_rejected"; readonly seq: number; readonly reason: string }
  | { readonly type: "turn_ready_update"; readonly turn: number; readonly readyPlayerIds: readonly number[] }
  | { readonly type: "chat"; readonly fromPlayerId: number; readonly text: string }
  | { readonly type: "error"; readonly message: string };

export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || typeof obj.type !== "string") return null;
    switch (obj.type) {
      case "hello": {
        if (
          typeof obj.version !== "number" ||
          !Number.isInteger(obj.version) ||
          typeof obj.name !== "string" ||
          typeof obj.isBot !== "boolean"
        ) {
          return null;
        }
        const nationId = isNationId(obj.nationId) ? obj.nationId : undefined;
        const leaderId = isLeaderId(obj.leaderId) ? obj.leaderId : undefined;
        let reconnectToken: string | undefined;
        if (obj.reconnectToken !== undefined) {
          if (typeof obj.reconnectToken !== "string" || obj.reconnectToken.length > 128) return null;
          reconnectToken = obj.reconnectToken;
        }
        let role: ClientRole | undefined;
        if (obj.role !== undefined) {
          if (obj.role !== "player" && obj.role !== "spectator") return null;
          role = obj.role;
        }
        let spectatorToken: string | undefined;
        if (obj.spectatorToken !== undefined) {
          if (typeof obj.spectatorToken !== "string" || obj.spectatorToken.length > 128) return null;
          spectatorToken = obj.spectatorToken;
        }
        return {
          type: "hello",
          version: obj.version,
          name: obj.name.slice(0, 64),
          isBot: obj.isBot,
          ...(nationId ? { nationId } : {}),
          ...(leaderId ? { leaderId } : {}),
          ...(reconnectToken ? { reconnectToken } : {}),
          ...(role ? { role } : {}),
          ...(spectatorToken ? { spectatorToken } : {}),
        };
      }
      case "ready":
        if (typeof obj.ready !== "boolean") return null;
        return { type: "ready", ready: obj.ready };
      case "lobby_update": {
        let nationId: NationId | null | undefined;
        if (obj.nationId !== undefined) {
          if (obj.nationId !== null && !isNationId(obj.nationId)) return null;
          nationId = obj.nationId;
        }
        let leaderId: LeaderId | null | undefined;
        if (obj.leaderId !== undefined) {
          if (obj.leaderId !== null && !isLeaderId(obj.leaderId)) return null;
          leaderId = obj.leaderId;
        }
        return {
          type: "lobby_update",
          ...(nationId !== undefined ? { nationId } : {}),
          ...(leaderId !== undefined ? { leaderId } : {}),
        };
      }
      case "start_game":
        return { type: "start_game" };
      case "cancel_lobby":
        return { type: "cancel_lobby" };
      case "set_spectator_pov": {
        if (typeof obj.combinedFog !== "boolean") return null;
        if (obj.pov !== "observer" && (typeof obj.pov !== "number" || !Number.isInteger(obj.pov) || obj.pov < 0)) {
          return null;
        }
        return {
          type: "set_spectator_pov",
          pov: obj.pov,
          combinedFog: obj.combinedFog,
        };
      }
      case "submit_orders": {
        if (
          typeof obj.seq !== "number" ||
          !Number.isInteger(obj.seq) ||
          typeof obj.turn !== "number" ||
          !Number.isInteger(obj.turn) ||
          obj.turn < 1 ||
          typeof obj.ready !== "boolean"
        ) {
          return null;
        }
        const orders = parseTurnOrders(obj.orders);
        if (!orders) return null;
        return { type: "submit_orders", seq: obj.seq, turn: obj.turn, orders, ready: obj.ready };
      }
      case "chat":
        if (typeof obj.text !== "string") return null;
        return { type: "chat", text: obj.text.slice(0, 500) };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

function isIntArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((n) => typeof n === "number" && Number.isInteger(n));
}

function isPlayerViewShape(v: unknown): v is PlayerView {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.turn === "number" &&
    Number.isInteger(o.turn) &&
    o.turn >= 1 &&
    typeof o.gameOver === "boolean" &&
    o.topology !== null &&
    typeof o.topology === "object" &&
    o.self !== null &&
    typeof o.self === "object" &&
    Array.isArray(o.tiles) &&
    Array.isArray(o.players) &&
    Array.isArray(o.units) &&
    Array.isArray(o.cities)
  );
}

function isPlayerViewDeltaShape(v: unknown): v is PlayerViewDelta {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.baseTurn === "number" &&
    Number.isInteger(o.baseTurn) &&
    o.baseTurn >= 1 &&
    typeof o.turn === "number" &&
    Number.isInteger(o.turn) &&
    o.turn >= 1 &&
    typeof o.gameOver === "boolean" &&
    o.self !== null &&
    typeof o.self === "object" &&
    Array.isArray(o.players) &&
    Array.isArray(o.tileChanges) &&
    Array.isArray(o.unitUpserts) &&
    isIntArray(o.unitRemovals) &&
    Array.isArray(o.cityUpserts) &&
    isIntArray(o.cityRemovals) &&
    Array.isArray(o.turnHistoryAppends) &&
    (o.turnHistoryReset === undefined || typeof o.turnHistoryReset === "boolean")
  );
}

function isTurnTimerState(v: unknown): v is TurnTimerState {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.turn === "number" &&
    Number.isInteger(o.turn) &&
    o.turn >= 1 &&
    typeof o.durationSec === "number" &&
    Number.isFinite(o.durationSec) &&
    o.durationSec >= 0 &&
    typeof o.remainingMs === "number" &&
    Number.isFinite(o.remainingMs) &&
    o.remainingMs >= 0
  );
}

function isLobbyConfigSummary(v: unknown): v is LobbyConfigSummary {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.mapScript === "string" &&
    typeof o.width === "number" &&
    Number.isInteger(o.width) &&
    typeof o.height === "number" &&
    Number.isInteger(o.height) &&
    typeof o.maxTurns === "number" &&
    Number.isInteger(o.maxTurns) &&
    typeof o.minPlayers === "number" &&
    Number.isInteger(o.minPlayers) &&
    (o.maxPlayers === undefined || (typeof o.maxPlayers === "number" && Number.isInteger(o.maxPlayers))) &&
    typeof o.turnTimerSec === "number" &&
    Number.isFinite(o.turnTimerSec) &&
    typeof o.allowSpectators === "boolean" &&
    typeof o.botTakeover === "boolean"
  );
}

function isLobbyPlayerSummary(v: unknown): v is LobbyPlayerSummary {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === "number" &&
    Number.isInteger(o.id) &&
    typeof o.name === "string" &&
    typeof o.isBot === "boolean" &&
    typeof o.ready === "boolean" &&
    (o.connected === undefined || typeof o.connected === "boolean") &&
    (o.nationId === undefined || isNationId(o.nationId)) &&
    (o.leaderId === undefined || isLeaderId(o.leaderId))
  );
}

function parseOptionalTurnTimer(raw: unknown): TurnTimerState | null | undefined | "invalid" {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  return isTurnTimerState(raw) ? raw : "invalid";
}

function parseOptionalIntArray(raw: unknown): readonly number[] | undefined | "invalid" {
  if (raw === undefined) return undefined;
  return isIntArray(raw) ? raw : "invalid";
}

export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || typeof obj.type !== "string") return null;
    switch (obj.type) {
      case "welcome":
        if (
          typeof obj.version !== "number" ||
          !Number.isInteger(obj.version) ||
          typeof obj.playerId !== "number" ||
          !Number.isInteger(obj.playerId) ||
          (obj.reconnectToken !== undefined && typeof obj.reconnectToken !== "string") ||
          (obj.isHost !== undefined && typeof obj.isHost !== "boolean") ||
          (obj.reconnected !== undefined && typeof obj.reconnected !== "boolean") ||
          (obj.isSpectator !== undefined && typeof obj.isSpectator !== "boolean")
        ) {
          return null;
        }
        return {
          type: "welcome",
          version: obj.version,
          playerId: obj.playerId,
          ...(obj.reconnectToken !== undefined ? { reconnectToken: obj.reconnectToken } : {}),
          ...(obj.isHost !== undefined ? { isHost: obj.isHost } : {}),
          ...(obj.reconnected !== undefined ? { reconnected: obj.reconnected } : {}),
          ...(obj.isSpectator !== undefined ? { isSpectator: obj.isSpectator } : {}),
        };
      case "lobby_state":
        if (
          !Array.isArray(obj.players) ||
          !obj.players.every(isLobbyPlayerSummary) ||
          typeof obj.started !== "boolean" ||
          (obj.hostPlayerId !== undefined &&
            obj.hostPlayerId !== null &&
            (typeof obj.hostPlayerId !== "number" || !Number.isInteger(obj.hostPlayerId))) ||
          (obj.config !== undefined && !isLobbyConfigSummary(obj.config)) ||
          (obj.cancelled !== undefined && typeof obj.cancelled !== "boolean") ||
          (obj.cancelReason !== undefined && typeof obj.cancelReason !== "string")
        ) {
          return null;
        }
        return {
          type: "lobby_state",
          players: obj.players,
          started: obj.started,
          ...(obj.hostPlayerId !== undefined ? { hostPlayerId: obj.hostPlayerId } : {}),
          ...(obj.config !== undefined ? { config: obj.config } : {}),
          ...(obj.cancelled !== undefined ? { cancelled: obj.cancelled } : {}),
          ...(obj.cancelReason !== undefined ? { cancelReason: obj.cancelReason } : {}),
        };
      case "game_start": {
        if (!isPlayerViewShape(obj.view)) return null;
        const turnTimer = parseOptionalTurnTimer(obj.turnTimer);
        if (turnTimer === "invalid") return null;
        const disconnectedPlayerIds = parseOptionalIntArray(obj.disconnectedPlayerIds);
        if (disconnectedPlayerIds === "invalid") return null;
        return {
          type: "game_start",
          view: obj.view,
          ...(turnTimer !== undefined ? { turnTimer } : {}),
          ...(disconnectedPlayerIds !== undefined ? { disconnectedPlayerIds } : {}),
        };
      }
      case "state_update": {
        if (
          !isPlayerViewShape(obj.view) ||
          !Array.isArray(obj.events) ||
          !obj.events.every(
            (ev) => ev !== null && typeof ev === "object" && typeof (ev as Record<string, unknown>).type === "string",
          )
        ) {
          return null;
        }
        let rejectedOrders: readonly string[] | undefined;
        if (obj.rejectedOrders !== undefined) {
          if (!Array.isArray(obj.rejectedOrders) || !obj.rejectedOrders.every((r) => typeof r === "string")) {
            return null;
          }
          rejectedOrders = obj.rejectedOrders;
        }
        const turnTimer = parseOptionalTurnTimer(obj.turnTimer);
        if (turnTimer === "invalid") return null;
        const disconnectedPlayerIds = parseOptionalIntArray(obj.disconnectedPlayerIds);
        if (disconnectedPlayerIds === "invalid") return null;
        return {
          type: "state_update",
          view: obj.view,
          events: obj.events as GameEvent[],
          ...(rejectedOrders ? { rejectedOrders } : {}),
          ...(turnTimer !== undefined ? { turnTimer } : {}),
          ...(disconnectedPlayerIds !== undefined ? { disconnectedPlayerIds } : {}),
        };
      }
      case "state_delta": {
        if (
          !isPlayerViewDeltaShape(obj.delta) ||
          !Array.isArray(obj.events) ||
          !obj.events.every(
            (ev) => ev !== null && typeof ev === "object" && typeof (ev as Record<string, unknown>).type === "string",
          )
        ) {
          return null;
        }
        let rejectedOrders: readonly string[] | undefined;
        if (obj.rejectedOrders !== undefined) {
          if (!Array.isArray(obj.rejectedOrders) || !obj.rejectedOrders.every((r) => typeof r === "string")) {
            return null;
          }
          rejectedOrders = obj.rejectedOrders;
        }
        const turnTimer = parseOptionalTurnTimer(obj.turnTimer);
        if (turnTimer === "invalid") return null;
        const disconnectedPlayerIds = parseOptionalIntArray(obj.disconnectedPlayerIds);
        if (disconnectedPlayerIds === "invalid") return null;
        return {
          type: "state_delta",
          delta: obj.delta,
          events: obj.events as GameEvent[],
          ...(rejectedOrders ? { rejectedOrders } : {}),
          ...(turnTimer !== undefined ? { turnTimer } : {}),
          ...(disconnectedPlayerIds !== undefined ? { disconnectedPlayerIds } : {}),
        };
      }
      case "player_connection_update":
        if (
          typeof obj.playerId !== "number" ||
          !Number.isInteger(obj.playerId) ||
          typeof obj.connected !== "boolean" ||
          (obj.botTakeover !== undefined && typeof obj.botTakeover !== "boolean") ||
          !isIntArray(obj.disconnectedPlayerIds)
        ) {
          return null;
        }
        return {
          type: "player_connection_update",
          playerId: obj.playerId,
          connected: obj.connected,
          ...(obj.botTakeover !== undefined ? { botTakeover: obj.botTakeover } : {}),
          disconnectedPlayerIds: obj.disconnectedPlayerIds,
        };
      case "turn_timer_update": {
        const timer = parseOptionalTurnTimer(obj.timer);
        if (timer === undefined || timer === "invalid") return null;
        return { type: "turn_timer_update", timer };
      }
      case "orders_accepted":
        if (
          typeof obj.seq !== "number" ||
          !Number.isInteger(obj.seq) ||
          typeof obj.turn !== "number" ||
          !Number.isInteger(obj.turn) ||
          obj.turn < 1 ||
          typeof obj.ready !== "boolean" ||
          !isIntArray(obj.readyPlayerIds)
        ) {
          return null;
        }
        return {
          type: "orders_accepted",
          seq: obj.seq,
          turn: obj.turn,
          ready: obj.ready,
          readyPlayerIds: obj.readyPlayerIds,
        };
      case "orders_rejected":
        if (typeof obj.seq !== "number" || !Number.isInteger(obj.seq) || typeof obj.reason !== "string") {
          return null;
        }
        return { type: "orders_rejected", seq: obj.seq, reason: obj.reason };
      case "turn_ready_update":
        if (
          typeof obj.turn !== "number" ||
          !Number.isInteger(obj.turn) ||
          obj.turn < 1 ||
          !isIntArray(obj.readyPlayerIds)
        ) {
          return null;
        }
        return { type: "turn_ready_update", turn: obj.turn, readyPlayerIds: obj.readyPlayerIds };
      case "chat":
        if (
          typeof obj.fromPlayerId !== "number" ||
          !Number.isInteger(obj.fromPlayerId) ||
          typeof obj.text !== "string"
        ) {
          return null;
        }
        return { type: "chat", fromPlayerId: obj.fromPlayerId, text: obj.text };
      case "error":
        if (typeof obj.message !== "string") return null;
        return { type: "error", message: obj.message };
      default:
        return null;
    }
  } catch {
    return null;
  }
}
