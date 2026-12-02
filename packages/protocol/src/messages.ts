import { type GameEvent, type PlayerView, parseTurnOrders, type TurnOrders } from "@metis/engine";
import { isLeaderId, isNationId, type LeaderId, type NationId } from "@metis/shared";

export const PROTOCOL_VERSION = 2;

export type ClientMessage =
  | {
      readonly type: "hello";
      readonly version: number;
      readonly name: string;
      readonly isBot: boolean;
      readonly nationId?: NationId;
      readonly leaderId?: LeaderId;
    }
  | { readonly type: "ready"; readonly ready: boolean }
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
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
}

export type ServerMessage =
  | { readonly type: "welcome"; readonly version: number; readonly playerId: number }
  | { readonly type: "lobby_state"; readonly players: readonly LobbyPlayerSummary[]; readonly started: boolean }
  | { readonly type: "game_start"; readonly view: PlayerView }
  | {
      readonly type: "state_update";
      readonly view: PlayerView;
      readonly events: readonly GameEvent[];
      /** Per-player rejected order reasons from `resolveTurn()`, strictly scoped to the recipient. */
      readonly rejectedOrders?: readonly string[];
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
        return {
          type: "hello",
          version: obj.version,
          name: obj.name.slice(0, 64),
          isBot: obj.isBot,
          ...(nationId ? { nationId } : {}),
          ...(leaderId ? { leaderId } : {}),
        };
      }
      case "ready":
        if (typeof obj.ready !== "boolean") return null;
        return { type: "ready", ready: obj.ready };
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

function isLobbyPlayerSummary(v: unknown): v is LobbyPlayerSummary {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === "number" &&
    Number.isInteger(o.id) &&
    typeof o.name === "string" &&
    typeof o.isBot === "boolean" &&
    typeof o.ready === "boolean" &&
    (o.nationId === undefined || isNationId(o.nationId)) &&
    (o.leaderId === undefined || isLeaderId(o.leaderId))
  );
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
          !Number.isInteger(obj.playerId)
        ) {
          return null;
        }
        return { type: "welcome", version: obj.version, playerId: obj.playerId };
      case "lobby_state":
        if (
          !Array.isArray(obj.players) ||
          !obj.players.every(isLobbyPlayerSummary) ||
          typeof obj.started !== "boolean"
        ) {
          return null;
        }
        return { type: "lobby_state", players: obj.players, started: obj.started };
      case "game_start":
        if (!isPlayerViewShape(obj.view)) return null;
        return { type: "game_start", view: obj.view };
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
        return {
          type: "state_update",
          view: obj.view,
          events: obj.events as GameEvent[],
          ...(rejectedOrders ? { rejectedOrders } : {}),
        };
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
