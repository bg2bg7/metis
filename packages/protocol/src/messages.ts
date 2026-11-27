import { parseTurnOrders, type GameEvent, type PlayerView, type TurnOrders } from "@metis/engine";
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
  | { readonly type: "state_update"; readonly view: PlayerView; readonly events: readonly GameEvent[] }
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

export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || typeof obj.type !== "string") return null;
    return obj as unknown as ServerMessage;
  } catch {
    return null;
  }
}
