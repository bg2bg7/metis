# ARCHITECTURE.md — Codebase Layout & Structural Invariants

> [!CAUTION]
> **PROTECTED FILE**: This file may **ONLY** be edited with **explicit user permission**.

---

## 1. Monorepo Package Dependency DAG

Metis is a Bun workspace monorepo with 6 packages. Dependencies MUST strictly follow this acyclic graph (no upward or circular imports):

```mermaid
flowchart TD
  SHARED["@metis/shared<br/>Hex math, SeededRng, hardcoded civ2civ3 tables"]
  ENGINE["@metis/engine<br/>Authoritative deterministic simulation"]
  PROTO["@metis/protocol<br/>Wire messages & Transport abstraction"]
  SERVER["@metis/server<br/>GameRoom & Bun.serve WebSocket server"]
  BOT["@metis/bot<br/>Fog-respecting StrategicAgent, HeuristicBot & A/B sim runner"]
  CLIENT["@metis/client-sdl<br/>Native SDL3 + Hexemplio client (bun:ffi)"]

  ENGINE --> SHARED
  PROTO --> SHARED
  PROTO --> ENGINE
  SERVER --> SHARED
  SERVER --> ENGINE
  SERVER --> PROTO
  BOT --> SHARED
  BOT --> ENGINE
  BOT --> PROTO
  BOT --> SERVER
  CLIENT --> SHARED
  CLIENT --> ENGINE
  CLIENT --> PROTO
  CLIENT --> SERVER
  CLIENT --> BOT
```

### Boundary Rules
- `@metis/shared`: **Zero** internal or external runtime dependencies. Pure data and math.
- `@metis/engine`: **Zero** networking, filesystem, or SDL dependencies. Pure state transitions (`resolveTurn`), fog-safe planning (`OrderDraft`, `previewTurnOrders`), and fog projection (`buildPlayerView`). Runtime engine modules must not import `node:fs`/`node:path`; `packages/engine/src/mapgen-cli.ts` is the sole developer-CLI exception (not exported from `engine/src/index.ts`).
- `@metis/protocol`: Defines the sole contract (`ClientMessage`, `ServerMessage`, `ClientTransport`, `ServerClientConnection`, `PlayerAgent`, `AgentClient`, `ManualAgentClient`) between server and all clients (human, bot, or external script).
- `@metis/server`: Owns the authoritative `GameState` inside `GameRoom`. Keeps `GameState` frozen during planning, treats all clients identically via `submit_orders`, and only emits fog-filtered `PlayerView` and visible `GameEvent[]` after simultaneous turn resolution. Also owns the local spectator surfaces — `GameRoom.subscribeObserver()`/`setObserverPov()`, `saveReplayToDisk()`, `loadRoomFromSaveFile()`, and `ReplaySpectator` — which expose only `PlayerView`.
- `@metis/bot`: Connects via `ClientTransport` (`MemoryTransportPair` for sims/tests, `WebSocketClientTransport` for live games). Agents must **never** import or inspect server `GameState`; `packages/bot/src/sim-runner.ts` is the documented headless-harness exception that owns state to drive simulations.
- `@metis/client-sdl`: Native SDL3 frontend via `bun:ffi`. Connects via `ClientTransport` (either an in-process `GameRoom` + bots for local quick-play, or WebSocket via `--connect`). Gameplay, local AI tournaments, and replays reach it only as `PlayerView` — through `ClientTransport`, `GameRoom` observer callbacks, and `ReplaySpectator` — so `GameState` is never imported here.

---

## 2. Directory & File Inventory

```text
metis/
├── AGENTS.md                       # Protected agent instructions
├── ARCHITECTURE.md                 # Protected architecture & invariants (this file)
├── ROADMAP.md                      # Protected milestone roadmap to full civ2civ3
├── README.md                       # Project overview, mechanics & command reference
├── PORTING.md                      # Plan for porting the client off Linux/SDL3 defaults
├── LICENSE                         # AGPLv3
├── package.json                    # Bun workspaces & scripts (canonical METIS_VERSION)
├── biome.json                      # Biome linter & formatter config
├── tsconfig.json                   # Strict TS config + workspace path aliases
├── .github/workflows/ci.yml        # GitHub Actions CI (lint, typecheck, cached SDL3, bun test, --selftest)
├── assets/
│   ├── hexemplio/                  # Self-contained Freeciv 3.2 GPLv2+ .spec & .png sheets
│   │   ├── CREDITS.txt
│   │   ├── hexemplio/              # terrain, tiles, bases, water1, forests, hills, mountains, rivers, roads, roads-rails, roads-maglevs, cities, select, grid, embellishments
│   │   └── amplio2/                # units.{spec,png}, animals.{spec,png}, extra_units.{spec,png}
│   └── sounds/                     # Self-contained Freeciv 3.2 GPLv2+ stdsounds .ogg SFX + CREDITS.txt
└── packages/
    ├── shared/src/
    │   ├── index.ts                # Package re-export (rng, hex, mapgen-types, ruleset)
    │   ├── rng.ts                  # SeededRng (Mulberry32, serializable)
    │   ├── hex.ts                  # Flat-top odd-q hex-only topology (hex_wrap / hex_ice_wall), centered axial, hex-polar, Eisenstein UV & 19-tile spiral
    │   ├── mapgen-types.ts         # MapScriptId, MapGenParams, MAP_SIZE_PRESETS & preset metadata
    │   └── ruleset/
    │       ├── terrains.ts         # 14 terrains, 20 resources, tile extras
    │       ├── units.ts            # UnitTypeDef + SINGLE_MOVE = 3 fragments (61 unit types)
    │       ├── buildings.ts        # BuildingDef (city improvements)
    │       ├── techs.ts            # All 87 Freeciv 3.2 civ2civ3 techs + DAG/goal helpers
    │       ├── governments.ts      # GovernmentDef (penalty threshold, trade bonus, upkeep)
    │       ├── nations.ts          # 8 production-discount Traits, 20 Nations (unique 2-trait pairs, 30 city names each) & 40 Leaders
    │       ├── dialogue.ts         # 5-tier Civ 4 attitude types & per-leader diplomatic dialogue (40 leaders + fallbacks)
    │       ├── difficulty.ts       # AI Difficulty Tiers (Chieftain, Prince, Monarch, Emperor) & bot scaling presets
    │       ├── city-growth.ts      # Foodbox thresholds, Granary carry-over & waste tables
    │       ├── world-rules.ts      # Space Race, Culture/Victory, Pollution & Barbarian constants
    │       ├── lore/               # Structured historical/flavor lore for all 293 ruleset entities & Civilopedia search
    │       └── index.ts            # Re-exports, getTechUnlocks() & deterministic RULESET_HASH fingerprint
    ├── engine/src/
    │   ├── index.ts                # Package re-export of all engine modules
    │   ├── state.ts                # GameState, CityState, UnitState, PlayerView, hashGameState()
    │   ├── view-delta.ts           # Lossless sparse PlayerViewDelta diffPlayerViews() & applyPlayerViewDelta() (tiles, entities, incremental turnHistory)
    │   ├── analytics.ts            # Deterministic per-turn telemetry snapshots, ruleset militaryPower & fog-safe Demographics/Graphs
    │   ├── borders.ts              # Culture borders, tile claiming, expansion thresholds & cached border-contact matrix
    │   ├── diplomacy.ts            # Treaties, Embassies, Trade Routes, proposal expiry, memory decay, GPT, Open Borders & city trading
    │   ├── wonders.ts              # 12-Wonder Small Wonder helpers (u16 smallWonderMask bitmasks, capture destruction, tech-direct Space/Nuclear gates)
    │   ├── espionage.ts            # Diplomat/Spy actions & investigated-city reports
    │   ├── mapgen.ts               # createGameState() entrypoint delegating to 4-stage mapgen pipeline
    │   ├── mapgen/
    │   │   ├── noise.ts            # Deterministic 6-way Eisenstein hex-periodic & hex-plane gradient noise, fBm, domain-warp & ridged spines
    │   │   ├── pipeline.ts         # 4-stage pipeline (elevation, wind/rain-shadow biomes, downhill rivers, balanced starts)
    │   │   ├── inspect.ts          # analyzeMap(), ANSI ASCII renderer & P3 PPM image exporter
    │   │   ├── preview.ts          # Shared map preview helpers for the worldgen screen & tests
    │   │   └── scripts/            # Pluggable MapScript registry (pangaea, lakes, continents, archipelago, fractal)
    │   ├── mapgen-cli.ts           # `bun run mapgen` headless map preview, PPM export & multi-seed audit CLI
    │   ├── visibility.ts           # Per-player unknown/fogged/visible grid, buildPlayerView() & buildObserverView()
    │   ├── pathfinding.ts          # Wrap-aware hex A* (movement fragments, roads, rivers, fog)
    │   ├── combat.ts               # civ2civ3 combat (killstack=false), bombard, predictCombatOdds()
    │   ├── city.ts                 # Tile yields, CityTurnContext index, focus-aware 19-tile auto-governor, growth, buildQueue
    │   ├── orders.ts               # Serializable TurnOrders, undo/redo OrderDraft builder & fog-safe previewTurnOrders()
    │   ├── actions.ts              # Barrel re-exporting domain action executors under actions/
    │   ├── actions/                # Domain-split single-action executors (shared, unit-actions, city-actions, empire-actions, diplomacy-actions)
    │   ├── automation.ts           # Deterministic fog-safe coordinated Auto-Explore & ruleset-driven Auto-Worker planners
    │   ├── world-systems.ts        # Space Race, All 5 Victory Modes, Pollution/Climate, Wild Animals & Barbarian Camps
    │   ├── resolution.ts           # Deterministic 7-phase WeGo resolveTurn() (per-phase helpers, Phase 1/2/7 shuffle, Phase 6b Barbarians)
    │   ├── serialization.ts        # Versioned v6 .metis-save.json serialization, hex-topology, smallWonderMask, RULESET_HASH & enum checks
    │   └── replay.ts               # Versioned v6 .metis-replay.json ReplayRecorder (Turn-1 & snapshot-anchored), verifyReplayLog() & bounded-LRU ReplaySession
    ├── protocol/src/
    │   ├── index.ts                # Package re-export of messages, transport & agent
    │   ├── messages.ts             # PROTOCOL_VERSION (v3), waiting-room/reconnect/timer/delta/spectator messages, submit_orders & strict parsers
    │   ├── transport.ts            # ClientTransport, MemoryTransportPair, hardened WebSocketClientTransport (onError, at-most-once onClose)
    │   └── agent.ts                # Uniform PlayerAgent interface, delta-aware/error-safe AgentClient runner & step-driven ManualAgentClient
    ├── server/src/
    │   ├── index.ts                # Package re-export of room, replay-spectator & ws-server
    │   ├── room.ts                 # WeGo GameRoom (host-controlled waiting room, reconnect tokens, turn timers, injected takeover agent, idempotent dispose & all-humans-disconnected pause, state_delta, remote spectators, ReplayRecorder, save/load)
    │   ├── replay-spectator.ts     # Server-owned ReplaySession wrapper exposing only PlayerView (observer/player POV)
    │   ├── ws-server.ts            # Bun.serve WebSocket server (/ws with perMessageDeflate, maxPayloadLength, idleTimeout, backpressure) + HTTP POST /save, POST /load, GET /replay
    │   ├── cli.ts                  # `bun run server` CLI (--load, --save-dir, --turn-timer, --allow-spectators, --spectator-token, --auto-start)
    │   └── replay-cli.ts           # `bun run replay` deterministic action-log hash verifier CLI
    ├── bot/src/
    │   ├── index.ts                # Package re-export of agents, planners & sim runner
    │   ├── decision-trace.ts       # Opt-in bounded DecisionTraceBuffer & CLI summary formatter for StrategicAgent
    │   ├── valuation.ts            # Zero-hardcoded ruleset introspection & ROI (units, buildings, wonders, govs, tech DAG + top-N trace hooks)
    │   ├── war-planner.ts          # Fog-safe neighbor power assessment, anti-runaway priority, mobilization staging & WarPlan objectives
    │   ├── military-deficit.ts     # Ruleset-pure power-weighted military role deficit calculation (strict carrier vs transport separation) & role selection
    │   ├── land-tactics.ts         # Enemy ZoC sets, ZoC-aware land pathing, Move+Attack approach, flanking & terrain outposts
    │   ├── assault-ops.ts          # Combined-arms assault group execution & air wing mission dispatch
    │   ├── air-ops.ts              # Fog-safe air base selection & round-trip fuel/move safe air mission planner
    │   ├── unit-groups.ts          # Persistent combined-arms UnitGroupManager coordinator & re-export barrel
    │   ├── economy.ts              # Dynamic tax/lux/sci hysteresis (with upgrade-wave surges), upgrade-priority rush-buy/escrow allocator, home rebalancing & defender recycling
    │   ├── expansion.ts            # Per-turn CitySiteTurnCache, 19-tile yield site scoring & open-site selection
    │   ├── production.ts           # City governor focus, per-turn production cache & ROI building/unit selection
    │   ├── civilians.ts            # Workers, auto_worker/auto_connect/auto_explore delegation, fortresses, settlers, caravans & spies
    │   ├── diplomacy.ts            # ROI gold/GPT/vision/open-borders diplomacy, per-partner cooldowns & anti-runaway coalitions
    │   ├── macro.ts                # StrategicMemory (cooldowns, landmassCache), posture, city roles, victory goal & re-export barrel
    │   ├── strategic-agent.ts      # Default deterministic fog-respecting StrategicAgent & StrategicBot with opt-in DecisionTrace
    │   ├── strategy.ts             # Legacy HeuristicAgent strategic helpers
    │   ├── tactics.ts              # Cross-turn LandmassCache, ocean-aware hasRemoteOverseasTargets, naval ops & siege bombardment
    │   ├── bot-client.ts           # Legacy HeuristicAgent & HeuristicBot (retained for A/B benchmarks)
    │   └── sim-runner.ts           # `bun run sim` headless multi-bot WeGo sim, `--trace`/`--trace-out`, `--benchmark` & `--benchmark-leaders` CLI
    └── client-sdl/src/
        ├── index.ts                # Package re-export of client modules
        ├── sdl3.ts                 # Lazy bun:ffi bindings (64-bit safe read.ptr, HiDPI, SDL_WaitEventTimeout, SDL_RenderGeometry, clipboard read/write, memoized measureText, idempotent destroy)
        ├── ui-theme.ts             # Shared Imperial Slate & Gold palette, modal frames, buttons, badges, tooltips & memoized fitTextToWidth
        ├── client-config.ts        # XDG-backed client options, setup prefs & multiplayer.json (recent servers, reconnect session, host defaults) persistence
        ├── settler-preview.ts      # Fog-safe Settler 19-tile city-radius yield preview & site validity calculator
        ├── audio.ts                # Optional libSDL3_mixer 3.x SFX manager with leak-free dlopen lifecycle (no-op in headless mode)
        ├── spec-parser.ts          # Pure Freeciv .spec sprite-sheet parser
        ├── atlas.ts                # Lazy GPU texture atlas + tag mappings (NEAREST scale mode)
        ├── hex-projection.ts       # Flat-top Hexemplio projection (63x64) & Camera
        ├── hex-polygon.ts          # Shared hex polygon geometry: edge stroke (optional centre inset), 6-edge outline & scanline fill
        ├── hex-ownership.ts        # Odd-q border-edge resolution (getTileBorderEdges) shared by world-map & city-map nation borders
        ├── player-color.ts         # Nation colors from NATIONS with player-palette fallback (world map, city map, trails)
        ├── keybinds.ts             # Canonical hotkey table (F1-F9, WASD, action keys) shared by input & help UI
        ├── keybinds-modal.ts       # Keybind reference modal
        ├── client-state.ts         # Pure WeGo ClientController (undo/redo OrderDraft, PlanningPreview, TurnResolutionAnimator, ActiveModal union + stackable civilopedia, revision/dirty hooks)
        ├── focus-nav.ts            # Shared FocusNavState keyboard focus-ring helper (Tab/Shift+Tab/Up/Down + Enter/Space) for interactive modals
        ├── modal-host.ts           # Shared ModalHost interface & InputUiContext registry unifying render, focus nav & input dispatch for all 10 modals
        ├── minimap.ts              # Docked fog-of-war minimap with nation colors, X-wrap & hex-wrap viewport box, click/drag pan
        ├── movement-trails.ts      # Fog-safe per-turn unit movement trail extraction for the map overlay
        ├── turn-animation.ts       # Fog-safe WeGo turn-resolution animator (movement glide + combat flash overlays with instant-skip)
        ├── event-feed.ts           # Collapsible scrollable Turn Event & Notification Feed ([Q])
        ├── stack-panel.ts          # Bottom-left Unit Stack Selector panel for multi-unit hexes
        ├── lobby-screen.ts         # Main Menu, New Game, AI Tournament, Multiplayer Host/Join (recent servers, reconnect, spectator mode), Load, Replays
        ├── waiting-room.ts         # Pre-game multiplayer waiting room (live roster, nation/leader pickers, ready toggle, Copy URL, host Start/Cancel)
        ├── worldgen-screen.ts      # Interactive world generator preview screen
        ├── tournament-mode.ts      # AI Tournament spectator: local GameRoom + traced StrategicAgent bots, observer POV switcher, AI Brain traces & replay export
        ├── spectator-inspector.ts  # Unified 6-tab Spectator Inspector (Overview, Units, Diplomacy, Graphs, Cities & Wonders, AI Brain trace scrubber)
        ├── replay-viewer.ts        # Interactive SDL3 Replay Viewer over ReplaySpectator (step/play/pause, POV switcher, HASH VERIFIED badge)
        ├── production-info.ts      # Pure unit/building stat strings (class, genus, capabilities, effects) shared by the city detail panel & Civilopedia
        ├── city-modal.ts           # Interactive 19-tile citizen selector with nation borders & worked-tile glow, Governor Focus presets, discounted Build Queue and a hover-driven production-detail panel
        ├── tech-layout.ts          # Pure left-to-right 87-tech layered DAG layout
        ├── tech-modal.ts           # Full-screen scrollable horizontal DAG + right-hand hovered/active tech inspector
        ├── gov-modal.ts            # Government, Revolution preview & Tax/Lux/Sci Rate modal ([F5])
        ├── diplo-modal.ts          # Master-detail Diplomacy Modal: Nations/Leaders, Dialogue, +/- Attitude, multi-clause Treaty Composer, Declare War confirm, queued draft display & scrolling ([F4])
        ├── spy-modal.ts            # Diplomat / Spy action picker & City Investigation report
        ├── space-modal.ts          # Victory Status & Space Race assembly/launch modal ([F6])
        ├── empire-modal.ts         # Unified 4-tab Empire Advisors (Cities, Military), Demographics & Turn-History Graphs ([F2]/[F9])
        ├── civilopedia-modal.ts    # Overlay Civilopedia modal: 8 tabs, live search, Back/Forward, sprites & cross-links ([F1]/[?])
        ├── options-modal.ts        # Scrollable Options modal (Tile/National Borders, Minimap, Turn Animations, UI Scale, Sound, Save [Ctrl+S], Return to Main Menu)
        ├── renderer.ts             # 4-pass camera-culled MapRenderContext renderer, turn animations, responsive Undo/Redo & clickable-pill HUD, LRU white-glyph textCache, batched SDL_RenderGeometry & ModalHost dispatch
        ├── input.ts                # 4-arg SDL3 event router (ModalHost isolation, stuck-key reset on modal/focus loss, HiDPI coords, camera, hotkeys)
        └── cli.ts                  # `bun run client` dirty-frame adaptive SDL_WaitEventTimeout loop with unified session/tournament teardown, SIGINT/SIGTERM & crash cleanup
```

---

## 3. Strict Structural Invariants

### 3.1 Determinism & State Hashing
- **Rule**: Given identical `GameConfig` (including `seed`) and identical `TurnOrders` per turn, `@metis/engine` MUST produce bit-identical states.
- **Implementation**:
  - All randomness uses `state.rng` (`SeededRng`). `Math.random()` is forbidden in `shared/` and `engine/`.
  - All entity iterations that affect simulation order (cities, units, players, combat targets) MUST sort by numeric `id` before mutating state or consuming `rng`.
  - Every new persistent field in `GameState` MUST be mixed into `hashGameState()` in `packages/engine/src/state.ts`.
  - Automated compliance guardrails in `packages/server/test/compliance-audit.test.ts` enforce the package DAG, manifest licenses, unified workspace versions, zero `Math.random()` / `any` / `@ts-ignore`, zero `.isBot` branching in `resolveTurn()`, full serialized-field `hashGameState()` sensitivity, exhaustive `GameEvent` fog-of-war visibility coverage, protocol validation, SDL3 `NEAREST`/clip-rect invariants, and `GameState` isolation in `packages/client-sdl/src` and `packages/bot/src` (except `sim-runner.ts`).

### 3.2 Authoritative Server & Fog-of-War Isolation
- **Rule**: Clients and bots MUST NEVER receive unseen tiles, hidden enemy units, enemy internal city details, or out-of-vision events.
- **Implementation**:
  - `buildPlayerView(state, playerId)` strips `terrain`/`resource`/`extras` on `unknown` tiles, returns memory snapshots on `fogged` tiles, excludes enemy units on non-`visible` tiles, and omits `ownDetails` on enemy cities.
  - `GameRoom.isEventVisibleTo(ev, playerId)` filters emitted `GameEvent[]` before sending `state_update`.

### 3.3 Flat-Top (`odd-q`) Hex Geometry & Hexemplio Projection
- **Rule**: The entire codebase uses **flat-top `odd-q` offset coordinates** `(col, row)` stored in row-major order `idx = row * width + col`.
- **Neighbors**: Clockwise from North — `N, NE, SE, S, SW, NW` (direct North `(col, row-1)` and direct South `(col, row+1)` exist on every column).
- **Hexemplio Pixel Geometry** (measured directly from `assets/hexemplio/hexemplio/terrain.png`):
  - Sprite dimensions: `HEX_TILE_W = 126`, `HEX_TILE_H = 64`.
  - Exact flat-top polygon vertices within `126×64`: `(46,0), (79,0), (108,32), (79,63), (46,63), (17,32)` — single source of truth is `HEX_VERTS` in `packages/client-sdl/src/hex-polygon.ts`, with `strokeHexEdge` (per-edge, optional centre inset), `drawHexOutline` and `fillHexPolygon` built on it.
  - National border segments are resolved by `getTileBorderEdges()` in `packages/client-sdl/src/hex-ownership.ts`, which compares each polygon edge's `wrapCoord`-adjusted neighbour owner; both the world map and the city map draw from it so their borders can never disagree.
  - Zero-gap tiling steps: `HEX_COL_STEP = 63`, `HEX_ROW_STEP = 64`.
  - World top-left: `x = col * 63`, `y = (row + (col & 1) * 0.5) * 64`.
  - Playable worlds are strictly regular radius-`R` hexagons (`width = height = 2R + 1`, `3R² + 3R + 1` playable hexes): **Hex Wrap** (`hexWrap = true`, 6-way Eisenstein torus) or **Hex Ice Wall** (`hexWrap = false`, bounded radial polar ice rim).

### 3.4 Artifact-Free 4-Pass SDL3 Rendering
- **Scale Mode**: `Sdl3Context.loadTexture()` MUST call `SDL_SetTextureScaleMode(tex, SDL_SCALEMODE_NEAREST)` so GPU bilinear filtering never bleeds the opaque bright green `[0, 255, 0, 255]` 1px cell dividers in Freeciv sprite sheets.
- **Zero-Gap Subpixel Safety**: Tile draw coordinates are integer-snapped (`Math.floor(sx)`, `Math.floor(sy)`, `Math.ceil(w)`, `Math.ceil(h)`), and Layer 0 base terrain expands by `(sx - 1, sy, w + 2, h + 1)` to prevent 1px subpixel cracks on any GPU at any zoom.
- **4-Pass Z-Order in `ClientRenderer.renderMap()`**:
  1. **Pass 1**: Terrain layers (base, overlay, extras, resources) + optional hex tile borders (`showTileBorders`), sorted north-to-south (row by row, even columns then odd columns).
  2. **Pass 2**: City sprites and Unit sprites (plus unit selection ring).
  3. **Pass 3**: Queued WeGo planning paths & action badges for all owned units, plus hover hex outline and selected-unit A* path dots (when a unit is explicitly selected and no modal is open).
  4. **Pass 4**: World-space UI labels (city name/size banners centered to measured TTF width, unit HP/owner/stack badges, combat odds tooltip).
- **Modal Clipping**: Scrollable views (such as the Tech Tree DAG) MUST clip with `sdl.setClipRect()` and restore via `sdl.clearClipRect()`.
- **3-Pass Z-Order in `CityModalRenderer.renderCitizenMap()`**: (1) all terrain/resource sprites (worked and centre tiles at full tint, workable at 195, the rest at 115), (2) national border segments and worked/centre/culture hex fills + outlines, (3) yield badges and tile hitboxes — so no neighbour sprite can clip a border and no glow can hide a badge.

### 3.5 Input, Selection & Modal Isolation
- **No Auto-Selection**: Units are NOT auto-selected on `game_start` or `turn_started` (`Tab` jumps to the next movable unit).
- **Modal Exclusivity**: When any modal is open — `civilopedia.open` (stackable overlay) or `activeModal !== null` (`city`, `tech`, `gov`, `diplo`, `space`, `empire`, `options`, `keybinds`, `spy`, `investigation`) — `InputHandler` routes all events exclusively through `ModalHost`, clears held `pressedKeys`/drag state on modal open and `window_focus_lost`, and suppresses map pan/hover/clicks.
- **`Escape` Semantics**: `Escape` closes the currently open modal, or calls `controller.clearSelection()` (clearing `selectedUnitId`, `selectedCityId`, `hoverPath`, `hoverOdds`). `Escape` MUST NEVER quit the application.

### 3.6 WeGo Simultaneous Turn Resolution
- `@metis/engine` uses a Dominions-style **WeGo** turn model (`turnMode: "wego"`) as its sole turn system:
  - **Frozen Planning Phase**: `GameState` never mutates during planning. Human clients, AI bots, and external scripts all receive the same fog-filtered `PlayerView` and construct serializable `TurnOrders` (via `OrderDraft` or raw JSON), freely undoing, revising, or resetting their turn before committing (`submit_orders { seq, turn, orders, ready }`).
  - **Zero Mid-Turn Information Leakage**: No action reveals fog of war or enemy positions until between-turn resolution; local UI previews use `previewTurnOrders(view, orders)` strictly on `PlayerView`.
  - **7-Phase Deterministic Resolution (`resolveTurn`)**: Once all alive players commit, the server resolves turns in order: (1) Diplomacy & Empire/City Admin → (2) Rush-Buy & Unit Upgrades → (3) Embarkation (`load`) → (4) Interleaved step-by-step Movement & Combat with seeded `state.rng` shuffle per step and persistent multi-turn `standingOrder` paths → (5) Tactical/Special Actions → (6) City Founding, Worker Tasks & Fortify → (7) City Growth, per-player Small Wonder completion, Upkeep, Research, Healing, Borders, Vision, and `turn += 1`.
  - **Uniform Human/AI/Script Parity**: `GameRoom` has zero `isBot` branching in turn flow; bots and external scripts plug in via `PlayerAgent` + `AgentClient` over `ClientTransport`.

### 3.7 Nation Production Traits & Two-Bot AI Architecture
- **Nation Production Traits Only**: Each Nation has 2 Traits (`packages/shared/src/ruleset/nations.ts`) that strictly reduce production `buildCost` via `getEffectiveUnitBuildCost()` and `getEffectiveBuildingBuildCost()`. Traits MUST NEVER modify tile yields (`computeTileYield()`).
- **`StrategicBot` / `StrategicAgent` (Primary AI — ROI Calculator & Strategic Planner)**: `StrategicAgent` (`@metis/bot`) is the main AI priority. It must operate as a ruleset-driven ROI calculator and strategic planner—deriving unit roles, building/wonder ROI, government economic simulation, tech DAG valuation, and victory planning directly from `@metis/shared` ruleset mechanics and effective build costs so balance tuning propagates automatically without hardcoded unit/building priority tables; numeric weights must stay ROI/ruleset-derived rather than ad-hoc `weight X if Y` heuristic patches.
- **`HeuristicBot` / `HeuristicAgent` (Heuristic / Benchmark AI)**: Retained for A/B benchmarking and baseline comparison; unlike `StrategicBot`, `HeuristicBot` may be tuned with explicit heuristics (`weight X if Y`) for better play.
