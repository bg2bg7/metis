import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { HeuristicBot } from "@arete/bot";
import { createMemoryTransportPair, WebSocketClientTransport, type ClientTransport } from "@arete/protocol";
import { GameRoom, startWebSocketServer, type AreteWsServer } from "@arete/server";
import { HexemplioAtlas } from "./atlas";
import { AudioManager } from "./audio";
import { ClientController } from "./client-state";
import { Camera } from "./hex-projection";
import { InputHandler } from "./input";
import { LobbyController, type LobbyLaunchAction } from "./lobby-screen";
import { ClientRenderer } from "./renderer";
import { Sdl3Context } from "./sdl3";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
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

interface ActiveSession {
  readonly controller: ClientController;
  readonly transport: ClientTransport;
  readonly hostedServer: AreteWsServer | null;
}

function launchSession(
  action: LobbyLaunchAction,
  camera: Camera,
  audio: AudioManager,
): ActiveSession {
  let transport: ClientTransport;
  let hostedServer: AreteWsServer | null = null;

  if (action.kind === "join_server") {
    console.log(`[Arete Client] Connecting to ${action.url} as ${action.playerName}...`);
    transport = new WebSocketClientTransport(action.url);
  } else if (action.kind === "host_server") {
    console.log(
      `[Arete Client] Hosting WebSocket server on port ${action.port} (${action.totalPlayers} players, ${action.bots} bots)...`,
    );
    hostedServer = startWebSocketServer(action.port, {
      minPlayers: action.totalPlayers,
      config: {
        seed: action.seed,
        width: action.width,
        height: action.height,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 250,
      },
    });
    const hostPair = createMemoryTransportPair("host-1");
    hostedServer.room.attachConnection(hostPair.server);
    transport = hostPair.client;

    for (let i = 1; i <= action.bots; i++) {
      const botPair = createMemoryTransportPair(`bot-${i}`);
      hostedServer.room.attachConnection(botPair.server);
      const bot = new HeuristicBot(`Bot-${i}`, botPair.client);
      bot.start();
    }
  } else {
    console.log(
      `[Arete Client] Starting local WeGo quick-play (seed=${action.seed}, bots=${action.bots}, ${action.width}x${action.height})...`,
    );
    const room = new GameRoom({
      minPlayers: 1 + action.bots,
      config: {
        seed: action.seed,
        width: action.width,
        height: action.height,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 250,
      },
    });

    const humanPair = createMemoryTransportPair("human-1");
    room.attachConnection(humanPair.server);
    transport = humanPair.client;

    for (let i = 1; i <= action.bots; i++) {
      const botPair = createMemoryTransportPair(`bot-${i}`);
      room.attachConnection(botPair.server);
      const bot = new HeuristicBot(`Bot-${i}`, botPair.client);
      bot.start();
    }
  }

  const controller = new ClientController(action.playerName, transport);
  controller.onSoundEffect = (sfx) => audio.play(sfx);
  controller.onSoundEnabledChange = (enabled) => audio.setEnabled(enabled);
  controller.onFirstView = (view) => {
    const firstUnit = view.units.find((u) => u.ownerId === view.self.id);
    if (firstUnit) {
      camera.centerOn(firstUnit, view.topology);
    }
  };
  controller.connect();
  if (hostedServer) {
    controller.statusMessage = `Hosting on ${hostedServer.url} — waiting for players...`;
  }

  return { controller, transport, hostedServer };
}

async function main(): Promise<void> {
  const connectUrl = getArg("connect", "");
  const playerName = getArg("name", "Player");
  const hasDirectLaunch = Boolean(connectUrl) || hasFlag("seed") || hasFlag("quick");
  const seed = Number(getArg("seed", "42"));
  const botCount = Number(getArg("bots", "3"));
  const width = Number(getArg("width", "32"));
  const height = Number(getArg("height", "22"));

  const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
  const soundsRoot = resolve(import.meta.dir, "../../../assets/sounds");
  const sdl = Sdl3Context.create("Arete — Freeciv civ2civ3 (SDL3)", 1280, 800, findSystemFont());
  const atlas = new HexemplioAtlas(sdl, assetsRoot);
  const audio = AudioManager.create(soundsRoot);
  const renderer = new ClientRenderer(sdl, atlas);
  const camera = new Camera(1280, 800);
  const input = new InputHandler();

  let session: ActiveSession | null = null;
  let lobby: LobbyController | null = null;

  if (hasDirectLaunch) {
    const initialAction: LobbyLaunchAction = connectUrl
      ? { kind: "join_server", playerName, url: connectUrl }
      : { kind: "start_local", playerName, seed, width, height, bots: botCount };
    session = launchSession(initialAction, camera, audio);
  } else {
    lobby = new LobbyController();
    lobby.playerName = playerName;
    sdl.startTextInput();
  }

  let running = true;
  const cleanupAndExit = () => {
    running = false;
    session?.transport.close();
    session?.hostedServer?.stop();
    audio.destroy();
    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
    process.exit(0);
  };

  const loop = () => {
    if (!running) return;
    const events = sdl.pollEvents();

    if (lobby && !session) {
      for (const ev of events) {
        if (ev.type === "window_resized") {
          camera.resize(ev.width, ev.height);
        }
      }
      const res = lobby.processEvents(events, renderer.lobbyRenderer);
      if (res.quit) {
        cleanupAndExit();
        return;
      }
      if (res.launch) {
        sdl.stopTextInput();
        session = launchSession(res.launch, camera, audio);
        lobby = null;
      } else {
        renderer.renderLobby(lobby, camera.viewportW, camera.viewportH);
      }
      setTimeout(loop, 16);
      return;
    }

    if (session) {
      const res = input.processEvents(
        events,
        session.controller,
        camera,
        renderer.hudButtons,
        renderer.cityModal,
        renderer.techModal,
        renderer.optionsModal,
        renderer.govModal,
        renderer.diploModal,
        renderer.spyModal,
        renderer.spaceModal,
        renderer.minimap,
        renderer.eventFeed,
        renderer.stackPanel,
      );
      if (res.quit) {
        cleanupAndExit();
        return;
      }
      renderer.render(session.controller, camera);
    }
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
