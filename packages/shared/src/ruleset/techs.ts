/**
 * Complete hardcoded Freeciv 3.2 `civ2civ3` technology tree (87 technologies).
 * Extracted verbatim from /usr/share/freeciv/civ2civ3/techs.ruleset.
 */

export type TechId =
  | "advanced_flight"
  | "alphabet"
  | "amphibious_warfare"
  | "astronomy"
  | "atomic_theory"
  | "automobile"
  | "banking"
  | "bridge_building"
  | "bronze_working"
  | "ceremonial_burial"
  | "chemistry"
  | "chivalry"
  | "code_of_laws"
  | "combined_arms"
  | "combustion"
  | "communism"
  | "computers"
  | "conscription"
  | "construction"
  | "currency"
  | "democracy"
  | "economics"
  | "electricity"
  | "electronics"
  | "engineering"
  | "environmentalism"
  | "espionage"
  | "explosives"
  | "feudalism"
  | "flight"
  | "fusion_power"
  | "genetic_engineering"
  | "guerilla_warfare"
  | "gunpowder"
  | "horseback_riding"
  | "industrialization"
  | "invention"
  | "iron_working"
  | "labor_union"
  | "laser"
  | "leadership"
  | "literacy"
  | "machine_tools"
  | "magnetism"
  | "map_making"
  | "masonry"
  | "mass_production"
  | "mathematics"
  | "medicine"
  | "metallurgy"
  | "miniaturization"
  | "mobile_warfare"
  | "monarchy"
  | "monotheism"
  | "mysticism"
  | "navigation"
  | "nuclear_fission"
  | "nuclear_power"
  | "philosophy"
  | "physics"
  | "plastics"
  | "polytheism"
  | "pottery"
  | "radio"
  | "railroad"
  | "recycling"
  | "refining"
  | "refrigeration"
  | "robotics"
  | "rocketry"
  | "sanitation"
  | "seafaring"
  | "space_flight"
  | "stealth"
  | "steam_engine"
  | "steel"
  | "superconductors"
  | "tactics"
  | "the_corporation"
  | "the_republic"
  | "the_wheel"
  | "theology"
  | "theory_of_gravity"
  | "trade"
  | "university"
  | "warrior_code"
  | "writing";

export interface TechDef {
  readonly id: TechId;
  readonly name: string;
  readonly req1: TechId | null;
  readonly req2: TechId | null;
  readonly rootReq: TechId | null;
}

export const TECHS: Record<TechId, TechDef> = {
  advanced_flight: {
    id: "advanced_flight",
    name: "Advanced Flight",
    req1: "radio",
    req2: "machine_tools",
    rootReq: null,
  },
  alphabet: { id: "alphabet", name: "Alphabet", req1: null, req2: null, rootReq: null },
  amphibious_warfare: {
    id: "amphibious_warfare",
    name: "Amphibious Warfare",
    req1: "engineering",
    req2: "tactics",
    rootReq: null,
  },
  astronomy: { id: "astronomy", name: "Astronomy", req1: "mysticism", req2: "mathematics", rootReq: null },
  atomic_theory: {
    id: "atomic_theory",
    name: "Atomic Theory",
    req1: "chemistry",
    req2: "refrigeration",
    rootReq: null,
  },
  automobile: { id: "automobile", name: "Automobile", req1: "combustion", req2: "steel", rootReq: null },
  banking: { id: "banking", name: "Banking", req1: "trade", req2: "the_republic", rootReq: null },
  bridge_building: {
    id: "bridge_building",
    name: "Bridge Building",
    req1: "the_wheel",
    req2: "construction",
    rootReq: null,
  },
  bronze_working: { id: "bronze_working", name: "Bronze Working", req1: null, req2: null, rootReq: null },
  ceremonial_burial: { id: "ceremonial_burial", name: "Ceremonial Burial", req1: null, req2: null, rootReq: null },
  chemistry: { id: "chemistry", name: "Chemistry", req1: "university", req2: "medicine", rootReq: null },
  chivalry: { id: "chivalry", name: "Chivalry", req1: "feudalism", req2: "horseback_riding", rootReq: null },
  code_of_laws: { id: "code_of_laws", name: "Code of Laws", req1: "alphabet", req2: null, rootReq: null },
  combined_arms: {
    id: "combined_arms",
    name: "Combined Arms",
    req1: "mobile_warfare",
    req2: "advanced_flight",
    rootReq: null,
  },
  combustion: { id: "combustion", name: "Combustion", req1: "refining", req2: "engineering", rootReq: null },
  communism: { id: "communism", name: "Communism", req1: "theology", req2: "industrialization", rootReq: null },
  computers: { id: "computers", name: "Computers", req1: "miniaturization", req2: "radio", rootReq: null },
  conscription: { id: "conscription", name: "Conscription", req1: "democracy", req2: "metallurgy", rootReq: null },
  construction: { id: "construction", name: "Construction", req1: "masonry", req2: "iron_working", rootReq: null },
  currency: { id: "currency", name: "Currency", req1: "bronze_working", req2: null, rootReq: null },
  democracy: { id: "democracy", name: "Democracy", req1: "banking", req2: "invention", rootReq: null },
  economics: { id: "economics", name: "Economics", req1: "banking", req2: "university", rootReq: null },
  electricity: { id: "electricity", name: "Electricity", req1: "metallurgy", req2: "theory_of_gravity", rootReq: null },
  electronics: { id: "electronics", name: "Electronics", req1: "the_corporation", req2: "electricity", rootReq: null },
  engineering: { id: "engineering", name: "Engineering", req1: "electricity", req2: "steam_engine", rootReq: null },
  environmentalism: {
    id: "environmentalism",
    name: "Environmentalism",
    req1: "recycling",
    req2: "space_flight",
    rootReq: null,
  },
  espionage: { id: "espionage", name: "Espionage", req1: "communism", req2: "democracy", rootReq: null },
  explosives: { id: "explosives", name: "Explosives", req1: "gunpowder", req2: "chemistry", rootReq: null },
  feudalism: { id: "feudalism", name: "Feudalism", req1: "iron_working", req2: "monarchy", rootReq: null },
  flight: { id: "flight", name: "Flight", req1: "combustion", req2: "tactics", rootReq: null },
  fusion_power: {
    id: "fusion_power",
    name: "Fusion Power",
    req1: "superconductors",
    req2: "labor_union",
    rootReq: null,
  },
  genetic_engineering: {
    id: "genetic_engineering",
    name: "Genetic Engineering",
    req1: "refrigeration",
    req2: "the_corporation",
    rootReq: null,
  },
  guerilla_warfare: {
    id: "guerilla_warfare",
    name: "Guerilla Warfare",
    req1: "communism",
    req2: "tactics",
    rootReq: null,
  },
  gunpowder: { id: "gunpowder", name: "Gunpowder", req1: "invention", req2: "feudalism", rootReq: null },
  horseback_riding: { id: "horseback_riding", name: "Horseback Riding", req1: null, req2: null, rootReq: null },
  industrialization: {
    id: "industrialization",
    name: "Industrialization",
    req1: "railroad",
    req2: "banking",
    rootReq: null,
  },
  invention: { id: "invention", name: "Invention", req1: "bridge_building", req2: "literacy", rootReq: null },
  iron_working: {
    id: "iron_working",
    name: "Iron Working",
    req1: "bronze_working",
    req2: "warrior_code",
    rootReq: null,
  },
  labor_union: { id: "labor_union", name: "Labor Union", req1: "communism", req2: "mobile_warfare", rootReq: null },
  laser: { id: "laser", name: "Laser", req1: "computers", req2: "nuclear_power", rootReq: null },
  leadership: { id: "leadership", name: "Leadership", req1: "chivalry", req2: "gunpowder", rootReq: null },
  literacy: { id: "literacy", name: "Literacy", req1: "writing", req2: "code_of_laws", rootReq: null },
  machine_tools: { id: "machine_tools", name: "Machine Tools", req1: "steel", req2: "tactics", rootReq: null },
  magnetism: { id: "magnetism", name: "Magnetism", req1: "seafaring", req2: "astronomy", rootReq: null },
  map_making: { id: "map_making", name: "Map Making", req1: "alphabet", req2: null, rootReq: null },
  masonry: { id: "masonry", name: "Masonry", req1: null, req2: null, rootReq: null },
  mass_production: {
    id: "mass_production",
    name: "Mass Production",
    req1: "automobile",
    req2: "the_corporation",
    rootReq: null,
  },
  mathematics: { id: "mathematics", name: "Mathematics", req1: "alphabet", req2: "masonry", rootReq: null },
  medicine: { id: "medicine", name: "Medicine", req1: "philosophy", req2: "trade", rootReq: null },
  metallurgy: { id: "metallurgy", name: "Metallurgy", req1: "gunpowder", req2: "mathematics", rootReq: null },
  miniaturization: {
    id: "miniaturization",
    name: "Miniaturization",
    req1: "combustion",
    req2: "electronics",
    rootReq: null,
  },
  mobile_warfare: {
    id: "mobile_warfare",
    name: "Mobile Warfare",
    req1: "automobile",
    req2: "machine_tools",
    rootReq: null,
  },
  monarchy: { id: "monarchy", name: "Monarchy", req1: "ceremonial_burial", req2: "code_of_laws", rootReq: null },
  monotheism: { id: "monotheism", name: "Monotheism", req1: "astronomy", req2: "polytheism", rootReq: null },
  mysticism: { id: "mysticism", name: "Mysticism", req1: "ceremonial_burial", req2: null, rootReq: null },
  navigation: { id: "navigation", name: "Navigation", req1: "invention", req2: "physics", rootReq: null },
  nuclear_fission: {
    id: "nuclear_fission",
    name: "Nuclear Fission",
    req1: "mass_production",
    req2: "atomic_theory",
    rootReq: null,
  },
  nuclear_power: {
    id: "nuclear_power",
    name: "Nuclear Power",
    req1: "nuclear_fission",
    req2: "miniaturization",
    rootReq: null,
  },
  philosophy: { id: "philosophy", name: "Philosophy", req1: "mysticism", req2: "literacy", rootReq: null },
  physics: { id: "physics", name: "Physics", req1: "the_wheel", req2: "magnetism", rootReq: null },
  plastics: { id: "plastics", name: "Plastics", req1: "mass_production", req2: "robotics", rootReq: null },
  polytheism: {
    id: "polytheism",
    name: "Polytheism",
    req1: "horseback_riding",
    req2: "ceremonial_burial",
    rootReq: null,
  },
  pottery: { id: "pottery", name: "Pottery", req1: null, req2: null, rootReq: null },
  radio: { id: "radio", name: "Radio", req1: "flight", req2: "electronics", rootReq: null },
  railroad: { id: "railroad", name: "Railroad", req1: "steam_engine", req2: "metallurgy", rootReq: null },
  recycling: { id: "recycling", name: "Recycling", req1: "mass_production", req2: "sanitation", rootReq: null },
  refining: { id: "refining", name: "Refining", req1: "explosives", req2: "industrialization", rootReq: null },
  refrigeration: { id: "refrigeration", name: "Refrigeration", req1: "sanitation", req2: "electricity", rootReq: null },
  robotics: { id: "robotics", name: "Robotics", req1: "mobile_warfare", req2: "computers", rootReq: null },
  rocketry: { id: "rocketry", name: "Rocketry", req1: "advanced_flight", req2: "miniaturization", rootReq: null },
  sanitation: { id: "sanitation", name: "Sanitation", req1: "bridge_building", req2: "medicine", rootReq: null },
  seafaring: { id: "seafaring", name: "Seafaring", req1: "pottery", req2: "map_making", rootReq: null },
  space_flight: { id: "space_flight", name: "Space Flight", req1: "computers", req2: "rocketry", rootReq: null },
  stealth: { id: "stealth", name: "Stealth", req1: "plastics", req2: "space_flight", rootReq: null },
  steam_engine: { id: "steam_engine", name: "Steam Engine", req1: "chemistry", req2: "navigation", rootReq: null },
  steel: { id: "steel", name: "Steel", req1: "engineering", req2: "industrialization", rootReq: null },
  superconductors: {
    id: "superconductors",
    name: "Superconductors",
    req1: "space_flight",
    req2: "laser",
    rootReq: null,
  },
  tactics: { id: "tactics", name: "Tactics", req1: "conscription", req2: "leadership", rootReq: null },
  the_corporation: {
    id: "the_corporation",
    name: "The Corporation",
    req1: "economics",
    req2: "industrialization",
    rootReq: null,
  },
  the_republic: { id: "the_republic", name: "The Republic", req1: "code_of_laws", req2: "literacy", rootReq: null },
  the_wheel: { id: "the_wheel", name: "The Wheel", req1: "horseback_riding", req2: null, rootReq: null },
  theology: { id: "theology", name: "Theology", req1: "philosophy", req2: "monotheism", rootReq: null },
  theory_of_gravity: {
    id: "theory_of_gravity",
    name: "Theory of Gravity",
    req1: "physics",
    req2: "university",
    rootReq: null,
  },
  trade: { id: "trade", name: "Trade", req1: "currency", req2: "pottery", rootReq: null },
  university: { id: "university", name: "University", req1: "mathematics", req2: "philosophy", rootReq: null },
  warrior_code: { id: "warrior_code", name: "Warrior Code", req1: null, req2: null, rootReq: null },
  writing: { id: "writing", name: "Writing", req1: "alphabet", req2: null, rootReq: null },
};

export const ALL_TECH_IDS: readonly TechId[] = Object.keys(TECHS) as TechId[];

/** Returns direct prerequisites (req1, req2, rootReq) without duplicates. */
export function getDirectTechPrereqs(techId: TechId): TechId[] {
  const def = TECHS[techId];
  const out: TechId[] = [];
  if (def.req1) out.push(def.req1);
  if (def.req2 && !out.includes(def.req2)) out.push(def.req2);
  if (def.rootReq && !out.includes(def.rootReq)) out.push(def.rootReq);
  return out;
}

const prereqCountCache = new Map<TechId, number>();

/**
 * Computes transitive prerequisite count for a tech (used in bulb cost scaling).
 * Memoized since the 87-tech DAG is immutable.
 */
export function getTechPrereqCount(techId: TechId): number {
  const cached = prereqCountCache.get(techId);
  if (cached !== undefined) return cached;
  const seen = new Set<TechId>();
  const stack: TechId[] = [techId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const req of getDirectTechPrereqs(cur)) {
      if (!seen.has(req)) {
        seen.add(req);
        stack.push(req);
      }
    }
  }
  prereqCountCache.set(techId, seen.size);
  return seen.size;
}

const depthCache = new Map<TechId, number>();

/** Longest prerequisite path length from root (0 for root Ancient techs). */
export function getTechDepth(techId: TechId): number {
  const cached = depthCache.get(techId);
  if (cached !== undefined) return cached;
  const reqs = getDirectTechPrereqs(techId);
  let depth = 0;
  for (const req of reqs) {
    depth = Math.max(depth, getTechDepth(req) + 1);
  }
  depthCache.set(techId, depth);
  return depth;
}

/** Maximum tech bulb cost reduction (%) granted by known-civilization catch-up diffusion. */
export const MAX_KNOWN_TECH_DISCOUNT_PCT = 40;

/**
 * Metis canonical research cost in bulbs (softened hybrid curve with front-loaded early-era pacing):
 * - Root Ancient techs start at 25 bulbs (+38.9%) and taper smoothly back to 1.0x by depth 7
 *   (Renaissance/Industrial) so the accelerated 3-Settler start does not rush past early units
 *   while preserving late-game Space Race pacing (~Turn 240-300).
 * - Sub-linear prerequisite scaling (`prereqs^0.74`) + gentle known-tech tax (`0.038/tech`)
 *   with smooth Industrial/Modern era scaling keeps the 87-tech tree balanced while preserving
 *   Freeciv's anti-cherry-picking curve.
 * - Optional tech discount (0..50%) from known-civ catch-up (up to 40%) or Embassy Tech Leakage.
 */
export function getTechBulbCost(techId: TechId, techsKnownCount: number, techDiscountPct = 0): number {
  const prereqs = getTechPrereqCount(techId);
  const depth = getTechDepth(techId);
  const earlyEraScale = depth < 7 ? 1 + (7 - depth) * 0.056 : 1.0;
  const eraScale = depth >= 10 ? 1.12 : depth >= 6 ? 1.05 : 1.0;
  const prereqFactor = 1 + prereqs ** 0.74 * 0.54;
  const knownFactor = 1 + techsKnownCount * 0.038;
  const raw = Math.floor(18 * prereqFactor * knownFactor * eraScale * earlyEraScale);
  const clampedDisc = Math.max(0, Math.min(50, techDiscountPct));
  return Math.max(10, Math.floor((raw * (100 - clampedDisc)) / 100));
}

export function canResearchTech(techId: TechId, known: ReadonlySet<TechId>): boolean {
  if (known.has(techId)) return false;
  for (const req of getDirectTechPrereqs(techId)) {
    if (!known.has(req)) return false;
  }
  return true;
}

export function getAvailableTechs(known: ReadonlySet<TechId>): TechId[] {
  return ALL_TECH_IDS.filter((id) => canResearchTech(id, known));
}

/**
 * Returns a topologically ordered list of all unknown technologies required to
 * reach `goalId` (including `goalId` itself).
 */
export function getMissingPrereqChain(goalId: TechId, known: ReadonlySet<TechId>): TechId[] {
  if (known.has(goalId)) return [];
  const visited = new Set<TechId>();
  const order: TechId[] = [];

  const visit = (id: TechId) => {
    if (known.has(id) || visited.has(id)) return;
    visited.add(id);
    for (const req of getDirectTechPrereqs(id)) {
      visit(req);
    }
    order.push(id);
  };

  visit(goalId);
  return order;
}

/** Returns the first currently researchable prerequisite along the path to `goalId`. */
export function getNextTechForGoal(goalId: TechId, known: ReadonlySet<TechId>): TechId | null {
  const chain = getMissingPrereqChain(goalId, known);
  for (const id of chain) {
    if (canResearchTech(id, known)) return id;
  }
  return null;
}
