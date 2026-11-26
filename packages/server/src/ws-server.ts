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
  readonly httpUrl: string;
  readonly room: GameRoom;
  stop(): void;
}

export function startWebSocketServer(port: number, roomOptions: RoomOptions): AreteWsServer {
  const room = new GameRoom(roomOptions);
  let nextConnId = 1;

  const server = Bun.serve<WsData>({
    port,
    async fetch(req, srv) {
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

      if (url.pathname === "/save" && req.method === "POST") {
        if (!room.isStarted()) {
          return Response.json({ ok: false, error: "Game has not started" }, { status: 409 });
        }
        try {
          const fileParam = url.searchParams.get("file");
          if (fileParam) {
            const saved = room.saveToDisk(fileParam);
            return Response.json({ ok: true, ...saved });
          }
          const snapshot = room.exportSaveSnapshot();
          return Response.json(snapshot, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        } catch (err) {
          return Response.json(
            { ok: false, error: err instanceof Error ? err.message : String(err) },
            { status: 500 },
          );
        }
      }

      if (url.pathname === "/load" && req.method === "POST") {
        try {
          const body = await req.json();
          const loaded = room.loadSaveSnapshot(body);
          return Response.json({ ok: true, ...loaded }, { status: 200 });
        } catch (err) {
          return Response.json(
            { ok: false, error: err instanceof Error ? err.message : String(err) },
            { status: 400 },
          );
        }
      }

      if (url.pathname === "/replay" && req.method === "GET") {
        const replay = room.exportReplayLog();
        if (!replay) {
          return Response.json({ ok: false, error: "No replay log available" }, { status: 404 });
        }
        return Response.json(replay, { status: 200 });
      }

      return new Response(
        "Arete Game Server (WS: /ws | HTTP: POST /save, POST /load, GET /replay)",
        { status: 200 },
      );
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
    httpUrl: `http://127.0.0.1:${actualPort}`,
    room,
    stop() {
      server.stop(true);
    },
  };
}
