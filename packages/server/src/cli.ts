import { readFileSync } from "node:fs";
import { deserializeGameState, type GameState, hashGameState } from "@metis/engine";
import { isWorldShapeId, resolveMapScriptId, type WorldShapeId } from "@metis/shared";
import { startWebSocketServer } from "./ws-server";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

const port = Number(getArg("port", "7777"));
const seed = Number(getArg("seed", "42"));
const hexRadius = Math.max(4, Number(getArg("radius", "14")));
const shapeArg = getArg("shape", "hex_wrap");
const worldShape: WorldShapeId = isWorldShapeId(shapeArg) ? shapeArg : "hex_wrap";
const minPlayers = Number(getArg("players", "2"));
const maxPlayersRaw = getArg("max-players", "");
const maxPlayers = maxPlayersRaw ? Number(maxPlayersRaw) : undefined;
const maxTurns = Number(getArg("max-turns", "200"));
const turnTimerSec = Math.max(0, Math.floor(Number(getArg("turn-timer", "0")) || 0));
const allowSpectators = hasFlag("allow-spectators");
const spectatorToken = getArg("spectator-token", "") || process.env.METIS_SPECTATOR_TOKEN || undefined;
const autoStartWhenAllReady = hasFlag("auto-start");
const scriptArg = resolveMapScriptId(getArg("script", "pangaea"));
const loadPath = getArg("load", "");
const saveDir = getArg("save-dir", "saves");
const adminToken = getArg("admin-token", "") || process.env.METIS_ADMIN_TOKEN || undefined;

let initialState: GameState | undefined;
if (loadPath) {
  const raw = readFileSync(loadPath, "utf8");
  initialState = deserializeGameState(JSON.parse(raw));
  console.log(
    `[Metis Server] Loaded save ${loadPath} (turn=${initialState.turn}, players=${initialState.playerOrder.length}, hash=${hashGameState(initialState)})`,
  );
}

const srv = startWebSocketServer(
  port,
  {
    minPlayers: initialState ? initialState.playerOrder.length : minPlayers,
    ...(maxPlayers !== undefined && Number.isInteger(maxPlayers) && maxPlayers > 0 ? { maxPlayers } : {}),
    autoStartWhenAllReady,
    ...(turnTimerSec > 0 ? { turnTimerSec } : {}),
    allowSpectators,
    ...(spectatorToken ? { spectatorToken } : {}),
    config: initialState
      ? initialState.config
      : {
          seed,
          hexRadius,
          turnMode: "wego",
          maxTurns,
          mapGen: { script: scriptArg, worldShape },
        },
    initialState,
    saveDir,
    onGameOver(state) {
      console.log(`[Metis Server] Game over on turn ${state.turn}! Winner: ${state.winnerId ?? "None"}`);
    },
  },
  { ...(adminToken ? { adminToken } : {}) },
);

console.log(
  `[Metis Server] Listening on ${srv.url} (HTTP: ${srv.httpUrl}/save, /load, /replay | mode=wego, seed=${initialState ? initialState.config.seed : seed}, players=${initialState ? initialState.playerOrder.length : minPlayers}, timer=${turnTimerSec > 0 ? `${turnTimerSec}s` : "off"}, spectators=${allowSpectators ? "on" : "off"})`,
);
