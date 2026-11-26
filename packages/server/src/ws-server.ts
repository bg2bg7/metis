import {
  parseClientMessage,
  type ClientMessage,
  type CloseHandler,
  type MessageHandler,
  type ServerClientConnection,
  type ServerMessage,
} from "@arete/protocol";
import type { ServerWebSocket } from "bun";
import { GameRoom, type RoomOptions } from "./room";

interface WsData {
  connectionId: string;
  onMsg: MessageHandler<ClientMessage> | null;
  onClose: CloseHandler | null;
}

export interface AreteWsServer {
  readonly port: number;
  readonly url: string;
  readonly room: GameRoom;
  stop(): void;
}

export function startWebSocketServer(port: number, roomOptions: RoomOptions): AreteWsServer {
  const room = new GameRoom(roomOptions);
  let nextConnId = 1;

  const server = Bun.serve<WsData>({
    port,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/ws" || url.pathname === "/") {
        const upgraded = srv.upgrade(req, {
          data: {
            connectionId: `ws-${nextConnId++}`,
            onMsg: null,
            onClose: null,
          },
        });
        if (upgraded) return undefined;
      }
      return new Response("Arete Game Server (WebSocket endpoint at /ws)", { status: 200 });
    },
    websocket: {
      open(ws: ServerWebSocket<WsData>) {
        const conn: ServerClientConnection = {
          connectionId: ws.data.connectionId,
          send(msg: ServerMessage) {
            ws.send(JSON.stringify(msg));
          },
          onMessage(handler) {
            ws.data.onMsg = handler;
          },
          onClose(handler) {
            ws.data.onClose = handler;
          },
          close() {
            ws.close();
          },
        };
        room.attachConnection(conn);
      },
      message(ws: ServerWebSocket<WsData>, raw) {
        const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
        const parsed = parseClientMessage(text);
        if (!parsed) {
          ws.send(JSON.stringify({ type: "error", message: "Malformed client message" }));
          return;
        }
        ws.data.onMsg?.(parsed);
      },
      close(ws: ServerWebSocket<WsData>) {
        ws.data.onClose?.();
      },
    },
  });

  const actualPort = server.port ?? port;
  return {
    port: actualPort,
    url: `ws://127.0.0.1:${actualPort}/ws`,
    room,
    stop() {
      server.stop(true);
    },
  };
}
