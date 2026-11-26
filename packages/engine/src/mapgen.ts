import {
  DIFFICULTY_PRESETS,
  getLeadersForNation,
  LEADERS,
  NATION_IDS,
  resolveDifficultyId,
  SeededRng,
  SINGLE_MOVE,
  UNIT_TYPES,
  type HexCoord,
  type LeaderId,
  type MapTopology,
  type NationId,
} from "@arete/shared";
import { recordTurnSnapshot } from "./analytics";
import { checkFirstContacts } from "./diplomacy";
import { generateMap } from "./mapgen/pipeline";
import type { GameConfig, GameState, PlayerState, UnitState } from "./state";
import { createEmptyVision, recomputePlayerVision } from "./visibility";
import { createEmptySpaceship, ensureBarbarianPlayer, seedGoodyHuts } from "./world-systems";

export interface PlayerSetup {
  readonly id: number;
  readonly name: string;
  readonly isBot: boolean;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
}

export function createGameState(config: GameConfig, playerSetups: readonly PlayerSetup[]): GameState {
  const rng = new SeededRng(config.seed);
  const topology: MapTopology = {
    width: config.width,
    height: config.height,
    wrapX: config.wrapX,
    wrapY: config.wrapY,
  };

  const { tiles, startPositions } = generateMap(config, topology, playerSetups.length, rng);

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

  // Deterministically assign distinct Nations & Leaders for any player without an explicit choice
  const usedNations = new Set<NationId>();
  for (const setup of playerSetups) {
    if (setup.nationId) usedNations.add(setup.nationId);
  }
  const availableNations: NationId[] = NATION_IDS.filter((id) => !usedNations.has(id));
  // Deterministic Fisher-Yates shuffle of remaining nations
  for (let i = availableNations.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    const tmp = availableNations[i]!;
    availableNations[i] = availableNations[j]!;
    availableNations[j] = tmp;
  }
  let nextRandomNationIdx = 0;

  const diffPreset = DIFFICULTY_PRESETS[resolveDifficultyId(config.difficulty)];

  for (let i = 0; i < playerSetups.length; i++) {
    const setup = playerSetups[i]!;
    const start = startPositions[i]!;
    const nationId: NationId =
      setup.nationId ??
      availableNations[nextRandomNationIdx++] ??
      NATION_IDS[i % NATION_IDS.length]!;
    let leaderId: LeaderId | undefined = setup.leaderId;
    if (!leaderId || LEADERS[leaderId].nationId !== nationId) {
      const nationLeaders = getLeadersForNation(nationId);
      leaderId = nationLeaders[rng.nextInt(0, nationLeaders.length - 1)]!.id;
    }

    const startingGold = 50 + (setup.isBot ? diffPreset.aiStartingGoldBonus : 0);

    const player: PlayerState = {
      id: setup.id,
      name: setup.name,
      alive: true,
      isBot: setup.isBot,
      nationId,
      leaderId,
      gold: startingGold,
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

    // Default start: 2 Settlers + 1 Worker + 2 Warriors + 1 Explorer (+ optional Emperor AI defender)
    spawnUnit(player.id, "settlers", start);
    spawnUnit(player.id, "settlers", start);
    spawnUnit(player.id, "workers", start);
    spawnUnit(player.id, "warriors", start);
    spawnUnit(player.id, "warriors", start);
    spawnUnit(player.id, "explorer", start);
    if (setup.isBot && diffPreset.aiExtraStartingWarriors > 0) {
      for (let w = 0; w < diffPreset.aiExtraStartingWarriors; w++) {
        spawnUnit(player.id, "warriors", start);
      }
    }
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
    turnHistory: [],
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
  recordTurnSnapshot(state);

  return state;
}
