import { describe, expect, it } from "bun:test";
import {
  buildPlayerView,
  createGameState,
  execFoundCity,
  OrderDraft,
  parseTurnOrders,
  previewTurnOrders,
  validateTurnOrders,
} from "@metis/engine";
import { hexNeighbors } from "@metis/shared";

describe("WeGo TurnOrders, OrderDraft & Fog-Safe PlanningPreview", () => {
  it("serializes and parses TurnOrders cleanly through JSON round-trip and rejects malformed payloads", () => {
    const draft = new OrderDraft(1);
    draft.setUnitOrder({ unitId: 1, path: [{ col: 3, row: 4 }], action: { kind: "fortify" } });
    draft.patchCityOrder(10, { production: { kind: "unit", id: "phalanx" }, buyProduction: true });
    draft.patchEmpireOrder({ research: "pottery", taxRates: { tax: 50, luxury: 10, science: 40 } });
    draft.addDeclareWar(2);

    const raw = JSON.parse(JSON.stringify(draft.toTurnOrders()));
    const parsed = parseTurnOrders(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.turn).toBe(1);
    expect(parsed!.units).toHaveLength(1);
    expect(parsed!.cities).toHaveLength(1);
    expect(parsed!.empire?.research).toBe("pottery");
    expect(parsed!.diplomacy?.declareWars).toEqual([2]);

    // Malformed payloads rejected
    expect(parseTurnOrders(null)).toBeNull();
    expect(parseTurnOrders({ version: 999, turn: 1, units: [], cities: [] })).toBeNull();
    expect(parseTurnOrders({ version: 1, turn: 0, units: [], cities: [] })).toBeNull();
    expect(parseTurnOrders({ version: 1, turn: 1, units: [{ unitId: "bad" }], cities: [] })).toBeNull();
  });

  it("supports undo, reset, and computes live fog-safe gold/city/unit previews without mutating GameState", () => {
    const state = createGameState(
      { seed: 42, width: 16, height: 12, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 50 },
      [
        { id: 1, name: "Rome", isBot: false },
        { id: 2, name: "Carthage", isBot: false },
      ],
    );
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Roma", []);
    const city = [...state.cities.values()][0]!;
    state.players.get(1)!.gold = 200;

    const view = buildPlayerView(state, 1);
    const ownUnit = view.units.find((u) => u.ownerId === 1)!;
    const neighbor = hexNeighbors(ownUnit, view.topology)[0]!;

    const draft = new OrderDraft(view.turn);
    draft.setUnitOrder({ unitId: ownUnit.id, path: [neighbor] });
    draft.patchCityOrder(city.id, { production: { kind: "unit", id: "warriors" }, buyProduction: true });
    draft.patchEmpireOrder({ researchGoal: "monarchy", taxRates: { tax: 60, luxury: 0, science: 40 } });

    const preview = previewTurnOrders(view, draft.toTurnOrders());
    expect(preview.issues).toHaveLength(0);
    expect(preview.plannedGoldSpent).toBeGreaterThan(0);
    expect(preview.view.self.gold).toBe(200 - preview.plannedGoldSpent);
    expect(preview.view.self.taxRate).toBe(60);
    expect(preview.view.self.researchGoal).toBe("monarchy");
    expect(preview.unitPlans.get(ownUnit.id)?.path).toEqual([neighbor]);

    // Authoritative GameState was NEVER mutated during planning!
    expect(state.players.get(1)!.gold).toBe(200);
    expect(state.players.get(1)!.taxRate).toBe(40);

    // Undo restores previous step; reset clears everything
    expect(draft.undo()).toBe(true);
    const afterUndo = previewTurnOrders(view, draft.toTurnOrders());
    expect(afterUndo.view.self.taxRate).toBe(40);

    draft.reset();
    const afterReset = previewTurnOrders(view, draft.toTurnOrders());
    expect(afterReset.plannedGoldSpent).toBe(0);
    expect(afterReset.unitPlans.size).toBe(0);

    // Validation catches non-adjacent jumps
    draft.setUnitOrder({ unitId: ownUnit.id, path: [{ col: (ownUnit.col + 4) % 16, row: ownUnit.row }] });
    const issues = validateTurnOrders(view, draft.toTurnOrders());
    expect(issues.some((i) => i.scope === "unit")).toBe(true);
  });
});
