import { createGameState, type PlayerSetup } from "./mapgen";
import { parseTurnOrders, type TurnOrders } from "./orders";
import { resolveTurn } from "./resolution";
import { deserializeGameState, type GameSaveSnapshot, serializeGameState } from "./serialization";
import { type GameConfig, type GameEvent, type GameState, hashGameState } from "./state";

export const REPLAY_FORMAT_VERSION = 2;

export interface ReplayTurnEntry {
  readonly turn: number;
  /** Sorted [playerId, TurnOrders] entries submitted for this turn. */
  readonly orders: readonly [number, TurnOrders][];
  /** Expected hashGameState() immediately after resolving this turn. */
  readonly stateHashAfter: string;
}

export interface GameReplayLog {
  readonly format: "metis-replay";
  readonly version: number;
  readonly createdAt: string;
  readonly config: GameConfig;
  readonly players: readonly PlayerSetup[];
  /** Expected hashGameState() at Turn 1 before any turns resolve. */
  readonly initialStateHash: string;
  readonly turns: readonly ReplayTurnEntry[];
}

export interface ReplayVerificationResult {
  readonly valid: boolean;
  readonly totalTurns: number;
  readonly verifiedTurns: number;
  readonly firstMismatchTurn: number | null;
  readonly expectedHash: string | null;
  readonly actualHash: string | null;
  readonly finalState: GameState;
}

/**
 * Records initial game setup and every resolved turn's validated `TurnOrders`
 * along with post-resolution `hashGameState()` checkpoints.
 */
export class ReplayRecorder {
  readonly createdAt: string;
  readonly config: GameConfig;
  readonly players: readonly PlayerSetup[];
  readonly initialStateHash: string;
  private readonly turns: ReplayTurnEntry[] = [];

  constructor(config: GameConfig, players: readonly PlayerSetup[], initialState: GameState) {
    this.createdAt = new Date().toISOString();
    this.config = { ...config };
    this.players = players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      ...(p.nationId ? { nationId: p.nationId } : {}),
      ...(p.leaderId ? { leaderId: p.leaderId } : {}),
    }));
    this.initialStateHash = hashGameState(initialState);
  }

  recordTurn(turn: number, ordersByPlayer: ReadonlyMap<number, TurnOrders>, stateAfter: GameState): void {
    const sortedOrders: [number, TurnOrders][] = [...ordersByPlayer.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([pid, orders]) => [pid, structuredClone(orders)]);
    this.turns.push({
      turn,
      orders: sortedOrders,
      stateHashAfter: hashGameState(stateAfter),
    });
  }

  toReplayLog(): GameReplayLog {
    return {
      format: "metis-replay",
      version: REPLAY_FORMAT_VERSION,
      createdAt: this.createdAt,
      config: { ...this.config },
      players: this.players.map((p) => ({ ...p })),
      initialStateHash: this.initialStateHash,
      turns: this.turns.map((t) => ({
        turn: t.turn,
        orders: t.orders.map(([pid, ord]) => [pid, structuredClone(ord)]),
        stateHashAfter: t.stateHashAfter,
      })),
    };
  }
}

export function stringifyReplayLog(log: GameReplayLog): string {
  return JSON.stringify(log, null, 2);
}

export function parseReplayLog(rawJson: string): GameReplayLog {
  const raw = JSON.parse(rawJson) as Partial<GameReplayLog>;
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid replay file: expected JSON object");
  }
  if (raw.format !== "metis-replay") {
    throw new Error(`Invalid replay format: expected "metis-replay", got ${String(raw.format)}`);
  }
  if (raw.version !== REPLAY_FORMAT_VERSION) {
    throw new Error(`Unsupported replay version: expected ${REPLAY_FORMAT_VERSION}, got ${String(raw.version)}`);
  }
  if (
    !raw.config ||
    !Array.isArray(raw.players) ||
    typeof raw.initialStateHash !== "string" ||
    !Array.isArray(raw.turns)
  ) {
    throw new Error("Malformed replay log: missing required fields");
  }

  const validatedTurns: ReplayTurnEntry[] = [];
  for (const entry of raw.turns) {
    if (
      !entry ||
      typeof entry.turn !== "number" ||
      typeof entry.stateHashAfter !== "string" ||
      !Array.isArray(entry.orders)
    ) {
      throw new Error("Malformed replay turn entry");
    }
    const orders: [number, TurnOrders][] = [];
    for (const pair of entry.orders) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "number") {
        throw new Error(`Malformed order tuple on turn ${entry.turn}`);
      }
      const parsedOrders = parseTurnOrders(pair[1]);
      if (!parsedOrders) {
        throw new Error(`Malformed TurnOrders for player ${pair[0]} on turn ${entry.turn}`);
      }
      orders.push([pair[0], parsedOrders]);
    }
    validatedTurns.push({
      turn: entry.turn,
      orders,
      stateHashAfter: entry.stateHashAfter,
    });
  }

  return {
    format: "metis-replay",
    version: REPLAY_FORMAT_VERSION,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    config: { ...raw.config },
    players: raw.players.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      ...(p.nationId ? { nationId: p.nationId } : {}),
      ...(p.leaderId ? { leaderId: p.leaderId } : {}),
    })),
    initialStateHash: raw.initialStateHash,
    turns: validatedTurns,
  };
}

/**
 * Deterministically replays a full `GameReplayLog` from Turn 1, verifying
 * `initialStateHash` and every turn's `stateHashAfter` checkpoint.
 */
export function verifyReplayLog(log: GameReplayLog): ReplayVerificationResult {
  const state = createGameState(log.config, log.players);
  const actualInitial = hashGameState(state);
  if (actualInitial !== log.initialStateHash) {
    return {
      valid: false,
      totalTurns: log.turns.length,
      verifiedTurns: 0,
      firstMismatchTurn: 0,
      expectedHash: log.initialStateHash,
      actualHash: actualInitial,
      finalState: state,
    };
  }

  let verifiedTurns = 0;
  for (const entry of log.turns) {
    const orderMap = new Map<number, TurnOrders>(entry.orders);
    resolveTurn(state, orderMap);
    const actualHash = hashGameState(state);
    if (actualHash !== entry.stateHashAfter) {
      return {
        valid: false,
        totalTurns: log.turns.length,
        verifiedTurns,
        firstMismatchTurn: entry.turn,
        expectedHash: entry.stateHashAfter,
        actualHash,
        finalState: state,
      };
    }
    verifiedTurns++;
  }

  return {
    valid: true,
    totalTurns: log.turns.length,
    verifiedTurns,
    firstMismatchTurn: null,
    expectedHash: null,
    actualHash: null,
    finalState: state,
  };
}

/**
 * Interactive turn-by-turn replay player with periodic keyframe caching for fast scrubbing
 * (forward, backward, or jump-to-turn) and per-step `hashGameState()` verification.
 */
export class ReplaySession {
  readonly log: GameReplayLog;
  private readonly keyframeInterval: number;
  private readonly keyframes = new Map<number, GameSaveSnapshot>();
  private stepIndex = 0; // 0 = initial Turn 1 before any orders; K = after K turns resolved
  private currentState: GameState;
  private currentEvents: readonly GameEvent[] = [];
  private currentHashValid = true;
  private currentExpectedHash: string;
  private currentActualHash: string;

  constructor(log: GameReplayLog, keyframeInterval = 10) {
    this.log = log;
    this.keyframeInterval = Math.max(1, keyframeInterval);
    this.currentState = createGameState(log.config, log.players);
    this.currentActualHash = hashGameState(this.currentState);
    this.currentExpectedHash = log.initialStateHash;
    this.currentHashValid = this.currentActualHash === this.currentExpectedHash;
    this.keyframes.set(0, serializeGameState(this.currentState));
  }

  getStepIndex(): number {
    return this.stepIndex;
  }

  getTotalSteps(): number {
    return this.log.turns.length;
  }

  getState(): GameState {
    return this.currentState;
  }

  getEvents(): readonly GameEvent[] {
    return this.currentEvents;
  }

  isHashValid(): boolean {
    return this.currentHashValid;
  }

  getExpectedHash(): string {
    return this.currentExpectedHash;
  }

  getActualHash(): string {
    return this.currentActualHash;
  }

  stepForward(): boolean {
    if (this.stepIndex >= this.log.turns.length) return false;
    const entry = this.log.turns[this.stepIndex]!;
    const orderMap = new Map<number, TurnOrders>(entry.orders);
    const res = resolveTurn(this.currentState, orderMap);
    this.stepIndex++;
    this.currentEvents = res.events;
    this.currentActualHash = hashGameState(this.currentState);
    this.currentExpectedHash = entry.stateHashAfter;
    this.currentHashValid = this.currentActualHash === this.currentExpectedHash;
    if (this.stepIndex % this.keyframeInterval === 0 && !this.keyframes.has(this.stepIndex)) {
      this.keyframes.set(this.stepIndex, serializeGameState(this.currentState));
    }
    return true;
  }

  stepBackward(): boolean {
    if (this.stepIndex <= 0) return false;
    return this.jumpToStep(this.stepIndex - 1);
  }

  jumpToStep(targetStep: number): boolean {
    const clamped = Math.max(0, Math.min(this.log.turns.length, Math.floor(targetStep)));
    if (clamped === this.stepIndex) return true;

    if (clamped > this.stepIndex) {
      while (this.stepIndex < clamped) {
        this.stepForward();
      }
      return true;
    }

    // Find nearest cached keyframe <= clamped
    let bestKf = 0;
    for (const kfStep of this.keyframes.keys()) {
      if (kfStep <= clamped && kfStep > bestKf) {
        bestKf = kfStep;
      }
    }

    const snap = this.keyframes.get(bestKf);
    if (snap) {
      this.currentState = deserializeGameState(snap);
    } else {
      this.currentState = createGameState(this.log.config, this.log.players);
      bestKf = 0;
    }
    this.stepIndex = bestKf;
    this.currentEvents = [];
    if (bestKf === 0) {
      this.currentActualHash = hashGameState(this.currentState);
      this.currentExpectedHash = this.log.initialStateHash;
      this.currentHashValid = this.currentActualHash === this.currentExpectedHash;
    } else {
      const entry = this.log.turns[bestKf - 1]!;
      this.currentActualHash = hashGameState(this.currentState);
      this.currentExpectedHash = entry.stateHashAfter;
      this.currentHashValid = this.currentActualHash === this.currentExpectedHash;
    }

    while (this.stepIndex < clamped) {
      this.stepForward();
    }
    return true;
  }
}
