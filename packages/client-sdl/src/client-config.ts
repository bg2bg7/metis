import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_MAPGEN_PARAMS,
  LEADERS,
  type LeaderId,
  MAP_SCRIPT_IDS,
  MAP_SIZE_IDS,
  MAP_SIZE_PRESETS,
  type MapScriptId,
  type MapSizeId,
  NATION_IDS,
  type NationId,
  RAINFALL_IDS,
  type RainfallId,
  RESOURCE_DENSITY_IDS,
  type ResourceDensityId,
  SEA_LEVEL_IDS,
  type SeaLevelId,
  START_BALANCE_IDS,
  type StartBalanceId,
  TEMPERATURE_IDS,
  type TemperatureId,
  WORLD_AGE_IDS,
  WORLD_SHAPE_IDS,
  type WorldAgeId,
  type WorldShapeId,
} from "@metis/shared";
import type { ClientOptions } from "./client-state";
import { isHeadlessDummy, userConfigDir } from "./platform";

export const DEFAULT_CLIENT_OPTIONS: Readonly<ClientOptions> = {
  showTileBorders: false,
  showNationalBorders: true,
  showMinimap: true,
  transparentPlanningArrows: false,
  showMovementTrails: true,
  animateTurnResolution: true,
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
  return join(userConfigDir(), "client.json");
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
      showTileBorders: typeof raw.showTileBorders === "boolean" ? raw.showTileBorders : defaults.showTileBorders,
      showNationalBorders:
        typeof raw.showNationalBorders === "boolean" ? raw.showNationalBorders : defaults.showNationalBorders,
      showMinimap: typeof raw.showMinimap === "boolean" ? raw.showMinimap : defaults.showMinimap,
      transparentPlanningArrows:
        typeof raw.transparentPlanningArrows === "boolean"
          ? raw.transparentPlanningArrows
          : defaults.transparentPlanningArrows,
      showMovementTrails:
        typeof raw.showMovementTrails === "boolean" ? raw.showMovementTrails : defaults.showMovementTrails,
      animateTurnResolution:
        typeof raw.animateTurnResolution === "boolean" ? raw.animateTurnResolution : defaults.animateTurnResolution,
      soundEnabled: typeof raw.soundEnabled === "boolean" ? raw.soundEnabled : defaults.soundEnabled,
      soundVolume: typeof raw.soundVolume === "number" ? clampSoundVolume(raw.soundVolume) : defaults.soundVolume,
      uiScale: typeof raw.uiScale === "number" ? clampUiScale(raw.uiScale) : defaults.uiScale,
      fullscreen: typeof raw.fullscreen === "boolean" ? raw.fullscreen : defaults.fullscreen,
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
      animateTurnResolution: Boolean(options.animateTurnResolution),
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
  readonly maxTurns: number;
  readonly barbarians: boolean;
}

export interface TournamentSlotPref {
  readonly nationId: NationId | null;
  readonly leaderId: LeaderId | null;
}

export interface TournamentPrefs extends MapSetupPrefs {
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
  maxTurns: 250,
  barbarians: true,
};

export const DEFAULT_TOURNAMENT_PREFS: Readonly<TournamentPrefs> = {
  ...DEFAULT_MAP_SETUP,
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
  return join(userConfigDir(), "setup.json");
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

export function saveSetupPrefs(patch: Partial<SetupPrefs>, explicitPath?: string): boolean {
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

// ============================================================================
// Multiplayer Preferences (Recent Servers, Last Reconnect Session, Host Options)
// ============================================================================

export interface ReconnectSessionInfo {
  readonly url: string;
  readonly playerName: string;
  readonly playerId: number;
  readonly reconnectToken: string;
  readonly savedAt: number;
}

export interface MultiplayerPrefs {
  readonly recentServers: readonly string[];
  readonly lastSession: ReconnectSessionInfo | null;
  readonly hostTurnTimerSec: number;
  readonly hostAllowSpectators: boolean;
  readonly hostBotTakeover: boolean;
}

export const DEFAULT_MULTIPLAYER_PREFS: Readonly<MultiplayerPrefs> = {
  recentServers: [],
  lastSession: null,
  hostTurnTimerSec: 0,
  hostAllowSpectators: false,
  hostBotTakeover: true,
};

const MAX_RECENT_SERVERS = 8;

export function resolveMultiplayerConfigPath(): string {
  return join(userConfigDir(), "multiplayer.json");
}

function parseReconnectSession(raw: unknown): ReconnectSessionInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.url !== "string" ||
    !o.url.trim() ||
    typeof o.playerName !== "string" ||
    typeof o.playerId !== "number" ||
    !Number.isInteger(o.playerId) ||
    typeof o.reconnectToken !== "string" ||
    !o.reconnectToken.trim() ||
    typeof o.savedAt !== "number" ||
    !Number.isFinite(o.savedAt)
  ) {
    return null;
  }
  return {
    url: o.url.trim(),
    playerName: o.playerName.slice(0, 64),
    playerId: o.playerId,
    reconnectToken: o.reconnectToken,
    savedAt: o.savedAt,
  };
}

export function loadMultiplayerPrefs(explicitPath?: string): MultiplayerPrefs {
  const defaults: MultiplayerPrefs = { ...DEFAULT_MULTIPLAYER_PREFS, recentServers: [] };
  if (!explicitPath && isHeadlessDummy()) {
    return defaults;
  }
  const filePath = explicitPath ?? resolveMultiplayerConfigPath();
  if (!existsSync(filePath)) {
    return defaults;
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
    const recentServers = Array.isArray(raw.recentServers)
      ? raw.recentServers
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim())
          .slice(0, MAX_RECENT_SERVERS)
      : [];
    const timerRaw = raw.hostTurnTimerSec;
    const hostTurnTimerSec =
      typeof timerRaw === "number" && Number.isInteger(timerRaw) && timerRaw >= 0 && timerRaw <= 3600
        ? timerRaw
        : defaults.hostTurnTimerSec;
    return {
      recentServers,
      lastSession: parseReconnectSession(raw.lastSession),
      hostTurnTimerSec,
      hostAllowSpectators:
        typeof raw.hostAllowSpectators === "boolean" ? raw.hostAllowSpectators : defaults.hostAllowSpectators,
      hostBotTakeover: typeof raw.hostBotTakeover === "boolean" ? raw.hostBotTakeover : defaults.hostBotTakeover,
    };
  } catch {
    return defaults;
  }
}

export function saveMultiplayerPrefs(patch: Partial<MultiplayerPrefs>, explicitPath?: string): boolean {
  if (!explicitPath && isHeadlessDummy()) {
    return false;
  }
  const filePath = explicitPath ?? resolveMultiplayerConfigPath();
  try {
    const existing = loadMultiplayerPrefs(explicitPath);
    const merged: MultiplayerPrefs = {
      recentServers:
        patch.recentServers !== undefined
          ? [...patch.recentServers].slice(0, MAX_RECENT_SERVERS)
          : existing.recentServers,
      lastSession: patch.lastSession !== undefined ? patch.lastSession : existing.lastSession,
      hostTurnTimerSec: patch.hostTurnTimerSec !== undefined ? patch.hostTurnTimerSec : existing.hostTurnTimerSec,
      hostAllowSpectators:
        patch.hostAllowSpectators !== undefined ? patch.hostAllowSpectators : existing.hostAllowSpectators,
      hostBotTakeover: patch.hostBotTakeover !== undefined ? patch.hostBotTakeover : existing.hostBotTakeover,
    };
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export function recordRecentServer(url: string, explicitPath?: string): boolean {
  const cleaned = url.trim();
  if (!cleaned) return false;
  const existing = loadMultiplayerPrefs(explicitPath);
  const next = [cleaned, ...existing.recentServers.filter((u) => u !== cleaned)].slice(0, MAX_RECENT_SERVERS);
  return saveMultiplayerPrefs({ recentServers: next }, explicitPath);
}

export function saveReconnectSession(session: ReconnectSessionInfo, explicitPath?: string): boolean {
  return saveMultiplayerPrefs({ lastSession: session }, explicitPath);
}

export function clearReconnectSession(explicitPath?: string): boolean {
  return saveMultiplayerPrefs({ lastSession: null }, explicitPath);
}
