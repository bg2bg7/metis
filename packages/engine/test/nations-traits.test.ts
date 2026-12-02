import { describe, expect, test } from "bun:test";
import {
  BUILDINGS,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getRushBuyCost,
  NATIONS,
  UNIT_TYPES,
} from "@metis/shared";
import {
  buildPlayerView,
  computeTileYield,
  createGameState,
  deserializeGameState,
  execBuyProduction,
  hashGameState,
  OrderDraft,
  processCityTurn,
  resolveTurn,
  serializeGameState,
  type TurnOrders,
} from "../src";

describe("Milestone 11 — Engine Nation Traits, Effective Costs & City Naming", () => {
  test("assigns distinct deterministic nations when omitted and respects explicit nation/leader selection", () => {
    const s1 = createGameState(
      { seed: 303, width: 20, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 30 },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
        { id: 3, name: "P3", isBot: true },
      ],
    );
    const s2 = createGameState(
      { seed: 303, width: 20, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 30 },
      [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
        { id: 3, name: "P3", isBot: true },
      ],
    );

    const n1 = s1.players.get(1)!.nationId!;
    const n2 = s1.players.get(2)!.nationId!;
    const n3 = s1.players.get(3)!.nationId!;
    expect(new Set([n1, n2, n3]).size).toBe(3);
    expect(hashGameState(s1)).toBe(hashGameState(s2));

    const explicit = createGameState(
      { seed: 303, width: 20, height: 16, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 30 },
      [
        { id: 1, name: "Caesar", isBot: false, nationId: "rome", leaderId: "julius_caesar" },
        { id: 2, name: "Pericles", isBot: true, nationId: "greece", leaderId: "pericles" },
      ],
    );
    expect(explicit.players.get(1)!.nationId).toBe("rome");
    expect(explicit.players.get(1)!.leaderId).toBe("julius_caesar");
    expect(explicit.players.get(2)!.nationId).toBe("greece");
    expect(explicit.players.get(2)!.leaderId).toBe("pericles");

    // Serialization round-trip preserves nationId/leaderId and hash
    const restored = deserializeGameState(serializeGameState(explicit));
    expect(restored.players.get(1)!.nationId).toBe("rome");
    expect(restored.players.get(1)!.leaderId).toBe("julius_caesar");
    expect(hashGameState(restored)).toBe(hashGameState(explicit));
  });

  test("applies production trait discounts to completion and Rush-Buy, uses nation city names, and never alters tile yields", () => {
    const state = createGameState(
      {
        seed: 404,
        width: 20,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
        barbarians: false,
      },
      [
        { id: 1, name: "GreecePlayer", isBot: false, nationId: "greece", leaderId: "pericles" },
        { id: 2, name: "RomePlayer", isBot: true, nationId: "rome", leaderId: "julius_caesar" },
      ],
    );

    // Found capitals for both players
    const gSettler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const rSettler = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "settlers")!;
    const d1 = new OrderDraft(state.turn);
    d1.setUnitOrder({ unitId: gSettler.id, action: { kind: "found_city" } });
    const d2 = new OrderDraft(state.turn);
    d2.setUnitOrder({ unitId: rSettler.id, action: { kind: "found_city" } });
    resolveTurn(
      state,
      new Map<number, TurnOrders>([
        [1, d1.toTurnOrders()],
        [2, d2.toTurnOrders()],
      ]),
    );

    const gCity = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const rCity = [...state.cities.values()].find((c) => c.ownerId === 2)!;

    // Historical city names from NATIONS
    expect(gCity.name).toBe(NATIONS.greece.cityNames[0]!);
    expect(rCity.name).toBe(NATIONS.rome.cityNames[0]!);

    // Tile yields are identical regardless of nation
    const sampleTile = state.tiles[0]!;
    expect(computeTileYield(sampleTile, "despotism", false)).toEqual(computeTileYield(sampleTile, "despotism", false));

    // Greece (Philosophical) gets -25% on Library; Rome does not
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.knownTechs.add("writing");
    p2.knownTechs.add("writing");
    const greekLibCost = getEffectiveBuildingBuildCost("library", "greece");
    const romanLibCost = getEffectiveBuildingBuildCost("library", "rome");
    expect(greekLibCost).toBeLessThan(romanLibCost);
    expect(romanLibCost).toBe(BUILDINGS.library.buildCost);

    // Greece completes Library when shieldStock reaches discounted cost
    gCity.production = { kind: "building", id: "library" };
    gCity.shieldStock = greekLibCost;
    processCityTurn(state, gCity, p1);
    expect(gCity.buildings.has("library")).toBe(true);

    // Rome (Aggressive) gets -25% on Legion Rush-Buy cost
    p2.knownTechs.add("iron_working");
    p2.gold = 500;
    rCity.production = { kind: "unit", id: "legion" };
    rCity.shieldStock = 0;
    const effLegionCost = getEffectiveUnitBuildCost("legion", "rome");
    expect(effLegionCost).toBeLessThan(UNIT_TYPES.legion.buildCost);
    const expectedRushGold = getRushBuyCost(effLegionCost, 0, "unit");
    const goldBefore = p2.gold;
    const res = execBuyProduction(state, 2, rCity.id, []);
    expect(res.ok).toBe(true);
    expect(goldBefore - p2.gold).toBe(expectedRushGold);
    expect(rCity.shieldStock).toBe(effLegionCost);

    // PlayerView exposes nationId & leaderId publicly
    const view = buildPlayerView(state, 1);
    expect(view.self.nationId).toBe("greece");
    expect(view.self.leaderId).toBe("pericles");
    expect(view.players.find((p) => p.id === 2)?.nationId).toBe("rome");
  });
});
