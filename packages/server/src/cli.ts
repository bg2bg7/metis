import { readFileSync } from "node:fs";
import { resolveDifficultyId, resolveMapScriptId } from "@arete/shared";
import { deserializeGameState, hashGameState, type GameState } from "@arete/engine";
import { startWebSocketServer } from "./ws-server";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

const port = Number(getArg("port", "7777"));
const seed = Number(getArg("seed", "42"));
const width = Number(getArg("width", "32"));
const height = Number(getArg("height", "24"));
const minPlayers = Number(getArg("players", "2"));
const maxTurns = Number(getArg("max-turns", "200"));
const scriptArg = resolveMapScriptId(getArg("script", "pangaea"));
const difficulty = resolveDifficultyId(getArg("difficulty", "prince"));
const loadPath = getArg("load", "");
const saveDir = getArg("save-dir", "saves");

let initialState: GameState | undefined;
if (loadPath) {
  const raw = readFileSync(loadPath, "utf8");
  initialState = deserializeGameState(JSON.parse(raw));
  console.log(
    `[Arete Server] Loaded save ${loadPath} (turn=${initialState.turn}, players=${initialState.playerOrder.length}, hash=${hashGameState(initialState)})`,
  );
}

const srv = startWebSocketServer(port, {
  minPlayers: initialState ? initialState.playerOrder.length : minPlayers,
  config: initialState
    ? initialState.config
    : {
        seed,
        width,
        height,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns,
        difficulty,
        mapGen: { script: scriptArg },
      },
  initialState,
  saveDir,
  onGameOver(state) {
    console.log(`[Arete Server] Game over on turn ${state.turn}! Winner: ${state.winnerId ?? "None"}`);
  },
});

console.log(
  `[Arete Server] Listening on ${srv.url} (HTTP: ${srv.httpUrl}/save, /load, /replay | mode=wego, seed=${initialState ? initialState.config.seed : seed}, players=${initialState ? initialState.playerOrder.length : minPlayers})`,
);
