/**
 * Shared map generation types, presets, and parameter resolvers.
 * Pure data & types with zero runtime dependencies.
 */

export type MapScriptId = "pangaea" | "lakes" | "continents" | "archipelago" | "fractal";
export type MapSizeId = "small" | "medium" | "large" | "huge";
export type WorldShapeId = "cylindrical" | "flat" | "hex_wrap" | "hex_ice_wall";
export type WorldAgeId = "young" | "normal" | "old";
export type TemperatureId = "cold" | "temperate" | "hot";
export type RainfallId = "arid" | "normal" | "wet";
export type SeaLevelId = "low" | "normal" | "high";
export type ResourceDensityId = "sparse" | "standard" | "abundant";
export type StartBalanceId = "standard" | "balanced" | "legendary";

export interface MapGenParams {
  readonly script: MapScriptId;
  readonly worldShape: WorldShapeId;
  readonly worldAge: WorldAgeId;
  readonly temperature: TemperatureId;
  readonly rainfall: RainfallId;
  readonly seaLevel: SeaLevelId;
  readonly resources: ResourceDensityId;
  readonly startBalance: StartBalanceId;
}

export const DEFAULT_MAPGEN_PARAMS: MapGenParams = {
  script: "pangaea",
  worldShape: "cylindrical",
  worldAge: "normal",
  temperature: "temperate",
  rainfall: "normal",
  seaLevel: "normal",
  resources: "standard",
  startBalance: "balanced",
};

export interface WorldShapeMeta {
  readonly id: WorldShapeId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const WORLD_SHAPE_META: Record<WorldShapeId, WorldShapeMeta> = {
  cylindrical: {
    id: "cylindrical",
    label: "Cylindrical",
    shortLabel: "Cylindrical",
    description: "Classic East-West wrapping globe with polar caps at north and south.",
  },
  flat: {
    id: "flat",
    label: "Flat",
    shortLabel: "Flat",
    description: "Bounded rectangular world with hard edges on all four sides.",
  },
  hex_wrap: {
    id: "hex_wrap",
    label: "Hex (All-Wrap)",
    shortLabel: "Hex Wrap",
    description: "Regular hexagonal world wrapping seamlessly in all 6 directions.",
  },
  hex_ice_wall: {
    id: "hex_ice_wall",
    label: "Hex (Ice Wall)",
    shortLabel: "Hex Ice Wall",
    description: "Hexagonal world ringed by an impassable polar ice wall with radial climate.",
  },
};

export const WORLD_SHAPE_IDS: readonly WorldShapeId[] = [
  "cylindrical",
  "flat",
  "hex_wrap",
  "hex_ice_wall",
];

export function isWorldShapeId(v: unknown): v is WorldShapeId {
  return typeof v === "string" && (WORLD_SHAPE_IDS as readonly string[]).includes(v);
}

export interface MapSizePreset {
  readonly id: MapSizeId;
  readonly label: string;
  readonly shortLabel: string;
  /** Always even to support flat-top odd-q cylindrical X-wrap cleanly. */
  readonly width: number;
  readonly height: number;
  /** Radius R for hexagonal world shapes (bounding grid is (2R+1)x(2R+1), 3R^2+3R+1 hexes). */
  readonly hexRadius: number;
  readonly recommendedPlayers: number;
}

export const MAP_SIZE_PRESETS: Record<MapSizeId, MapSizePreset> = {
  small: {
    id: "small",
    label: "Small (32x22)",
    shortLabel: "Small",
    width: 32,
    height: 22,
    hexRadius: 14,
    recommendedPlayers: 4,
  },
  medium: {
    id: "medium",
    label: "Medium (48x32)",
    shortLabel: "Medium",
    width: 48,
    height: 32,
    hexRadius: 21,
    recommendedPlayers: 6,
  },
  large: {
    id: "large",
    label: "Large (64x42)",
    shortLabel: "Large",
    width: 64,
    height: 42,
    hexRadius: 28,
    recommendedPlayers: 8,
  },
  huge: {
    id: "huge",
    label: "Huge (80x52)",
    shortLabel: "Huge",
    width: 80,
    height: 52,
    hexRadius: 35,
    recommendedPlayers: 8,
  },
};

export function getMapDimensionsForShape(
  sizeId: MapSizeId,
  shape: WorldShapeId,
): {
  readonly width: number;
  readonly height: number;
  readonly wrapX: boolean;
  readonly wrapY: boolean;
  readonly hexRadius?: number;
  readonly hexWrap?: boolean;
} {
  const preset = MAP_SIZE_PRESETS[sizeId];
  if (shape === "hex_wrap" || shape === "hex_ice_wall") {
    const side = preset.hexRadius * 2 + 1;
    return {
      width: side,
      height: side,
      wrapX: false,
      wrapY: false,
      hexRadius: preset.hexRadius,
      hexWrap: shape === "hex_wrap",
    };
  }
  return {
    width: preset.width,
    height: preset.height,
    wrapX: shape === "cylindrical",
    wrapY: false,
  };
}

export interface MapScriptMeta {
  readonly id: MapScriptId;
  readonly name: string;
  readonly description: string;
  readonly defaultWrapX: boolean;
  readonly defaultWrapY: boolean;
}

export const MAP_SCRIPT_META: Record<MapScriptId, MapScriptMeta> = {
  pangaea: {
    id: "pangaea",
    name: "Pangaea",
    description: "One cohesive supercontinent with bays, mountain spines, and outer ocean.",
    defaultWrapX: true,
    defaultWrapY: false,
  },
  lakes: {
    id: "lakes",
    name: "Lakes",
    description: "Wall-to-wall land dotted with freshwater lakes, inland seas, and river basins.",
    defaultWrapX: true,
    defaultWrapY: false,
  },
  continents: {
    id: "continents",
    name: "Continents",
    description: "Two to three major continents separated by navigable oceans for mid-game naval contests.",
    defaultWrapX: true,
    defaultWrapY: false,
  },
  archipelago: {
    id: "archipelago",
    name: "Archipelago",
    description: "Scattered island chains and coastal archipelagos where Seafaring and naval fleets shine.",
    defaultWrapX: true,
    defaultWrapY: false,
  },
  fractal: {
    id: "fractal",
    name: "Fractal",
    description: "Organic, unpredictable landmasses shaped by tectonic noise with varied seas and straits.",
    defaultWrapX: true,
    defaultWrapY: false,
  },
};

export const MAP_SCRIPT_IDS: readonly MapScriptId[] = [
  "pangaea",
  "lakes",
  "continents",
  "archipelago",
  "fractal",
];

export function isMapScriptId(v: unknown): v is MapScriptId {
  return typeof v === "string" && (MAP_SCRIPT_IDS as readonly string[]).includes(v);
}

export function resolveMapScriptId(v: unknown): MapScriptId {
  return isMapScriptId(v) ? v : DEFAULT_MAPGEN_PARAMS.script;
}
export const MAP_SIZE_IDS: readonly MapSizeId[] = ["small", "medium", "large", "huge"];
export const WORLD_AGE_IDS: readonly WorldAgeId[] = ["young", "normal", "old"];
export const TEMPERATURE_IDS: readonly TemperatureId[] = ["cold", "temperate", "hot"];
export const RAINFALL_IDS: readonly RainfallId[] = ["arid", "normal", "wet"];
export const SEA_LEVEL_IDS: readonly SeaLevelId[] = ["low", "normal", "high"];
export const RESOURCE_DENSITY_IDS: readonly ResourceDensityId[] = ["sparse", "standard", "abundant"];
export const START_BALANCE_IDS: readonly StartBalanceId[] = ["standard", "balanced", "legendary"];

export function resolveMapGenParams(partial?: Partial<MapGenParams>): MapGenParams {
  if (!partial) return { ...DEFAULT_MAPGEN_PARAMS };
  return {
    script: partial.script ?? DEFAULT_MAPGEN_PARAMS.script,
    worldShape: isWorldShapeId(partial.worldShape) ? partial.worldShape : DEFAULT_MAPGEN_PARAMS.worldShape,
    worldAge: partial.worldAge ?? DEFAULT_MAPGEN_PARAMS.worldAge,
    temperature: partial.temperature ?? DEFAULT_MAPGEN_PARAMS.temperature,
    rainfall: partial.rainfall ?? DEFAULT_MAPGEN_PARAMS.rainfall,
    seaLevel: partial.seaLevel ?? DEFAULT_MAPGEN_PARAMS.seaLevel,
    resources: partial.resources ?? DEFAULT_MAPGEN_PARAMS.resources,
    startBalance: partial.startBalance ?? DEFAULT_MAPGEN_PARAMS.startBalance,
  };
}
