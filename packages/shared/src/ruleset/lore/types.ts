/**
 * Structured historical & flavor lore types for the Civilopedia (Milestone 14).
 * Cleanly separated from mechanical ruleset stats.
 */

export type CivilopediaCategory =
  | "techs"
  | "buildings"
  | "units"
  | "nations"
  | "leaders"
  | "traits"
  | "terrains"
  | "governments";

export interface LoreEntry {
  /** Short 1-line evocative hook or historical epigraph. */
  readonly tagline: string;
  /** Concise 2-3 sentence historical/flavor paragraph. */
  readonly history: string;
  /** Optional 1-sentence gameplay/strategic note. */
  readonly tip?: string;
}

export interface CivilopediaRef {
  readonly category: CivilopediaCategory;
  readonly id: string;
}

export interface CivilopediaCategoryMeta {
  readonly id: CivilopediaCategory;
  readonly label: string;
  readonly shortLabel: string;
}

export interface CivilopediaListItem {
  readonly category: CivilopediaCategory;
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
}
