# AGENTS.md — Instructions for AI Agents Working on Metis

> [!CAUTION]
> **PROTECTED FILES RULE**: `AGENTS.md`, `ARCHITECTURE.md`, and `ROADMAP.md` may **ONLY** be edited with **explicit user permission**. Do NOT modify, reformat, or check off items in these three files unless the user explicitly asks you to edit them.

---

## 1. Project Overview

**Metis** is a modernized, playable implementation of **Freeciv 3.2's `civ2civ3` ruleset** built in **TypeScript + Bun** with a Freeciv-style authoritative server, decoupled client/bot architecture, and a native **SDL3** (`bun:ffi`) desktop client rendering Freeciv's **Hexemplio** tileset.

### Non-Negotiable Constraints
- **Language & Runtime**: TypeScript on **Bun** (monorepo with Bun workspaces).
- **Zero Chrome / Electron**: Never introduce Electron, Chromium, Puppeteer, or WebView wrappers. The desktop client is native **SDL3 + SDL3_image + SDL3_ttf** via `bun:ffi`.
- **Hardcoded Canonical Ruleset**: All game rules and data tables are hardcoded in TypeScript under `packages/shared/src/ruleset/`. **Do NOT build a modding system or runtime `.ruleset` parser.**
- **License**: **AGPLv3** (`LICENSE`). Self-contained Hexemplio/Amplio2 sprite sheets live in `assets/hexemplio/` (GPLv2+, credited in `assets/hexemplio/CREDITS.txt`).
- **Single Canonical Metis Ruleset**: 100% Freeciv 3.2 `civ2civ3` parity was verified and locked at the `civ2civ3-baseline` git tag. Metis now maintains **one single canonical ruleset** incorporating the Milestone 8 post-`civ2civ3` balance pass (no dual-ruleset toggle).

---

## 2. Mandatory Workflow for Every Task

Follow these steps in order for every task:

1. **Read Context First**:
   - Read this file (`AGENTS.md`) and the relevant sections of `ARCHITECTURE.md` before modifying any code.
   - Check `ROADMAP.md` if your task references a milestone item.
2. **Verify `civ2civ3` Ground Truth (Never Guess Stats)**:
   - When implementing units, buildings, wonders, governments, terrains, or formulas, inspect the local Freeciv 3.2 ruleset files at `/usr/share/freeciv/civ2civ3/*.ruleset` (and `/usr/share/freeciv/civ2civ3/README.civ2civ3`) to confirm exact values.
   - Never invent stats or substitute Civ4/Civ5/Civ6 rules for `civ2civ3` rules.
3. **Respect Package Boundaries**:
   - Follow the strict dependency DAG defined in `ARCHITECTURE.md`. Never import `@metis/server` or `@metis/client-sdl` from `@metis/engine` or `@metis/shared`.
4. **Write Focused Tests**:
   - Every new mechanic, protocol command, layout rule, or bugfix MUST include or update unit/integration tests in `packages/<pkg>/test/`.
   - For SDL3 rendering tests, use `SDL_SetHint("SDL_VIDEO_DRIVER", "dummy")` and `SDL_SetHint("SDL_RENDER_DRIVER", "software")` so `bun test` runs headlessly with zero display server required.
5. **Verify Before Finishing (Mandatory)**:
   - Run `lint`, `typecheck`, and `test` and confirm **0 errors** and **0 failures**:
     ```bash
     bun run lint && bun run typecheck && bun test
     ```
     *(If `bun` is not in default `PATH`, invoke `/home/ptdn/.bun/bin/bun` directly.)*
6. **Git Discipline**:
   - **NEVER run `git commit`, `git push`, `git reset`, or `git rebase`** unless the user explicitly tells you to.
   - Leave the working tree clean of temporary scripts or debug logs.

---

## 3. Exact Commands Reference

| Action | Command |
|---|---|
| Biome lint & format check | `bun run lint` (format with `bun run format`) |
| Strict TypeScript check | `bun run typecheck` (or `/home/ptdn/.bun/bin/bun x tsc --noEmit`) |
| Run full test suite | `bun test` (or `/home/ptdn/.bun/bin/bun test`) |
| Run heavy perf/determinism test | `bun run test:perf` |
| Run headless 4-bot sim | `bun run sim --seed 42 --turns 50 --bots 4` |
| Run AI A/B benchmark (Strategic vs Heuristic) | `bun run sim --benchmark --seeds 11,22,33,44 --turns 60` |
| Verify deterministic replay log | `bun run replay --file saves/demo.metis-replay.json` |
| Start WebSocket server | `bun run server --port 7777 --players 2` |
| Launch native SDL3 client (local quick-play) | `bun run client --seed 42 --bots 3` |
| Launch native SDL3 client (connect to server) | `bun run client --connect ws://127.0.0.1:7777/ws --name Human` |
| Launch native SDL3 client (replay viewer) | `bun run client --replay saves/demo.metis-replay.json` |

---

## 4. Critical Do's & Don'ts (Common Pitfalls)

- **DO NOT use `Math.random()` anywhere in `@metis/engine` or `@metis/shared`.** Always use `state.rng` (`SeededRng`). Determinism is verified by `hashGameState()`.
- **DO update `hashGameState()` in `packages/engine/src/state.ts`** whenever you add persistent simulation fields to `GameState`, `PlayerState`, `CityState`, `UnitState`, or `TileState`. `turnReady`, player names, `isBot`, and derived vision are intentionally outside the hash.
- **DO NOT let `@metis/bot` or `@metis/client-sdl` read `GameState`.** Both MUST operate strictly on fog-of-war-filtered `PlayerView` received over `ClientTransport`. Server-owned local helpers (`GameRoom` observer callbacks, `ReplaySpectator`, `loadRoomFromSaveFile`) may hold `GameState` internally but MUST expose only `PlayerView`. `packages/bot/src/sim-runner.ts` is the documented headless-harness exception: it owns `GameState` to drive simulations, while every bot agent still receives only `PlayerView`.
- **DO NOT use pointy-top (`odd-r`) hex math.** Metis uses **flat-top (`odd-q`)** hexes (`N, NE, SE, S, SW, NW` neighbors) matching Hexemplio's `126×64` sprites (`HEX_COL_STEP = 63`, `HEX_ROW_STEP = 64`).
- **DO NOT remove `SDL_SCALEMODE_NEAREST`** on loaded sprite sheets. Bilinear filtering bleeds the opaque bright green `[0, 255, 0, 255]` 1px cell borders from Freeciv sprite sheets onto the map.
- **DO NOT draw city labels or unit badges inside the terrain tile loop.** Always draw them in Pass 4 of `ClientRenderer.renderMap()` so southern hexes never clip them.
- **DO NOT make `Escape` quit the SDL3 window.** `Escape` closes any active modal (City / Tech / Government / Diplomacy / Space / Empire / Civilopedia / Options / Keybinds / Spy) or cancels unit/city selection and clears `hoverPath`.
- **Respect the two-bot architectural boundary (`StrategicBot` vs `HeuristicBot`)**:
  - **`StrategicBot` / `StrategicAgent` is the main priority** and MUST remain an **ROI calculator and strategic planner**—deriving unit, building, wonder, government, tech DAG, and victory values from `@metis/shared` ruleset mechanics, `getEffectiveUnitBuildCost()` / `getEffectiveBuildingBuildCost()`, and actual empire/city yield ROI. Do NOT hardcode unit/building priority lists or pile ad-hoc `weight X if Y` heuristic patches onto `StrategicAgent`; numeric weights are acceptable only when they stay ROI/ruleset-derived.
  - **`HeuristicBot` / `HeuristicAgent`** is the heuristic-driven bot (used for A/B benchmarks and baseline play) and *may* be tuned with explicit heuristics (`weight X if Y`) for stronger play.
- **DO NOT modify tile yields for Nation traits.** Nation traits strictly apply production `buildCost` discounts in `packages/shared/src/ruleset/nations.ts`.
- **DO keep `strict: true` and `noUncheckedIndexedAccess: true` happy.** Avoid `any`; use explicit type guards or non-null assertions only when bounds are proven.
