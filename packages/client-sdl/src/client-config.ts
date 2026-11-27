import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_MAPGEN_PARAMS,
  DIFFICULTY_IDS,
  LEADERS,
  MAP_SCRIPT_IDS,
  MAP_SIZE_IDS,
  MAP_SIZE_PRESETS,
  NATION_IDS,
  RAINFALL_IDS,
  RESOURCE_DENSITY_IDS,
  SEA_LEVEL_IDS,
  START_BALANCE_IDS,
  TEMPERATURE_IDS,
  WORLD_AGE_IDS,
  WORLD_SHAPE_IDS,
  type DifficultyId,
  type LeaderId,
  type MapScriptId,
  type MapSizeId,
  type NationId,
  type RainfallId,
  type ResourceDensityId,
  type SeaLevelId,
  type StartBalanceId,
  type TemperatureId,
  type WorldAgeId,
  type WorldShapeId,
} from "@arete/shared";
import type { ClientOptions } from "./client-state";

export const DEFAULT_CLIENT_OPTIONS: Readonly<ClientOptions> = {
  showTileBorders: false,
  showNationalBorders: true,
  showMinimap: true,
  transparentPlanningArrows: false,
  showMovementTrails: true,
  soundEnabled: true,
  soundVolume: 0.8,
  uiScale: 1.0,
  fullscreen: true,
};

export function clampSoundVolume(vol: number): number {
  if (!Number.isFinite(vol)) return DEFAULT_CLIENT_OPTIONS.soundVolume;
  return Math.max(0, Math.min(1, Math.round(vol * 100) / 100));
}

export function clampUiScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_CLIENT_OPTIONS.uiScale;
  const snapped = Math.round(scale * 20) / 20;
  return Math.max(0.75, Math.min(2.0, snapped));
}

export function resolveClientConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg && xdg.length > 0 ? xdg : join(homedir(), ".config");
  return join(base, "arete", "client.json");
}

function isHeadlessDummy(): boolean {
  return process.env.SDL_VIDEO_DRIVER === "dummy" || process.env.SDL_AUDIODRIVER === "dummy";
}

export function loadClientConfig(explicitPath?: string): ClientOptions {
  const defaults: ClientOptions = { ...DEFAULT_CLIENT_OPTIONS };
  if (!explicitPath && isHeadlessDummy()) {
    return defaults;
  }
  const filePath = explicitPath ?? resolveClientConfigPath();
  if (!existsSync(filePath)) {
    return defaults;
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
    return {
      showTileBorders:
        typeof raw.showTileBorders === "boolean" ? raw.showTileBorders : defaults.showTileBorders,
      showNationalBorders:
        typeof raw.showNationalBorders === "boolean" ? raw.showNationalBorders : defaults.showNationalBorders,
      showMinimap:
        typeof raw.showMinimap === "boolean" ? raw.showMinimap : defaults.showMinimap,
      transparentPlanningArrows:
        typeof raw.transparentPlanningArrows === "boolean"
          ? raw.transparentPlanningArrows
          : defaults.transparentPlanningArrows,
      showMovementTrails:
        typeof raw.showMovementTrails === "boolean"
          ? raw.showMovementTrails
          : defaults.showMovementTrails,
      soundEnabled:
        typeof raw.soundEnabled === "boolean" ? raw.soundEnabled : defaults.soundEnabled,
      soundVolume:
        typeof raw.soundVolume === "number" ? clampSoundVolume(raw.soundVolume) : defaults.soundVolume,
      uiScale:
        typeof raw.uiScale === "number" ? clampUiScale(raw.uiScale) : defaults.uiScale,
      fullscreen:
        typeof raw.fullscreen === "boolean" ? raw.fullscreen : defaults.fullscreen,
    };
  } catch {
    return defaults;
  }
}

export function saveClientConfig(options: Readonly<ClientOptions>, explicitPath?: string): boolean {
  if (!explicitPath && isHeadlessDummy()) {
    return false;
  }
  const filePath = explicitPath ?? resolveClientConfigPath();
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const payload: ClientOptions = {
      showTileBorders: Boolean(options.showTileBorders),
      showNationalBorders: Boolean(options.showNationalBorders),
      showMinimap: Boolean(options.showMinimap),
      transparentPlanningArrows: Boolean(options.transparentPlanningArrows),
      showMovementTrails: Boolean(options.showMovementTrails),
      soundEnabled: Boolean(options.soundEnabled),
      soundVolume: clampSoundVolume(options.soundVolume),
      uiScale: clampUiScale(options.uiScale),
      fullscreen: Boolean(options.fullscreen),
    };
    writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// Setup Screen Preferences (New Game, AI Tournament, World Generator)
// ============================================================================

export interface MapSetupPrefs {
  readonly mapScript: MapScriptId;
  readonly mapSize: MapSizeId;
  readonly worldShape: WorldShapeId;
  readonly worldAge: WorldAgeId;
  readonly temperature: TemperatureId;
  readonly rainfall: RainfallId;
  readonly seaLevel: SeaLevelId;
  readonly resources: ResourceDensityId;
  readonly startBalance: StartBalanceId;
}

export interface NewGamePrefs extends MapSetupPrefs {
  readonly playerName: string;
  readonly nationId: NationId | null;
  readonly leaderId: LeaderId | null;
  readonly bots: number;
  readonly difficulty: DifficultyId;
  readonly maxTurns: number;
  readonly barbarians: boolean;
}

export interface TournamentSlotPref {
  readonly nationId: NationId | null;
  readonly leaderId: LeaderId | null;
}

export interface TournamentPrefs extends MapSetupPrefs {
  readonly difficulty: DifficultyId;
  readonly maxTurns: number;
  readonly barbarians: boolean;
  readonly tournamentPlayers: number;
  readonly tournamentSlots: readonly TournamentSlotPref[];
}

export interface WorldGenPrefs extends MapSetupPrefs {
  readonly players: number;
  readonly showRadius: boolean;
  readonly alwaysShowStarts: boolean;
}

export interface SetupPrefs {
  readonly newGame: NewGamePrefs;
  readonly tournament: TournamentPrefs;
  readonly worldGen: WorldGenPrefs;
}

const DEFAULT_MAP_SETUP: Readonly<MapSetupPrefs> = {
  mapScript: DEFAULT_MAPGEN_PARAMS.script,
  mapSize: "medium",
  worldShape: DEFAULT_MAPGEN_PARAMS.worldShape,
  worldAge: DEFAULT_MAPGEN_PARAMS.worldAge,
  temperature: DEFAULT_MAPGEN_PARAMS.temperature,
  rainfall: DEFAULT_MAPGEN_PARAMS.rainfall,
  seaLevel: DEFAULT_MAPGEN_PARAMS.seaLevel,
  resources: DEFAULT_MAPGEN_PARAMS.resources,
  startBalance: DEFAULT_MAPGEN_PARAMS.startBalance,
};

export const DEFAULT_NEW_GAME_PREFS: Readonly<NewGamePrefs> = {
  ...DEFAULT_MAP_SETUP,
  playerName: "Player",
  nationId: null,
  leaderId: null,
  bots: 3,
  difficulty: DEFAULT_DIFFICULTY,
  maxTurns: 250,
  barbarians: true,
};

export const DEFAULT_TOURNAMENT_PREFS: Readonly<TournamentPrefs> = {
  ...DEFAULT_MAP_SETUP,
  difficulty: DEFAULT_DIFFICULTY,
  maxTurns: 250,
  barbarians: true,
  tournamentPlayers: 4,
  tournamentSlots: Array.from({ length: 8 }, () => ({ nationId: null, leaderId: null })),
};

export const DEFAULT_WORLDGEN_PREFS: Readonly<WorldGenPrefs> = {
  ...DEFAULT_MAP_SETUP,
  players: MAP_SIZE_PRESETS.medium.recommendedPlayers,
  showRadius: false,
  alwaysShowStarts: false,
};

export function resolveSetupConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg && xdg.length > 0 ? xdg : join(homedir(), ".config");
  return join(base, "arete", "setup.json");
}

function pickOneOf<T extends string>(val: unknown, list: readonly T[], fallback: T): T {
  return typeof val === "string" && (list as readonly string[]).includes(val) ? (val as T) : fallback;
}

function pickNation(val: unknown): NationId | null {
  return typeof val === "string" && (NATION_IDS as readonly string[]).includes(val) ? (val as NationId) : null;
}

function pickLeader(val: unknown, nationId: NationId | null): LeaderId | null {
  if (!nationId || typeof val !== "string") return null;
  const leader = LEADERS[val as LeaderId];
  return leader && leader.nationId === nationId ? (val as LeaderId) : null;
}

function parseMapSetup(raw: Record<string, unknown> | undefined): MapSetupPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_MAP_SETUP };
  return {
    mapScript: pickOneOf(raw.mapScript, MAP_SCRIPT_IDS, DEFAULT_MAP_SETUP.mapScript),
    mapSize: pickOneOf(raw.mapSize, MAP_SIZE_IDS, DEFAULT_MAP_SETUP.mapSize),
    worldShape: pickOneOf(raw.worldShape, WORLD_SHAPE_IDS, DEFAULT_MAP_SETUP.worldShape),
    worldAge: pickOneOf(raw.worldAge, WORLD_AGE_IDS, DEFAULT_MAP_SETUP.worldAge),
    temperature: pickOneOf(raw.temperature, TEMPERATURE_IDS, DEFAULT_MAP_SETUP.temperature),
    rainfall: pickOneOf(raw.rainfall, RAINFALL_IDS, DEFAULT_MAP_SETUP.rainfall),
    seaLevel: pickOneOf(raw.seaLevel, SEA_LEVEL_IDS, DEFAULT_MAP_SETUP.seaLevel),
    resources: pickOneOf(raw.resources, RESOURCE_DENSITY_IDS, DEFAULT_MAP_SETUP.resources),
    startBalance: pickOneOf(raw.startBalance, START_BALANCE_IDS, DEFAULT_MAP_SETUP.startBalance),
  };
}

function cloneDefaultSetupPrefs(): SetupPrefs {
  return {
    newGame: { ...DEFAULT_NEW_GAME_PREFS },
    tournament: {
      ...DEFAULT_TOURNAMENT_PREFS,
      tournamentSlots: DEFAULT_TOURNAMENT_PREFS.tournamentSlots.map((s) => ({ ...s })),
    },
    worldGen: { ...DEFAULT_WORLDGEN_PREFS },
  };
}

export function loadSetupPrefs(explicitPath?: string): SetupPrefs {
  const defaults = cloneDefaultSetupPrefs();
  if (!explicitPath && isHeadlessDummy()) {
    return defaults;
  }
  const filePath = explicitPath ?? resolveSetupConfigPath();
  if (!existsSync(filePath)) {
    return defaults;
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const rawNg = raw.newGame as Record<string, unknown> | undefined;
    const ngNation = pickNation(rawNg?.nationId);
    const newGame: NewGamePrefs = {
      ...parseMapSetup(rawNg),
      playerName:
        typeof rawNg?.playerName === "string" && rawNg.playerName.trim().length > 0
          ? rawNg.playerName.slice(0, 24)
          : defaults.newGame.playerName,
      nationId: ngNation,
      leaderId: pickLeader(rawNg?.leaderId, ngNation),
      bots:
        typeof rawNg?.bots === "number" && Number.isInteger(rawNg.bots)
          ? Math.max(1, Math.min(7, rawNg.bots))
          : defaults.newGame.bots,
      difficulty: pickOneOf(rawNg?.difficulty, DIFFICULTY_IDS, defaults.newGame.difficulty),
      maxTurns:
        typeof rawNg?.maxTurns === "number" && Number.isInteger(rawNg.maxTurns) && rawNg.maxTurns >= 50
          ? Math.min(2000, rawNg.maxTurns)
          : defaults.newGame.maxTurns,
      barbarians: typeof rawNg?.barbarians === "boolean" ? rawNg.barbarians : defaults.newGame.barbarians,
    };

    const rawT = raw.tournament as Record<string, unknown> | undefined;
    const rawSlots = Array.isArray(rawT?.tournamentSlots) ? rawT.tournamentSlots : [];
    const tournamentSlots: TournamentSlotPref[] = Array.from({ length: 8 }, (_, idx) => {
      const s = rawSlots[idx] as Record<string, unknown> | undefined;
      const nId = pickNation(s?.nationId);
      return { nationId: nId, leaderId: pickLeader(s?.leaderId, nId) };
    });
    const tournament: TournamentPrefs = {
      ...parseMapSetup(rawT),
      difficulty: pickOneOf(rawT?.difficulty, DIFFICULTY_IDS, defaults.tournament.difficulty),
      maxTurns:
        typeof rawT?.maxTurns === "number" && Number.isInteger(rawT.maxTurns) && rawT.maxTurns >= 50
          ? Math.min(2000, rawT.maxTurns)
          : defaults.tournament.maxTurns,
      barbarians: typeof rawT?.barbarians === "boolean" ? rawT.barbarians : defaults.tournament.barbarians,
      tournamentPlayers:
        typeof rawT?.tournamentPlayers === "number" && Number.isInteger(rawT.tournamentPlayers)
          ? Math.max(2, Math.min(8, rawT.tournamentPlayers))
          : defaults.tournament.tournamentPlayers,
      tournamentSlots,
    };

    const rawWg = raw.worldGen as Record<string, unknown> | undefined;
    const worldGen: WorldGenPrefs = {
      ...parseMapSetup(rawWg),
      players:
        typeof rawWg?.players === "number" && Number.isInteger(rawWg.players)
          ? Math.max(2, Math.min(8, rawWg.players))
          : defaults.worldGen.players,
      showRadius: typeof rawWg?.showRadius === "boolean" ? rawWg.showRadius : defaults.worldGen.showRadius,
      alwaysShowStarts:
        typeof rawWg?.alwaysShowStarts === "boolean" ? rawWg.alwaysShowStarts : defaults.worldGen.alwaysShowStarts,
    };

    return { newGame, tournament, worldGen };
  } catch {
    return defaults;
  }
}

export function saveSetupPrefs(
  patch: Partial<SetupPrefs>,
  explicitPath?: string,
): boolean {
  if (!explicitPath && isHeadlessDummy()) {
    return false;
  }
  const filePath = explicitPath ?? resolveSetupConfigPath();
  try {
    const existing = loadSetupPrefs(explicitPath);
    const merged: SetupPrefs = {
      newGame: patch.newGame ? { ...patch.newGame } : existing.newGame,
      tournament: patch.tournament
        ? {
            ...patch.tournament,
            tournamentSlots: patch.tournament.tournamentSlots.map((s) => ({ ...s })),
          }
        : existing.tournament,
      worldGen: patch.worldGen ? { ...patch.worldGen } : existing.worldGen,
    };
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}
