import {
  SeededRng,
  SINGLE_MOVE,
  UNIT_TYPES,
  type HexCoord,
  type MapTopology,
} from "@arete/shared";
import { checkFirstContacts } from "./diplomacy";
import { generateMap } from "./mapgen/pipeline";
import type { GameConfig, GameState, PlayerState, UnitState } from "./state";
import { createEmptyVision, recomputePlayerVision } from "./visibility";
import { createEmptySpaceship, ensureBarbarianPlayer, seedGoodyHuts } from "./world-systems";

export interface PlayerSetup {
  readonly id: number;
  readonly name: string;
  readonly isBot: boolean;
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
