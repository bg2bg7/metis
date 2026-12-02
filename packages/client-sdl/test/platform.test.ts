import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  configDirFor,
  dataDirFor,
  defaultSaveDir,
  resolveLibPath,
  resourceRoot,
  savesDir,
  sdlLibraryFileName,
  userConfigDir,
  userDataDir,
} from "../src/platform";

const tempDirs: string[] = [];

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeAssetRoot(): string {
  const root = makeTemp("metis-root-");
  mkdirSync(join(root, "assets", "hexemplio", "hexemplio"), { recursive: true });
  writeFileSync(join(root, "assets", "hexemplio", "hexemplio", "terrain.spec"), "");
  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
  delete process.env.METIS_HOME;
});

describe("sdlLibraryFileName", () => {
  test("returns per-platform file names", () => {
    expect(sdlLibraryFileName("SDL3", "win32")).toBe("SDL3.dll");
    expect(sdlLibraryFileName("SDL3", "darwin")).toBe("libSDL3.dylib");
    expect(sdlLibraryFileName("SDL3", "linux")).toBe("libSDL3.so.0");
    expect(sdlLibraryFileName("SDL3_image", "win32")).toBe("SDL3_image.dll");
    expect(sdlLibraryFileName("SDL3_ttf", "linux")).toBe("libSDL3_ttf.so.0");
    expect(sdlLibraryFileName("SDL3_mixer", "darwin")).toBe("libSDL3_mixer.dylib");
  });
});

describe("configDirFor / dataDirFor", () => {
  const home = "/home/tester";

  test("windows uses %APPDATA% with a homedir fallback", () => {
    expect(configDirFor("win32", { APPDATA: "C:\\Users\\t\\AppData\\Roaming" }, home)).toBe(
      join("C:\\Users\\t\\AppData\\Roaming", "Metis"),
    );
    expect(dataDirFor("win32", {}, home)).toBe(join(home, "AppData", "Roaming", "Metis"));
  });

  test("macOS uses Application Support", () => {
    expect(configDirFor("darwin", {}, home)).toBe(join(home, "Library", "Application Support", "Metis"));
    expect(dataDirFor("darwin", {}, home)).toBe(join(home, "Library", "Application Support", "Metis"));
  });

  test("linux honours XDG dirs and falls back to dotfiles", () => {
    expect(configDirFor("linux", { XDG_CONFIG_HOME: "/xdg/cfg" }, home)).toBe(join("/xdg/cfg", "metis"));
    expect(dataDirFor("linux", { XDG_DATA_HOME: "/xdg/data" }, home)).toBe(join("/xdg/data", "metis"));
    expect(configDirFor("linux", {}, home)).toBe(join(home, ".config", "metis"));
    expect(dataDirFor("linux", {}, home)).toBe(join(home, ".local", "share", "metis"));
  });

  test("linux ignores empty XDG values", () => {
    expect(configDirFor("linux", { XDG_CONFIG_HOME: "   " }, home)).toBe(join(home, ".config", "metis"));
    expect(dataDirFor("linux", { XDG_DATA_HOME: "" }, home)).toBe(join(home, ".local", "share", "metis"));
  });
});

describe("resourceRoot", () => {
  test("honours METIS_HOME", () => {
    const root = makeAssetRoot();
    process.env.METIS_HOME = root;
    expect(resourceRoot()).toBe(root);
  });
});

describe("resolveLibPath", () => {
  test("finds a bundled library under METIS_HOME/lib", () => {
    if (process.platform !== "linux") return;
    const root = makeTemp("metis-libs-");
    mkdirSync(join(root, "lib"), { recursive: true });
    writeFileSync(join(root, "lib", "libSDL3.so.0"), "");
    process.env.METIS_HOME = root;
    expect(resolveLibPath("SDL3")).toBe(join(root, "lib", "libSDL3.so.0"));
  });

  test("falls back to the bare library name when nothing is bundled", () => {
    const root = makeTemp("metis-nolibs-");
    process.env.METIS_HOME = root;
    const bare =
      process.platform === "win32" ? "SDL3.dll" : process.platform === "darwin" ? "libSDL3.dylib" : "libSDL3.so.0";
    // The repo checkout has no lib/ next to the bun binary, so the bare name is returned.
    expect(resolveLibPath("SDL3")).toBe(bare);
  });
});

describe("user dirs", () => {
  test("defaultSaveDir stays repo-relative under the dummy drivers", () => {
    expect(defaultSaveDir()).toBe("saves");
    expect(savesDir()).toBe(join(userDataDir(), "saves"));
    expect(userConfigDir()).toBe(configDirFor(process.platform, process.env, homedir()));
  });
});
