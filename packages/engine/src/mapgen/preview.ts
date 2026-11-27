import { resolveMapGenParams, SeededRng, type HexCoord, type MapTopology } from "@arete/shared";
import { resolveTopologyFromConfig, type GameConfig } from "../state";
import { analyzeMapTiles, type MapAuditReport } from "./inspect";
import {
  generateMap,
  scoreStartLocation,
  WORLDGEN_TERRAIN_ORDER,
  type WorldGenStageSnapshot,
  type WorldGenTrace,
} from "./pipeline";

export { WORLDGEN_TERRAIN_ORDER };
export type { WorldGenStageId, WorldGenStageSnapshot, WorldGenTrace } from "./pipeline";

export interface WorldPreviewStart extends HexCoord {
  readonly score: number;
}

/**
 * Plain-data world snapshot for the World Generator screen. Deliberately contains no
 * `GameState`, so UI packages can consume it without breaking fog-of-war boundaries.
 */
export interface WorldPreview {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly wrapX: boolean;
  readonly hexRadius?: number;
  readonly hexWrap?: boolean;
  /** Final terrain per tile as an index into `WORLDGEN_TERRAIN_ORDER`. */
  readonly terrain: Uint8Array;
  readonly riverMask: Uint8Array;
  readonly resourceMask: Uint8Array;
  readonly starts: readonly WorldPreviewStart[];
  /** Ordered stage snapshots from the accepted generation attempt. */
  readonly stages: readonly WorldGenStageSnapshot[];
  readonly attempts: number;
  readonly report: MapAuditReport;
}

class RecordingTrace implements WorldGenTrace {
  private readonly byAttempt = new Map<number, WorldGenStageSnapshot[]>();
  private current: WorldGenStageSnapshot[] = [];
  private selected = 1;

  beginAttempt(attempt: number): void {
    this.current = [];
    this.byAttempt.set(attempt, this.current);
  }

  stage(snapshot: WorldGenStageSnapshot): void {
    this.current.push(snapshot);
  }

  selectAttempt(attempt: number): void {
    this.selected = attempt;
  }

  get stages(): WorldGenStageSnapshot[] {
    return this.byAttempt.get(this.selected) ?? [];
  }
}

/**
 * Generates a world exactly as `createGameState` would for the same config and player
 * count (same RNG stream, same pipeline), recording a snapshot after every stage.
 */
export function generateWorldPreview(config: GameConfig, playerCount: number): WorldPreview {
  const rng = new SeededRng(config.seed);
  const topology: MapTopology = resolveTopologyFromConfig(config);
  const trace = new RecordingTrace();
  const result = generateMap(config, topology, playerCount, rng, trace);

  const params = resolveMapGenParams(config.mapGen);
  const minStartLand = params.script === "archipelago" ? 6 : 10;
  const starts: WorldPreviewStart[] = result.startPositions.map((c) => ({
    col: c.col,
    row: c.row,
    score: scoreStartLocation(c, result.tiles, topology, minStartLand),
  }));

  const stages = trace.stages;
  const finalStage = stages[stages.length - 1];
  const terrain = finalStage?.terrain ?? new Uint8Array(result.tiles.length);
  const riverMask = finalStage?.riverMask ?? new Uint8Array(result.tiles.length);
  const resourceMask = finalStage?.resourceMask ?? new Uint8Array(result.tiles.length);

  return {
    seed: config.seed,
    width: topology.width,
    height: topology.height,
    wrapX: topology.wrapX,
    ...(topology.hexRadius ? { hexRadius: topology.hexRadius } : {}),
    ...(topology.hexWrap !== undefined ? { hexWrap: topology.hexWrap } : {}),
    terrain,
    riverMask,
    resourceMask,
    starts,
    stages,
    attempts: result.attempts ?? 1,
    report: analyzeMapTiles(result.tiles, topology, config, result.startPositions),
  };
}
