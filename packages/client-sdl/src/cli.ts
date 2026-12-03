import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { StrategicAgent, StrategicBot } from "@metis/bot";
import { parseReplayLog } from "@metis/engine";
import { type ClientTransport, createMemoryTransportPair, WebSocketClientTransport } from "@metis/protocol";
import { GameRoom, loadRoomFromSaveFile, type MetisWsServer, startWebSocketServer } from "@metis/server";
import { DEFAULT_MAPGEN_PARAMS, resolveMapScriptId } from "@metis/shared";
import { HexemplioAtlas } from "./atlas";
import { AudioManager } from "./audio";
import { CivilopediaState } from "./civilopedia-modal";
import { loadClientConfig, recordRecentServer, saveClientConfig, saveReconnectSession } from "./client-config";
import { ClientController, type ClientOptions } from "./client-state";
import { Camera } from "./hex-projection";
import { InputHandler } from "./input";
import { LobbyController, type LobbyLaunchAction } from "./lobby-screen";
import { defaultSaveDir, fontPath, resourceRoot, userDataDir } from "./platform";
import { ClientRenderer } from "./renderer";
import { ReplayViewerController } from "./replay-viewer";
import { SDLK_F11, Sdl3Context, type SdlEvent } from "./sdl3";
import { runSelfTest } from "./selftest";
import { type TournamentConfig, TournamentController } from "./tournament-mode";
import { METIS_VERSION } from "./version";
import { WorldGenController } from "./worldgen-screen";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

interface ActiveSession {
  readonly action: Exclude<LobbyLaunchAction, { readonly kind: "open_replay" }>;
  readonly controller: ClientController;
  transport: ClientTransport;
  readonly hostedServer: MetisWsServer | null;
  readonly localRoom: GameRoom | null;
  readonly serverUrl: string;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempt: number;
}

function rollDifferentSeed(previousSeed: number): number {
  let next = Math.floor(Math.random() * 999999) + 1;
  if (next === previousSeed) {
    next = (next % 999999) + 1;
  }
  return next;
}

function launchSession(
  action: Exclude<LobbyLaunchAction, { readonly kind: "open_replay" } | { readonly kind: "start_tournament" }>,
  camera: Camera,
  audio: AudioManager,
  persistedOptions: Readonly<ClientOptions>,
  saveDir: string,
): ActiveSession {
  let transport: ClientTransport;
  let hostedServer: MetisWsServer | null = null;
  let localRoom: GameRoom | null = null;
  let serverUrl = "";

  if (action.kind === "join_server") {
    console.log(`[Metis Client] Connecting to ${action.url} as ${action.playerName}...`);
    serverUrl = action.url;
    recordRecentServer(action.url);
    transport = new WebSocketClientTransport(action.url);
  } else if (action.kind === "load_save") {
    console.log(`[Metis Client] Loading saved game from ${action.path}...`);
    const loaded = loadRoomFromSaveFile(action.path, { saveDir });
    localRoom = loaded.room;

    const humanPair = createMemoryTransportPair("human-1");
    localRoom.attachConnection(humanPair.server);
    transport = humanPair.client;

    for (const bp of loaded.players.filter((p) => p.isBot)) {
      const botPair = createMemoryTransportPair(`bot-${bp.id}`);
      localRoom.attachConnection(botPair.server);
      const bot = new StrategicBot(bp.name, botPair.client, {
        ...(bp.nationId ? { nationId: bp.nationId } : {}),
        ...(bp.leaderId ? { leaderId: bp.leaderId } : {}),
      });
      bot.start();
    }
  } else if (action.kind === "host_server") {
    console.log(
      `[Metis Client] Hosting WebSocket server on port ${action.port} (${action.totalPlayers} players, ${action.bots} bots)...`,
    );
    hostedServer = startWebSocketServer(action.port, {
      minPlayers: action.totalPlayers,
      autoStartWhenAllReady: false,
      ...(action.turnTimerSec && action.turnTimerSec > 0 ? { turnTimerSec: action.turnTimerSec } : {}),
      allowSpectators: action.allowSpectators === true,
      botTakeoverOnDisconnect: action.botTakeoverOnDisconnect === true,
      ...(action.botTakeoverOnDisconnect
        ? {
            createTakeoverAgent: ({ name, nationId, leaderId }) =>
              new StrategicAgent(name, {
                ...(nationId ? { nationId } : {}),
                ...(leaderId ? { leaderId } : {}),
              }),
          }
        : {}),
      saveDir,
      config: {
        seed: action.seed,
        width: action.width,
        height: action.height,
        wrapX: action.wrapX ?? true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: action.maxTurns,
        barbarians: action.barbarians,
        mapGen: action.mapGen,
      },
    });
    serverUrl = hostedServer.url;
    localRoom = hostedServer.room;
    const hostPair = createMemoryTransportPair("host-1");
    hostedServer.room.attachConnection(hostPair.server);
    transport = hostPair.client;

    for (let i = 1; i <= action.bots; i++) {
      const botPair = createMemoryTransportPair(`bot-${i}`);
      hostedServer.room.attachConnection(botPair.server);
      const bot = new StrategicBot(`Bot-${i}`, botPair.client);
      bot.start();
    }
  } else {
    console.log(
      `[Metis Client] Starting local WeGo quick-play (seed=${action.seed}, bots=${action.bots}, ${action.width}x${action.height})...`,
    );
    localRoom = new GameRoom({
      minPlayers: 1 + action.bots,
      saveDir,
      config: {
        seed: action.seed,
        width: action.width,
        height: action.height,
        wrapX: action.wrapX ?? true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: action.maxTurns,
        barbarians: action.barbarians,
        mapGen: action.mapGen,
      },
    });

    const humanPair = createMemoryTransportPair("human-1");
    localRoom.attachConnection(humanPair.server);
    transport = humanPair.client;

    for (let i = 1; i <= action.bots; i++) {
      const botPair = createMemoryTransportPair(`bot-${i}`);
      localRoom.attachConnection(botPair.server);
      const bot = new StrategicBot(`Bot-${i}`, botPair.client);
      bot.start();
    }
  }

  const nationId = "nationId" in action ? action.nationId : undefined;
  const leaderId = "leaderId" in action ? action.leaderId : undefined;
  const isMultiplayer = action.kind === "host_server" || action.kind === "join_server";
  const controller = new ClientController(action.playerName, transport, {
    nationId,
    leaderId,
    autoReady: !isMultiplayer,
    ...(action.kind === "join_server" && action.reconnectToken ? { reconnectToken: action.reconnectToken } : {}),
    ...(action.kind === "join_server" && action.asSpectator ? { asSpectator: true } : {}),
    ...(action.kind === "join_server" && action.spectatorToken ? { spectatorToken: action.spectatorToken } : {}),
  });
  controller.onSoundEffect = (sfx) => audio.play(sfx);
  controller.onSoundEnabledChange = (enabled) => audio.setEnabled(enabled);
  controller.onSoundVolumeChange = (volume) => audio.setVolume(volume);
  controller.applyOptions(persistedOptions);
  controller.onOptionsChange = (opts) => {
    saveClientConfig(opts);
  };
  if (localRoom) {
    const roomRef = localRoom;
    controller.onSaveGame = () => {
      if (!roomRef.isStarted()) return null;
      const saved = roomRef.saveToDisk();
      return saved.savePath;
    };
  }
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

  const activeSession: ActiveSession = {
    action,
    controller,
    transport,
    hostedServer,
    localRoom,
    serverUrl,
    reconnectTimer: null,
    reconnectAttempt: 0,
  };

  if (action.kind === "join_server") {
    controller.onReconnectToken = (token, playerId) => {
      activeSession.reconnectAttempt = 0;
      if (activeSession.reconnectTimer) {
        clearTimeout(activeSession.reconnectTimer);
        activeSession.reconnectTimer = null;
      }
      saveReconnectSession({
        url: action.url,
        playerName: action.playerName,
        playerId,
        reconnectToken: token,
        savedAt: Date.now(),
      });
    };

    const attemptReconnect = () => {
      if (activeSession.reconnectTimer) {
        clearTimeout(activeSession.reconnectTimer);
        activeSession.reconnectTimer = null;
      }
      if (!controller.reconnectToken && !controller.isSpectator) return;
      const nextTransport = new WebSocketClientTransport(action.url);
      activeSession.transport = nextTransport;
      controller.reattachTransport(nextTransport);
    };

    controller.onManualReconnect = () => {
      activeSession.reconnectAttempt = 0;
      attemptReconnect();
    };

    controller.onConnectionLost = () => {
      if (controller.lobbyCancelledReason) return;
      if (!controller.view || (!controller.reconnectToken && !controller.isSpectator)) return;
      if (activeSession.reconnectAttempt >= 4) return;
      const delayMs = 1000 * 2 ** activeSession.reconnectAttempt;
      activeSession.reconnectAttempt++;
      activeSession.reconnectTimer = setTimeout(() => {
        activeSession.reconnectTimer = null;
        if (controller.connectionState === "disconnected") {
          attemptReconnect();
        }
      }, delayMs);
    };
  }

  return activeSession;
}

function launchReplay(path: string, camera: Camera): ReplayViewerController {
  const raw = readFileSync(path, "utf8");
  const log = parseReplayLog(raw);
  const viewer = new ReplayViewerController(log, basename(path));
  const initialView = viewer.getCurrentView();
  const focus = initialView.units[0] ?? {
    col: Math.floor(initialView.topology.width / 2),
    row: Math.floor(initialView.topology.height / 2),
  };
  camera.centerOn(focus, initialView.topology);
  console.log(
    `[Metis Replay] Loaded ${path} (${log.turns.length} turns, seed=${log.config.seed}, initialHash=${viewer.session.getActualHash()})`,
  );
  return viewer;
}

async function main(): Promise<void> {
  if (hasFlag("version")) {
    console.log(`Metis ${METIS_VERSION}`);
    return;
  }
  if (hasFlag("selftest")) {
    try {
      const r = await runSelfTest();
      console.log(
        `SELFTEST_OK version=${METIS_VERSION} root=${resourceRoot()} sheets=${r.sheets} turn=${r.turn} hash=${r.hash}`,
      );
      process.exit(0);
    } catch (err) {
      console.error(`SELFTEST_FAIL ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      process.exit(1);
    }
  }
  const connectUrl = getArg("connect", "");
  const spectateUrl = getArg("spectate", "");
  const reconnectTokenArg = getArg("reconnect-token", "");
  const spectatorTokenArg = getArg("spectator-token", "");
  const loadPath = getArg("load", "");
  const replayPath = getArg("replay", "");
  const playerName = getArg("name", "Player");
  const saveDir = getArg("save-dir", defaultSaveDir());
  const hasDirectLaunch =
    Boolean(connectUrl) ||
    Boolean(spectateUrl) ||
    Boolean(loadPath) ||
    Boolean(replayPath) ||
    hasFlag("seed") ||
    hasFlag("quick");
  const seed = Number(getArg("seed", "42"));
  const botCount = Number(getArg("bots", "3"));
  const width = Number(getArg("width", "32"));
  const height = Number(getArg("height", "22"));
  const scriptArg = resolveMapScriptId(getArg("script", "pangaea"));
  const directMapGen = {
    ...DEFAULT_MAPGEN_PARAMS,
    script: scriptArg,
  };

  const root = resourceRoot();
  const assetsRoot = join(root, "assets", "hexemplio");
  const soundsRoot = join(root, "assets", "sounds");
  const clientOptions = loadClientConfig();
  const startFullscreen = !hasFlag("windowed") && clientOptions.fullscreen;
  const sdl = Sdl3Context.create(`Metis ${METIS_VERSION} — Freeciv civ2civ3`, 1280, 800, fontPath(), {
    fullscreen: startFullscreen,
    uiScale: clientOptions.uiScale,
  });
  const winSize = sdl.getPixelSize();
  const atlas = new HexemplioAtlas(sdl, assetsRoot);
  const audio = AudioManager.create(soundsRoot);
  audio.setEnabled(clientOptions.soundEnabled);
  audio.setVolume(clientOptions.soundVolume);
  const renderer = new ClientRenderer(sdl, atlas);
  const camera = new Camera(winSize.w, winSize.h);
  const input = new InputHandler();

  const scaleEvents = (evs: readonly SdlEvent[], scale: number): SdlEvent[] => {
    if (scale === 1.0) return [...evs];
    return evs.map((ev) => {
      switch (ev.type) {
        case "mouse_down":
        case "mouse_up":
          return { ...ev, x: ev.x / scale, y: ev.y / scale };
        case "mouse_motion":
          return { ...ev, x: ev.x / scale, y: ev.y / scale, dx: ev.dx / scale, dy: ev.dy / scale };
        case "mouse_wheel":
          return { ...ev, mouseX: ev.mouseX / scale, mouseY: ev.mouseY / scale };
        default:
          return ev;
      }
    });
  };

  let session: ActiveSession | null = null;
  let replayViewer: ReplayViewerController | null = null;
  let tournament: TournamentController | null = null;
  let lobby: LobbyController | null = null;
  let worldgen: WorldGenController | null = null;
  const lobbyCivilopedia = new CivilopediaState();
  let returnToMenuRequested = false;
  let regenerateRequested = false;

  const launchTournament = async (cfg: TournamentConfig): Promise<TournamentController> => {
    const t = await TournamentController.create(cfg);
    const v = t.getCurrentView();
    camera.zoom = 0.45;
    camera.centerOn({ col: Math.floor(v.topology.width / 2), row: Math.floor(v.topology.height / 2) }, v.topology);
    return t;
  };

  let dirty = true;
  const markDirty = () => {
    dirty = true;
  };

  const syncWindowMetrics = () => {
    if (sdl.refreshPixelDensity()) {
      renderer.clearTextCache();
    }
    const sz = sdl.getPixelSize();
    camera.resize(sz.w, sz.h);
    dirty = true;
  };

  const wireSessionCallbacks = (s: ActiveSession) => {
    s.controller.onStateChange = markDirty;
    s.controller.onReturnToMainMenu = () => {
      returnToMenuRequested = true;
      dirty = true;
    };
    s.controller.onTextInputChange = (active) => {
      if (active) sdl.startTextInput();
      else sdl.stopTextInput();
      dirty = true;
    };
    s.controller.onUiScaleChange = (scale) => {
      clientOptions.uiScale = scale;
      if (sdl.setUiScale(scale)) {
        renderer.clearTextCache();
      }
      dirty = true;
    };
    s.controller.onFullscreenChange = (fullscreen) => {
      clientOptions.fullscreen = fullscreen;
      sdl.setFullscreen(fullscreen);
      syncWindowMetrics();
    };
    if (s.action.kind === "start_local") {
      s.controller.onRegenerateMap = () => {
        if (s.controller.canRegenerateMap()) {
          regenerateRequested = true;
          dirty = true;
        }
      };
    }
  };

  if (replayPath) {
    replayViewer = launchReplay(replayPath, camera);
  } else if (loadPath) {
    session = launchSession({ kind: "load_save", playerName, path: loadPath }, camera, audio, clientOptions, saveDir);
    wireSessionCallbacks(session);
  } else if (hasFlag("tournament")) {
    const aiCount = Math.max(2, Math.min(8, hasFlag("bots") ? botCount : 4));
    tournament = await launchTournament({
      seed,
      width,
      height,
      wrapX: true,
      mapGen: directMapGen,
      maxTurns: 250,
      barbarians: true,
      slots: Array.from({ length: aiCount }, () => ({})),
      saveDir,
    });
  } else if (hasFlag("worldgen")) {
    worldgen = new WorldGenController({
      playerName,
      mapGen: directMapGen,
      ...(hasFlag("bots") ? { players: Math.max(2, Math.min(8, botCount + 1)) } : {}),
      ...(hasFlag("seed") && Number.isInteger(seed) && seed >= 1 ? { seed } : {}),
    });
    sdl.startTextInput();
  } else if (hasDirectLaunch) {
    const initialAction: Exclude<
      LobbyLaunchAction,
      { readonly kind: "open_replay" } | { readonly kind: "start_tournament" }
    > = spectateUrl
      ? {
          kind: "join_server",
          playerName,
          url: spectateUrl,
          asSpectator: true,
          ...(spectatorTokenArg ? { spectatorToken: spectatorTokenArg } : {}),
        }
      : connectUrl
        ? {
            kind: "join_server",
            playerName,
            url: connectUrl,
            ...(reconnectTokenArg ? { reconnectToken: reconnectTokenArg } : {}),
          }
        : {
            kind: "start_local",
            playerName,
            seed,
            width,
            height,
            bots: botCount,
            mapGen: directMapGen,
            maxTurns: 250,
            barbarians: true,
          };
    session = launchSession(initialAction, camera, audio, clientOptions, saveDir);
    wireSessionCallbacks(session);
  } else {
    lobby = new LobbyController(saveDir);
    if (hasFlag("name")) lobby.playerName = playerName;
    sdl.startTextInput();
  }

  let running = true;
  let cleanedUp = false;
  const cleanupAndExit = (exitCode = 0) => {
    if (cleanedUp) return;
    cleanedUp = true;
    running = false;
    try {
      if (session?.reconnectTimer) clearTimeout(session.reconnectTimer);
      session?.transport.close();
      session?.hostedServer?.stop();
    } catch {
      // Best-effort network shutdown
    }
    try {
      audio.destroy();
      renderer.destroy();
      atlas.destroy();
      sdl.destroy();
    } catch {
      // Best-effort native resource teardown
    }
    process.exit(exitCode);
  };

  const logFatalAndExit = (err: unknown) => {
    console.error("[Metis Client] Fatal error:", err);
    try {
      const logDir = join(userDataDir(), "logs");
      mkdirSync(logDir, { recursive: true });
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      writeFileSync(join(logDir, "crash.log"), `${new Date().toISOString()}\n${detail}\n`, { flag: "a" });
    } catch {
      // Never let crash logging mask the crash.
    }
    cleanupAndExit(1);
  };

  process.on("SIGINT", () => cleanupAndExit(0));
  process.on("SIGTERM", () => cleanupAndExit(0));
  process.on("unhandledRejection", (reason) => logFatalAndExit(reason));

  const handleGlobalWindowEvents = (evs: readonly SdlEvent[]) => {
    for (const ev of evs) {
      if (ev.type === "window_pixel_size_changed" || ev.type === "window_display_scale_changed") {
        syncWindowMetrics();
      } else if (ev.type === "window_resized") {
        const sz = sdl.getPixelSize();
        camera.resize(sz.w, sz.h);
        dirty = true;
      } else if (ev.type === "window_exposed") {
        dirty = true;
      } else if (ev.type === "key_down" && !ev.repeat && ev.key === SDLK_F11) {
        clientOptions.fullscreen = !clientOptions.fullscreen;
        sdl.setFullscreen(clientOptions.fullscreen);
        saveClientConfig(clientOptions);
        syncWindowMetrics();
      }
    }
  };

  let lastTimerDisplaySec: number | null = null;

  const loop = async (): Promise<void> => {
    if (!running) return;
    try {
      const isActive =
        input.hasActivePanKeys() ||
        Boolean(tournament?.playing) ||
        Boolean(replayViewer?.playing) ||
        Boolean(worldgen) ||
        Boolean(session?.controller.committed) ||
        Boolean(session?.controller.turnAnimator.isActive());

      const events = dirty ? sdl.pollEvents() : sdl.waitEvents(isActive ? 16 : 50);
      if (events.length > 0) dirty = true;

      if (tournament) {
        handleGlobalWindowEvents(events);
        const prevTurn = tournament.getCurrentView().turn;
        tournament.tick();
        if (tournament.playing || tournament.getCurrentView().turn !== prevTurn) dirty = true;
        const scale = Math.max(0.75, Math.min(2.0, clientOptions.uiScale));
        const effectiveScale = scale * sdl.getPixelDensity();
        const uiW = Math.floor(camera.viewportW / effectiveScale);
        const uiH = Math.floor(camera.viewportH / effectiveScale);
        const tres = tournament.processEvents(
          scaleEvents(events, scale),
          camera,
          renderer.tournamentHud,
          uiW,
          uiH,
          renderer.spectatorInspector,
          scale,
          renderer.eventFeed,
          renderer.tournamentStandings,
        );
        if (tres.quit) {
          cleanupAndExit(0);
          return;
        }
        if (tres.exitTournament) {
          tournament = null;
          lobby = new LobbyController(saveDir);
          lobby.playerName = playerName;
          sdl.startTextInput();
          dirty = true;
        } else if (dirty) {
          renderer.renderTournament(tournament, camera, clientOptions.uiScale);
          dirty = false;
        }
        setTimeout(() => void loop(), 0);
        return;
      }

      if (replayViewer) {
        handleGlobalWindowEvents(events);
        const prevTurn = replayViewer.getCurrentView().turn;
        replayViewer.tick();
        if (replayViewer.playing || replayViewer.getCurrentView().turn !== prevTurn) dirty = true;
        const res = replayViewer.processEvents(
          scaleEvents(events, clientOptions.uiScale),
          camera,
          renderer.replayHud,
          renderer.spectatorInspector,
        );
        if (res.quit) {
          cleanupAndExit(0);
          return;
        }
        if (res.exitReplay) {
          replayViewer = null;
          lobby = new LobbyController(saveDir);
          lobby.playerName = playerName;
          lobby.navigate("replays");
          sdl.startTextInput();
          dirty = true;
        } else if (dirty) {
          renderer.renderReplay(replayViewer, camera, clientOptions.uiScale);
          dirty = false;
        }
        setTimeout(() => void loop(), 0);
        return;
      }

      if (worldgen && !session) {
        handleGlobalWindowEvents(events);
        worldgen.update(performance.now());
        const wres = worldgen.processEvents(scaleEvents(events, clientOptions.uiScale), renderer.worldGenRenderer);
        if (wres.quit) {
          cleanupAndExit(0);
          return;
        }
        if (wres.back) {
          const name = worldgen.playerName;
          worldgen = null;
          lobby = new LobbyController(saveDir);
          lobby.playerName = name;
          dirty = true;
        } else if (wres.launch && wres.launch.kind !== "open_replay" && wres.launch.kind !== "start_tournament") {
          try {
            session = launchSession(wres.launch, camera, audio, clientOptions, saveDir);
            wireSessionCallbacks(session);
            sdl.stopTextInput();
            worldgen = null;
            dirty = true;
          } catch (err) {
            if (worldgen) worldgen.statusMessage = `Failed: ${err instanceof Error ? err.message : String(err)}`;
            dirty = true;
          }
        }
        if (worldgen && dirty) {
          renderer.renderWorldGen(worldgen, camera.viewportW, camera.viewportH, clientOptions.uiScale);
          dirty = false;
        }
        setTimeout(() => void loop(), 0);
        return;
      }

      if (lobby && !session) {
        handleGlobalWindowEvents(events);
        const uiEvents = scaleEvents(events, clientOptions.uiScale);
        if (lobbyCivilopedia.open) {
          const pRes = lobbyCivilopedia.processEvents(uiEvents, renderer.civilopediaModal, () =>
            sdl.getClipboardText(),
          );
          if (pRes.quit) {
            cleanupAndExit(0);
            return;
          }
          if (dirty) {
            renderer.renderLobby(lobby, camera.viewportW, camera.viewportH, lobbyCivilopedia, clientOptions.uiScale);
            dirty = false;
          }
          setTimeout(() => void loop(), 0);
          return;
        }
        const res = lobby.processEvents(uiEvents, renderer.lobbyRenderer, () => sdl.getClipboardText());
        if (res.quit) {
          cleanupAndExit(0);
          return;
        }
        if (res.openCivilopedia) {
          lobbyCivilopedia.openTo();
          renderer.renderLobby(lobby, camera.viewportW, camera.viewportH, lobbyCivilopedia, clientOptions.uiScale);
          dirty = false;
          setTimeout(() => void loop(), 0);
          return;
        }
        if (res.openWorldGen) {
          const parsedSeed = Number.parseInt(lobby.seedText.trim(), 10);
          worldgen = new WorldGenController({
            playerName: lobby.playerName,
            ...(Number.isInteger(parsedSeed) && parsedSeed >= 1 ? { seed: parsedSeed } : {}),
          });
          lobby = null;
          renderer.renderWorldGen(worldgen, camera.viewportW, camera.viewportH, clientOptions.uiScale);
          dirty = false;
          setTimeout(() => void loop(), 0);
          return;
        }
        if (res.launch) {
          try {
            if (res.launch.kind === "open_replay") {
              replayViewer = launchReplay(res.launch.path, camera);
            } else if (res.launch.kind === "start_tournament") {
              tournament = await launchTournament({
                seed: res.launch.seed,
                width: res.launch.width,
                height: res.launch.height,
                wrapX: res.launch.wrapX,
                mapGen: res.launch.mapGen,
                maxTurns: res.launch.maxTurns,
                barbarians: res.launch.barbarians,
                slots: res.launch.slots,
                saveDir,
              });
            } else {
              session = launchSession(res.launch, camera, audio, clientOptions, saveDir);
              wireSessionCallbacks(session);
            }
            sdl.stopTextInput();
            lobby = null;
            dirty = true;
          } catch (err) {
            if (lobby) {
              lobby.statusMessage = `Failed: ${err instanceof Error ? err.message : String(err)}`;
            }
            dirty = true;
          }
        } else if (dirty) {
          renderer.renderLobby(lobby, camera.viewportW, camera.viewportH, lobbyCivilopedia, clientOptions.uiScale);
          dirty = false;
        }
        setTimeout(() => void loop(), 0);
        return;
      }

      if (session) {
        // Pre-game multiplayer waiting room (shown until `game_start` arrives)
        const inWaitingRoom =
          session.controller.view === null &&
          (session.action.kind === "host_server" || session.action.kind === "join_server");
        if (inWaitingRoom) {
          handleGlobalWindowEvents(events);
          for (const ev of events) {
            if (ev.type === "quit") {
              cleanupAndExit(0);
              return;
            }
          }
          const wrAction = renderer.waitingRoomRenderer.handleEvents(
            scaleEvents(events, clientOptions.uiScale),
            session.controller,
            session.serverUrl,
          );
          if (wrAction === "leave" || returnToMenuRequested) {
            returnToMenuRequested = false;
            if (session.reconnectTimer) clearTimeout(session.reconnectTimer);
            session.transport.close();
            session.hostedServer?.stop();
            session = null;
            lobby = new LobbyController(saveDir);
            lobby.playerName = playerName;
            sdl.startTextInput();
            dirty = true;
          } else if (dirty) {
            renderer.renderWaitingRoom(
              session.controller,
              session.serverUrl,
              camera.viewportW,
              camera.viewportH,
              clientOptions.uiScale,
            );
            dirty = false;
          }
          setTimeout(() => void loop(), 0);
          return;
        }

        const remSec = session.controller.getRemainingTurnTimerSec();
        if (remSec !== lastTimerDisplaySec) {
          lastTimerDisplaySec = remSec;
          dirty = true;
        }
        if (session.controller.turnAnimator.isActive()) {
          session.controller.turnAnimator.update(performance.now());
          dirty = true;
        }
        for (const ev of events) {
          if (ev.type === "window_display_scale_changed") {
            syncWindowMetrics();
          }
        }
        const res = input.processEvents(events, session.controller, camera, renderer.getInputUiContext());
        if (res.quit) {
          cleanupAndExit(0);
          return;
        }
        if (res.dirty) dirty = true;

        if (regenerateRequested && session.action.kind === "start_local") {
          regenerateRequested = false;
          const currentOptions: ClientOptions = { ...session.controller.options };
          const nextSeed = rollDifferentSeed(session.action.seed);
          const nextAction = { ...session.action, seed: nextSeed };
          if (session.reconnectTimer) clearTimeout(session.reconnectTimer);
          session.transport.close();
          session.hostedServer?.stop();
          session = launchSession(nextAction, camera, audio, currentOptions, saveDir);
          wireSessionCallbacks(session);
          session.controller.statusMessage = `World regenerated (Seed: ${nextSeed})`;
          renderer.render(session.controller, camera);
          dirty = false;
        } else if (returnToMenuRequested) {
          returnToMenuRequested = false;
          if (session.reconnectTimer) clearTimeout(session.reconnectTimer);
          session.transport.close();
          session.hostedServer?.stop();
          session = null;
          lobby = new LobbyController(saveDir);
          lobby.playerName = playerName;
          sdl.startTextInput();
          dirty = true;
        } else if (dirty) {
          renderer.render(session.controller, camera);
          dirty = false;
        }
      }
      setTimeout(() => void loop(), 0);
    } catch (err) {
      logFatalAndExit(err);
    }
  };

  setTimeout(() => void loop(), 0);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error("[Metis Client] Fatal error:", err);
    try {
      const logDir = join(userDataDir(), "logs");
      mkdirSync(logDir, { recursive: true });
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      writeFileSync(join(logDir, "crash.log"), `${new Date().toISOString()}\n${detail}\n`, { flag: "a" });
    } catch {
      // Never let crash logging mask the crash.
    }
    process.exit(1);
  });
}
