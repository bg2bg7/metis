import { describe, expect, test } from "bun:test";
import { evaluateLeaderGate, type LeaderBenchmarkRow } from "../src/index";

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
  test("leader gate rejects identical scores and accepts a 10% spread", () => {
    const flat = ["alexander", "gandhi", "bismarck"].map((id) => leaderRow(id as LeaderBenchmarkRow["leaderId"], 100));
    const flatResult = evaluateLeaderGate(flat, 3 * 2 * 40, 40);
    expect(flatResult.passed).toBe(false);
    expect(flatResult.scoreSpreadPct).toBe(0);

    const spread = [leaderRow("alexander", 100), leaderRow("gandhi", 104), leaderRow("bismarck", 110)];
    const spreadResult = evaluateLeaderGate(spread, 3 * 2 * 40, 40);
    expect(spreadResult.passed).toBe(true);
    expect(spreadResult.scoreSpreadPct).toBeCloseTo(0.1);
  });
});
