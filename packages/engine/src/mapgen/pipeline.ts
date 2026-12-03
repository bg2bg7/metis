import {
  centeredAxialToOffset,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  hexToPolar,
  hexWorldTileCount,
  isInsideHexWorld,
  type MapGenParams,
  type MapTopology,
  MIN_CITY_DISTANCE,
  offsetToCenteredAxial,
  RESOURCES,
  type ResourceId,
  resolveMapGenParams,
  SeededRng,
  TERRAINS,
  type TerrainId,
  wrapCoord,
} from "@metis/shared";
import type { GameConfig, TileState } from "../state";
import { GradientNoise3D } from "./noise";
import { getMapScript } from "./scripts/index";

export interface GeneratedMapResult {
  readonly tiles: TileState[];
  readonly startPositions: HexCoord[];
  readonly params: MapGenParams;
  /** Number of generation attempts used (1 = accepted first try). Set by `generateMap`. */
  readonly attempts?: number;
}

export type WorldGenStageId =
  | "elevation"
  | "land_sea"
  | "temperature"
  | "moisture"
  | "biomes"
  | "sculpting"
  | "water_bodies"
  | "rivers"
  | "resources"
  | "starts";

/** Read-only snapshot of the world after one pipeline stage (used by the World Generator screen). */
export interface WorldGenStageSnapshot {
  readonly id: WorldGenStageId;
  readonly label: string;
  /** Per-tile terrain as an index into `WORLDGEN_TERRAIN_ORDER`. */
  readonly terrain?: Uint8Array;
  /** Normalized 0..255 heat layer (elevation / temperature / moisture). */
  readonly heat?: Uint8Array;
  readonly riverMask?: Uint8Array;
  readonly resourceMask?: Uint8Array;
  readonly starts?: readonly HexCoord[];
}

/**
 * Optional observer for the generation pipeline. Purely passive: implementations must not
 * mutate generation inputs, and the pipeline never consumes RNG on behalf of a trace.
 */
export interface WorldGenTrace {
  beginAttempt(attempt: number): void;
  stage(snapshot: WorldGenStageSnapshot): void;
  selectAttempt(attempt: number): void;
}

export const WORLDGEN_TERRAIN_ORDER: readonly TerrainId[] = Object.keys(TERRAINS) as TerrainId[];
const TERRAIN_INDEX = new Map<TerrainId, number>(WORLDGEN_TERRAIN_ORDER.map((t, i) => [t, i]));

function encodeTerrain(tiles: readonly TileState[]): Uint8Array {
  const out = new Uint8Array(tiles.length);
  for (let i = 0; i < tiles.length; i++) out[i] = TERRAIN_INDEX.get(tiles[i]!.terrain) ?? 0;
  return out;
}

function encodeExtraMask(tiles: readonly TileState[], extra: "river"): Uint8Array {
  const out = new Uint8Array(tiles.length);
  for (let i = 0; i < tiles.length; i++) out[i] = tiles[i]!.extras.has(extra) ? 1 : 0;
  return out;
}

function encodeResourceMask(tiles: readonly TileState[]): Uint8Array {
  const out = new Uint8Array(tiles.length);
  for (let i = 0; i < tiles.length; i++) out[i] = tiles[i]!.resource ? 1 : 0;
  return out;
}

function normalizeHeat(values: ArrayLike<number>, lo?: number, hi?: number): Uint8Array {
  let min = lo ?? Number.POSITIVE_INFINITY;
  let max = hi ?? Number.NEGATIVE_INFINITY;
  if (lo === undefined || hi === undefined) {
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (lo === undefined && v < min) min = v;
      if (hi === undefined && v > max) max = v;
    }
  }
  const span = Math.max(1e-9, max - min);
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(((values[i]! - min) / span) * 255)));
  }
  return out;
}

/**
 * Modern 4-Stage Deterministic Map Generation Pipeline with Terrain Sculpting
 * & Deterministic Rejection Filtering:
 * 1. Domain-warped elevation & tectonic ridged mountain spines (via pluggable MapScript)
 * 2. Latitude temperature + prevailing-wind rain-shadow moisture simulation -> coherent biomes
 * 2.5. Terrain sculpting: cap forest/jungle blobs, break huge open plains, guarantee mountain ranges
 * 3. Connected-component freshwater lake / ocean classification + true downhill river carving
 * 4. Anti-clumping resource placement + region-balanced start selection & start baseline guarantees
 */
export function generateMap(
  config: GameConfig,
  topology: MapTopology,
  playerCount: number,
  rng: SeededRng,
  trace?: WorldGenTrace,
): GeneratedMapResult {
  const params = resolveMapGenParams(config.mapGen);
  // Consume a single deterministic base seed from caller's RNG so rejection retries
  // never perturb downstream RNG state or break determinism.
  const baseSeed = rng.nextInt(1, 0x7fffffff);
  const maxAttempts = 6;

  let bestResult: GeneratedMapResult | null = null;
  let bestViability = -Infinity;
  let bestAttempt = 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const attemptSeed = attempt === 0 ? baseSeed : (baseSeed ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0 || 1;
    const attemptRng = new SeededRng(attemptSeed);
    trace?.beginAttempt(attempt + 1);
    const result = generateMapOnce(params, topology, playerCount, attemptRng, trace);
    const { viable, score } = evaluateMapViability(result.tiles, result.startPositions, topology);
    if (viable) {
      trace?.selectAttempt(attempt + 1);
      return { ...result, attempts: attempt + 1 };
    }
    if (score > bestViability) {
      bestViability = score;
      bestResult = result;
      bestAttempt = attempt + 1;
    }
  }

  trace?.selectAttempt(bestAttempt);
  return { ...bestResult!, attempts: maxAttempts };
}

function generateMapOnce(
  params: MapGenParams,
  topology: MapTopology,
  playerCount: number,
  rng: SeededRng,
  trace?: WorldGenTrace,
): GeneratedMapResult {
  const { width, height, hexRadius, hexWrap } = topology;
  const count = width * height;

  // =========================================================================
  // STAGE 1: Script Elevation & Tectonic Mountain Spines
  // =========================================================================
  const script = getMapScript(params.script);
  const elevResult = script.generateElevation({ topology, params, rng });
  const { elevation, ridge, seaLevel, allowOuterOcean } = elevResult;
  trace?.stage({ id: "elevation", label: "Elevation", heat: normalizeHeat(elevation) });

  const isLand = new Uint8Array(count);
  const landHeight = new Float64Array(count);
  const relief = new Float64Array(count);
  const isHexIceWall = !hexWrap;
  const outsideHex = new Uint8Array(count);
  const iceWallMask = new Uint8Array(count);
  const iceWallNoise = isHexIceWall ? new GradientNoise3D(rng) : null;

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const c = { col, row };
      if (!isInsideHexWorld(c, topology)) {
        outsideHex[idx] = 1;
        continue;
      }
      if (isHexIceWall && iceWallNoise) {
        const dist = hexToPolar(c, topology).hexDist;
        if (dist >= hexRadius) {
          iceWallMask[idx] = 1;
        } else if (dist === hexRadius - 1) {
          const n = iceWallNoise.fbmHex(c, topology, 6.0, 2, 2.0, 0.5, 9.1);
          if (n > 0.62) iceWallMask[idx] = 1;
        }
      }
    }
  }

  // Measure actual land elevation & ridge dynamic range so every script (including Lakes)
  // utilizes the full [0, 1] relief range for hills and mountains instead of compressing them.
  let maxLandElev = seaLevel + 1e-4;
  let minLandRidge = Number.POSITIVE_INFINITY;
  let maxLandRidge = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    if (outsideHex[i] || iceWallMask[i]) continue;
    if (elevation[i]! >= seaLevel) {
      isLand[i] = 1;
      if (elevation[i]! > maxLandElev) maxLandElev = elevation[i]!;
      const r = ridge[i]!;
      if (r < minLandRidge) minLandRidge = r;
      if (r > maxLandRidge) maxLandRidge = r;
    }
  }
  const elevSpan = Math.max(1e-4, maxLandElev - seaLevel);
  const ridgeSpan = Math.max(1e-4, maxLandRidge - minLandRidge);

  for (let i = 0; i < count; i++) {
    if (isLand[i]) {
      const h = Math.max(0, Math.min(1, (elevation[i]! - seaLevel) / elevSpan));
      const rNorm = Number.isFinite(minLandRidge)
        ? Math.max(0, Math.min(1, (ridge[i]! - minLandRidge) / ridgeSpan))
        : ridge[i]!;
      landHeight[i] = h;
      relief[i] = Math.max(0, Math.min(1, h * 0.45 + rNorm * 0.55));
    }
  }

  // World Age sets exact land-relief quantiles so hills (~13-16%) and mountains (~4-6%)
  // stay balanced and consistent across every MapScript regardless of elevation curve.
  const landReliefs: number[] = [];
  for (let i = 0; i < count; i++) {
    if (isLand[i]) landReliefs.push(relief[i]!);
  }
  landReliefs.sort((a, b) => a - b);
  const quantile = (q: number): number => {
    if (landReliefs.length === 0) return 0.75;
    const idx = Math.max(0, Math.min(landReliefs.length - 1, Math.floor(landReliefs.length * q)));
    return landReliefs[idx]!;
  };
  // World Age quantiles: slightly richer rolling hills (~14.5% on Normal) for viable Ring-1 production
  const mtnQuantile = params.worldAge === "young" ? 0.955 : params.worldAge === "old" ? 0.985 : 0.975;
  const hillQuantile = params.worldAge === "young" ? 0.8 : params.worldAge === "old" ? 0.905 : 0.855;
  const mountainThresh = quantile(mtnQuantile);
  const hillThresh = quantile(hillQuantile);
  if (trace) {
    const ls = new Uint8Array(count);
    const landIdx = TERRAIN_INDEX.get("plains") ?? 0;
    const seaIdx = TERRAIN_INDEX.get("ocean") ?? 0;
    const voidIdx = TERRAIN_INDEX.get("inaccessible") ?? 0;
    for (let i = 0; i < count; i++) {
      ls[i] = outsideHex[i] || iceWallMask[i] ? voidIdx : isLand[i] ? landIdx : seaIdx;
    }
    trace.stage({ id: "land_sea", label: "Land / Sea", terrain: ls });
  }

  // =========================================================================
  // STAGE 2: Climate & Prevailing-Wind Rain-Shadow Biome Simulation
  // =========================================================================
  const tempNoise = new GradientNoise3D(rng);
  const moistNoise = new GradientNoise3D(rng);

  const tempShift = params.temperature === "cold" ? -0.14 : params.temperature === "hot" ? 0.14 : 0;
  // Rainfall shifted so previous Wet (+0.15) is now the Normal baseline
  const rainShift = params.rainfall === "arid" ? 0.0 : params.rainfall === "wet" ? 0.28 : 0.15;

  const temperature = new Float64Array(count);
  const latField = new Float64Array(count);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      if (outsideHex[idx] || iceWallMask[idx]) continue;
      const c = { col, row };
      let lat: number;
      let baseTemp: number;
      if (isHexIceWall) {
        lat = hexToPolar(c, topology).normRadius;
        baseTemp = 1 - lat ** 1.45;
      } else {
        // Seamless 6-way hex-periodic climate across all 6 wrapping directions (no polar seam)
        lat = 0.35;
        const macroClimate = tempNoise.fbmHex(c, topology, 2.0, 3, 2.0, 0.5, 6.7);
        baseTemp = 0.28 + macroClimate * 0.62;
      }
      latField[idx] = lat;
      const n = (tempNoise.fbmHex(c, topology, 4.0, 3, 2.0, 0.5, 1.9) - 0.5) * 0.16;
      const lapse = isLand[idx] ? relief[idx]! * 0.14 : 0;
      temperature[idx] = Math.max(0, Math.min(1, baseTemp + tempShift + n - lapse));
    }
  }

  // Hex-native prevailing-wind moisture advection (upwind ray trace for exact 6-way wrap & rain shadows)
  const WIND_DIRS: readonly (readonly [number, number])[] = [
    [1, 0], // SE
    [1, -1], // NE
    [0, -1], // N
    [-1, 0], // NW
    [-1, 1], // SW
    [0, 1], // S
  ];
  const globalWindIdx = rng.nextInt(0, WIND_DIRS.length - 1);
  const advectedMoisture = new Float64Array(count);
  const upwindChain = new Int32Array(9);

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      if (outsideHex[idx] || iceWallMask[idx]) continue;
      if (!isLand[idx]) {
        advectedMoisture[idx] = 1.0;
        continue;
      }

      const c = { col, row };
      const lat = latField[idx]!;
      const dirIdx = isHexIceWall ? (lat >= 0.3 && lat < 0.72 ? 0 : 3) : globalWindIdx;
      const [dq, dr] = WIND_DIRS[dirIdx]!;
      const ca = offsetToCenteredAxial(c, hexRadius);

      // Trace up to 8 steps upwind (opposite to wind vector)
      let chainLen = 0;
      upwindChain[chainLen++] = idx;
      for (let step = 1; step <= 8; step++) {
        const upOff = centeredAxialToOffset({ q: ca.q - dq * step, r: ca.r - dr * step }, hexRadius);
        const wrapped = wrapCoord(upOff, topology);
        if (!wrapped) break;
        const wi = hexToIndex(wrapped, topology);
        if (outsideHex[wi] || iceWallMask[wi]) break;
        upwindChain[chainLen++] = wi;
      }

      // March downwind from furthest upwind cell back to `idx`
      let carry = 0.65;
      let deposit = carry;
      for (let k = chainLen - 1; k >= 0; k--) {
        const ci = upwindChain[k]!;
        if (!isLand[ci]) {
          carry = Math.min(1.0, carry + (allowOuterOcean ? 0.42 : 0.34));
          deposit = 1.0;
        } else {
          const r = relief[ci]!;
          deposit = carry;
          if (r >= mountainThresh) {
            deposit = Math.min(1.0, carry * 1.25);
            carry *= 0.36;
          } else if (r >= hillThresh) {
            deposit = Math.min(1.0, carry * 1.08);
            carry *= 0.72;
          } else {
            carry = allowOuterOcean ? carry * 0.89 + 0.03 : carry * 0.93 + 0.045;
          }
        }
      }
      advectedMoisture[idx] = Math.max(0, Math.min(1, deposit));
    }
  }

  // Blend advected moisture with smooth regional hex-native moisture noise
  const moisture = new Float64Array(count);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      if (outsideHex[idx] || iceWallMask[idx]) continue;
      const n = moistNoise.domainWarpedFbmHex({ col, row }, topology, 4.0, 0.06, 3, 5.1);
      moisture[idx] = Math.max(0, Math.min(1, advectedMoisture[idx]! * 0.52 + n * 0.48 + rainShift));
    }
  }

  trace?.stage({ id: "temperature", label: "Temperature", heat: normalizeHeat(temperature, 0, 1) });
  trace?.stage({ id: "moisture", label: "Moisture", heat: normalizeHeat(moisture, 0, 1) });

  // Build initial TileState array from (isLand, relief, temperature, moisture)
  const tiles: TileState[] = new Array(count);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const terrain: TerrainId =
        outsideHex[idx] || iceWallMask[idx]
          ? "inaccessible"
          : chooseBiomeTerrain(
              isLand[idx] === 1,
              landHeight[idx]!,
              relief[idx]!,
              temperature[idx]!,
              moisture[idx]!,
              latField[idx]!,
              mountainThresh,
              hillThresh,
            );
      tiles[idx] = {
        col,
        row,
        terrain,
        resource: null,
        extras: new Set(),
        ownerId: null,
        fortressOwnerId: null,
        continentId: 0,
      };
    }
  }

  trace?.stage({ id: "biomes", label: "Biomes", terrain: encodeTerrain(tiles) });

  // =========================================================================
  // STAGE 2.5: Terrain Sculpting (Forest Caps, Mountain Ranges, Open-Space Breaking)
  // =========================================================================
  sculptTerrainVariety(tiles, relief, moisture, topology, rng);
  trace?.stage({ id: "sculpting", label: "Sculpting", terrain: encodeTerrain(tiles) });

  // =========================================================================
  // STAGE 3: Water Body Classification (Lakes vs Ocean/Deep Ocean) & Downhill Rivers
  // =========================================================================
  classifyWaterBodies(tiles, topology, allowOuterOcean);
  trace?.stage({ id: "water_bodies", label: "Water Bodies", terrain: encodeTerrain(tiles) });
  carveDownhillRivers(tiles, elevation, relief, moisture, topology, params, rng);
  trace?.stage({
    id: "rivers",
    label: "Rivers",
    terrain: encodeTerrain(tiles),
    riverMask: encodeExtraMask(tiles, "river"),
  });

  // Assign deterministic connected landmass continentIds (1..N for land, 0 for water)
  assignContinentIds(tiles, topology);

  // =========================================================================
  // STAGE 4: Structured Resource Placement & Region-Balanced Start Positions
  // =========================================================================
  placeStructuredResources(tiles, topology, params, rng);
  trace?.stage({
    id: "resources",
    label: "Resources",
    terrain: encodeTerrain(tiles),
    riverMask: encodeExtraMask(tiles, "river"),
    resourceMask: encodeResourceMask(tiles),
  });
  const startPositions = selectAndBalanceStarts(tiles, topology, playerCount, params, rng);
  trace?.stage({
    id: "starts",
    label: "Start Locations",
    terrain: encodeTerrain(tiles),
    riverMask: encodeExtraMask(tiles, "river"),
    resourceMask: encodeResourceMask(tiles),
    starts: startPositions.map((c) => ({ col: c.col, row: c.row })),
  });

  return { tiles, startPositions, params };
}

function chooseBiomeTerrain(
  land: boolean,
  landH: number,
  rel: number,
  temp: number,
  moist: number,
  lat: number,
  mountainThresh: number,
  hillThresh: number,
): TerrainId {
  if (!land) {
    // Organic polar sea ice only in the very coldest pockets (keeps polar seas navigable)
    if (lat > 0.94 && temp < 0.09) {
      return "glacier";
    }
    return "ocean";
  }

  // Extreme polar cap
  if (temp < 0.16) {
    return rel >= mountainThresh + 0.04 ? "mountains" : "glacier";
  }

  // Sub-polar / boreal belt
  if (temp < 0.32) {
    if (rel >= mountainThresh) return "mountains";
    if (rel >= hillThresh + 0.04) return "hills";
    if (moist > 0.72 && temp > 0.22) return "forest";
    return "tundra";
  }

  // Tectonic relief
  if (rel >= mountainThresh) return "mountains";
  if (rel >= hillThresh) return "hills";

  // Hot equatorial / subtropical zone
  if (temp > 0.75) {
    if (moist < 0.34) return "desert";
    if (moist < 0.48) return "plains";
    if (moist > 0.84 && landH < 0.24) return "swamp";
    if (moist > 0.78) return "jungle";
    return "grassland";
  }

  // Temperate zone
  if (moist < 0.23) return "desert";
  if (moist < 0.41) return "plains";
  if (moist > 0.86 && landH < 0.22) return "swamp";
  if (moist > 0.69) return "forest";
  return "grassland";
}

const WOODED_TERRAINS: ReadonlySet<TerrainId> = new Set(["forest", "jungle"]);
const OPEN_FLAT_TERRAINS: ReadonlySet<TerrainId> = new Set(["grassland", "plains", "desert"]);

function findConnectedComponents(
  tiles: readonly TileState[],
  topology: MapTopology,
  predicate: (t: TileState) => boolean,
): number[][] {
  const visited = new Uint8Array(tiles.length);
  const components: number[][] = [];
  for (let i = 0; i < tiles.length; i++) {
    if (visited[i] || !predicate(tiles[i]!)) continue;
    const comp: number[] = [];
    const queue: number[] = [i];
    visited[i] = 1;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      comp.push(cur);
      for (const n of hexNeighbors(tiles[cur]!, topology)) {
        const ni = hexToIndex(n, topology);
        if (!visited[ni] && predicate(tiles[ni]!)) {
          visited[ni] = 1;
          queue.push(ni);
        }
      }
    }
    components.push(comp);
  }
  return components;
}

function sculptTerrainVariety(
  tiles: TileState[],
  relief: Float64Array,
  moisture: Float64Array,
  topology: MapTopology,
  rng: SeededRng,
): void {
  ensureMountainRanges(tiles, relief, topology, rng);
  breakLargeForestBlobs(tiles, topology, rng, 8);
  breakLargeOpenSpaces(tiles, moisture, topology, rng, 14);
}

function ensureMountainRanges(tiles: TileState[], relief: Float64Array, topology: MapTopology, rng: SeededRng): void {
  let landCount = 0;
  for (const t of tiles) {
    if (!TERRAINS[t.terrain].isWater && !TERRAINS[t.terrain].isImpassable) landCount++;
  }
  const minRanges = landCount >= 300 ? 3 : landCount >= 120 ? 2 : 1;
  const existingRanges = findConnectedComponents(tiles, topology, (t) => t.terrain === "mountains").filter(
    (c) => c.length >= 2,
  );
  if (existingRanges.length >= minRanges) return;

  const rangeCenters: HexCoord[] = existingRanges.map((c) => {
    const t = tiles[c[0]!]!;
    return { col: t.col, row: t.row };
  });

  // Gather candidate inland land tiles sorted by relief descending
  const candidates: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i]!;
    if (
      TERRAINS[t.terrain].isWater ||
      TERRAINS[t.terrain].isImpassable ||
      t.terrain === "glacier" ||
      t.terrain === "mountains"
    )
      continue;
    if (!topology.hexWrap && hexToPolar(t, topology).hexDist >= topology.hexRadius - 1) continue;
    const landNeighbors = hexNeighbors(t, topology).filter(
      (n) => !TERRAINS[tiles[hexToIndex(n, topology)]!.terrain].isWater,
    );
    if (landNeighbors.length < 4) continue;
    const score = relief[i]! + (t.terrain === "hills" ? 0.25 : 0) + rng.next() * 0.08;
    candidates.push({ idx: i, score });
  }
  candidates.sort((a, b) => b.score - a.score);

  const minRangeSpacing = Math.max(5, Math.floor(Math.min(topology.width, topology.height) * 0.22));
  let needed = minRanges - existingRanges.length;

  for (const cand of candidates) {
    if (needed <= 0) break;
    const seedTile = tiles[cand.idx]!;
    if (seedTile.terrain === "mountains") continue;
    if (rangeCenters.some((rc) => hexDistance(rc, seedTile, topology) < minRangeSpacing)) continue;

    // Grow a compact 2..4 tile mountain ridge along high-relief land neighbors
    const targetLen = rng.nextInt(2, 4);
    const ridgeIndices: number[] = [cand.idx];
    seedTile.terrain = "mountains";

    let curIdx = cand.idx;
    for (let step = 1; step < targetLen; step++) {
      const nextNeighbors = hexNeighbors(tiles[curIdx]!, topology)
        .map((n) => hexToIndex(n, topology))
        .filter((ni) => {
          const nt = tiles[ni]!;
          return (
            !ridgeIndices.includes(ni) &&
            !TERRAINS[nt.terrain].isWater &&
            nt.terrain !== "glacier" &&
            nt.terrain !== "mountains" &&
            (topology.hexWrap || hexToPolar(nt, topology).hexDist < topology.hexRadius - 1)
          );
        })
        .sort((a, b) => relief[b]! - relief[a]!);
      if (nextNeighbors.length === 0) break;
      const pick = nextNeighbors[0]!;
      tiles[pick]!.terrain = "mountains";
      ridgeIndices.push(pick);
      curIdx = pick;
    }

    // Add 2..3 foothills around the ridge for organic topography
    let foothills = 0;
    for (const rIdx of ridgeIndices) {
      for (const n of hexNeighbors(tiles[rIdx]!, topology)) {
        if (foothills >= 3) break;
        const nt = tiles[hexToIndex(n, topology)]!;
        if (OPEN_FLAT_TERRAINS.has(nt.terrain) && rng.chance(0.55)) {
          nt.terrain = "hills";
          foothills++;
        }
      }
    }

    rangeCenters.push({ col: seedTile.col, row: seedTile.row });
    needed--;
  }
}

function breakLargeForestBlobs(tiles: TileState[], topology: MapTopology, rng: SeededRng, maxBlob: number): void {
  for (let pass = 0; pass < 18; pass++) {
    const oversized = findConnectedComponents(tiles, topology, (t) => WOODED_TERRAINS.has(t.terrain)).filter(
      (c) => c.length > maxBlob,
    );
    if (oversized.length === 0) break;

    for (const comp of oversized) {
      const compSet = new Set<number>(comp);
      // Score tiles by how many wooded neighbors they have (cut through interior cores first)
      const ranked = comp
        .map((idx) => {
          let deg = 0;
          for (const n of hexNeighbors(tiles[idx]!, topology)) {
            if (compSet.has(hexToIndex(n, topology))) deg++;
          }
          return { idx, deg, jitter: rng.next() };
        })
        .sort((a, b) => b.deg - a.deg || b.jitter - a.jitter);

      const cuts = Math.max(1, Math.ceil((comp.length - maxBlob) * 0.35));
      let cutCount = 0;
      for (const item of ranked) {
        if (cutCount >= cuts) break;
        const tile = tiles[item.idx]!;
        if (!WOODED_TERRAINS.has(tile.terrain)) continue;
        // Carve natural clearings: mostly grassland/plains with occasional hill
        const isJungle = tile.terrain === "jungle";
        tile.terrain = rng.chance(0.08) ? "hills" : isJungle || rng.chance(0.62) ? "grassland" : "plains";
        cutCount++;
      }
    }
  }
}

function breakLargeOpenSpaces(
  tiles: TileState[],
  moisture: Float64Array,
  topology: MapTopology,
  rng: SeededRng,
  maxOpen: number,
): void {
  for (let pass = 0; pass < 8; pass++) {
    const oversized = findConnectedComponents(tiles, topology, (t) => OPEN_FLAT_TERRAINS.has(t.terrain)).filter(
      (c) => c.length > maxOpen,
    );
    if (oversized.length === 0) break;

    for (const comp of oversized) {
      const compSet = new Set<number>(comp);
      // Rank interior open tiles (most open-flat neighbors) so features appear in the middle of open plains
      const ranked = comp
        .map((idx) => {
          let openDeg = 0;
          for (const n of hexNeighbors(tiles[idx]!, topology)) {
            if (compSet.has(hexToIndex(n, topology))) openDeg++;
          }
          return { idx, openDeg, jitter: rng.next() };
        })
        .sort((a, b) => b.openDeg - a.openDeg || b.jitter - a.jitter);

      const featuresToPlace = Math.max(1, Math.min(4, Math.ceil((comp.length - maxOpen) / 10)));
      const placedCenters: HexCoord[] = [];

      for (const item of ranked) {
        if (placedCenters.length >= featuresToPlace) break;
        const center = tiles[item.idx]!;
        if (!OPEN_FLAT_TERRAINS.has(center.terrain)) continue;
        if (placedCenters.some((pc) => hexDistance(pc, center, topology) < 3)) continue;

        // Only place a small forest grove if no neighbor is already wooded (prevents merging into >10 blobs)
        const touchesWood = hexNeighbors(center, topology).some((n) =>
          WOODED_TERRAINS.has(tiles[hexToIndex(n, topology)]!.terrain),
        );
        const makeGrove = !touchesWood && center.terrain !== "desert" && moisture[item.idx]! > 0.28 && rng.chance(0.52);
        const featureTerrain: TerrainId = makeGrove ? "forest" : "hills";
        center.terrain = featureTerrain;

        // Grow by 1-2 adjacent open tiles for a small grove, or 0-1 for a compact hill knoll
        const extraCount = featureTerrain === "forest" ? rng.nextInt(1, 2) : rng.nextInt(0, 1);
        const adjOpen = hexNeighbors(center, topology)
          .map((n) => hexToIndex(n, topology))
          .filter((ni) => {
            if (!OPEN_FLAT_TERRAINS.has(tiles[ni]!.terrain)) return false;
            if (featureTerrain === "forest") {
              return !hexNeighbors(tiles[ni]!, topology).some((nn) => {
                const nni = hexToIndex(nn, topology);
                return nni !== item.idx && WOODED_TERRAINS.has(tiles[nni]!.terrain);
              });
            }
            return true;
          });
        for (let e = 0; e < Math.min(extraCount, adjOpen.length); e++) {
          tiles[adjOpen[e]!]!.terrain = featureTerrain;
        }
        placedCenters.push({ col: center.col, row: center.row });
      }
    }
  }
}

function classifyWaterBodies(tiles: TileState[], topology: MapTopology, allowOuterOcean: boolean): void {
  const count = tiles.length;
  const visited = new Uint8Array(count);

  // On Lakes, small-to-medium basins are freshwater lakes; only very large inland seas become ocean.
  // On Pangaea, enclosed water pockets <= 10 tiles are lakes; everything larger is ocean/deep_ocean.
  const maxLakeSize = allowOuterOcean ? 10 : Math.max(24, Math.floor(count * 0.045));

  for (let i = 0; i < count; i++) {
    if (visited[i] || !TERRAINS[tiles[i]!.terrain].isWater) continue;
    const comp: number[] = [];
    const queue: number[] = [i];
    visited[i] = 1;
    let touchesPolarEdge = false;

    while (queue.length > 0) {
      const cur = queue.pop()!;
      comp.push(cur);
      const t = tiles[cur]!;
      if (!topology.hexWrap && hexToPolar(t, topology).hexDist >= topology.hexRadius - 1) {
        touchesPolarEdge = true;
      }
      for (const n of hexNeighbors(t, topology)) {
        const ni = hexToIndex(n, topology);
        if (!visited[ni] && TERRAINS[tiles[ni]!.terrain].isWater) {
          visited[ni] = 1;
          queue.push(ni);
        }
      }
    }

    const isLake = !touchesPolarEdge && comp.length <= maxLakeSize;
    if (isLake) {
      for (const idx of comp) {
        tiles[idx]!.terrain = "lake";
      }
    } else {
      for (const idx of comp) {
        tiles[idx]!.terrain = "ocean";
      }
    }
  }

  // Differentiate coastal `ocean` (distance 1 from land) vs offshore `deep_ocean`
  if (allowOuterOcean) {
    const nearLand = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      if (tiles[i]!.terrain !== "ocean") continue;
      for (const n of hexNeighbors(tiles[i]!, topology)) {
        const nt = tiles[hexToIndex(n, topology)]!;
        if (!TERRAINS[nt.terrain].isWater && !TERRAINS[nt.terrain].isImpassable) {
          nearLand[i] = 1;
          break;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      if (tiles[i]!.terrain === "ocean" && !nearLand[i]) {
        tiles[i]!.terrain = "deep_ocean";
      }
    }
  }
}

function carveDownhillRivers(
  tiles: TileState[],
  elevation: Float64Array,
  relief: Float64Array,
  moisture: Float64Array,
  topology: MapTopology,
  params: MapGenParams,
  rng: SeededRng,
): void {
  const count = tiles.length;

  // Compute BFS distance to nearest water tile so rivers always have a clean drainage gradient
  const distToWater = new Int32Array(count).fill(-1);
  const q: number[] = [];
  for (let i = 0; i < count; i++) {
    if (TERRAINS[tiles[i]!.terrain].isWater) {
      distToWater[i] = 0;
      q.push(i);
    }
  }
  let head = 0;
  while (head < q.length) {
    const cur = q[head++]!;
    const d = distToWater[cur]!;
    for (const n of hexNeighbors(tiles[cur]!, topology)) {
      const ni = hexToIndex(n, topology);
      if (distToWater[ni] === -1) {
        distToWater[ni] = d + 1;
        q.push(ni);
      }
    }
  }

  // Combined hydrological potential: higher inland & higher elevation -> flows downhill to water
  const potential = new Float64Array(count);
  let maxDist = 1;
  for (let i = 0; i < count; i++) {
    if (distToWater[i]! > maxDist) maxDist = distToWater[i]!;
  }
  for (let i = 0; i < count; i++) {
    const dw = distToWater[i]! >= 0 ? distToWater[i]! / maxDist : 1;
    potential[i] = dw * 0.68 + elevation[i]! * 0.22 + relief[i]! * 0.1;
  }

  // Gather candidate highland springs (not water, not glacier, not adjacent to water)
  const springCandidates: Array<{ idx: number; score: number }> = [];
  let landCount = 0;
  for (let i = 0; i < count; i++) {
    const t = tiles[i]!;
    if (TERRAINS[t.terrain].isWater || t.terrain === "inaccessible") continue;
    landCount++;
    if (t.terrain === "glacier" || t.terrain === "mountains") continue;
    if (distToWater[i]! < 2) continue;

    // Prefer hills or mountain-adjacent moist highlands
    let adjMountain = false;
    for (const n of hexNeighbors(t, topology)) {
      if (tiles[hexToIndex(n, topology)]!.terrain === "mountains") {
        adjMountain = true;
        break;
      }
    }
    const score =
      potential[i]! * 1.4 +
      moisture[i]! * 0.8 +
      (t.terrain === "hills" ? 0.35 : 0) +
      (adjMountain ? 0.4 : 0) +
      rng.next() * 0.25;
    springCandidates.push({ idx: i, score });
  }

  springCandidates.sort((a, b) => b.score - a.score);

  const rainMult = params.rainfall === "arid" ? 0.62 : params.rainfall === "wet" ? 1.45 : 1.0;
  const targetRivers = Math.max(2, Math.round((landCount / 62) * rainMult));

  const springCoords: HexCoord[] = [];
  const minSpringSpacing = Math.max(3, Math.floor(Math.sqrt(landCount / Math.max(1, targetRivers)) * 0.65));

  for (const cand of springCandidates) {
    if (springCoords.length >= targetRivers) break;
    const startTile = tiles[cand.idx]!;
    if (startTile.extras.has("river")) continue;
    if (springCoords.some((s) => hexDistance(s, startTile, topology) < minSpringSpacing)) continue;

    // Trace downhill until reaching water or an existing river
    const path: number[] = [cand.idx];
    const inPath = new Set<number>([cand.idx]);
    let curIdx = cand.idx;
    let reachedDrain = false;
    const maxLen = Math.max(12, Math.floor((topology.width + topology.height) * 0.35));

    for (let step = 0; step < maxLen; step++) {
      const curTile = tiles[curIdx]!;
      const neighbors = hexNeighbors(curTile, topology);

      // Check if adjacent to water -> river drains cleanly into coast/lake
      if (neighbors.some((n) => TERRAINS[tiles[hexToIndex(n, topology)]!.terrain].isWater)) {
        reachedDrain = true;
        break;
      }

      // Check if adjacent to an existing river (confluence) after at least 2 tiles
      if (path.length >= 2) {
        const confluence = neighbors.find((n) => {
          const ni = hexToIndex(n, topology);
          return !inPath.has(ni) && tiles[ni]!.extras.has("river");
        });
        if (confluence) {
          reachedDrain = true;
          break;
        }
      }

      // Pick lowest-potential valid land neighbor (avoiding loops & tight 2-tile river blobs)
      let bestIdx = -1;
      let bestScore = Infinity;
      for (const n of neighbors) {
        const ni = hexToIndex(n, topology);
        if (inPath.has(ni)) continue;
        const nt = tiles[ni]!;
        if (nt.terrain === "mountains" || nt.terrain === "glacier") continue;

        // Avoid curling back alongside our own path (prevents ugly river knots)
        let touchesPathCount = 0;
        for (const nn of hexNeighbors(nt, topology)) {
          if (inPath.has(hexToIndex(nn, topology))) touchesPathCount++;
        }
        if (touchesPathCount > 1) continue;

        const jitter = (rng.next() - 0.5) * 0.04;
        const sc = potential[ni]! + jitter;
        if (sc < bestScore) {
          bestScore = sc;
          bestIdx = ni;
        }
      }

      if (bestIdx === -1) break;
      path.push(bestIdx);
      inPath.add(bestIdx);
      curIdx = bestIdx;
    }

    // Commit river only if it has meaningful length (>= 2) and reached a coast, lake, or confluence
    if (reachedDrain && path.length >= 2) {
      for (const idx of path) {
        tiles[idx]!.extras.add("river");
      }
      springCoords.push({ col: startTile.col, row: startTile.row });
    }
  }
}

function assignContinentIds(tiles: TileState[], topology: MapTopology): void {
  let nextContinent = 1;
  for (let idx = 0; idx < tiles.length; idx++) {
    const startTile = tiles[idx]!;
    if (TERRAINS[startTile.terrain].isWater || startTile.continentId !== 0) continue;
    const cid = nextContinent++;
    const queue: number[] = [idx];
    startTile.continentId = cid;
    let head = 0;
    while (head < queue.length) {
      const curIdx = queue[head++]!;
      const cur = tiles[curIdx]!;
      for (const n of hexNeighbors(cur, topology)) {
        const nIdx = hexToIndex(n, topology);
        const nt = tiles[nIdx]!;
        if (!TERRAINS[nt.terrain].isWater && nt.continentId === 0) {
          nt.continentId = cid;
          queue.push(nIdx);
        }
      }
    }
  }
}

function placeStructuredResources(
  tiles: TileState[],
  topology: MapTopology,
  params: MapGenParams,
  rng: SeededRng,
): void {
  const count = tiles.length;
  const densityRate = params.resources === "sparse" ? 0.11 : params.resources === "abundant" ? 0.3 : 0.22;

  // Precompute valid resources per terrain
  const byTerrain = new Map<TerrainId, ResourceId[]>();
  for (const resId of Object.keys(RESOURCES) as ResourceId[]) {
    for (const tId of RESOURCES[resId].terrains) {
      const list = byTerrain.get(tId) ?? [];
      list.push(resId);
      byTerrain.set(tId, list);
    }
  }

  // Deterministic Fisher-Yates order of all tile indices
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = order[i]!;
    order[i] = order[j]!;
    order[j] = tmp;
  }

  const placedCoords = new Map<ResourceId, HexCoord[]>();
  const minSameDist = params.resources === "abundant" ? 1 : params.resources === "sparse" ? 3 : 2;

  for (let k = 0; k < count; k++) {
    const idx = order[k]!;
    const tile = tiles[idx]!;
    const candidates = byTerrain.get(tile.terrain);
    if (!candidates || candidates.length === 0) continue;

    // Coastal ocean/lake fish/whales are slightly boosted; deep ocean has none
    if (tile.terrain === "deep_ocean") continue;
    const localRate = tile.terrain === "ocean" || tile.terrain === "lake" ? densityRate * 0.75 : densityRate;
    if (!rng.chance(localRate)) continue;

    // Anti-clumping: avoid adjacent resources on sparse/standard
    if (params.resources !== "abundant") {
      const hasAdjResource = hexNeighbors(tile, topology).some(
        (n) => tiles[hexToIndex(n, topology)]!.resource !== null,
      );
      if (hasAdjResource) continue;
    }

    // Filter out resource types that already appear too close by
    const valid = candidates.filter((resId) => {
      const prev = placedCoords.get(resId);
      if (!prev) return true;
      return prev.every((c) => hexDistance(c, tile, topology) >= minSameDist);
    });
    if (valid.length === 0) continue;

    const chosen = rng.pick(valid);
    tile.resource = chosen;
    const list = placedCoords.get(chosen) ?? [];
    list.push({ col: tile.col, row: tile.row });
    placedCoords.set(chosen, list);
  }
}

function despotismYield(v: number): number {
  return v >= 3 ? v - 1 : v;
}

/**
 * Returns true if `coord` is a viable city site (valid founding terrain, sufficient land,
 * at least 2 Ring-1 food tiles >= 2F, and at least 1 Ring-1 shield tile >= 1S).
 * Shared by start expansion-room scoring and `analyzeMap` city-slot packing.
 */
export function isViableCitySite(
  coord: HexCoord,
  tiles: readonly TileState[],
  topology: MapTopology,
  minLandTiles = 8,
): boolean {
  if (!isInsideHexWorld(coord, topology)) return false;
  const center = tiles[hexToIndex(coord, topology)]!;
  const centerDef = TERRAINS[center.terrain];
  if (
    !centerDef.canFoundCity ||
    center.terrain === "desert" ||
    center.terrain === "tundra" ||
    center.terrain === "swamp"
  ) {
    return false;
  }

  let landCount = 0;
  let ring1FoodTiles = 0;
  let ring1ShieldTiles = 0;
  for (const hex of hexSpiral(coord, 2, topology)) {
    const t = tiles[hexToIndex(hex, topology)]!;
    const def = TERRAINS[t.terrain];
    if (!def.isWater && !def.isImpassable) landCount++;
    const dist = hexDistance(coord, hex, topology);
    if (dist === 1) {
      const res = t.resource ? RESOURCES[t.resource].bonus : { food: 0, shields: 0, trade: 0 };
      const f = def.baseYield.food + res.food;
      const s = def.baseYield.shields + res.shields;
      if (f >= 2) ring1FoodTiles++;
      if (s >= 1) ring1ShieldTiles++;
    }
  }
  return landCount >= minLandTiles && ring1FoodTiles >= 2 && ring1ShieldTiles >= 1;
}

/**
 * Scores a candidate start location with Ring-1 priority, Despotism-aware top-4 workable yields,
 * early shield balance, Ring-1 freshwater/coastal detection, and natural terrain value.
 */
export function scoreStartLocation(
  coord: HexCoord,
  tiles: readonly TileState[],
  topology: MapTopology,
  minLandTiles = 10,
): number {
  const center = tiles[hexToIndex(coord, topology)]!;
  const centerDef = TERRAINS[center.terrain];
  if (
    !centerDef.canFoundCity ||
    center.terrain === "desert" ||
    center.terrain === "tundra" ||
    center.terrain === "swamp"
  ) {
    return -1000;
  }

  let ringScore = 0;
  let landCount = 0;
  let foodTiles = 0;
  let totalFood = 0;
  let ring1FoodTiles = 0;
  let ring1ShieldTiles = 0;
  let hillCount = 0;
  let prodTiles = 0;
  let isCoastal = false;
  let hasFreshWater = center.extras.has("river");
  const earlyTileScores: number[] = [];

  const ring = hexSpiral(coord, 2, topology);
  for (const hex of ring) {
    const t = tiles[hexToIndex(hex, topology)]!;
    const def = TERRAINS[t.terrain];
    const dist = hexDistance(coord, hex, topology);
    if (!def.isWater && !def.isImpassable) landCount++;
    if (dist === 1 && (t.terrain === "ocean" || t.terrain === "deep_ocean")) isCoastal = true;
    if (dist === 1 && (t.terrain === "lake" || t.extras.has("river"))) hasFreshWater = true;
    if (t.terrain === "hills") hillCount++;
    if (t.terrain === "hills" || t.terrain === "forest") prodTiles++;

    const resBonus = t.resource ? RESOURCES[t.resource].bonus : { food: 0, shields: 0, trade: 0 };
    const food = def.baseYield.food + resBonus.food;
    const shields = def.baseYield.shields + resBonus.shields;
    const trade = def.baseYield.trade + resBonus.trade + (t.extras.has("river") ? 1 : 0);
    if (food >= 2) foodTiles++;
    totalFood += food;

    if (dist === 1) {
      if (food >= 2) ring1FoodTiles++;
      if (shields >= 1) ring1ShieldTiles++;
    }

    const ringWeight = dist === 0 ? 1.0 : dist === 1 ? 1.55 : 0.9;
    ringScore += (food * 2.8 + shields * 2.5 + trade * 0.9) * ringWeight;

    if (dist >= 1 && !def.isImpassable) {
      // Despotism-adjusted early workable tile score (Ring 1 gets priority for pop 1-4)
      const df = despotismYield(food);
      const ds = despotismYield(shields);
      const dt = despotismYield(trade);
      const earlyVal = (df * 3.2 + ds * 2.8 + dt * 0.9) * (dist === 1 ? 1.2 : 1.0);
      earlyTileScores.push(earlyVal);
    }
  }

  if (landCount < minLandTiles) return -500;

  earlyTileScores.sort((a, b) => b - a);
  let top4Score = 0;
  for (let i = 0; i < Math.min(4, earlyTileScores.length); i++) {
    top4Score += earlyTileScores[i]!;
  }

  let score = ringScore * 0.72 + top4Score * 1.15;
  if (foodTiles < 5 || totalFood < 24) score -= 24;
  if (ring1FoodTiles < 2) score -= 14;
  if (ring1ShieldTiles >= 2) score += 8;
  else if (ring1ShieldTiles === 0) score -= 16;

  if (prodTiles >= 3 && prodTiles <= 7) score += 8;
  else if (prodTiles === 0) score -= 14;
  if (!isCoastal) {
    if (hillCount >= 2 && hillCount <= 4) score += 8;
    else if (hillCount === 0) score -= 10;
  }
  if (hasFreshWater) score += 10;
  return Math.round(score);
}

/**
 * Counts how many mutually spaced (`>= MIN_CITY_DISTANCE`) viable 2nd/3rd city sites exist
 * in the expansion ring (`MIN_CITY_DISTANCE..7`) around `coord`, using a precomputed viability mask.
 */
function countExpansionSitesNear(coord: HexCoord, viableMask: Uint8Array, topology: MapTopology): number {
  const outer = hexSpiral(coord, 7, topology);
  const picked: HexCoord[] = [];
  for (const h of outer) {
    const d = hexDistance(coord, h, topology);
    if (d < MIN_CITY_DISTANCE || d > 7) continue;
    if (!viableMask[hexToIndex(h, topology)]) continue;
    if (picked.every((p) => hexDistance(p, h, topology) >= MIN_CITY_DISTANCE)) {
      picked.push(h);
      if (picked.length >= 4) break;
    }
  }
  return picked.length;
}

function selectAndBalanceStarts(
  tiles: TileState[],
  topology: MapTopology,
  playerCount: number,
  params: MapGenParams,
  rng: SeededRng,
): HexCoord[] {
  if (playerCount <= 0) return [];

  // Tally connected landmass sizes
  const continentCounts = new Map<number, number>();
  let totalLand = 0;
  for (const t of tiles) {
    if (t.continentId > 0) {
      continentCounts.set(t.continentId, (continentCounts.get(t.continentId) ?? 0) + 1);
      totalLand++;
    }
  }
  const sortedContinents = [...continentCounts.entries()].sort((a, b) => b[1] - a[1]);
  const primaryContinent = sortedContinents[0]?.[0] ?? 0;

  const minLandTiles = params.script === "archipelago" ? 6 : 10;
  const candidates: Array<{ coord: HexCoord; score: number; continentId: number; primary: boolean }> = [];
  for (let row = 0; row < topology.height; row++) {
    for (let col = 0; col < topology.width; col++) {
      const coord = { col, row };
      if (!isInsideHexWorld(coord, topology)) continue;
      if (!topology.hexWrap && hexToPolar(coord, topology).hexDist >= topology.hexRadius - 1) continue;
      const tile = tiles[hexToIndex(coord, topology)]!;
      const score = scoreStartLocation(coord, tiles, topology, minLandTiles);
      if (score > 0) {
        candidates.push({
          coord,
          score,
          continentId: tile.continentId,
          primary: tile.continentId === primaryContinent,
        });
      }
    }
  }

  // Evaluate expansion neighborhood (Ring 4..7) on top candidates so capitals avoid dead-end peninsulas
  const viableMask = new Uint8Array(tiles.length);
  for (const c of candidates) {
    viableMask[hexToIndex(c.coord, topology)] = 1;
  }
  candidates.sort((a, b) => b.score - a.score);
  const expandEvalLimit = Math.min(candidates.length, Math.max(playerCount * 20, 100));
  for (let i = 0; i < expandEvalLimit; i++) {
    const c = candidates[i]!;
    const nearbySites = countExpansionSitesNear(c.coord, viableMask, topology);
    if (nearbySites === 0 && params.script !== "archipelago") {
      c.score -= 22;
    } else {
      c.score += Math.min(3, nearbySites) * 6;
    }
  }

  const preferredMinSpacing = Math.max(MIN_CITY_DISTANCE + 2, 6);
  const maxPossibleSpacing = Math.max(
    preferredMinSpacing,
    Math.floor(Math.sqrt(hexWorldTileCount(topology.hexRadius) / Math.max(2, playerCount)) * 0.72),
  );
  const starts: HexCoord[] = [];

  if (params.script === "continents") {
    // Distribute players evenly across the top 2-3 major continents (>= 12% of total land)
    const majorContinents = sortedContinents
      .filter(([, sz]) => sz >= Math.max(18, Math.floor(totalLand * 0.12)))
      .slice(0, topology.hexRadius >= 30 ? 3 : 2)
      .map(([cid]) => cid);

    if (majorContinents.length >= 2) {
      for (let i = 0; i < playerCount; i++) {
        const targetCid = majorContinents[i % majorContinents.length]!;
        const cPool = candidates.filter((c) => c.continentId === targetCid).sort((a, b) => b.score - a.score);
        let picked: HexCoord | null = null;
        for (let spacing = maxPossibleSpacing; spacing >= MIN_CITY_DISTANCE && !picked; spacing--) {
          for (const c of cPool) {
            if (starts.every((s) => hexDistance(s, c.coord, topology) >= spacing)) {
              picked = c.coord;
              break;
            }
          }
        }
        if (picked) starts.push(picked);
      }
    }
  } else if (params.script === "archipelago") {
    // Prefer distinct habitable islands first so each player starts on their own island when possible
    const sorted = [...candidates].sort((a, b) => b.score - a.score);
    const usedIslands = new Set<number>();
    for (let spacing = maxPossibleSpacing; spacing >= MIN_CITY_DISTANCE && starts.length < playerCount; spacing--) {
      for (const c of sorted) {
        if (starts.length >= playerCount) break;
        if (usedIslands.has(c.continentId)) continue;
        if ((continentCounts.get(c.continentId) ?? 0) < 6) continue;
        if (starts.every((s) => hexDistance(s, c.coord, topology) >= spacing)) {
          starts.push(c.coord);
          usedIslands.add(c.continentId);
        }
      }
    }
  }

  // Standard / fallback placement (Pangaea, Lakes, Fractal, or any remaining seats)
  const preferPrimary = params.script === "pangaea";
  const preferViableFractal = params.script === "fractal";
  candidates.sort((a, b) => {
    if (preferPrimary && a.primary !== b.primary) return a.primary ? -1 : 1;
    if (preferViableFractal) {
      const aViable = (continentCounts.get(a.continentId) ?? 0) >= 14;
      const bViable = (continentCounts.get(b.continentId) ?? 0) >= 14;
      if (aViable !== bViable) return aViable ? -1 : 1;
    }
    return b.score - a.score;
  });

  // Restrict to top ~45% of candidates first for high-quality starts, then relax spacing if needed
  const topPool = candidates.slice(0, Math.max(playerCount * 12, Math.floor(candidates.length * 0.45)));

  for (const pool of [topPool, candidates]) {
    for (let spacing = maxPossibleSpacing; spacing >= MIN_CITY_DISTANCE && starts.length < playerCount; spacing--) {
      for (const c of pool) {
        if (starts.length >= playerCount) break;
        if (starts.every((s) => hexDistance(s, c.coord, topology) >= spacing)) {
          starts.push(c.coord);
        }
      }
    }
  }

  // Emergency fallback for tiny/extreme maps: place evenly on an inner hex ring
  while (starts.length < playerCount) {
    const ang = (starts.length * Math.PI * 2) / Math.max(1, playerCount);
    const ringR = Math.max(1, Math.floor(topology.hexRadius * 0.45));
    const q = Math.round((Math.cos(ang) * ringR) / (Math.sqrt(3) / 2));
    const r = Math.round(Math.sin(ang) * ringR - 0.5 * q);
    const raw = centeredAxialToOffset({ q, r }, topology.hexRadius);
    const coord = wrapCoord(raw, topology) ?? { col: topology.hexRadius, row: topology.hexRadius };
    for (const h of hexSpiral(coord, 2, topology)) {
      const t = tiles[hexToIndex(h, topology)]!;
      if (t.terrain === "inaccessible") continue;
      t.terrain = "grassland";
      t.resource = null;
    }
    starts.push(coord);
  }

  // Enforce baseline start viability across ALL presets (min food, 2-3 hills on non-coastal, diverse resources)
  enforceStartBaseline(starts, tiles, topology, rng);

  // Apply extra Start Balance equalization on "balanced" and "legendary"
  if (params.startBalance === "balanced" || params.startBalance === "legendary") {
    normalizeStartRegions(starts, tiles, topology, params.startBalance, rng);
  }

  return starts;
}

function getStartMetrics(
  start: HexCoord,
  tiles: readonly TileState[],
  topology: MapTopology,
): {
  foodTiles: number;
  totalFood: number;
  hillCount: number;
  ring1ShieldTiles: number;
  isCoastal: boolean;
  usedResources: Set<ResourceId>;
} {
  const ring = hexSpiral(start, 2, topology);
  let foodTiles = 0;
  let totalFood = 0;
  let hillCount = 0;
  let ring1ShieldTiles = 0;
  let isCoastal = false;
  const usedResources = new Set<ResourceId>();

  for (const h of ring) {
    const t = tiles[hexToIndex(h, topology)]!;
    const def = TERRAINS[t.terrain];
    const dist = hexDistance(start, h, topology);
    if (dist === 1 && (t.terrain === "ocean" || t.terrain === "deep_ocean")) isCoastal = true;
    if (t.terrain === "hills") hillCount++;
    if (t.resource) usedResources.add(t.resource);
    const resFood = t.resource ? RESOURCES[t.resource].bonus.food : 0;
    const resShields = t.resource ? RESOURCES[t.resource].bonus.shields : 0;
    const food = def.baseYield.food + resFood;
    const shields = def.baseYield.shields + resShields;
    if (food >= 2) foodTiles++;
    totalFood += food;
    if (dist === 1 && shields >= 1) ring1ShieldTiles++;
  }
  return { foodTiles, totalFood, hillCount, ring1ShieldTiles, isCoastal, usedResources };
}

function addDiverseTerrainResource(
  tile: TileState,
  usedResources: Set<ResourceId>,
  rng: SeededRng,
  preferFood = false,
): boolean {
  if (tile.resource) return false;
  const allValid = (Object.keys(RESOURCES) as ResourceId[]).filter((id) =>
    RESOURCES[id].terrains.includes(tile.terrain),
  );
  if (allValid.length === 0) return false;

  const unused = allValid.filter((id) => !usedResources.has(id));
  const pool = unused.length > 0 ? unused : allValid;

  // Weighted random pick across valid resources so start locations stay diverse across seeds
  const weights = pool.map((id) => {
    const b = RESOURCES[id].bonus;
    const yieldWeight = preferFood
      ? 1 + b.food * 4 + b.shields + b.trade * 0.5
      : 2 + b.food * 1.2 + b.shields * 1.1 + b.trade * 0.8;
    return Math.max(1, yieldWeight);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let roll = rng.next() * totalWeight;
  let chosen = pool[pool.length - 1]!;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i]!;
    if (roll <= 0) {
      chosen = pool[i]!;
      break;
    }
  }

  tile.resource = chosen;
  usedResources.add(chosen);
  return true;
}

function enforceStartBaseline(
  starts: readonly HexCoord[],
  tiles: TileState[],
  topology: MapTopology,
  rng: SeededRng,
): void {
  const MIN_FOOD_TILES = 5;
  const MIN_TOTAL_FOOD = 24;

  for (const start of starts) {
    const center = tiles[hexToIndex(start, topology)]!;
    if (center.terrain !== "grassland" && center.terrain !== "plains") {
      center.terrain = "grassland";
      if (center.resource && !RESOURCES[center.resource].terrains.includes("grassland")) {
        center.resource = null;
      }
    }

    const ring = hexSpiral(start, 2, topology).filter((h) => !(h.col === start.col && h.row === start.row));
    let metrics = getStartMetrics(start, tiles, topology);

    // 1. Minimum food guarantee: >= 5 tiles with >= 2 food AND >= 24 total ring food
    if (metrics.foodTiles < MIN_FOOD_TILES || metrics.totalFood < MIN_TOTAL_FOOD) {
      const upgradeOrder: TerrainId[] = ["desert", "tundra", "swamp", "plains", "forest", "jungle"];
      for (const fromTerrain of upgradeOrder) {
        if (metrics.foodTiles >= MIN_FOOD_TILES && metrics.totalFood >= MIN_TOTAL_FOOD) break;
        for (const h of ring) {
          if (metrics.foodTiles >= MIN_FOOD_TILES && metrics.totalFood >= MIN_TOTAL_FOOD) break;
          const t = tiles[hexToIndex(h, topology)]!;
          if (t.terrain !== fromTerrain || t.resource !== null) continue;
          t.terrain = "grassland";
          metrics = getStartMetrics(start, tiles, topology);
        }
      }
      // If still short on total food, place a food-weighted resource on an open tile
      if (metrics.totalFood < MIN_TOTAL_FOOD) {
        for (const h of ring) {
          if (metrics.totalFood >= MIN_TOTAL_FOOD) break;
          const t = tiles[hexToIndex(h, topology)]!;
          if (t.resource || t.terrain === "deep_ocean" || t.terrain === "inaccessible") continue;
          if (addDiverseTerrainResource(t, metrics.usedResources, rng, true)) {
            metrics = getStartMetrics(start, tiles, topology);
          }
        }
      }
    }

    // 2. Ensure at least 1 natural Ring-1 shield tile (hills/forest) and 2-3 hills in 2-ring (1+ if coastal)
    if (metrics.ring1ShieldTiles === 0) {
      const r1Candidates = hexNeighbors(start, topology).filter((h) => {
        const t = tiles[hexToIndex(h, topology)]!;
        return (
          !t.resource &&
          (t.terrain === "plains" || t.terrain === "desert" || t.terrain === "tundra" || t.terrain === "grassland")
        );
      });
      r1Candidates.sort((a, b) => {
        const ta = tiles[hexToIndex(a, topology)]!;
        const tb = tiles[hexToIndex(b, topology)]!;
        return TERRAINS[ta.terrain].baseYield.food - TERRAINS[tb.terrain].baseYield.food;
      });
      for (const h of r1Candidates) {
        const t = tiles[hexToIndex(h, topology)]!;
        const targetTerrain: TerrainId = rng.chance(0.55) ? "hills" : "forest";
        const foodLoss = TERRAINS[t.terrain].baseYield.food - TERRAINS[targetTerrain].baseYield.food;
        if (metrics.totalFood - foodLoss < MIN_TOTAL_FOOD) continue;
        if (TERRAINS[t.terrain].baseYield.food >= 2 && metrics.foodTiles - 1 < MIN_FOOD_TILES) continue;
        t.terrain = targetTerrain;
        metrics = getStartMetrics(start, tiles, topology);
        break;
      }
    }

    const minHills = metrics.isCoastal ? 1 : 2;
    if (metrics.hillCount < minHills) {
      const targetHills = metrics.isCoastal ? 1 : rng.chance(0.45) ? 3 : 2;
      const hillCandidates = [...ring].filter((h) => {
        const t = tiles[hexToIndex(h, topology)]!;
        return (
          !t.resource &&
          (t.terrain === "plains" || t.terrain === "desert" || t.terrain === "tundra" || t.terrain === "grassland")
        );
      });
      // Prefer converting non-2-food tiles (plains/desert/tundra) before grassland
      hillCandidates.sort((a, b) => {
        const ta = tiles[hexToIndex(a, topology)]!;
        const tb = tiles[hexToIndex(b, topology)]!;
        return TERRAINS[ta.terrain].baseYield.food - TERRAINS[tb.terrain].baseYield.food;
      });
      for (const h of hillCandidates) {
        if (metrics.hillCount >= targetHills) break;
        const t = tiles[hexToIndex(h, topology)]!;
        const foodLoss = TERRAINS[t.terrain].baseYield.food - TERRAINS.hills.baseYield.food;
        if (metrics.totalFood - foodLoss < MIN_TOTAL_FOOD) continue;
        if (TERRAINS[t.terrain].baseYield.food >= 2 && metrics.foodTiles - 1 < MIN_FOOD_TILES) continue;
        t.terrain = "hills";
        metrics = getStartMetrics(start, tiles, topology);
      }
    }

    // 3. Ensure at least 1 distinct resource in the start's 2-ring (avoid flooding with bonus resources)
    if (metrics.usedResources.size < 1) {
      const resCandidates = [...ring].filter((h) => {
        const t = tiles[hexToIndex(h, topology)]!;
        return !t.resource && t.terrain !== "deep_ocean" && t.terrain !== "inaccessible";
      });
      for (let j = resCandidates.length - 1; j > 0; j--) {
        const k = Math.floor(rng.next() * (j + 1));
        const tmp = resCandidates[j]!;
        resCandidates[j] = resCandidates[k]!;
        resCandidates[k] = tmp;
      }
      for (const h of resCandidates) {
        if (metrics.usedResources.size >= 1) break;
        addDiverseTerrainResource(tiles[hexToIndex(h, topology)]!, metrics.usedResources, rng);
      }
    }
  }
}

function evaluateMapViability(
  tiles: readonly TileState[],
  starts: readonly HexCoord[],
  topology: MapTopology,
): { viable: boolean; score: number } {
  let landCount = 0;
  for (const t of tiles) {
    if (!TERRAINS[t.terrain].isWater && !TERRAINS[t.terrain].isImpassable) landCount++;
  }
  const minRanges = landCount >= 300 ? 3 : landCount >= 120 ? 2 : 1;
  const mountainRanges = findConnectedComponents(tiles, topology, (t) => t.terrain === "mountains").filter(
    (c) => c.length >= 2,
  ).length;
  const maxForestBlob = findConnectedComponents(tiles, topology, (t) => WOODED_TERRAINS.has(t.terrain)).reduce(
    (mx, c) => Math.max(mx, c.length),
    0,
  );

  let startPenalties = 0;
  for (const s of starts) {
    const m = getStartMetrics(s, tiles, topology);
    if (m.foodTiles < 5) startPenalties += (5 - m.foodTiles) * 4;
    if (m.totalFood < 24) startPenalties += (24 - m.totalFood) * 2;
    if (!m.isCoastal && m.hillCount < 2) startPenalties += (2 - m.hillCount) * 5;
  }

  const mountainOk = mountainRanges >= minRanges;
  const forestOk = maxForestBlob <= 12;
  const startsOk = startPenalties === 0;
  const score =
    (mountainOk ? 30 : mountainRanges * 10) + (forestOk ? 20 : Math.max(0, 20 - (maxForestBlob - 12))) - startPenalties;

  return { viable: mountainOk && forestOk && startsOk, score };
}

/**
 * Gives a dry start real Ring-1 freshwater without ever creating an isolated 1-tile river:
 * 1. Traces a short (2-5 tile) BFS path from `start` to the nearest water tile or existing river
 *    and carves a connected tributary along it.
 * 2. If no drain exists within 5 steps, converts one open non-resource Ring-1 tile into a small freshwater lake.
 */
function carveStartTributary(start: HexCoord, tiles: TileState[], topology: MapTopology): void {
  const startIdx = hexToIndex(start, topology);
  const visited = new Set<number>([startIdx]);
  const parent = new Map<number, number>();
  const depth = new Map<number, number>([[startIdx, 0]]);
  const queue: number[] = [startIdx];
  let head = 0;
  let drainIdx = -1;

  while (head < queue.length) {
    const cur = queue[head++]!;
    const d = depth.get(cur)!;
    if (d >= 5) continue;
    const curTile = tiles[cur]!;
    for (const n of hexNeighbors(curTile, topology)) {
      const ni = hexToIndex(n, topology);
      if (visited.has(ni)) continue;
      const nt = tiles[ni]!;
      if (nt.terrain === "inaccessible" || nt.terrain === "glacier" || nt.terrain === "mountains") continue;
      visited.add(ni);
      parent.set(ni, cur);
      depth.set(ni, d + 1);
      if (TERRAINS[nt.terrain].isWater || nt.extras.has("river")) {
        drainIdx = ni;
        break;
      }
      queue.push(ni);
    }
    if (drainIdx !== -1) break;
  }

  if (drainIdx !== -1) {
    // Reconstruct path excluding water drain tile itself (keep land tiles + existing river confluence)
    const landPath: number[] = [];
    let cur: number | undefined = parent.get(drainIdx);
    while (cur !== undefined) {
      landPath.push(cur);
      cur = parent.get(cur);
    }
    // If the drain was an adjacent water tile (landPath has only startIdx), extend 1 tile inland so river len >= 2
    if (landPath.length === 1) {
      const inland = hexNeighbors(start, topology)
        .map((n) => hexToIndex(n, topology))
        .find((ni) => {
          const nt = tiles[ni]!;
          return (
            !TERRAINS[nt.terrain].isWater &&
            nt.terrain !== "inaccessible" &&
            nt.terrain !== "mountains" &&
            nt.terrain !== "glacier"
          );
        });
      if (inland !== undefined) landPath.push(inland);
    }
    if (landPath.length >= 2) {
      for (const idx of landPath) {
        tiles[idx]!.extras.add("river");
      }
      return;
    }
  }

  // Fallback: place a natural 1-tile freshwater lake on an open non-resource Ring-1 tile
  for (const n of hexNeighbors(start, topology)) {
    const nt = tiles[hexToIndex(n, topology)]!;
    if (
      !nt.resource &&
      (nt.terrain === "plains" || nt.terrain === "desert" || nt.terrain === "tundra" || nt.terrain === "grassland")
    ) {
      nt.terrain = "lake";
      nt.extras.clear();
      return;
    }
  }
}

function normalizeStartRegions(
  starts: readonly HexCoord[],
  tiles: TileState[],
  topology: MapTopology,
  mode: "balanced" | "legendary",
  rng: SeededRng,
): void {
  // Pass 1: Guarantee real Ring-1 freshwater access (connected tributary or lake — never a 1-tile river)
  for (const start of starts) {
    const center = tiles[hexToIndex(start, topology)]!;
    let hasFreshWater = center.extras.has("river");
    if (!hasFreshWater) {
      for (const h of hexNeighbors(start, topology)) {
        const t = tiles[hexToIndex(h, topology)]!;
        if (t.extras.has("river") || t.terrain === "lake") {
          hasFreshWater = true;
          break;
        }
      }
    }
    if (!hasFreshWater) {
      carveStartTributary(start, tiles, topology);
    }
  }

  // Pass 2: Equalize weak starts first via natural terrain upgrades, then restrained resource cap
  const scores = starts.map((s) => scoreStartLocation(s, tiles, topology));
  const bestScore = Math.max(...scores);
  const targetFloor = Math.round(bestScore * 0.88);
  const minResources = mode === "legendary" ? 3 : 1;

  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]!;
    const ring = hexSpiral(start, 2, topology).filter((h) => !(h.col === start.col && h.row === start.row));

    // Upgrade barren desert/tundra/swamp tiles in Ring 1-2 to natural grassland/plains before adding resources
    if (scoreStartLocation(start, tiles, topology) < targetFloor) {
      for (const h of ring) {
        if (scoreStartLocation(start, tiles, topology) >= targetFloor) break;
        const t = tiles[hexToIndex(h, topology)]!;
        if (t.resource) continue;
        if (t.terrain === "desert" || t.terrain === "tundra" || t.terrain === "swamp") {
          t.terrain = rng.chance(0.65) ? "grassland" : "plains";
        }
      }
    }

    const usedResources = getStartMetrics(start, tiles, topology).usedResources;
    let resCount = ring.filter((h) => tiles[hexToIndex(h, topology)]!.resource !== null).length;

    const candidates = [...ring].filter((h) => {
      const t = tiles[hexToIndex(h, topology)]!;
      return !t.resource && t.terrain !== "deep_ocean" && t.terrain !== "inaccessible";
    });
    for (let j = candidates.length - 1; j > 0; j--) {
      const k = Math.floor(rng.next() * (j + 1));
      const tmp = candidates[j]!;
      candidates[j] = candidates[k]!;
      candidates[k] = tmp;
    }

    let added = 0;
    const maxAdd = mode === "legendary" ? 3 : 1;
    for (const h of candidates) {
      const curScore = scoreStartLocation(start, tiles, topology);
      if (resCount >= minResources && curScore >= targetFloor) break;
      if (added >= maxAdd) break;
      if (addDiverseTerrainResource(tiles[hexToIndex(h, topology)]!, usedResources, rng)) {
        resCount++;
        added++;
      }
    }
  }
}
