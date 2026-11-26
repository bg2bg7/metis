import type { TurnMode } from "@arete/engine";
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
const turnMode = getArg("mode", "alternating") as TurnMode;

const srv = startWebSocketServer(port, {
  minPlayers,
  config: {
    seed,
    width,
    height,
    wrapX: true,
    wrapY: false,
    turnMode,
    maxTurns,
  },
  onGameOver(state) {
    console.log(`[Arete Server] Game over on turn ${state.turn}! Winner: ${state.winnerId ?? "None"}`);
  },
});

console.log(`[Arete Server] Listening on ${srv.url} (mode=${turnMode}, seed=${seed}, map=${width}x${height}, players=${minPlayers})`);
