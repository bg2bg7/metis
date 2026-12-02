import { BUILDINGS, type BuildingId } from "../buildings";
import { GOVERNMENT_ORDER, GOVERNMENTS, type GovernmentId } from "../governments";
import {
  LEADER_IDS,
  LEADERS,
  type LeaderId,
  NATION_IDS,
  NATIONS,
  type NationId,
  TRAIT_IDS,
  TRAITS,
  type TraitId,
} from "../nations";
import { getDirectTechPrereqs, TECHS, type TechId } from "../techs";
import { TERRAINS, type TerrainId } from "../terrains";
import { UNIT_TYPES, type UnitTypeId } from "../units";
import { BUILDING_LORE } from "./buildings-lore";
import { TECH_LORE } from "./techs-lore";
import type { CivilopediaCategory, CivilopediaCategoryMeta, CivilopediaListItem, LoreEntry } from "./types";
import { UNIT_LORE } from "./units-lore";
import { GOVERNMENT_LORE, LEADER_LORE, NATION_LORE, TERRAIN_LORE, TRAIT_LORE } from "./world-lore";

export * from "./buildings-lore";
export * from "./techs-lore";
export * from "./types";
export * from "./units-lore";
export * from "./world-lore";

export const CIVILOPEDIA_CATEGORIES: readonly CivilopediaCategoryMeta[] = [
  { id: "techs", label: "Technologies", shortLabel: "Techs" },
  { id: "buildings", label: "Buildings & Wonders", shortLabel: "Buildings" },
  { id: "units", label: "Units", shortLabel: "Units" },
  { id: "nations", label: "Nations", shortLabel: "Nations" },
  { id: "leaders", label: "Leaders", shortLabel: "Leaders" },
  { id: "traits", label: "Traits", shortLabel: "Traits" },
  { id: "terrains", label: "Terrains", shortLabel: "Terrains" },
  { id: "governments", label: "Governments", shortLabel: "Govs" },
];

const TERRAIN_ORDER: readonly TerrainId[] = [
  "grassland",
  "plains",
  "forest",
  "hills",
  "mountains",
  "desert",
  "jungle",
  "swamp",
  "tundra",
  "glacier",
  "lake",
  "ocean",
  "deep_ocean",
  "inaccessible",
];

/** Look up the structured lore entry for any Civilopedia category + id. */
export function getLoreEntry(category: CivilopediaCategory, id: string): LoreEntry | null {
  switch (category) {
    case "techs":
      return TECH_LORE[id as TechId] ?? null;
    case "buildings":
      return BUILDING_LORE[id as BuildingId] ?? null;
    case "units":
      return UNIT_LORE[id as UnitTypeId] ?? null;
    case "nations":
      return NATION_LORE[id as NationId] ?? null;
    case "leaders":
      return LEADER_LORE[id as LeaderId] ?? null;
    case "traits":
      return TRAIT_LORE[id as TraitId] ?? null;
    case "terrains":
      return TERRAIN_LORE[id as TerrainId] ?? null;
    case "governments":
      return GOVERNMENT_LORE[id as GovernmentId] ?? null;
  }
}

/** Return the ordered list of Civilopedia items for a given category. */
export function listCivilopediaItems(category: CivilopediaCategory): readonly CivilopediaListItem[] {
  switch (category) {
    case "techs":
      return (Object.keys(TECHS) as TechId[])
        .map((id) => {
          const prereqs = getDirectTechPrereqs(id);
          return {
            category,
            id,
            name: TECHS[id].name,
            subtitle:
              prereqs.length === 0 ? "Starting Era" : `Prereqs: ${prereqs.map((p) => TECHS[p].name).join(", ")}`,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

    case "buildings":
      return (Object.keys(BUILDINGS) as BuildingId[])
        .map((id) => {
          const b = BUILDINGS[id];
          const tag =
            b.genus === "great_wonder"
              ? "Great Wonder"
              : b.genus === "small_wonder"
                ? "Small Wonder"
                : b.isSpacePart
                  ? "Space Part"
                  : "Improvement";
          return {
            category,
            id,
            name: b.name,
            subtitle: `${tag} (${b.buildCost}s)`,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

    case "units":
      return (Object.keys(UNIT_TYPES) as UnitTypeId[])
        .map((id) => {
          const u = UNIT_TYPES[id];
          return {
            category,
            id,
            name: u.name,
            subtitle: `${u.attack}/${u.defense} (${u.buildCost}s)`,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

    case "nations":
      return NATION_IDS.map((id) => {
        const n = NATIONS[id];
        return {
          category,
          id,
          name: n.name,
          subtitle: n.traits.map((t) => TRAITS[t].name).join(" / "),
        };
      }).sort((a, b) => a.name.localeCompare(b.name));

    case "leaders":
      return LEADER_IDS.map((id) => {
        const l = LEADERS[id];
        return {
          category,
          id,
          name: l.name,
          subtitle: `${l.title} (${NATIONS[l.nationId].name})`,
        };
      }).sort((a, b) => a.name.localeCompare(b.name));

    case "traits":
      return TRAIT_IDS.map((id) => {
        const t = TRAITS[id];
        return {
          category,
          id,
          name: t.name,
          subtitle: `-${t.standardDiscountPct}%${t.wonderDiscountPct ? ` / -${t.wonderDiscountPct}%W` : ""}`,
        };
      }).sort((a, b) => a.name.localeCompare(b.name));

    case "terrains":
      return TERRAIN_ORDER.map((id) => {
        const t = TERRAINS[id];
        return {
          category,
          id,
          name: t.name,
          subtitle: `${t.baseYield.food}F ${t.baseYield.shields}S ${t.baseYield.trade}T`,
        };
      });

    case "governments":
      return GOVERNMENT_ORDER.map((id) => {
        const g = GOVERNMENTS[id];
        return {
          category,
          id,
          name: g.name,
          subtitle: g.techReq ? `Req: ${TECHS[g.techReq].name}` : "Base",
        };
      });
  }
}

/**
 * Search Civilopedia entries case-insensitively across name, id, tagline, history, and tip.
 * If `category` is null/undefined, searches across all 8 categories.
 * Results are ranked: exact/prefix name match > substring name match > lore text match.
 */
export function searchCivilopedia(
  query: string,
  category?: CivilopediaCategory | null,
): readonly CivilopediaListItem[] {
  const trimmed = query.trim().toLowerCase();
  const categories: readonly CivilopediaCategory[] = category ? [category] : CIVILOPEDIA_CATEGORIES.map((c) => c.id);

  if (!trimmed) {
    return categories.flatMap((c) => listCivilopediaItems(c));
  }

  const scored: Array<{ readonly item: CivilopediaListItem; readonly rank: number }> = [];
  for (const cat of categories) {
    for (const item of listCivilopediaItems(cat)) {
      const nameLower = item.name.toLowerCase();
      const idLower = item.id.toLowerCase();
      if (nameLower === trimmed || idLower === trimmed) {
        scored.push({ item, rank: 0 });
      } else if (nameLower.startsWith(trimmed) || idLower.startsWith(trimmed)) {
        scored.push({ item, rank: 1 });
      } else if (nameLower.includes(trimmed) || idLower.includes(trimmed)) {
        scored.push({ item, rank: 2 });
      } else {
        const lore = getLoreEntry(cat, item.id);
        const hay = `${item.subtitle} ${lore?.tagline ?? ""} ${lore?.history ?? ""} ${lore?.tip ?? ""}`.toLowerCase();
        if (hay.includes(trimmed)) {
          scored.push({ item, rank: 3 });
        }
      }
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name));
  return scored.map((s) => s.item);
}
