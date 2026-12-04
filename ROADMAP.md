# ROADMAP.md — Metis Release History & Next Milestones

> [!CAUTION]
> **PROTECTED FILE**: This file may **ONLY** be edited with **explicit user permission**. Do not check off or alter items without explicit user approval.

---

## Reference Baseline (Freeciv 3.2 `civ2civ3`)

Source of truth on disk: `/usr/share/freeciv/civ2civ3/*.ruleset` and `README.civ2civ3`.

| System | `civ2civ3` Total | Implemented Today |
|---|---|---|
| Technologies | 87 | **87 / 87** (100%) |
| Terrains | 14 | **14 / 14** (100%) |
| Resources | 20 | **20 / 20** (100%) |
| Governments | 9 | **9 / 9** (100%) |
| Units | 57 | **57 / 57** (100%) + 4 Wild Animals |
| Buildings & Wonders | 73 | **73 / 73** (100%) |
| Nations, Traits & Leaders | Metis Custom | **8 Traits / 20 Nations / 40 Leaders** |

---

## Pre-Alpha Milestones

Every row below shipped in **v0.1.0-alpha**. Detailed sub-bullets were collapsed here; the original scope and commit-by-commit history remain in git under the `Milestone N: …` commit subjects.

| Milestone | Focus | Status |
|---|---|---|
| 1 — Headless foundation | Deterministic seeded engine, flat-top hex mapgen, `civ2civ3` combat/economy, fog-safe protocol, first bot. | Complete |
| 2 — SDL3 client, city UI & tech tree | Native `bun:ffi` SDL3 rendering, Hexemplio atlas, city modal, full 87-tech tree. | Complete |
| 3 — Borders, governments & diplomacy | Culture/borders, all 9 governments, tax/luxury/science, trade routes, embassies and treaties. | Complete |
| 4 — Complete content | All 57 units and 73 buildings/wonders, naval/air/espionage actions, terrain extras, upgrades, rush-buying. | Complete |
| Post-M4 — WeGo turn system | JSON `TurnOrders` and 7-phase simultaneous resolution; unified human/AI/script protocol and planning UI. | Complete |
| 5 — Victory & world systems | Space Race, conquest/allied/culture/score victories, pollution, global warming and nuclear winter. | Complete |
| 6 — Client UX | Minimap, government/diplomacy modals, event feed, unit automation, audio, lobby. | Complete |
| 7 — AI, saves & replays | Upgraded `HeuristicBot`, versioned saves, deterministic replay viewer and verifier. | Complete |
| 8 — Balance pass | Locked the `civ2civ3` baseline, then applied the canonical post-baseline combat/economy/tech/wonder pass. | Complete |
| 9 — Mapgen & New Game | 4-stage procedural mapgen, Pangaea/Lakes scripts, full New Game setup, mapgen audit CLI. | Complete |
| 10 — Competent AI & automation | City governor focuses, zero-hardcoded ROI valuation, macro brain, war plans, `StrategicAgent` default. | Complete |
| 11 — Nations & traits | 8 production traits, 12 nations, 24 leaders; effective build costs across engine, AI and UI. | Complete |
| 12 — Leader personalities & diplomacy | Personality-scaled AI, Civ 4 attitude modifiers, per-leader dialogue, diplomacy modal. | Complete |
| 13 — Map scripts & difficulty | Continents/Archipelago/Fractal scripts and Chieftain–Emperor difficulty tiers. | Complete |
| 14 — Civilopedia & lore | 288 lore entries and a searchable, cross-linked in-game Civilopedia. | Complete |
| 15 — Advisors & graphs | Turn-history telemetry, Empire cities/units tabs, demographics and multi-series graphs. | Complete |
| 16 — UI polish | Imperial Slate & Gold theme, typography scale, settler preview, map markers and badges. | Complete |
| 17 — Hotkeys & convenience | `KeybindRegistry` plus reference modal, idle cycling, volume controls, config persistence, regenerate map. | Complete |
| 18 — Hostile early game | Wild Animals, barbarian camps, aggressive early AI; removed goody huts, disasters and plague. | Complete |
| Pre-1.0 audit | Hash/protocol/fog hardening, behavior-preserving performance work, compliance guardrail tests. | Complete |

### Pre-release polish (Milestone 18 → v0.1.0-alpha)

The 32 commits between `f77f691` (Milestone 18) and the v0.1.0-alpha release build:

- **Release pipeline & platform support** — `bun run package` builds self-contained Linux x64 and Windows x64 folders; `platform.ts` resolves per-OS SDL libraries, assets and user-data directories; bundled DejaVu Sans font; `--version` and headless `--selftest`; pinned SDL3 versions; `SHA256SUMS` and third-party licenses.
- **Server/client boundary** — the SDL3 client no longer owns authoritative `GameState`; `ManualAgentClient` and the server-side `ReplaySpectator` keep tournaments and replays on `PlayerView`; a compliance test enforces the boundary.
- **Economy** — `civ2civ3` foodbox, free/size-based Granary carry-over, famine shrink savings, food waste, food rollover, first-turn rush-buy cost and category-switch shield penalty.
- **AI** — Move+Attack/Bombard, City Walls combat odds, ROI upgrades, Bridge Building valuation, ZoC-aware civilian pathing, cooperative workers, late-game settling, wonder-race pivots, government ROI, known-civ tech catch-up and tax-rate damping; AI Tournament spectator mode with fog POV and an Important Events log.
- **Rules & combat** — doubled movement rates, one attack/bombard per turn, removed tired-attack penalty, per-unit line of sight, land ZoC and border ejection for barbarians and wild animals.
- **UX & docs** — movement trails and wrap-seam overlays, minimap recentering, persisted New Game/Tournament/World Generator preferences, project rename from Arete to Metis, README/build instructions, per-file sound credits, and config-pref test isolation.

---

## v0.1.0-alpha Release — 2026-11-27

First packaged release: **Linux x64 (X11) and Windows x64**. `METIS_VERSION` is `0.1.0-alpha` (`packages/client-sdl/src/version.ts`). Build both artifacts with `bun run package` (`packages/client-sdl/scripts/build-release.ts`).

| Platform | Archive | Requirements |
|---|---|---|
| Linux x64 | `Metis-0.1.0-alpha-linux-x64.tar.gz` | glibc ≥ 2.35 (Ubuntu 22.04+, Debian 12+), X11 or XWayland |
| Windows x64 | `Metis-0.1.0-alpha-win64.zip` | Windows 10/11 x64 |

`SHA256SUMS` sits beside the archives:

```
2e9a9e3642c74681c00402e508168690129f95b10b09c058e942c2858d0cc800  Metis-0.1.0-alpha-linux-x64.tar.gz
b9d54dee20c1d54e33d6f4138780e5b3fbd21b625802634d1eeeb8f5dd6c9c4f  Metis-0.1.0-alpha-win64.zip
```

Each folder is complete on its own: the compiled binary, the four SDL3 libraries, Hexemplio/Amplio2 assets, sound effects, the bundled DejaVu Sans font, and third-party licenses. Neither Bun nor SDL3 has to be installed.

```bash
tar -xzf Metis-0.1.0-alpha-linux-x64.tar.gz
cd Metis-0.1.0-alpha-linux-x64
./metis --selftest   # SELFTEST_OK version=… root=… sheets=… turn=… hash=…
./metis
```

```powershell
Expand-Archive Metis-0.1.0-alpha-win64.zip -DestinationPath .
cd Metis-0.1.0-alpha-win64
.\Metis.exe --selftest
.\Metis.exe
```

`--selftest` loads the libraries, assets and font on SDL's dummy video/audio drivers, runs a real 2-bot turn, prints the state hash and exits 0. `--version` prints `Metis 0.1.0-alpha`.

| What | Linux | Windows |
|---|---|---|
| Config (`client.json`, `setup.json`) | `$XDG_CONFIG_HOME/metis` or `~/.config/metis` | `%APPDATA%\Metis` |
| Saves and replays | `$XDG_DATA_HOME/metis/saves` or `~/.local/share/metis/saves` | `%APPDATA%\Metis\saves` |
| Crash log | `…/metis/logs/crash.log` | `%APPDATA%\Metis\logs\crash.log` |

The binaries are **unsigned**. Windows SmartScreen shows *"Windows protected your PC"*: choose **More info → Run anyway**. macOS is **not** part of this alpha; see [PORTING.md](PORTING.md) for the deferred port.

## v0.2-alpha — AI & Balance `[COMPLETE]`

**Status:** complete in `8a68abb` (2026-11-27). Shipped in **v0.8.0-alpha**.

**Goal:** make `StrategicAgent` the strongest and most consistent opponent, and make regressions measurable.

- **War and tactics** — multi-front `WarPlan` with per-front task forces, deterministic assignment, objective selection, regroup/retreat under ZoC, stack-safe odds including walls and terrain, and clean Move+Attack/Bombard sequencing.
- **Naval and air** — coordinated invasions with repeat waves, one-to-one escorts, carriers and a fog-safe air-ops wing, with amphibious follow-up instead of one-way landings.
- **Economy** — near-complete wonder rush-buys, a dynamic upgrade reserve, carrier/aircraft valuation, deficit-driven production, city-role assignment and governor coherence.
- **Personalities and difficulty** — all in-game bots now run `StrategicBot` with their leader's personality; `HeuristicBot` is A/B-only. Difficulty presets were removed instead of retuned: one fair difficulty, with no AI production, research, starting-gold, unit or fog-of-war bonuses. Save and replay formats bumped to v2.
- **Measurement** — strict `bun run sim --benchmark --gate` (win rate, score ratio) and `--benchmark-leaders --gate` (leader score spread) gates, both with `--max-ms-per-turn` CPU budgets.

**Acceptance:** enforced by the benchmark gates above — `StrategicAgent` beats `HeuristicBot` on fixed seeds, leader personalities diverge measurably, per-turn CPU stays within budget, and no fog-of-war leaks.

---

## v0.3-alpha — Hardening, Tooling & CI `[COMPLETE]`

**Status:** complete (2026-12-02). Shipped in **v0.8.0-alpha**.

**Goal:** close security/validation exploits, eliminate test flakiness, and establish automated CI/linting guardrails before major refactors.

- **Protocol & order validation** — validate treaty clause participant ownership and finite/integer gold amounts in `orders.ts`, `actions.ts`, and `diplomacy.ts` (closing cross-player drain and `NaN` gold exploits); validate `research`, `researchGoal`, `revolution` (rejecting `"anarchy"` and unknown IDs), and diplomat target IDs; cap array lengths on incoming `TurnOrders`; validate `ServerMessage` payloads in `protocol/src/messages.ts`.
- **Server HTTP & lobby hardening** — authenticate or restrict `POST /save`, `POST /load`, and `GET /replay` in `ws-server.ts` (preventing mid-game fog-of-war leaks and unauthorized state overwrites) and enforce body-size limits; fix duplicate `hello` ghost slots and add `maxPlayers` enforcement in `room.ts`.
- **Linting, formatting & version hygiene** — add Biome (`lint`/`format` scripts) and pin `@types/bun` in root `package.json`; unify `METIS_VERSION`, workspace `package.json` versions, and Windows PE version in `build-release.ts` to a single source of truth; deduplicate SDL3 version pins between `build-release.ts` and `build-sdl-linux.sh` and run `--selftest` before publishing archives to `dist/release/`.
- **CI/CD & test reliability** — add GitHub Actions CI running `typecheck`, `test`, and `--selftest`; replace `setTimeout` sleeps across tests with a deterministic `MemoryTransportPair` flush helper; separate heavy perf/sim tests from fast unit tests (removing wall-clock `< 8000ms` flake in `compliance-audit.test.ts`); fix `render-artifacts.test.ts` to use `platform.ts` and the bundled font.
- **Protocol tests, fuzzing & compliance audit** — add dedicated `packages/protocol/test/` unit and fuzz tests (`parseClientMessage`, `parseTurnOrders`, `deserializeGameState`, and WeGo player-order permutation invariance); extend `compliance-audit.test.ts` to enforce zero `GameState` in `packages/bot/src` (except `sim-runner.ts`), full serialized-field `hashGameState()` sensitivity, and exhaustive `GameEvent` visibility coverage.

**Acceptance:** zero security/validation fuzz crashes, green GitHub Actions CI + Biome check, zero `setTimeout` transport waits in tests, and `bun run typecheck && bun test` passes cleanly.

---

## v0.4-alpha — Engine Performance, Migrations & Modularity `[COMPLETE]`

**Status:** complete (2026-12-02). Shipped in **v0.8.0-alpha**.

**Goal:** remove quadratic/cubic simulation bottlenecks, add forward-compatible save/replay migrations, and break up monolithic engine modules.

- **Simulation hot-path fixes** — eliminate O(C²×U) unit/city scanning and duplicate `evaluateCity` calls in `city.ts` via per-turn tile indices; replace O(P²×W×H) full-map scans in `computeDiplomaticAttitude()` (`diplomacy.ts`) with a border-contact matrix computed once per turn in `recomputeBorders()`; remove redundant `recomputeBorders()` calls inside `resolution.ts` Phase 7.
- **WeGo fairness & event integrity** — shuffle player resolution order in Phases 1, 2, and 7 where simultaneous actions can collide (`resolution.ts`); fix stale defender IDs in Phase 4 `unitsByTile` buckets; capture pre-death entity metadata so `GameRoom.isEventVisibleTo` never drops `city_captured`, `unit_loaded`, or `production_completed` events; surface `resolveTurn().rejectedOrders` back to players.
- **Save/replay migrations & ruleset fingerprint** — embed a deterministic ruleset hash in saves and replays (`serialization.ts`, `replay.ts`), add a versioned `migrateSave(vN -> vN+1)` pipeline with enum ID validation on load, cap `ReplaySession.keyframes` memory, and preserve `ReplayRecorder` + `ensureCityCenterInfra()` across `GameRoom.loadSaveSnapshot()`.
- **Engine module decomposition** — split `actions.ts` by domain (`unit-actions`, `city-actions`, `empire-actions`, `diplomacy-actions`), extract per-phase functions out of the 790-line `resolveTurn()` in `resolution.ts`, and remove dead helpers/double `TurnOrders` parsing between `messages.ts` and `room.ts`.

**Acceptance:** measurable per-turn ms reduction in `bun run bench`, zero hash regressions on fixed seeds, verified v2→v3 save migration test, and all engine unit/determinism tests pass.

---

## v0.5-alpha — Client Architecture & Rendering `[COMPLETE]`

**Status:** complete (2026-12-02). Shipped in **v0.8.0-alpha**.

**Goal:** unify SDL3 client modal/input architecture, eliminate idle CPU burn and per-frame recomputation, and harden FFI/HiDPI handling.

- **Unified modal state & input routing** — replace the 10+ modal booleans in `client-state.ts` with a discriminated union `activeModal` (plus stackable Civilopedia) and a shared `ModalHost` interface; collapse the 17-parameter `InputHandler.processEvents` dispatch chain; fix stuck `pressedKeys` on modal open and `SDL_EVENT_WINDOW_FOCUS_LOST`; replace `as unknown as ClientController` mocks in `renderer.ts` with a narrow `MapRenderContext`.
- **Dirty-frame rendering & per-view caching** — replace unconditional 60 FPS redraws in `cli.ts` with dirty-flag tracking and `SDL_WaitEventTimeout`; cull map rendering to camera bounds; cache `computeHexConnectionMask()`, `getTileBorderEdges()`, `projectPathMovement()`, and `computeSettlerSitePreview()` per `PlayerView`/`OrderDraft` revision instead of recomputing every frame.
- **Text, geometry & HiDPI/Wayland** — replace `renderer.ts` `textCache` full-clear cliff with an LRU cache using white glyphs + `SDL_SetTextureColorMod`, and memoize `measureText`/`fitTextToWidth` to stop per-frame FFI `TTF_GetStringSize` churn; batch thick arrows/trails via `SDL_RenderGeometry`; enable `SDL_WINDOW_HIGH_PIXEL_DENSITY` and Wayland support in `build-sdl-linux.sh`.
- **FFI & lifecycle safety** — eliminate 64-bit pointer truncation via `Number(...)` in `sdl3.ts`; make `dlopen` lazy (not module-load eager) and `Sdl3Context.destroy()` idempotent; fix `audio.ts` probe/init handle leaks; add `SIGINT`/`SIGTERM` cleanup and unhandled-rejection guards to the `cli.ts` loop.

**Acceptance:** idle client CPU drops near zero, no stuck keys or modal overlap bugs, 64-bit pointer safety verified, and headless SDL3 render/UI tests pass.

---

## v0.6-alpha — Diplomacy, Gameplay & UX `[COMPLETE]`

**Status:** complete (2026-12-02). Shipped in **v0.8.0-alpha**.

**Goal:** unlock full diplomacy gameplay in the engine and UI, add WeGo turn-resolution animations, and polish everyday planning ergonomics.

- **Engine diplomacy depth** — support chained tech trades (prereq + dependent tech in one treaty), proposal expiration, and gradual decay of negative `DirectedDiploMemory` in `diplomacy.ts`; add gold-per-turn, open borders, and city-trading treaty clauses.
- **Treaty composer & diplomacy modal** — build a multi-clause treaty composer in `diplo-modal.ts` (gold, tech, shared vision, maps, treaties), add a `Declare War` confirmation dialog, show already-queued proposals from `OrderDraft`, and add scrolling for large nation/treaty lists.
- **WeGo turn-resolution animations** — animate visible unit movements and combat events briefly on `state_update` (with an instant-skip option) instead of teleporting units solely via static trails.
- **Planning & HUD ergonomics** — wire up the `Undo` HUD button and add Redo (`Ctrl+Y`/`Ctrl+Shift+Z`) in `client-state.ts`; fix `turn_started` clobbering high-priority status notifications and the stale `[P]` Diplomacy hint; make bottom-left alert pills (`Idle Units`, `Research required`) clickable; fix high-`uiScale` overflow in `options-modal.ts` and top-bar overlap in `renderer.ts`; add `Ctrl+V` clipboard paste and modal keyboard focus navigation.

**Acceptance:** players can negotiate multi-clause treaties end-to-end, undo/redo works cleanly, turn transitions are visually readable, and UI layout holds from `1.0x` to `2.0x` scale.

---

## v0.7-alpha — Bot AI Observability, Diplomacy & Modularity `[COMPLETE]`

**Status:** complete (2026-12-02). Shipped in **v0.8.0-alpha**.

**Goal:** make `StrategicAgent` decisions inspectable, bring AI diplomacy up to parity with its ROI valuation engine, and decompose monolithic bot modules.

- **AI decision observability** — add an opt-in `DecisionTrace` ring buffer to `StrategicAgent` recording top-N candidate scores for posture, tech, production, war plans, and diplomacy; expose it in `sim-runner.ts` (`--trace`, `--trace-out`) and `TournamentMode`'s spectator inspector (`AI Brain` tab).
- **ROI-driven diplomacy AI** — upgrade diplomacy to proactively propose tech/gold/GPT/open-borders/shared-vision trades, value incoming techs via `valuation.ts`'s `computeDagTechValues()` instead of flat 45–50 gold, replace `view.turn % N` gating with per-partner cooldowns in `StrategicMemory`, and add anti-runaway coalition logic (relaxing alliance limits and boosting `WarPlan` priority against runaway leaders).
- **Ruleset purity & tactical bugfixes** — remove hardcoded `"flight"`/`"advanced_flight"` tech checks and carrier/transport conflation (`military-deficit.ts`); fix `hasRemoteOverseasTargets` fallback on inland maps (`tactics.ts`); enforce round-trip fuel/move range in `air-ops.ts` so aircraft don't crash after attacking; restore `civ2civ3` automatic city-center irrigation/Nile-floods/Supermarket food bonus without spreading irrigation until manually irrigated (`city.ts`).
- **Bot caching & decomposition** — cache `computeKnownLandmasses()` across turns when no new tiles are revealed (`tactics.ts`) and cache per-turn city-site scores (`expansion.ts`); split `macro.ts` into focused modules (`economy.ts`, `expansion.ts`, `production.ts`, `civilians.ts`, `diplomacy.ts`) and decompose `unit-groups.ts` into `military-deficit.ts`, `land-tactics.ts`, and `assault-ops.ts`.

**Acceptance:** `bun run sim --benchmark --gate` (8/8 StrategicBot wins, 1.30 score ratio, 44.6 ms/turn) and `--benchmark-leaders --gate` (21.3% score spread, 48.1 ms/turn) pass with improved per-turn CPU budget, zero hardcoded tech/unit leaks in `StrategicAgent` (enforced by `compliance-audit.test.ts`), and `DecisionTrace` available in tournament/sim output.

---

## v0.8-alpha — Multiplayer Readiness `[COMPLETE]`

**Status:** complete (2026-12-02). Shipped in **v0.8.0-alpha**.

**Goal:** make live WebSocket multiplayer resilient, responsive, and pleasant to host and join.

- **Pre-game waiting-room lobby** — broadcast `lobby_state` (with `hostPlayerId`, `config`, and `cancelled` status) from `GameRoom` and built `WaitingRoomRenderer` in `client-sdl` with live player roster, in-lobby nation/leader selection (`lobby_update`), ready toggles (removing auto-ready on `welcome` for multiplayer), host start/cancel (`start_game`/`cancel_lobby`), recent servers (`multiplayer.json`), and one-click Copy-URL (`SDL_SetClipboardText`).
- **Reconnection & session tokens** — issue cryptographically random per-player `reconnectToken` on `welcome` (persisted in `multiplayer.json`, plus `--reconnect-token` CLI flag) so disconnected humans can rejoin an active `GameRoom` without deadlocking WeGo, pausing turn auto-advance when zero alive humans remain connected (unless AI takeover is active) and cleanly tearing down connections on `GameRoom.dispose()`, with constant-time token verification, full `PlayerView` resync, and automatic exponential-backoff reconnect banner/retry in `client-sdl`.
- **Turn timers & AFK handling** — added configurable WeGo turn timers (`Off / 60s / 120s / 300s`, `--turn-timer`) in `GameRoom` with live `MM:SS` HUD countdown and draft-preserving auto-commit on expiry, plus optional `StrategicAgent` takeover for disconnected humans via an injected `createTakeoverAgent` factory (preserving the `@metis/server` → `@metis/bot` DAG).
- **Transport resilience & bandwidth** — bumped `PROTOCOL_VERSION` to `3`, enabled WebSocket `perMessageDeflate`, `maxPayloadLength`, `idleTimeout`, and bounded backpressure queueing in `ws-server.ts`; added lossless sparse `PlayerViewDelta` updates (`diffPlayerViews` / `applyPlayerViewDelta`, incremental `turnHistory`); hardened `WebSocketClientTransport` error/close lifecycle and `AgentClient.runTurn` error recovery; added opt-in remote spectator WebSocket support (`allowSpectators`, `spectatorToken`, `set_spectator_pov`, Join-as-Spectator & `--spectate`).

**Acceptance:** verified by unit, integration, live WebSocket, and headless SDL3 tests (`view-delta.test.ts`, `v3-transport-agent.test.ts`, `multiplayer-v08.test.ts`, `room-lifecycle.test.ts`, `waiting-room.test.ts`) — 2+ humans can lobby, pick nations, play a multi-turn match over WebSocket with delta updates, disconnect and cleanly reconnect mid-game, spectate remotely with POV switching, and survive AFK timer expiry or AI takeover without stalling `GameRoom`.

---

## v0.8.0-alpha Release — 2026-12-02

Packaged release incorporating **v0.2-alpha through v0.8-alpha** for **Linux x64 (X11) and Windows x64**. `METIS_VERSION` is `0.8.0-alpha` (`package.json` / `packages/client-sdl/src/version.ts`). Build both artifacts with `bun run package` (`packages/client-sdl/scripts/build-release.ts`).

| Platform | Archive | Requirements |
|---|---|---|
| Linux x64 | `Metis-0.8.0-alpha-linux-x64.tar.gz` | glibc ≥ 2.35 (Ubuntu 22.04+, Debian 12+), X11 or XWayland |
| Windows x64 | `Metis-0.8.0-alpha-win64.zip` | Windows 10/11 x64 |

`SHA256SUMS` sits beside the archives:

```
1d2091334b5d59968082a1c8189cfae1ade95ffb2567cceea931a9e6573f11c9  Metis-0.8.0-alpha-linux-x64.tar.gz
943e80bca1928756dee8f6a4509015d19466412bd5ddc84617d0e4e3f4886dce  Metis-0.8.0-alpha-win64.zip
```

Both staged binaries pass `--selftest` (`SELFTEST_OK version=0.8.0-alpha … sheets=18/18 turn=2 hash=933e9ce4`, verified natively on Linux and under Wine for Windows). `--version` prints `Metis 0.8.0-alpha`.

```bash
tar -xzf Metis-0.8.0-alpha-linux-x64.tar.gz
cd Metis-0.8.0-alpha-linux-x64
./metis --selftest
./metis
```

```powershell
Expand-Archive Metis-0.8.0-alpha-win64.zip -DestinationPath .
cd Metis-0.8.0-alpha-win64
.\Metis.exe --selftest
.\Metis.exe
```

| What | Linux | Windows |
|---|---|---|
| Config (`client.json`, `setup.json`, `multiplayer.json`) | `$XDG_CONFIG_HOME/metis` or `~/.config/metis` | `%APPDATA%\Metis` |
| Saves and replays | `$XDG_DATA_HOME/metis/saves` or `~/.local/share/metis/saves` | `%APPDATA%\Metis\saves` |
| Crash log | `…/metis/logs/crash.log` | `%APPDATA%\Metis\logs\crash.log` |

The binaries are **unsigned**. Windows SmartScreen shows *"Windows protected your PC"*: choose **More info → Run anyway**. macOS remains deferred; see [PORTING.md](PORTING.md).

---

## v0.9-beta — Hex-Only Worlds, Mapgen Overhaul, Small Wonders & AI Updates `[IN PROGRESS — v0.9.4-beta]`

**Goal:** simplify Metis to thematic hexagonal worlds only and overhaul map generation so starts and expansion rings feel consistently playable without flooding the map with special resources.

- **Part 1 — Hex-Only Topology & Native Hex Mapgen (`complete`)**:
  - Purged rectangular topologies (`cylindrical`, `flat`, `wrapX`, `wrapY`) across all 6 packages; `WorldShapeId` is now `"hex_wrap" | "hex_ice_wall"` (default `"hex_wrap"`), and `MapTopology` requires `hexRadius` and `hexWrap`.
  - Added centered axial (`offsetToCenteredAxial` / `centeredAxialToOffset`), isotropic hex-plane (`hexToPlane`), hex-polar (`hexToPolar`), and exact 6-way periodic Eisenstein lattice UV (`hexToEisensteinUV`) helpers in `@metis/shared`.
  - Rewrote `noise.ts`, all 5 landmass scripts (`pangaea`, `continents`, `lakes`, `archipelago`, `fractal`), `pipeline.ts` climate/upwind moisture advection, and `visibility.ts` 6-way LoS to be natively hex-periodic (`hex_wrap`) and hex-polar (`hex_ice_wall`).
  - Bumped save and replay formats to **v5** (`SAVE_FORMAT_VERSION = 5`, `REPLAY_FORMAT_VERSION = 5`) and regenerated demo fixtures.
- **Part 2 — Anti-ICS City Spacing, Viable Internal Rings & Start Quality (`complete — v0.9.2-beta`)**:
  - Unified `MIN_CITY_DISTANCE = 4` (3 tiles between city centers) in `@metis/shared` (`world-rules.ts`) and wired it across engine, bot, and client settler preview.
  - Scaled `MAP_SIZE_PRESETS` (`Small R=20 / 3p`, `Medium R=25 / 4p`, `Large R=31 / 6p`, `Huge R=36 / 8p`) to target ~8–12 cities per player at `d >= 4`.
  - Improved natural Ring-1 terrain variety (`hillQuantile = 0.855`, `breakLargeOpenSpaces` `maxOpen = 14`, richer downhill rivers) while restraining start-equalizer bonus-resource injection.
  - Rewrote `scoreStartLocation` with Ring-1 weighting, Despotism-aware top-4 workable tile yields, early shield guarantees, fixed Ring-1 `isCoastal` / `hasFreshWater`, Ring 4–7 expansion-room scoring, and connected tributary rivers (eliminating isolated 1-tile center rivers).
  - Added warped Voronoi ocean strait carving in `continents.ts` for reliable 2–3 continent separation on `hex_wrap`, and upgraded `bun run mapgen --audit` with city-slot packing (`d >= 4`), Ring-1 natural yields, resource-share %, and freshwater diagnostics.
- **Part 3 — 12-Wonder Small Wonder System & AI Benchmarks (`complete — v0.9.3-beta`)**:
  - Replaced all 30 globally exclusive Great Wonders and `ecclesiastical_palace` with a 12-Wonder per-player Small Wonder roster (`pyramids`, `colossus`, `appian_way`, `heroic_epic`, `forbidden_palace`, `copernicus`, `citadel_aleppo`, `marco_polo`, `adam_smith`, `military_academy`, `intelligence_agency`, `ironworks`) plus `palace` (54 total buildings/wonders; 269 Civilopedia lore entries), eliminating WeGo simultaneous-completion Great Wonder tie-breakers and gating Space Parts / Nuclear units directly by `space_flight` / `nuclear_fission`.
  - Tracked Small Wonder ownership in flat `u16` `smallWonderMask` bitmasks on `PlayerState` and `CityState` (mixed into `hashGameState()`), enforced `maxPerPlayer = 1` + duplicate-queue prevention across cities, destroyed non-Palace Small Wonders on city capture/revolt/trade (emitting `wonder_destroyed` and allowing rebuild), and wired all 12 mechanical effects across city yields, growth retention, corruption/waste distance, worker road/fort speed, combat/bombardment, espionage/counter-espionage, border/fort vision, and fog-safe `intelStance`.
  - Replaced hardcoded wonder switches in `StrategicAgent` (`valuation.ts`) with ruleset-driven Small Wonder ROI scoring and per-turn duplicate-queue prevention across cities (`strategic-agent.ts`).
  - Bumped `METIS_VERSION` to `0.9.3-beta` and save/replay formats to **v6** (`SAVE_FORMAT_VERSION = 6`, `REPLAY_FORMAT_VERSION = 6`), regenerated demo fixtures, and verified all gates (`--benchmark --gate`: **8/8 StrategicBot wins**, **1.36** score ratio, **45.0 ms/turn**; `--benchmark-leaders --gate`: **12.6%** score spread, **54.3 ms/turn**; 6-player 180-turn headless sim: **32 Small Wonders** built organically via ROI, 0 crashes).
- **Part 4 — Nations/Leaders Expansion, Starting Phalanxes & AI Overhaul (`complete — v0.9.4-beta`)**:
  - Expanded Nations and Leaders from 12/24 to **20 Nations / 40 Leaders** (adding Babylon, Arabia, Russia, Mongols, Spain, Ottomans, Aztecs, and Carthage with unique 2-trait pairs, full 12-trigger dialogue, and 293 total Civilopedia lore entries), expanded every nation's `cityNames` list to **30** historical names, and updated Civilopedia to display the first **15**.
  - Changed Turn-1 starting combat units from 2 no-upkeep `warriors` to 2 no-upkeep `phalanx` units (keeping `2 Settlers + 1 Worker` and `explorer` buildability), and preserved no-upkeep Phalanxes from distant auto-explore and surplus defender recycling in `StrategicAgent`.
  - Tightened AI alliance gating (blocking Cautious coalition alliances and top-2 rival alliances, raising runaway detection to 1.55× median after Turn 50), fixed `assessNeighbors()` military power ratio compression, scaled `defaultAssaultSize` up to 18 with empire size, and stopped bots from offering premature peace while winning.
  - Added Martial Law Military Police garrison scaling (`computeCityMinGarrison`), Settler lockstep escort pairing (never stepping outside borders unescorted or `auto_explore`-ing Settlers), city-perimeter ZoC screening (`pickCityScreenCoord`), veteran-aware damaged-unit rotation to friendly cities/fortresses (`getVeteranRetreatHpPct` / `findNearestHealCoord`), and stronger Barracks (`producesVeteranLand`) and veteran-upgrade ROI.
  - Bumped `METIS_VERSION` to `0.9.4-beta` and regenerated demo save/replay fixtures.

---

## v0.9.3-beta Release — 2026-12-03

Packaged release covering **v0.9-beta Parts 1–3** (hex-only worlds, mapgen overhaul, 12-Wonder Small Wonders) and everything before it, for **Linux x64 (X11) and Windows x64**, tagged `v0.9.3-beta`. `METIS_VERSION` is `0.9.3-beta` (`package.json` / `packages/client-sdl/src/version.ts`). Build both artifacts with `bun run package` (`packages/client-sdl/scripts/build-release.ts`); `.github/workflows/release.yml` builds and publishes them for any `v*` tag.

| Platform | Archive | Requirements |
|---|---|---|
| Linux x64 | `Metis-0.9.3-beta-linux-x64.tar.gz` | glibc ≥ 2.35 (Ubuntu 22.04+, Debian 12+), X11 or XWayland |
| Windows x64 | `Metis-0.9.3-beta-win64.zip` | Windows 10/11 x64 |

`SHA256SUMS` sits beside the archives:

```
4e55bbe65e5b88560bcd0c5a62926ea7cd63d4e6d4376460c23c51ca04b21762  Metis-0.9.3-beta-linux-x64.tar.gz
49c0d69fd9ffe7e2ab4008db36954192aaadae4afc892bc82f1485cc7d852b62  Metis-0.9.3-beta-win64.zip
```

Both staged binaries pass `--selftest` (`SELFTEST_OK version=0.9.3-beta … sheets=18/18 turn=2 hash=ba344981`, verified natively on Linux and under Wine for Windows). `--version` prints `Metis 0.9.3-beta`.

```bash
tar -xzf Metis-0.9.3-beta-linux-x64.tar.gz
cd Metis-0.9.3-beta-linux-x64
./metis --selftest
./metis
```

```powershell
Expand-Archive Metis-0.9.3-beta-win64.zip -DestinationPath .
cd Metis-0.9.3-beta-win64
.\Metis.exe --selftest
.\Metis.exe
```

| What | Linux | Windows |
|---|---|---|
| Config (`client.json`, `setup.json`, `multiplayer.json`) | `$XDG_CONFIG_HOME/metis` or `~/.config/metis` | `%APPDATA%\Metis` |
| Saves and replays | `$XDG_DATA_HOME/metis/saves` or `~/.local/share/metis/saves` | `%APPDATA%\Metis\saves` |
| Crash log | `…/metis/logs/crash.log` | `%APPDATA%\Metis\logs\crash.log` |

The binaries are **unsigned**. Windows SmartScreen shows *"Windows protected your PC"*: choose **More info → Run anyway**. macOS remains deferred; see [PORTING.md](PORTING.md).

---

## v0.9.4-beta Release — 2026-12-03

Packaged release covering **v0.9-beta Part 4** (20 Nations / 40 Leaders with 30 city names each, starting no-upkeep Phalanxes, tightened AI alliances & active war planning, Settler lockstep escorts, Martial Law MP scaling, city-perimeter ZoC screening, damaged-unit rotation, Barracks/veterancy ROI, and 20-turn government revolution stability), tagged `v0.9.4-beta`. `METIS_VERSION` is `0.9.4-beta` (`package.json` / `packages/client-sdl/src/version.ts`); `.github/workflows/release.yml` builds and publishes the Linux x64 and Windows x64 archives on the `v0.9.4-beta` tag.
