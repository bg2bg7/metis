import { describe, expect, it } from "bun:test";
import {
  ALL_TECH_IDS,
  canResearchTech,
  getDirectTechPrereqs,
  getMissingPrereqChain,
  getNextTechForGoal,
  getTechDepth,
  getTechUnlocks,
  TECHS,
  type TechId,
} from "@arete/shared";

describe("complete Freeciv 3.2 civ2civ3 technology tree", () => {
  it("contains all 87 civ2civ3 technologies in a valid acyclic DAG", () => {
    expect(ALL_TECH_IDS).toHaveLength(87);

    // Every tech must have a finite depth strictly greater than all its prerequisites
    for (const id of ALL_TECH_IDS) {
      const depth = getTechDepth(id);
      expect(depth).toBeGreaterThanOrEqual(0);
      for (const req of getDirectTechPrereqs(id)) {
        expect(TECHS[req]).toBeDefined();
        expect(getTechDepth(req)).toBeLessThan(depth);
      }
    }
  });

  it("computes exact missing prerequisite chains and next researchable tech for goals", () => {
    const known = new Set<TechId>();
    const chain = getMissingPrereqChain("monarchy", known);
    expect(chain).toContain("alphabet");
    expect(chain).toContain("code_of_laws");
    expect(chain).toContain("ceremonial_burial");
    expect(chain[chain.length - 1]).toBe("monarchy");

    const next = getNextTechForGoal("monarchy", known);
    expect(next).not.toBeNull();
    expect(canResearchTech(next!, known)).toBe(true);
  });

  it("reports unlocked units, buildings, and governments for techs", () => {
    expect(getTechUnlocks("bronze_working").units).toContain("phalanx");
    expect(getTechUnlocks("pottery").buildings).toContain("granary");
    expect(getTechUnlocks("the_republic").governments).toContain("republic");
  });
});
