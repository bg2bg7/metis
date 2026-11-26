import type { GameCommand, GameEvent, PlayerView } from "@arete/engine";

export const PROTOCOL_VERSION = 1;

export type ClientMessage =
  | { readonly type: "hello"; readonly version: number; readonly name: string; readonly isBot: boolean }
  | { readonly type: "ready"; readonly ready: boolean }
  | { readonly type: "command"; readonly seq: number; readonly command: GameCommand }
  | { readonly type: "chat"; readonly text: string };

export interface LobbyPlayerSummary {
  readonly id: number;
  readonly name: string;
  readonly isBot: boolean;
  readonly ready: boolean;
}

export type ServerMessage =
  | { readonly type: "welcome"; readonly version: number; readonly playerId: number }
  | { readonly type: "lobby_state"; readonly players: readonly LobbyPlayerSummary[]; readonly started: boolean }
  | { readonly type: "game_start"; readonly view: PlayerView }
  | { readonly type: "state_update"; readonly view: PlayerView; readonly events: readonly GameEvent[] }
  | { readonly type: "command_rejected"; readonly seq: number; readonly reason: string }
  | { readonly type: "chat"; readonly fromPlayerId: number; readonly text: string }
  | { readonly type: "error"; readonly message: string };

export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || typeof obj.type !== "string") return null;
    switch (obj.type) {
      case "hello":
        if (typeof obj.version !== "number" || typeof obj.name !== "string" || typeof obj.isBot !== "boolean") {
          return null;
        }
        return { type: "hello", version: obj.version, name: obj.name, isBot: obj.isBot };
      case "ready":
        if (typeof obj.ready !== "boolean") return null;
        return { type: "ready", ready: obj.ready };
      case "command":
        if (typeof obj.seq !== "number" || !obj.command || typeof obj.command !== "object") return null;
        return { type: "command", seq: obj.seq, command: obj.command as GameCommand };
      case "chat":
        if (typeof obj.text !== "string") return null;
        return { type: "chat", text: obj.text };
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
