import { describe, expect, it } from "bun:test";
import {
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  deserializeGameState,
  execProposeTreaty,
  executeTreaty,
  type GameConfig,
  type GameEvent,
  hashGameState,
  ORDER_LIMITS,
  parseTurnOrders,
  resolveTurn,
  serializeGameState,
  setDiplomaticRelation,
  type TreatyProposal,
  type TurnOrders,
} from "@metis/engine";
import { SeededRng } from "@metis/shared";
import { PROTOCOL_VERSION, parseClientMessage, parseServerMessage } from "../src/messages";

function generateFuzzValue(rng: SeededRng, depth = 0): unknown {
  if (depth >= 3) {
    const leaf = rng.nextInt(0, 6);
    if (leaf === 0) return null;
    if (leaf === 1) return true;
    if (leaf === 2) return false;
    if (leaf === 3) return rng.nextInt(-500, 500);
    if (leaf === 4) return rng.next() * 100 - 50;
    if (leaf === 5) return "fuzz_" + rng.nextInt(0, 49);
    return "";
  }
  const kind = rng.nextInt(0, 9);
  if (kind < 4) return generateFuzzValue(rng, 3);
  if (kind < 7) {
    const len = rng.nextInt(0, 5);
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) arr.push(generateFuzzValue(rng, depth + 1));
    return arr;
  }
  const keys = [
    "type",
    "version",
    "turn",
    "seq",
    "ready",
    "name",
    "isBot",
    "text",
    "orders",
    "units",
    "cities",
    "empire",
    "diplomacy",
    "clauses",
    "kind",
    "amount",
    "fromPlayerId",
    "toPlayerId",
    "research",
    "revolution",
    "__proto__",
    "constructor",
  ];
  const obj: Record<string, unknown> = {};
  const count = rng.nextInt(0, 4);
  for (let i = 0; i < count; i++) {
    const k = keys[rng.nextInt(0, keys.length - 1)]!;
    obj[k] = generateFuzzValue(rng, depth + 1);
  }
  return obj;
}

describe("Protocol message & TurnOrders validation + fuzzing", () => {
  it("validates all ServerMessage variants and rejects malformed payloads", () => {
    const config: GameConfig = {
      seed: 19,
      width: 20,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 30,
    };
    const state = createGameState(config, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: true },
    ]);
    const view = buildPlayerView(state, 1);

    const validMessages = [
      { type: "welcome", version: PROTOCOL_VERSION, playerId: 1 },
      {
        type: "lobby_state",
        players: [{ id: 1, name: "P1", isBot: false, ready: true }],
        started: false,
      },
      { type: "game_start", view },
      { type: "state_update", view, events: [{ type: "turn_started", turn: 1 }] },
      { type: "orders_accepted", seq: 1, turn: 1, ready: true, readyPlayerIds: [1] },
      { type: "orders_rejected", seq: 1, reason: "Turn mismatch" },
      { type: "turn_ready_update", turn: 1, readyPlayerIds: [1, 2] },
      { type: "chat", fromPlayerId: 1, text: "hello" },
      { type: "error", message: "oops" },
    ];
    for (const msg of validMessages) {
      expect(parseServerMessage(JSON.stringify(msg))).not.toBeNull();
    }

    const invalidMessages = [
      "{not json",
      JSON.stringify(null),
      JSON.stringify({ type: "unknown_type" }),
      JSON.stringify({ type: "welcome", version: 1.5, playerId: 1 }),
      JSON.stringify({ type: "welcome", version: 2, playerId: "1" }),
      JSON.stringify({ type: "lobby_state", players: [{ id: "bad" }], started: false }),
      JSON.stringify({ type: "game_start", view: null }),
      JSON.stringify({ type: "state_update", view, events: "not-array" }),
      JSON.stringify({ type: "orders_accepted", seq: 1, turn: 0, ready: true, readyPlayerIds: [] }),
      JSON.stringify({ type: "orders_accepted", seq: 1, turn: 1, ready: true, readyPlayerIds: ["1"] }),
      JSON.stringify({ type: "orders_rejected", seq: 1, reason: 42 }),
      JSON.stringify({ type: "turn_ready_update", turn: -1, readyPlayerIds: [] }),
      JSON.stringify({ type: "chat", fromPlayerId: "1", text: "hi" }),
      JSON.stringify({ type: "error", message: 123 }),
    ];
    for (const raw of invalidMessages) {
      expect(parseServerMessage(raw)).toBeNull();
    }
  });

  it("rejects invalid empire research/revolution, diplomat targets, treaty exploits, and oversized arrays", () => {
    const base = { version: 1, turn: 1, units: [], cities: [] };

    // Unknown research / researchGoal / revolution & anarchy revolution
    expect(parseTurnOrders({ ...base, empire: { research: "not_a_tech" } })).toBeNull();
    expect(parseTurnOrders({ ...base, empire: { researchGoal: "not_a_tech" } })).toBeNull();
    expect(parseTurnOrders({ ...base, empire: { revolution: "anarchy" } })).toBeNull();
    expect(parseTurnOrders({ ...base, empire: { revolution: "space_feudalism" } })).toBeNull();
    expect(parseTurnOrders({ ...base, empire: { research: "alphabet", revolution: "monarchy" } })).not.toBeNull();

    // Invalid diplomat targetTechId / targetBuildingId
    expect(
      parseTurnOrders({
        ...base,
        units: [{ unitId: 1, action: { kind: "diplomat_action", action: "steal_tech", targetTechId: "fake_tech" } }],
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        ...base,
        units: [
          {
            unitId: 1,
            action: { kind: "diplomat_action", action: "sabotage_building", targetBuildingId: "fake_bldg" },
          },
        ],
      }),
    ).toBeNull();

    // Invalid treaty clauses (NaN, float, negative, zero, self-transfer, unknown tech, empty clauses)
    expect(
      parseTurnOrders({
        ...base,
        diplomacy: { proposeTreaties: [{ toPlayerId: 2, clauses: [] }] },
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        ...base,
        diplomacy: {
          proposeTreaties: [
            { toPlayerId: 2, clauses: [{ kind: "gold", fromPlayerId: 1, toPlayerId: 2, amount: Number.NaN }] },
          ],
        },
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        ...base,
        diplomacy: {
          proposeTreaties: [
            { toPlayerId: 2, clauses: [{ kind: "gold", fromPlayerId: 1, toPlayerId: 2, amount: 12.5 }] },
          ],
        },
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        ...base,
        diplomacy: {
          proposeTreaties: [{ toPlayerId: 2, clauses: [{ kind: "gold", fromPlayerId: 1, toPlayerId: 1, amount: 50 }] }],
        },
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        ...base,
        diplomacy: {
          proposeTreaties: [
            { toPlayerId: 2, clauses: [{ kind: "tech", fromPlayerId: 1, toPlayerId: 2, techId: "bogus" }] },
          ],
        },
      }),
    ).toBeNull();

    // Array length caps
    const tooManyUnits = Array.from({ length: ORDER_LIMITS.maxUnits + 1 }, (_, i) => ({ unitId: i + 1 }));
    expect(parseTurnOrders({ ...base, units: tooManyUnits })).toBeNull();

    const tooLongPath = Array.from({ length: ORDER_LIMITS.maxPathLength + 1 }, (_, i) => ({ col: i, row: 0 }));
    expect(parseTurnOrders({ ...base, units: [{ unitId: 1, path: tooLongPath }] })).toBeNull();

    const tooManyClauses = Array.from({ length: ORDER_LIMITS.maxTreatyClauses + 1 }, () => ({ kind: "peace" }));
    expect(
      parseTurnOrders({ ...base, diplomacy: { proposeTreaties: [{ toPlayerId: 2, clauses: tooManyClauses }] } }),
    ).toBeNull();
  });

  it("blocks cross-player treaty drain and NaN gold exploits in actions.ts and diplomacy.ts", () => {
    const state = createGameState(
      { seed: 7, width: 24, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 30 },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: false },
        { id: 3, name: "Victim", isBot: false },
      ],
    );
    state.players.get(1)!.gold = 100;
    state.players.get(2)!.gold = 100;
    state.players.get(3)!.gold = 500;
    setDiplomaticRelation(state, 1, 2, "peace");

    const events: GameEvent[] = [];
    // P1 tries to propose a treaty with P2 that drains P3's gold
    const propRes = execProposeTreaty(
      state,
      1,
      2,
      [{ kind: "gold", fromPlayerId: 3, toPlayerId: 1, amount: 400 }],
      events,
    );
    expect(propRes.ok).toBe(false);
    expect(state.players.get(3)!.gold).toBe(500);

    // Direct executeTreaty defense-in-depth against cross-player drain and NaN gold
    const crossProposal: TreatyProposal = {
      id: 99,
      fromPlayerId: 1,
      toPlayerId: 2,
      clauses: [{ kind: "gold", fromPlayerId: 3, toPlayerId: 1, amount: 400 }],
      createdTurn: 1,
    };
    expect(executeTreaty(state, crossProposal, events).ok).toBe(false);
    expect(state.players.get(3)!.gold).toBe(500);

    const nanProposal: TreatyProposal = {
      id: 100,
      fromPlayerId: 1,
      toPlayerId: 2,
      clauses: [{ kind: "gold", fromPlayerId: 1, toPlayerId: 2, amount: Number.NaN }],
      createdTurn: 1,
    };
    expect(executeTreaty(state, nanProposal, events).ok).toBe(false);
    expect(state.players.get(1)!.gold).toBe(100);
    expect(state.players.get(2)!.gold).toBe(100);
  });

  it("fuzzes parseClientMessage, parseServerMessage, parseTurnOrders, and deserializeGameState without crashes", () => {
    const rng = new SeededRng(202603);
    for (let i = 0; i < 300; i++) {
      const val = generateFuzzValue(rng);
      const raw = JSON.stringify(val);
      expect(() => parseClientMessage(raw)).not.toThrow();
      expect(() => parseServerMessage(raw)).not.toThrow();
      expect(() => parseTurnOrders(val)).not.toThrow();

      // deserializeGameState must either return a valid state or throw a controlled Error (never crash)
      try {
        deserializeGameState(val);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    }

    // Mutate a real save snapshot with corrupted fields and ensure controlled rejection
    const state = createGameState(
      { seed: 11, width: 20, height: 14, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 20 },
      [
        { id: 1, name: "A", isBot: false },
        { id: 2, name: "B", isBot: true },
      ],
    );
    const snap = serializeGameState(state);
    expect(() => deserializeGameState({ ...snap, stateHash: "00000000" })).toThrow();
    expect(() => deserializeGameState({ ...snap, version: 999 })).toThrow();
    expect(() => deserializeGameState({ ...snap, format: "wrong" })).toThrow();
  });

  it("maintains WeGo player-order permutation invariance across all 6 orderings of 3 players", () => {
    const config: GameConfig = {
      seed: 123,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 30,
    };
    const players = [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
      { id: 3, name: "P3", isBot: false },
    ];
    const baseState = createGameState(config, players);
    const ordersByPlayer = new Map<number, TurnOrders>();
    for (const pid of [1, 2, 3]) {
      const settler = [...baseState.units.values()].find((u) => u.ownerId === pid && u.type === "settlers");
      const order: TurnOrders = settler
        ? {
            version: 1,
            turn: 1,
            units: [{ unitId: settler.id, action: { kind: "found_city" } }],
            cities: [],
            empire: { research: "alphabet" },
          }
        : createEmptyTurnOrders(1);
      ordersByPlayer.set(pid, order);
    }

    const permutations: readonly (readonly number[])[] = [
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [2, 3, 1],
      [3, 1, 2],
      [3, 2, 1],
    ];

    let expectedHash: string | null = null;
    for (const perm of permutations) {
      const s = createGameState(config, players);
      const map = new Map<number, TurnOrders>();
      for (const pid of perm) {
        map.set(pid, ordersByPlayer.get(pid)!);
      }
      resolveTurn(s, map);
      const h = hashGameState(s);
      if (expectedHash === null) {
        expectedHash = h;
      } else {
        expect(h).toBe(expectedHash);
      }
    }
  });
});
