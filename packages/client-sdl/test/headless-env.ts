/**
 * Bun test preload: put every test run in headless mode.
 *
 * `isHeadlessDummy()` (client-config.ts) gates all XDG config/setup-prefs reads *and* writes on
 * `SDL_VIDEO_DRIVER` / `SDL_AUDIODRIVER`. Without this, `bun test` loads the developer's real
 * `~/.config/metis/setup.json` (making Lobby/WorldGen defaults machine-dependent) and rewrites it
 * from every lobby interaction. Tests that intentionally exercise persistence pass an explicit
 * temp path, which bypasses the guard.
 */
process.env.SDL_VIDEO_DRIVER ??= "dummy";
process.env.SDL_AUDIODRIVER ??= "dummy";
