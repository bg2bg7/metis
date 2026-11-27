import { describe, expect, test } from "bun:test";
import { runPerformanceProfile } from "../src/sim-runner";

describe("AI & CPU Performance Profile Harness", () => {
  test("runPerformanceProfile is 100% deterministic and records CPU + progression milestones", () => {
    const a = runPerformanceProfile({
      seed: 42,
      turns: 40,
      botCount: 3,
      width: 28,
      height: 20,
      script: "pangaea",
      milestoneTurns: [20, 40],
    });
    const b = runPerformanceProfile({
      seed: 42,
      turns: 40,
      botCount: 3,
      width: 28,
      height: 20,
      script: "pangaea",
      milestoneTurns: [20, 40],
    });

    expect(a.stateHash).toBe(b.stateHash);
    expect(a.turnsCompleted).toBe(40);
    expect(a.milestones.length).toBe(2);
    expect(a.milestones[0]!.turn).toBe(20);
    expect(a.milestones[1]!.turn).toBe(40);
    expect(a.milestones[1]!.leaderTechs).toBeGreaterThanOrEqual(a.milestones[0]!.leaderTechs);
    expect(a.totalMs).toBeGreaterThan(0);
    expect(a.resolveTurnMs).toBeGreaterThan(0);
    expect(a.agentMs).toBeGreaterThan(0);
    expect(a.buildPlayerViewMs).toBeGreaterThan(0);
  });
});
