import type { CityGovernorFocus } from "@metis/engine";
import type { CityRole, EmpirePosture, VictoryGoal } from "./valuation";

export interface ScoredCandidate {
  readonly id: string;
  readonly label: string;
  readonly score: number;
  readonly reason?: string;
}

export interface CityProductionTrace {
  readonly cityId: number;
  readonly cityName: string;
  readonly role: CityRole;
  readonly focus: CityGovernorFocus;
  readonly chosen: string;
  readonly topCandidates: readonly ScoredCandidate[];
}

export interface WarFrontTrace {
  readonly targetPlayerId: number;
  readonly role: string;
  readonly phase: string;
  readonly objective: string;
}

export interface WarPlanTrace {
  readonly activeFronts: readonly WarFrontTrace[];
  readonly targetScores: readonly ScoredCandidate[];
  readonly runawayPlayerId: number | null;
}

export interface DiplomacyTraceEntry {
  readonly partnerId: number;
  readonly kind: "incoming" | "propose" | "war";
  readonly summary: string;
  readonly accepted?: boolean;
  readonly netValue?: number;
}

export interface TechDecisionTrace {
  readonly chosen: string | null;
  readonly topCandidates: readonly ScoredCandidate[];
}

export interface TurnDecisionTrace {
  readonly turn: number;
  readonly playerId: number;
  readonly posture: EmpirePosture;
  readonly victoryGoal: VictoryGoal;
  readonly postureReasons: readonly string[];
  readonly tech: TechDecisionTrace | null;
  readonly production: readonly CityProductionTrace[];
  readonly warPlan: WarPlanTrace;
  readonly diplomacy: readonly DiplomacyTraceEntry[];
  readonly computeMs: number;
}

export const DEFAULT_TRACE_CAPACITY = 64;

/**
 * Bounded FIFO ring buffer storing per-turn `TurnDecisionTrace` entries.
 * Strictly opt-in so non-traced agents pay zero allocation overhead.
 */
export class DecisionTraceBuffer {
  readonly capacity: number;
  private readonly entries: TurnDecisionTrace[] = [];

  constructor(capacity = DEFAULT_TRACE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  push(trace: TurnDecisionTrace): void {
    if (this.entries.length >= this.capacity) {
      this.entries.shift();
    }
    this.entries.push(trace);
  }

  getAll(): readonly TurnDecisionTrace[] {
    return this.entries;
  }

  getLatest(): TurnDecisionTrace | null {
    return this.entries.length > 0 ? (this.entries[this.entries.length - 1] ?? null) : null;
  }

  getByTurn(turn: number): TurnDecisionTrace | null {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (entry && entry.turn === turn) return entry;
    }
    return null;
  }

  get size(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries.length = 0;
  }
}

/**
 * Formats a concise single-turn human-readable summary for CLI `--trace` output.
 */
export function formatDecisionTraceSummary(trace: TurnDecisionTrace, playerLabel?: string): string {
  const header = `[T${trace.turn}] ${playerLabel ?? `P${trace.playerId}`} posture=${trace.posture} goal=${trace.victoryGoal} (${trace.computeMs.toFixed(1)}ms)`;
  const parts: string[] = [header];

  if (trace.tech) {
    const topStr = trace.tech.topCandidates
      .slice(0, 3)
      .map((c) => `${c.id}:${c.score.toFixed(1)}`)
      .join(", ");
    parts.push(`  tech=${trace.tech.chosen ?? "none"} [${topStr}]`);
  }

  if (trace.warPlan.activeFronts.length > 0 || trace.warPlan.runawayPlayerId !== null) {
    const fronts = trace.warPlan.activeFronts
      .map((f) => `P${f.targetPlayerId}(${f.role}/${f.phase}@${f.objective})`)
      .join(", ");
    const runaway = trace.warPlan.runawayPlayerId !== null ? ` runaway=P${trace.warPlan.runawayPlayerId}` : "";
    parts.push(`  war=[${fronts || "none"}]${runaway}`);
  }

  if (trace.production.length > 0) {
    const prodStr = trace.production
      .slice(0, 4)
      .map((p) => `${p.cityName}(${p.role})->${p.chosen}`)
      .join("; ");
    const suffix = trace.production.length > 4 ? ` (+${trace.production.length - 4} more)` : "";
    parts.push(`  prod: ${prodStr}${suffix}`);
  }

  if (trace.diplomacy.length > 0) {
    const diploStr = trace.diplomacy
      .slice(0, 4)
      .map((d) => {
        const tag = d.accepted === undefined ? "" : d.accepted ? "[ACC]" : "[REJ]";
        return `P${d.partnerId}:${d.kind}${tag}(${d.summary})`;
      })
      .join("; ");
    parts.push(`  diplo: ${diploStr}`);
  }

  return parts.join("\n");
}
