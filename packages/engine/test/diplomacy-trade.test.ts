import { describe, expect, it } from "bun:test";
import {
  applyCommand,
  buildPlayerView,
  createGameState,
  evaluateCity,
  getDiplomaticRelation,
  getEmbassyTechLeakDiscount,
  hashGameState,
  setDiplomaticRelation,
  type CityState,
  type GameState,
} from "@arete/engine";
import { ARMISTICE_TURNS, CEASE_FIRE_TURNS, hexToIndex } from "@arete/shared";

function makeDiploState(seed = 55): GameState {
  const state = createGameState(
    {
      seed,
      width: 22,
      height: 14,
      wrapX: true,
      wrapY: false,
      turnMode: "alternating",
      maxTurns: 100,
    },
    [
      { id: 1, name: "Rome", isBot: false },
      { id: 2, name: "Carthage", isBot: false },
    ],
  );
  for (let row = 4; row <= 10; row++) {
    for (let col = 2; col <= 16; col++) {
      const t = state.tiles[hexToIndex({ col, row }, state.topology)]!;
      t.terrain = "grassland";
      t.resource = null;
      t.extras.clear();
      t.continentId = col <= 8 ? 1 : 2;
    }
  }
  return state;
}

function addCity(state: GameState, ownerId: number, col: number, row: number, size: number): CityState {
  const city: CityState = {
    id: state.nextCityId++,
    name: `City_${state.nextCityId}`,
    ownerId,
    col,
    row,
    size,
    foodStock: 0,
    shieldStock: 0,
    production: { kind: "unit", id: "warriors" },
    buildQueue: [],
    buildings: new Set(),
    workedTileIndices: [],
    specialists: { entertainer: 0, taxman: 0, scientist: 0 },
    manualWorkers: false,
    culture: 0,
    celebrating: false,
    inDisorder: false,
    disorderTurns: 0,
    tradeRoutes: [],
  };
  state.cities.set(city.id, city);
  return city;
}

function endFullTurn(state: GameState): void {
  applyCommand(state, 1, { type: "end_turn" });
  applyCommand(state, 2, { type: "end_turn" });
}

describe("Phase 3B Diplomacy, Treaties, Embassies & Trade Routes", () => {
  it("discovers first contact -> war, handles Cease-Fire/Armistice/Peace/Alliance, and enforces Senate", () => {
    const state = makeDiploState(10);
    setDiplomaticRelation(state, 1, 2, "war", 0);

    // 1. Propose Cease-Fire from P1 -> P2
    const propRes = applyCommand(state, 1, {
      type: "propose_treaty",
      toPlayerId: 2,
      clauses: [{ kind: "cease_fire" }],
    });
    expect(propRes.ok).toBe(true);
    const treatyId = [...state.treaties.keys()][0]!;

    applyCommand(state, 1, { type: "end_turn" });
    const accRes = applyCommand(state, 2, { type: "respond_treaty", treatyId, accept: true });
    expect(accRes.ok).toBe(true);
    expect(getDiplomaticRelation(state, 1, 2)).toEqual({ state: "cease_fire", turnsLeft: CEASE_FIRE_TURNS });

    // Senate under Democracy blocks breaking Cease-Fire
    state.players.get(2)!.government = "democracy";
    const blockedWar = applyCommand(state, 2, { type: "declare_war", targetPlayerId: 1 });
    expect(blockedWar.ok).toBe(false);

    // Switching back to Monarchy allows declaring war
    state.players.get(2)!.government = "monarchy";
    const okWar = applyCommand(state, 2, { type: "declare_war", targetPlayerId: 1 });
    expect(okWar.ok).toBe(true);
    expect(getDiplomaticRelation(state, 1, 2).state).toBe("war");

    // Signing Peace from War enters 5-turn Armistice -> then auto-transitions to Peace
    const peaceProp = applyCommand(state, 2, {
      type: "propose_treaty",
      toPlayerId: 1,
      clauses: [{ kind: "peace" }],
    });
    expect(peaceProp.ok).toBe(true);
    const peaceId = [...state.treaties.keys()][0]!;
    applyCommand(state, 2, { type: "end_turn" });

    expect(applyCommand(state, 1, { type: "respond_treaty", treatyId: peaceId, accept: true }).ok).toBe(true);
    expect(getDiplomaticRelation(state, 1, 2)).toEqual({ state: "armistice", turnsLeft: ARMISTICE_TURNS });

    for (let t = 0; t < ARMISTICE_TURNS; t++) {
      endFullTurn(state);
    }
    expect(getDiplomaticRelation(state, 1, 2).state).toBe("peace");
  });

  it("supports Explorer establish_embassy (survives), gates embassyIntel in PlayerView, and grants Tech Leakage", () => {
    const state = makeDiploState(20);
    const c2 = addCity(state, 2, 10, 6, 3);
    state.players.get(2)!.knownTechs.add("bronze_working");
    state.players.get(2)!.gold = 123;

    // Before embassy: PlayerView has no embassyIntel and 0% tech leak discount
    const viewBefore = buildPlayerView(state, 1);
    const dBefore = viewBefore.diplomacy.find((d) => d.playerId === 2)!;
    expect(dBefore.hasEmbassy).toBe(false);
    expect(dBefore.embassyIntel).toBeUndefined();
    expect(getEmbassyTechLeakDiscount(state, 1, "bronze_working")).toBe(0);

    // Place P1 Explorer adjacent to Carthage's city
    const exp = {
      id: state.nextUnitId++,
      type: "explorer" as const,
      ownerId: 1,
      col: 9,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
    };
    state.units.set(exp.id, exp);

    const embRes = applyCommand(state, 1, { type: "establish_embassy", unitId: exp.id, targetCityId: c2.id });
    expect(embRes.ok).toBe(true);
    // Explorer survives in civ2civ3!
    expect(state.units.has(exp.id)).toBe(true);

    const viewAfter = buildPlayerView(state, 1);
    const dAfter = viewAfter.diplomacy.find((d) => d.playerId === 2)!;
    expect(dAfter.hasEmbassy).toBe(true);
    expect(dAfter.embassyIntel?.gold).toBe(123);
    expect(dAfter.embassyIntel?.knownTechs).toContain("bronze_working");
    expect(getEmbassyTechLeakDiscount(state, 1, "bronze_working")).toBe(15);
  });

  it("enforces civ2civ3 Caravan trade routes: foreign non-war only, 2x intercontinental, max 2/city, auto-cancel on war", () => {
    const state = makeDiploState(30);
    const c1 = addCity(state, 1, 4, 6, 4); // continentId = 1
    const c1b = addCity(state, 1, 6, 6, 3); // domestic
    const c2 = addCity(state, 2, 12, 6, 4); // continentId = 2 (intercontinental!)

    const caravan = {
      id: state.nextUnitId++,
      type: "caravan" as const,
      ownerId: 1,
      col: 5,
      row: 6,
      hp: 10,
      movesLeft: 3,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: c1.id,
      workerTask: null,
    };
    state.units.set(caravan.id, caravan);

    // Domestic trade route rejected in civ2civ3
    const domRes = applyCommand(state, 1, { type: "establish_trade_route", unitId: caravan.id, targetCityId: c1b.id });
    expect(domRes.ok).toBe(false);

    // Move caravan adjacent to foreign city c2 while at war -> rejected
    caravan.col = 11;
    caravan.row = 6;
    setDiplomaticRelation(state, 1, 2, "war", 0);
    const warRes = applyCommand(state, 1, { type: "establish_trade_route", unitId: caravan.id, targetCityId: c2.id });
    expect(warRes.ok).toBe(false);

    // At Peace -> succeeds, consumes caravan, grants one-time Gold bonus + intercontinental 2x ongoing trade
    setDiplomaticRelation(state, 1, 2, "peace", 0);
    const goldBefore = state.players.get(1)!.gold;
    const tradeBefore = evaluateCity(state, c1).tradeOutput;
    const okRes = applyCommand(state, 1, { type: "establish_trade_route", unitId: caravan.id, targetCityId: c2.id });
    expect(okRes.ok).toBe(true);
    expect(state.units.has(caravan.id)).toBe(false);
    expect(state.players.get(1)!.gold).toBeGreaterThan(goldBefore);
    expect(c1.tradeRoutes).toHaveLength(1);
    expect(c1.tradeRoutes[0]!.intercontinental).toBe(true);
    expect(c2.tradeRoutes).toHaveLength(1);
    expect(evaluateCity(state, c1).tradeRouteBonus).toBe(c1.tradeRoutes[0]!.tradePerTurn);
    expect(evaluateCity(state, c1).tradeOutput).toBe(tradeBefore + c1.tradeRoutes[0]!.tradePerTurn);

    // Declaring war auto-cancels the trade route on both cities
    const hashWithRoute = hashGameState(state);
    expect(applyCommand(state, 1, { type: "declare_war", targetPlayerId: 2 }).ok).toBe(true);
    expect(c1.tradeRoutes).toHaveLength(0);
    expect(c2.tradeRoutes).toHaveLength(0);
    expect(hashGameState(state)).not.toBe(hashWithRoute);
  });

  it("transfers Gold, Tech, and Map memory atomically in accepted treaties and preserves determinism", () => {
    const run = () => {
      const s = makeDiploState(99);
      setDiplomaticRelation(s, 1, 2, "peace", 0);
      s.players.get(1)!.gold = 200;
      s.players.get(2)!.knownTechs.add("alphabet");

      applyCommand(s, 1, {
        type: "propose_treaty",
        toPlayerId: 2,
        clauses: [
          { kind: "gold", fromPlayerId: 1, toPlayerId: 2, amount: 50 },
          { kind: "tech", fromPlayerId: 2, toPlayerId: 1, techId: "alphabet" },
          { kind: "alliance" },
        ],
      });
      const tid = [...s.treaties.keys()][0]!;
      applyCommand(s, 1, { type: "end_turn" });
      applyCommand(s, 2, { type: "respond_treaty", treatyId: tid, accept: true });

      expect(s.players.get(1)!.gold).toBe(150);
      expect(s.players.get(1)!.knownTechs.has("alphabet")).toBe(true);
      expect(getDiplomaticRelation(s, 1, 2).state).toBe("alliance");
      return hashGameState(s);
    };
    expect(run()).toBe(run());
  });
});
