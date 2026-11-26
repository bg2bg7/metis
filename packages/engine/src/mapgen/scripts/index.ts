import type { MapGenParams, MapScriptId, MapTopology, SeededRng } from "@arete/shared";
import { pangaeaScript } from "./pangaea";
import { lakesScript } from "./lakes";
import { continentsScript } from "./continents";
import { archipelagoScript } from "./archipelago";
import { fractalScript } from "./fractal";

export interface MapScriptContext {
  readonly topology: MapTopology;
  readonly params: MapGenParams;
  readonly rng: SeededRng;
}

export interface ElevationFieldResult {
  /** Continuous elevation per tile (row-major), roughly [0, 1]. Values >= seaLevel are land. */
  readonly elevation: Float64Array;
  /** Tectonic ridge intensity per tile in [0, 1], used for mountain spines & hills. */
  readonly ridge: Float64Array;
  /** Threshold below which tiles are water. */
  readonly seaLevel: number;
  /**
   * True when large/outer water bodies should be classified as saltwater ocean/deep_ocean
   * (Pangaea). False when water is primarily freshwater lakes/inland seas (Lakes).
   */
  readonly allowOuterOcean: boolean;
}

export interface MapScript {
  readonly id: MapScriptId;
  readonly name: string;
  readonly description: string;
  generateElevation(ctx: MapScriptContext): ElevationFieldResult;
}

export const MAP_SCRIPTS: Record<MapScriptId, MapScript> = {
  pangaea: pangaeaScript,
  lakes: lakesScript,
  continents: continentsScript,
  archipelago: archipelagoScript,
  fractal: fractalScript,
};

export function getMapScript(id: MapScriptId): MapScript {
  return MAP_SCRIPTS[id];
}
