import type { GameEvent, PlayerView, TurnOrders } from "@metis/engine";
import type { LeaderId, NationId } from "@metis/shared";
import { PROTOCOL_VERSION, type ServerMessage } from "./messages";
import type { ClientTransport } from "./transport";

/**
 * Uniform WeGo player agent interface for AI bots, scripted players, and automated tests.
 * Operates strictly on fog-filtered `PlayerView` + visible `GameEvent[]` and emits serializable `TurnOrders`.
 */
export interface PlayerAgent {
  readonly name: string;
  readonly isBot?: boolean;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
  decideTurn(view: PlayerView, events: readonly GameEvent[]): TurnOrders | Promise<TurnOrders>;
}

/**
 * Connects any `PlayerAgent` to a server over `ClientTransport` (memory or WebSocket).
 * The server treats `AgentClient` and human SDL3 clients 100% identically.
 */
export class AgentClient {
  readonly agent: PlayerAgent;
  private readonly transport: ClientTransport;
  private playerId: number | null = null;
  private seq = 1;
  private lastSubmittedTurn = -1;

  constructor(agent: PlayerAgent, transport: ClientTransport) {
    this.agent = agent;
    this.transport = transport;
    this.transport.onMessage((msg) => this.handleMessage(msg));
  }

  getPlayerId(): number | null {
    return this.playerId;
  }

  start(): void {
    this.transport.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: this.agent.name,
      isBot: this.agent.isBot ?? true,
      ...(this.agent.nationId ? { nationId: this.agent.nationId } : {}),
      ...(this.agent.leaderId ? { leaderId: this.agent.leaderId } : {}),
    });
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "welcome":
        this.playerId = msg.playerId;
        this.transport.send({ type: "ready", ready: true });
        break;
      case "game_start":
        this.runTurn(msg.view, []);
        break;
      case "state_update":
        this.runTurn(msg.view, msg.events);
        break;
      default:
        break;
    }
  }

  private runTurn(view: PlayerView, events: readonly GameEvent[]): void {
    if (view.gameOver || !view.self.alive) return;
    if (this.lastSubmittedTurn === view.turn) return;
    this.lastSubmittedTurn = view.turn;

    const result = this.agent.decideTurn(view, events);
    if (result instanceof Promise) {
      result.then((orders) => {
        this.transport.send({
          type: "submit_orders",
          seq: this.seq++,
          turn: view.turn,
          orders,
          ready: true,
        });
      });
    } else {
      this.transport.send({
        type: "submit_orders",
        seq: this.seq++,
        turn: view.turn,
        orders: result,
        ready: true,
      });
    }
  }
}
