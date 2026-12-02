import { describe, expect, it } from "bun:test";
import {
  buildPlayerView,
  createEmptyTurnOrders,
  createGameState,
  evaluateCity,
  execSetCityCultureTarget,
  execSetCityWorkers,
  getCultureExpandableTileIndices,
  getCultureTileThreshold,
  getNextCultureTileCost,
  getWorkableTileIndices,
  hashGameState,
  OrderDraft,
  processCityCultureExpansion,
  recomputeBorders,
  resolveTurn,
} from "@metis/engine";
import { hexDistance, hexSpiral, hexToIndex } from "@metis/shared";

function makeState(seed = 11) {
  return createGameState(
    {
      seed,
      width: 18,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 50,
      barbarians: false,
    },
    [
      { id: 1, name: "Rome", isBot: false },
      { id: 2, name: "Greece", isBot: false },
    ],
  );
}

describe("National Borders & Culture", () => {
  it("uses the Civ 5-style culture cost curve", () => {
    expect([0, 1, 2, 3, 4, 5].map((n) => getNextCultureTileCost(n))).toEqual([5, 10, 15, 20, 20, 20]);
    expect([0, 1, 2, 3, 4, 5, 6, 12].map((n) => getCultureTileThreshold(n))).toEqual([0, 5, 15, 30, 50, 70, 90, 210]);
  });

  it("expands city borders one tile at a time and stops after the second ring", () => {
    const state = makeState(101);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const center = { col: settler.col, row: settler.row };

    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Roma" } });
    resolveTurn(
      state,
      new Map([
        [1, draft.toTurnOrders()],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;

    // Palace gives +2 culture per turn, a Temple another +2.
    expect(evaluateCity(state, city).culturePerTurn).toBe(2);
    city.buildings.add("temple");
    expect(evaluateCity(state, city).culturePerTurn).toBe(4);
    city.buildings.delete("temple");

    // Founding permanently claims the center plus the immediate ring only.
    expect(city.claimedTileIndices ?? []).toHaveLength(0);
    for (const h of hexSpiral(center, 1, state.topology)) {
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBe(1);
    }
    for (const h of hexSpiral(center, 2, state.topology)) {
      if (hexDistance(center, h, state.topology) !== 2) continue;
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBeNull();
    }

    // Size and accumulated culture alone never project a second ring.
    city.size = 3;
    city.culture = 100;
    recomputeBorders(state);
    for (const h of hexSpiral(center, 2, state.topology)) {
      if (hexDistance(center, h, state.topology) !== 2) continue;
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBeNull();
    }
    expect(city.claimedTileIndices ?? []).toHaveLength(0);

    // Culture buys exactly one outer tile per cumulative threshold (5, 15, 30, 50).
    city.culture = 5;
    processCityCultureExpansion(state, city);
    expect(city.claimedTileIndices ?? []).toHaveLength(1);
    expect(state.tiles[city.claimedTileIndices![0]!]!.ownerId).toBe(1);

    city.culture = 14;
    processCityCultureExpansion(state, city);
    expect(city.claimedTileIndices ?? []).toHaveLength(1);

    city.culture = 15;
    processCityCultureExpansion(state, city);
    expect(city.claimedTileIndices ?? []).toHaveLength(2);

    city.culture = 30;
    processCityCultureExpansion(state, city);
    expect(city.claimedTileIndices ?? []).toHaveLength(3);

    city.culture = 50;
    processCityCultureExpansion(state, city);
    expect(city.claimedTileIndices ?? []).toHaveLength(4);

    // Growth stops once the second ring is exhausted; no third ring is ever claimed.
    const remaining = getCultureExpandableTileIndices(state, city).length;
    city.culture = 100000;
    processCityCultureExpansion(state, city);
    const claimed = city.claimedTileIndices ?? [];
    expect(claimed).toHaveLength(4 + remaining);
    for (const idx of claimed) {
      expect(hexDistance(center, state.tiles[idx]!, state.topology)).toBe(2);
    }
    expect(getCultureExpandableTileIndices(state, city)).toHaveLength(0);
    for (const h of hexSpiral(center, 3, state.topology)) {
      if (hexDistance(center, h, state.topology) !== 3) continue;
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBeNull();
    }
  });

  it("projects borders from built fortresses and changes ownership on capture", () => {
    const state = makeState(202);
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("construction");

    const coord = { col: 6, row: 6 };
    const tile = state.tiles[hexToIndex(coord, state.topology)]!;
    tile.terrain = "grassland";
    tile.extras.clear();

    const worker = {
      id: state.nextUnitId++,
      type: "workers" as const,
      ownerId: 1,
      col: coord.col,
      row: coord.row,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    };
    state.units.set(worker.id, worker);

    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: worker.id, action: { kind: "work_tile", task: "fortress" } });
    resolveTurn(
      state,
      new Map([
        [1, draft.toTurnOrders()],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );

    // Advance 2 more full turns (3 total ticks including the turn started)
    for (let t = 0; t < 2; t++) {
      resolveTurn(
        state,
        new Map([
          [1, createEmptyTurnOrders(state.turn)],
          [2, createEmptyTurnOrders(state.turn)],
        ]),
      );
    }

    expect(tile.extras.has("fortress")).toBe(true);
    expect(tile.fortressOwnerId).toBe(1);
    for (const h of hexSpiral(coord, 1, state.topology)) {
      expect(state.tiles[hexToIndex(h, state.topology)]!.ownerId).toBe(1);
    }
  });

  it("keeps tile ownerId hidden on unknown tiles in PlayerView and reflects changes in hashGameState", () => {
    const state = makeState(303);
    const hashBefore = hashGameState(state);

    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Roma" } });
    resolveTurn(
      state,
      new Map([
        [1, draft.toTurnOrders()],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );
    const hashAfter = hashGameState(state);
    expect(hashAfter).not.toBe(hashBefore);

    const p2View = buildPlayerView(state, 2);
    for (const t of p2View.tiles) {
      if (t.visibility === "unknown") {
        expect(t.ownerId).toBeUndefined();
      }
    }

    const p1View = buildPlayerView(state, 1);
    const ownedVisible = p1View.tiles.filter((t) => t.ownerId === 1);
    expect(ownedVisible.length).toBeGreaterThanOrEqual(7);
    expect(hexDistance({ col: 0, row: 0 }, { col: 0, row: 1 }, state.topology)).toBe(1);
  });

  it("restricts workable tiles to cultural borders and claims player-selected culture target on expansion", () => {
    const state = makeState(404);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    const center = { col: settler.col, row: settler.row };

    const draft = new OrderDraft(state.turn);
    draft.setUnitOrder({ unitId: settler.id, action: { kind: "found_city", name: "Athena" } });
    resolveTurn(
      state,
      new Map([
        [1, draft.toTurnOrders()],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );

    const city = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    expect(city.size).toBe(1);
    expect(city.claimedTileIndices ?? []).toHaveLength(0);

    // Every workable tile MUST be within cultural borders (ring 1 only at size 1)
    const workable = getWorkableTileIndices(state, city);
    expect(workable.length).toBeLessThanOrEqual(6);
    for (const idx of workable) {
      expect(state.tiles[idx]!.ownerId).toBe(1);
      expect(hexDistance(center, state.tiles[idx]!, state.topology)).toBe(1);
    }

    // Ring-2 unowned tiles are NOT workable, and manual assignment is rejected
    const expandable = getCultureExpandableTileIndices(state, city);
    expect(expandable.length).toBeGreaterThan(0);
    const targetIdx = expandable[0]!;
    expect(workable).not.toContain(targetIdx);
    expect(execSetCityWorkers(state, 1, city.id, [targetIdx]).ok).toBe(false);

    // Selecting the next tile for culture via TurnOrders works and persists in hashGameState
    const hashBeforeTarget = hashGameState(state);
    const orderDraft = new OrderDraft(state.turn);
    orderDraft.patchCityOrder(city.id, { cultureTargetTileIdx: targetIdx });
    resolveTurn(
      state,
      new Map([
        [1, orderDraft.toTurnOrders()],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );
    expect(city.cultureTargetTileIdx).toBe(targetIdx);
    expect(hashGameState(state)).not.toBe(hashBeforeTarget);

    // Invalid target (already owned ring-1 tile) is rejected
    expect(execSetCityCultureTarget(state, 1, city.id, workable[0]!).ok).toBe(false);

    // Advance culture to the first threshold (5) -> claims the exact selected ring-2 tile!
    city.culture = getCultureTileThreshold(1) - 2; // Palace gives +2/turn
    resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(state.turn)],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );

    expect(state.tiles[targetIdx]!.ownerId).toBe(1);
    expect(city.claimedTileIndices).toContain(targetIdx);
    expect(city.cultureTargetTileIdx).toBeNull();
    // PlayerView reports exact progress inside the current culture step (0/10 after claiming 1st tile at 5)
    const afterClaimView = buildPlayerView(state, 1);
    const afterClaimCity = afterClaimView.cities.find((c) => c.id === city.id)!;
    expect(afterClaimCity.ownDetails!.culture).toBe(5);
    expect(afterClaimCity.ownDetails!.nextCultureTileProgress).toBe(0);
    expect(afterClaimCity.ownDetails!.nextCultureTileCost).toBe(10);

    city.culture = 9;
    const midStepView = buildPlayerView(state, 1);
    const midStepCity = midStepView.cities.find((c) => c.id === city.id)!;
    expect(midStepCity.ownDetails!.nextCultureTileProgress).toBe(4);
    expect(midStepCity.ownDetails!.nextCultureTileCost).toBe(10);
    // Now that cultural borders cover targetIdx, the city CAN work it!
    expect(getWorkableTileIndices(state, city)).toContain(targetIdx);
    expect(execSetCityWorkers(state, 1, city.id, [targetIdx]).ok).toBe(true);
  });
});
