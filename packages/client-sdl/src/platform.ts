import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/**
 * Single source of truth for install, resource and per-user paths.
 *
 * The packaged client is a plain folder: the compiled binary sits next to `assets/`
 * and (on Linux) `lib/libSDL3*.so.0`. Source-tree runs keep working through the
 * `resolve(import.meta.dir, "../../..")` fallback in {@link resourceRoot}.
 */

export type SdlLibraryName = "SDL3" | "SDL3_image" | "SDL3_ttf" | "SDL3_mixer";

export function sdlLibraryFileName(
  base: SdlLibraryName,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") return `${base}.dll`;
  if (platform === "darwin") return `lib${base}.dylib`;
  return `lib${base}.so.0`;
}

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function configDirFor(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  if (platform === "win32") {
    return join(nonEmpty(env.APPDATA) ?? join(home, "AppData", "Roaming"), "Metis");
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support", "Metis");
  }
  return join(nonEmpty(env.XDG_CONFIG_HOME) ?? join(home, ".config"), "metis");
}

export function dataDirFor(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  if (platform === "win32") {
    return join(nonEmpty(env.APPDATA) ?? join(home, "AppData", "Roaming"), "Metis");
  }
  if (platform === "darwin") {
    return join(home, "Library", "Application Support", "Metis");
  }
  return join(nonEmpty(env.XDG_DATA_HOME) ?? join(home, ".local", "share"), "metis");
}

export function isHeadlessDummy(): boolean {
  return process.env.SDL_VIDEO_DRIVER === "dummy" || process.env.SDL_AUDIODRIVER === "dummy";
}

export function userConfigDir(): string {
  return configDirFor(process.platform, process.env, homedir());
}

export function userDataDir(): string {
  return dataDirFor(process.platform, process.env, homedir());
}

export function savesDir(): string {
  return join(userDataDir(), "saves");
}

/**
 * Where the game writes saves and replays. Headless runs (tests, `--selftest`) keep the
 * repo-relative `saves/` so they never touch the player's real data directory.
 */
export function defaultSaveDir(): string {
  return isHeadlessDummy() ? "saves" : savesDir();
}

/** Folder holding the executable (and therefore `assets/` and `lib/` in a packaged build). */
export function installRoot(): string {
  const metisHome = nonEmpty(process.env.METIS_HOME);
  if (metisHome) return resolve(metisHome);
  return dirname(process.execPath);
}

function resourceCandidates(): string[] {
  const execDir = dirname(process.execPath);
  const candidates: string[] = [];
  const metisHome = nonEmpty(process.env.METIS_HOME);
  if (metisHome) candidates.push(resolve(metisHome));
  candidates.push(execDir);
  candidates.push(join(execDir, "..", "Resources"));
  const appDir = nonEmpty(process.env.APPDIR);
  if (appDir) candidates.push(join(appDir, "usr", "share", "metis"));
  candidates.push(resolve(import.meta.dir, "../../.."));
  return candidates.map((c) => resolve(c));
}

/** First root containing the Hexemplio sprite sheets. Throws when nothing matches. */
export function resourceRoot(): string {
  const candidates = resourceCandidates();
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "assets", "hexemplio", "hexemplio", "terrain.spec"))) {
      return candidate;
    }
  }
  throw new Error(
    `Metis assets not found. Set METIS_HOME to the folder containing assets/. Tried: ${candidates.join(", ")}`,
  );
}

function libSearchDirs(): string[] {
  const execDir = dirname(process.execPath);
  const root = installRoot();
  if (process.platform === "darwin") {
    return [join(execDir, "..", "Frameworks"), join(root, "Frameworks"), join(root, "lib"), root];
  }
  return [join(root, "lib"), root];
}

/**
 * Absolute path of a bundled SDL3 library, or the bare file name when none is bundled
 * (system install / development machine).
 */
export function resolveLibPath(base: SdlLibraryName): string {
  const fileName = sdlLibraryFileName(base);
  for (const dir of libSearchDirs()) {
    const candidate = join(dir, fileName);
    if (existsSync(candidate)) return candidate;
  }
  return fileName;
}

export function bundledFontPath(): string {
  return join(resourceRoot(), "assets", "fonts", "DejaVuSans.ttf");
}

function systemFontCandidates(platform: NodeJS.Platform): string[] {
  if (platform === "win32") {
    const windir = nonEmpty(process.env.WINDIR) ?? "C:\\Windows";
    return [join(windir, "Fonts", "segoeui.ttf"), join(windir, "Fonts", "arial.ttf")];
  }
  if (platform === "darwin") {
    return ["/System/Library/Fonts/Helvetica.ttc", "/System/Library/Fonts/Supplemental/Arial.ttf"];
  }
  return [
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
  ];
}

/** Bundled DejaVu Sans when present, else the first existing platform font. */
export function fontPath(): string | null {
  const bundled = bundledFontPath();
  if (existsSync(bundled)) return bundled;
  for (const candidate of systemFontCandidates(process.platform)) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
