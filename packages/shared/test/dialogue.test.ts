import { describe, expect, test } from "bun:test";
import {
  ATTITUDE_TIER_COLORS,
  ATTITUDE_TIER_LABELS,
  ATTITUDE_TIERS,
  attitudeScoreToTier,
  attitudeTierToGreetingTrigger,
  DIALOGUE_TRIGGERS,
  getArchetypeFallbackDialogue,
  getLeaderDialogue,
  LEADER_DIALOGUE,
  LEADER_IDS,
  LEADERS,
} from "../src/index";

describe("Attitude tiers & per-leader diplomatic dialogue (Milestone 12)", () => {
  test("attitudeScoreToTier maps boundary scores across all 5 Civ 4 tiers", () => {
    expect(attitudeScoreToTier(12)).toBe("friendly");
    expect(attitudeScoreToTier(8)).toBe("friendly");
    expect(attitudeScoreToTier(7)).toBe("pleased");
    expect(attitudeScoreToTier(3)).toBe("pleased");
    expect(attitudeScoreToTier(2)).toBe("cautious");
    expect(attitudeScoreToTier(0)).toBe("cautious");
    expect(attitudeScoreToTier(-2)).toBe("cautious");
    expect(attitudeScoreToTier(-3)).toBe("annoyed");
    expect(attitudeScoreToTier(-7)).toBe("annoyed");
    expect(attitudeScoreToTier(-8)).toBe("furious");
    expect(attitudeScoreToTier(-15)).toBe("furious");
  });

  test("every AttitudeTier has a label, RGB color, and greeting trigger", () => {
    for (const tier of ATTITUDE_TIERS) {
      expect(ATTITUDE_TIER_LABELS[tier].length).toBeGreaterThan(0);
      expect(ATTITUDE_TIER_COLORS[tier].length).toBe(3);
      const trigger = attitudeTierToGreetingTrigger(tier);
      expect(trigger).toBe(`greeting_${tier}`);
    }
  });

  test("all 24 leaders have unique custom dialogue for all 12 diplomatic triggers", () => {
    expect(LEADER_IDS.length).toBe(24);
    const firstContacts = new Set<string>();
    for (const leaderId of LEADER_IDS) {
      const set = LEADER_DIALOGUE[leaderId];
      expect(set).toBeDefined();
      for (const trigger of DIALOGUE_TRIGGERS) {
        const line = getLeaderDialogue(leaderId, trigger);
        expect(line.length).toBeGreaterThan(10);
        expect(set[trigger]).toBe(line);
      }
      firstContacts.add(set.first_contact!);
    }
    // Every leader has a distinct first contact line
    expect(firstContacts.size).toBe(24);
  });

  test("fallback dialogue handles undefined leaderId and contrasting archetypes", () => {
    for (const trigger of DIALOGUE_TRIGGERS) {
      expect(getLeaderDialogue(undefined, trigger).length).toBeGreaterThan(10);
    }
    const warmongerLine = getArchetypeFallbackDialogue(LEADERS.alexander.personality, "first_contact");
    const peacefulLine = getArchetypeFallbackDialogue(LEADERS.gandhi.personality, "first_contact");
    expect(warmongerLine).not.toBe(peacefulLine);
  });
});
