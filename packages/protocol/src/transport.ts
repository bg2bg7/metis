import { type ClientMessage, parseServerMessage, type ServerMessage } from "./messages";

export type MessageHandler<T> = (msg: T) => void;
export type CloseHandler = () => void;
export type ErrorHandler = (reason: string) => void;

/**
 * Client-side transport abstraction.
 * Identical API for live WebSocket connections and in-memory headless simulations.
 */
export interface ClientTransport {
  send(msg: ClientMessage): void;
  onMessage(handler: MessageHandler<ServerMessage>): void;
  onClose(handler: CloseHandler): void;
  onError?(handler: ErrorHandler): void;
  close(): void;
}

/** Server-side handle for a single connected client (human or bot). */
export interface ServerClientConnection {
  readonly connectionId: string;
  send(msg: ServerMessage): void;
  onMessage(handler: MessageHandler<ClientMessage>): void;
  onClose(handler: CloseHandler): void;
  close(): void;
}

let pendingMemoryMicrotasks = 0;

function scheduleMemoryTask(fn: () => void): void {
  pendingMemoryMicrotasks++;
  queueMicrotask(() => {
    try {
      fn();
    } finally {
      pendingMemoryMicrotasks--;
    }
  });
}

/**
 * Deterministically drains all queued `MemoryTransportPair` microtask deliveries
 * without relying on wall-clock `setTimeout` sleeps.
 */
export async function flushMemoryTransports(maxRounds = 64): Promise<void> {
  for (let round = 0; round < maxRounds; round++) {
    await Promise.resolve();
    if (pendingMemoryMicrotasks === 0) {
      // One extra tick to catch any synchronous re-queues triggered by handlers
      await Promise.resolve();
      if (pendingMemoryMicrotasks === 0) return;
    }
  }
}

/**
 * Zero-overhead in-memory transport pair for deterministic headless sims & tests.
 * Uses microtask queuing to preserve async message ordering without network jitter.
 */
export function createMemoryTransportPair(connectionId: string): {
  client: ClientTransport;
  server: ServerClientConnection;
} {
  let clientMsgHandler: MessageHandler<ServerMessage> | null = null;
  let serverMsgHandler: MessageHandler<ClientMessage> | null = null;
  let clientCloseHandler: CloseHandler | null = null;
  let serverCloseHandler: CloseHandler | null = null;
  let closed = false;

  const client: ClientTransport = {
    send(msg) {
      if (closed) return;
      scheduleMemoryTask(() => {
        if (serverMsgHandler) serverMsgHandler(msg);
      });
    },
    onMessage(handler) {
      clientMsgHandler = handler;
    },
    onClose(handler) {
      clientCloseHandler = handler;
    },
    onError() {
      // In-memory transports do not emit network errors.
    },
    close() {
      if (closed) return;
      closed = true;
      scheduleMemoryTask(() => {
        serverCloseHandler?.();
        clientCloseHandler?.();
      });
    },
  };

  const server: ServerClientConnection = {
    connectionId,
    send(msg) {
      if (closed) return;
      scheduleMemoryTask(() => {
        if (clientMsgHandler) clientMsgHandler(msg);
      });
    },
    onMessage(handler) {
      serverMsgHandler = handler;
    },
    onClose(handler) {
      serverCloseHandler = handler;
    },
    close() {
      if (closed) return;
      closed = true;
      scheduleMemoryTask(() => {
        clientCloseHandler?.();
        serverCloseHandler?.();
      });
    },
  };

  return { client, server };
}

/**
 * Live WebSocket client transport (works in Bun and browsers).
 * Guarantees at-most-once `onClose`, safe post-close `send()`, and explicit `onError` surfacing.
 */
export class WebSocketClientTransport implements ClientTransport {
  private ws: WebSocket;
  private msgHandler: MessageHandler<ServerMessage> | null = null;
  private closeHandler: CloseHandler | null = null;
  private errorHandler: ErrorHandler | null = null;
  private openQueue: ClientMessage[] = [];
  private isOpen = false;
  private isClosed = false;
  private closeFired = false;

  constructor(url: string) {
    this.ws = new WebSocket(url);

    this.ws.addEventListener("open", () => {
      if (this.isClosed) {
        try {
          this.ws.close();
        } catch {
          // ignore
        }
        return;
      }
      this.isOpen = true;
      const queued = this.openQueue;
      this.openQueue = [];
      for (const msg of queued) {
        if (this.isClosed) break;
        try {
          this.ws.send(JSON.stringify(msg));
        } catch (err) {
          this.emitError(err instanceof Error ? err.message : "WebSocket send failed");
          this.handleClosed();
          break;
        }
      }
    });

    this.ws.addEventListener("message", (event) => {
      if (this.isClosed) return;
      const text = typeof event.data === "string" ? event.data : String(event.data);
      const parsed = parseServerMessage(text);
      if (parsed && this.msgHandler) {
        this.msgHandler(parsed);
      }
    });

    this.ws.addEventListener("error", (event) => {
      const detail =
        "message" in event && typeof (event as { message?: unknown }).message === "string"
          ? (event as { message: string }).message
          : "WebSocket connection error";
      this.emitError(detail);
      if (this.ws.readyState === WebSocket.CLOSING || this.ws.readyState === WebSocket.CLOSED) {
        this.handleClosed();
      }
    });

    this.ws.addEventListener("close", () => {
      this.handleClosed();
    });
  }

  private emitError(reason: string): void {
    this.errorHandler?.(reason);
  }

  private handleClosed(): void {
    this.isOpen = false;
    this.isClosed = true;
    this.openQueue = [];
    if (this.closeFired) return;
    this.closeFired = true;
    this.closeHandler?.();
  }

  isConnected(): boolean {
    return this.isOpen && !this.isClosed;
  }

  send(msg: ClientMessage): void {
    if (this.isClosed) return;
    if (this.isOpen) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch (err) {
        this.emitError(err instanceof Error ? err.message : "WebSocket send failed");
        this.handleClosed();
      }
    } else {
      this.openQueue.push(msg);
    }
  }

  onMessage(handler: MessageHandler<ServerMessage>): void {
    this.msgHandler = handler;
  }

  onClose(handler: CloseHandler): void {
    this.closeHandler = handler;
    if (this.closeFired) {
      handler();
    }
  }

  onError(handler: ErrorHandler): void {
    this.errorHandler = handler;
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.isOpen = false;
    this.openQueue = [];
    try {
      this.ws.close();
    } catch {
      // ignore close errors on already-failed sockets
    }
    this.handleClosed();
  }
}
