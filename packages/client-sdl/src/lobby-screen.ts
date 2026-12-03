import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_MAPGEN_PARAMS,
  getLeadersForNation,
  getMapDimensionsForShape,
  LEADERS,
  type LeaderId,
  MAP_SCRIPT_IDS,
  MAP_SCRIPT_META,
  MAP_SIZE_IDS,
  MAP_SIZE_PRESETS,
  type MapGenParams,
  type MapScriptId,
  type MapSizeId,
  NATION_IDS,
  NATIONS,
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
  TRAITS,
  WORLD_AGE_IDS,
  WORLD_SHAPE_IDS,
  WORLD_SHAPE_META,
  type WorldAgeId,
  type WorldShapeId,
} from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import {
  DEFAULT_NEW_GAME_PREFS,
  DEFAULT_TOURNAMENT_PREFS,
  loadMultiplayerPrefs,
  loadSetupPrefs,
  type NewGamePrefs,
  type ReconnectSessionInfo,
  saveMultiplayerPrefs,
  saveSetupPrefs,
  type TournamentPrefs,
} from "./client-config";
import { defaultSaveDir } from "./platform";
import {
  SDLK_BACKSPACE,
  SDLK_ESCAPE,
  SDLK_F1,
  SDLK_LCTRL,
  SDLK_LSHIFT,
  SDLK_RCTRL,
  SDLK_RETURN,
  SDLK_RSHIFT,
  SDLK_TAB,
  SDLK_V,
  type Sdl3Context,
  type SdlEvent,
} from "./sdl3";
import { UI_THEME, wrapTextToWidth } from "./ui-theme";

export type MenuScreen =
  | "main_menu"
  | "new_game"
  | "ai_tournament"
  | "multiplayer_host"
  | "multiplayer_join"
  | "load_game"
  | "replays";

/** Backwards-compatible tab alias used by existing callers/tests. */
export type LobbyTab = "local" | "host" | "join" | "load";
export type LobbyMapSizeId = MapSizeId;
export type LobbyFieldId = "playerName" | "seed" | "port" | "joinUrl" | "filePath" | "spectatorToken";

export const LOBBY_MAP_SIZES = MAP_SIZE_PRESETS;

export interface DiscoveredSaveFile {
  readonly name: string;
  readonly path: string;
  readonly kind: "save" | "replay";
}

export type LobbyLaunchAction =
  | {
      readonly kind: "start_local";
      readonly playerName: string;
      readonly nationId?: NationId;
      readonly leaderId?: LeaderId;
      readonly seed: number;
      readonly width: number;
      readonly height: number;
      readonly bots: number;
      readonly mapGen: MapGenParams;
      readonly maxTurns: number;
      readonly barbarians: boolean;
      readonly wrapX?: boolean;
    }
  | {
      readonly kind: "host_server";
      readonly playerName: string;
      readonly nationId?: NationId;
      readonly leaderId?: LeaderId;
      readonly port: number;
      readonly totalPlayers: number;
      readonly bots: number;
      readonly seed: number;
      readonly width: number;
      readonly height: number;
      readonly mapGen: MapGenParams;
      readonly maxTurns: number;
      readonly barbarians: boolean;
      readonly wrapX?: boolean;
      readonly turnTimerSec?: number;
      readonly allowSpectators?: boolean;
      readonly botTakeoverOnDisconnect?: boolean;
    }
  | {
      readonly kind: "join_server";
      readonly playerName: string;
      readonly nationId?: NationId;
      readonly leaderId?: LeaderId;
      readonly url: string;
      readonly asSpectator?: boolean;
      readonly spectatorToken?: string;
      readonly reconnectToken?: string;
    }
  | {
      readonly kind: "load_save";
      readonly playerName: string;
      readonly path: string;
    }
  | {
      readonly kind: "open_replay";
      readonly path: string;
    }
  | {
      readonly kind: "start_tournament";
      readonly seed: number;
      readonly width: number;
      readonly height: number;
      readonly wrapX: boolean;
      readonly mapGen: MapGenParams;
      readonly maxTurns: number;
      readonly barbarians: boolean;
      readonly slots: readonly { readonly nationId?: NationId; readonly leaderId?: LeaderId }[];
    };

export type LobbyHit =
  | { readonly kind: "nav"; readonly screen: MenuScreen }
  | { readonly kind: "open_civilopedia" }
  | { readonly kind: "open_worldgen" }
  | { readonly kind: "quit" }
  | { readonly kind: "tab"; readonly tab: LobbyTab }
  | { readonly kind: "focus"; readonly field: LobbyFieldId }
  | { readonly kind: "randomize_seed" }
  | { readonly kind: "map_script"; readonly script: MapScriptId }
  | { readonly kind: "map_size"; readonly size: MapSizeId }
  | { readonly kind: "world_shape"; readonly value: WorldShapeId }
  | { readonly kind: "world_age"; readonly value: WorldAgeId }
  | { readonly kind: "temperature"; readonly value: TemperatureId }
  | { readonly kind: "rainfall"; readonly value: RainfallId }
  | { readonly kind: "sea_level"; readonly value: SeaLevelId }
  | { readonly kind: "resources"; readonly value: ResourceDensityId }
  | { readonly kind: "start_balance"; readonly value: StartBalanceId }
  | { readonly kind: "toggle_barbarians" }
  | { readonly kind: "cycle_max_turns" }
  | { readonly kind: "cycle_nation"; readonly delta: number }
  | { readonly kind: "cycle_leader"; readonly delta: number }
  | { readonly kind: "bots_delta"; readonly delta: number }
  | { readonly kind: "total_players_delta"; readonly delta: number }
  | { readonly kind: "tournament_players_delta"; readonly delta: number }
  | { readonly kind: "tournament_slot_nation"; readonly slot: number; readonly delta: number }
  | { readonly kind: "tournament_slot_leader"; readonly slot: number; readonly delta: number }
  | { readonly kind: "select_file"; readonly path: string }
  | { readonly kind: "refresh_files" }
  | { readonly kind: "reset_defaults" }
  | { readonly kind: "cycle_turn_timer" }
  | { readonly kind: "toggle_allow_spectators" }
  | { readonly kind: "toggle_bot_takeover" }
  | { readonly kind: "toggle_join_spectator" }
  | { readonly kind: "select_recent_server"; readonly url: string }
  | { readonly kind: "reconnect_last_session" }
  | { readonly kind: "launch" };

interface HitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: LobbyHit;
}

const MAX_TURN_PRESETS = [150, 250, 400, 1000] as const;
const TURN_TIMER_PRESETS = [0, 60, 120, 300] as const;

export function scanSaveDirectory(dir = defaultSaveDir()): DiscoveredSaveFile[] {
  if (!existsSync(dir)) return [];
  try {
    const entries = readdirSync(dir);
    const results: DiscoveredSaveFile[] = [];
    for (const name of entries) {
      if (name.endsWith(".metis-save.json")) {
        results.push({ name, path: join(dir, name), kind: "save" });
      } else if (name.endsWith(".metis-replay.json")) {
        results.push({ name, path: join(dir, name), kind: "replay" });
      }
    }
    return results.sort((a, b) => b.name.localeCompare(a.name));
  } catch {
    return [];
  }
}

function capitalize(s: string): string {
  return s.length > 0 ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/**
 * Pure, testable state controller for the Main Menu, New Game, Multiplayer, Load & Replay screens.
 */
export class LobbyController {
  screen: MenuScreen = "main_menu";
  focusedField: LobbyFieldId | null = null;
  playerName = "Player";
  nationId: NationId | null = null; // null = Random
  leaderId: LeaderId | null = null; // null = Random
  seedText = "";

  // Map Generation parameters
  mapScript: MapScriptId = DEFAULT_MAPGEN_PARAMS.script;
  mapSize: MapSizeId = "medium";
  worldShape: WorldShapeId = DEFAULT_MAPGEN_PARAMS.worldShape;
  worldAge: WorldAgeId = DEFAULT_MAPGEN_PARAMS.worldAge;
  temperature: TemperatureId = DEFAULT_MAPGEN_PARAMS.temperature;
  rainfall: RainfallId = DEFAULT_MAPGEN_PARAMS.rainfall;
  seaLevel: SeaLevelId = DEFAULT_MAPGEN_PARAMS.seaLevel;
  resources: ResourceDensityId = DEFAULT_MAPGEN_PARAMS.resources;
  startBalance: StartBalanceId = DEFAULT_MAPGEN_PARAMS.startBalance;

  // Match Rules
  bots = 3;
  maxTurns = 250;
  barbarians = true;

  // AI Tournament
  tournamentPlayers = 4;
  tournamentSlots: Array<{ nationId: NationId | null; leaderId: LeaderId | null }> = Array.from({ length: 8 }, () => ({
    nationId: null,
    leaderId: null,
  }));

  // Multiplayer
  hostPortText = "7777";
  hostTotalPlayers = 2;
  hostBots = 0;
  hostTurnTimerSec = 0;
  hostAllowSpectators = false;
  hostBotTakeover = true;
  joinUrl = "ws://127.0.0.1:7777/ws";
  joinAsSpectator = false;
  joinSpectatorToken = "";
  recentServers: string[] = [];
  lastReconnectSession: ReconnectSessionInfo | null = null;

  // Load / Replay
  filePath = "";
  saveDir = defaultSaveDir();
  discoveredFiles: DiscoveredSaveFile[] = [];
  statusMessage = "Select an option to begin.";

  // Per-screen persisted setup snapshots
  private readonly prefsPath?: string;
  private activeSetupSnapshot: "new_game" | "ai_tournament" = "new_game";
  private newGamePrefs: NewGamePrefs;
  private tournamentPrefs: TournamentPrefs;

  constructor(saveDir = defaultSaveDir(), prefsPath?: string) {
    this.saveDir = saveDir;
    this.prefsPath = prefsPath;
    const loaded = loadSetupPrefs(prefsPath);
    this.newGamePrefs = { ...loaded.newGame };
    this.tournamentPrefs = {
      ...loaded.tournament,
      tournamentSlots: loaded.tournament.tournamentSlots.map((s) => ({ ...s })),
    };
    this.applyNewGamePrefs(this.newGamePrefs);
    this.tournamentPlayers = this.tournamentPrefs.tournamentPlayers;
    this.tournamentSlots = this.tournamentPrefs.tournamentSlots.map((s) => ({ ...s }));
    this.refreshMultiplayerPrefs();
    this.refreshFiles();
  }

  refreshMultiplayerPrefs(): void {
    const mp = loadMultiplayerPrefs();
    this.recentServers = [...mp.recentServers];
    this.lastReconnectSession = mp.lastSession;
    this.hostTurnTimerSec = mp.hostTurnTimerSec;
    this.hostAllowSpectators = mp.hostAllowSpectators;
    this.hostBotTakeover = mp.hostBotTakeover;
  }

  private applyNewGamePrefs(p: NewGamePrefs): void {
    this.playerName = p.playerName;
    this.nationId = p.nationId;
    this.leaderId = p.leaderId;
    this.mapScript = p.mapScript;
    this.mapSize = p.mapSize;
    this.worldShape = p.worldShape;
    this.worldAge = p.worldAge;
    this.temperature = p.temperature;
    this.rainfall = p.rainfall;
    this.seaLevel = p.seaLevel;
    this.resources = p.resources;
    this.startBalance = p.startBalance;
    this.bots = p.bots;
    this.maxTurns = p.maxTurns;
    this.barbarians = p.barbarians;
  }

  private applyTournamentPrefs(p: TournamentPrefs): void {
    this.mapScript = p.mapScript;
    this.mapSize = p.mapSize;
    this.worldShape = p.worldShape;
    this.worldAge = p.worldAge;
    this.temperature = p.temperature;
    this.rainfall = p.rainfall;
    this.seaLevel = p.seaLevel;
    this.resources = p.resources;
    this.startBalance = p.startBalance;
    this.maxTurns = p.maxTurns;
    this.barbarians = p.barbarians;
    this.tournamentPlayers = p.tournamentPlayers;
    this.tournamentSlots = p.tournamentSlots.map((s) => ({ ...s }));
  }

  persistCurrentScreenPrefs(): void {
    if (this.screen === "new_game") {
      this.newGamePrefs = {
        playerName: this.playerName,
        nationId: this.nationId,
        leaderId: this.leaderId,
        mapScript: this.mapScript,
        mapSize: this.mapSize,
        worldShape: this.worldShape,
        worldAge: this.worldAge,
        temperature: this.temperature,
        rainfall: this.rainfall,
        seaLevel: this.seaLevel,
        resources: this.resources,
        startBalance: this.startBalance,
        bots: this.bots,
        maxTurns: this.maxTurns,
        barbarians: this.barbarians,
      };
      saveSetupPrefs({ newGame: this.newGamePrefs }, this.prefsPath);
    } else if (this.screen === "ai_tournament") {
      this.tournamentPrefs = {
        mapScript: this.mapScript,
        mapSize: this.mapSize,
        worldShape: this.worldShape,
        worldAge: this.worldAge,
        temperature: this.temperature,
        rainfall: this.rainfall,
        seaLevel: this.seaLevel,
        resources: this.resources,
        startBalance: this.startBalance,
        maxTurns: this.maxTurns,
        barbarians: this.barbarians,
        tournamentPlayers: this.tournamentPlayers,
        tournamentSlots: this.tournamentSlots.map((s) => ({ ...s })),
      };
      saveSetupPrefs({ tournament: this.tournamentPrefs }, this.prefsPath);
    }
  }

  resetCurrentScreenDefaults(): void {
    if (this.screen === "new_game") {
      this.newGamePrefs = { ...DEFAULT_NEW_GAME_PREFS };
      this.applyNewGamePrefs(this.newGamePrefs);
      this.seedText = "";
      saveSetupPrefs({ newGame: this.newGamePrefs }, this.prefsPath);
      this.statusMessage = "New Game settings reset to defaults.";
    } else if (this.screen === "ai_tournament") {
      this.tournamentPrefs = {
        ...DEFAULT_TOURNAMENT_PREFS,
        tournamentSlots: DEFAULT_TOURNAMENT_PREFS.tournamentSlots.map((s) => ({ ...s })),
      };
      this.applyTournamentPrefs(this.tournamentPrefs);
      this.seedText = "";
      saveSetupPrefs({ tournament: this.tournamentPrefs }, this.prefsPath);
      this.statusMessage = "AI Tournament settings reset to defaults.";
    }
  }

  /** Legacy tab getter mapped from `screen`. */
  get tab(): LobbyTab {
    if (this.screen === "multiplayer_host") return "host";
    if (this.screen === "multiplayer_join") return "join";
    if (this.screen === "load_game" || this.screen === "replays") return "load";
    return "local";
  }

  getMapGenParams(): MapGenParams {
    return {
      script: this.mapScript,
      worldShape: this.worldShape,
      worldAge: this.worldAge,
      temperature: this.temperature,
      rainfall: this.rainfall,
      seaLevel: this.seaLevel,
      resources: this.resources,
      startBalance: this.startBalance,
    };
  }

  navigate(screen: MenuScreen): void {
    this.persistCurrentScreenPrefs();
    this.screen = screen;
    this.focusedField = null;
    if (screen === "new_game" && this.activeSetupSnapshot !== "new_game") {
      this.applyNewGamePrefs(this.newGamePrefs);
      this.activeSetupSnapshot = "new_game";
    } else if (screen === "ai_tournament" && this.activeSetupSnapshot !== "ai_tournament") {
      this.applyTournamentPrefs(this.tournamentPrefs);
      this.activeSetupSnapshot = "ai_tournament";
    } else if (screen === "load_game" || screen === "replays") {
      this.refreshFiles();
      const filtered = this.getFilteredFiles();
      if (filtered.length > 0 && !filtered.some((f) => f.path === this.filePath)) {
        this.filePath = filtered[0]!.path;
      }
    }
    this.statusMessage =
      screen === "main_menu"
        ? "Select an option to begin."
        : screen === "new_game"
          ? "Configure match rules and map generation."
          : screen === "multiplayer_host"
            ? "Configure map and host a WebSocket server."
            : screen === "multiplayer_join"
              ? "Enter a WebSocket server URL to join."
              : screen === "replays"
                ? "Choose a deterministic .metis-replay.json log."
                : "Choose a saved .metis-save.json game.";
  }

  /** Legacy tab setter for backwards compatibility. */
  setTab(tab: LobbyTab): void {
    if (tab === "local") this.navigate("new_game");
    else if (tab === "host") this.navigate("multiplayer_host");
    else if (tab === "join") this.navigate("multiplayer_join");
    else this.navigate("load_game");
  }

  getFilteredFiles(): DiscoveredSaveFile[] {
    if (this.screen === "replays") {
      return this.discoveredFiles.filter((f) => f.kind === "replay");
    }
    if (this.screen === "load_game") {
      const saves = this.discoveredFiles.filter((f) => f.kind === "save");
      return saves.length > 0 ? saves : this.discoveredFiles;
    }
    return this.discoveredFiles;
  }

  refreshFiles(): void {
    this.discoveredFiles = scanSaveDirectory(this.saveDir);
    const filtered = this.getFilteredFiles();
    if (!this.filePath && filtered.length > 0) {
      this.filePath = filtered[0]!.path;
    }
  }

  randomizeSeed(): void {
    this.seedText = String(Math.floor(Math.random() * 999999) + 1);
  }

  adjustBots(delta: number): void {
    if (this.screen === "multiplayer_host") {
      this.hostBots = Math.max(0, Math.min(this.hostTotalPlayers - 1, this.hostBots + delta));
    } else {
      this.bots = Math.max(1, Math.min(7, this.bots + delta));
    }
  }

  adjustTotalPlayers(delta: number): void {
    this.hostTotalPlayers = Math.max(2, Math.min(8, this.hostTotalPlayers + delta));
    if (this.hostBots >= this.hostTotalPlayers) {
      this.hostBots = this.hostTotalPlayers - 1;
    }
  }

  cycleMaxTurns(): void {
    const idx = MAX_TURN_PRESETS.indexOf(this.maxTurns as (typeof MAX_TURN_PRESETS)[number]);
    const nextIdx = (idx + 1) % MAX_TURN_PRESETS.length;
    this.maxTurns = MAX_TURN_PRESETS[nextIdx]!;
  }

  cycleNation(delta: number): void {
    const options: Array<NationId | null> = [null, ...NATION_IDS];
    const idx = options.indexOf(this.nationId);
    const nextIdx = (idx + delta + options.length) % options.length;
    this.nationId = options[nextIdx] ?? null;
    if (this.nationId) {
      const leaders = getLeadersForNation(this.nationId);
      this.leaderId = leaders[0]?.id ?? null;
    } else {
      this.leaderId = null;
    }
  }

  cycleLeader(delta: number): void {
    if (!this.nationId) {
      this.leaderId = null;
      return;
    }
    const leaders = getLeadersForNation(this.nationId);
    const ids: Array<LeaderId | null> = leaders.map((l) => l.id);
    const idx = ids.indexOf(this.leaderId);
    const nextIdx = (idx + delta + ids.length) % ids.length;
    this.leaderId = ids[nextIdx] ?? null;
  }

  appendText(text: string): void {
    if (!this.focusedField || !text) return;
    switch (this.focusedField) {
      case "playerName":
        if (this.playerName.length < 24) this.playerName += text;
        break;
      case "seed": {
        const digits = text.replace(/[^0-9]/g, "");
        if (digits && this.seedText.length < 9) this.seedText += digits;
        break;
      }
      case "port": {
        const digits = text.replace(/[^0-9]/g, "");
        if (digits && this.hostPortText.length < 5) this.hostPortText += digits;
        break;
      }
      case "joinUrl":
        if (this.joinUrl.length < 96) this.joinUrl += text;
        break;
      case "filePath":
        if (this.filePath.length < 160) this.filePath += text;
        break;
      case "spectatorToken":
        if (this.joinSpectatorToken.length < 96) this.joinSpectatorToken += text;
        break;
    }
  }

  backspace(): void {
    if (!this.focusedField) return;
    switch (this.focusedField) {
      case "playerName":
        this.playerName = this.playerName.slice(0, -1);
        break;
      case "seed":
        this.seedText = this.seedText.slice(0, -1);
        break;
      case "port":
        this.hostPortText = this.hostPortText.slice(0, -1);
        break;
      case "joinUrl":
        this.joinUrl = this.joinUrl.slice(0, -1);
        break;
      case "filePath":
        this.filePath = this.filePath.slice(0, -1);
        break;
      case "spectatorToken":
        this.joinSpectatorToken = this.joinSpectatorToken.slice(0, -1);
        break;
    }
  }

  buildLaunchAction(): LobbyLaunchAction | null {
    if (this.screen === "main_menu") return null;

    const name = this.playerName.trim() || "Player";
    const dims = getMapDimensionsForShape(this.mapSize, this.worldShape);
    const parsedSeed = Number.parseInt(this.seedText.trim(), 10);
    const seed = Number.isInteger(parsedSeed) && parsedSeed >= 1 ? parsedSeed : Math.floor(Math.random() * 999999) + 1;
    const mapGen = this.getMapGenParams();

    const nationPatch = {
      ...(this.nationId ? { nationId: this.nationId } : {}),
      ...(this.leaderId ? { leaderId: this.leaderId } : {}),
    };

    if (this.screen === "new_game") {
      return {
        kind: "start_local",
        playerName: name,
        ...nationPatch,
        seed,
        width: dims.width,
        height: dims.height,
        bots: this.bots,
        mapGen,
        maxTurns: this.maxTurns,
        barbarians: this.barbarians,
        wrapX: dims.wrapX,
      };
    }

    if (this.screen === "ai_tournament") {
      const slots = this.tournamentSlots.slice(0, this.tournamentPlayers).map((s) => ({
        ...(s.nationId ? { nationId: s.nationId } : {}),
        ...(s.leaderId ? { leaderId: s.leaderId } : {}),
      }));
      return {
        kind: "start_tournament",
        seed,
        width: dims.width,
        height: dims.height,
        wrapX: dims.wrapX,
        mapGen,
        maxTurns: this.maxTurns,
        barbarians: this.barbarians,
        slots,
      };
    }

    if (this.screen === "multiplayer_host") {
      const port = Number.parseInt(this.hostPortText, 10);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        this.statusMessage = "Port must be between 1024 and 65535.";
        return null;
      }
      return {
        kind: "host_server",
        playerName: name,
        ...nationPatch,
        port,
        totalPlayers: this.hostTotalPlayers,
        bots: this.hostBots,
        seed,
        width: dims.width,
        height: dims.height,
        mapGen,
        maxTurns: this.maxTurns,
        barbarians: this.barbarians,
        wrapX: dims.wrapX,
        turnTimerSec: this.hostTurnTimerSec,
        allowSpectators: this.hostAllowSpectators,
        botTakeoverOnDisconnect: this.hostBotTakeover,
      };
    }

    if (this.screen === "load_game" || this.screen === "replays") {
      const path = this.filePath.trim();
      if (!path) {
        this.statusMessage = "Enter or select a .metis-save.json or .metis-replay.json file.";
        return null;
      }
      if (this.screen === "replays" || path.endsWith(".metis-replay.json")) {
        return { kind: "open_replay", path };
      }
      return { kind: "load_save", playerName: name, path };
    }

    const url = this.joinUrl.trim();
    if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
      this.statusMessage = "Server URL must start with ws:// or wss://";
      return null;
    }
    return {
      kind: "join_server",
      playerName: name,
      ...nationPatch,
      url,
      ...(this.joinAsSpectator ? { asSpectator: true } : {}),
      ...(this.joinAsSpectator && this.joinSpectatorToken.trim()
        ? { spectatorToken: this.joinSpectatorToken.trim() }
        : {}),
    };
  }

  handleHit(hit: LobbyHit): {
    quit: boolean;
    launch: LobbyLaunchAction | null;
    openCivilopedia?: boolean;
    openWorldGen?: boolean;
  } {
    switch (hit.kind) {
      case "nav":
        this.navigate(hit.screen);
        return { quit: false, launch: null };
      case "quit":
        return { quit: true, launch: null };
      case "tab":
        this.setTab(hit.tab);
        return { quit: false, launch: null };
      case "focus":
        this.focusedField = hit.field;
        return { quit: false, launch: null };
      case "randomize_seed":
        this.randomizeSeed();
        return { quit: false, launch: null };
      case "map_script":
        this.mapScript = hit.script;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "map_size":
        this.mapSize = hit.size;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "world_shape":
        this.worldShape = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "world_age":
        this.worldAge = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "temperature":
        this.temperature = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "rainfall":
        this.rainfall = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "sea_level":
        this.seaLevel = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "resources":
        this.resources = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "start_balance":
        this.startBalance = hit.value;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "toggle_barbarians":
        this.barbarians = !this.barbarians;
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "cycle_max_turns":
        this.cycleMaxTurns();
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "cycle_nation":
        this.cycleNation(hit.delta);
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "cycle_leader":
        this.cycleLeader(hit.delta);
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "bots_delta":
        this.adjustBots(hit.delta);
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "total_players_delta":
        this.adjustTotalPlayers(hit.delta);
        return { quit: false, launch: null };
      case "tournament_players_delta":
        this.tournamentPlayers = Math.max(2, Math.min(8, this.tournamentPlayers + hit.delta));
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: null };
      case "tournament_slot_nation": {
        const slot = this.tournamentSlots[hit.slot];
        if (slot) {
          const opts: Array<NationId | null> = [null, ...NATION_IDS];
          const idx = opts.indexOf(slot.nationId);
          slot.nationId = opts[(idx + hit.delta + opts.length) % opts.length] ?? null;
          slot.leaderId = slot.nationId ? (getLeadersForNation(slot.nationId)[0]?.id ?? null) : null;
          this.persistCurrentScreenPrefs();
        }
        return { quit: false, launch: null };
      }
      case "tournament_slot_leader": {
        const slot = this.tournamentSlots[hit.slot];
        if (slot?.nationId) {
          const leaders = getLeadersForNation(slot.nationId).map((l) => l.id);
          if (leaders.length > 0) {
            const idx = slot.leaderId ? Math.max(0, leaders.indexOf(slot.leaderId)) : 0;
            slot.leaderId = leaders[(idx + hit.delta + leaders.length) % leaders.length] ?? leaders[0]!;
            this.persistCurrentScreenPrefs();
          }
        }
        return { quit: false, launch: null };
      }
      case "select_file":
        this.filePath = hit.path;
        return { quit: false, launch: null };
      case "refresh_files":
        this.refreshFiles();
        return { quit: false, launch: null };
      case "reset_defaults":
        this.resetCurrentScreenDefaults();
        return { quit: false, launch: null };
      case "cycle_turn_timer": {
        const idx = TURN_TIMER_PRESETS.indexOf(this.hostTurnTimerSec as (typeof TURN_TIMER_PRESETS)[number]);
        this.hostTurnTimerSec = TURN_TIMER_PRESETS[(idx + 1) % TURN_TIMER_PRESETS.length]!;
        saveMultiplayerPrefs({ hostTurnTimerSec: this.hostTurnTimerSec });
        return { quit: false, launch: null };
      }
      case "toggle_allow_spectators":
        this.hostAllowSpectators = !this.hostAllowSpectators;
        saveMultiplayerPrefs({ hostAllowSpectators: this.hostAllowSpectators });
        return { quit: false, launch: null };
      case "toggle_bot_takeover":
        this.hostBotTakeover = !this.hostBotTakeover;
        saveMultiplayerPrefs({ hostBotTakeover: this.hostBotTakeover });
        return { quit: false, launch: null };
      case "toggle_join_spectator":
        this.joinAsSpectator = !this.joinAsSpectator;
        return { quit: false, launch: null };
      case "select_recent_server":
        this.joinUrl = hit.url;
        this.statusMessage = `Selected server: ${hit.url}`;
        return { quit: false, launch: null };
      case "reconnect_last_session": {
        const s = this.lastReconnectSession;
        if (!s) return { quit: false, launch: null };
        return {
          quit: false,
          launch: {
            kind: "join_server",
            playerName: s.playerName,
            url: s.url,
            reconnectToken: s.reconnectToken,
          },
        };
      }
      case "launch":
        this.persistCurrentScreenPrefs();
        return { quit: false, launch: this.buildLaunchAction() };
      case "open_civilopedia":
        return { quit: false, launch: null, openCivilopedia: true };
      case "open_worldgen":
        return { quit: false, launch: null, openWorldGen: true };
    }
  }

  private ctrlDown = false;
  private shiftDown = false;

  processEvents(
    events: readonly SdlEvent[],
    renderer: LobbyRenderer,
    getClipboardText?: () => string,
  ): { quit: boolean; launch: LobbyLaunchAction | null; openCivilopedia?: boolean; openWorldGen?: boolean } {
    for (const ev of events) {
      if (ev.type === "quit") return { quit: true, launch: null };
      if (ev.type === "key_up") {
        if (ev.key === SDLK_LCTRL || ev.key === SDLK_RCTRL) this.ctrlDown = false;
        if (ev.key === SDLK_LSHIFT || ev.key === SDLK_RSHIFT) this.shiftDown = false;
        continue;
      }
      if (ev.type === "text_input") {
        this.appendText(ev.text);
      } else if (ev.type === "key_down") {
        if (ev.key === SDLK_LCTRL || ev.key === SDLK_RCTRL) {
          this.ctrlDown = true;
          continue;
        }
        if (ev.key === SDLK_LSHIFT || ev.key === SDLK_RSHIFT) {
          this.shiftDown = true;
          continue;
        }
        if (this.ctrlDown && ev.key === SDLK_V && !ev.repeat) {
          const clip = getClipboardText?.() ?? "";
          if (clip.length > 0 && this.focusedField) {
            this.appendText(clip);
          }
          continue;
        }
        if (ev.key === SDLK_TAB && !ev.repeat) {
          const fields = renderer.getFocusableFields();
          if (fields.length > 0) {
            const idx = this.focusedField ? fields.indexOf(this.focusedField) : -1;
            const nextIdx =
              idx < 0
                ? this.shiftDown
                  ? fields.length - 1
                  : 0
                : (((idx + (this.shiftDown ? -1 : 1)) % fields.length) + fields.length) % fields.length;
            this.focusedField = fields[nextIdx] ?? null;
          }
          continue;
        }
        if (ev.key === SDLK_F1 && !ev.repeat) {
          return { quit: false, launch: null, openCivilopedia: true };
        } else if (ev.key === SDLK_BACKSPACE) {
          this.backspace();
        } else if (ev.key === SDLK_ESCAPE && !ev.repeat) {
          if (this.focusedField) {
            this.focusedField = null;
          } else if (this.screen !== "main_menu") {
            this.navigate("main_menu");
          }
        } else if (ev.key === SDLK_RETURN && !ev.repeat) {
          const launch = this.buildLaunchAction();
          if (launch) return { quit: false, launch };
        }
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = renderer.hitTest(ev.x, ev.y);
        if (hit) {
          const res = this.handleHit(hit);
          if (res.quit || res.launch || res.openCivilopedia || res.openWorldGen) return res;
        } else {
          this.focusedField = null;
        }
      }
    }
    return { quit: false, launch: null };
  }
}

export class LobbyRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: HitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): LobbyHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
      }
    }
    return null;
  }

  getFocusableFields(): LobbyFieldId[] {
    const fields: LobbyFieldId[] = [];
    for (const b of this.hitBoxes) {
      if (b.hit.kind === "focus" && !fields.includes(b.hit.field)) {
        fields.push(b.hit.field);
      }
    }
    return fields;
  }

  private drawBtn(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    bg: [number, number, number],
    border: [number, number, number],
    hit: LobbyHit,
    drawText: DrawTextFn,
    _textOffsetX = 10,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    const variant = h <= 26 ? "small" : "body";
    drawText(label, x + 5, y, 240, 245, 255, variant, {
      maxWidth: Math.max(8, w - 10),
      align: "center",
      centerHeight: h,
      shrinkToFit: true,
    });
    this.hitBoxes.push({ x, y, w, h, hit });
  }

  private drawTextField(
    x: number,
    y: number,
    w: number,
    labelW: number,
    label: string,
    value: string,
    focused: boolean,
    field: LobbyFieldId,
    drawText: DrawTextFn,
    placeholder?: string,
  ): void {
    drawText(label, x, y, 195, 210, 232, "body", {
      maxWidth: Math.max(40, labelW - 6),
      centerHeight: 28,
      shrinkToFit: true,
    });
    const fx = x + labelW;
    const fw = Math.max(60, w - labelW);
    this.sdl.setDrawColor(focused ? 34 : 20, focused ? 46 : 26, focused ? 68 : 40, 255);
    this.sdl.fillRect(fx, y, fw, 28);
    this.sdl.setDrawColor(focused ? 125 : 70, focused ? 190 : 90, focused ? 255 : 124, 255);
    this.sdl.drawRect(fx, y, fw, 28);
    const showingPlaceholder = !focused && !value && Boolean(placeholder);
    const display = focused ? `${value}_` : value || placeholder || "";
    drawText(
      display,
      fx + 8,
      y,
      showingPlaceholder ? 132 : 245,
      showingPlaceholder ? 148 : 248,
      showingPlaceholder ? 174 : 255,
      "small",
      { maxWidth: Math.max(20, fw - 16), centerHeight: 28 },
    );
    this.hitBoxes.push({ x: fx, y, w: fw, h: 28, hit: { kind: "focus", field } });
  }

  private drawOptionRow<T extends string>(
    x: number,
    y: number,
    w: number,
    labelW: number,
    label: string,
    options: readonly T[],
    current: T,
    formatLabel: (v: T) => string,
    makeHit: (v: T) => LobbyHit,
    drawText: DrawTextFn,
  ): void {
    drawText(label, x, y + 5, 190, 208, 232);
    const areaX = x + labelW;
    const areaW = w - labelW;
    const gap = 6;
    const btnW = Math.floor((areaW - gap * (options.length - 1)) / options.length);
    for (let i = 0; i < options.length; i++) {
      const opt = options[i]!;
      const active = opt === current;
      this.drawBtn(
        areaX + i * (btnW + gap),
        y,
        btnW,
        28,
        formatLabel(opt),
        active ? [42, 86, 76] : [26, 34, 50],
        active ? [115, 224, 178] : [68, 84, 114],
        makeHit(opt),
        drawText,
        8,
      );
    }
  }

  private renderMapGenPanel(lobby: LobbyController, x: number, y: number, w: number, drawText: DrawTextFn): void {
    const labelW = 112;
    drawText("MAP GENERATION", x, y, 250, 225, 150);
    y += 26;

    // Map Script (2 clean rows so all 5 script names fit without clipping)
    const scriptRow1 = MAP_SCRIPT_IDS.slice(0, 3);
    const scriptRow2 = MAP_SCRIPT_IDS.slice(3);
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "Map Script:",
      scriptRow1,
      lobby.mapScript,
      (id) => MAP_SCRIPT_META[id].name,
      (script) => ({ kind: "map_script", script }),
      drawText,
    );
    y += 32;
    if (scriptRow2.length > 0) {
      this.drawOptionRow(
        x,
        y,
        w,
        labelW,
        "",
        scriptRow2,
        lobby.mapScript,
        (id) => MAP_SCRIPT_META[id].name,
        (script) => ({ kind: "map_script", script }),
        drawText,
      );
      y += 34;
    } else {
      y += 6;
    }

    // Map Size
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "Map Size:",
      MAP_SIZE_IDS,
      lobby.mapSize,
      (id) => MAP_SIZE_PRESETS[id].shortLabel,
      (size) => ({ kind: "map_size", size }),
      drawText,
    );
    y += 38;

    // Seed + Randomize
    this.drawTextField(
      x,
      y,
      w - 86,
      labelW,
      "Map Seed:",
      lobby.seedText,
      lobby.focusedField === "seed",
      "seed",
      drawText,
      "Random (unset)",
    );
    this.drawBtn(
      x + w - 78,
      y,
      78,
      28,
      "Random",
      [44, 58, 84],
      [120, 155, 210],
      { kind: "randomize_seed" },
      drawText,
      10,
    );
    y += 38;

    // World Age
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "World Age:",
      WORLD_AGE_IDS,
      lobby.worldAge,
      capitalize,
      (value) => ({ kind: "world_age", value }),
      drawText,
    );
    y += 38;

    // Temperature
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "Temperature:",
      TEMPERATURE_IDS,
      lobby.temperature,
      capitalize,
      (value) => ({ kind: "temperature", value }),
      drawText,
    );
    y += 38;

    // Rainfall
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "Rainfall:",
      RAINFALL_IDS,
      lobby.rainfall,
      capitalize,
      (value) => ({ kind: "rainfall", value }),
      drawText,
    );
    y += 38;

    // Sea / Water Level
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      lobby.mapScript === "lakes" ? "Water Level:" : "Sea Level:",
      SEA_LEVEL_IDS,
      lobby.seaLevel,
      capitalize,
      (value) => ({ kind: "sea_level", value }),
      drawText,
    );
    y += 38;

    // Resources
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "Resources:",
      RESOURCE_DENSITY_IDS,
      lobby.resources,
      capitalize,
      (value) => ({ kind: "resources", value }),
      drawText,
    );
    y += 38;

    // Start Balance
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "Start Balance:",
      START_BALANCE_IDS,
      lobby.startBalance,
      capitalize,
      (value) => ({ kind: "start_balance", value }),
      drawText,
    );
    y += 38;

    // World Shape
    this.drawOptionRow(
      x,
      y,
      w,
      labelW,
      "World Shape:",
      WORLD_SHAPE_IDS,
      lobby.worldShape,
      (id) => WORLD_SHAPE_META[id].shortLabel,
      (value) => ({ kind: "world_shape", value }),
      drawText,
    );
  }

  private renderMainMenu(lobby: LobbyController, viewportW: number, viewportH: number, drawText: DrawTextFn): void {
    const sdl = this.sdl;
    const cardW = Math.min(460, viewportW - 40);
    const cardH = Math.min(568, viewportH - 40);
    const cx = Math.floor((viewportW - cardW) / 2);
    const cy = Math.floor((viewportH - cardH) / 2);

    // Subtle drop shadow + Imperial Slate & Gold Main Menu card
    sdl.setDrawColor(2, 4, 8, 180);
    sdl.fillRect(cx + 5, cy + 6, cardW, cardH);

    sdl.setDrawColor(UI_THEME.panelBg[0], UI_THEME.panelBg[1], UI_THEME.panelBg[2], 255);
    sdl.fillRect(cx, cy, cardW, cardH);
    sdl.setDrawColor(UI_THEME.headerBg[0], UI_THEME.headerBg[1], UI_THEME.headerBg[2], 255);
    sdl.fillRect(cx + 1, cy + 1, cardW - 2, 88);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 240);
    sdl.fillRect(cx + 1, cy + 1, cardW - 2, 3);
    sdl.setDrawColor(UI_THEME.borderOuter[0], UI_THEME.borderOuter[1], UI_THEME.borderOuter[2], 255);
    sdl.drawRect(cx, cy, cardW, cardH);

    drawText(
      "A R E T E",
      cx + 32,
      cy + 20,
      UI_THEME.titleGold[0],
      UI_THEME.titleGold[1],
      UI_THEME.titleGold[2],
      "title",
    );
    drawText(
      "WeGo Grand Strategy — Native SDL3 Client",
      cx + 32,
      cy + 58,
      UI_THEME.textSecondary[0],
      UI_THEME.textSecondary[1],
      UI_THEME.textSecondary[2],
      "small",
    );

    sdl.setDrawColor(UI_THEME.divider[0], UI_THEME.divider[1], UI_THEME.divider[2], 255);
    sdl.drawLine(cx + 1, cy + 89, cx + cardW - 1, cy + 89);

    const items: Array<{ label: string; hit: LobbyHit; primary?: boolean; danger?: boolean }> = [
      { label: "New Game", hit: { kind: "nav", screen: "new_game" }, primary: true },
      { label: "AI Tournament (Spectate)", hit: { kind: "nav", screen: "ai_tournament" } },
      { label: "Multiplayer (Host / Join)", hit: { kind: "nav", screen: "multiplayer_host" } },
      { label: "Load Saved Game", hit: { kind: "nav", screen: "load_game" } },
      { label: "Replay Viewer", hit: { kind: "nav", screen: "replays" } },
      { label: "World Generator", hit: { kind: "open_worldgen" } },
      { label: "Civilopedia [F1]", hit: { kind: "open_civilopedia" } },
      { label: "Quit", hit: { kind: "quit" }, danger: true },
    ];

    const bx = cx + 44;
    const bw = cardW - 88;
    let by = cy + 102;
    for (const item of items) {
      const bg: [number, number, number] = item.primary ? [42, 104, 68] : item.danger ? [96, 40, 46] : [30, 42, 64];
      const border: [number, number, number] = item.primary
        ? [122, 228, 156]
        : item.danger
          ? [210, 115, 122]
          : [98, 132, 184];
      this.drawBtn(bx, by, bw, 38, item.label, bg, border, item.hit, drawText, 20);
      by += 46;
    }

    drawText(lobby.statusMessage, cx + 32, cy + cardH - 34, 175, 195, 220);
  }

  render(lobby: LobbyController, viewportW: number, viewportH: number, drawText: DrawTextFn, present = true): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    sdl.setDrawColor(12, 16, 25, 255);
    sdl.clear();

    if (lobby.screen === "main_menu") {
      this.renderMainMenu(lobby, viewportW, viewportH, drawText);
      if (present) sdl.present();
      return;
    }

    const isWide =
      lobby.screen === "new_game" || lobby.screen === "ai_tournament" || lobby.screen === "multiplayer_host";
    const cardW = Math.min(isWide ? 940 : 720, viewportW - 36);
    const cardH = Math.min(isWide ? 560 : 480, viewportH - 36);
    const cx = Math.floor((viewportW - cardW) / 2);
    const cy = Math.floor((viewportH - cardH) / 2);

    sdl.setDrawColor(22, 28, 42, 255);
    sdl.fillRect(cx, cy, cardW, cardH);
    sdl.setDrawColor(95, 128, 180, 255);
    sdl.drawRect(cx, cy, cardW, cardH);

    // Header
    const title =
      lobby.screen === "new_game"
        ? "New Game Setup"
        : lobby.screen === "ai_tournament"
          ? "AI Tournament Setup"
          : lobby.screen === "multiplayer_host" || lobby.screen === "multiplayer_join"
            ? "Multiplayer"
            : lobby.screen === "replays"
              ? "Replay Viewer"
              : "Load Saved Game";
    drawText(`METIS — ${title}`, cx + 22, cy + 16, 250, 235, 165);

    this.drawBtn(
      cx + cardW - 164,
      cy + 12,
      142,
      28,
      "< Main Menu [Esc]",
      [42, 52, 74],
      [115, 145, 195],
      { kind: "nav", screen: "main_menu" },
      drawText,
      10,
    );

    sdl.setDrawColor(65, 82, 112, 255);
    sdl.drawLine(cx + 18, cy + 50, cx + cardW - 18, cy + 50);

    const contentY = cy + 66;

    if (lobby.screen === "new_game") {
      const leftX = cx + 24;
      const leftW = Math.floor((cardW - 76) * 0.43);
      const rightX = leftX + leftW + 28;
      const rightW = cardW - 48 - leftW - 28;

      // Vertical divider
      sdl.setDrawColor(52, 68, 96, 255);
      sdl.drawLine(leftX + leftW + 14, contentY, leftX + leftW + 14, cy + cardH - 76);

      // Left column: Match Setup
      let y = contentY;
      drawText("MATCH SETUP", leftX, y, 250, 225, 150);
      y += 26;

      this.drawTextField(
        leftX,
        y,
        leftW,
        118,
        "Player Name:",
        lobby.playerName,
        lobby.focusedField === "playerName",
        "playerName",
        drawText,
      );
      y += 36;

      // Nation selector
      const selNation = lobby.nationId ? NATIONS[lobby.nationId] : null;
      const nationLabel = selNation
        ? `${selNation.name} (${TRAITS[selNation.traits[0]].shortLabel}/${TRAITS[selNation.traits[1]].shortLabel})`
        : "Random Nation";
      const selectorTextW = Math.max(60, leftW - 152 - 34);
      drawText("Nation:", leftX, y, 190, 208, 232, "body", { maxWidth: 112, centerHeight: 26, shrinkToFit: true });
      this.drawBtn(
        leftX + 118,
        y,
        28,
        26,
        "<",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_nation", delta: -1 },
        drawText,
        9,
      );
      drawText(nationLabel, leftX + 152, y, 245, 235, 175, "small", { maxWidth: selectorTextW, centerHeight: 26 });
      this.drawBtn(
        leftX + leftW - 28,
        y,
        28,
        26,
        ">",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_nation", delta: 1 },
        drawText,
        9,
      );
      y += 32;

      // Leader selector
      const selLeader = lobby.leaderId ? LEADERS[lobby.leaderId] : null;
      const leaderLabel = selLeader ? `${selLeader.name} (${selLeader.personality.archetype})` : "Random Leader";
      drawText("Leader:", leftX, y, 190, 208, 232, "body", { maxWidth: 112, centerHeight: 26, shrinkToFit: true });
      this.drawBtn(
        leftX + 118,
        y,
        28,
        26,
        "<",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_leader", delta: -1 },
        drawText,
        9,
      );
      drawText(leaderLabel, leftX + 152, y, 210, 228, 248, "small", { maxWidth: selectorTextW, centerHeight: 26 });
      this.drawBtn(
        leftX + leftW - 28,
        y,
        28,
        26,
        ">",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_leader", delta: 1 },
        drawText,
        9,
      );
      y += 34;

      drawText("AI Opponents:", leftX, y + 5, 190, 208, 232);
      this.drawBtn(
        leftX + 118,
        y,
        32,
        26,
        "-",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "bots_delta", delta: -1 },
        drawText,
        11,
      );
      drawText(`${lobby.bots} Bots`, leftX + 162, y + 5, 240, 245, 255);
      this.drawBtn(
        leftX + 236,
        y,
        32,
        26,
        "+",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "bots_delta", delta: 1 },
        drawText,
        10,
      );
      y += 32;

      drawText("Turn Limit:", leftX, y + 5, 190, 208, 232);
      this.drawBtn(
        leftX + 118,
        y,
        150,
        26,
        `${lobby.maxTurns} Turns`,
        [34, 48, 70],
        [108, 148, 204],
        { kind: "cycle_max_turns" },
        drawText,
        12,
      );
      y += 34;

      drawText("Barbarians:", leftX, y + 5, 190, 208, 232);
      this.drawBtn(
        leftX + 118,
        y,
        150,
        26,
        lobby.barbarians ? "Enabled" : "Disabled",
        lobby.barbarians ? [42, 86, 76] : [58, 38, 46],
        lobby.barbarians ? [115, 224, 178] : [185, 110, 120],
        { kind: "toggle_barbarians" },
        drawText,
        12,
      );
      y += 38;

      // Info summary box for selected script & size
      const scriptMeta = MAP_SCRIPT_META[lobby.mapScript];
      const sizeMeta = MAP_SIZE_PRESETS[lobby.mapSize];
      sdl.setDrawColor(16, 22, 34, 255);
      sdl.fillRect(leftX, y, leftW, 108);
      sdl.setDrawColor(62, 82, 116, 255);
      sdl.drawRect(leftX, y, leftW, 108);
      drawText(`${scriptMeta.name} — ${sizeMeta.label}`, leftX + 12, y + 12, 245, 230, 165, "body", {
        maxWidth: leftW - 24,
        shrinkToFit: true,
      });
      const descLines = wrapTextToWidth(drawText, scriptMeta.description, leftW - 24, "small").slice(0, 2);
      for (let di = 0; di < descLines.length; di++) {
        drawText(descLines[di]!, leftX + 12, y + 36 + di * 18, 175, 196, 222, "small", { maxWidth: leftW - 24 });
      }
      drawText(
        `Recommended: ${sizeMeta.recommendedPlayers} players (WeGo)`,
        leftX + 12,
        y + 82,
        145,
        172,
        202,
        "small",
        {
          maxWidth: leftW - 24,
        },
      );

      // Right column: Map Generation
      this.renderMapGenPanel(lobby, rightX, contentY, rightW, drawText);
    } else if (lobby.screen === "ai_tournament") {
      const leftX = cx + 24;
      const leftW = Math.floor((cardW - 76) * 0.45);
      const rightX = leftX + leftW + 28;
      const rightW = cardW - 48 - leftW - 28;

      sdl.setDrawColor(52, 68, 96, 255);
      sdl.drawLine(leftX + leftW + 14, contentY, leftX + leftW + 14, cy + cardH - 76);

      let y = contentY;
      drawText("TOURNAMENT ROSTER", leftX, y, 250, 225, 150);
      y += 24;

      drawText("AI Civs:", leftX, y + 4, 190, 208, 232);
      this.drawBtn(
        leftX + 92,
        y,
        28,
        24,
        "-",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "tournament_players_delta", delta: -1 },
        drawText,
        10,
      );
      drawText(`${lobby.tournamentPlayers}`, leftX + 128, y + 4, 240, 245, 255);
      this.drawBtn(
        leftX + 150,
        y,
        28,
        24,
        "+",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "tournament_players_delta", delta: 1 },
        drawText,
        10,
      );
      y += 30;

      this.drawBtn(
        leftX,
        y,
        Math.floor(leftW * 0.48),
        24,
        `Turns: ${lobby.maxTurns}`,
        [42, 54, 76],
        [115, 145, 195],
        { kind: "cycle_max_turns" },
        drawText,
        8,
      );
      this.drawBtn(
        leftX + Math.floor(leftW * 0.52),
        y,
        Math.floor(leftW * 0.48),
        24,
        `Barbarians: ${lobby.barbarians ? "On" : "Off"}`,
        lobby.barbarians ? [42, 86, 76] : [58, 38, 46],
        lobby.barbarians ? [115, 224, 178] : [185, 110, 120],
        { kind: "toggle_barbarians" },
        drawText,
        8,
      );
      y += 32;

      // Per-slot Nation / Leader pickers
      for (let i = 0; i < lobby.tournamentPlayers; i++) {
        const slot = lobby.tournamentSlots[i]!;
        const natLabel = slot.nationId ? NATIONS[slot.nationId].name : "Random";
        const ldrLabel = slot.leaderId ? LEADERS[slot.leaderId].name : "Random";
        drawText(`AI ${i + 1}:`, leftX, y + 4, 175, 195, 220, "small");
        const nx = leftX + 42;
        const nw = Math.floor((leftW - 48) * 0.5);
        this.drawBtn(
          nx,
          y,
          22,
          22,
          "<",
          [42, 52, 74],
          [110, 140, 185],
          { kind: "tournament_slot_nation", slot: i, delta: -1 },
          drawText,
          6,
        );
        drawText(natLabel, nx + 24, y + 4, 235, 242, 255, "small", {
          maxWidth: Math.max(24, nw - 48),
          align: "center",
          shrinkToFit: true,
        });
        this.drawBtn(
          nx + nw - 22,
          y,
          22,
          22,
          ">",
          [42, 52, 74],
          [110, 140, 185],
          { kind: "tournament_slot_nation", slot: i, delta: 1 },
          drawText,
          6,
        );

        const lx = nx + nw + 6;
        const lw = leftW - 48 - nw;
        if (slot.nationId) {
          this.drawBtn(
            lx,
            y,
            22,
            22,
            "<",
            [42, 52, 74],
            [110, 140, 185],
            { kind: "tournament_slot_leader", slot: i, delta: -1 },
            drawText,
            6,
          );
          drawText(ldrLabel, lx + 24, y + 4, 245, 225, 150, "small", {
            maxWidth: Math.max(24, lw - 48),
            align: "center",
            shrinkToFit: true,
          });
          this.drawBtn(
            lx + lw - 22,
            y,
            22,
            22,
            ">",
            [42, 52, 74],
            [110, 140, 185],
            { kind: "tournament_slot_leader", slot: i, delta: 1 },
            drawText,
            6,
          );
        } else {
          drawText("Random Leader", lx + 4, y + 4, 140, 158, 184, "small", { maxWidth: lw, align: "center" });
        }
        y += 28;
      }

      this.renderMapGenPanel(lobby, rightX, contentY, rightW, drawText);
    } else if (lobby.screen === "multiplayer_host" || lobby.screen === "multiplayer_join") {
      // Sub-mode tabs (Host vs Join)
      const tabW = 180;
      const isHost = lobby.screen === "multiplayer_host";
      this.drawBtn(
        cx + 24,
        contentY,
        tabW,
        30,
        "Host Server",
        isHost ? [46, 74, 114] : [28, 36, 54],
        isHost ? [135, 195, 255] : [72, 88, 118],
        { kind: "nav", screen: "multiplayer_host" },
        drawText,
      );
      this.drawBtn(
        cx + 24 + tabW + 8,
        contentY,
        tabW,
        30,
        "Join Server",
        !isHost ? [46, 74, 114] : [28, 36, 54],
        !isHost ? [135, 195, 255] : [72, 88, 118],
        { kind: "nav", screen: "multiplayer_join" },
        drawText,
      );

      const subY = contentY + 46;
      if (isHost) {
        const leftX = cx + 24;
        const leftW = Math.floor((cardW - 76) * 0.42);
        const rightX = leftX + leftW + 28;
        const rightW = cardW - 48 - leftW - 28;

        let y = subY;
        drawText("SERVER SETTINGS", leftX, y, 250, 225, 150);
        y += 26;
        this.drawTextField(
          leftX,
          y,
          leftW,
          118,
          "Player Name:",
          lobby.playerName,
          lobby.focusedField === "playerName",
          "playerName",
          drawText,
        );
        y += 40;
        this.drawTextField(
          leftX,
          y,
          leftW,
          118,
          "Listen Port:",
          lobby.hostPortText,
          lobby.focusedField === "port",
          "port",
          drawText,
        );
        y += 40;

        drawText("Total Players:", leftX, y + 5, 190, 208, 232);
        this.drawBtn(
          leftX + 118,
          y,
          32,
          28,
          "-",
          [48, 58, 78],
          [130, 155, 195],
          { kind: "total_players_delta", delta: -1 },
          drawText,
          11,
        );
        drawText(`${lobby.hostTotalPlayers}`, leftX + 164, y + 5, 240, 245, 255);
        this.drawBtn(
          leftX + 196,
          y,
          32,
          28,
          "+",
          [48, 58, 78],
          [130, 155, 195],
          { kind: "total_players_delta", delta: 1 },
          drawText,
          10,
        );
        y += 40;

        drawText("Bot Fill:", leftX, y + 5, 190, 208, 232);
        this.drawBtn(
          leftX + 118,
          y,
          32,
          28,
          "-",
          [48, 58, 78],
          [130, 155, 195],
          { kind: "bots_delta", delta: -1 },
          drawText,
          11,
        );
        drawText(`${lobby.hostBots}`, leftX + 164, y + 5, 240, 245, 255);
        this.drawBtn(
          leftX + 196,
          y,
          32,
          28,
          "+",
          [48, 58, 78],
          [130, 155, 195],
          { kind: "bots_delta", delta: 1 },
          drawText,
          10,
        );
        y += 38;

        drawText("Turn Timer:", leftX, y + 5, 190, 208, 232);
        this.drawBtn(
          leftX + 118,
          y,
          120,
          26,
          lobby.hostTurnTimerSec > 0 ? `${lobby.hostTurnTimerSec}s / turn` : "Off",
          lobby.hostTurnTimerSec > 0 ? [46, 74, 114] : [42, 50, 68],
          lobby.hostTurnTimerSec > 0 ? [135, 195, 255] : [110, 128, 160],
          { kind: "cycle_turn_timer" },
          drawText,
          10,
        );
        y += 34;

        drawText("Spectators:", leftX, y + 5, 190, 208, 232);
        this.drawBtn(
          leftX + 118,
          y,
          120,
          26,
          lobby.hostAllowSpectators ? "Allowed" : "Disabled",
          lobby.hostAllowSpectators ? [40, 86, 56] : [42, 50, 68],
          lobby.hostAllowSpectators ? [120, 220, 145] : [110, 128, 160],
          { kind: "toggle_allow_spectators" },
          drawText,
          10,
        );
        y += 34;

        drawText("AI Takeover:", leftX, y + 5, 190, 208, 232);
        this.drawBtn(
          leftX + 118,
          y,
          120,
          26,
          lobby.hostBotTakeover ? "On (DC)" : "Off",
          lobby.hostBotTakeover ? [40, 86, 56] : [42, 50, 68],
          lobby.hostBotTakeover ? [120, 220, 145] : [110, 128, 160],
          { kind: "toggle_bot_takeover" },
          drawText,
          10,
        );

        this.renderMapGenPanel(lobby, rightX, subY, rightW, drawText);
      } else {
        const formX = cx + 24;
        const formW = cardW - 48;
        let jy = subY;
        this.drawTextField(
          formX,
          jy,
          formW,
          130,
          "Player Name:",
          lobby.playerName,
          lobby.focusedField === "playerName",
          "playerName",
          drawText,
        );
        jy += 40;
        this.drawTextField(
          formX,
          jy,
          formW,
          130,
          "Server URL:",
          lobby.joinUrl,
          lobby.focusedField === "joinUrl",
          "joinUrl",
          drawText,
        );
        jy += 40;

        // Join as Spectator toggle + optional token
        drawText("Join Mode:", formX, jy + 4, 190, 208, 232);
        this.drawBtn(
          formX + 130,
          jy,
          168,
          26,
          lobby.joinAsSpectator ? "Spectator (Read-Only)" : "Player",
          lobby.joinAsSpectator ? [62, 58, 108] : [42, 68, 104],
          lobby.joinAsSpectator ? [168, 160, 240] : [128, 182, 240],
          { kind: "toggle_join_spectator" },
          drawText,
          10,
        );
        if (lobby.joinAsSpectator) {
          this.drawTextField(
            formX + 312,
            jy,
            Math.max(140, formW - 312),
            64,
            "Token:",
            lobby.joinSpectatorToken,
            lobby.focusedField === "spectatorToken",
            "spectatorToken",
            drawText,
          );
        }
        jy += 38;

        // One-click Reconnect to last session
        if (lobby.lastReconnectSession) {
          const s = lobby.lastReconnectSession;
          this.drawBtn(
            formX,
            jy,
            formW,
            28,
            `Reconnect to ${s.url} as ${s.playerName} (P${s.playerId})`,
            [42, 82, 56],
            [118, 218, 145],
            { kind: "reconnect_last_session" },
            drawText,
            12,
          );
          jy += 36;
        }

        // Recent servers list
        if (lobby.recentServers.length > 0) {
          drawText("RECENT SERVERS", formX, jy, 250, 225, 150, "small");
          jy += 20;
          const maxRows = Math.min(4, lobby.recentServers.length);
          for (let i = 0; i < maxRows; i++) {
            const url = lobby.recentServers[i]!;
            const selected = lobby.joinUrl === url;
            this.drawBtn(
              formX,
              jy,
              formW,
              24,
              url,
              selected ? [46, 68, 102] : [26, 33, 48],
              selected ? [130, 185, 245] : [64, 78, 106],
              { kind: "select_recent_server", url },
              drawText,
              10,
            );
            jy += 28;
          }
        }
      }
    } else {
      // Load Game / Replays
      const formX = cx + 24;
      const formW = cardW - 48;
      let y = contentY;
      this.drawTextField(
        formX,
        y,
        formW - 102,
        118,
        "File Path:",
        lobby.filePath,
        lobby.focusedField === "filePath",
        "filePath",
        drawText,
      );
      this.drawBtn(
        formX + formW - 94,
        y,
        94,
        28,
        "Refresh",
        [44, 58, 84],
        [120, 155, 210],
        { kind: "refresh_files" },
        drawText,
      );
      y += 42;
      drawText(`Discovered in ${lobby.saveDir} (click to select):`, formX, y, 165, 190, 222);
      y += 24;
      const visibleFiles = lobby.getFilteredFiles().slice(0, 7);
      if (visibleFiles.length === 0) {
        drawText("No matching save or replay files found yet.", formX, y + 6, 140, 155, 180);
      } else {
        for (const f of visibleFiles) {
          const selected = lobby.filePath === f.path;
          const tag = f.kind === "replay" ? "[REPLAY] " : "[SAVE]   ";
          this.drawBtn(
            formX,
            y,
            formW,
            28,
            `${tag}${f.name}`,
            selected ? [46, 82, 118] : [26, 34, 48],
            selected ? [135, 200, 255] : [64, 80, 108],
            { kind: "select_file", path: f.path },
            drawText,
          );
          y += 32;
        }
      }
    }

    // Footer Reset Defaults button (New Game & AI Tournament)
    if (lobby.screen === "new_game" || lobby.screen === "ai_tournament") {
      this.drawBtn(
        cx + cardW - 418,
        cy + cardH - 54,
        146,
        36,
        "Reset Defaults",
        [56, 48, 66],
        [155, 138, 185],
        { kind: "reset_defaults" },
        drawText,
      );
    }

    // Footer launch button
    const launchLabel =
      lobby.screen === "new_game"
        ? "Start Game [Enter]"
        : lobby.screen === "ai_tournament"
          ? "Start Tournament [Enter]"
          : lobby.screen === "multiplayer_host"
            ? "Host & Join Server [Enter]"
            : lobby.screen === "multiplayer_join"
              ? "Connect to Server [Enter]"
              : lobby.screen === "replays" || lobby.filePath.endsWith(".metis-replay.json")
                ? "Open Replay Viewer [Enter]"
                : "Load Saved Game [Enter]";
    this.drawBtn(
      cx + cardW - 262,
      cy + cardH - 54,
      240,
      36,
      launchLabel,
      [42, 108, 66],
      [125, 230, 155],
      { kind: "launch" },
      drawText,
    );

    drawText(lobby.statusMessage, cx + 24, cy + cardH - 44, 245, 215, 130);
    if (present) sdl.present();
  }
}
