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
- `@metis/engine`: **Zero** networking, filesystem, or SDL dependencies. Pure state transitions (`resolveTurn`), fog-safe planning (`OrderDraft`, `previewTurnOrders`), and fog projection (`buildPlayerView`).
- `@metis/protocol`: Defines the sole contract (`ClientMessage`, `ServerMessage`, `ClientTransport`, `ServerClientConnection`, `PlayerAgent`, `AgentClient`) between server and all clients (human, bot, or external script).
- `@metis/server`: Owns the authoritative `GameState` inside `GameRoom`. Keeps `GameState` frozen during planning, treats all clients identically via `submit_orders`, and only emits fog-filtered `PlayerView` and visible `GameEvent[]` after simultaneous turn resolution.
- `@metis/bot`: Connects via `ClientTransport` (`MemoryTransportPair` for sims/tests, `WebSocketClientTransport` for live games). Must **never** import or inspect server `GameState`.
- `@metis/client-sdl`: Native SDL3 frontend via `bun:ffi`. Connects via `ClientTransport` (either an in-process `GameRoom` + bots for local quick-play, or WebSocket via `--connect`).

---

## 2. Directory & File Inventory

```text
metis/
├── AGENTS.md                       # Protected agent instructions
├── ARCHITECTURE.md                 # Protected architecture & invariants (this file)
├── ROADMAP.md                      # Protected milestone roadmap to full civ2civ3
├── LICENSE                         # AGPLv3
├── package.json                    # Bun workspaces & scripts
├── tsconfig.json                   # Strict TS config + workspace path aliases
├── assets/
│   ├── hexemplio/                  # Self-contained Freeciv 3.2 GPLv2+ .spec & .png sheets
│   │   ├── CREDITS.txt
│   │   ├── hexemplio/              # terrain, water1, forests, hills, mountains, rivers, roads, cities, select, grid, embellishments
│   │   └── amplio2/                # units.{spec,png}, animals.{spec,png}, extra_units.{spec,png}
│   └── sounds/                     # Self-contained Freeciv 3.2 GPLv2+ stdsounds .ogg SFX + CREDITS.txt
└── packages/
    ├── shared/src/
    │   ├── rng.ts                  # SeededRng (Mulberry32, serializable)
    │   ├── hex.ts                  # Flat-top odd-q hex math, X-wrap, 19-tile spiral
    │   ├── mapgen-types.ts         # MapScriptId, MapGenParams, MAP_SIZE_PRESETS & preset metadata
    │   └── ruleset/
    │       ├── terrains.ts         # 14 terrains, 20 resources, tile extras
    │       ├── units.ts            # UnitTypeDef + SINGLE_MOVE = 3 fragments
    │       ├── buildings.ts        # BuildingDef (city improvements)
    │       ├── techs.ts            # All 87 Freeciv 3.2 civ2civ3 techs + DAG/goal helpers
    │       ├── governments.ts      # GovernmentDef (penalty threshold, trade bonus, upkeep)
    │       ├── nations.ts          # 8 production-discount Traits, 12 Nations (unique 2-trait pairs, city names) & 24 Leaders
    │       ├── dialogue.ts         # 5-tier Civ 4 attitude types & per-leader diplomatic dialogue (24 leaders + fallbacks)
    │       ├── difficulty.ts       # AI Difficulty Tiers (Chieftain, Prince, Monarch, Emperor) & bot scaling presets
    │       ├── world-rules.ts      # Space Race, Culture/Victory, Pollution, Barbarians & Disasters rules
    │       ├── lore/               # Structured historical/flavor lore for all 284 ruleset entities & Civilopedia search
    │       └── index.ts            # Re-exports + getTechUnlocks()
    ├── engine/src/
    │   ├── state.ts                # GameState, CityState, UnitState, PlayerView, hashGameState()
    │   ├── analytics.ts            # Deterministic per-turn telemetry snapshots, ruleset militaryPower & fog-safe Demographics/Graphs
    │   ├── diplomacy.ts            # Treaties, Embassies, Trade Routes & Civ 4-style directed diplomatic attitude
    │   ├── mapgen.ts               # createGameState() entrypoint delegating to 4-stage mapgen pipeline
    │   ├── mapgen/
    │   │   ├── noise.ts            # Deterministic cylindrical 3D gradient noise, fBm, domain-warp & ridged spines
    │   │   ├── pipeline.ts         # 4-stage pipeline (elevation, wind/rain-shadow biomes, downhill rivers, balanced starts)
    │   │   ├── inspect.ts          # analyzeMap(), ANSI ASCII renderer & P3 PPM image exporter
    │   │   └── scripts/            # Pluggable MapScript registry (pangaea, lakes, continents, archipelago, fractal)
    │   ├── mapgen-cli.ts           # `bun run mapgen` headless map preview, PPM export & multi-seed audit CLI
    │   ├── visibility.ts           # Per-player unknown/fogged/visible grid, buildPlayerView() & buildObserverView()
    │   ├── pathfinding.ts          # Wrap-aware hex A* (movement fragments, roads, rivers, fog)
    │   ├── combat.ts               # civ2civ3 combat (killstack=false), bombard, predictCombatOdds()
    │   ├── city.ts                 # Tile yields, focus-aware 19-tile auto-governor (CityGovernorFocus), growth, buildQueue
    │   ├── orders.ts               # Serializable TurnOrders, OrderDraft builder & fog-safe previewTurnOrders()
    │   ├── actions.ts              # Reusable single-action executors (combat, city, worker, diplo, espionage)
    │   ├── automation.ts           # Deterministic fog-safe coordinated Auto-Explore & ruleset-driven Auto-Worker planners
    │   ├── world-systems.ts        # Space Race, All 5 Victory Modes, Pollution/Climate, Wild Animals, Barbarian Camps & Disasters
    │   ├── resolution.ts           # Deterministic 7-phase WeGo resolveTurn() with interleaved movement + Phase 6b Barbarians
    │   ├── serialization.ts        # Versioned .metis-save.json full-state serialization & hash integrity verification
    │   └── replay.ts               # Versioned .metis-replay.json ReplayRecorder, verifyReplayLog() & keyframed ReplaySession
    ├── protocol/src/
    │   ├── messages.ts             # PROTOCOL_VERSION (v2), submit_orders/turn_ready_update messages & parsers
    │   ├── transport.ts            # ClientTransport, MemoryTransportPair, WebSocketClientTransport
    │   └── agent.ts                # Uniform PlayerAgent interface & AgentClient runner over ClientTransport
    ├── server/src/
    │   ├── room.ts                 # WeGo GameRoom (lobby, draft/commit, resolveTurn, ReplayRecorder, save/load, /save chat)
    │   ├── ws-server.ts            # Bun.serve WebSocket server (/ws) + HTTP POST /save, POST /load, GET /replay
    │   ├── cli.ts                  # `bun run server` CLI (with --load & --save-dir)
    │   └── replay-cli.ts           # `bun run replay` deterministic action-log hash verifier CLI
    ├── bot/src/
    │   ├── valuation.ts            # Zero-hardcoded ruleset introspection & ROI (units, buildings, wonders, govs, tech DAG)
    │   ├── war-planner.ts          # Fog-safe neighbor power assessment, mobilization staging & WarPlan objectives
    │   ├── unit-groups.ts          # Persistent combined-arms UnitGroupManager (assault, defense, garrison, naval, air)
    │   ├── macro.ts                # Nation-as-Organism macro brain (postures, Core/Fringe/Frontier/Naval roles, automation handoff)
    │   ├── strategic-agent.ts      # Default deterministic fog-respecting StrategicAgent & StrategicBot (Milestone 10)
    │   ├── strategy.ts             # Legacy HeuristicAgent strategic helpers
    │   ├── tactics.ts              # Fog-safe landmass analysis, naval transport/invasions & combined-arms siege
    │   ├── bot-client.ts           # Legacy HeuristicAgent & HeuristicBot (retained for A/B benchmarks)
    │   └── sim-runner.ts           # `bun run sim` headless multi-bot WeGo sim & `--benchmark` A/B runner CLI
    └── client-sdl/src/
        ├── sdl3.ts                 # bun:ffi bindings (libSDL3, libSDL3_image, libSDL3_ttf 4-tier typography, text input)
        ├── ui-theme.ts             # Shared Imperial Slate & Gold palette, modal frames, buttons, badges & tooltips
        ├── settler-preview.ts      # Fog-safe Settler 19-tile city-radius yield preview & site validity calculator
        ├── audio.ts                # Optional libSDL3_mixer 3.x SFX manager with semantic cues (no-op in headless mode)
        ├── spec-parser.ts          # Pure Freeciv .spec sprite-sheet parser
        ├── atlas.ts                # Lazy GPU texture atlas + tag mappings (NEAREST scale mode)
        ├── hex-projection.ts       # Flat-top Hexemplio projection (63x64) & Camera
        ├── client-state.ts         # Pure WeGo ClientController (OrderDraft, PlanningPreview, eventLog, automation, save hook)
        ├── minimap.ts              # Docked fog-of-war minimap with nation colors, X-wrap viewport box & click/drag pan
        ├── event-feed.ts           # Collapsible scrollable Turn Event & Notification Feed ([Q])
        ├── stack-panel.ts          # Bottom-left Unit Stack Selector panel for multi-unit hexes
        ├── lobby-screen.ts         # Main Menu, New Game (Nation/Leader, mapgen & rules), Multiplayer Host/Join, Load & Replays
        ├── replay-viewer.ts        # Interactive SDL3 Replay Viewer (step/play/pause, POV switcher, HASH VERIFIED badge)
        ├── city-modal.ts           # Interactive 19-tile citizen selector, Governor Focus presets & discounted Build Queue modal
        ├── tech-layout.ts          # Pure top-to-bottom 87-tech layered DAG layout
        ├── tech-modal.ts           # Scrollable DAG + right-hand hovered/active tech inspector
        ├── gov-modal.ts            # Government, Revolution preview & Tax/Lux/Sci Rate modal ([V])
        ├── diplo-modal.ts          # Master-detail Diplomacy Modal: Nations/Leaders, Dialogue, +/- Attitude & Treaties ([P])
        ├── spy-modal.ts            # Diplomat / Spy action picker & City Investigation report
        ├── space-modal.ts          # Victory Status & Space Race assembly/launch modal ([H])
        ├── empire-modal.ts         # Unified 4-tab Empire Advisors (Cities, Military), Demographics & Turn-History Graphs ([F2]/[F9])
        ├── civilopedia-modal.ts    # Overlay Civilopedia modal: 8 tabs, live search, Back/Forward, sprites & cross-links ([F1]/[?])
        ├── options-modal.ts        # Options modal (Tile/National Borders, Minimap, Sound, Save [Ctrl+S], Return to Main Menu)
        ├── renderer.ts             # 4-pass layered map renderer + HUD overlays + modals + lobby + replay mode
        ├── input.ts                # SDL3 event router (modal isolation, overlays, camera, hotkeys, Ctrl+S save)
        └── cli.ts                  # `bun run client` entrypoint (Lobby or direct --seed/--connect/--load/--replay/--quick)
```

---

## 3. Strict Structural Invariants

### 3.1 Determinism & State Hashing
- **Rule**: Given identical `GameConfig` (including `seed`) and identical `TurnOrders` per turn, `@metis/engine` MUST produce bit-identical states.
- **Implementation**:
  - All randomness uses `state.rng` (`SeededRng`). `Math.random()` is forbidden in `shared/` and `engine/`.
  - All entity iterations that affect simulation order (cities, units, players, combat targets) MUST sort by numeric `id` before mutating state or consuming `rng`.
  - Every new persistent field in `GameState` MUST be mixed into `hashGameState()` in `packages/engine/src/state.ts`.
  - Automated compliance guardrails in `packages/server/test/compliance-audit.test.ts` enforce the package DAG, manifest licenses, zero `Math.random()` / `any` / `@ts-ignore`, `hashGameState()` field sensitivity, fog-of-war event isolation, protocol validation, and SDL3 `NEAREST`/clip-rect invariants.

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
  - Exact flat-top polygon vertices within `126×64`: `(46,0), (79,0), (108,32), (79,63), (46,63), (17,32)`.
  - Zero-gap tiling steps: `HEX_COL_STEP = 63`, `HEX_ROW_STEP = 64`.
  - World top-left: `x = col * 63`, `y = (row + (col & 1) * 0.5) * 64`.
  - Cylindrical X-wrap (`wrapX = true`) requires **even** `topology.width`; wrap width is `topology.width * 63`.

### 3.4 Artifact-Free 4-Pass SDL3 Rendering
- **Scale Mode**: `Sdl3Context.loadTexture()` MUST call `SDL_SetTextureScaleMode(tex, SDL_SCALEMODE_NEAREST)` so GPU bilinear filtering never bleeds the opaque bright green `[0, 255, 0, 255]` 1px cell dividers in Freeciv sprite sheets.
- **Zero-Gap Subpixel Safety**: Tile draw coordinates are integer-snapped (`Math.floor(sx)`, `Math.floor(sy)`, `Math.ceil(w)`, `Math.ceil(h)`), and Layer 0 base terrain expands by `(sx - 1, sy, w + 2, h + 1)` to prevent 1px subpixel cracks on any GPU at any zoom.
- **4-Pass Z-Order in `ClientRenderer.renderMap()`**:
  1. **Pass 1**: Terrain layers (base, overlay, extras, resources) + optional hex tile borders (`showTileBorders`), sorted north-to-south (row by row, even columns then odd columns).
  2. **Pass 2**: City sprites and Unit sprites (plus unit selection ring).
  3. **Pass 3**: Queued WeGo planning paths & action badges for all owned units, plus hover hex outline and selected-unit A* path dots (when a unit is explicitly selected and no modal is open).
  4. **Pass 4**: World-space UI labels (city name/size banners centered to measured TTF width, unit HP/owner/stack badges, combat odds tooltip).
- **Modal Clipping**: Scrollable views (such as the Tech Tree DAG) MUST clip with `sdl.setClipRect()` and restore via `sdl.clearClipRect()`.

### 3.5 Input, Selection & Modal Isolation
- **No Auto-Selection**: Units are NOT auto-selected on `game_start` or `turn_started` (`Tab` jumps to the next movable unit).
- **Modal Exclusivity**: When any modal (`openCityModalId`, `techModalOpen`, `optionsModalOpen`) is open, `InputHandler` routes all events exclusively to that modal and suppresses map pan/hover/clicks.
- **`Escape` Semantics**: `Escape` closes the currently open modal, or calls `controller.clearSelection()` (clearing `selectedUnitId`, `selectedCityId`, `hoverPath`, `hoverOdds`). `Escape` MUST NEVER quit the application.

### 3.6 WeGo Simultaneous Turn Resolution
- `@metis/engine` uses a Dominions-style **WeGo** turn model (`turnMode: "wego"`) as its sole turn system:
  - **Frozen Planning Phase**: `GameState` never mutates during planning. Human clients, AI bots, and external scripts all receive the same fog-filtered `PlayerView` and construct serializable `TurnOrders` (via `OrderDraft` or raw JSON), freely undoing, revising, or resetting their turn before committing (`submit_orders { turn, orders, ready }`).
  - **Zero Mid-Turn Information Leakage**: No action reveals fog of war or enemy positions until between-turn resolution; local UI previews use `previewTurnOrders(view, orders)` strictly on `PlayerView`.
  - **7-Phase Deterministic Resolution (`resolveTurn`)**: Once all alive players commit, the server resolves turns in order: (1) Diplomacy & Empire/City Admin → (2) Rush-Buy & Unit Upgrades → (3) Embarkation (`load`) → (4) Interleaved step-by-step Movement & Combat with seeded `state.rng` shuffle per step and persistent multi-turn `standingOrder` paths → (5) Tactical/Special Actions → (6) City Founding, Worker Tasks & Fortify → (7) City Growth, fair simultaneous Great Wonder tie-breaking, Upkeep, Research, Healing, Borders, Vision, and `turn += 1`.
  - **Uniform Human/AI/Script Parity**: `GameRoom` has zero `isBot` branching in turn flow; bots and external scripts plug in via `PlayerAgent` + `AgentClient` over `ClientTransport`.

### 3.7 Nation Production Traits & Two-Bot AI Architecture
- **Nation Production Traits Only**: Each Nation has 2 Traits (`packages/shared/src/ruleset/nations.ts`) that strictly reduce production `buildCost` via `getEffectiveUnitBuildCost()` and `getEffectiveBuildingBuildCost()`. Traits MUST NEVER modify tile yields (`computeTileYield()`).
- **`StrategicBot` / `StrategicAgent` (Primary AI — ROI Calculator & Strategic Planner)**: `StrategicAgent` (`@metis/bot`) is the main AI priority. It must operate as a ruleset-driven ROI calculator and strategic planner—deriving unit roles, building/wonder ROI, government economic simulation, tech DAG valuation, and victory planning directly from `@metis/shared` ruleset mechanics and effective build costs so balance tuning propagates automatically without hardcoded priority tables or ad-hoc `weight X if Y` heuristic hacks.
- **`HeuristicBot` / `HeuristicAgent` (Heuristic / Benchmark AI)**: Retained for A/B benchmarking and baseline comparison; unlike `StrategicBot`, `HeuristicBot` may be tuned with explicit heuristics (`weight X if Y`) for better play.
