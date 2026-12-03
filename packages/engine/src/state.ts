import type {
  AttitudeBreakdown,
  BuildingId,
  GovernmentId,
  HexCoord,
  LeaderId,
  MapGenParams,
  MapTopology,
  NationId,
  ResourceId,
  TechId,
  TerrainId,
  TileExtraId,
  UnitTypeId,
  VictoryType,
} from "@metis/shared";
import { resolveMapGenParams, type SeededRng } from "@metis/shared";
import type { DemographicsRow, TurnHistoryRecord, TurnHistoryView } from "./analytics";

export interface SpaceshipState {
  structurals: number;
  propulsion: number;
  fuel: number;
  habitation: number;
  lifeSupport: number;
  solarPanel: number;
  launched: boolean;
  launchTurn: number | null;
  arrivalTurn: number | null;
}

export interface SpaceshipView {
  readonly structurals: number;
  readonly propulsion: number;
  readonly fuel: number;
  readonly habitation: number;
  readonly lifeSupport: number;
  readonly solarPanel: number;
  readonly launched: boolean;
  readonly launchTurn: number | null;
  readonly arrivalTurn: number | null;
  readonly canLaunch: boolean;
  readonly mass: number;
  readonly travelTurns: number;
  readonly successPct: number;
  readonly population: number;
}

export type TurnMode = "wego";
export type VisibilityLevel = "unknown" | "fogged" | "visible";

export type ProductionTarget =
  | { readonly kind: "unit"; readonly id: UnitTypeId }
  | { readonly kind: "building"; readonly id: BuildingId };

export type WorkerTaskKind =
  | "road"
  | "railroad"
  | "maglev"
  | "irrigation"
  | "farmland"
  | "mine"
  | "fortress"
  | "airbase"
  | "buoy"
  | "clear_terrain"
  | "plant_forest"
  | "transform_terrain"
  | "clean_pollution"
  | "clean_fallout";

export type WorkerTask = {
  readonly kind: WorkerTaskKind;
  readonly turnsRemaining: number;
};

export type DiplomatActionKind =
  | "establish_embassy"
  | "investigate_city"
  | "steal_tech"
  | "sabotage_production"
  | "sabotage_building"
  | "bribe_unit"
  | "incite_revolt"
  | "poison_water"
  | "sabotage_unit";

export type UnitOrderAction =
  | { readonly kind: "attack"; readonly target: HexCoord }
  | { readonly kind: "bombard"; readonly target: HexCoord }
  | { readonly kind: "fortify" }
  | { readonly kind: "found_city"; readonly name?: string }
  | { readonly kind: "work_tile"; readonly task: WorkerTaskKind }
  | { readonly kind: "load"; readonly transportId: number }
  | { readonly kind: "unload"; readonly to: HexCoord }
  | { readonly kind: "paradrop"; readonly to: HexCoord }
  | { readonly kind: "detonate_nuke"; readonly target: HexCoord }
  | { readonly kind: "upgrade" }
  | {
      readonly kind: "diplomat_action";
      readonly action: DiplomatActionKind;
      readonly targetCityId?: number;
      readonly targetUnitId?: number;
      readonly targetTechId?: TechId;
      readonly targetBuildingId?: BuildingId;
    }
  | { readonly kind: "establish_trade_route"; readonly targetCityId: number }
  | { readonly kind: "establish_embassy"; readonly targetCityId: number }
  | { readonly kind: "auto_explore" }
  | { readonly kind: "auto_worker" }
  | { readonly kind: "auto_connect" }
  | { readonly kind: "disband" }
  | { readonly kind: "set_home_city" }
  | { readonly kind: "skip" };

export type UnitAutoMode = "explore" | "worker" | "connect";

export interface UnitStandingOrder {
  readonly path: readonly HexCoord[];
  readonly action?: UnitOrderAction;
  readonly autoMode?: UnitAutoMode;
}

export interface InvestigatedCityReport {
  readonly cityId: number;
  readonly name: string;
  readonly ownerId: number;
  readonly col: number;
  readonly row: number;
  readonly size: number;
  readonly foodStock: number;
  readonly shieldStock: number;
  readonly production: ProductionTarget;
  readonly buildings: readonly BuildingId[];
  readonly garrisonCount: number;
  readonly summary: CityEconomySummary;
}

export interface CitySpecialists {
  entertainer: number;
  taxman: number;
  scientist: number;
}

export type CityGovernorFocus = "balanced" | "growth" | "production" | "trade" | "science" | "gold" | "celebrate";

export const CITY_GOVERNOR_FOCUSES: readonly CityGovernorFocus[] = [
  "balanced",
  "growth",
  "production",
  "trade",
  "science",
  "gold",
  "celebrate",
];

export interface TradeRoute {
  readonly partnerCityId: number;
  readonly tradePerTurn: number;
  readonly intercontinental: boolean;
}

export type DiplomaticState = "no_contact" | "war" | "cease_fire" | "armistice" | "peace" | "alliance";

export interface DirectedDiploMemory {
  peaceTurns: number;
  warDeclarations: number;
  brokenCeaseFires: number;
  spiesCaught: number;
  treatiesAccepted: number;
  treatiesRejected: number;
  /** Consecutive non-war turns used to gradually decay negative diplomatic memory. */
  nonWarTurns?: number;
}

export interface DiplomaticRelation {
  state: DiplomaticState;
  turnsLeft: number;
  /** Bilateral Open Borders pact (allows military/civilian passage during peace/cease-fire/armistice). */
  openBorders?: boolean;
  /** Directed memory of how player A views player B (where a < b in diploKey). */
  aToB?: DirectedDiploMemory;
  /** Directed memory of how player B views player A (where a < b in diploKey). */
  bToA?: DirectedDiploMemory;
}

export interface GoldPerTurnDeal {
  readonly id: number;
  readonly fromPlayerId: number;
  readonly toPlayerId: number;
  readonly amountPerTurn: number;
  turnsLeft: number;
}

export type TreatyClause =
  | { readonly kind: "cease_fire" }
  | { readonly kind: "peace" }
  | { readonly kind: "alliance" }
  | { readonly kind: "open_borders" }
  | { readonly kind: "embassy"; readonly fromPlayerId: number; readonly toPlayerId: number }
  | { readonly kind: "shared_vision"; readonly fromPlayerId: number; readonly toPlayerId: number }
  | { readonly kind: "map"; readonly fromPlayerId: number; readonly toPlayerId: number }
  | { readonly kind: "gold"; readonly fromPlayerId: number; readonly toPlayerId: number; readonly amount: number }
  | {
      readonly kind: "gold_per_turn";
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
      readonly amountPerTurn: number;
    }
  | { readonly kind: "tech"; readonly fromPlayerId: number; readonly toPlayerId: number; readonly techId: TechId }
  | { readonly kind: "city"; readonly fromPlayerId: number; readonly toPlayerId: number; readonly cityId: number };

export interface TreatyProposal {
  readonly id: number;
  readonly fromPlayerId: number;
  readonly toPlayerId: number;
  readonly clauses: readonly TreatyClause[];
  readonly createdTurn: number;
}

export interface TileState {
  readonly col: number;
  readonly row: number;
  terrain: TerrainId;
  resource: ResourceId | null;
  extras: Set<TileExtraId>;
  /** National border owner (playerId), or null if unowned. */
  ownerId: number | null;
  /** Player who built/controls the fortress on this tile, if any. */
  fortressOwnerId: number | null;
  /** Connected landmass ID (0 for water, 1..N for land continents). */
  continentId: number;
  /** Next turn a Barbarian Camp on this tile will spawn a raider (undefined if no camp). */
  campNextSpawnTurn?: number;
}

export interface UnitState {
  readonly id: number;
  type: UnitTypeId;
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
  /** Remaining fuel turns for air/missile units (0 = unlimited or empty). */
  fuelLeft?: number;
  /** ID of transport unit carrying this unit, or null if not embarked. */
  transportId?: number | null;
  /** IDs of cargo units currently aboard this transport. */
  cargoIds?: number[];
  /** Whether a Paratrooper has already paradropped this turn. */
  paradroppedThisTurn?: boolean;
  /** Persistent multi-turn goto path + optional terminal action. */
  standingOrder?: UnitStandingOrder | null;
  /** True for Barbarian units assigned to hold a Barbarian Camp tile. */
  isCampGarrison?: boolean;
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
  /** Non-working specialist citizens assigned in this city. */
  specialists: CitySpecialists;
  /** If true, governor will not override workedTileIndices/specialists automatically. */
  manualWorkers: boolean;
  /** Auto-governor priority preset (defaults to "balanced"). */
  governorFocus?: CityGovernorFocus;
  /** Accumulated culture (History) for this city. */
  culture: number;
  /** Whether the city is currently celebrating (size >= 3, unhappy === 0, happy >= ceil(size/2)). */
  celebrating: boolean;
  /** Whether the city is currently in Civil Disorder (unhappy > happy). */
  inDisorder: boolean;
  /** Consecutive turns spent in Civil Disorder (triggers revolution in Republic/Democracy at 2). */
  disorderTurns: number;
  /** Active inter-city trade routes (max 2 per city in civ2civ3). */
  tradeRoutes: TradeRoute[];
  /** Whether production was already rush-bought this turn. */
  boughtThisTurn?: boolean;
  /** True on a city's founding turn and the turn immediately after completing production (rush-buy costs 2x). */
  firstProductionTurn?: boolean;
  /** Number of times tech has been stolen from this city (increases Spy/Diplomat difficulty). */
  stealCount?: number;
  /** Outer tiles (dist >= 2) individually claimed by this city's cultural border expansion. */
  claimedTileIndices?: number[];
  /** Player-selected next unowned tile within city radius to acquire on the next cultural expansion (null = auto). */
  cultureTargetTileIdx?: number | null;
}

export interface FoggedTileSnapshot {
  readonly terrain: TerrainId;
  readonly resource: ResourceId | null;
  readonly extras: readonly TileExtraId[];
  readonly ownerId: number | null;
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
  /** True for the engine-owned Barbarian NPC faction (playerId = 0). */
  readonly isBarbarian?: boolean;
  /** Selected Nation (determines 2 production traits, color & city names). */
  nationId?: NationId;
  /** Selected Leader (belongs to nationId; carries future AI personality profile). */
  leaderId?: LeaderId;
  gold: number;
  culture: number;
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
  turnReady: boolean;
  cityNameCounter: number;
  /** Set of player IDs with whom this player has an established Embassy. */
  embassies: Set<number>;
  /** Set of player IDs who receive this player's live vision. */
  sharedVisionTo: Set<number>;
  /** Spaceship assembly & flight status. */
  spaceship: SpaceshipState;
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
  /** Optional Milestone 5 toggles (all default to true for full civ2civ3 rules). */
  readonly victoryConquest?: boolean;
  readonly victoryAllied?: boolean;
  readonly victorySpaceRace?: boolean;
  readonly victoryCulture?: boolean;
  readonly victoryScore?: boolean;
  readonly barbarians?: boolean;
  readonly globalWarming?: boolean;
  /** Optional Milestone 9 map generation parameters (defaults to Pangaea + normal/balanced presets). */
  readonly mapGen?: Partial<MapGenParams>;
}

export interface GameState {
  readonly config: GameConfig;
  readonly topology: MapTopology;
  readonly tiles: TileState[];
  readonly players: Map<number, PlayerState>;
  readonly playerOrder: number[];
  readonly units: Map<number, UnitState>;
  readonly cities: Map<number, CityState>;
  /** Pairwise diplomatic relations keyed by `${minId}:${maxId}`. */
  readonly diplomacy: Map<string, DiplomaticRelation>;
  /** Active pending treaty proposals keyed by proposal id. */
  readonly treaties: Map<number, TreatyProposal>;
  /** Active ongoing Gold-Per-Turn agreements. */
  readonly goldPerTurnDeals: GoldPerTurnDeal[];
  /** Great Wonders currently standing in the world. */
  readonly builtWonders: Map<BuildingId, { cityId: number; ownerId: number }>;
  /** Great Wonders that were built and later destroyed (cannot be rebuilt). */
  readonly destroyedWonders: Set<BuildingId>;
  turn: number;
  nextUnitId: number;
  nextCityId: number;
  nextTreatyId: number;
  nextGptDealId: number;
  winnerId: number | null;
  winnerIds: number[];
  victoryType: VictoryType | null;
  gameOver: boolean;
  /** Cumulative global warming counter driven by polluted tiles. */
  globalWarmingCounter: number;
  /** Total global warming events that have occurred. */
  globalWarmingEvents: number;
  /** Cumulative nuclear winter counter driven by fallout tiles. */
  nuclearWinterCounter: number;
  /** Total nuclear winter events that have occurred. */
  nuclearWinterEvents: number;
  /** Compact per-turn empire snapshots for analytics, graphs & replays. */
  readonly turnHistory: TurnHistoryRecord[];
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
  readonly ownerId?: number | null;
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
  readonly fuelLeft: number;
  readonly transportId: number | null;
  readonly cargoIds: readonly number[];
  /** Only populated for the viewing player's own units. */
  readonly standingOrder?: UnitStandingOrder | null;
}

export interface CityEconomySummary {
  readonly foodOutput: number;
  readonly foodSurplus: number;
  readonly shieldOutput: number;
  readonly wasteFood: number;
  readonly wasteShields: number;
  readonly shieldSurplus: number;
  readonly tradeOutput: number;
  readonly tradeRouteBonus: number;
  readonly corruptionTrade: number;
  readonly netTrade: number;
  readonly goldOutput: number;
  readonly luxuryOutput: number;
  readonly scienceOutput: number;
  readonly tithesGold: number;
  readonly buildingUpkeep: number;
  readonly unitGoldUpkeep: number;
  readonly unitShieldUpkeep: number;
  readonly unitFoodUpkeep: number;
  readonly culturePerTurn: number;
  readonly happyCitizens: number;
  readonly contentCitizens: number;
  readonly unhappyCitizens: number;
  readonly empireSizeUnhappy: number;
  readonly warWearinessUnhappy: number;
  readonly martialLawPacified: number;
  readonly celebrating: boolean;
  readonly inDisorder: boolean;
  /** Net city pollution chance per turn (0..100). */
  readonly pollution: number;
}

export interface TradeRouteView {
  readonly partnerCityId: number;
  readonly partnerCityName: string;
  readonly partnerOwnerId: number;
  readonly tradePerTurn: number;
  readonly intercontinental: boolean;
}

export interface DiplomaticPlayerView {
  readonly playerId: number;
  readonly state: DiplomaticState;
  readonly turnsLeft: number;
  readonly openBorders: boolean;
  /** Net Gold-Per-Turn from this partner (positive = receiving, negative = paying). */
  readonly goldPerTurnNet: number;
  readonly hasEmbassy: boolean;
  readonly theyHaveEmbassy: boolean;
  readonly weShareVision: boolean;
  readonly theyShareVision: boolean;
  /** How `playerId` feels about the viewing player (Civ 4-style directed attitude). */
  readonly attitude: AttitudeBreakdown;
  /** Techs known by self that this contacted partner does not yet know. */
  readonly tradableTechsFromSelf?: readonly TechId[];
  /** Techs known by this contacted partner that self does not yet know. */
  readonly tradableTechsFromOther?: readonly TechId[];
  /** Explored, non-capital, non-last cities owned by this partner eligible for city trading. */
  readonly tradableCitiesFromOther?: readonly { readonly id: number; readonly name: string; readonly size: number }[];
  /** Only populated when `hasEmbassy === true`. */
  readonly embassyIntel?: {
    readonly government: GovernmentId;
    readonly gold: number;
    readonly culture: number;
    readonly cityCount: number;
    readonly knownTechs: readonly TechId[];
  };
}

export interface CityView {
  readonly id: number;
  readonly name: string;
  readonly ownerId: number;
  readonly col: number;
  readonly row: number;
  readonly size: number;
  /** Publicly visible fortification indicator when the city tile is currently visible. */
  readonly hasWalls?: boolean;
  /** Full internal details only included for the viewing player's own cities. */
  readonly ownDetails?: {
    readonly foodStock: number;
    readonly shieldStock: number;
    readonly production: ProductionTarget;
    readonly buildQueue: readonly ProductionTarget[];
    readonly buildings: readonly BuildingId[];
    readonly workedTileIndices: readonly number[];
    readonly workableTileIndices: readonly number[];
    readonly cultureTargetTileIdx: number | null;
    /** Progress within the current culture border step (0..nextCultureTileCost). */
    readonly nextCultureTileProgress: number;
    /** Incremental culture required for the next border tile (5,10,15,20,20,…). */
    readonly nextCultureTileCost: number;
    readonly cultureExpandableTileIndices: readonly number[];
    readonly specialists: Readonly<CitySpecialists>;
    readonly manualWorkers: boolean;
    readonly governorFocus: CityGovernorFocus;
    readonly culture: number;
    readonly celebrating: boolean;
    readonly inDisorder: boolean;
    readonly disorderTurns: number;
    readonly tradeRoutes: readonly TradeRouteView[];
    readonly boughtThisTurn: boolean;
    readonly firstProductionTurn?: boolean;
    readonly summary: CityEconomySummary;
  };
}

export interface PlayerPublicInfo {
  readonly id: number;
  readonly name: string;
  readonly alive: boolean;
  readonly turnReady: boolean;
  readonly isBarbarian?: boolean;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
  readonly score: number;
  readonly culture: number;
  readonly spaceship: SpaceshipView;
}

export interface PlayerSelfInfo extends PlayerPublicInfo {
  readonly gold: number;
  readonly culture: number;
  readonly government: GovernmentId;
  readonly targetGovernment: GovernmentId | null;
  readonly anarchyTurnsLeft: number;
  readonly taxRate: number;
  readonly luxuryRate: number;
  readonly scienceRate: number;
  readonly knownTechs: readonly TechId[];
  readonly currentResearch: TechId | null;
  readonly researchGoal: TechId | null;
  readonly researchBulbs: number;
  readonly sciencePerTurn: number;
  readonly grossGoldPerTurn: number;
  readonly totalBuildingUpkeep: number;
  readonly totalUnitGoldUpkeep: number;
  readonly netGoldPerTurn: number;
  readonly goldPerTurnDeals?: readonly GoldPerTurnDeal[];
}

export interface ObserverPlayerSummary {
  readonly playerId: number;
  readonly alive: boolean;
  readonly score: number;
  readonly cities: number;
  readonly population: number;
  readonly foodPerTurn: number;
  readonly shieldsPerTurn: number;
  readonly tradePerTurn: number;
  readonly sciencePerTurn: number;
  readonly grossGoldPerTurn: number;
  readonly netGoldPerTurn: number;
  readonly gold: number;
  readonly culture: number;
  readonly culturePerTurn: number;
  readonly landTiles: number;
  readonly militaryPower: number;
  readonly totalUnits: number;
  readonly combatUnits: number;
  readonly government: GovernmentId;
  readonly anarchyTurnsLeft: number;
  readonly techCount: number;
  readonly currentResearch: TechId | null;
  readonly researchProgressPct: number;
  readonly wonderCount: number;
}

export interface ObserverUnitCountEntry {
  readonly type: UnitTypeId;
  readonly countsByPlayer: Readonly<Record<number, number>>;
  readonly total: number;
}

export interface ObserverCitySummary {
  readonly id: number;
  readonly name: string;
  readonly ownerId: number;
  readonly col: number;
  readonly row: number;
  readonly size: number;
  readonly foodSurplus: number;
  readonly shieldSurplus: number;
  readonly scienceOutput: number;
  readonly goldOutput: number;
  readonly culture: number;
  readonly culturePerTurn: number;
  readonly production: ProductionTarget;
  readonly turnsToComplete: number | null;
  readonly wonders: readonly BuildingId[];
  readonly inDisorder: boolean;
  readonly celebrating: boolean;
}

export interface ObserverDiploEdge {
  readonly fromPlayerId: number;
  readonly toPlayerId: number;
  readonly state: DiplomaticState;
  readonly turnsLeft: number;
  readonly hasEmbassy: boolean;
  readonly sharesVision: boolean;
  readonly attitude: AttitudeBreakdown;
}

export interface ObserverTelemetry {
  readonly players: readonly ObserverPlayerSummary[];
  /** Non-zero unit types across all players (including Barbarians when present). */
  readonly unitCounts: readonly ObserverUnitCountEntry[];
  /** Complete directed diplomatic graph for all ordered pairs (from !== to) of non-barbarian players. */
  readonly diplomacyMatrix: readonly ObserverDiploEdge[];
  /** Full city economy & production summaries for all cities on the map. */
  readonly cities: readonly ObserverCitySummary[];
}

export interface PlayerView {
  readonly turn: number;
  readonly turnMode: TurnMode;
  readonly topology: MapTopology;
  readonly maxTurns: number;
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
  readonly tiles: readonly TileView[];
  readonly units: readonly UnitView[];
  readonly cities: readonly CityView[];
  readonly builtWonders: readonly { readonly id: BuildingId; readonly ownerId: number; readonly cityId: number }[];
  readonly manhattanProjectBuilt: boolean;
  readonly demographics: readonly DemographicsRow[];
  readonly turnHistory: readonly TurnHistoryView[];
  /** Strictly populated ONLY by `buildObserverView()` (never by `buildPlayerView()`). */
  readonly observerTelemetry?: ObserverTelemetry;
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
  | {
      readonly type: "city_founded";
      readonly cityId: number;
      readonly ownerId: number;
      readonly name: string;
      readonly coord: HexCoord;
    }
  | {
      readonly type: "city_captured";
      readonly cityId: number;
      readonly oldOwnerId: number;
      readonly newOwnerId: number;
      readonly coord?: HexCoord;
    }
  | { readonly type: "city_grew"; readonly cityId: number; readonly newSize: number }
  | { readonly type: "city_disorder"; readonly cityId: number; readonly ownerId: number }
  | { readonly type: "city_celebrating"; readonly cityId: number; readonly ownerId: number }
  | {
      readonly type: "production_completed";
      readonly cityId: number;
      readonly ownerId?: number;
      readonly target: ProductionTarget;
    }
  | {
      readonly type: "building_sold";
      readonly cityId: number;
      readonly ownerId: number;
      readonly buildingId: BuildingId;
      readonly refundGold: number;
    }
  | {
      readonly type: "unit_disbanded_upkeep";
      readonly unitId: number;
      readonly ownerId: number;
      readonly reason: "gold" | "shield";
    }
  | {
      readonly type: "unit_disbanded";
      readonly unitId: number;
      readonly ownerId: number;
      readonly unitType: UnitTypeId;
    }
  | { readonly type: "unit_home_changed"; readonly unitId: number; readonly ownerId: number; readonly cityId: number }
  | { readonly type: "government_changed"; readonly playerId: number; readonly government: GovernmentId }
  | { readonly type: "first_contact"; readonly playerA: number; readonly playerB: number }
  | {
      readonly type: "diplomacy_changed";
      readonly playerA: number;
      readonly playerB: number;
      readonly state: DiplomaticState;
    }
  | { readonly type: "embassy_established"; readonly viewerId: number; readonly targetId: number }
  | {
      readonly type: "treaty_proposed";
      readonly treatyId: number;
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
    }
  | {
      readonly type: "treaty_accepted";
      readonly treatyId: number;
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
    }
  | {
      readonly type: "treaty_rejected";
      readonly treatyId: number;
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
    }
  | {
      readonly type: "treaty_expired";
      readonly treatyId: number;
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
    }
  | {
      readonly type: "open_borders_changed";
      readonly playerA: number;
      readonly playerB: number;
      readonly active: boolean;
    }
  | {
      readonly type: "gpt_deal_ended";
      readonly dealId: number;
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
      readonly reason: "completed" | "war" | "insolvent";
    }
  | {
      readonly type: "city_traded";
      readonly cityId: number;
      readonly fromPlayerId: number;
      readonly toPlayerId: number;
      readonly coord: HexCoord;
    }
  | {
      readonly type: "trade_route_established";
      readonly cityAId: number;
      readonly cityBId: number;
      readonly ownerAId: number;
      readonly ownerBId: number;
      readonly tradePerTurn: number;
      readonly oneTimeGold: number;
    }
  | {
      readonly type: "trade_route_canceled";
      readonly cityAId: number;
      readonly cityBId: number;
      readonly ownerAId?: number;
      readonly ownerBId?: number;
    }
  | { readonly type: "tech_researched"; readonly playerId: number; readonly techId: TechId }
  | { readonly type: "tile_improved"; readonly coord: HexCoord; readonly extra: TileExtraId }
  | { readonly type: "terrain_transformed"; readonly coord: HexCoord; readonly newTerrain: TerrainId }
  | {
      readonly type: "unit_upgraded";
      readonly unitId: number;
      readonly ownerId: number;
      readonly fromType: UnitTypeId;
      readonly toType: UnitTypeId;
      readonly costGold: number;
    }
  | {
      readonly type: "production_bought";
      readonly cityId: number;
      readonly ownerId: number;
      readonly target: ProductionTarget;
      readonly costGold: number;
    }
  | {
      readonly type: "wonder_built";
      readonly buildingId: BuildingId;
      readonly cityId: number;
      readonly ownerId: number;
    }
  | {
      readonly type: "wonder_race_lost";
      readonly buildingId: BuildingId;
      readonly cityId: number;
      readonly ownerId: number;
      readonly newProduction: ProductionTarget;
    }
  | { readonly type: "unit_loaded"; readonly unitId: number; readonly transportId: number; readonly ownerId?: number }
  | { readonly type: "unit_unloaded"; readonly unitId: number; readonly transportId: number; readonly to: HexCoord }
  | { readonly type: "unit_paradropped"; readonly unitId: number; readonly from: HexCoord; readonly to: HexCoord }
  | { readonly type: "unit_crashed_fuel"; readonly unitId: number; readonly ownerId: number; readonly coord: HexCoord }
  | {
      readonly type: "nuke_detonated";
      readonly attackerId: number;
      readonly coord: HexCoord;
      readonly interceptedBySdi: boolean;
      readonly destroyedUnitIds: readonly number[];
    }
  | {
      readonly type: "spy_action";
      readonly actorPlayerId: number;
      readonly targetPlayerId: number;
      readonly action: DiplomatActionKind;
      readonly success: boolean;
      readonly detail: string;
      readonly coord: HexCoord;
    }
  | { readonly type: "city_investigated"; readonly viewerId: number; readonly report: InvestigatedCityReport }
  | {
      readonly type: "spaceship_part_built";
      readonly playerId: number;
      readonly cityId: number;
      readonly part: "structural" | "propulsion" | "fuel" | "habitation" | "life_support" | "solar_panel";
    }
  | {
      readonly type: "spaceship_launched";
      readonly playerId: number;
      readonly launchTurn: number;
      readonly arrivalTurn: number;
      readonly successPct: number;
    }
  | {
      readonly type: "spaceship_destroyed";
      readonly playerId: number;
      readonly reason: "capital_lost" | "flight_failed";
    }
  | { readonly type: "tile_polluted"; readonly coord: HexCoord; readonly extra: "pollution" | "fallout" }
  | { readonly type: "global_warming"; readonly changedTiles: number; readonly eventCount: number }
  | { readonly type: "nuclear_winter"; readonly changedTiles: number; readonly eventCount: number }
  | { readonly type: "barbarian_camp_spawned"; readonly coord: HexCoord }
  | {
      readonly type: "barbarian_camp_cleared";
      readonly playerId: number;
      readonly gold: number;
      readonly coord: HexCoord;
    }
  | {
      readonly type: "tile_pillaged";
      readonly coord: HexCoord;
      readonly extra: TileExtraId;
      readonly pillagerId: number;
    }
  | { readonly type: "barbarian_uprising"; readonly coord: HexCoord; readonly count: number; readonly isSea: boolean }
  | { readonly type: "barbarian_ransom"; readonly playerId: number; readonly gold: number; readonly coord: HexCoord }
  | { readonly type: "player_eliminated"; readonly playerId: number }
  | { readonly type: "turn_started"; readonly turn: number }
  | {
      readonly type: "game_over";
      readonly winnerId: number | null;
      readonly winnerIds: readonly number[];
      readonly victoryType: VictoryType | null;
    };

export function resolveTopologyFromConfig(config: GameConfig): MapTopology {
  const mg = resolveMapGenParams(config.mapGen);
  if (mg.worldShape === "hex_wrap" || mg.worldShape === "hex_ice_wall") {
    const hexRadius = Math.max(4, Math.floor((Math.min(config.width, config.height) - 1) / 2));
    return {
      width: config.width,
      height: config.height,
      wrapX: false,
      wrapY: false,
      hexRadius,
      hexWrap: mg.worldShape === "hex_wrap",
    };
  }
  return {
    width: config.width,
    height: config.height,
    wrapX: mg.worldShape === "flat" ? false : config.wrapX,
    wrapY: config.wrapY,
  };
}

/**
 * Locale-independent ASCII comparator for deterministic sorts.
 * Host locale/ICU differences must never influence simulation hashes or save artifacts.
 */
export function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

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

  const mg = resolveMapGenParams(state.config.mapGen);
  const cfgFlags = [
    state.config.maxTurns,
    state.config.victoryConquest === false ? 0 : 1,
    state.config.victoryAllied === false ? 0 : 1,
    state.config.victorySpaceRace === false ? 0 : 1,
    state.config.victoryCulture === false ? 0 : 1,
    state.config.victoryScore === false ? 0 : 1,
    state.config.barbarians === false ? 0 : 1,
    state.config.globalWarming === false ? 0 : 1,
  ].join(",");
  const shapeTag = mg.worldShape !== "cylindrical" ? `/${mg.worldShape}` : "";
  const hexTag = state.topology.hexRadius ? `|HEX:${state.topology.hexRadius}:${state.topology.hexWrap ? 1 : 0}` : "";
  const gptIdTag = state.nextGptDealId !== 1 ? `/${state.nextGptDealId}` : "";
  mix(
    `T:${state.turn}|R:${state.rng.getState()}|N:${state.nextUnitId}/${state.nextCityId}/${state.nextTreatyId}${gptIdTag}|PO:${state.playerOrder.join(",")}|CFG:${cfgFlags}|MG:${mg.script}${shapeTag}/${mg.worldAge}/${mg.temperature}/${mg.rainfall}/${mg.seaLevel}/${mg.resources}/${mg.startBalance}${hexTag}|GO:${state.gameOver}|W:${state.winnerId}|WS:${state.winnerIds.join(",")}|VT:${state.victoryType ?? ""}|GW:${state.globalWarmingCounter}/${state.globalWarmingEvents}|NW:${state.nuclearWinterCounter}/${state.nuclearWinterEvents}`,
  );

  for (const tile of state.tiles) {
    const extras = [...tile.extras].sort().join(",");
    mix(
      `|t:${tile.col},${tile.row},${tile.terrain},${tile.resource ?? ""},${extras},${tile.ownerId ?? ""},${tile.fortressOwnerId ?? ""},${tile.continentId},${tile.campNextSpawnTurn ?? ""}`,
    );
  }

  const sortedPlayers = [...state.players.values()].sort((a, b) => a.id - b.id);
  for (const p of sortedPlayers) {
    const techs = [...p.knownTechs].sort().join(",");
    const embs = [...p.embassies].sort((a, b) => a - b).join(",");
    const sv = [...p.sharedVisionTo].sort((a, b) => a - b).join(",");
    const ss = p.spaceship;
    mix(
      `|p:${p.id},${p.alive},${p.isBarbarian ? 1 : 0},${p.nationId ?? ""},${p.leaderId ?? ""},${p.gold},${p.culture},${p.government},${p.targetGovernment ?? ""},${p.anarchyTurnsLeft},${p.taxRate}/${p.luxuryRate}/${p.scienceRate},${p.currentResearch ?? ""},${p.researchGoal ?? ""},${p.researchBulbs},cn=${p.cityNameCounter},${techs},e=[${embs}],sv=[${sv}],ss=${ss.structurals}/${ss.propulsion}/${ss.fuel}/${ss.habitation}/${ss.lifeSupport}/${ss.solarPanel}/${ss.launched ? 1 : 0}/${ss.launchTurn ?? ""}/${ss.arrivalTurn ?? ""}`,
    );
  }

  const fmtDiploMem = (m?: DirectedDiploMemory): string => {
    if (!m) return "";
    const nwt = m.nonWarTurns ?? 0;
    if (
      m.peaceTurns === 0 &&
      m.warDeclarations === 0 &&
      m.brokenCeaseFires === 0 &&
      m.spiesCaught === 0 &&
      m.treatiesAccepted === 0 &&
      m.treatiesRejected === 0 &&
      nwt === 0
    ) {
      return "";
    }
    const nwtPart = nwt > 0 ? `/${nwt}` : "";
    return `${m.peaceTurns}/${m.warDeclarations}/${m.brokenCeaseFires}/${m.spiesCaught}/${m.treatiesAccepted}/${m.treatiesRejected}${nwtPart}`;
  };
  const sortedDiploKeys = [...state.diplomacy.keys()].sort();
  for (const k of sortedDiploKeys) {
    const rel = state.diplomacy.get(k)!;
    const mA = fmtDiploMem(rel.aToB);
    const mB = fmtDiploMem(rel.bToA);
    const obPart = rel.openBorders ? ":ob=1" : "";
    const memPart = mA || mB ? `:m=${mA}|${mB}` : "";
    mix(`|d:${k}=${rel.state}:${rel.turnsLeft}${obPart}${memPart}`);
  }

  const sortedGptDeals = [...state.goldPerTurnDeals].sort((a, b) => a.id - b.id);
  for (const gd of sortedGptDeals) {
    mix(`|gpt:${gd.id},${gd.fromPlayerId}->${gd.toPlayerId},${gd.amountPerTurn}x${gd.turnsLeft}`);
  }

  const sortedTreaties = [...state.treaties.values()].sort((a, b) => a.id - b.id);
  for (const tr of sortedTreaties) {
    const cl = tr.clauses.map((c) => JSON.stringify(c)).join(";");
    mix(`|tr:${tr.id},${tr.fromPlayerId}->${tr.toPlayerId}@${tr.createdTurn}[${cl}]`);
  }

  const sortedWonders = [...state.builtWonders.entries()].sort((a, b) => compareAscii(a[0], b[0]));
  for (const [bId, info] of sortedWonders) {
    mix(`|w:${bId}=${info.ownerId}@${info.cityId}`);
  }
  const destroyedW = [...state.destroyedWonders].sort().join(",");
  if (destroyedW) mix(`|dw:${destroyedW}`);

  const sortedCities = [...state.cities.values()].sort((a, b) => a.id - b.id);
  for (const c of sortedCities) {
    const bldgs = [...c.buildings].sort().join(",");
    const q = c.buildQueue.map((t) => `${t.kind}:${t.id}`).join(",");
    const sp = `${c.specialists.entertainer}/${c.specialists.taxman}/${c.specialists.scientist}`;
    const routes = c.tradeRoutes
      .map((r) => `${r.partnerCityId}:${r.tradePerTurn}:${r.intercontinental ? 1 : 0}`)
      .join(",");
    const claimed = (c.claimedTileIndices ?? []).join(",");
    const worked = c.workedTileIndices.join(",");
    mix(
      `|c:${c.id},${c.ownerId},${c.col},${c.row},${c.size},${c.foodStock},${c.shieldStock},${c.culture},${c.celebrating ? 1 : 0},${c.inDisorder ? 1 : 0},${c.disorderTurns},${c.boughtThisTurn ? 1 : 0},${c.firstProductionTurn ? 1 : 0},${c.stealCount ?? 0},${sp},mw=${c.manualWorkers ? 1 : 0},wk=[${worked}],gf=${c.governorFocus ?? "balanced"},tr=[${routes}],cl=[${claimed}],ct=${c.cultureTargetTileIdx ?? ""},${c.production.kind}:${c.production.id},q=[${q}],${bldgs}`,
    );
  }

  const sortedUnits = [...state.units.values()].sort((a, b) => a.id - b.id);
  for (const u of sortedUnits) {
    const cargo = (u.cargoIds ?? []).join(",");
    const standing = u.standingOrder
      ? `${u.standingOrder.path.map((h) => `${h.col},${h.row}`).join(";")}:${u.standingOrder.action?.kind ?? ""}:${u.standingOrder.autoMode ?? ""}`
      : "";
    mix(
      `|u:${u.id},${u.type},${u.ownerId},${u.col},${u.row},${u.hp},${u.movesLeft},${u.veteranLevel},${u.fortified},${u.actedThisTurn ? 1 : 0},${u.homeCityId ?? ""},${u.fuelLeft ?? 0},${u.transportId ?? ""},[${cargo}],${u.paradroppedThisTurn ? 1 : 0},${u.isCampGarrison ? 1 : 0},${u.workerTask?.kind ?? ""}:${u.workerTask?.turnsRemaining ?? 0},so=[${standing}]`,
    );
  }

  for (const h of state.turnHistory) {
    const pts = h.players
      .map(
        (p) =>
          `${p.playerId}:${p.alive ? 1 : 0}:${p.score}/${p.population}/${p.cities}/${p.militaryPower}/${p.science}/${p.gold}/${p.culture}/${p.landTiles}`,
      )
      .join(";");
    mix(`|th:${h.turn}=[${pts}]`);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}
