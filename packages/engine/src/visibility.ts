import { hexSpiral, hexToIndex, UNIT_TYPES } from "@arete/shared";
import { evaluateCity, getWorkableTileIndices } from "./city";
import type {
  CityView,
  GameState,
  PlayerPublicInfo,
  PlayerView,
  PlayerVisionState,
  TileView,
  UnitView,
  VisibilityLevel,
} from "./state";

export const VIS_UNKNOWN = 0;
export const VIS_FOGGED = 1;
export const VIS_VISIBLE = 2;

export function createEmptyVision(tileCount: number): PlayerVisionState {
  return {
    levels: new Uint8Array(tileCount),
    memory: new Map(),
  };
}

/**
 * Recomputes a player's visibility grid from their live units and cities.
 * Previously visible tiles become fogged while preserving their last-seen snapshot.
 */
export function recomputePlayerVision(state: GameState, playerId: number): void {
  const player = state.players.get(playerId);
  if (!player) return;

  const { levels, memory } = player.vision;

  // Demote currently visible tiles to fogged
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] === VIS_VISIBLE) {
      levels[i] = VIS_FOGGED;
    }
  }

  const cityByTileIdx = new Map<number, { id: number; name: string; ownerId: number; size: number }>();
  for (const city of state.cities.values()) {
    cityByTileIdx.set(hexToIndex(city, state.topology), {
      id: city.id,
      name: city.name,
      ownerId: city.ownerId,
      size: city.size,
    });
  }

  const reveal = (col: number, row: number, radius: number) => {
    for (const hex of hexSpiral({ col, row }, radius, state.topology)) {
      const idx = hexToIndex(hex, state.topology);
      levels[idx] = VIS_VISIBLE;
      const tile = state.tiles[idx]!;
      memory.set(idx, {
        terrain: tile.terrain,
        resource: tile.resource,
        extras: [...tile.extras],
        citySummary: cityByTileIdx.get(idx) ?? null,
      });
    }
  };

  for (const unit of state.units.values()) {
    if (unit.ownerId === playerId) {
      const def = UNIT_TYPES[unit.type];
      reveal(unit.col, unit.row, def.visionRadius);
    }
  }

  for (const city of state.cities.values()) {
    if (city.ownerId === playerId) {
      // City sees its full 2-ring city radius (19 hexes)
      reveal(city.col, city.row, 2);
    }
  }
}

export function getTileVisibility(state: GameState, playerId: number, tileIdx: number): VisibilityLevel {
  const player = state.players.get(playerId);
  if (!player) return "unknown";
  const level = player.vision.levels[tileIdx] ?? VIS_UNKNOWN;
  if (level === VIS_VISIBLE) return "visible";
  if (level === VIS_FOGGED) return "fogged";
  return "unknown";
}

/**
 * Builds a strictly fog-of-war-filtered snapshot for `playerId`.
 * Both human clients and bots consume this exact view, ensuring zero information leaks.
 */
export function buildPlayerView(state: GameState, playerId: number): PlayerView {
  const player = state.players.get(playerId);
  if (!player) {
    throw new Error(`Unknown playerId: ${playerId}`);
  }

  const { levels, memory } = player.vision;

  const tiles: TileView[] = new Array(state.tiles.length);
  const cities: CityView[] = [];
  const seenCityIds = new Set<number>();

  for (let idx = 0; idx < state.tiles.length; idx++) {
    const tile = state.tiles[idx]!;
    const lvl = levels[idx] ?? VIS_UNKNOWN;
    if (lvl === VIS_UNKNOWN) {
      tiles[idx] = { col: tile.col, row: tile.row, visibility: "unknown" };
    } else if (lvl === VIS_VISIBLE) {
      tiles[idx] = {
        col: tile.col,
        row: tile.row,
        visibility: "visible",
        terrain: tile.terrain,
        resource: tile.resource,
        extras: [...tile.extras],
      };
    } else {
      const snap = memory.get(idx);
      tiles[idx] = {
        col: tile.col,
        row: tile.row,
        visibility: "fogged",
        terrain: snap?.terrain ?? tile.terrain,
        resource: snap?.resource ?? null,
        extras: snap?.extras ?? [],
      };
      if (snap?.citySummary && !seenCityIds.has(snap.citySummary.id)) {
        seenCityIds.add(snap.citySummary.id);
        cities.push({
          id: snap.citySummary.id,
          name: snap.citySummary.name,
          ownerId: snap.citySummary.ownerId,
          col: tile.col,
          row: tile.row,
          size: snap.citySummary.size,
        });
      }
    }
  }

  // Add all own cities (full details) and currently visible enemy cities (live summary)
  for (const city of state.cities.values()) {
    const idx = hexToIndex(city, state.topology);
    const isOwn = city.ownerId === playerId;
    const isVisible = levels[idx] === VIS_VISIBLE;
    if (!isOwn && !isVisible) continue;

    if (seenCityIds.has(city.id)) continue;
    seenCityIds.add(city.id);

    cities.push({
      id: city.id,
      name: city.name,
      ownerId: city.ownerId,
      col: city.col,
      row: city.row,
      size: city.size,
      ownDetails: isOwn
        ? {
            foodStock: city.foodStock,
            shieldStock: city.shieldStock,
            production: city.production,
            buildQueue: [...city.buildQueue],
            buildings: [...city.buildings],
            workedTileIndices: [...city.workedTileIndices],
            workableTileIndices: getWorkableTileIndices(state, city),
            manualWorkers: city.manualWorkers,
            summary: evaluateCity(state, city),
          }
        : undefined,
    });
  }

  // Only include own units or enemy units on currently VISIBLE tiles
  const units: UnitView[] = [];
  for (const unit of state.units.values()) {
    const idx = hexToIndex(unit, state.topology);
    if (unit.ownerId !== playerId && levels[idx] !== VIS_VISIBLE) continue;
    units.push({
      id: unit.id,
      type: unit.type,
      ownerId: unit.ownerId,
      col: unit.col,
      row: unit.row,
      hp: unit.hp,
      movesLeft: unit.movesLeft,
      veteranLevel: unit.veteranLevel,
      fortified: unit.fortified,
      actedThisTurn: unit.actedThisTurn,
      homeCityId: unit.ownerId === playerId ? unit.homeCityId : null,
      workerTask: unit.ownerId === playerId ? unit.workerTask : null,
    });
  }

  const players: PlayerPublicInfo[] = state.playerOrder.map((pid) => {
    const p = state.players.get(pid)!;
    return {
      id: p.id,
      name: p.name,
      alive: p.alive,
      turnEnded: p.turnEnded,
    };
  });

  let sciencePerTurn = 0;
  if (player.government !== "anarchy") {
    for (const city of state.cities.values()) {
      if (city.ownerId === playerId) {
        sciencePerTurn += evaluateCity(state, city).scienceOutput;
      }
    }
  }

  return {
    turn: state.turn,
    turnMode: state.config.turnMode,
    activePlayerId: state.activePlayerId,
    topology: state.topology,
    gameOver: state.gameOver,
    winnerId: state.winnerId,
    self: {
      id: player.id,
      name: player.name,
      alive: player.alive,
      turnEnded: player.turnEnded,
      gold: player.gold,
      government: player.government,
      anarchyTurnsLeft: player.anarchyTurnsLeft,
      taxRate: player.taxRate,
      luxuryRate: player.luxuryRate,
      scienceRate: player.scienceRate,
      knownTechs: [...player.knownTechs],
      currentResearch: player.currentResearch,
      researchGoal: player.researchGoal,
      researchBulbs: player.researchBulbs,
      sciencePerTurn,
    },
    players,
    tiles,
    units,
    cities,
  };
}
