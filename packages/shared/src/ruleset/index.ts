export * from "./terrains";
export * from "./units";
export * from "./buildings";
export * from "./city-growth";
export * from "./techs";
export * from "./governments";
export * from "./nations";
export * from "./dialogue";
export * from "./difficulty";
export * from "./world-rules";
export * from "./lore";

import { BUILDINGS, type BuildingId } from "./buildings";
import { GOVERNMENTS, type GovernmentId } from "./governments";
import type { TechId } from "./techs";
import { TILE_EXTRAS, type TileExtraId } from "./terrains";
import { UNIT_TYPES, type UnitTypeId } from "./units";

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
