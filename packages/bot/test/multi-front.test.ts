import { describe, expect, test } from "bun:test";
import {
  buildPlayerView,
  type CityView,
  createGameState,
  execFoundCity,
  type GameEvent,
  OrderDraft,
  type PlayerView,
  setDiplomaticRelation,
  type UnitView,
} from "@metis/engine";
import { hexDistance, hexSpiral, hexToIndex, TERRAINS, UNIT_TYPES } from "@metis/shared";
import { UnitGroupManager, updateWarPlan, type WarPlan } from "../src/index";
import { computeKnownLandmasses } from "../src/tactics";

function baseState(seed: number) {
  const state = createGameState(
    { seed, width: 28, height: 18, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 100 },
    [
      { id: 1, name: "P1", isBot: true },
      { id: 2, name: "P2", isBot: true },
      { id: 3, name: "P3", isBot: true },
    ],
  );
  const events: GameEvent[] = [];
  for (const pid of [1, 2, 3]) {
    const s = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
    execFoundCity(state, pid, s.id, undefined, events);
  }
  setDiplomaticRelation(state, 1, 2, "war", 0);
  setDiplomaticRelation(state, 1, 3, "war", 0);
  return state;
}

function syntheticCity(id: number, ownerId: number, coord: { col: number; row: number }, size = 3): CityView {
  return { id, name: `E${id}`, ownerId, col: coord.col, row: coord.row, size };
}

function syntheticLegions(base: UnitView, count: number, coords: readonly { col: number; row: number }[]): UnitView[] {
  return Array.from({ length: count }, (_, i) => ({
    ...base,
    id: 900 + i,
    type: "legion" as const,
    hp: UNIT_TYPES.legion.hitpoints,
    movesLeft: UNIT_TYPES.legion.moveRate,
    col: coords[i % coords.length]!.col,
    row: coords[i % coords.length]!.row,
    transportId: null,
    cargoIds: [],
  }));
}

function landHexesAround(
  view: PlayerView,
  center: { col: number; row: number },
  radius: number,
): { col: number; row: number }[] {
  return hexSpiral(center, radius, view.topology)
    .filter((h) => {
      const t = view.tiles[hexToIndex(h, view.topology)];
      return t?.terrain !== undefined && !TERRAINS[t.terrain].isWater && !TERRAINS[t.terrain].isImpassable;
    })
    .map((h) => ({ col: h.col, row: h.row }));
}

function neighbor(playerId: number, nearestDist: number, visibleCities: readonly CityView[]) {
  return {
    playerId,
    relation: "war",
    turnsLeft: 0,
    attitudeScore: -6,
    attitudeTier: "annoyed" as const,
    theirScore: 40,
    powerRatio: 1.0,
    nearestDist,
    sameLandmass: true,
    visibleCities,
    visibleMilitary: 1,
  };
}

describe("Multi-front war orchestration", () => {
  test("creates two offensive fronts for two active wars, threatening enemy first", () => {
    const state = baseState(131);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);

    const farCity = syntheticCity(902, 2, { col: (p1City.col + 10) % 28, row: p1City.row });
    const nearCity = syntheticCity(903, 3, { col: (p1City.col + 6) % 28, row: p1City.row });
    const threatUnit: UnitView = {
      ...ownUnits[0]!,
      id: 999,
      ownerId: 3,
      type: "warriors" as const,
      col: (p1City.col + 2) % 28,
      row: p1City.row,
    };
    const augmentedView: PlayerView = {
      ...view,
      cities: [...view.cities, farCity, nearCity],
      units: [...view.units, threatUnit],
    };

    const coords = landHexesAround(view, p1City, 1);
    const attackers = syntheticLegions(ownUnits[0]!, 6, coords.length > 0 ? coords : [p1City]);

    const plan = updateWarPlan(null, augmentedView, landmasses, ownCities, attackers, [
      neighbor(2, 10, [farCity]),
      neighbor(3, 6, [nearCity]),
    ]);

    expect(plan).not.toBeNull();
    const offensive = plan!.fronts.filter((f) => f.role === "offensive");
    expect(offensive.length).toBe(2);
    expect(new Set(offensive.map((f) => f.targetPlayerId)).size).toBe(2);
    expect(offensive[0]!.targetPlayerId).toBe(3);
  });

  test("adds a defensive front for a second war without enough force for a second offensive", () => {
    const state = baseState(132);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);

    const farCity = syntheticCity(912, 2, { col: (p1City.col + 12) % 28, row: p1City.row });
    const nearCity = syntheticCity(913, 3, { col: (p1City.col + 6) % 28, row: p1City.row });
    const p3Threat: UnitView = {
      ...ownUnits[0]!,
      id: 998,
      ownerId: 3,
      type: "warriors" as const,
      col: (p1City.col + 1) % 28,
      row: p1City.row,
    };
    const p2Threat: UnitView = {
      ...ownUnits[0]!,
      id: 997,
      ownerId: 2,
      type: "warriors" as const,
      col: (p1City.col + 4) % 28,
      row: p1City.row,
    };
    const augmentedView: PlayerView = {
      ...view,
      cities: [...view.cities, farCity, nearCity],
      units: [...view.units, p3Threat, p2Threat],
    };

    const coords = landHexesAround(view, p1City, 1);
    const attackers = syntheticLegions(ownUnits[0]!, 3, coords.length > 0 ? coords : [p1City]);

    const plan = updateWarPlan(null, augmentedView, landmasses, ownCities, attackers, [
      neighbor(2, 12, [farCity]),
      neighbor(3, 6, [nearCity]),
    ]);

    expect(plan).not.toBeNull();
    const defensive = plan!.fronts.filter((f) => f.role === "defensive");
    expect(defensive.length).toBe(1);
    expect(defensive[0]!.targetPlayerId).toBe(2);
    expect(plan!.fronts.filter((f) => f.role === "offensive").length).toBe(1);
  });

  test("assigns disjoint task forces to two offensive fronts and orders each unit once", () => {
    const state = baseState(133);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);

    const coords = landHexesAround(view, p1City, 2);
    const attackers = syntheticLegions(ownUnits[0]!, 5, coords.length > 0 ? coords : [p1City]);
    const cityRoles = new Map(ownCities.map((c) => [c.id, "core" as const]));

    const plan: WarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive",
          phase: "active",
          startedTurn: 1,
          rallyCoord: { col: p1City.col, row: p1City.row },
          objective: {
            targetCityId: 902,
            targetPlayerId: 2,
            coord: { col: (p1City.col + 8) % 28, row: p1City.row },
            priority: 10,
            requiresNaval: false,
          },
          requiresNaval: false,
          targetAssaultSize: 3,
        },
        {
          targetPlayerId: 3,
          role: "offensive",
          phase: "active",
          startedTurn: 1,
          rallyCoord: { col: p1City.col, row: p1City.row },
          objective: {
            targetCityId: 903,
            targetPlayerId: 3,
            coord: { col: (p1City.col + 5) % 28, row: p1City.row },
            priority: 9,
            requiresNaval: false,
          },
          requiresNaval: false,
          targetAssaultSize: 2,
        },
      ],
    };

    const gm = new UnitGroupManager();
    const draft = new OrderDraft(view.turn);
    gm.executeMilitaryGroups(draft, view, landmasses, ownCities, cityRoles, attackers, [], [], plan, new Set());

    const assaults = gm.getGroups().filter((g) => g.kind === "assault");
    expect(assaults.length).toBe(2);
    const ids = assaults.flatMap((g) => g.memberIds);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(draft.getUnitOrder(id)).toBeDefined();
    }
  });

  test("wounded or short-handed group regroups toward its regroup city", () => {
    const state = baseState(134);
    const view = buildPlayerView(state, 1);
    const ownCities = view.cities.filter((c) => c.ownerId === 1);
    const ownUnits = view.units.filter((u) => u.ownerId === 1);
    const p1City = ownCities[0]!;
    const landmasses = computeKnownLandmasses(view);

    const farHexes = landHexesAround(view, p1City, 3).filter((h) => hexDistance(h, p1City, view.topology) >= 2);
    const wounded = syntheticLegions(ownUnits[0]!, 2, farHexes.length > 0 ? farHexes : [p1City]).map((u) => ({
      ...u,
      hp: 1,
    }));
    const cityRoles = new Map(ownCities.map((c) => [c.id, "core" as const]));

    const plan: WarPlan = {
      fronts: [
        {
          targetPlayerId: 2,
          role: "offensive",
          phase: "active",
          startedTurn: 1,
          rallyCoord: { col: p1City.col, row: p1City.row },
          objective: {
            targetCityId: 902,
            targetPlayerId: 2,
            coord: { col: (p1City.col + 8) % 28, row: p1City.row },
            priority: 10,
            requiresNaval: false,
          },
          requiresNaval: false,
          targetAssaultSize: 6,
        },
      ],
    };

    const gm = new UnitGroupManager();
    const draft = new OrderDraft(view.turn);
    gm.executeMilitaryGroups(draft, view, landmasses, ownCities, cityRoles, wounded, [], [], plan, new Set());

    const group = gm.getGroups().find((g) => g.kind === "assault")!;
    expect(group.state).toBe("regrouping");
    for (const id of group.memberIds) {
      const order = draft.getUnitOrder(id)!;
      expect(order).toBeDefined();
      if (order.path && order.path.length > 0) {
        const last = order.path[order.path.length - 1]!;
        const unit = wounded.find((u) => u.id === id)!;
        expect(hexDistance(last, group.regroupCoord, view.topology)).toBeLessThan(
          hexDistance(unit, group.regroupCoord, view.topology),
        );
      } else {
        expect(order.action?.kind === "fortify" || order.action?.kind === "skip").toBe(true);
      }
    }
  });
});
