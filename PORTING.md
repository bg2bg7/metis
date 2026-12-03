# PORTING.md — Shipping Metis on Linux, Windows and macOS

Status: **implemented and shipped (initially v0.1.0-alpha on 2026-11-27; latest v0.8.0-alpha on 2026-12-02) for Linux x64 (X11) and Windows x64; macOS deferred.** The Linux artifact is a self-contained `.tar.gz` folder (`bun run package`); the AppImage wrapper and signed installers remain future work.

## 1. Decisions

| Topic | Decision |
|---|---|
| Targets | Linux x64 **AppImage**; Windows x64; macOS arm64 + x64 (universal `.app`, zipped or in a `.dmg`) |
| "Identical clients" bar | Same gameplay, behavior and **`hashGameState()` values** on all OSes. Minor rendering differences (font hinting, anti-aliasing) are tolerated. |
| Testing | GitHub Actions matrix (ubuntu, windows, macos runners), plus occasional manual checks on real hardware or VMs |
| Signing | **Unsigned for now.** Signing and notarization are a documented future step (§8). |
| Runtime | Bun `bun build --compile` (single binary with the runtime and all TS). Cross-compile targets: `bun-linux-x64`, `bun-windows-x64`, `bun-darwin-arm64`, `bun-darwin-x64`. |
| Not allowed | Electron, Chromium and WebViews (see `AGENTS.md`). The client stays native SDL3 via `bun:ffi`. |

## 2. Why this is not just `bun build --compile`

Bun embeds the TypeScript, but the client depends on things it cannot embed:

1. **Native SDL3 libraries**, loaded with `dlopen` by hardcoded Linux sonames:
   - `libSDL3.so.0`, `libSDL3_image.so.0` and `libSDL3_ttf.so.0` in `packages/client-sdl/src/sdl3.ts`
   - `libSDL3_mixer.so.0` in `packages/client-sdl/src/audio.ts`
2. **Asset paths** derived from the source tree: `resolve(import.meta.dir, "../../../assets/...")` in `packages/client-sdl/src/cli.ts`.
3. **Fonts** are looked up at hardcoded Linux system paths (`/usr/share/fonts/...`, `cli.ts` ~L38-41). Windows and macOS have none of these paths.
4. **Config and save locations**: client options use `$XDG_CONFIG_HOME` or `~/.config` (`client-config.ts`), but saves and replays are written to a **relative `saves/`** directory (`room.ts` default `saveDir`, `cli.ts` `--load`/`--save-dir`). The config path is wrong on Windows and not idiomatic on macOS; the relative save directory depends on the working directory on every OS. Both need platform user-data dirs (§3.4).
5. **Keybindings** assume Ctrl (`SDLK_LCTRL`/`RCTRL` in `input.ts`). macOS users expect Cmd.

## 3. Required code changes (shared by all platforms)

### 3.1 Platform library resolution
Add `packages/client-sdl/src/platform.ts`:

- `libName(base)` maps a base name to the per-OS file:

  | OS | Example file |
  |---|---|
  | Linux | `libSDL3.so.0` |
  | Windows | `SDL3.dll` |
  | macOS | `libSDL3.dylib` |

  This applies to `SDL3`, `SDL3_image`, `SDL3_ttf` and `SDL3_mixer`.
- `resourceRoot()` returns, in order:
  1. `$METIS_HOME`, if set
  2. the directory of `process.execPath` (Windows, or a folder install)
  3. `Contents/Resources` (macOS `.app`)
  4. `$APPDIR/usr/...` (AppImage)
  5. the source-tree path (`bun run client` in dev)
- `dlopen` is tried with the **absolute bundled path first**, then falls back to the bare system name (this keeps dev on Linux working).
- Keep the existing "audio is optional" graceful degradation.

### 3.2 Assets
- Ship `assets/` next to the binary (about 1.8 MB, trivial). SDL_image and SDL_mixer load by filesystem path, so embedding in Bun's virtual FS would need a temp-dir extraction. That is not worth it.
- `cli.ts` uses `resourceRoot()` instead of `import.meta.dir`.

### 3.3 Fonts (the biggest "identical" risk)
- Today the font depends on whatever the OS has, so each platform would render differently. **Bundle one font** under `assets/fonts/` and make it the only font used.
- Candidates: DejaVu Sans (permissive Bitstream Vera license) or Noto Sans (OFL). Add the license text to credits.
- The bundled font must be the first and only default path. System fonts become a last-resort fallback only.
- Check that the glyph set covers every character used in the UI. The current Meslo NF font includes Nerd-Font icon glyphs, so audit for any icon code points.

### 3.4 User data directories
Add `userDataDir()` and `userConfigDir()`:

| OS | Config | Saves and replays |
|---|---|---|
| Linux | `$XDG_CONFIG_HOME/metis` (unchanged) | `$XDG_DATA_HOME/metis` |
| Windows | `%APPDATA%\Metis` | `%APPDATA%\Metis\saves` |
| macOS | `~/Library/Application Support/Metis` | same, `saves/` |

- Add a one-time migration or keep reading the old Linux location.
- Never write into the install dir. AppImages are read-only and `.app` bundles are protected.

### 3.5 Input
- macOS: treat `SDLK_LGUI`/`RGUI` (Cmd) as the "ctrl" modifier in `matchKeybind`. Update the key-binding display strings and the keybinds modal ("Cmd+Z").
- Text fields already use `SDL_EVENT_TEXT_INPUT` (lobby, worldgen, civilopedia, city naming), so chords stay on key events. Audit the remaining key-event text fields and non-US layouts for missed input paths.
- Test trackpad and scroll direction (macOS natural scrolling, high-resolution wheel deltas).
- `Escape` must still never quit the window.

### 3.6 HiDPI / window
- macOS Retina and Windows scaling: set `SDL_WINDOW_HIGH_PIXEL_DENSITY` deliberately, and keep **logical** coordinates for layout and hit-testing. Convert mouse coordinates by `SDL_GetWindowPixelDensity`.
- Decide one policy and apply it everywhere: render at a fixed logical size, then scale with `SDL_SetRenderLogicalPresentation`, or follow the pixel density. Whatever is chosen, keep `SDL_SCALEMODE_NEAREST` on the sprite sheets (it is required by `AGENTS.md`).
- Check fullscreen toggling and window resize on each OS.

### 3.7 FFI correctness on each ABI
All targets are 64-bit LP64 or LLP64, but check:
- The `SDL_Event` union size and field offsets (identical on all three SDL3 64-bit builds, but verify with a test that reads a synthetic event).
- `long` is 32-bit on Windows. The code should only use fixed-width `FFIType` types.
- Struct passing by value (e.g. `SDL_FRect`, `SDL_Color`). Check whether Bun FFI handles this the same way on Windows (it does not support by-value structs, so pointers are already used).
- On Windows and macOS, SDL3 must be initialised from the main thread (macOS requires it). Bun's main thread is fine, but make sure no worker thread touches SDL.

### 3.8 Server and bot
Fully platform-independent (pure TS). Either build `metis-server` as a second compiled binary or add `metis --server` to the client binary. The latter means one artifact per OS.

## 4. Per-platform packaging

### 4.1 Linux AppImage (x64)
1. `bun build --compile --target=bun-linux-x64 packages/client-sdl/src/cli.ts --outfile build/linux/AppDir/usr/bin/metis`
2. AppDir layout:
   ```
   Metis.AppDir/
     AppRun                 # sets LD_LIBRARY_PATH=$APPDIR/usr/lib, METIS_HOME=$APPDIR/usr/share/metis
     metis.desktop          # Name, Exec=metis, Icon=metis, Categories=Game;StrategyGame;
     metis.png              # needs an icon
     usr/bin/metis
     usr/lib/libSDL3*.so.0  # bundled
     usr/share/metis/assets # hexemplio, sounds, fonts
   ```
3. Build SDL3 and its satellite libs **from source in a pinned old distro** (e.g. an Ubuntu 22.04 container) so glibc is old enough to run on most distros. Or use `linuxdeploy` to collect dependencies.
4. Package with `appimagetool`. The output is `Metis-x86_64.AppImage`.
5. Known issues to document:
   - AppImages need FUSE2 (`libfuse2`) on newer Ubuntu. Fallback: `--appimage-extract-and-run`.
   - Wayland and X11: SDL3 chooses automatically. Test both. Set `SDL_VIDEODRIVER` only as a user override.
   - Bun's compiled binary must be linked against a glibc no newer than the target. The official Bun Linux binaries target a baseline glibc. If you need older, use the `-baseline` build for CPUs without AVX2 (`bun-linux-x64-baseline`).

### 4.2 Windows (x64)
1. `bun build --compile --target=bun-windows-x64 ... --outfile build/windows/Metis/metis.exe --windows-hide-console --windows-icon assets/icon.ico` (the flags apply to Bun versions that support them. Check `bun build --help` for the version being used.)
2. Folder layout: `metis.exe`, `SDL3.dll`, `SDL3_image.dll`, `SDL3_ttf.dll`, `SDL3_mixer.dll`, `assets\`, `LICENSES\`.
3. Use the official SDL3 `x64` release DLLs (VC build). The satellite libraries may carry additional runtime DLLs (freetype, harfbuzz, etc., if not statically linked). Run `dumpbin /dependents` (or Dependencies.exe) and ship exactly what is needed.
4. Distribute as a `.zip`. An installer (Inno Setup/NSIS or MSIX) is optional later.
5. Known issues: `--windows-hide-console` makes stdout invisible, so log to a file in `userDataDir()`. Windows Defender SmartScreen will warn for unsigned executables.
6. Also check `process.platform === "win32"` path handling: `path.join`, backslashes in saved replay paths, and `file://` URLs.

### 4.3 macOS (arm64 + x64)
1. Compile each arch: `--target=bun-darwin-arm64` and `--target=bun-darwin-x64`. Combine with `lipo -create` into one universal binary. If lipo on a Bun-compiled executable proves unreliable (the embedded payload is appended to the binary), ship **two** `.app`s (one per arch) instead.
2. Bundle layout:
   ```
   Metis.app/Contents/
     Info.plist             # CFBundleExecutable, NSHighResolutionCapable=true, LSMinimumSystemVersion
     MacOS/metis
     Frameworks/libSDL3*.dylib
     Resources/assets, Metis.icns
   ```
3. Fix the dylib load paths with `install_name_tool` (`@loader_path/../Frameworks/...`) and load them by absolute path from `resourceRoot()`.
4. The SDL3 builds must come from a universal or per-arch build of the same version. Pin the version.
5. Packaging happens on a **macOS runner** (needs `lipo`, `install_name_tool`, `hdiutil`, `codesign`). Cross-building from Linux is possible for the Bun binary, but not for the `.app` and `.dmg` steps.
6. Known issues:
   - Even unsigned, Apple Silicon requires an ad-hoc signature (`codesign --force --deep -s - Metis.app`) or the binary will not launch.
   - Gatekeeper shows "cannot be opened because the developer cannot be verified". Users must right-click, then Open (or `xattr -dr com.apple.quarantine Metis.app`). Document this in the README.
   - Bun's compiled executables and `codesign`: see §8, which has had issues in the past.

## 5. Keeping the three clients identical

"Identical" here means **same behavior and same state hashes**, with small rendering differences tolerated.

### 5.1 Determinism (the part that must be exact)
- The engine and `@metis/shared` use `SeededRng` and no `Math.random()` (already enforced). Add a **cross-OS golden test**: run `bun run sim --seed 42 --turns 50 --bots 4` and assert the final `hashGameState()` equals a committed value. Run it on every OS in CI.
- Check for platform-sensitive constructs in engine and bot: floating-point math (`Math.sin`, `Math.pow`, etc. can differ in the last bit between libm implementations, though V8/JSC are mostly consistent), `Map`/`Set` iteration order (insertion order, safe), `Array.sort` stability (stable in modern JS), locale-dependent `toLocaleString` and `localeCompare`, and `Date.now()`. Engine simulation and artifact sorts (state hash, save serialization, view building) already use the ASCII `compareAscii()` comparator; client UI lists and lore-search ordering may still use `localeCompare` and must never feed simulation state.
- The replay test (`bun run replay --file ...`) must produce the same hash on all OSes. Commit one canonical replay as a fixture.
- **Save files** written on one OS must load on the others (`\n` vs `\r\n`, path separators inside saves). Add a test that loads a committed save.

### 5.2 Rendering (tolerated differences, but verified)
- Use the dummy video driver and the software renderer (per `AGENTS.md`) to render a few fixed scenes to off-screen surfaces (map, city modal, tech tree) and compare against golden images.
- Because the software renderer and the bundled font are the same everywhere, results should be *near*-identical. Use a perceptual tolerance (e.g. under 0.5% of pixels differing, or a per-channel threshold) rather than exact match, and document the thresholds. This matches the "minor differences tolerated" policy.
- Layout metrics (text widths, modal sizes, hit-boxes) must be exactly equal on all OSes. That is only guaranteed by bundling the font (§3.3). Assert text measurements in tests.

### 5.3 Behavior (manual and scripted)
A shared **smoke test checklist**, run on each OS for every release candidate:
1. Launch from the packaged artifact (not from source), reach the lobby, then start a 2-bot game.
2. Move, found a city, and open the City, Tech and Options modals. `Escape` closes modals and does not quit.
3. Save and load. Load the canonical save from another OS.
4. Rebind a key, and quit and relaunch (confirm it persisted in the right directory).
5. Sound on/off and volume. Also launch with no audio device.
6. Resize and fullscreen. Test on a HiDPI display.
7. Run on a laptop trackpad (scroll and zoom).
8. Play 10 turns, then check the state-hash display or log matches the headless sim for the same seed.

## 6. Test infrastructure

### 6.1 CI (GitHub Actions)
Matrix: `ubuntu-22.04`, `windows-latest`, `macos-14` (arm64) and `macos-13` (x64).

Per job:
1. Install Bun, then `bun install`.
2. `bun run typecheck && bun test`.
3. Cross-OS determinism test (§5.1) and headless render tests (§5.2), using the dummy driver. Install SDL3 on each runner (build or download release artifacts, cached) since tests dlopen it.
4. Build the platform package (§4).
5. **Packaged-artifact smoke test**: launch the built binary with a headless flag (e.g. `metis --selftest`), which should:
   - initialise SDL with the dummy driver,
   - load every bundled library,
   - load the atlas and fonts,
   - run N sim turns and print the state hash.

   CI asserts exit code 0 and the expected hash. This catches missing DLLs/dylibs, bad rpaths and wrong asset paths, which are the most common packaging failures.
6. Upload artifacts. On tag, create the GitHub Release.

A `--selftest` mode needs to be added to the client CLI. It is the most valuable single piece of test tooling.

### 6.2 Real machines and VMs
CI headless runs do not cover real GPUs, window managers, audio devices, HiDPI or input devices. Keep a small manual matrix before each release:

| Platform | Setup |
|---|---|
| Linux | Native machine, plus a clean-install VM of an older distro (e.g. Ubuntu 22.04) and one with Wayland (Fedora), to test the AppImage on a distro that lacks SDL3 |
| Windows | Windows 11 VM (QEMU/KVM, VirtualBox or a cloud VM) with a clean snapshot, to test "no dev tools installed". Include 125%/150% DPI scaling. |
| macOS | Real Mac hardware (Apple Silicon at minimum), and an Intel Mac or Rosetta check for x64. macOS VMs are only legally allowed on Apple hardware, and the GPU there is limited, so use CI macOS runners for automation and a physical Mac for the final manual pass. |

Always test on a **clean** machine or snapshot with no Bun, no SDL and no dev tools. That is the only way to prove the package is self-contained.

## 7. Licensing and credits to ship
- `LICENSE` (AGPLv3). Because it is AGPL, offer the corresponding source (link in `README` and the About screen).
- `assets/hexemplio/CREDITS.txt` (GPLv2+).
- SDL3, SDL3_image, SDL3_ttf and SDL3_mixer (zlib). Also their dependencies (freetype, harfbuzz, libpng, codecs; check the exact set that is bundled).
- The bundled font license (§3.3).
- Bun runtime (MIT), embedded in every binary.

## 8. Risks and open questions

1. **Bun cross-compile and `codesign` on macOS**: Bun-compiled executables append a payload and historically needed a Bun-specific signing step. Verify with the pinned Bun version early, because it determines whether a universal binary is possible. **Spike this first.**
2. **`bun:ffi` + `dlopen` of absolute paths inside a compiled binary**: expected to work. Prove it with a ~20-line prototype on all three OSes before the full port.
3. **Satellite library dependencies** (SDL3_ttf → freetype/harfbuzz, SDL3_mixer → codecs): needs auditing per platform. Prefer static-linked builds to minimise shipped files.
4. **SDL3 release availability**: SDL3_image/ttf/mixer builds are newer than SDL2's. Pin to tagged releases, and build from source in CI if prebuilt binaries are missing for a platform.
5. **Signing and notarization (future)**:
   - macOS: Apple Developer ID ($99/yr), `codesign --options runtime`, `notarytool`, staple the ticket to the `.dmg`.
   - Windows: Authenticode certificate (or Azure Trusted Signing) to remove SmartScreen warnings.
   - Linux: optional AppImage GPG signature or `zsync` update info.
6. **Auto-update**: out of scope. Releases are manual downloads.
7. **Wayland-only or very old Linux GPUs**: the software renderer fallback (`SDL_RENDER_DRIVER=software`) should be offered as a documented override.

## 9. Suggested order of work

1. Spike: a compiled hello-world that `dlopen`s an absolute-path SDL3 on all three OSes (§8.1, §8.2).
2. `platform.ts` (libs, resource root, user dirs) and path/asset changes in the client (§3.1, §3.2, §3.4). Linux dev keeps working.
3. Bundle the font and remove system font reliance (§3.3).
4. `--selftest` mode and the cross-OS determinism and headless render tests (§5.1, §5.2, §6.1).
5. CI matrix running tests on all three OSes (before any packaging).
6. Linux AppImage build and test on a clean VM.
7. Windows zip and test on a clean Windows VM.
8. macOS `.app` and test on real hardware.
9. Input and HiDPI fixes found along the way (§3.5, §3.6).
10. Release automation, licenses and README install notes. Signing later.

Each step needs unit or integration tests in `packages/<pkg>/test/` and a passing `bun run typecheck && bun test`, per `AGENTS.md`.
