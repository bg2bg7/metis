import {
  BUILDINGS,
  type BuildingId,
  GOVERNMENTS,
  type GovernmentId,
  LEADERS,
  type LeaderId,
  type MapTopology,
  NATIONS,
  type NationId,
  RESOURCES,
  type ResourceId,
  RULESET_HASH,
  SeededRng,
  TECHS,
  TERRAINS,
  type TechId,
  type TerrainId,
  TILE_EXTRAS,
  type TileExtraId,
  UNIT_TYPES,
  type VictoryType,
} from "@metis/shared";
import type { TurnHistoryRecord } from "./analytics";
import {
  CITY_GOVERNOR_FOCUSES,
  type CityGovernorFocus,
  type CitySpecialists,
  type CityState,
  compareAscii,
  type DiplomaticRelation,
  type FoggedTileSnapshot,
  type GameConfig,
  type GameState,
  type GoldPerTurnDeal,
  hashGameState,
  type PlayerState,
  type ProductionTarget,
  type SpaceshipState,
  type TileState,
  type TradeRoute,
  type TreatyProposal,
  type UnitState,
} from "./state";

export const SAVE_FORMAT_VERSION = 4;
export const MIN_SUPPORTED_SAVE_VERSION = 2;

const VALID_VICTORY_TYPES = new Set<string>(["conquest", "allied", "space_race", "culture", "score"]);
const VALID_GOVERNOR_FOCUSES = new Set<string>(CITY_GOVERNOR_FOCUSES);

export interface SerializedTile {
  readonly col: number;
  readonly row: number;
  readonly terrain: TerrainId;
  readonly resource: ResourceId | null;
  readonly extras: readonly TileExtraId[];
  readonly ownerId: number | null;
  readonly fortressOwnerId: number | null;
  readonly continentId: number;
  readonly campNextSpawnTurn?: number;
}

export interface SerializedPlayer {
  readonly id: number;
  readonly name: string;
  readonly alive: boolean;
  readonly isBot: boolean;
  readonly isBarbarian?: boolean;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
  readonly gold: number;
  readonly culture: number;
  readonly government: GovernmentId;
  readonly anarchyTurnsLeft: number;
  readonly targetGovernment: GovernmentId | null;
  readonly taxRate: number;
  readonly luxuryRate: number;
  readonly scienceRate: number;
  readonly knownTechs: readonly TechId[];
  readonly currentResearch: TechId | null;
  readonly researchGoal: TechId | null;
  readonly researchBulbs: number;
  readonly turnReady: boolean;
  readonly cityNameCounter: number;
  readonly embassies: readonly number[];
  readonly sharedVisionTo: readonly number[];
  readonly spaceship: SpaceshipState;
  readonly visionLevels: readonly number[];
  readonly visionMemory: readonly [number, FoggedTileSnapshot][];
}

export interface SerializedCity {
  readonly id: number;
  readonly name: string;
  readonly ownerId: number;
  readonly col: number;
  readonly row: number;
  readonly size: number;
  readonly foodStock: number;
  readonly shieldStock: number;
  readonly production: ProductionTarget;
  readonly buildQueue: readonly ProductionTarget[];
  readonly buildings: readonly BuildingId[];
  readonly workedTileIndices: readonly number[];
  readonly specialists: CitySpecialists;
  readonly manualWorkers: boolean;
  readonly governorFocus?: CityGovernorFocus;
  readonly culture: number;
  readonly celebrating: boolean;
  readonly inDisorder: boolean;
  readonly disorderTurns: number;
  readonly tradeRoutes: readonly TradeRoute[];
  readonly boughtThisTurn?: boolean;
  readonly firstProductionTurn?: boolean;
  readonly stealCount?: number;
  readonly claimedTileIndices?: readonly number[];
  readonly cultureTargetTileIdx?: number | null;
}

export interface GameSaveSnapshot {
  readonly format: "metis-save";
  readonly version: number;
  readonly rulesetHash: string;
  readonly savedAt: string;
  readonly stateHash: string;
  readonly config: GameConfig;
  readonly topology: MapTopology;
  readonly turn: number;
  readonly nextUnitId: number;
  readonly nextCityId: number;
  readonly nextTreatyId: number;
  readonly nextGptDealId?: number;
  readonly winnerId: number | null;
  readonly winnerIds: readonly number[];
  readonly victoryType: VictoryType | null;
  readonly gameOver: boolean;
  readonly globalWarmingCounter: number;
  readonly globalWarmingEvents: number;
  readonly nuclearWinterCounter: number;
  readonly nuclearWinterEvents: number;
  readonly rngState: number;
  readonly playerOrder: readonly number[];
  readonly tiles: readonly SerializedTile[];
  readonly players: readonly SerializedPlayer[];
  readonly units: readonly UnitState[];
  readonly cities: readonly SerializedCity[];
  readonly diplomacy: readonly [string, DiplomaticRelation][];
  readonly treaties: readonly TreatyProposal[];
  readonly goldPerTurnDeals?: readonly GoldPerTurnDeal[];
  readonly builtWonders: readonly [BuildingId, { readonly cityId: number; readonly ownerId: number }][];
  readonly destroyedWonders: readonly BuildingId[];
  readonly turnHistory?: readonly TurnHistoryRecord[];
}

function cloneUnit(u: UnitState): UnitState {
  return {
    id: u.id,
    type: u.type,
    ownerId: u.ownerId,
    col: u.col,
    row: u.row,
    hp: u.hp,
    movesLeft: u.movesLeft,
    veteranLevel: u.veteranLevel,
    fortified: u.fortified,
    actedThisTurn: u.actedThisTurn,
    homeCityId: u.homeCityId,
    workerTask: u.workerTask ? { ...u.workerTask } : null,
    ...(u.fuelLeft !== undefined ? { fuelLeft: u.fuelLeft } : {}),
    ...(u.transportId !== undefined ? { transportId: u.transportId } : {}),
    ...(u.cargoIds !== undefined ? { cargoIds: [...u.cargoIds] } : {}),
    ...(u.paradroppedThisTurn !== undefined ? { paradroppedThisTurn: u.paradroppedThisTurn } : {}),
    ...(u.isCampGarrison !== undefined ? { isCampGarrison: u.isCampGarrison } : {}),
    ...(u.standingOrder !== undefined
      ? {
          standingOrder: u.standingOrder
            ? {
                path: u.standingOrder.path.map((h) => ({ col: h.col, row: h.row })),
                ...(u.standingOrder.action ? { action: structuredClone(u.standingOrder.action) } : {}),
                ...(u.standingOrder.autoMode ? { autoMode: u.standingOrder.autoMode } : {}),
              }
            : null,
        }
      : {}),
  };
}

/**
 * Serializes a complete authoritative `GameState` into a deterministic, versioned JSON snapshot.
 */
export function serializeGameState(state: GameState, savedAt = new Date().toISOString()): GameSaveSnapshot {
  const tiles: SerializedTile[] = state.tiles.map((t) => ({
    col: t.col,
    row: t.row,
    terrain: t.terrain,
    resource: t.resource,
    extras: [...t.extras].sort(),
    ownerId: t.ownerId,
    fortressOwnerId: t.fortressOwnerId,
    continentId: t.continentId,
    ...(t.campNextSpawnTurn !== undefined ? { campNextSpawnTurn: t.campNextSpawnTurn } : {}),
  }));

  const players: SerializedPlayer[] = [...state.players.values()]
    .sort((a, b) => a.id - b.id)
    .map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      isBot: p.isBot,
      ...(p.isBarbarian ? { isBarbarian: true } : {}),
      ...(p.nationId ? { nationId: p.nationId } : {}),
      ...(p.leaderId ? { leaderId: p.leaderId } : {}),
      gold: p.gold,
      culture: p.culture,
      government: p.government,
      anarchyTurnsLeft: p.anarchyTurnsLeft,
      targetGovernment: p.targetGovernment,
      taxRate: p.taxRate,
      luxuryRate: p.luxuryRate,
      scienceRate: p.scienceRate,
      knownTechs: [...p.knownTechs].sort(),
      currentResearch: p.currentResearch,
      researchGoal: p.researchGoal,
      researchBulbs: p.researchBulbs,
      turnReady: p.turnReady,
      cityNameCounter: p.cityNameCounter,
      embassies: [...p.embassies].sort((a, b) => a - b),
      sharedVisionTo: [...p.sharedVisionTo].sort((a, b) => a - b),
      spaceship: { ...p.spaceship },
      visionLevels: Array.from(p.vision.levels),
      visionMemory: [...p.vision.memory.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([idx, snap]) => [
          idx,
          {
            terrain: snap.terrain,
            resource: snap.resource,
            extras: [...snap.extras],
            ownerId: snap.ownerId,
            citySummary: snap.citySummary ? { ...snap.citySummary } : null,
          },
        ]),
    }));

  const units: UnitState[] = [...state.units.values()].sort((a, b) => a.id - b.id).map(cloneUnit);

  const cities: SerializedCity[] = [...state.cities.values()]
    .sort((a, b) => a.id - b.id)
    .map((c) => ({
      id: c.id,
      name: c.name,
      ownerId: c.ownerId,
      col: c.col,
      row: c.row,
      size: c.size,
      foodStock: c.foodStock,
      shieldStock: c.shieldStock,
      production: { ...c.production },
      buildQueue: c.buildQueue.map((item) => ({ ...item })),
      buildings: [...c.buildings].sort(),
      workedTileIndices: [...c.workedTileIndices],
      specialists: { ...c.specialists },
      manualWorkers: c.manualWorkers,
      ...(c.governorFocus !== undefined ? { governorFocus: c.governorFocus } : {}),
      culture: c.culture,
      celebrating: c.celebrating,
      inDisorder: c.inDisorder,
      disorderTurns: c.disorderTurns,
      tradeRoutes: c.tradeRoutes.map((r) => ({ ...r })),
      ...(c.boughtThisTurn !== undefined ? { boughtThisTurn: c.boughtThisTurn } : {}),
      ...(c.firstProductionTurn !== undefined ? { firstProductionTurn: c.firstProductionTurn } : {}),
      ...(c.stealCount !== undefined ? { stealCount: c.stealCount } : {}),
      ...(c.claimedTileIndices && c.claimedTileIndices.length > 0
        ? { claimedTileIndices: [...c.claimedTileIndices] }
        : {}),
      ...(c.cultureTargetTileIdx !== undefined ? { cultureTargetTileIdx: c.cultureTargetTileIdx } : {}),
    }));

  const diplomacy: [string, DiplomaticRelation][] = [...state.diplomacy.entries()]
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([k, v]) => [
      k,
      {
        state: v.state,
        turnsLeft: v.turnsLeft,
        ...(v.openBorders ? { openBorders: true } : {}),
        ...(v.aToB ? { aToB: { ...v.aToB } } : {}),
        ...(v.bToA ? { bToA: { ...v.bToA } } : {}),
      },
    ]);

  const treaties: TreatyProposal[] = [...state.treaties.values()]
    .sort((a, b) => a.id - b.id)
    .map((t) => ({
      id: t.id,
      fromPlayerId: t.fromPlayerId,
      toPlayerId: t.toPlayerId,
      clauses: t.clauses.map((cl) => ({ ...cl })),
      createdTurn: t.createdTurn,
    }));

  const builtWonders: [BuildingId, { cityId: number; ownerId: number }][] = [...state.builtWonders.entries()]
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([id, info]) => [id, { cityId: info.cityId, ownerId: info.ownerId }]);

  return {
    format: "metis-save",
    version: SAVE_FORMAT_VERSION,
    rulesetHash: RULESET_HASH,
    savedAt,
    stateHash: hashGameState(state),
    config: { ...state.config },
    topology: { ...state.topology },
    turn: state.turn,
    nextUnitId: state.nextUnitId,
    nextCityId: state.nextCityId,
    nextTreatyId: state.nextTreatyId,
    nextGptDealId: state.nextGptDealId,
    winnerId: state.winnerId,
    winnerIds: [...state.winnerIds],
    victoryType: state.victoryType,
    gameOver: state.gameOver,
    globalWarmingCounter: state.globalWarmingCounter,
    globalWarmingEvents: state.globalWarmingEvents,
    nuclearWinterCounter: state.nuclearWinterCounter,
    nuclearWinterEvents: state.nuclearWinterEvents,
    rngState: state.rng.getState(),
    playerOrder: [...state.playerOrder],
    tiles,
    players,
    units,
    cities,
    diplomacy,
    treaties,
    goldPerTurnDeals: [...state.goldPerTurnDeals].sort((a, b) => a.id - b.id).map((d) => ({ ...d })),
    builtWonders,
    destroyedWonders: [...state.destroyedWonders].sort(),
    turnHistory: state.turnHistory.map((h) => ({
      turn: h.turn,
      players: h.players.map((p) => ({ ...p })),
    })),
  };
}

function migrateSaveV2ToV3(snap: Record<string, unknown>): Record<string, unknown> {
  return {
    ...snap,
    version: 3,
    rulesetHash: typeof snap.rulesetHash === "string" ? snap.rulesetHash : RULESET_HASH,
  };
}

function migrateSaveV3ToV4(snap: Record<string, unknown>): Record<string, unknown> {
  return {
    ...snap,
    version: 4,
    nextGptDealId: typeof snap.nextGptDealId === "number" ? snap.nextGptDealId : 1,
    goldPerTurnDeals: Array.isArray(snap.goldPerTurnDeals) ? snap.goldPerTurnDeals : [],
  };
}

/**
 * Runs sequential version migrations (`vN -> vN+1`) up to `SAVE_FORMAT_VERSION`.
 * Throws on unsupported or future save versions.
 */
export function migrateSave(raw: unknown): GameSaveSnapshot {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid save snapshot: expected object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== "metis-save") {
    throw new Error(`Invalid save format: expected "metis-save", got ${String(obj.format)}`);
  }
  const initialVersion = obj.version;
  if (
    typeof initialVersion !== "number" ||
    !Number.isInteger(initialVersion) ||
    initialVersion < MIN_SUPPORTED_SAVE_VERSION ||
    initialVersion > SAVE_FORMAT_VERSION
  ) {
    throw new Error(
      `Unsupported save version: expected ${MIN_SUPPORTED_SAVE_VERSION}..${SAVE_FORMAT_VERSION}, got ${String(initialVersion)}`,
    );
  }

  let current: Record<string, unknown> = obj;
  let version = initialVersion;
  while (version < SAVE_FORMAT_VERSION) {
    if (version === 2) {
      current = migrateSaveV2ToV3(current);
      version = 3;
    } else if (version === 3) {
      current = migrateSaveV3ToV4(current);
      version = 4;
    } else {
      throw new Error(`No save migrator registered for version ${version}`);
    }
  }
  return current as unknown as GameSaveSnapshot;
}

function assertProductionTargetValid(target: unknown, label: string): void {
  if (!target || typeof target !== "object") {
    throw new Error(`Invalid ${label}: expected production target object`);
  }
  const t = target as { kind?: unknown; id?: unknown };
  if (t.kind === "unit") {
    if (typeof t.id !== "string" || !(t.id in UNIT_TYPES)) {
      throw new Error(`Invalid ${label}: unknown unit type "${String(t.id)}"`);
    }
  } else if (t.kind === "building") {
    if (typeof t.id !== "string" || !(t.id in BUILDINGS)) {
      throw new Error(`Invalid ${label}: unknown building "${String(t.id)}"`);
    }
  } else {
    throw new Error(`Invalid ${label}: unknown production kind "${String(t.kind)}"`);
  }
}

function validateSnapshotEnums(snap: GameSaveSnapshot): void {
  if (snap.victoryType !== null && snap.victoryType !== undefined && !VALID_VICTORY_TYPES.has(snap.victoryType)) {
    throw new Error(`Invalid save snapshot: unknown victoryType "${String(snap.victoryType)}"`);
  }

  for (let i = 0; i < snap.tiles.length; i++) {
    const t = snap.tiles[i]!;
    if (typeof t.terrain !== "string" || !(t.terrain in TERRAINS)) {
      throw new Error(`Invalid save snapshot: unknown terrain "${String(t.terrain)}" on tile ${i}`);
    }
    if (t.resource !== null && (typeof t.resource !== "string" || !(t.resource in RESOURCES))) {
      throw new Error(`Invalid save snapshot: unknown resource "${String(t.resource)}" on tile ${i}`);
    }
    if (!Array.isArray(t.extras)) {
      throw new Error(`Invalid save snapshot: malformed extras on tile ${i}`);
    }
    for (const ex of t.extras) {
      if ((ex as string) === "hut") continue;
      if (typeof ex !== "string" || !(ex in TILE_EXTRAS)) {
        throw new Error(`Invalid save snapshot: unknown tile extra "${String(ex)}" on tile ${i}`);
      }
    }
  }

  for (const p of snap.players) {
    if (typeof p.government !== "string" || !(p.government in GOVERNMENTS)) {
      throw new Error(`Invalid save snapshot: unknown government "${String(p.government)}" on player ${p.id}`);
    }
    if (
      p.targetGovernment !== null &&
      (typeof p.targetGovernment !== "string" || !(p.targetGovernment in GOVERNMENTS))
    ) {
      throw new Error(
        `Invalid save snapshot: unknown targetGovernment "${String(p.targetGovernment)}" on player ${p.id}`,
      );
    }
    if (p.nationId !== undefined && (typeof p.nationId !== "string" || !(p.nationId in NATIONS))) {
      throw new Error(`Invalid save snapshot: unknown nationId "${String(p.nationId)}" on player ${p.id}`);
    }
    if (p.leaderId !== undefined && (typeof p.leaderId !== "string" || !(p.leaderId in LEADERS))) {
      throw new Error(`Invalid save snapshot: unknown leaderId "${String(p.leaderId)}" on player ${p.id}`);
    }
    if (p.currentResearch !== null && (typeof p.currentResearch !== "string" || !(p.currentResearch in TECHS))) {
      throw new Error(
        `Invalid save snapshot: unknown currentResearch "${String(p.currentResearch)}" on player ${p.id}`,
      );
    }
    if (p.researchGoal !== null && (typeof p.researchGoal !== "string" || !(p.researchGoal in TECHS))) {
      throw new Error(`Invalid save snapshot: unknown researchGoal "${String(p.researchGoal)}" on player ${p.id}`);
    }
    for (const tech of p.knownTechs) {
      if (typeof tech !== "string" || !(tech in TECHS)) {
        throw new Error(`Invalid save snapshot: unknown tech "${String(tech)}" on player ${p.id}`);
      }
    }
    for (const [, m] of p.visionMemory) {
      if (typeof m.terrain !== "string" || !(m.terrain in TERRAINS)) {
        throw new Error(`Invalid save snapshot: unknown visionMemory terrain "${String(m.terrain)}"`);
      }
      if (m.resource !== null && (typeof m.resource !== "string" || !(m.resource in RESOURCES))) {
        throw new Error(`Invalid save snapshot: unknown visionMemory resource "${String(m.resource)}"`);
      }
      for (const ex of m.extras) {
        if ((ex as string) === "hut") continue;
        if (typeof ex !== "string" || !(ex in TILE_EXTRAS)) {
          throw new Error(`Invalid save snapshot: unknown visionMemory extra "${String(ex)}"`);
        }
      }
    }
  }

  for (const u of snap.units) {
    if (typeof u.type !== "string" || !(u.type in UNIT_TYPES)) {
      throw new Error(`Invalid save snapshot: unknown unit type "${String(u.type)}" on unit ${u.id}`);
    }
  }

  for (const c of snap.cities) {
    assertProductionTargetValid(c.production, `city ${c.id} production`);
    for (const qItem of c.buildQueue) {
      assertProductionTargetValid(qItem, `city ${c.id} buildQueue item`);
    }
    for (const bId of c.buildings) {
      if (typeof bId !== "string" || !(bId in BUILDINGS)) {
        throw new Error(`Invalid save snapshot: unknown building "${String(bId)}" in city ${c.id}`);
      }
    }
    if (c.governorFocus !== undefined && !VALID_GOVERNOR_FOCUSES.has(c.governorFocus)) {
      throw new Error(`Invalid save snapshot: unknown governorFocus "${String(c.governorFocus)}" in city ${c.id}`);
    }
  }

  for (const [bId] of snap.builtWonders ?? []) {
    if (typeof bId !== "string" || !(bId in BUILDINGS)) {
      throw new Error(`Invalid save snapshot: unknown builtWonder "${String(bId)}"`);
    }
  }
  for (const bId of snap.destroyedWonders ?? []) {
    if (typeof bId !== "string" || !(bId in BUILDINGS)) {
      throw new Error(`Invalid save snapshot: unknown destroyedWonder "${String(bId)}"`);
    }
  }
}

/**
 * Validates, migrates, and reconstructs a `GameState` from a `GameSaveSnapshot`,
 * strictly enforcing `rulesetHash`, enum IDs, and deterministic `stateHash`.
 */
export function deserializeGameState(raw: unknown): GameState {
  const snap = migrateSave(raw);
  if (typeof snap.rulesetHash !== "string" || snap.rulesetHash !== RULESET_HASH) {
    throw new Error(`Save snapshot rulesetHash mismatch: expected ${RULESET_HASH}, got ${String(snap.rulesetHash)}`);
  }
  if (
    !snap.config ||
    !snap.topology ||
    !Array.isArray(snap.tiles) ||
    !Array.isArray(snap.players) ||
    !Array.isArray(snap.units) ||
    !Array.isArray(snap.cities) ||
    !Array.isArray(snap.playerOrder) ||
    typeof snap.turn !== "number" ||
    typeof snap.rngState !== "number" ||
    typeof snap.stateHash !== "string"
  ) {
    throw new Error("Malformed save snapshot: missing required state fields");
  }

  const expectedTileCount = snap.topology.width * snap.topology.height;
  if (snap.tiles.length !== expectedTileCount) {
    throw new Error(`Malformed save snapshot: expected ${expectedTileCount} tiles, got ${snap.tiles.length}`);
  }

  validateSnapshotEnums(snap);

  const tiles: TileState[] = snap.tiles.map((t) => ({
    col: t.col,
    row: t.row,
    terrain: t.terrain,
    resource: t.resource,
    extras: new Set<TileExtraId>(t.extras.filter((e: TileExtraId) => (e as string) !== "hut")),
    ownerId: t.ownerId,
    fortressOwnerId: t.fortressOwnerId,
    continentId: t.continentId,
    ...(t.campNextSpawnTurn !== undefined ? { campNextSpawnTurn: t.campNextSpawnTurn } : {}),
  }));

  const players = new Map<number, PlayerState>();
  for (const p of snap.players) {
    const levels = new Uint8Array(expectedTileCount);
    for (let i = 0; i < Math.min(expectedTileCount, p.visionLevels.length); i++) {
      levels[i] = p.visionLevels[i]!;
    }
    const memory = new Map<number, FoggedTileSnapshot>();
    for (const [idx, m] of p.visionMemory) {
      memory.set(idx, {
        terrain: m.terrain,
        resource: m.resource,
        extras: [...m.extras],
        ownerId: m.ownerId,
        citySummary: m.citySummary ? { ...m.citySummary } : null,
      });
    }
    players.set(p.id, {
      id: p.id,
      name: p.name,
      alive: p.alive,
      isBot: p.isBot,
      ...(p.isBarbarian ? { isBarbarian: true } : {}),
      ...(p.nationId ? { nationId: p.nationId } : {}),
      ...(p.leaderId ? { leaderId: p.leaderId } : {}),
      gold: p.gold,
      culture: p.culture,
      government: p.government,
      anarchyTurnsLeft: p.anarchyTurnsLeft,
      targetGovernment: p.targetGovernment,
      taxRate: p.taxRate,
      luxuryRate: p.luxuryRate,
      scienceRate: p.scienceRate,
      knownTechs: new Set<TechId>(p.knownTechs),
      currentResearch: p.currentResearch,
      researchGoal: p.researchGoal,
      researchBulbs: p.researchBulbs,
      turnReady: p.turnReady,
      cityNameCounter: p.cityNameCounter,
      embassies: new Set<number>(p.embassies),
      sharedVisionTo: new Set<number>(p.sharedVisionTo),
      spaceship: { ...p.spaceship },
      vision: { levels, memory },
    });
  }

  const units = new Map<number, UnitState>();
  for (const u of snap.units) {
    units.set(u.id, cloneUnit(u));
  }

  const cities = new Map<number, CityState>();
  for (const c of snap.cities) {
    cities.set(c.id, {
      id: c.id,
      name: c.name,
      ownerId: c.ownerId,
      col: c.col,
      row: c.row,
      size: c.size,
      foodStock: c.foodStock,
      shieldStock: c.shieldStock,
      production: { ...c.production },
      buildQueue: c.buildQueue.map((item: ProductionTarget) => ({ ...item })),
      buildings: new Set<BuildingId>(c.buildings),
      workedTileIndices: [...c.workedTileIndices],
      specialists: { ...c.specialists },
      manualWorkers: c.manualWorkers,
      ...(c.governorFocus !== undefined ? { governorFocus: c.governorFocus } : {}),
      culture: c.culture,
      celebrating: c.celebrating,
      inDisorder: c.inDisorder,
      disorderTurns: c.disorderTurns,
      tradeRoutes: c.tradeRoutes.map((r: TradeRoute) => ({ ...r })),
      ...(c.boughtThisTurn !== undefined ? { boughtThisTurn: c.boughtThisTurn } : {}),
      ...(c.firstProductionTurn !== undefined ? { firstProductionTurn: c.firstProductionTurn } : {}),
      ...(c.stealCount !== undefined ? { stealCount: c.stealCount } : {}),
      ...(c.claimedTileIndices ? { claimedTileIndices: [...c.claimedTileIndices] } : {}),
      ...(c.cultureTargetTileIdx !== undefined ? { cultureTargetTileIdx: c.cultureTargetTileIdx } : {}),
    });
  }

  const diplomacy = new Map<string, DiplomaticRelation>();
  for (const [k, rel] of snap.diplomacy ?? []) {
    diplomacy.set(k, {
      state: rel.state,
      turnsLeft: rel.turnsLeft,
      ...(rel.openBorders ? { openBorders: true } : {}),
      ...(rel.aToB ? { aToB: { ...rel.aToB } } : {}),
      ...(rel.bToA ? { bToA: { ...rel.bToA } } : {}),
    });
  }

  const treaties = new Map<number, TreatyProposal>();
  for (const tr of snap.treaties ?? []) {
    treaties.set(tr.id, {
      id: tr.id,
      fromPlayerId: tr.fromPlayerId,
      toPlayerId: tr.toPlayerId,
      clauses: tr.clauses.map((cl) => ({ ...cl })),
      createdTurn: tr.createdTurn,
    });
  }

  const goldPerTurnDeals: GoldPerTurnDeal[] = (snap.goldPerTurnDeals ?? []).map((d) => ({
    id: d.id,
    fromPlayerId: d.fromPlayerId,
    toPlayerId: d.toPlayerId,
    amountPerTurn: d.amountPerTurn,
    turnsLeft: d.turnsLeft,
  }));

  const builtWonders = new Map<BuildingId, { cityId: number; ownerId: number }>();
  for (const [bId, info] of snap.builtWonders ?? []) {
    builtWonders.set(bId, { cityId: info.cityId, ownerId: info.ownerId });
  }

  const rng = new SeededRng(0);
  rng.setState(snap.rngState);

  const state: GameState = {
    config: { ...snap.config },
    topology: { ...snap.topology },
    tiles,
    players,
    playerOrder: [...snap.playerOrder],
    units,
    cities,
    diplomacy,
    treaties,
    goldPerTurnDeals,
    builtWonders,
    destroyedWonders: new Set<BuildingId>(snap.destroyedWonders ?? []),
    turn: snap.turn,
    nextUnitId: snap.nextUnitId ?? 1,
    nextCityId: snap.nextCityId ?? 1,
    nextTreatyId: snap.nextTreatyId ?? 1,
    nextGptDealId: snap.nextGptDealId ?? 1,
    winnerId: snap.winnerId ?? null,
    winnerIds: [...(snap.winnerIds ?? [])],
    victoryType: snap.victoryType ?? null,
    gameOver: Boolean(snap.gameOver),
    globalWarmingCounter: snap.globalWarmingCounter ?? 0,
    globalWarmingEvents: snap.globalWarmingEvents ?? 0,
    nuclearWinterCounter: snap.nuclearWinterCounter ?? 0,
    nuclearWinterEvents: snap.nuclearWinterEvents ?? 0,
    turnHistory: (snap.turnHistory ?? []).map((h) => ({
      turn: h.turn,
      players: h.players.map((p) => ({ ...p })),
    })),
    rng,
  };

  const actualHash = hashGameState(state);
  if (actualHash !== snap.stateHash) {
    throw new Error(`Save snapshot integrity check failed: expected stateHash=${snap.stateHash}, got ${actualHash}`);
  }

  return state;
}

export function stringifySaveSnapshot(state: GameState): string {
  return JSON.stringify(serializeGameState(state), null, 2);
}

export function parseSaveSnapshot(rawJson: string): GameSaveSnapshot {
  const parsed = JSON.parse(rawJson) as unknown;
  // Validate by deserializing (ensures format, migration, rulesetHash, enum IDs & hash integrity)
  deserializeGameState(parsed);
  return migrateSave(parsed);
}
