import { describe, expect, test } from "bun:test";
import {
  assignCityWorkers,
  createGameState,
  deserializeGameState,
  evaluateCity,
  execFoundCity,
  type GameEvent,
  type GameState,
  processCityTurn,
  serializeGameState,
} from "../src/index";

function createHumanVsBot(seed = 55): GameState {
  return createGameState(
    {
      seed,
      hexRadius: 12,
      turnMode: "wego",
      maxTurns: 100,
    },
    [
      { id: 1, name: "Human", isBot: false },
      { id: 2, name: "Bot", isBot: true },
    ],
  );
}

describe("AI fairness — one difficulty, no AI-only bonuses", () => {
  test("human and bot start with identical gold and units", () => {
    const state = createHumanVsBot();
    const human = state.players.get(1)!;
    const bot = state.players.get(2)!;

    expect(human.gold).toBe(50);
    expect(bot.gold).toBe(50);

    const unitTypes = (ownerId: number) =>
      [...state.units.values()]
        .filter((u) => u.ownerId === ownerId)
        .map((u) => u.type)
        .sort();
    expect(unitTypes(2)).toEqual(unitTypes(1));
    expect(unitTypes(2)).toEqual([
      "phalanx",
      "phalanx",
      "phalanx",
      "settlers",
      "settlers",
      "settlers",
      "workers",
      "workers",
    ]);
  });

  test("bot city production and research equal the evaluated summary (no AI scaling)", () => {
    const state = createHumanVsBot(66);
    const events: GameEvent[] = [];
    for (const pid of [1, 2]) {
      const settler = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
      execFoundCity(state, pid, settler.id, undefined, events);
    }
    const humanCity = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const botCity = [...state.cities.values()].find((c) => c.ownerId === 2)!;
    for (const city of [humanCity, botCity]) {
      city.size = 5;
      city.production = { kind: "building", id: "granary" };
    }

    assignCityWorkers(state, humanCity);
    assignCityWorkers(state, botCity);
    const humanBefore = evaluateCity(state, humanCity);
    const botBefore = evaluateCity(state, botCity);
    const humanStock = humanCity.shieldStock;
    const botStock = botCity.shieldStock;
    processCityTurn(state, humanCity, state.players.get(1)!);
    processCityTurn(state, botCity, state.players.get(2)!);

    expect(humanCity.shieldStock).toBe(humanStock + Math.max(0, humanBefore.shieldSurplus));
    expect(botCity.shieldStock).toBe(botStock + Math.max(0, botBefore.shieldSurplus));
    expect(state.players.get(1)!.researchBulbs).toBe(humanBefore.scienceOutput);
    expect(state.players.get(2)!.researchBulbs).toBe(botBefore.scienceOutput);
  });

  test("serialized config carries no difficulty key", () => {
    const state = createHumanVsBot(77);
    const loaded = deserializeGameState(serializeGameState(state));
    expect("difficulty" in loaded.config).toBe(false);
  });
});
