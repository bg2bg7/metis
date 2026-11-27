import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_MAPGEN_PARAMS } from "@metis/shared";
import type { PlayerView } from "@metis/engine";
import { HexemplioAtlas } from "./atlas";
import { probeMixerLibrary, probeMixerOgg } from "./audio";
import { CivilopediaState } from "./civilopedia-modal";
import { LobbyController } from "./lobby-screen";
import { bundledFontPath, defaultSaveDir, fontPath, resourceRoot } from "./platform";
import { ClientRenderer } from "./renderer";
import { Sdl3Context, setSdlHint } from "./sdl3";
import { TournamentController } from "./tournament-mode";
import { METIS_VERSION } from "./version";

export interface SelfTestResult {
  readonly hash: string;
  readonly sheets: string;
  readonly turn: number;
}

function timeout(ms: number, message: string): Promise<never> {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    // Do not keep the process alive for a timer we no longer care about.
    timer.unref();
  });
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Canonical, integer-only digest of a `PlayerView`.
 *
 * Floats are excluded on purpose: Linux and Windows must produce the same string for the same
 * game, so the release build can compare the two `--selftest` hashes.
 */
export function summarizeView(view: PlayerView): string {
  const players = [...view.players]
    .sort((a, b) => a.id - b.id)
    .map((p) => `${p.id}:${p.nationId ?? "-"}:${p.alive ? 1 : 0}:${p.score}:${p.culture}`);
  const units = [...view.units]
    .sort((a, b) => a.id - b.id)
    .map(
      (u) =>
        `${u.id}:${u.ownerId}:${u.type}:${u.col}:${u.row}:${u.hp}:${u.movesLeft}:${u.veteranLevel}:` +
        `${u.fortified ? 1 : 0}:${u.homeCityId ?? -1}:${u.workerTask?.kind ?? "-"}:${u.fuelLeft}:` +
        `${u.transportId ?? -1}:${u.cargoIds.join(".")}`,
    );
  const cities = [...view.cities]
    .sort((a, b) => a.id - b.id)
    .map((c) => `${c.id}:${c.ownerId}:${c.col}:${c.row}:${c.size}:${c.hasWalls ? 1 : 0}`);
  const tiles = view.tiles.map(
    (t) =>
      `${t.col}:${t.row}:${t.visibility}:${t.terrain ?? "-"}:${t.resource ?? "-"}:${t.ownerId ?? "-"}:` +
      `${(t.extras ?? []).join(".")}`,
  );
  return [players.join(";"), units.join(";"), cities.join(";"), tiles.join(";")].join("|");
}

/**
 * End-to-end check of a packaged install: libraries, assets, font, renderer, sounds, and a real
 * two-bot game. Runs entirely on SDL's dummy video/audio drivers and the software renderer, so it
 * needs no display server.
 */
export async function runSelfTest(): Promise<SelfTestResult> {
  // Belt and braces: the environment variables cover child processes, the hints cover this one
  // (SDL already loaded its library, and its `SDL_*` environment snapshot, before main() ran).
  process.env.SDL_VIDEO_DRIVER = "dummy";
  process.env.SDL_RENDER_DRIVER = "software";
  process.env.SDL_AUDIODRIVER = "dummy";
  setSdlHint("SDL_VIDEO_DRIVER", "dummy");
  setSdlHint("SDL_RENDER_DRIVER", "software");
  setSdlHint("SDL_AUDIO_DRIVER", "dummy");

  const root = resourceRoot();
  const bundledFont = bundledFontPath();
  if (!existsSync(bundledFont)) {
    throw new Error(`selftest: bundled font missing at ${bundledFont}`);
  }

  const sdl = Sdl3Context.create(`Metis ${METIS_VERSION} selftest`, 1280, 800, fontPath(), {
    fullscreen: false,
    uiScale: 1.0,
  });
  const atlas = new HexemplioAtlas(sdl, join(root, "assets", "hexemplio"));
  let renderer: ClientRenderer | null = null;
  try {
    if (!sdl.font) throw new Error(`selftest: no font loaded from ${fontPath() ?? "<none>"}`);
    const measured = sdl.measureText(`Metis ${METIS_VERSION} — …`, "title");
    if (measured.w <= 0) throw new Error("selftest: measureText returned zero width");

    const sheets = atlas.loadAllTextures();
    if (sheets.total === 0 || sheets.loaded !== sheets.total) {
      throw new Error(`selftest: loaded ${sheets.loaded}/${sheets.total} sprite sheets`);
    }

    if (!probeMixerLibrary()) throw new Error("selftest: SDL3_mixer did not load");
    const ogg = join(root, "assets", "sounds", "foot3.ogg");
    if (!probeMixerOgg(ogg)) throw new Error(`selftest: failed to decode ${ogg}`);

    renderer = new ClientRenderer(sdl, atlas);
    renderer.renderLobby(new LobbyController(defaultSaveDir()), 1280, 800, new CivilopediaState(), 1.0);

    const controller = await TournamentController.create({
      seed: 4242,
      width: 20,
      height: 14,
      wrapX: true,
      mapGen: { ...DEFAULT_MAPGEN_PARAMS, script: "pangaea" },
      maxTurns: 5,
      barbarians: false,
      difficulty: "prince",
      slots: [{}, {}],
      saveDir: defaultSaveDir(),
    });
    await Promise.race([controller.stepTurn(), timeout(60_000, "selftest turn timed out")]);
    const view = controller.getCurrentView();
    if (view.turn < 2) throw new Error(`selftest expected turn >= 2, got ${view.turn}`);

    return {
      hash: fnv1a32(summarizeView(view)),
      sheets: `${sheets.loaded}/${sheets.total}`,
      turn: view.turn,
    };
  } finally {
    renderer?.destroy();
    atlas.destroy();
    sdl.destroy();
  }
}
