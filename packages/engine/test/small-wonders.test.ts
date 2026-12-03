import { describe, expect, test } from "bun:test";
import {
  BUILDINGS,
  type BuildingId,
  getGranarySavingsPct,
  getSmallWonderBit,
  getUnitUpgradeCost,
  hasSmallWonderBit,
  hexDistance,
  hexToIndex,
  NATIONAL_WONDER_IDS,
  SINGLE_MOVE,
  SMALL_WONDER_IDS,
} from "@metis/shared";
import {
  assignCityWorkers,
  buildPlayerView,
  type CityState,
  canBuildBuildingInCity,
  canBuildUnitInCity,
  createEmptyTurnOrders,
  createGameState,
  evaluateCity,
  execDisbandUnit,
  execFoundCity,
  execMoveUnit,
  execSetCityProduction,
  execUpgradeUnit,
  executeDiplomatAction,
  execWorkTile,
  type GameEvent,
  type GameState,
  getDefensePower,
  hasSmallWonder,
  onSmallWonderCompleted,
  processCityTurn,
  recomputePlayerVision,
  resolveBombard,
  resolveTurn,
  setDiplomaticRelation,
  type UnitState,
} from "../src";

function makeSmallWonderTestGame(seed = 903): { state: GameState; c1: CityState; c2: CityState } {
  const state = createGameState({ seed, hexRadius: 10, turnMode: "wego", maxTurns: 100, barbarians: false }, [
    { id: 1, name: "P1", isBot: false },
    { id: 2, name: "P2", isBot: false },
  ]);
  // Normalize playable tiles to grassland so tests are deterministic and non-water
  for (const tile of state.tiles) {
    if (tile.terrain !== "inaccessible") {
      tile.terrain = "grassland";
      tile.resource = null;
      tile.extras.clear();
    }
  }
  const s1 = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
  const s2 = [...state.units.values()].find((u) => u.ownerId === 2 && u.type === "settlers")!;
  s1.col = 5;
  s1.row = 5;
  s2.col = 14;
  s2.row = 14;
  execFoundCity(state, 1, s1.id, "P1Cap", []);
  execFoundCity(state, 2, s2.id, "P2Cap", []);
  const c1 = [...state.cities.values()].find((c) => c.ownerId === 1)!;
  const c2 = [...state.cities.values()].find((c) => c.ownerId === 2)!;
  return { state, c1, c2 };
}

function grantWonderToCity(state: GameState, city: CityState, wonderId: BuildingId): GameEvent[] {
  const owner = state.players.get(city.ownerId)!;
  const events: GameEvent[] = [];
  city.buildings.add(wonderId);
  onSmallWonderCompleted(state, city, owner, wonderId, events);
  return events;
}

function spawnTestUnit(
  state: GameState,
  ownerId: number,
  type: UnitState["type"],
  col: number,
  row: number,
  extra?: Partial<UnitState>,
): UnitState {
  const unit: UnitState = {
    id: state.nextUnitId++,
    type,
    ownerId,
    col,
    row,
    hp: 20,
    movesLeft: 6 * SINGLE_MOVE,
    veteranLevel: 0,
    fortified: false,
    actedThisTurn: false,
    homeCityId: null,
    workerTask: null,
    fuelLeft: 0,
    transportId: null,
    cargoIds: [],
    paradroppedThisTurn: false,
    ...extra,
  };
  state.units.set(unit.id, unit);
  return unit;
}

describe("0.9.3 12-Wonder Small Wonder System", () => {
  test("defines exactly 12 national Small Wonders + Palace with flat u16 bitmasks", () => {
    expect(NATIONAL_WONDER_IDS.length).toBe(12);
    expect(SMALL_WONDER_IDS.length).toBe(13);
    for (const id of SMALL_WONDER_IDS) {
      expect(BUILDINGS[id].isSmallWonder).toBe(true);
      expect(getSmallWonderBit(id)).toBeGreaterThan(0);
    }
  });

  test("two different players can complete Pyramids on the exact same turn without conflict", () => {
    const { state, c1, c2 } = makeSmallWonderTestGame(101);
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.knownTechs.add("masonry");
    p2.knownTechs.add("masonry");

    expect(execSetCityProduction(state, 1, c1.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    expect(execSetCityProduction(state, 2, c2.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    c1.shieldStock = 140;
    c2.shieldStock = 140;

    const res = resolveTurn(
      state,
      new Map([
        [1, createEmptyTurnOrders(state.turn)],
        [2, createEmptyTurnOrders(state.turn)],
      ]),
    );

    expect(c1.buildings.has("pyramids")).toBe(true);
    expect(c2.buildings.has("pyramids")).toBe(true);
    expect(hasSmallWonder(p1, "pyramids")).toBe(true);
    expect(hasSmallWonder(p2, "pyramids")).toBe(true);
    expect(res.events.filter((e) => e.type === "wonder_built" && e.buildingId === "pyramids").length).toBe(2);
  });

  test("single player cannot queue or own two copies of the same Small Wonder", () => {
    const { state, c1 } = makeSmallWonderTestGame(102);
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("masonry");

    // Found a second city for P1
    const s2 = spawnTestUnit(state, 1, "settlers", 10, 5);
    expect(execFoundCity(state, 1, s2.id, "P1Second", []).ok).toBe(true);
    const secondCity = [...state.cities.values()].find((c) => c.ownerId === 1 && c.id !== c1.id)!;

    // Queue Pyramids in c1 -> secondCity is blocked from queuing Pyramids simultaneously
    expect(execSetCityProduction(state, 1, c1.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    expect(canBuildBuildingInCity(state, secondCity, p1, "pyramids").ok).toBe(false);
    expect(execSetCityProduction(state, 1, secondCity.id, { kind: "building", id: "pyramids" }).ok).toBe(false);

    // Complete Pyramids in c1 -> secondCity is still blocked because P1 already owns it
    c1.shieldStock = 140;
    processCityTurn(state, c1, p1);
    expect(hasSmallWonder(p1, "pyramids")).toBe(true);
    expect(canBuildBuildingInCity(state, secondCity, p1, "pyramids").ok).toBe(false);
  });

  test("capturing a city destroys its Small Wonder, clears modifiers, emits wonder_destroyed, and allows rebuilding", () => {
    const { state, c1 } = makeSmallWonderTestGame(103);
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.knownTechs.add("astronomy");
    p1.taxRate = 0;
    p1.scienceRate = 100;
    setDiplomaticRelation(state, 1, 2, "war", 0);

    // Found a second city for P1 that houses Copernicus' Observatory
    const s2 = spawnTestUnit(state, 1, "settlers", 10, 5);
    expect(execFoundCity(state, 1, s2.id, "SciCity", []).ok).toBe(true);
    const sciCity = [...state.cities.values()].find((c) => c.ownerId === 1 && c.id !== c1.id)!;
    sciCity.size = 3;
    assignCityWorkers(state, sciCity);

    // Put a river on city center so base trade/science > 0
    state.tiles[hexToIndex(sciCity, state.topology)]!.extras.add("river");
    const sciBefore = evaluateCity(state, sciCity).scienceOutput;
    expect(sciBefore).toBeGreaterThan(0);

    grantWonderToCity(state, sciCity, "copernicus");
    expect(hasSmallWonder(p1, "copernicus")).toBe(true);
    expect(hasSmallWonderBit(sciCity.smallWonderMask, "copernicus")).toBe(true);
    expect(evaluateCity(state, sciCity).scienceOutput).toBe(sciBefore * 2);
    expect(canBuildBuildingInCity(state, c1, p1, "copernicus").ok).toBe(false);

    // Clear P1 units at sciCity and let P2 capture it with a strong unit
    for (const u of [...state.units.values()]) {
      if (u.col === sciCity.col && u.row === sciCity.row) state.units.delete(u.id);
    }
    const conqueror = spawnTestUnit(state, 2, "armor", sciCity.col - 1, sciCity.row);
    const events: GameEvent[] = [];
    expect(execMoveUnit(state, 2, conqueror.id, { col: sciCity.col, row: sciCity.row }, events).ok).toBe(true);

    // Copernicus is destroyed on capture (never transferred to P2)
    expect(sciCity.ownerId).toBe(2);
    expect(sciCity.buildings.has("copernicus")).toBe(false);
    expect(hasSmallWonderBit(sciCity.smallWonderMask, "copernicus")).toBe(false);
    expect(hasSmallWonder(p1, "copernicus")).toBe(false);
    expect(hasSmallWonder(p2, "copernicus")).toBe(false);
    expect(
      events.some(
        (e) =>
          e.type === "wonder_destroyed" &&
          e.buildingId === "copernicus" &&
          e.cityId === sciCity.id &&
          e.previousOwnerId === 1 &&
          e.conquerorId === 2,
      ),
    ).toBe(true);

    // P1 can now rebuild Copernicus in their capital
    expect(canBuildBuildingInCity(state, c1, p1, "copernicus").ok).toBe(true);
  });

  test("disbanding a unit in a city building a Small Wonder transfers 0 shields (no shield dumping)", () => {
    const { state, c1 } = makeSmallWonderTestGame(104);
    const p1 = state.players.get(1)!;
    p1.knownTechs.add("masonry");
    expect(execSetCityProduction(state, 1, c1.id, { kind: "building", id: "pyramids" }).ok).toBe(true);
    c1.shieldStock = 10;

    const caravan = spawnTestUnit(state, 1, "caravan", c1.col, c1.row);
    expect(execDisbandUnit(state, 1, caravan.id, []).ok).toBe(true);
    expect(c1.shieldStock).toBe(10);
  });

  test("verifies all 12 Small Wonder mechanical effects numerically", () => {
    const { state, c1, c2 } = makeSmallWonderTestGame(105);
    const p1 = state.players.get(1)!;
    const p2 = state.players.get(2)!;
    p1.government = "republic";
    p1.taxRate = 0;
    p1.luxuryRate = 0;
    p1.scienceRate = 100;
    p1.gold = 5000;

    // 1. Pyramids: +25% food retention stacking additively with Granary, capped at 75%
    expect(getGranarySavingsPct(4, true, 25)).toBe(75);
    expect(getGranarySavingsPct(5, true, 25)).toBe(59);
    expect(getGranarySavingsPct(7, true, 25)).toBe(50);
    expect(getGranarySavingsPct(4, false, 25)).toBe(25);
    expect(getGranarySavingsPct(2, false, 25)).toBe(75); // 50% base + 25% = 75%

    // 2. Colossus: +1 Trade on every worked tile in home city with >= 1 Trade
    c1.size = 2;
    const centerTile = state.tiles[hexToIndex(c1, state.topology)]!;
    centerTile.extras.add("road");
    const nbCoord = { col: c1.col, row: c1.row - 1 };
    const nbIdx = hexToIndex(nbCoord, state.topology);
    state.tiles[nbIdx]!.extras.add("road");
    c1.manualWorkers = true;
    c1.workedTileIndices = [nbIdx];
    const tradeBeforeColossus = evaluateCity(state, c1).tradeOutput;
    grantWonderToCity(state, c1, "colossus");
    // Both city center and nbIdx have road (>=1 trade), so +2 trade total
    expect(evaluateCity(state, c1).tradeOutput).toBe(tradeBeforeColossus + 2);

    // 3. Appian Way: 2x road/fort build speed + +1 Trade on roaded worked tiles in home city
    p1.knownTechs.add("construction");
    const wBefore = spawnTestUnit(state, 1, "workers", c1.col + 2, c1.row);
    expect(execWorkTile(state, 1, wBefore.id, "fortress").ok).toBe(true);
    const fortTurnsBefore = wBefore.workerTask!.turnsRemaining;
    const tradeBeforeAppian = evaluateCity(state, c1).tradeOutput;
    grantWonderToCity(state, c1, "appian_way");
    expect(evaluateCity(state, c1).tradeOutput).toBe(tradeBeforeAppian + 2);
    const wAfter = spawnTestUnit(state, 1, "workers", c1.col + 3, c1.row);
    expect(execWorkTile(state, 1, wAfter.id, "fortress").ok).toBe(true);
    expect(wAfter.workerTask!.turnsRemaining).toBe(Math.max(1, Math.floor(fortTurnsBefore / 2)));

    // 4. Heroic Epic: +50% shields toward military units + +1 veteran level in home city
    state.tiles[nbIdx]!.terrain = "hills";
    state.tiles[nbIdx]!.extras.add("mine");
    c1.production = { kind: "building", id: "marketplace" };
    const shieldsForBldg = evaluateCity(state, c1).shieldSurplus;
    grantWonderToCity(state, c1, "heroic_epic");
    c1.production = { kind: "unit", id: "warriors" };
    const shieldsForMil = evaluateCity(state, c1).shieldSurplus;
    expect(shieldsForMil).toBeGreaterThan(shieldsForBldg);
    c1.shieldStock = 100;
    const unitsBefore = new Set(state.units.keys());
    processCityTurn(state, c1, p1);
    const trainedMil = [...state.units.values()].find((u) => !unitsBefore.has(u.id))!;
    expect(trainedMil.veteranLevel).toBe(1);

    // 5. Forbidden Palace: second capital reducing distance-based corruption/waste
    const farSettler = spawnTestUnit(state, 1, "settlers", 14, 5);
    expect(execFoundCity(state, 1, farSettler.id, "FarHub", []).ok).toBe(true);
    const farCity = [...state.cities.values()].find((c) => c.name === "FarHub")!;
    farCity.size = 4;
    state.tiles[hexToIndex(farCity, state.topology)]!.extras.add("river");
    assignCityWorkers(state, farCity);
    expect(hexDistance(c1, farCity, state.topology)).toBeGreaterThan(5);
    const corrBeforeFP = evaluateCity(state, farCity).corruptionTrade;
    grantWonderToCity(state, farCity, "forbidden_palace");
    expect(evaluateCity(state, farCity).corruptionTrade).toBeLessThanOrEqual(corrBeforeFP);
    expect(evaluateCity(state, farCity).corruptionTrade).toBe(0);

    // 6. Copernicus' Observatory: +100% base Science in home city
    const sciBeforeCop = evaluateCity(state, c1).scienceOutput;
    grantWonderToCity(state, c1, "copernicus");
    expect(evaluateCity(state, c1).scienceOutput).toBe(sciBeforeCop * 2);

    // 7. Citadel of Aleppo: 3x land defense (replacing Walls), bombard immune, Walls sabotage immune
    const defender = spawnTestUnit(state, 1, "phalanx", c1.col, c1.row, { hp: 10 });
    const attacker = spawnTestUnit(state, 2, "legion", c1.col + 1, c1.row);
    const defPlain = getDefensePower(state, defender, c1, attacker);
    c1.buildings.add("city_walls");
    const defWalls = getDefensePower(state, defender, c1, attacker);
    expect(defWalls).toBeCloseTo(defPlain * 2, 5);
    grantWonderToCity(state, c1, "citadel_aleppo");
    const defCitadel = getDefensePower(state, defender, c1, attacker);
    expect(defCitadel).toBeCloseTo(defPlain * 3, 5); // 3x, not 6x

    const artillery = spawnTestUnit(state, 2, "artillery", c1.col + 1, c1.row);
    const damaged = resolveBombard(state, artillery, { col: c1.col, row: c1.row });
    expect(damaged.length).toBe(0);
    expect(defender.hp).toBe(10);

    const enemySpy = spawnTestUnit(state, 2, "spy", c1.col + 1, c1.row);
    const sabRes = executeDiplomatAction(
      state,
      { unit: enemySpy, action: "sabotage_building", targetCityId: c1.id, targetBuildingId: "city_walls" },
      [],
    );
    expect(sabRes.ok).toBe(false);

    // 8. Marco Polo's Embassy: +25% Trade empire-wide + +1 vision on border cities & garrisoned Forts
    const tradeBeforeMP = evaluateCity(state, c1).tradeOutput;
    const fortCoord = { col: 10, row: 10 };
    state.tiles[hexToIndex(fortCoord, state.topology)]!.extras.add("fortress");
    spawnTestUnit(state, 1, "warriors", fortCoord.col, fortCoord.row);
    recomputePlayerVision(state, 1);
    const visibleBeforeMP = p1.vision.levels.filter((l) => l === 2).length;
    grantWonderToCity(state, c1, "marco_polo");
    expect(evaluateCity(state, c1).tradeOutput).toBe(Math.floor((tradeBeforeMP * 125) / 100));
    recomputePlayerVision(state, 1);
    const visibleAfterMP = p1.vision.levels.filter((l) => l === 2).length;
    expect(visibleAfterMP).toBeGreaterThan(visibleBeforeMP);

    // 9. Adam Smith's Trading Co.: -1 gold upkeep on all buildings empire-wide (<= 1 becomes free)
    c1.buildings.add("library"); // upkeep 1
    c1.buildings.add("university"); // upkeep 2
    const upkeepBeforeAS = evaluateCity(state, c1).buildingUpkeep;
    grantWonderToCity(state, c1, "adam_smith");
    const upkeepAfterAS = evaluateCity(state, c1).buildingUpkeep;
    // Library drops 1->0, University drops 2->1 (and any other 1g buildings drop to 0)
    expect(upkeepAfterAS).toBeLessThanOrEqual(upkeepBeforeAS - 2);

    // 10. Military Academy: +1 veteran level empire-wide + -50% unit upgrade gold cost
    p1.knownTechs.add("gunpowder");
    const fullUpgradeCost = getUnitUpgradeCost("warriors", "musketeers", false);
    grantWonderToCity(state, c1, "military_academy");
    const warriorToUp = spawnTestUnit(state, 1, "warriors", c1.col, c1.row);
    const goldBeforeUp = p1.gold;
    expect(execUpgradeUnit(state, 1, warriorToUp.id, []).ok).toBe(true);
    expect(goldBeforeUp - p1.gold).toBe(Math.floor(fullUpgradeCost / 2));

    // Empire-wide veteran bonus in farCity (no Heroic Epic, no Barracks -> still vet 1)
    farCity.production = { kind: "unit", id: "warriors" };
    farCity.shieldStock = 100;
    const beforeFarTrain = new Set(state.units.keys());
    processCityTurn(state, farCity, p1);
    const farUnit = [...state.units.values()].find((u) => !beforeFarTrain.has(u.id))!;
    expect(farUnit.veteranLevel).toBe(1);

    // 11. Intelligence Agency: +1 Spy vet, auto-embassies with contacted civs, intelStance on visible enemy units
    setDiplomaticRelation(state, 1, 2, "war", 0);
    p1.embassies.delete(2);
    grantWonderToCity(state, c1, "intelligence_agency");
    expect(p1.embassies.has(2)).toBe(true);

    p1.knownTechs.add("espionage");
    farCity.production = { kind: "unit", id: "spy" };
    farCity.shieldStock = 100;
    const beforeSpyTrain = new Set(state.units.keys());
    processCityTurn(state, farCity, p1);
    const trainedSpy = [...state.units.values()].find((u) => !beforeSpyTrain.has(u.id))!;
    expect(trainedSpy.type).toBe("spy");
    expect(trainedSpy.veteranLevel).toBe(1);

    const visibleEnemy = spawnTestUnit(state, 2, "warriors", c1.col + 1, c1.row, { fortified: true });
    recomputePlayerVision(state, 1);
    const viewP1 = buildPlayerView(state, 1);
    const enemyView = viewP1.units.find((u) => u.id === visibleEnemy.id);
    expect(enemyView?.intelStance).toBe("fortified");

    // 12. Ironworks: +100% base Shield production in home city
    farCity.production = { kind: "building", id: "marketplace" };
    const shieldsBeforeIW = evaluateCity(state, farCity).shieldSurplus;
    grantWonderToCity(state, farCity, "ironworks");
    const shieldsAfterIW = evaluateCity(state, farCity).shieldSurplus;
    expect(shieldsAfterIW).toBe(shieldsBeforeIW * 2);

    // Space parts & Nuclear gated directly by tech (no Apollo/Manhattan Great Wonders)
    p2.knownTechs.add("rocketry");
    expect(canBuildUnitInCity(state, c2, p2, "nuclear").ok).toBe(false);
    p2.knownTechs.add("nuclear_fission");
    expect(canBuildUnitInCity(state, c2, p2, "nuclear").ok).toBe(true);

    c2.buildings.add("factory");
    c2.buildings.add("library");
    c2.buildings.add("university");
    c2.buildings.add("research_lab");
    expect(canBuildBuildingInCity(state, c2, p2, "space_structural").ok).toBe(false);
    p2.knownTechs.add("space_flight");
    expect(canBuildBuildingInCity(state, c2, p2, "space_structural").ok).toBe(true);
  });
});
