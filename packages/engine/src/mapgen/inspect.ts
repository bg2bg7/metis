import {
  hexToIndex,
  resolveMapGenParams,
  TERRAINS,
  type HexCoord,
  type MapGenParams,
  type MapTopology,
  type TerrainId,
} from "@metis/shared";
import type { GameConfig, GameState, TileState } from "../state";
import { scoreStartLocation } from "./pipeline";

export interface MapAuditReport {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly params: MapGenParams;
  readonly totalTiles: number;
  readonly landPct: number;
  readonly oceanPct: number;
  readonly deepOceanPct: number;
  readonly lakePct: number;
  readonly riverTiles: number;
  readonly resourceCount: number;
  readonly continentCount: number;
  readonly largestContinentSharePct: number;
  readonly terrainCounts: Record<TerrainId, number>;
  readonly startScores: readonly number[];
  readonly startScoreMin: number;
  readonly startScoreMax: number;
  readonly startScoreMean: number;
  readonly startScoreSpread: number;
}

export function analyzeMap(state: GameState): MapAuditReport {
  // Derive each player's start coordinate from their first spawned unit
  const startCoords: HexCoord[] = [];
  for (const pid of state.playerOrder) {
    const u = [...state.units.values()].find((unit) => unit.ownerId === pid);
    if (u) startCoords.push({ col: u.col, row: u.row });
  }
  return analyzeMapTiles(state.tiles, state.topology, state.config, startCoords);
}

export function analyzeMapTiles(
  tiles: readonly TileState[],
  topology: MapTopology,
  config: Pick<GameConfig, "seed" | "mapGen">,
  startCoords: readonly HexCoord[],
): MapAuditReport {
  const totalTiles = tiles.length;
  const params = resolveMapGenParams(config.mapGen);

  const terrainCounts: Record<TerrainId, number> = {
    inaccessible: 0,
    ocean: 0,
    deep_ocean: 0,
    lake: 0,
    grassland: 0,
    plains: 0,
    desert: 0,
    hills: 0,
    mountains: 0,
    forest: 0,
    jungle: 0,
    swamp: 0,
    tundra: 0,
    glacier: 0,
  };

  let landTiles = 0;
  let riverTiles = 0;
  let resourceCount = 0;
  const continentSizes = new Map<number, number>();

  for (const t of tiles) {
    terrainCounts[t.terrain]++;
    if (!TERRAINS[t.terrain].isWater) {
      landTiles++;
      if (t.continentId > 0) {
        continentSizes.set(t.continentId, (continentSizes.get(t.continentId) ?? 0) + 1);
      }
    }
    if (t.extras.has("river")) riverTiles++;
    if (t.resource) resourceCount++;
  }

  let largestContinent = 0;
  for (const sz of continentSizes.values()) {
    if (sz > largestContinent) largestContinent = sz;
  }

  const minStartLand = params.script === "archipelago" ? 6 : 10;
  const startScores = startCoords.map((c) => scoreStartLocation(c, tiles, topology, minStartLand));
  const startScoreMin = startScores.length > 0 ? Math.min(...startScores) : 0;
  const startScoreMax = startScores.length > 0 ? Math.max(...startScores) : 0;
  const startScoreMean =
    startScores.length > 0
      ? Math.round((startScores.reduce((a, b) => a + b, 0) / startScores.length) * 10) / 10
      : 0;

  return {
    seed: config.seed,
    width: topology.width,
    height: topology.height,
    params,
    totalTiles,
    landPct: Math.round((landTiles / totalTiles) * 1000) / 10,
    oceanPct: Math.round((terrainCounts.ocean / totalTiles) * 1000) / 10,
    deepOceanPct: Math.round((terrainCounts.deep_ocean / totalTiles) * 1000) / 10,
    lakePct: Math.round((terrainCounts.lake / totalTiles) * 1000) / 10,
    riverTiles,
    resourceCount,
    continentCount: continentSizes.size,
    largestContinentSharePct:
      landTiles > 0 ? Math.round((largestContinent / landTiles) * 1000) / 10 : 0,
    terrainCounts,
    startScores,
    startScoreMin,
    startScoreMax,
    startScoreMean,
    startScoreSpread: startScoreMax - startScoreMin,
  };
}

const TERRAIN_GLYPH: Record<TerrainId, { char: string; ansi: string; rgb: [number, number, number] }> = {
  inaccessible: { char: "X", ansi: "\x1b[90m", rgb: [30, 30, 35] },
  deep_ocean: { char: "~", ansi: "\x1b[34m", rgb: [18, 48, 108] },
  ocean: { char: ".", ansi: "\x1b[94m", rgb: [36, 92, 168] },
  lake: { char: "=", ansi: "\x1b[96m", rgb: [68, 168, 214] },
  grassland: { char: ",", ansi: "\x1b[92m", rgb: [108, 180, 74] },
  plains: { char: ":", ansi: "\x1b[33m", rgb: [176, 174, 86] },
  desert: { char: "_", ansi: "\x1b[93m", rgb: [224, 200, 120] },
  hills: { char: "n", ansi: "\x1b[33m", rgb: [152, 126, 78] },
  mountains: { char: "^", ansi: "\x1b[37m", rgb: [148, 146, 152] },
  forest: { char: "T", ansi: "\x1b[32m", rgb: [44, 114, 52] },
  jungle: { char: "J", ansi: "\x1b[32m", rgb: [26, 98, 62] },
  swamp: { char: "%", ansi: "\x1b[36m", rgb: [78, 116, 98] },
  tundra: { char: "-", ansi: "\x1b[37m", rgb: [152, 166, 164] },
  glacier: { char: "*", ansi: "\x1b[97m", rgb: [228, 238, 248] },
};

const ANSI_RESET = "\x1b[0m";

export function renderMapAscii(
  state: GameState,
  options: { readonly color?: boolean } = {},
): string {
  const color = options.color ?? true;
  const { width, height } = state.topology;

  const startAt = new Map<number, number>();
  for (let i = 0; i < state.playerOrder.length; i++) {
    const pid = state.playerOrder[i]!;
    const u = [...state.units.values()].find((unit) => unit.ownerId === pid);
    if (u) startAt.set(hexToIndex(u, state.topology), i + 1);
  }

  const lines: string[] = [];
  for (let row = 0; row < height; row++) {
    let line = "";
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const startNum = startAt.get(idx);
      if (startNum !== undefined) {
        line += color ? `\x1b[1;91m${startNum}${ANSI_RESET}` : String(startNum);
        continue;
      }
      const tile = state.tiles[idx]!;
      const info = TERRAIN_GLYPH[tile.terrain];
      if (tile.extras.has("river")) {
        line += color ? `\x1b[1;36m/${ANSI_RESET}` : "/";
      } else {
        line += color ? `${info.ansi}${info.char}${ANSI_RESET}` : info.char;
      }
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/**
 * Exports a zero-dependency ASCII PPM (P3) image of the map for visual inspection.
 */
export function exportMapPpm(state: GameState, scale = 8): string {
  const { width, height } = state.topology;
  const pxW = width * scale;
  const pxH = height * scale;

  const startSet = new Set<number>();
  for (const pid of state.playerOrder) {
    const u = [...state.units.values()].find((unit) => unit.ownerId === pid);
    if (u) startSet.add(hexToIndex(u, state.topology));
  }

  const rows: string[] = [`P3`, `${pxW} ${pxH}`, `255`];
  for (let row = 0; row < height; row++) {
    for (let sy = 0; sy < scale; sy++) {
      const lineParts: string[] = [];
      for (let col = 0; col < width; col++) {
        const idx = row * width + col;
        const tile = state.tiles[idx]!;
        let [r, g, b] = TERRAIN_GLYPH[tile.terrain].rgb;
        if (tile.extras.has("river")) {
          r = Math.round(r * 0.4 + 45 * 0.6);
          g = Math.round(g * 0.4 + 165 * 0.6);
          b = Math.round(b * 0.4 + 235 * 0.6);
        }
        if (startSet.has(idx) && sy >= 1 && sy < scale - 1) {
          r = 240;
          g = 52;
          b = 52;
        }
        const pixel = `${r} ${g} ${b}`;
        for (let sx = 0; sx < scale; sx++) {
          lineParts.push(pixel);
        }
      }
      rows.push(lineParts.join(" "));
    }
  }
  return rows.join("\n") + "\n";
}
