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

/**
 * Connects a `PlayerAgent` to a server without auto-submitting on every state update.
 * The caller decides when a turn is submitted — used by local AI tournaments and other
 * step-driven harnesses that must pace the server themselves.
 */
export class ManualAgentClient {
  private playerId: number | null = null;
  private view: PlayerView | null = null;
  private events: readonly GameEvent[] = [];
  private seq = 1;
  private lastSubmittedTurn = -1;

  constructor(
    readonly agent: PlayerAgent,
    private readonly transport: ClientTransport,
  ) {
    this.transport.onMessage((msg) => this.handleMessage(msg));
  }

  getPlayerId(): number | null {
    return this.playerId;
  }

  getLatestView(): PlayerView | null {
    return this.view;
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

  /**
   * Submits the agent's orders for the latest received view.
   * Returns false when there is nothing to submit (no view, game over, dead player, or already submitted).
   */
  async submitTurn(): Promise<boolean> {
    if (!this.view || this.view.gameOver || !this.view.self.alive) return false;
    if (this.lastSubmittedTurn === this.view.turn) return false;
    const turn = this.view.turn;
    this.lastSubmittedTurn = turn;
    try {
      const result = this.agent.decideTurn(this.view, this.events);
      const orders = result instanceof Promise ? await result : result;
      this.transport.send({
        type: "submit_orders",
        seq: this.seq++,
        turn,
        orders,
        ready: true,
      });
      return true;
    } catch (err) {
      this.lastSubmittedTurn = -1;
      throw err;
    }
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "welcome":
        this.playerId = msg.playerId;
        this.transport.send({ type: "ready", ready: true });
        break;
      case "game_start":
        this.view = msg.view;
        this.events = [];
        break;
      case "state_update":
        this.view = msg.view;
        this.events = msg.events;
        break;
      default:
        break;
    }
  }
}
