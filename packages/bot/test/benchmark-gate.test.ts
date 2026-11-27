import { describe, expect, test } from "bun:test";
import {
  evaluateBenchmarkGate,
  evaluateLeaderGate,
  type BenchmarkSeedSummary,
  type LeaderBenchmarkRow,
} from "../src/index";

function summary(winnerName: string, strategicAvgScore: number, heuristicAvgScore: number): BenchmarkSeedSummary {
  return {
    script: "pangaea",
    seed: 11,
    stateHash: "hash",
    winnerName,
    strategicAvgScore,
    heuristicAvgScore,
    strategicAvgCities: 5,
    heuristicAvgCities: 5,
    strategicAvgPop: 20,
    heuristicAvgPop: 20,
    strategicAvgTechs: 10,
    heuristicAvgTechs: 10,
  };
}

function leaderRow(leaderId: LeaderBenchmarkRow["leaderId"], avgScore: number, games = 2): LeaderBenchmarkRow {
  return {
    leaderId,
    leaderName: leaderId,
    archetype: "Balanced",
    games,
    wins: 1,
    avgScore,
    avgCities: 5,
    avgPop: 20,
    avgTechs: 10,
    avgWonders: 1,
  };
}

describe("Benchmark gates", () => {
  test("A/B gate passes at 5/8 wins, equal score, and 40 ms/turn", () => {
    const summaries = [
      ...Array.from({ length: 5 }, () => summary("Strat-1", 100, 100)),
      ...Array.from({ length: 3 }, () => summary("Heur-1", 100, 100)),
    ];
    const result = evaluateBenchmarkGate(summaries, 8 * 50 * 40, 50);
    expect(result.passed).toBe(true);
    expect(result.winRate).toBe(0.625);
    expect(result.msPerTurn).toBe(40);
  });

  test("A/B gate fails on win rate, score ratio, and CPU budget", () => {
    const summaries = [
      ...Array.from({ length: 3 }, () => summary("Strat-1", 80, 100)),
      ...Array.from({ length: 5 }, () => summary("Heur-1", 80, 100)),
    ];
    const result = evaluateBenchmarkGate(summaries, 8 * 50 * 200, 50);
    expect(result.passed).toBe(false);
    expect(result.failures.length).toBe(3);
    expect(result.scoreRatio).toBeCloseTo(0.8);
    expect(result.msPerTurn).toBe(200);
  });

  test("leader gate rejects identical scores and accepts a 10% spread", () => {
    const flat = ["alexander", "gandhi", "bismarck"].map((id) =>
      leaderRow(id as LeaderBenchmarkRow["leaderId"], 100),
    );
    const flatResult = evaluateLeaderGate(flat, 3 * 2 * 40, 40);
    expect(flatResult.passed).toBe(false);
    expect(flatResult.scoreSpreadPct).toBe(0);

    const spread = [
      leaderRow("alexander", 100),
      leaderRow("gandhi", 104),
      leaderRow("bismarck", 110),
    ];
    const spreadResult = evaluateLeaderGate(spread, 3 * 2 * 40, 40);
    expect(spreadResult.passed).toBe(true);
    expect(spreadResult.scoreSpreadPct).toBeCloseTo(0.1);
  });
});
