/**
 * Regenerates the README screenshot gallery from the real SDL3 client.
 *
 * Every frame is drawn by the production renderers (`renderLobby`, `render`, `renderTournament`) into an SDL
 * software renderer attached to a dummy window, then read back and encoded with SDL3_image. The game states
 * behind them are real: a `LobbyController` for the menus, a `GameRoom` plus three `StrategicBot`s for the
 * local game, and a `TournamentController` for the AI Tournament spectator frame.
 *
 * Usage:
 *   bun run screenshots                      # writes docs/screenshots/*.png
 *   bun run screenshots --out /tmp/shots     # writes elsewhere
 *   bun run screenshots --seed 42            # local-game map seed (default 42)
 *
 * After running, losslessly shrink the results:
 *   optipng -o2 -strip all docs/screenshots/*.png
 */

import { dlopen, FFIType } from "bun:ffi";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { StrategicBot } from "@metis/bot";
import { createMemoryTransportPair, flushMemoryTransports } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import {
  DEFAULT_MAPGEN_PARAMS,
  getAvailableTechs,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  TERRAINS,
} from "@metis/shared";
import { HexemplioAtlas } from "../src/atlas";
import { CivilopediaState } from "../src/civilopedia-modal";
import { ClientController } from "../src/client-state";
import { Camera } from "../src/hex-projection";
import { LobbyController, type MenuScreen } from "../src/lobby-screen";
import { fontPath, resolveLibPath } from "../src/platform";
import { ClientRenderer } from "../src/renderer";
import { Sdl3Context, setSdlHint } from "../src/sdl3";
import { TournamentController } from "../src/tournament-mode";

const W = 1600;
const H = 1000;
const ROOT = resolve(import.meta.dir, "../../..");
const TOURNAMENT_SEED = 2026;
const LOCAL_GAME_TURNS = 12;

function argValue(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  const value = idx >= 0 ? process.argv[idx + 1] : undefined;
  if (idx >= 0 && !value) throw new Error(`${flag} needs a value`);
  return value ?? null;
}

const OUT = resolve(argValue("--out") ?? join(ROOT, "docs", "screenshots"));
const LOCAL_GAME_SEED = Number(argValue("--seed") ?? "42");

process.env.SDL_VIDEO_DRIVER = "dummy";
process.env.SDL_AUDIODRIVER = "dummy";
setSdlHint("SDL_VIDEO_DRIVER", "dummy");
setSdlHint("SDL_RENDER_DRIVER", "software");

// SDL3 returns a new surface from SDL_RenderReadPixels; SDL3_image writes it as PNG.
const sdlLib = dlopen(resolveLibPath("SDL3"), {
  SDL_RenderReadPixels: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  SDL_DestroySurface: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_GetError: { args: [], returns: FFIType.cstring },
});
const imgLib = dlopen(resolveLibPath("SDL3_image"), {
  IMG_SavePNG: { args: [FFIType.ptr, FFIType.cstring], returns: FFIType.bool },
});

function capture(sdl: Sdl3Context, file: string): void {
  const surface = sdlLib.symbols.SDL_RenderReadPixels(sdl.renderer, null);
  if (!surface) throw new Error(`SDL_RenderReadPixels failed: ${sdlLib.symbols.SDL_GetError()}`);
  const path = join(OUT, file);
  const ok = imgLib.symbols.IMG_SavePNG(surface, Buffer.from(`${path}\0`));
  sdlLib.symbols.SDL_DestroySurface(surface);
  if (!ok) throw new Error(`IMG_SavePNG failed: ${path}`);
  console.log(`wrote ${path}`);
}

async function settle(ready: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    await flushMemoryTransports();
    if (ready()) return;
    await Promise.resolve();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function selectResearch(controller: ClientController): void {
  const view = controller.view;
  if (!view || view.self.currentResearch !== null) return;
  const pick = getAvailableTechs(new Set(view.self.knownTechs))[0];
  if (pick) controller.setResearch(pick);
}

function captureMenus(sdl: Sdl3Context, renderer: ClientRenderer, saveDir: string): void {
  const lobby = new LobbyController(saveDir);
  const shot = (screen: MenuScreen, file: string): void => {
    lobby.navigate(screen);
    renderer.renderLobby(lobby, W, H, new CivilopediaState(), 1.0);
    capture(sdl, file);
  };

  shot("main_menu", "main-menu.png");
  shot("new_game", "new-game-setup.png");
  shot("ai_tournament", "ai-tournament-setup.png");
  shot("multiplayer_host", "multiplayer-host.png");

  // Civilopedia over the main menu, opened on a real unit entry.
  const pedia = new CivilopediaState();
  pedia.openTo({ category: "units", id: "legion" });
  lobby.navigate("main_menu");
  renderer.renderLobby(lobby, W, H, pedia, 1.0);
  capture(sdl, "civilopedia.png");
}

async function captureTournament(
  sdl: Sdl3Context,
  renderer: ClientRenderer,
  camera: Camera,
  saveDir: string,
): Promise<void> {
  const tournament = await TournamentController.create({
    seed: TOURNAMENT_SEED,
    hexRadius: 14,
    mapGen: { ...DEFAULT_MAPGEN_PARAMS, script: "pangaea" },
    maxTurns: 250,
    barbarians: true,
    saveDir,
    slots: [
      { nationId: "rome", leaderId: "julius_caesar" },
      { nationId: "greece", leaderId: "alexander" },
      { nationId: "egypt", leaderId: "hatshepsut" },
      { nationId: "china", leaderId: "qin_shi_huang" },
    ],
  });
  try {
    for (let i = 0; i < 12; i++) await tournament.stepTurn();
    // Show the full omniscient observer map rather than four mostly-dark fog bubbles.
    tournament.toggleObserverFog();
    await settle(
      () => tournament.getCurrentView().tiles.every((tile) => tile.visibility === "visible"),
      "full observer map",
    );
    const view = tournament.getCurrentView();
    camera.zoom = 0.45;
    camera.centerOn(
      { col: Math.floor(view.topology.width / 2), row: Math.floor(view.topology.height / 2) },
      view.topology,
    );
    renderer.renderTournament(tournament, camera, 1.0);
    capture(sdl, "ai-tournament.png");
  } finally {
    tournament.dispose();
  }
}

/**
 * Real player moves: walk every non-settler unit outward so the fog actually lifts and the frame shows
 * explored terrain instead of a five-tile vision bubble.
 */
function explore(controller: ClientController, capital: HexCoord): void {
  const view = controller.getPreviewView();
  if (!view) return;
  for (const unit of view.units.filter((u) => u.ownerId === view.self.id && u.type !== "settlers")) {
    if (unit.movesLeft <= 0) continue;
    const passable = (coord: HexCoord): boolean => {
      const tile = view.tiles[hexToIndex(coord, view.topology)];
      if (!tile) return false;
      return tile.visibility === "unknown" || !(tile.terrain && TERRAINS[tile.terrain].isWater);
    };
    const scored = hexNeighbors(unit, view.topology)
      .filter(passable)
      .map((coord, dir) => ({
        coord,
        dir,
        score:
          (view.tiles[hexToIndex(coord, view.topology)]?.visibility === "unknown" ? 100 : 0) +
          hexDistance(coord, capital, view.topology),
      }))
      .sort((a, b) => b.score - a.score || a.dir - b.dir);
    const best = scored[0];
    if (!best) continue;
    controller.selectUnitById(unit.id);
    let cursor = best.coord;
    for (let step = 0; step < 4; step++) {
      const next = hexNeighbors(cursor, view.topology)[best.dir];
      if (!next || !passable(next)) break;
      cursor = next;
    }
    controller.rightClickHex(cursor);
  }
  controller.clearSelection();
}

async function captureLocalGame(
  sdl: Sdl3Context,
  renderer: ClientRenderer,
  camera: Camera,
  saveDir: string,
): Promise<void> {
  const room = new GameRoom({
    minPlayers: 4,
    saveDir,
    config: {
      seed: LOCAL_GAME_SEED,
      hexRadius: 14,
      turnMode: "wego",
      maxTurns: 250,
      barbarians: false,
      mapGen: { ...DEFAULT_MAPGEN_PARAMS, script: "pangaea" },
    },
  });
  try {
    const humanPair = createMemoryTransportPair("human-1");
    room.attachConnection(humanPair.server);
    for (let i = 1; i <= 3; i++) {
      const botPair = createMemoryTransportPair(`bot-${i}`);
      room.attachConnection(botPair.server);
      new StrategicBot(`Bot-${i}`, botPair.client).start();
    }

    const controller = new ClientController("Player", humanPair.client);
    controller.connect();
    await settle(() => controller.view !== null, "local game view");

    const firstView = controller.view!;
    const settler = firstView.units.find((u) => u.ownerId === firstView.self.id && u.type === "settlers");
    if (!settler) throw new Error("local game had no starting settler");
    const capital: HexCoord = { col: settler.col, row: settler.row };
    controller.selectUnitById(settler.id);
    controller.issueUnitOrder("found_city");
    selectResearch(controller);
    controller.endTurn();
    await settle(() => controller.view?.turn === 2, "turn 2");
    for (let target = 3; target <= LOCAL_GAME_TURNS; target++) {
      explore(controller, capital);
      selectResearch(controller);
      controller.endTurn();
      await settle(() => controller.view?.turn === target, `turn ${target}`);
    }

    const view = controller.getPreviewView();
    if (!view) throw new Error("local game lost its view");
    // Fog beyond the scouted region is genuine, so fit the viewport to the tiles that exist.
    const seen = view.tiles.filter((t) => t.visibility !== "unknown");
    const minCol = Math.min(...seen.map((t) => t.col));
    const maxCol = Math.max(...seen.map((t) => t.col));
    const minRow = Math.min(...seen.map((t) => t.row));
    const maxRow = Math.max(...seen.map((t) => t.row));
    const spanCols = Math.max(6, maxCol - minCol + 1);
    const spanRows = Math.max(6, maxRow - minRow + 1);
    camera.zoom = Math.max(0.7, Math.min(1.5, Math.min((W * 0.98) / (spanCols * 63), (H * 0.72) / (spanRows * 64))));
    controller.skipTurnAnimation();
    controller.clearSelection();
    controller.setHoveredHex(null);
    camera.centerOn({ col: capital.col, row: capital.row }, view.topology);
    renderer.render(controller, camera);
    capture(sdl, "game-map.png");

    controller.setResearchGoal("the_republic");
    controller.openTechModal();
    controller.setHoveredHex(null);
    renderer.techModal.hoveredTechId = "the_republic";
    renderer.render(controller, camera);
    capture(sdl, "tech-tree.png");
    controller.closeTechModal();
  } finally {
    room.dispose();
  }
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  for (const entry of readdirSync(OUT)) {
    if (entry.endsWith(".png")) unlinkSync(join(OUT, entry));
  }

  const tmp = mkdtempSync(join(tmpdir(), "metis-shots-"));
  const sdl = Sdl3Context.create("Metis screenshot capture", W, H, fontPath());
  const atlas = new HexemplioAtlas(sdl, join(ROOT, "assets", "hexemplio"));
  const renderer = new ClientRenderer(sdl, atlas);
  const camera = new Camera(W, H);
  try {
    captureMenus(sdl, renderer, tmp);
    await captureTournament(sdl, renderer, camera, tmp);
    await captureLocalGame(sdl, renderer, camera, tmp);
  } finally {
    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`CAPTURED ${OUT}`);
}

await main();
