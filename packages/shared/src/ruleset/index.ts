export * from "./buildings";
export * from "./city-growth";
export * from "./dialogue";
export * from "./governments";
export * from "./lore";
export * from "./nations";
export * from "./techs";
export * from "./terrains";
export * from "./units";
export * from "./world-rules";

import { BUILDINGS, type BuildingId } from "./buildings";
import { GRANARY_FOOD_INC, GRANARY_FOOD_INI } from "./city-growth";
import { GOVERNMENTS, type GovernmentId } from "./governments";
import { LEADERS, NATIONS, TRAITS } from "./nations";
import { TECHS, type TechId } from "./techs";
import { RESOURCES, SPECIALISTS, TERRAIN_TRANSFORMS, TERRAINS, TILE_EXTRAS, type TileExtraId } from "./terrains";
import { SINGLE_MOVE, UNIT_TYPES, type UnitTypeId } from "./units";
import {
  ANIMAL_SPAWN_END_TURN,
  ANIMAL_SPAWN_START_TURN,
  BARBARIAN_CAMP_MIN_CITY_DIST,
  BARBARIAN_CAMP_MIN_SPACING,
  BARBARIAN_CAMP_START_TURN,
  BARBARIAN_RANSOM_GOLD,
  BARBARIAN_TUNING,
  BASE_CITY_POLLUTION,
  CULTURE_VICTORY_LEAD_PCT,
  CULTURE_VICTORY_MIN_POINTS,
  SPACESHIP_LIMITS,
} from "./world-rules";

function canonicalizeValue(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  const t = typeof v;
  if (t === "boolean" || t === "number") return String(v);
  if (t === "string") return JSON.stringify(v);
  if (Array.isArray(v)) {
    return `[${v.map(canonicalizeValue).join(",")}]`;
  }
  if (t === "object") {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const k of keys) {
      const val = obj[k];
      if (val !== undefined) {
        parts.push(`${JSON.stringify(k)}:${canonicalizeValue(val)}`);
      }
    }
    return `{${parts.join(",")}}`;
  }
  return "";
}

/**
 * Computes a deterministic 64-bit (16 hex char) fingerprint over all canonical Metis ruleset tables.
 * Embedded in v3 save snapshots and replay logs to detect ruleset drift on load.
 */
export function computeRulesetHash(): string {
  const payload = canonicalizeValue({
    BUILDINGS,
    GOVERNMENTS,
    GRANARY_FOOD_INC,
    GRANARY_FOOD_INI,
    LEADERS,
    NATIONS,
    RESOURCES,
    SINGLE_MOVE,
    SPACESHIP_LIMITS,
    SPECIALISTS,
    TECHS,
    TERRAIN_TRANSFORMS,
    TERRAINS,
    TILE_EXTRAS,
    TRAITS,
    UNIT_TYPES,
    worldRules: {
      ANIMAL_SPAWN_END_TURN,
      ANIMAL_SPAWN_START_TURN,
      BARBARIAN_CAMP_MIN_CITY_DIST,
      BARBARIAN_CAMP_MIN_SPACING,
      BARBARIAN_CAMP_START_TURN,
      BARBARIAN_RANSOM_GOLD,
      BARBARIAN_TUNING,
      BASE_CITY_POLLUTION,
      CULTURE_VICTORY_LEAD_PCT,
      CULTURE_VICTORY_MIN_POINTS,
    },
  });

  // Two independent 32-bit FNV-1a lanes for a 64-bit deterministic hex fingerprint
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export const RULESET_HASH: string = computeRulesetHash();

export interface TechUnlocks {
  readonly units: readonly UnitTypeId[];
  readonly buildings: readonly BuildingId[];
  readonly governments: readonly GovernmentId[];
  readonly extras: readonly TileExtraId[];
}

const techUnlocksCache = new Map<TechId, TechUnlocks>();

/** Returns all units, buildings, governments, and tile extras unlocked directly by `techId`. */
export function getTechUnlocks(techId: TechId): TechUnlocks {
  const cached = techUnlocksCache.get(techId);
  if (cached) return cached;
  const units = (Object.keys(UNIT_TYPES) as UnitTypeId[]).filter((id) => UNIT_TYPES[id].techReq === techId);
  const buildings = (Object.keys(BUILDINGS) as BuildingId[]).filter((id) => BUILDINGS[id].techReq === techId);
  const governments = (Object.keys(GOVERNMENTS) as GovernmentId[]).filter((id) => GOVERNMENTS[id].techReq === techId);
  const extras = (Object.keys(TILE_EXTRAS) as TileExtraId[]).filter((id) => TILE_EXTRAS[id].techReq === techId);
  const result: TechUnlocks = { units, buildings, governments, extras };
  techUnlocksCache.set(techId, result);
  return result;
}
