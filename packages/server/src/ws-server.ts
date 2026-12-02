import { timingSafeEqual } from "node:crypto";
import {
  type ClientMessage,
  type CloseHandler,
  type MessageHandler,
  parseClientMessage,
  type ServerClientConnection,
  type ServerMessage,
} from "@metis/protocol";
import type { ServerWebSocket } from "bun";
import { GameRoom, type RoomOptions } from "./room";

interface WsData {
  connectionId: string;
  onMsg: MessageHandler<ClientMessage> | null;
  onClose: CloseHandler | null;
}

export interface WsServerOptions {
  /** Bearer token required for admin HTTP endpoints (`POST /save`, `POST /load`, mid-game `GET /replay`). */
  readonly adminToken?: string;
  /** Maximum HTTP request body size in bytes for `POST /load` (defaults to 16 MiB). */
  readonly maxHttpBodyBytes?: number;
}

export interface MetisWsServer {
  readonly port: number;
  readonly url: string;
  readonly httpUrl: string;
  readonly room: GameRoom;
  stop(): void;
}

const DEFAULT_MAX_HTTP_BODY_BYTES = 16 * 1024 * 1024;

function isValidBearerToken(authHeader: string | null, expectedToken: string): boolean {
  if (!authHeader?.startsWith("Bearer ")) return false;
  const provided = authHeader.slice("Bearer ".length);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function authorizeAdminRequest(req: Request, adminToken: string | undefined): Response | null {
  if (!adminToken) {
    return Response.json(
      { ok: false, error: "Admin HTTP endpoints are disabled (no admin token configured)" },
      { status: 403 },
    );
  }
  if (!isValidBearerToken(req.headers.get("authorization"), adminToken)) {
    return Response.json(
      { ok: false, error: "Unauthorized" },
      { status: 401, headers: { "www-authenticate": 'Bearer realm="metis-admin"' } },
    );
  }
  return null;
}

export function startWebSocketServer(
  port: number,
  roomOptions: RoomOptions,
  serverOptions: WsServerOptions = {},
): MetisWsServer {
  const room = new GameRoom(roomOptions);
  const adminToken = serverOptions.adminToken?.trim() || undefined;
  const maxHttpBodyBytes = serverOptions.maxHttpBodyBytes ?? DEFAULT_MAX_HTTP_BODY_BYTES;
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
        const authErr = authorizeAdminRequest(req, adminToken);
        if (authErr) return authErr;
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
          return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
        }
      }

      if (url.pathname === "/load" && req.method === "POST") {
        const authErr = authorizeAdminRequest(req, adminToken);
        if (authErr) return authErr;
        const contentLengthHeader = req.headers.get("content-length");
        if (contentLengthHeader !== null) {
          const declaredLen = Number(contentLengthHeader);
          if (Number.isFinite(declaredLen) && declaredLen > maxHttpBodyBytes) {
            return Response.json(
              { ok: false, error: `Request body exceeds ${maxHttpBodyBytes} byte limit` },
              { status: 413 },
            );
          }
        }
        try {
          const buf = await req.arrayBuffer();
          if (buf.byteLength > maxHttpBodyBytes) {
            return Response.json(
              { ok: false, error: `Request body exceeds ${maxHttpBodyBytes} byte limit` },
              { status: 413 },
            );
          }
          const body: unknown = JSON.parse(new TextDecoder().decode(buf));
          const loaded = room.loadSaveSnapshot(body);
          return Response.json({ ok: true, ...loaded }, { status: 200 });
        } catch (err) {
          return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 400 });
        }
      }

      if (url.pathname === "/replay" && req.method === "GET") {
        const isGameOver = room.getState()?.gameOver === true;
        if (!isGameOver) {
          const authErr = authorizeAdminRequest(req, adminToken);
          if (authErr) return authErr;
        }
        const replay = room.exportReplayLog();
        if (!replay) {
          return Response.json({ ok: false, error: "No replay log available" }, { status: 404 });
        }
        return Response.json(replay, { status: 200 });
      }

      return new Response("Metis Game Server (WS: /ws | HTTP: POST /save, POST /load, GET /replay)", { status: 200 });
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
