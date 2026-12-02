import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  type CityView,
  createGameState,
  execFoundCity,
  type GameEvent,
  OrderDraft,
  type PlayerView,
  type UnitView,
} from "@metis/engine";
import { getEffectiveBuildingBuildCost, type TechId, UNIT_TYPES } from "@metis/shared";
import { planEconomySpending } from "../src/index";

function gameWithCity(seed: number) {
  const state = createGameState(
    { seed, width: 20, height: 14, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
    [{ id: 1, name: "P1", isBot: true }],
  );
  const events: GameEvent[] = [];
  const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
  execFoundCity(state, 1, settler.id, undefined, events);
  return state;
}

function patchCity(
  view: PlayerView,
  cityId: number,
  own: {
    shieldStock: number;
    production: CityView["ownDetails"] extends infer _ ? { kind: "building"; id: string } : never;
    surplus: number;
  },
): PlayerView {
  return {
    ...view,
    cities: view.cities.map((c) =>
      c.id === cityId
        ? {
            ...c,
            ownDetails: {
              ...c.ownDetails!,
              production: own.production as never,
              shieldStock: own.shieldStock,
              firstProductionTurn: false,
              boughtThisTurn: false,
              summary: { ...c.ownDetails!.summary, shieldSurplus: own.surplus, inDisorder: false },
            },
          }
        : c,
    ),
  };
}

describe("Economy timing", () => {
  test("rush-buys a near-complete Great Wonder with enough gold", () => {
    const state = gameWithCity(301);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    state.players.get(1)!.gold = 1000;
    const view = buildPlayerView(state, 1);
    const effCost = getEffectiveBuildingBuildCost("pyramids", view.self.nationId);
    const patched = patchCity(view, city.id, {
      shieldStock: effCost - 4,
      production: { kind: "building", id: "pyramids" },
      surplus: 2,
    });

    const draft = new OrderDraft(view.turn);
    planEconomySpending(
      draft,
      patched,
      patched.cities.filter((c) => c.ownerId === 1),
      patched.units.filter((u) => u.ownerId === 1),
      [],
      new Set(),
      new Set(),
    );
    expect(draft.getCityOrder(city.id)?.buyProduction).toBe(true);
  });

  test("does not rush-buy a Great Wonder below half its shield cost", () => {
    const state = gameWithCity(302);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    state.players.get(1)!.gold = 1000;
    const view = buildPlayerView(state, 1);
    const effCost = getEffectiveBuildingBuildCost("pyramids", view.self.nationId);
    const patched = patchCity(view, city.id, {
      shieldStock: Math.floor(effCost * 0.5) - 1,
      production: { kind: "building", id: "pyramids" },
      surplus: 2,
    });

    const draft = new OrderDraft(view.turn);
    planEconomySpending(
      draft,
      patched,
      patched.cities.filter((c) => c.ownerId === 1),
      patched.units.filter((u) => u.ownerId === 1),
      [],
      new Set(),
      new Set(),
    );
    expect(draft.getCityOrder(city.id)?.buyProduction).toBeUndefined();
  });

  test("holds unit upgrades back when negative income raises the reserve above available gold", () => {
    const state = gameWithCity(303);
    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const player = state.players.get(1)!;
    player.gold = 120;
    const view = buildPlayerView(state, 1);
    const baseUnit = view.units.find((u) => u.ownerId === 1)!;
    const phalanx: UnitView = {
      ...baseUnit,
      id: 800,
      type: "phalanx",
      col: city.col,
      row: city.row,
      movesLeft: UNIT_TYPES.phalanx.moveRate,
      transportId: null,
      workerTask: null,
      cargoIds: [],
    };
    const patched: PlayerView = {
      ...view,
      units: [...view.units, phalanx],
      self: { ...view.self, netGoldPerTurn: -20 },
    };
    const known = new Set<TechId>(["feudalism"]);

    const draft = new OrderDraft(view.turn);
    planEconomySpending(
      draft,
      patched,
      patched.cities.filter((c) => c.ownerId === 1),
      patched.units.filter((u) => u.ownerId === 1),
      [],
      known,
      new Set(),
    );
    expect(draft.getUnitOrder(phalanx.id)?.action?.kind).not.toBe("upgrade");
  });
});
