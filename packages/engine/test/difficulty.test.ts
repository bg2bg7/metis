import { describe, expect, test } from "bun:test";
import {
  createGameState,
  deserializeGameState,
  execFoundCity,
  hashGameState,
  processCityTurn,
  serializeGameState,
  type GameEvent,
} from "../src/index";
import { DIFFICULTY_IDS, DIFFICULTY_PRESETS } from "@arete/shared";

describe("Milestone 13 — AI Difficulty Tiers (Chieftain, Prince, Monarch, Emperor)", () => {
  test("presets define all 4 tiers with transparent scaling and botBrain selection", () => {
    expect(DIFFICULTY_IDS).toEqual(["chieftain", "prince", "monarch", "emperor"]);
    expect(DIFFICULTY_PRESETS.chieftain.botBrain).toBe("heuristic");
    expect(DIFFICULTY_PRESETS.chieftain.aiProductionPct).toBe(85);
    expect(DIFFICULTY_PRESETS.prince.botBrain).toBe("strategic");
    expect(DIFFICULTY_PRESETS.prince.aiProductionPct).toBe(100);
    expect(DIFFICULTY_PRESETS.monarch.aiProductionPct).toBe(115);
    expect(DIFFICULTY_PRESETS.emperor.aiProductionPct).toBe(130);
    expect(DIFFICULTY_PRESETS.emperor.aiExtraStartingWarriors).toBe(1);
  });

  test("starting gold & extra warrior bonuses apply ONLY to AI bots, never humans", () => {
    const state = createGameState(
      {
        seed: 55,
        width: 24,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 100,
        difficulty: "emperor",
      },
      [
        { id: 1, name: "Human", isBot: false },
        { id: 2, name: "Bot", isBot: true },
      ],
    );

    const human = state.players.get(1)!;
    const bot = state.players.get(2)!;
    expect(human.gold).toBe(50);
    expect(bot.gold).toBe(150);

    const humanUnits = [...state.units.values()].filter((u) => u.ownerId === 1);
    const botUnits = [...state.units.values()].filter((u) => u.ownerId === 2);
    expect(humanUnits.length).toBe(5);
    expect(botUnits.length).toBe(6);
    expect(botUnits.filter((u) => u.type === "warriors").length).toBe(3);
  });

  test("production & research scaling apply only to bots, mix into hashGameState, and survive save/load", () => {
    const makeAndRun = (difficulty: "chieftain" | "prince" | "emperor") => {
      const state = createGameState(
        {
          seed: 66,
          width: 24,
          height: 16,
          wrapX: true,
          wrapY: false,
          turnMode: "wego",
          maxTurns: 100,
          difficulty,
        },
        [
          { id: 1, name: "Human", isBot: false },
          { id: 2, name: "Bot", isBot: true },
        ],
      );
      const events: GameEvent[] = [];
      for (const pid of [1, 2]) {
        const s = [...state.units.values()].find((u) => u.ownerId === pid && u.type === "settlers")!;
        execFoundCity(state, pid, s.id, undefined, events);
      }
      const humanCity = [...state.cities.values()].find((c) => c.ownerId === 1)!;
      const botCity = [...state.cities.values()].find((c) => c.ownerId === 2)!;
      humanCity.size = 5;
      botCity.size = 5;
      humanCity.production = { kind: "building", id: "granary" };
      botCity.production = { kind: "building", id: "granary" };

      processCityTurn(state, humanCity, state.players.get(1)!);
      processCityTurn(state, botCity, state.players.get(2)!);
      return {
        state,
        humanShields: humanCity.shieldStock,
        botShields: botCity.shieldStock,
        humanBulbs: state.players.get(1)!.researchBulbs,
        botBulbs: state.players.get(2)!.researchBulbs,
      };
    };

    const chief = makeAndRun("chieftain");
    const prince = makeAndRun("prince");
    const emp = makeAndRun("emperor");

    // Human output is identical regardless of difficulty
    expect(chief.humanShields).toBe(prince.humanShields);
    expect(emp.humanShields).toBe(prince.humanShields);
    expect(chief.humanBulbs).toBe(prince.humanBulbs);
    expect(emp.humanBulbs).toBe(prince.humanBulbs);

    // Bot output scales monotonically from Chieftain <= Prince <= Emperor
    expect(chief.botShields).toBeLessThanOrEqual(prince.botShields);
    expect(emp.botShields).toBeGreaterThanOrEqual(prince.botShields);
    expect(emp.botShields).toBeGreaterThan(chief.botShields);

    // Different difficulties produce distinct hashes and round-trip cleanly through save/load
    expect(hashGameState(emp.state)).not.toBe(hashGameState(prince.state));
    const saved = serializeGameState(emp.state);
    const loaded = deserializeGameState(saved);
    expect(loaded.config.difficulty).toBe("emperor");
    expect(hashGameState(loaded)).toBe(hashGameState(emp.state));
  });
});
