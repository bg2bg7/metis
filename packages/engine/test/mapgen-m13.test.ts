import { describe, expect, test } from "bun:test";
import { analyzeMap, createGameState, hashGameState } from "../src/index";
import { hexToIndex, MAP_SCRIPT_IDS } from "@arete/shared";

const PLAYERS_4 = [
  { id: 1, name: "P1", isBot: true },
  { id: 2, name: "P2", isBot: true },
  { id: 3, name: "P3", isBot: true },
  { id: 4, name: "P4", isBot: true },
];

describe("Milestone 13 — Expanded Map Scripts (Continents, Archipelago, Fractal)", () => {
  test("all 5 MapScripts are registered and 100% deterministic for a given seed", () => {
    expect(MAP_SCRIPT_IDS).toEqual(["pangaea", "lakes", "continents", "archipelago", "fractal"]);
    for (const script of ["continents", "archipelago", "fractal"] as const) {
      const cfg = {
        seed: 707,
        width: 48,
        height: 32,
        wrapX: true,
        wrapY: false,
        turnMode: "wego" as const,
        maxTurns: 200,
        mapGen: { script },
      };
      const s1 = createGameState(cfg, PLAYERS_4);
      const s2 = createGameState(cfg, PLAYERS_4);
      expect(hashGameState(s1)).toBe(hashGameState(s2));
    }
  });

  test("Continents generates multiple major landmasses and spreads starts across continents", () => {
    const state = createGameState(
      {
        seed: 100,
        width: 48,
        height: 32,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 200,
        mapGen: { script: "continents", seaLevel: "normal", startBalance: "balanced" },
      },
      PLAYERS_4,
    );
    const report = analyzeMap(state);
    expect(report.landPct).toBeGreaterThan(32);
    expect(report.landPct).toBeLessThan(58);
    expect(report.continentCount).toBeGreaterThanOrEqual(2);
    // Primary continent should NOT dominate like Pangaea (<= 70% of land)
    expect(report.largestContinentSharePct).toBeLessThan(72);

    // Starts should be distributed across at least 2 distinct continents
    const startContinents = new Set<number>();
    for (const pid of state.playerOrder) {
      const u = [...state.units.values()].find((unit) => unit.ownerId === pid)!;
      const tile = state.tiles[hexToIndex(u, state.topology)]!;
      startContinents.add(tile.continentId);
    }
    expect(startContinents.size).toBeGreaterThanOrEqual(2);
  });

  test("Archipelago generates water-rich island chains and places starts on valid habitable islands", () => {
    const state = createGameState(
      {
        seed: 101,
        width: 48,
        height: 32,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 200,
        mapGen: { script: "archipelago", seaLevel: "normal", startBalance: "balanced" },
      },
      PLAYERS_4,
    );
    const report = analyzeMap(state);
    expect(report.landPct).toBeGreaterThan(20);
    expect(report.landPct).toBeLessThan(45);
    expect(report.oceanPct + report.deepOceanPct).toBeGreaterThan(55);
    expect(report.continentCount).toBeGreaterThanOrEqual(4);
    expect(report.startScores.length).toBe(4);
  });

  test("Fractal generates organic landmasses with balanced navigable oceans and valid starts", () => {
    const state = createGameState(
      {
        seed: 102,
        width: 48,
        height: 32,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 200,
        mapGen: { script: "fractal", seaLevel: "normal", startBalance: "balanced" },
      },
      PLAYERS_4,
    );
    const report = analyzeMap(state);
    expect(report.landPct).toBeGreaterThan(30);
    expect(report.landPct).toBeLessThan(56);
    expect(report.startScores.length).toBe(4);
    expect(report.resourceCount).toBeGreaterThan(20);
  });
});
