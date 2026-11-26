/**
 * Hardcoded Freeciv 3.1/3.2 `civ2civ3` Ancient Era tech tree.
 */

export type TechId =
  | "alphabet"
  | "bronze_working"
  | "ceremonial_burial"
  | "code_of_laws"
  | "currency"
  | "horseback_riding"
  | "iron_working"
  | "map_making"
  | "masonry"
  | "mathematics"
  | "monarchy"
  | "mysticism"
  | "pottery"
  | "the_republic"
  | "the_wheel"
  | "warrior_code"
  | "writing";

export interface TechDef {
  readonly id: TechId;
  readonly name: string;
  readonly req1: TechId | null;
  readonly req2: TechId | null;
}

export const TECHS: Record<TechId, TechDef> = {
  alphabet: { id: "alphabet", name: "Alphabet", req1: null, req2: null },
  bronze_working: { id: "bronze_working", name: "Bronze Working", req1: null, req2: null },
  ceremonial_burial: { id: "ceremonial_burial", name: "Ceremonial Burial", req1: null, req2: null },
  code_of_laws: { id: "code_of_laws", name: "Code of Laws", req1: "alphabet", req2: null },
  currency: { id: "currency", name: "Currency", req1: "bronze_working", req2: null },
  horseback_riding: { id: "horseback_riding", name: "Horseback Riding", req1: null, req2: null },
  iron_working: { id: "iron_working", name: "Iron Working", req1: "bronze_working", req2: "warrior_code" },
  map_making: { id: "map_making", name: "Map Making", req1: "alphabet", req2: null },
  masonry: { id: "masonry", name: "Masonry", req1: null, req2: null },
  mathematics: { id: "mathematics", name: "Mathematics", req1: "alphabet", req2: "masonry" },
  monarchy: { id: "monarchy", name: "Monarchy", req1: "ceremonial_burial", req2: "code_of_laws" },
  mysticism: { id: "mysticism", name: "Mysticism", req1: "ceremonial_burial", req2: null },
  pottery: { id: "pottery", name: "Pottery", req1: null, req2: null },
  the_republic: { id: "the_republic", name: "The Republic", req1: "code_of_laws", req2: "writing" },
  the_wheel: { id: "the_wheel", name: "The Wheel", req1: "horseback_riding", req2: null },
  warrior_code: { id: "warrior_code", name: "Warrior Code", req1: null, req2: null },
  writing: { id: "writing", name: "Writing", req1: "alphabet", req2: null },
};

export const ALL_TECH_IDS: readonly TechId[] = Object.keys(TECHS) as TechId[];

/**
 * Computes transitive prerequisite count for a tech (used in civ2civ3's
 * Civ2/Civ3-style bulb cost scaling).
 */
export function getTechPrereqCount(techId: TechId): number {
  const seen = new Set<TechId>();
  const stack: TechId[] = [techId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const def = TECHS[cur];
    if (def.req1 && !seen.has(def.req1)) {
      seen.add(def.req1);
      stack.push(def.req1);
    }
    if (def.req2 && !seen.has(def.req2)) {
      seen.add(def.req2);
      stack.push(def.req2);
    }
  }
  return seen.size;
}

/**
 * Freeciv civ2civ3-style research cost in bulbs (base_tech_cost = 20).
 */
export function getTechBulbCost(techId: TechId, techsKnownCount: number): number {
  const prereqs = getTechPrereqCount(techId);
  return Math.max(20, Math.floor(20 * (1 + prereqs * 0.5) * (1 + techsKnownCount * 0.15)));
}

export function canResearchTech(techId: TechId, known: ReadonlySet<TechId>): boolean {
  if (known.has(techId)) return false;
  const def = TECHS[techId];
  if (def.req1 && !known.has(def.req1)) return false;
  if (def.req2 && !known.has(def.req2)) return false;
  return true;
}

export function getAvailableTechs(known: ReadonlySet<TechId>): TechId[] {
  return ALL_TECH_IDS.filter((id) => canResearchTech(id, known));
}
