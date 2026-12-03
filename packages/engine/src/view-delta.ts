import type { BuildingId, TileExtraId, VictoryType } from "@metis/shared";
import type { DemographicsRow, TurnHistoryView } from "./analytics";
import type {
  CityView,
  DiplomaticPlayerView,
  ObserverTelemetry,
  PlayerPublicInfo,
  PlayerSelfInfo,
  PlayerView,
  TileView,
  TreatyProposal,
  UnitView,
} from "./state";

export interface TileDeltaEntry {
  readonly index: number;
  readonly tile: TileView;
}

/**
 * Compact incremental update from `baseTurn` to `turn` for a single `PlayerView` stream.
 * Full `PlayerView` is sent on `game_start` and reconnect; subsequent turns send `PlayerViewDelta`.
 */
export interface PlayerViewDelta {
  readonly baseTurn: number;
  readonly turn: number;
  readonly gameOver: boolean;
  readonly winnerId: number | null;
  readonly winnerIds: readonly number[];
  readonly victoryType: VictoryType | null;
  readonly globalWarmingRiskPct: number;
  readonly nuclearWinterRiskPct: number;
  readonly globalWarmingEvents: number;
  readonly nuclearWinterEvents: number;
  readonly self: PlayerSelfInfo;
  readonly players: readonly PlayerPublicInfo[];
  readonly diplomacy: readonly DiplomaticPlayerView[];
  readonly treaties: readonly TreatyProposal[];
  /** Sparse list of tiles whose visible fields changed since `baseTurn`. */
  readonly tileChanges: readonly TileDeltaEntry[];
  /** Units added or modified since `baseTurn`. */
  readonly unitUpserts: readonly UnitView[];
  /** Unit IDs present in `baseTurn` that are no longer visible/alive. */
  readonly unitRemovals: readonly number[];
  /** Cities added or modified since `baseTurn`. */
  readonly cityUpserts: readonly CityView[];
  /** City IDs present in `baseTurn` that are no longer visible/existent. */
  readonly cityRemovals: readonly number[];
  readonly builtWonders: readonly { readonly id: BuildingId; readonly ownerId: number; readonly cityId: number }[];
  readonly manhattanProjectBuilt: boolean;
  readonly demographics: readonly DemographicsRow[];
  /** Newly appended `TurnHistoryView` records (or full list when `turnHistoryReset === true`). */
  readonly turnHistoryAppends: readonly TurnHistoryView[];
  readonly turnHistoryReset?: boolean;
  /** Strictly populated ONLY for observer views. */
  readonly observerTelemetry?: ObserverTelemetry;
}

function sameExtras(a: readonly TileExtraId[] | undefined, b: readonly TileExtraId[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameTileView(a: TileView, b: TileView): boolean {
  return (
    a.col === b.col &&
    a.row === b.row &&
    a.visibility === b.visibility &&
    a.terrain === b.terrain &&
    a.resource === b.resource &&
    a.ownerId === b.ownerId &&
    sameExtras(a.extras, b.extras)
  );
}

function sameNumberArray(a: readonly number[], b: readonly number[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameUnitView(a: UnitView, b: UnitView): boolean {
  if (
    a.id !== b.id ||
    a.type !== b.type ||
    a.ownerId !== b.ownerId ||
    a.col !== b.col ||
    a.row !== b.row ||
    a.hp !== b.hp ||
    a.movesLeft !== b.movesLeft ||
    a.veteranLevel !== b.veteranLevel ||
    a.fortified !== b.fortified ||
    a.actedThisTurn !== b.actedThisTurn ||
    a.homeCityId !== b.homeCityId ||
    a.fuelLeft !== b.fuelLeft ||
    a.transportId !== b.transportId
  ) {
    return false;
  }
  if (!sameNumberArray(a.cargoIds, b.cargoIds)) return false;
  if (a.workerTask !== b.workerTask) {
    if (!a.workerTask || !b.workerTask) return false;
    if (a.workerTask.kind !== b.workerTask.kind || a.workerTask.turnsRemaining !== b.workerTask.turnsRemaining) {
      return false;
    }
  }
  if (a.standingOrder !== b.standingOrder) {
    if (JSON.stringify(a.standingOrder) !== JSON.stringify(b.standingOrder)) return false;
  }
  return true;
}

function sameCityView(a: CityView, b: CityView): boolean {
  if (
    a.id !== b.id ||
    a.name !== b.name ||
    a.ownerId !== b.ownerId ||
    a.col !== b.col ||
    a.row !== b.row ||
    a.size !== b.size ||
    a.hasWalls !== b.hasWalls
  ) {
    return false;
  }
  if (a.ownDetails === b.ownDetails) return true;
  if (!a.ownDetails || !b.ownDetails) return false;
  return JSON.stringify(a.ownDetails) === JSON.stringify(b.ownDetails);
}

/**
 * Computes a lossless `PlayerViewDelta` transforming `prev` into `next`.
 */
export function diffPlayerViews(prev: PlayerView, next: PlayerView): PlayerViewDelta {
  const tileChanges: TileDeltaEntry[] = [];
  const tileLen = next.tiles.length;
  for (let i = 0; i < tileLen; i++) {
    const nt = next.tiles[i]!;
    const pt = prev.tiles[i];
    if (!pt || !sameTileView(pt, nt)) {
      tileChanges.push({ index: i, tile: nt });
    }
  }

  const prevUnits = new Map<number, UnitView>();
  for (const u of prev.units) prevUnits.set(u.id, u);
  const nextUnitIds = new Set<number>();
  const unitUpserts: UnitView[] = [];
  for (const u of next.units) {
    nextUnitIds.add(u.id);
    const pu = prevUnits.get(u.id);
    if (!pu || !sameUnitView(pu, u)) {
      unitUpserts.push(u);
    }
  }
  const unitRemovals: number[] = [];
  for (const u of prev.units) {
    if (!nextUnitIds.has(u.id)) unitRemovals.push(u.id);
  }

  const prevCities = new Map<number, CityView>();
  for (const c of prev.cities) prevCities.set(c.id, c);
  const nextCityIds = new Set<number>();
  const cityUpserts: CityView[] = [];
  for (const c of next.cities) {
    nextCityIds.add(c.id);
    const pc = prevCities.get(c.id);
    if (!pc || !sameCityView(pc, c)) {
      cityUpserts.push(c);
    }
  }
  const cityRemovals: number[] = [];
  for (const c of prev.cities) {
    if (!nextCityIds.has(c.id)) cityRemovals.push(c.id);
  }

  let turnHistoryAppends: readonly TurnHistoryView[];
  let turnHistoryReset = false;
  const prevHistLen = prev.turnHistory.length;
  const nextHistLen = next.turnHistory.length;
  if (
    prevHistLen <= nextHistLen &&
    (prevHistLen === 0 || prev.turnHistory[prevHistLen - 1]!.turn === next.turnHistory[prevHistLen - 1]!.turn)
  ) {
    turnHistoryAppends = next.turnHistory.slice(prevHistLen);
  } else {
    turnHistoryReset = true;
    turnHistoryAppends = next.turnHistory;
  }

  return {
    baseTurn: prev.turn,
    turn: next.turn,
    gameOver: next.gameOver,
    winnerId: next.winnerId,
    winnerIds: next.winnerIds,
    victoryType: next.victoryType,
    globalWarmingRiskPct: next.globalWarmingRiskPct,
    nuclearWinterRiskPct: next.nuclearWinterRiskPct,
    globalWarmingEvents: next.globalWarmingEvents,
    nuclearWinterEvents: next.nuclearWinterEvents,
    self: next.self,
    players: next.players,
    diplomacy: next.diplomacy,
    treaties: next.treaties,
    tileChanges,
    unitUpserts,
    unitRemovals,
    cityUpserts,
    cityRemovals,
    builtWonders: next.builtWonders,
    manhattanProjectBuilt: next.manhattanProjectBuilt,
    demographics: next.demographics,
    turnHistoryAppends,
    ...(turnHistoryReset ? { turnHistoryReset: true } : {}),
    ...(next.observerTelemetry !== undefined ? { observerTelemetry: next.observerTelemetry } : {}),
  };
}

/**
 * Reconstructs the next full `PlayerView` by applying `delta` onto `prev`.
 * Throws if `prev.turn !== delta.baseTurn` so callers know a full resync is required.
 */
export function applyPlayerViewDelta(prev: PlayerView, delta: PlayerViewDelta): PlayerView {
  if (prev.turn !== delta.baseTurn) {
    throw new Error(`PlayerViewDelta baseTurn mismatch: expected ${delta.baseTurn}, have ${prev.turn}`);
  }

  const tiles = [...prev.tiles];
  for (const change of delta.tileChanges) {
    if (change.index >= 0 && change.index < tiles.length) {
      tiles[change.index] = change.tile;
    }
  }

  const unitMap = new Map<number, UnitView>();
  for (const u of prev.units) unitMap.set(u.id, u);
  for (const id of delta.unitRemovals) unitMap.delete(id);
  for (const u of delta.unitUpserts) unitMap.set(u.id, u);
  const units = [...unitMap.values()].sort((a, b) => a.id - b.id);

  const cityMap = new Map<number, CityView>();
  for (const c of prev.cities) cityMap.set(c.id, c);
  for (const id of delta.cityRemovals) cityMap.delete(id);
  for (const c of delta.cityUpserts) cityMap.set(c.id, c);
  const cities = [...cityMap.values()].sort((a, b) => a.id - b.id);

  const turnHistory = delta.turnHistoryReset
    ? [...delta.turnHistoryAppends]
    : [...prev.turnHistory, ...delta.turnHistoryAppends];

  return {
    turn: delta.turn,
    turnMode: prev.turnMode,
    topology: prev.topology,
    maxTurns: prev.maxTurns,
    gameOver: delta.gameOver,
    winnerId: delta.winnerId,
    winnerIds: delta.winnerIds,
    victoryType: delta.victoryType,
    globalWarmingRiskPct: delta.globalWarmingRiskPct,
    nuclearWinterRiskPct: delta.nuclearWinterRiskPct,
    globalWarmingEvents: delta.globalWarmingEvents,
    nuclearWinterEvents: delta.nuclearWinterEvents,
    self: delta.self,
    players: delta.players,
    diplomacy: delta.diplomacy,
    treaties: delta.treaties,
    tiles,
    units,
    cities,
    builtWonders: delta.builtWonders,
    manhattanProjectBuilt: delta.manhattanProjectBuilt,
    demographics: delta.demographics,
    turnHistory,
    ...(delta.observerTelemetry !== undefined ? { observerTelemetry: delta.observerTelemetry } : {}),
  };
}
