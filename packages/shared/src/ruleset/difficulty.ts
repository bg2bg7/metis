/**
 * Configurable AI Difficulty Tiers (Milestone 13).
 *
 * Design principles:
 * - Zero fog-of-war cheating at any difficulty tier.
 * - `prince` is the 100% fair default (StrategicBot, 100% production/research, no bonuses).
 * - `chieftain` pairs the gentler legacy HeuristicBot with a -15% AI handicap.
 * - `monarch` and `emperor` pair StrategicBot with transparent production/research scaling
 *   and modest starting bonuses.
 */

export type DifficultyId = "chieftain" | "prince" | "monarch" | "emperor";

export const DIFFICULTY_IDS: readonly DifficultyId[] = [
  "chieftain",
  "prince",
  "monarch",
  "emperor",
];

export const DEFAULT_DIFFICULTY: DifficultyId = "prince";

export interface DifficultyPreset {
  readonly id: DifficultyId;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly botBrain: "heuristic" | "strategic";
  /** Percentage multiplier applied to AI bot positive city shield production (e.g. 85, 100, 115, 130). */
  readonly aiProductionPct: number;
  /** Percentage multiplier applied to AI bot positive research bulb income (e.g. 85, 100, 115, 130). */
  readonly aiResearchPct: number;
  /** Extra starting gold granted to AI bot players on Turn 1. */
  readonly aiStartingGoldBonus: number;
  /** Extra starting Warrior defenders spawned for AI bot players on Turn 1. */
  readonly aiExtraStartingWarriors: number;
}

export const DIFFICULTY_PRESETS: Record<DifficultyId, DifficultyPreset> = {
  chieftain: {
    id: "chieftain",
    name: "Chieftain",
    shortLabel: "Chieftain",
    description: "Relaxed AI (HeuristicBot, -15% AI production & research).",
    botBrain: "heuristic",
    aiProductionPct: 85,
    aiResearchPct: 85,
    aiStartingGoldBonus: 0,
    aiExtraStartingWarriors: 0,
  },
  prince: {
    id: "prince",
    name: "Prince",
    shortLabel: "Prince",
    description: "Fair & balanced (StrategicBot, 0% bonuses — level playing field).",
    botBrain: "strategic",
    aiProductionPct: 100,
    aiResearchPct: 100,
    aiStartingGoldBonus: 0,
    aiExtraStartingWarriors: 0,
  },
  monarch: {
    id: "monarch",
    name: "Monarch",
    shortLabel: "Monarch",
    description: "Challenging AI (StrategicBot, +15% AI production & research, +50g start).",
    botBrain: "strategic",
    aiProductionPct: 115,
    aiResearchPct: 115,
    aiStartingGoldBonus: 50,
    aiExtraStartingWarriors: 0,
  },
  emperor: {
    id: "emperor",
    name: "Emperor",
    shortLabel: "Emperor",
    description: "Ruthless AI (StrategicBot, +30% AI production & research, +100g & +1 Warrior).",
    botBrain: "strategic",
    aiProductionPct: 130,
    aiResearchPct: 130,
    aiStartingGoldBonus: 100,
    aiExtraStartingWarriors: 1,
  },
};

export function isDifficultyId(v: unknown): v is DifficultyId {
  return typeof v === "string" && (DIFFICULTY_IDS as readonly string[]).includes(v);
}

export function resolveDifficultyId(v: unknown): DifficultyId {
  return isDifficultyId(v) ? v : DEFAULT_DIFFICULTY;
}
