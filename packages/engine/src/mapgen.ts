import {
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  RESOURCES,
  SeededRng,
  SINGLE_MOVE,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
  type MapTopology,
  type ResourceId,
  type TerrainId,
} from "@arete/shared";
import { checkFirstContacts } from "./diplomacy";
import type { GameConfig, GameState, PlayerState, TileState, UnitState } from "./state";
import { createEmptyVision, recomputePlayerVision } from "./visibility";
import { createEmptySpaceship, ensureBarbarianPlayer, seedGoodyHuts } from "./world-systems";

export interface PlayerSetup {
  readonly id: number;
  readonly name: string;
  readonly isBot: boolean;
}

/** Deterministic 2D value noise for continent & moisture generation. */
function makeNoise2D(rng: SeededRng, gridW: number, gridH: number) {
  const values = new Float64Array(gridW * gridH);
  for (let i = 0; i < values.length; i++) {
    values[i] = rng.next();
  }

  const sample = (x: number, y: number): number => {
    const gx = ((x % gridW) + gridW) % gridW;
    const gy = Math.max(0, Math.min(gridH - 1, y));
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % gridW;
    const y1 = Math.min(gridH - 1, y0 + 1);
    const fx = gx - x0;
    const fy = gy - y0;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);

    const v00 = values[y0 * gridW + x0]!;
    const v10 = values[y0 * gridW + x1]!;
    const v01 = values[y1 * gridW + x0]!;
    const v11 = values[y1 * gridW + x1]!;
    const top = v00 + (v10 - v00) * u;
    const bot = v01 + (v11 - v01) * u;
    return top + (bot - top) * v;
  };

  return (nx: number, ny: number): number => {
    // 3 octaves
    const n1 = sample(nx * gridW * 0.5, ny * gridH * 0.5);
    const n2 = sample(nx * gridW, ny * gridH);
    const n3 = sample(nx * gridW * 2, ny * gridH * 2);
    return n1 * 0.55 + n2 * 0.3 + n3 * 0.15;
  };
}

function chooseTerrain(elevation: number, moisture: number, latitude: number): TerrainId {
  // Polar bands
  if (latitude > 0.88) {
    return elevation > 0.44 ? "glacier" : "ocean";
  }
  if (elevation < 0.34) return "deep_ocean";
  if (elevation < 0.43) return "ocean";

  if (latitude > 0.76) {
    return elevation > 0.74 ? "mountains" : "tundra";
  }

  if (elevation > 0.78) return "mountains";
  if (elevation > 0.66) return "hills";

  // Equatorial / temperate biomes
  if (latitude < 0.25) {
    if (moisture < 0.34) return "desert";
    if (moisture > 0.68) return "jungle";
    return "plains";
  }

  if (moisture < 0.3) return "plains";
  if (moisture > 0.72) return elevation < 0.5 ? "swamp" : "forest";
  if (moisture > 0.54) return "forest";
  return "grassland";
}

function maybeAssignResource(terrain: TerrainId, rng: SeededRng): ResourceId | null {
  if (!rng.chance(0.1)) return null;
  const candidates = (Object.keys(RESOURCES) as ResourceId[]).filter((id) =>
    RESOURCES[id].terrains.includes(terrain),
  );
  if (candidates.length === 0) return null;
  return rng.pick(candidates);
}

function scoreStartTile(coord: HexCoord, tiles: TileState[], topology: MapTopology): number {
  const center = tiles[hexToIndex(coord, topology)]!;
  const centerDef = TERRAINS[center.terrain];
  if (!centerDef.canFoundCity || center.terrain === "desert" || center.terrain === "tundra") {
    return -1000;
  }

  let score = 0;
  let landCount = 0;
  const ring = hexSpiral(coord, 2, topology);
  for (const hex of ring) {
    const t = tiles[hexToIndex(hex, topology)]!;
    const def = TERRAINS[t.terrain];
    if (!def.isWater) landCount++;
    score += def.baseYield.food * 3 + def.baseYield.shields * 2 + def.baseYield.trade;
    if (t.resource) score += 4;
    if (t.extras.has("river")) score += 2;
  }
  if (landCount < 8) return -500;
  return score;
}

export function createGameState(config: GameConfig, playerSetups: readonly PlayerSetup[]): GameState {
  const rng = new SeededRng(config.seed);
  const topology: MapTopology = {
    width: config.width,
    height: config.height,
    wrapX: config.wrapX,
    wrapY: config.wrapY,
  };

  const elevNoise = makeNoise2D(rng, Math.max(6, Math.floor(config.width / 4)), Math.max(6, Math.floor(config.height / 4)));
  const moistNoise = makeNoise2D(rng, Math.max(6, Math.floor(config.width / 4)), Math.max(6, Math.floor(config.height / 4)));

  const tiles: TileState[] = new Array(config.width * config.height);
  for (let row = 0; row < config.height; row++) {
    const ny = row / Math.max(1, config.height - 1);
    const latitude = Math.abs(ny * 2 - 1);
    for (let col = 0; col < config.width; col++) {
      const nx = col / config.width;
      const elevation = elevNoise(nx, ny);
      const moisture = moistNoise(nx, ny);
      const terrain = chooseTerrain(elevation, moisture, latitude);
      const resource = maybeAssignResource(terrain, rng);
      tiles[row * config.width + col] = {
        col,
        row,
        terrain,
        resource,
        extras: new Set(),
        ownerId: null,
        fortressOwnerId: null,
        continentId: 0,
      };
    }
  }

  // Convert enclosed small ocean pockets into lakes & seed rivers on fertile land
  for (let idx = 0; idx < tiles.length; idx++) {
    const tile = tiles[idx]!;
    if (tile.terrain === "ocean") {
      const neighbors = hexNeighbors(tile, topology);
      const waterNeighbors = neighbors.filter((n) => TERRAINS[tiles[hexToIndex(n, topology)]!.terrain].isWater);
      if (waterNeighbors.length <= 1) {
        tile.terrain = "lake";
      }
    } else if (
      (tile.terrain === "grassland" || tile.terrain === "plains" || tile.terrain === "hills") &&
      rng.chance(0.08)
    ) {
      tile.extras.add("river");
    }
  }

  // Pick balanced starting positions
  const candidates: Array<{ coord: HexCoord; score: number }> = [];
  for (let row = 2; row < config.height - 2; row++) {
    for (let col = 0; col < config.width; col++) {
      const coord = { col, row };
      const score = scoreStartTile(coord, tiles, topology);
      if (score > 0) {
        candidates.push({ coord, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const minSpacing = Math.max(5, Math.floor(Math.min(config.width, config.height) / Math.max(2, playerSetups.length)));
  const startPositions: HexCoord[] = [];

  for (let spacing = minSpacing; spacing >= 3 && startPositions.length < playerSetups.length; spacing--) {
    for (const c of candidates) {
      if (startPositions.length >= playerSetups.length) break;
      if (startPositions.every((s) => hexDistance(s, c.coord, topology) >= spacing)) {
        startPositions.push(c.coord);
      }
    }
  }

  // Fallback if map was unusually watery: carve grassland start islands
  while (startPositions.length < playerSetups.length) {
    const col = Math.floor(((startPositions.length + 0.5) * config.width) / playerSetups.length);
    const row = Math.floor(config.height / 2);
    const coord = { col, row };
    for (const h of hexSpiral(coord, 2, topology)) {
      const t = tiles[hexToIndex(h, topology)]!;
      t.terrain = "grassland";
      t.resource = null;
    }
    startPositions.push(coord);
  }

  // Assign deterministic connected landmass continentIds (1..N for land, 0 for water)
  let nextContinent = 1;
  for (let idx = 0; idx < tiles.length; idx++) {
    const startTile = tiles[idx]!;
    if (TERRAINS[startTile.terrain].isWater || startTile.continentId !== 0) continue;
    const cid = nextContinent++;
    const queue: number[] = [idx];
    startTile.continentId = cid;
    while (queue.length > 0) {
      const curIdx = queue.shift()!;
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

  const players = new Map<number, PlayerState>();
  const playerOrder: number[] = [];
  const units = new Map<number, UnitState>();
  const cities = new Map();

  let nextUnitId = 1;
  const spawnUnit = (ownerId: number, type: UnitState["type"], coord: HexCoord): UnitState => {
    const def = UNIT_TYPES[type];
    const unit: UnitState = {
      id: nextUnitId++,
      type,
      ownerId,
      col: coord.col,
      row: coord.row,
      hp: def.hitpoints,
      movesLeft: def.moveRate * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
      fuelLeft: def.fuel,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      standingOrder: null,
    };
    units.set(unit.id, unit);
    return unit;
  };

  for (let i = 0; i < playerSetups.length; i++) {
    const setup = playerSetups[i]!;
    const start = startPositions[i]!;
    const player: PlayerState = {
      id: setup.id,
      name: setup.name,
      alive: true,
      isBot: setup.isBot,
      gold: 50,
      culture: 0,
      government: "despotism",
      anarchyTurnsLeft: 0,
      targetGovernment: null,
      taxRate: 40,
      luxuryRate: 0,
      scienceRate: 60,
      knownTechs: new Set(),
      currentResearch: null,
      researchGoal: null,
      researchBulbs: 0,
      turnReady: false,
      cityNameCounter: 0,
      embassies: new Set(),
      sharedVisionTo: new Set(),
      spaceship: createEmptySpaceship(),
      vision: createEmptyVision(tiles.length),
    };
    players.set(player.id, player);
    playerOrder.push(player.id);

    // Classic civ2civ3-style start: 2 Settlers + 1 Explorer + 1 Warriors
    spawnUnit(player.id, "settlers", start);
    spawnUnit(player.id, "settlers", start);
    spawnUnit(player.id, "explorer", start);
    spawnUnit(player.id, "warriors", start);
  }

  const state: GameState = {
    config,
    topology,
    tiles,
    players,
    playerOrder,
    units,
    cities,
    diplomacy: new Map(),
    treaties: new Map(),
    builtWonders: new Map(),
    destroyedWonders: new Set(),
    turn: 1,
    nextUnitId,
    nextCityId: 1,
    nextTreatyId: 1,
    winnerId: null,
    winnerIds: [],
    victoryType: null,
    gameOver: false,
    globalWarmingCounter: 0,
    globalWarmingEvents: 0,
    nuclearWinterCounter: 0,
    nuclearWinterEvents: 0,
    rng,
  };

  if (config.barbarians !== false) {
    ensureBarbarianPlayer(state);
  }
  if (config.goodyHuts !== false) {
    seedGoodyHuts(state, startPositions);
  }

  for (const playerId of playerOrder) {
    recomputePlayerVision(state, playerId);
  }
  checkFirstContacts(state, []);

  return state;
}
