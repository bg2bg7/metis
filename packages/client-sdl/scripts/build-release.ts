#!/usr/bin/env bun
/**
 * Builds the v0.1 alpha release folders and archives:
 *
 *   dist/release/Metis-<version>-linux-x64.tar.gz
 *   dist/release/Metis-<version>-win64.zip
 *   dist/release/SHA256SUMS
 *
 * Everything the client needs at runtime is copied in: the compiled binary, the four SDL3
 * libraries, the Hexemplio/Amplio2 assets, sounds, a bundled font, and third-party licenses.
 *
 * Run from anywhere: `bun run package` (root script).
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { METIS_VERSION } from "../src/version";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const DIST = join(REPO_ROOT, "dist");
const CACHE = join(DIST, "cache");
const SDL_LINUX = join(DIST, "sdl-linux");
const STAGE = join(DIST, "stage");
const RELEASE = join(DIST, "release");

const LINUX_NAME = `Metis-${METIS_VERSION}-linux-x64`;
const WIN_NAME = `Metis-${METIS_VERSION}-win64`;
const LINUX_DIR = join(STAGE, LINUX_NAME);
const WIN_DIR = join(STAGE, WIN_NAME);

const LINUX_SDL_LIBS = ["libSDL3.so.0", "libSDL3_image.so.0", "libSDL3_ttf.so.0", "libSDL3_mixer.so.0"];

const BUN = process.execPath;

function log(message: string): void {
  console.log(`[package] ${message}`);
}

function fail(message: string): never {
  throw new Error(`[package] ${message}`);
}

function run(cmd: string, args: readonly string[], opts: { cwd?: string; env?: Record<string, string> } = {}): string {
  const result = spawnSync(cmd, args, {
    cwd: opts.cwd ?? REPO_ROOT,
    encoding: "utf8",
    env: opts.env ? { ...process.env, ...opts.env } : process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) fail(`${cmd} failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    fail(`${cmd} ${args.join(" ")} exited ${result.status}\n${detail}`);
  }
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

function runVisible(cmd: string, args: readonly string[], cwd = REPO_ROOT): void {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit", env: process.env });
  if (result.error) fail(`${cmd} failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`${cmd} ${args.join(" ")} exited ${result.status}`);
}


function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// ---------------------------------------------------------------------------
// Linux SDL3 libraries (built in Ubuntu 22.04, see build-sdl-linux.sh)
// ---------------------------------------------------------------------------

function ensureLinuxSdl(): void {
  const missing = LINUX_SDL_LIBS.filter((lib) => !existsSync(join(SDL_LINUX, lib)));
  if (missing.length === 0) {
    log(`reusing ${SDL_LINUX}`);
    return;
  }
  if (Bun.which("docker") === null) {
    fail(
      `missing ${missing.join(", ")} in dist/sdl-linux and docker is not installed.\n` +
        `Run: docker run --rm --platform=linux/amd64 -v "$PWD:/work" -w /work ` +
        `-e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" ubuntu:22.04 ` +
        `bash /work/packages/client-sdl/scripts/build-sdl-linux.sh`,
    );
  }
  log(`building SDL3 for linux-x64 in Ubuntu 22.04 (missing ${missing.join(", ")})`);
  runVisible("docker", [
    "run",
    "--rm",
    "--platform=linux/amd64",
    "-v",
    `${REPO_ROOT}:/work`,
    "-w",
    "/work",
    "-e",
    `HOST_UID=${process.getuid?.() ?? 0}`,
    "-e",
    `HOST_GID=${process.getgid?.() ?? 0}`,
    "ubuntu:22.04",
    "bash",
    "/work/packages/client-sdl/scripts/build-sdl-linux.sh",
  ]);
  const stillMissing = LINUX_SDL_LIBS.filter((lib) => !existsSync(join(SDL_LINUX, lib)));
  if (stillMissing.length > 0) fail(`SDL build did not produce ${stillMissing.join(", ")}`);
}

// ---------------------------------------------------------------------------
// Windows SDL3 DLLs (official release archives, hash-pinned)
// ---------------------------------------------------------------------------

interface WindowsAsset {
  readonly repo: string;
  readonly tag: string;
  readonly file: string;
  readonly sha256: string;
  readonly dlls: readonly string[];
}

const WINDOWS_ASSETS: readonly WindowsAsset[] = [
  {
    repo: "SDL",
    tag: "release-3.4.20",
    file: "SDL3-3.4.20-win32-x64.zip",
    sha256: "368bed8b24e44ad9ea372990814f2343fcfb9e468abb7f8f4a3bc146c7304752",
    dlls: ["SDL3.dll"],
  },
  {
    repo: "SDL_image",
    tag: "release-3.4.8",
    file: "SDL3_image-3.4.8-win32-x64.zip",
    sha256: "16cd6e16c0e88ad55d63fd27921811aea5c1e9d10a5607fa588f48bd4f03a754",
    dlls: ["SDL3_image.dll", "optional/libpng16-16.dll"],
  },
  {
    repo: "SDL_ttf",
    tag: "release-3.2.2",
    file: "SDL3_ttf-3.2.2-win32-x64.zip",
    sha256: "13455007029cf487c5aacaa6ff84406be78ffdbed08f933aba3668680ff245f8",
    dlls: ["SDL3_ttf.dll"],
  },
  {
    repo: "SDL_mixer",
    tag: "release-3.2.4",
    file: "SDL3_mixer-3.2.4-win32-x64.zip",
    sha256: "9af526f8defc72ca3b979a6dc4d9e549e5be4dd8db3190cfa8941923a78f73cb",
    dlls: ["SDL3_mixer.dll"],
  },
];

/** Downloads, verifies and extracts each Windows archive; returns the extraction roots. */
function ensureWindowsAssets(): Map<string, string> {
  mkdirSync(CACHE, { recursive: true });
  const roots = new Map<string, string>();
  for (const asset of WINDOWS_ASSETS) {
    const archive = join(CACHE, asset.file);
    if (!existsSync(archive)) {
      const url = `https://github.com/libsdl-org/${asset.repo}/releases/download/${asset.tag}/${asset.file}`;
      log(`downloading ${asset.file}`);
      run("curl", ["-fL", "--retry", "3", "--retry-all-errors", "--connect-timeout", "30", "-o", archive, url]);
    }
    const actual = sha256(archive);
    if (actual !== asset.sha256) {
      fail(`${asset.file} sha256 mismatch: expected ${asset.sha256}, got ${actual}`);
    }
    const extractDir = join(CACHE, basename(asset.file, ".zip"));
    if (!existsSync(join(extractDir, ".extracted"))) {
      rmSync(extractDir, { recursive: true, force: true });
      mkdirSync(extractDir, { recursive: true });
      run("unzip", ["-oq", archive, "-d", extractDir]);
      writeFileSync(join(extractDir, ".extracted"), "");
    }
    for (const dll of asset.dlls) {
      if (!existsSync(join(extractDir, dll))) fail(`${asset.file} is missing ${dll}`);
    }
    if (!existsSync(join(extractDir, "LICENSE.txt"))) fail(`${asset.file} is missing LICENSE.txt`);
    roots.set(asset.repo, extractDir);
  }
  return roots;
}

// ---------------------------------------------------------------------------
// Staging
// ---------------------------------------------------------------------------

function copyAssets(target: string): void {
  const assets = join(target, "assets");
  mkdirSync(assets, { recursive: true });
  for (const dir of ["hexemplio", "sounds", "fonts"]) {
    cpSync(join(REPO_ROOT, "assets", dir), join(assets, dir), { recursive: true });
  }
  copyFileSync(join(REPO_ROOT, "LICENSE"), join(target, "LICENSE"));
  copyFileSync(join(REPO_ROOT, "README.md"), join(target, "README.md"));
}

function copyLicenses(target: string, windowsRoots: Map<string, string>): void {
  const licenses = join(target, "THIRD_PARTY_LICENSES");
  mkdirSync(licenses, { recursive: true });
  const fromRepo: Array<[string, string]> = [
    [join(REPO_ROOT, "LICENSES", "Bun.txt"), "Bun.txt"],
    [join(REPO_ROOT, "LICENSES", "GPL-2.0.txt"), "GPL-2.0.txt"],
    [join(REPO_ROOT, "LICENSES", "FreeType.txt"), "FreeType.txt"],
    [join(REPO_ROOT, "LICENSES", "HarfBuzz.txt"), "HarfBuzz.txt"],
    [join(REPO_ROOT, "LICENSES", "zlib.txt"), "zlib.txt"],
    [join(REPO_ROOT, "assets", "fonts", "LICENSE.txt"), "DejaVu.txt"],
  ];
  for (const [src, name] of fromRepo) {
    if (!existsSync(src)) fail(`missing license input ${src}`);
    copyFileSync(src, join(licenses, name));
  }
  const fromWindows: Array<[string, string]> = [
    ["SDL", "SDL3.txt"],
    ["SDL_image", "SDL3_image.txt"],
    ["SDL_ttf", "SDL3_ttf.txt"],
    ["SDL_mixer", "SDL3_mixer.txt"],
  ];
  for (const [repo, name] of fromWindows) {
    const root = windowsRoots.get(repo);
    if (!root) fail(`no extracted archive for ${repo}`);
    copyFileSync(join(root, "LICENSE.txt"), join(licenses, name));
  }
  const imageRoot = windowsRoots.get("SDL_image");
  if (!imageRoot) fail("no extracted archive for SDL_image");
  const pngLicense = join(imageRoot, "optional", "LICENSE.libpng.txt");
  if (!existsSync(pngLicense)) fail("SDL3_image archive is missing optional/LICENSE.libpng.txt");
  copyFileSync(pngLicense, join(licenses, "libpng.txt"));
}

function stageLinux(): void {
  log(`staging ${LINUX_NAME}`);
  mkdirSync(join(LINUX_DIR, "lib"), { recursive: true });
  copyAssets(LINUX_DIR);

  // Stage regular files (not symlinks) so extraction works even where symlinks are not preserved.
  for (const entry of LINUX_SDL_LIBS) {
    const src = join(SDL_LINUX, entry);
    if (!existsSync(src)) fail(`missing ${src}`);
    const real = spawnSync("readlink", ["-f", src], { encoding: "utf8" }).stdout?.trim() ?? "";
    if (!real || !existsSync(real)) fail(`cannot resolve ${src}`);
    copyFileSync(real, join(LINUX_DIR, "lib", entry));
  }

  runVisible(BUN, [
    "build",
    "--compile",
    "--target=bun-linux-x64",
    "--no-compile-autoload-bunfig",
    "--outfile",
    join(LINUX_DIR, "metis"),
    "packages/client-sdl/src/cli.ts",
  ]);
  chmodSync(join(LINUX_DIR, "metis"), 0o755);

  for (const entry of LINUX_SDL_LIBS) {
    run("patchelf", ["--set-rpath", "$ORIGIN", join(LINUX_DIR, "lib", entry)]);
  }
}

function stageWindows(windowsRoots: Map<string, string>): void {
  log(`staging ${WIN_NAME}`);
  mkdirSync(WIN_DIR, { recursive: true });
  copyAssets(WIN_DIR);
  for (const asset of WINDOWS_ASSETS) {
    const root = windowsRoots.get(asset.repo);
    if (!root) fail(`no extracted archive for ${asset.repo}`);
    for (const dll of asset.dlls) {
      copyFileSync(join(root, dll), join(WIN_DIR, basename(dll)));
    }
  }
  // Bun only accepts the PE version-resource flags when the build host is Windows; a Linux
  // cross-build keeps the icon-less, version-less executable but still hides the console.
  const metadataArgs =
    process.platform === "win32"
      ? [
          "--windows-title",
          "Metis",
          "--windows-version",
          "0.1.0.0",
          "--windows-description",
          `Metis v${METIS_VERSION}`,
          "--windows-publisher",
          "Metis",
          "--windows-copyright",
          "AGPL-3.0-or-later",
        ]
      : [];
  runVisible(BUN, [
    "build",
    "--compile",
    "--target=bun-windows-x64",
    "--no-compile-autoload-bunfig",
    "--windows-hide-console",
    ...metadataArgs,
    "--outfile",
    join(WIN_DIR, "Metis.exe"),
    "packages/client-sdl/src/cli.ts",
  ]);
}

/** Fails when a staged Linux binary or library has an unresolved shared-library dependency. */
function verifyLinuxLinking(): void {
  const targets = [join(LINUX_DIR, "metis"), ...LINUX_SDL_LIBS.map((lib) => join(LINUX_DIR, "lib", lib))];
  for (const target of targets) {
    const out = run("ldd", [target]);
    if (out.includes("not found")) fail(`unresolved shared library in ${target}:\n${out}`);
    log(`${basename(target)}: ${out.split("\n").filter((l) => l.trim()).length} dependencies resolved`);
  }
}

// ---------------------------------------------------------------------------
// Archives + selftest
// ---------------------------------------------------------------------------

function writeArchives(): { linux: string; windows: string } {
  mkdirSync(RELEASE, { recursive: true });
  const linuxArchive = join(RELEASE, `${LINUX_NAME}.tar.gz`);
  const winArchive = join(RELEASE, `${WIN_NAME}.zip`);
  rmSync(linuxArchive, { force: true });
  rmSync(winArchive, { force: true });
  run("tar", ["-czf", linuxArchive, "-C", STAGE, LINUX_NAME]);
  run("zip", ["-qr", winArchive, WIN_NAME], { cwd: STAGE });
  return { linux: linuxArchive, windows: winArchive };
}

function parseHash(output: string): string | null {
  const match = /SELFTEST_OK\b[^\n]*\bhash=([0-9a-f]+)/.exec(output);
  return match?.[1] ?? null;
}

function selfTestLinux(): string {
  log("running staged Linux selftest");
  const out = run(join(LINUX_DIR, "metis"), ["--selftest"], { cwd: LINUX_DIR });
  if (!out.includes("SELFTEST_OK")) fail(`Linux selftest did not report SELFTEST_OK:\n${out}`);
  const hash = parseHash(out);
  if (!hash) fail(`Linux selftest output has no hash:\n${out}`);
  log(out.trim());
  return hash;
}

function selfTestWindows(): string | null {
  if (Bun.which("wine") === null) {
    log("wine not found; skipped Windows runtime selftest");
    return null;
  }
  log("running staged Windows selftest under wine");
  const out = run("wine", ["Metis.exe", "--selftest"], {
    cwd: WIN_DIR,
    env: { WINEDEBUG: "-all" },
  });
  if (!out.includes("SELFTEST_OK")) fail(`Windows selftest did not report SELFTEST_OK:\n${out}`);
  const hash = parseHash(out);
  if (!hash) fail(`Windows selftest output has no hash:\n${out}`);
  log(out.trim());
  return hash;
}

function writeChecksums(archives: { linux: string; windows: string }): void {
  const lines = [archives.linux, archives.windows].map((path) => `${sha256(path)}  ${basename(path)}`);
  writeFileSync(join(RELEASE, "SHA256SUMS"), `${lines.join("\n")}\n`);
  for (const path of [archives.linux, archives.windows]) {
    const size = (statSync(path).size / (1024 * 1024)).toFixed(1);
    log(`${path} (${size} MiB) sha256=${sha256(path)}`);
  }
  log(`SHA256SUMS: ${join(RELEASE, "SHA256SUMS")}`);
}

async function main(): Promise<void> {
  log(`building Metis ${METIS_VERSION}`);
  rmSync(RELEASE, { recursive: true, force: true });
  rmSync(STAGE, { recursive: true, force: true });
  mkdirSync(STAGE, { recursive: true });

  ensureLinuxSdl();
  const windowsRoots = ensureWindowsAssets();

  stageLinux();
  stageWindows(windowsRoots);
  copyLicenses(LINUX_DIR, windowsRoots);
  copyLicenses(WIN_DIR, windowsRoots);
  verifyLinuxLinking();

  const archives = writeArchives();
  const linuxHash = selfTestLinux();
  const windowsHash = selfTestWindows();
  if (windowsHash !== null && windowsHash !== linuxHash) {
    fail(`selftest hash mismatch: linux=${linuxHash} windows=${windowsHash}`);
  }
  writeChecksums(archives);
  log("done");
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
