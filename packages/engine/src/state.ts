import type {
  BuildingId,
  GovernmentId,
  HexCoord,
  MapTopology,
  ResourceId,
  TechId,
  TerrainId,
  TileExtraId,
  UnitTypeId,
} from "@arete/shared";
import { SeededRng } from "@arete/shared";

export type TurnMode = "alternating" | "simultaneous";
export type VisibilityLevel = "unknown" | "fogged" | "visible";

export type ProductionTarget =
  | { readonly kind: "unit"; readonly id: UnitTypeId }
  | { readonly kind: "building"; readonly id: BuildingId };

export type WorkerTask = {
  readonly kind: "road" | "irrigation" | "mine";
  readonly turnsRemaining: number;
};

export interface TileState {
  readonly col: number;
  readonly row: number;
  terrain: TerrainId;
  resource: ResourceId | null;
  extras: Set<TileExtraId>;
}

export interface UnitState {
  readonly id: number;
  readonly type: UnitTypeId;
  ownerId: number;
  col: number;
  row: number;
  hp: number;
  movesLeft: number; // in movement fragments (SINGLE_MOVE = 3)
  veteranLevel: number; // 0 = green, 1 = veteran (+50%), 2 = hardened (+75%), 3 = elite (+100%)
  fortified: boolean;
  actedThisTurn: boolean;
  homeCityId: number | null;
  workerTask: WorkerTask | null;
}

export interface CityState {
  readonly id: number;
  name: string;
  ownerId: number;
  readonly col: number;
  readonly row: number;
  size: number;
  foodStock: number;
  shieldStock: number;
  production: ProductionTarget;
  buildQueue: ProductionTarget[];
  buildings: Set<BuildingId>;
  /** Tile indices (in map.tiles) worked by citizens (excluding city center). */
  workedTileIndices: number[];
  /** If true, governor will not override workedTileIndices automatically. */
  manualWorkers: boolean;
}

export interface FoggedTileSnapshot {
  readonly terrain: TerrainId;
  readonly resource: ResourceId | null;
  readonly extras: readonly TileExtraId[];
  readonly citySummary: {
    readonly id: number;
    readonly name: string;
    readonly ownerId: number;
    readonly size: number;
  } | null;
}

export interface PlayerVisionState {
  /** Indexed by tile index: 0 = unknown, 1 = fogged, 2 = visible */
  readonly levels: Uint8Array;
  /** Last-seen snapshot for tiles that have been explored (fogged or visible). */
  readonly memory: Map<number, FoggedTileSnapshot>;
}

export interface PlayerState {
  readonly id: number;
  name: string;
  alive: boolean;
  isBot: boolean;
  gold: number;
  government: GovernmentId;
  anarchyTurnsLeft: number;
  targetGovernment: GovernmentId | null;
  taxRate: number; // 0..100, step 10
  luxuryRate: number;
  scienceRate: number;
  knownTechs: Set<TechId>;
  currentResearch: TechId | null;
  researchGoal: TechId | null;
  researchBulbs: number;
  turnEnded: boolean;
  cityNameCounter: number;
  vision: PlayerVisionState;
}

export interface GameConfig {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly wrapX: boolean;
  readonly wrapY: boolean;
  readonly turnMode: TurnMode;
  readonly maxTurns: number;
}

export interface GameState {
  readonly config: GameConfig;
  readonly topology: MapTopology;
  readonly tiles: TileState[];
  readonly players: Map<number, PlayerState>;
  readonly playerOrder: number[];
  readonly units: Map<number, UnitState>;
  readonly cities: Map<number, CityState>;
  turn: number;
  /** In alternating mode, the playerId whose phase is currently active. Null in simultaneous mode. */
  activePlayerId: number | null;
  nextUnitId: number;
  nextCityId: number;
  winnerId: number | null;
  gameOver: boolean;
  readonly rng: SeededRng;
}

/**
 * Strictly fog-of-war-filtered view sent to a single player (human or bot).
 * Contains zero hidden information about other players or unexplored tiles.
 */
export interface TileView {
  readonly col: number;
  readonly row: number;
  readonly visibility: VisibilityLevel;
  readonly terrain?: TerrainId;
  readonly resource?: ResourceId | null;
  readonly extras?: readonly TileExtraId[];
}

export interface UnitView {
  readonly id: number;
  readonly type: UnitTypeId;
  readonly ownerId: number;
  readonly col: number;
  readonly row: number;
  readonly hp: number;
  readonly movesLeft: number;
  readonly veteranLevel: number;
  readonly fortified: boolean;
  readonly actedThisTurn: boolean;
  readonly homeCityId: number | null;
  readonly workerTask: WorkerTask | null;
}

export interface CityEconomySummary {
  readonly foodOutput: number;
  readonly foodSurplus: number;
  readonly shieldOutput: number;
  readonly shieldSurplus: number;
  readonly tradeOutput: number;
  readonly goldOutput: number;
  readonly luxuryOutput: number;
  readonly scienceOutput: number;
  readonly buildingUpkeep: number;
  readonly unhappyCitizens: number;
}

export interface CityView {
  readonly id: number;
  readonly name: string;
  readonly ownerId: number;
  readonly col: number;
  readonly row: number;
  readonly size: number;
  /** Full internal details only included for the viewing player's own cities. */
  readonly ownDetails?: {
    readonly foodStock: number;
    readonly shieldStock: number;
    readonly production: ProductionTarget;
    readonly buildQueue: readonly ProductionTarget[];
    readonly buildings: readonly BuildingId[];
    readonly workedTileIndices: readonly number[];
    readonly workableTileIndices: readonly number[];
    readonly manualWorkers: boolean;
    readonly summary: CityEconomySummary;
  };
}

export interface PlayerPublicInfo {
  readonly id: number;
  readonly name: string;
  readonly alive: boolean;
  readonly turnEnded: boolean;
}

export interface PlayerSelfInfo extends PlayerPublicInfo {
  readonly gold: number;
  readonly government: GovernmentId;
  readonly anarchyTurnsLeft: number;
  readonly taxRate: number;
  readonly luxuryRate: number;
  readonly scienceRate: number;
  readonly knownTechs: readonly TechId[];
  readonly currentResearch: TechId | null;
  readonly researchGoal: TechId | null;
  readonly researchBulbs: number;
  readonly sciencePerTurn: number;
}

export interface PlayerView {
  readonly turn: number;
  readonly turnMode: TurnMode;
  readonly activePlayerId: number | null;
  readonly topology: MapTopology;
  readonly gameOver: boolean;
  readonly winnerId: number | null;
  readonly self: PlayerSelfInfo;
  readonly players: readonly PlayerPublicInfo[];
  readonly tiles: readonly TileView[];
  readonly units: readonly UnitView[];
  readonly cities: readonly CityView[];
}

export type GameEvent =
  | { readonly type: "unit_moved"; readonly unitId: number; readonly from: HexCoord; readonly to: HexCoord }
  | {
      readonly type: "combat_resolved";
      readonly attackerId: number;
      readonly defenderId: number;
      readonly attackerWon: boolean;
      readonly attackerHpLeft: number;
      readonly defenderHpLeft: number;
      readonly coord: HexCoord;
    }
  | {
      readonly type: "tile_bombarded";
      readonly attackerId: number;
      readonly coord: HexCoord;
      readonly damagedUnitIds: readonly number[];
    }
  | { readonly type: "city_founded"; readonly cityId: number; readonly ownerId: number; readonly name: string; readonly coord: HexCoord }
  | { readonly type: "city_captured"; readonly cityId: number; readonly oldOwnerId: number; readonly newOwnerId: number }
  | { readonly type: "city_grew"; readonly cityId: number; readonly newSize: number }
  | { readonly type: "production_completed"; readonly cityId: number; readonly target: ProductionTarget }
  | { readonly type: "tech_researched"; readonly playerId: number; readonly techId: TechId }
  | { readonly type: "tile_improved"; readonly coord: HexCoord; readonly extra: TileExtraId }
  | { readonly type: "player_eliminated"; readonly playerId: number }
  | { readonly type: "turn_started"; readonly turn: number; readonly activePlayerId: number | null }
  | { readonly type: "game_over"; readonly winnerId: number | null };

/**
 * Computes a deterministic 32-bit FNV-1a hash of the authoritative game state.
 * Used to verify bit-identical determinism across runs and replays.
 */
export function hashGameState(state: GameState): string {
  let hash = 0x811c9dc5;
  const mix = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  };

  mix(`T:${state.turn}|A:${state.activePlayerId}|R:${state.rng.getState()}|GO:${state.gameOver}|W:${state.winnerId}`);

  for (const tile of state.tiles) {
    const extras = [...tile.extras].sort().join(",");
    mix(`|t:${tile.col},${tile.row},${tile.terrain},${tile.resource ?? ""},${extras}`);
  }

  const sortedPlayers = [...state.players.values()].sort((a, b) => a.id - b.id);
  for (const p of sortedPlayers) {
    const techs = [...p.knownTechs].sort().join(",");
    mix(
      `|p:${p.id},${p.alive},${p.gold},${p.government},${p.anarchyTurnsLeft},${p.currentResearch ?? ""},${p.researchGoal ?? ""},${p.researchBulbs},${techs}`,
    );
  }

  const sortedCities = [...state.cities.values()].sort((a, b) => a.id - b.id);
  for (const c of sortedCities) {
    const bldgs = [...c.buildings].sort().join(",");
    const q = c.buildQueue.map((t) => `${t.kind}:${t.id}`).join(",");
    mix(
      `|c:${c.id},${c.ownerId},${c.col},${c.row},${c.size},${c.foodStock},${c.shieldStock},${c.production.kind}:${c.production.id},q=[${q}],${bldgs}`,
    );
  }

  const sortedUnits = [...state.units.values()].sort((a, b) => a.id - b.id);
  for (const u of sortedUnits) {
    mix(
      `|u:${u.id},${u.type},${u.ownerId},${u.col},${u.row},${u.hp},${u.movesLeft},${u.veteranLevel},${u.fortified},${u.workerTask?.kind ?? ""}:${u.workerTask?.turnsRemaining ?? 0}`,
    );
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}
