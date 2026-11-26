import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { HeuristicBot } from "@arete/bot";
import type { TurnMode } from "@arete/engine";
import { createMemoryTransportPair, WebSocketClientTransport, type ClientTransport } from "@arete/protocol";
import { GameRoom } from "@arete/server";
import { HexemplioAtlas } from "./atlas";
import { ClientController } from "./client-state";
import { Camera } from "./hex-projection";
import { InputHandler } from "./input";
import { ClientRenderer } from "./renderer";
import { Sdl3Context } from "./sdl3";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function findSystemFont(): string | null {
  const candidates = [
    "/usr/share/fonts/TTF/MesloLGS-NF-Regular.ttf",
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

async function main(): Promise<void> {
  const connectUrl = getArg("connect", "");
  const playerName = getArg("name", "Player");
  const seed = Number(getArg("seed", "42"));
  const botCount = Number(getArg("bots", "3"));
  const width = Number(getArg("width", "32"));
  const height = Number(getArg("height", "22"));
  const turnMode = getArg("mode", "alternating") as TurnMode;

  const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
  const sdl = Sdl3Context.create("Arete — Freeciv civ2civ3 (SDL3)", 1280, 800, findSystemFont());
  const atlas = new HexemplioAtlas(sdl, assetsRoot);
  const renderer = new ClientRenderer(sdl, atlas);
  const camera = new Camera(1280, 800);
  const input = new InputHandler();

  let transport: ClientTransport;
  if (connectUrl) {
    console.log(`[Arete Client] Connecting to ${connectUrl} as ${playerName}...`);
    transport = new WebSocketClientTransport(connectUrl);
  } else {
    console.log(`[Arete Client] Starting local quick-play (seed=${seed}, bots=${botCount}, mode=${turnMode})...`);
    const room = new GameRoom({
      minPlayers: 1 + botCount,
      config: {
        seed,
        width,
        height,
        wrapX: true,
        wrapY: false,
        turnMode,
        maxTurns: 250,
      },
    });

    const humanPair = createMemoryTransportPair("human-1");
    room.attachConnection(humanPair.server);
    transport = humanPair.client;

    for (let i = 1; i <= botCount; i++) {
      const botPair = createMemoryTransportPair(`bot-${i}`);
      room.attachConnection(botPair.server);
      const bot = new HeuristicBot(`Bot-${i}`, botPair.client);
      bot.start();
    }
  }

  const controller = new ClientController(playerName, transport);
  controller.onFirstView = (view) => {
    const firstUnit = view.units.find((u) => u.ownerId === view.self.id);
    if (firstUnit) {
      camera.centerOn(firstUnit, view.topology);
    }
  };
  controller.connect();

  let running = true;
  const loop = () => {
    if (!running) return;
    const events = sdl.pollEvents();
    const res = input.processEvents(
      events,
      controller,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
    );
    if (res.quit) {
      running = false;
      transport.close();
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
      process.exit(0);
    }
    renderer.render(controller, camera);
    setTimeout(loop, 16);
  };

  setTimeout(loop, 0);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error("[Arete Client] Fatal error:", err);
    process.exit(1);
  });
}
