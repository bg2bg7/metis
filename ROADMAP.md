# ROADMAP.md — Path to Complete Freeciv 3.2 `civ2civ3` Implementation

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
| Units | 57 | **57 / 57** (100%) |
| Buildings & Wonders | 73 | **73 / 73** (100%) |
| Nations, Traits & Leaders | Arete Custom | **8 Traits / 12 Nations / 24 Leaders** |

---

## Completed Milestones

### Milestone 1 — Headless Foundation `[COMPLETED]`
- [x] Bun workspaces monorepo, strict TypeScript, AGPLv3 license
- [x] Seeded deterministic PRNG (`SeededRng`) and `hashGameState()`
- [x] Flat-top `odd-q` hex topology with cylindrical X-wrap and 19-tile 2-ring city radius
- [x] Seeded fractal-noise map generator (continents, oceans, lakes, rivers, biomes, resources, balanced starts)
- [x] Ancient Era `civ2civ3` units, buildings, terrains, and 4 governments
- [x] `civ2civ3` combat (`killstack = false`, terrain/river/fortify/walls/veteran multipliers, Catapult bombard, exact DP `predictCombatOdds`)
- [x] City economy (Despotism penalty, Republic trade bonus, 19-tile auto-governor, Granary 50% retention, Settler `popCost = 2`, build queue)
- [x] Per-player fog of war (`unknown` / `fogged` / `visible`) with strict `PlayerView` isolation
- [x] Alternating and simultaneous phase state machine
- [x] Unified typed protocol with `MemoryTransportPair` and `WebSocketClientTransport` (`Bun.serve`)
- [x] Fog-respecting `HeuristicBot` and headless simulation runner

### Milestone 2 — Native SDL3 Client, City UI & Full Tech Tree `[COMPLETED]`
- [x] Direct `bun:ffi` bindings to `libSDL3`, `libSDL3_image`, and `libSDL3_ttf`
- [x] Self-contained Freeciv 3.2 Hexemplio & Amplio2 `.spec` parser and texture atlas
- [x] Zero-gap, artifact-free 4-pass Hexemplio renderer (`SDL_SCALEMODE_NEAREST`, layered city labels)
- [x] Local quick-play (`bun run client`) and WebSocket multiplayer (`--connect`)
- [x] Clean selection/pathing UX (`Escape` cancels selection/modals, never quits)
- [x] Interactive City UI modal (19-tile Hexemplio citizen selector with live `F/S/T` yields, Auto-Governor, Build Queue)
- [x] Options menu modal with **Show Tile Borders** toggle (`O` / `G`)
- [x] Complete 87-tech Freeciv 3.2 `civ2civ3` graph, engine-backed `researchGoal`, and top-to-bottom scrollable Tech Tree modal with right-hand hovered/active tech inspector (`T`)

### Milestone 3 — Core Economy, Borders, All 9 Governments & Diplomacy `[COMPLETED]`
- [x] **National Borders & Culture**: Tile ownership expanding from cities and buildable fortresses (`Construction`); culture accumulation per city/empire; crisp nation-colored outer-edge border rendering on the SDL3 map with Options toggle (`N`).
- [x] **All 9 `civ2civ3` Governments**: Added **Tribal**, **Fundamentalism**, **Federation**, **Communism**, and **Democracy** with exact `civ2civ3` effects (shield vs. gold `1×`/`2×` unit upkeep, free upkeep, martial law, war weariness, senate/revolution rules, empire size unhappiness, Mixed gold upkeep bankruptcy).
- [x] **Full City Economy & Happiness**: Waste (shield loss) and Corruption (trade loss) by distance to capital + `Courthouse`; Specialists (Entertainers, Taxmen, Scientists); Celebration bonuses; Civil Disorder (halts production + 2-turn revolt in Republic/Democracy); Tax/Luxury/Science sliders respecting government max rates + live SDL3 Government & Tax Rate modal (`V`).
- [x] **Trade Routes & Caravans**: `Caravan` and `Freight` units establishing foreign non-war inter-city trade routes (one-time Gold bonus + ongoing trade, `2×` intercontinental, capped at 2 per city, auto-cancel on war).
- [x] **Diplomacy & Treaties**: First-contact discovery, diplomatic states (`No Contact`, `War`, `Cease-Fire`, `Armistice`, `Peace`, `Alliance`), Embassies (with Tech Leakage & Explorer establish-embassy), Shared Vision, deterministic treaty proposals (gold, tech, maps, cease-fire/peace/alliance) over `@arete/protocol`, bot treaty evaluation, and live SDL3 Diplomacy & Nations modal (`P`).

### Milestone 4 — Complete `civ2civ3` Content (57 Units & 73 Buildings/Wonders) `[COMPLETED]`
- [x] **Full 57 Units**: Imported all 57 Classical, Medieval, Renaissance, Industrial, Modern, and Future units from `units.ruleset` across all 9 `civ2civ3` unit classes (including Pikemen, Legion, Knights, Musketeers, Riflemen, Alpine Troops, Marines, Paratroopers, Armor, Mech. Inf., Artillery, Howitzer, Galleon, Frigate, Ironclad, Destroyer, Cruiser, AEGIS Cruiser, Battleship, Submarine, Carrier, Fighter, Bomber, Helicopter, Cruise Missile, Nuclear, Diplomat, Spy, Caravan, Freight, Engineers, AWACS, plus unbuildable special units).
- [x] **Naval Transport & Embarkation**: Cargo loading/unloading onto Trireme/Caravel/Galleon/Transport/Carrier/Submarine/Helicopter, synchronized transport movement & sinking, amphibious assaults (`Marines`), and Trireme coastal/deep-ocean restrictions (overridden by Lighthouse).
- [x] **Air Units, Fuel & Missiles**: Air movement over land/sea, fuel turns & refueling at cities/airbases/carriers (and crashing on depletion), air-to-air Fighter interception, Helicopter HP attrition, Paratrooper paradrop, Cruise Missile one-shot, and Nuclear strike + SDI Defense interception + fallout.
- [x] **Diplomat & Spy Actions**: Full `civ2civ3` espionage suite (Establish Embassy, Investigate City, Steal Tech, Sabotage Production/Building, Bribe Unit, Incite Revolt, plus Spy Poison Water & Sabotage Unit) with diplomatic defender combat, Spy escape chance, veteran promotion, and SDL3 Spy/Intel modals.
- [x] **Full 73 Buildings, Small Wonders & Great Wonders**: Imported all 73 improvements, Small Wonders, Great Wonders, Space parts metadata, pollution-reduction metadata, and Coinage (`capitalization`) from `buildings.ruleset` + `effects.ruleset` (Aqueduct/Sewer System size caps, Bank/Stock Exchange, University/Research Lab, Factory/Mfg. Plant/Power Plants/Hoover Dam, Harbor/Offshore Platform, Cathedral/Amphitheater, Pyramids, Great Library, Leonardo's Workshop, Michelangelo's Chapel, Magellan's Expedition, Darwin's Voyage, Statue of Liberty, United Nations, Apollo Program, Manhattan Project, etc.).
- [x] **Full Terrain Extras & Transformations**: Farmland (Supermarket +50% food), Railroad (+50% shields, 1/6 move), Maglev (0 move), Fortress, Airbase, Buoy, Fallout, Pollution, and Worker/Engineer terrain transformations (clear forest/jungle/swamp, plant forest, Engineer 2× speed & terrain transforms, cleanup) with self-contained Hexemplio sprites.
- [x] **Unit Upgrades & Rush-Buying**: Gold-based unit upgrades (Invention -50% discount & Leonardo's Workshop auto-upgrade), city production rush-buying (with exact `civ2civ3` formula), scrollable City Modal catalog with Wonder tags & Rush-Buy button, and lightweight `HeuristicBot` M4 awareness.

### Architectural Update (Post-M4) — Dominions-Style "WeGo" Turn System `[COMPLETED]`
- [x] **Pure JSON `TurnOrders` & `OrderDraft`**: Replaced legacy alternating/simultaneous `applyCommand()` with a versioned, JSON-serializable `TurnOrders` contract (`parseTurnOrders`, `validateTurnOrders`), shared headless `OrderDraft` builder (with undo/reset), and strictly fog-safe `previewTurnOrders()`.
- [x] **7-Phase Simultaneous Resolution (`resolveTurn`)**: Frozen server state during planning (zero mid-turn fog leakage); deterministic between-turn resolution with interleaved step-by-step movement & collision combat, seeded `state.rng` tie-breaking (eliminating Player-1 advantage), persistent multi-turn `standingOrder` goto paths with ambush interruption, and fair simultaneous Great Wonder & Settler founding tie-breaking.
- [x] **Uniform Human / AI / Script Protocol (`PROTOCOL_VERSION = 2`)**: Unified `submit_orders { turn, orders, ready }` with draft overwrite, commit/uncommit, and `turn_ready_update`; added `PlayerAgent` + `AgentClient` over `ClientTransport` and refactored `HeuristicBot` onto `HeuristicAgent` so `GameRoom` treats humans, bots, and scripts identically.
- [x] **SDL3 Planning Mode & Live Local Preview**: Pass 3 queued path & action badge overlays for all owned units, live preview across City/Tech/Gov/Diplomacy modals, `Backspace`/`Delete` per-unit cancel, `Ctrl+Z` undo, `Ctrl+R` Reset Turn, and toggleable `Commit`/`Uncommit` HUD controls with ready-player counter.

### Milestone 5 — Victory Conditions & World Systems `[COMPLETED]`
- [x] **Space Race**: Apollo Program unlock, repeatable Structural/Component/Module spaceship parts (requiring Factory, Library, University, Research Lab), auto-balanced placement, launch & flight-time/success-rate calculation, capital-capture destruction, Space Race victory, and SDL3 Victory & Space Race modal (`H`).
- [x] **All Victory Modes**: Conquest, Allied victory, Space Race, Culture victory (`>= 20,000` & `>= 2×` 2nd place), and configurable turn-limit score victory, plus Game Over victory banner.
- [x] **Pollution, Global Warming & Nuclear Winter**: Exact `civ2civ3` industrial/population pollution formulas, Worker/Engineer & Transport ocean cleanup, and Global Warming / Nuclear Winter terrain degradation counters using `terrain.ruleset` `warmer_*`/`cooler_*` tables.
- [x] **Minor World Systems**: Goody Huts (`tx.village` sprite, 14-slot `default.lua` outcomes + air frighten), engine-owned Barbarians (`playerId = 0`, deterministic Phase 6b AI, periodic uprisings, `100g` Barbarian Leader ransom), and configurable `civ2civ3` city disasters (Earthquake, Flood, Fire, Industrial Accident, Nuclear Accident) + Plague.

### Milestone 6 — Client UX & Modernization (`@arete/client-sdl`) `[COMPLETED]`
- [x] **Minimap**: Clickable/draggable bottom-right fog-of-war minimap with terrain/border/city/unit rendering, cylindrical X-wrap viewport box splitting, and Options/header toggle.
- [x] **Government & Tax Rate Modal**: Switch governments (with Statue of Liberty / 1–3 turn Anarchy revolution preview), adjust Tax/Luxury/Science sliders, view empire-wide income/upkeep summary (`V`).
- [x] **Diplomacy & Nations Modal**: View all known civilizations, scores, culture, embassy intel, treaties, and negotiate diplomatic offers (`P`).
- [x] **Turn Event & Notification Feed**: Collapsible top-right scrollable turn log (`Q`) storing formatted events across turns with category color coding and click-to-center on event hexes.
- [x] **Modern Ergonomics**: WeGo planning undo (`Ctrl+Z`), turn reset (`Ctrl+R`), persistent multi-turn Goto orders, engine-level deterministic unit automation (`Auto-Explore` & `Auto-Worker` via `[Z]` / HUD button), bottom-left Unit Stack Selector panel, and city citizen specialist clicking.
- [x] **Audio & Lobby**: Optional `SDL3_mixer` sound effects using self-contained Freeciv `stdsounds` in `assets/sounds/` (with graceful headless fallback & Options mute toggle) and a Start/Lobby screen (`New Local Game` / `Host Server` / `Join Server`) shown when launched without CLI quick-play flags.

### Milestone 7 — Smarter AI, Persistence & Replays `[COMPLETED]`
- [x] **Upgraded `HeuristicBot`**: Strictly fog-safe (`PlayerView`) naval transport & island invasions (coastal transport/escort production, embarkation/ferrying/unloading), Wonder & Space Race prioritization, context-aware war/peace government switching & dynamic tax/luxury/science optimization, proactive diplomacy & strength-aware treaty evaluation, and combined-arms siege (Catapult/Cannon/Artillery/Howitzer bombard before assault).
- [x] **Save / Load Games**: Versioned deterministic `.arete-save.json` full-state serialization with `hashGameState()` integrity verification, server HTTP `POST /save` & `POST /load`, in-game `/save` chat command, server `--load <path>`, client Options Save (`Ctrl+S`), and Lobby **Load / Replay** tab.
- [x] **Deterministic Action Log & Replay Viewer**: Versioned `.arete-replay.json` action log recording initial config/players and per-turn validated `TurnOrders` + `hashGameState()` checkpoints, `GET /replay` endpoint, `bun run sim --save-replay`, headless `bun run replay` verifier CLI, and interactive SDL3 Replay Viewer (`--replay <path>` / Lobby) with step/play/pause, live `HASH VERIFIED` badge, and selectable Omniscient or Player fog-of-war POV.

### Milestone 8 — Post-`civ2civ3` Balance Pass `[COMPLETED]`
- [x] Lock a verified 100% Freeciv 3.2 `civ2civ3` baseline tag (`civ2civ3-baseline`, including `inaccessible` terrain, all 20 tile resources, and automated `.ruleset` parity audit).
- [x] Apply Arete's canonical post-`civ2civ3` balance pass across Combat/Logistics (1/9-move Maglev, smoothed veteran/city-defense scaling, bombard reliability, missile/nuke costs), Economy/Governments (threshold 3 early growth, Monarchy/Communism/Federation/Fundamentalism buffs, ICS curbing, growth-building upkeep relief), Tech/Buildings/Wonders (smoothed early/late tech curve, S-tier vs. situational Wonder & core building cost tuning), and Victory/World Systems (12,000 Culture @ 50% lead, faster min Space Race flight, no turn-5 Goody Hut city/settler snowballs, softer base pollution & 150g Barbarian ransom).

### Milestone 9 — Modern Map Generation, Main Menu & New Game Setup `[COMPLETED]`
- [x] **Modern 4-Stage Procedural Pipeline (`@arete/engine`)**: Replace legacy 3-octave value noise with a deterministic (`SeededRng`) 4-stage generator: (1) domain-warped gradient/simplex elevation + ridged multifractal mountain spines for natural coastlines, bays, and strategic chokepoints; (2) latitude temperature + prevailing wind/rain-shadow moisture simulation producing coherent biome regions across all 14 `civ2civ3` terrains; (3) true downhill hydrology carving highland-to-coast/lake rivers plus connected-component freshwater lake vs. saltwater ocean classification; and (4) Voronoi/region-based start placement with fairness normalization (guaranteed food/shields/freshwater/expansion room) and anti-clumping distribution across all 20 `civ2civ3` resources.
- [x] **Modular `MapScript` Architecture (`Pangaea` & `Lakes`)**: Define a pluggable `MapScript` interface (extensible for future Continents/Archipelago/Fractal scripts) and ship two tuned scripts: **Pangaea** (classic Civ-style single cohesive supercontinent with cylindrical X-wrap, navigable outer/polar ocean, organic bays/peninsulas, inland mountain spines, and optional small coastal islands) and **Lakes** (wall-to-wall land with cylindrical X-wrap default, no outer ocean, scattered small-to-medium freshwater lakes and inland seas, and rich river basins).
- [x] **Configurable Mapgen Parameters & Persistence**: Extend `GameConfig` (plus `.arete-save.json`, `.arete-replay.json`, `hashGameState()`, and CLI flags) with classic Civ-style presets: **Map Script** (`pangaea` / `lakes`), **Map Size** (`small` / `medium` / `large` / `huge`, even widths for flat-top X-wrap), **Seed**, **World Age** (`young` / `normal` / `old`), **Temperature** (`cold` / `temperate` / `hot`), **Rainfall** (`arid` / `normal` / `wet`), **Sea / Water Level** (`low` / `normal` / `high`), **Resources** (`sparse` / `standard` / `abundant`), and **Start Balance** (`standard` / `balanced` / `legendary`).
- [x] **Main Menu & New Game Screen (`@arete/client-sdl`)**: Evolve the startup lobby into a dedicated **Main Menu** (`New Game`, `Multiplayer`, `Load Game`, `Replays`, `Quit`) leading to a **New Game** setup screen for player/bot count, core rules, and all mapgen parameters (reused in **Multiplayer → Host Server**), intentionally omitting a map preview on the New Game screen to preserve fog-of-war exploration mystery.
- [x] **Headless Mapgen Inspector & Balance Audit CLI**: Add a developer CLI (`bun run mapgen`) for generating ASCII/image previews and multi-seed statistical audits (land/water ratios, biome shares, river lengths, landmass connectivity, start-yield fairness variance) to verify and tune map scripts quantitatively.

### Milestone 10 — Competent AI & Shared Engine Automation `[COMPLETED]`
- [x] **Shared Engine Automation (`@arete/engine` & `@arete/client-sdl`)**: Added `CityGovernorFocus` presets (`balanced`, `growth`, `production`, `trade`, `science`, `gold`, `celebrate`) with starvation guard, growth-cap specialist assignment, celebration solver, and SDL3 City Modal focus selector; upgraded `planAutoWorker()` (exact `computeTileYield()` deltas respecting government penalty thresholds & city focus, inter-city road/rail/maglev networking, tile reservation) and `planAutoExplore()` (movement-cost & `visionRadius` pathing, Goody Hut priority, multi-explorer frontier spreading, danger avoidance), plus fixed a border-expansion loop edge case in `borders.ts`.
- [x] **Zero-Hardcoded Ruleset Introspection & ROI Valuation (`@arete/bot`)**: Derived all unit roles/scores, building & wonder payback ROI, simulated empire government utility, and recursive tech-tree DAG utility directly from `@arete/shared` ruleset tables (`valuation.ts`) so balance edits automatically reshape AI behavior.
- [x] **Macro Brain ("Nation as Organism") & City Roles (`@arete/bot`)**: Added persistent fog-safe `StrategicMemory`, empire macro postures (`expand`, `develop`, `mobilize`, `war`, `victory_push`), dynamic city roles (`core`, `fringe`, `frontier`, `naval_hub`), governor focus assignment, automation delegation (`auto_explore` / `auto_worker`), `computeTileYield()` settler site scoring, dynamic tax/luxury/science optimization, caravans/diplomats, and proactive diplomacy (`macro.ts`).
- [x] **War Planning & Combined-Arms Unit Groups (`@arete/bot`)**: Persistent `WarPlan` (neighbor power ratio, mobilization staging, objective selection, war/peace triggers in `war-planner.ts`) and `UnitGroupManager` task forces (`assault`, `defense_reserve`, `garrison`, `naval_invasion`, `air_wing` in `unit-groups.ts`) coordinating vanguard, siege bombardment, escorts, and amphibious landings.
- [x] **`StrategicAgent`, Default Wiring & A/B Benchmark Harness**: Shipped deterministic `StrategicAgent` / `StrategicBot` (`strategic-agent.ts`) as the default AI, retained legacy `HeuristicAgent` for headless A/B benchmarking (`bun run sim --benchmark`), and verified with automation, balance-perturbation, determinism, and multi-seed benchmark tests.

### Milestone 11 — Nations, Production Traits & Leaders `[COMPLETED]`
- [x] **Ruleset Tables (`@arete/shared/src/ruleset/nations.ts`)**: Added 8 production-discount Traits (`Aggressive`, `Protective`, `Industrious`, `Expansive`, `Philosophical`, `Financial`, `Spiritual`, `Seafaring`) applying `-25%` standard `buildCost` discounts (`-15%` Wonders for `Industrious`) via ruleset predicates with zero tile yield modifications; 12 historical Nations with unique 2-trait pairs, RGB colors, and curated city name lists; and 24 Leaders (2 per nation) with forward-looking typed `LeaderPersonality` scalar profiles (metadata-only for future AI personality wiring).
- [x] **Engine, Protocol & Server Integration**: Extended `PlayerSetup`, `PlayerState`, `PlayerPublicInfo`, `hashGameState()`, `.arete-save.json` serialization, and `hello` protocol with optional `nationId`/`leaderId` (auto-assigning distinct deterministic nations from `state.rng` when omitted); wired `getEffectiveUnitBuildCost()` / `getEffectiveBuildingBuildCost()` into `processCityTurn()`, contested Wonder checks, Rush-Buy costs, and `OrderDraft` previews; and drew default city names from `NATIONS[nationId].cityNames`.
- [x] **Automatic AI & SDL3 UI Integration**: Updated `StrategicAgent` (`valuation.ts` / `macro.ts`) to automatically evaluate discounted effective build costs; added Nation/Leader selectors (`Random` or explicit) to the SDL3 New Game / Multiplayer screens, discounted cost tags in the City Modal, Nation/Leader/Trait info in the Diplomacy Modal, and Nation colors on borders, banners, and minimap.

### Milestone 12 — Leader AI Personalities & Civ 4-Style Diplomacy `[COMPLETED]`
- [x] **Hook Up `LeaderPersonality` in `StrategicAgent` (`@arete/bot`)**: Wired each leader's `LeaderPersonality` scalar profile (`aggression`, `expansion`, `infrastructure`, `science`, `wonderAffinity`, `navalAffinity`, `diplomacyTrust`, `preferredGovStyle`) and Civ 4 attitude tiers into `ValuationContext`, `WarPlanner` mobilization/declaration thresholds, Wonder/Tech/Government scoring, and proactive diplomacy (`planSmartDiplomacy`) with balanced `±20–35%` scaling while preserving zero-hardcoded ruleset introspection.
- [x] **Civ 4-Style Diplomatic Attitude & Visible Modifiers (`@arete/engine`)**: Added directed per-pair diplomatic memory (`aToB`/`bToA`) and `computeDiplomaticAttitude()` mapping transparent `+/-` modifier breakdowns (leader `diplomacyTrust` base, active treaties/war, years of peace, shared war, trade routes, embassies, shared vision, close border tension, war declarations, broken cease-fires, caught spies, and fair/refused dealings) to 5 tiers (`Furious`, `Annoyed`, `Cautious`, `Pleased`, `Friendly`), exposed on `DiplomaticPlayerView`, persisted in `.arete-save.json`, and mixed into `hashGameState()`.
- [x] **Customizable Per-Leader Diplomatic Dialogue (`@arete/shared` & `@arete/client-sdl`)**: Defined historically flavored dialogue lines for all 24 Leaders across 12 diplomatic triggers (with archetype fallbacks) in `packages/shared/src/ruleset/dialogue.ts`, and upgraded the SDL3 Diplomacy Modal (`[P]`) into a master-detail split layout showing contacted nations with attitude tier badges, selected leader's contextual dialogue box, visible `+/-` attitude breakdown, embassy intel, and quick treaty actions.

### Milestone 13 — Expanded Map Scripts & AI Difficulty Tiers `[COMPLETED]`
- [x] **New `MapScript`s (`Continents`, `Archipelago`, `Fractal`)**: Extended the Milestone 9 pluggable `MapScript` registry (`packages/engine/src/mapgen/scripts/`) with `continents.ts` (2–3 balanced major continents with round-robin start distribution), `archipelago.ts` (island chains & coastal archipelagos with distinct-island start placement), and `fractal.ts` (organic tectonic landmasses), verified via `bun run mapgen` multi-seed statistical audits.
- [x] **AI Difficulty Tiers**: Added configurable difficulty presets (`Chieftain`, `Prince`, `Monarch`, `Emperor`) in `packages/shared/src/ruleset/difficulty.ts`, selectable in New Game / Host Server (`lobby-screen.ts`) and CLI (`--difficulty`), pairing hybrid AI brain selection (`HeuristicBot` on Chieftain, `StrategicBot` on Prince/Monarch/Emperor) with transparent bot-only production/research scaling and starting bonuses (zero fog-of-war cheating, mixed into `hashGameState()`).
- [x] **Strategic AI Pass 2**: Tuned multi-front war orchestration (`war-planner.ts`), faster Lakes/high-land early Settler expansion cadence (`macro.ts`), scaled naval transport/escort deficits for `Continents`/`Archipelago` (`unit-groups.ts`), and added `--benchmark-leaders` per-leader telemetry reporting in `sim-runner.ts`.

### Milestone 14 — Civilopedia & Flavor Lore `[COMPLETED]`
- [x] **Structured Lore & Flavor Text (`@arete/shared`)**: Added concise historical/flavor entries (`tagline`, `history`, optional `tip`) for all **284 ruleset entities** (**87 Techs**, **73 Buildings & Wonders**, **57 Units**, **12 Nations**, **24 Leaders**, **8 Traits**, **14 Terrains**, and **9 Governments**) under `packages/shared/src/ruleset/lore/`, cleanly separated from mechanical stats, with ranked cross-category search (`searchCivilopedia`).
- [x] **In-Game & Main Menu Civilopedia Modal (`@arete/client-sdl`)**: Built a categorized, live-searchable, cross-linked overlay Civilopedia modal (`civilopedia-modal.ts`) with Back/Forward history, Hexemplio sprite & nation swatch previews, inline Resources & Tile Extras sub-sections, live Nation-discounted build costs in-game (base costs from Main Menu), `F1` / `?` / HUD / Main Menu entry points, and `[?]` / right-click cross-links from City, Tech, Diplomacy, and Government modals.

### Milestone 15 — Empire Advisors, Demographics & Turn-History Graphs `[COMPLETED]`
- [x] **Turn-History Telemetry (`@arete/engine`)**: Deterministically recorded compact 8-field per-turn empire snapshots (`score`, `population`, `cities`, `militaryPower`, `science`, `gold`, `culture`, `landTiles`) in `analytics.ts` (ruleset-derived `computeMilitaryPower`, mixed into `hashGameState()`, persisted in `.arete-save.json`), with strict fog-of-war projection (`projectTurnHistoryForPlayer` & `computeDemographics`).
- [x] **Empire Advisor & City/Unit List (`@arete/client-sdl`)**: Added the unified 4-tab Empire & Analytics modal (`empire-modal.ts`, `[F2]` / `[F9]` / HUD `Empire [F2]`) with a sortable Cities table (click-to-open City Modal, inline `CityGovernorFocus` cycling, Disorder/Celebrating badges) and dynamic role-grouped Military overview (click-to-center on unit).
- [x] **Demographics & Score/Power Graphs (`@arete/client-sdl`)**: Added a 7-row Civ 4-style Demographics table (rank `1..N` vs. anonymous best/average/worst) and multi-series Nation-colored line graphs (`Score`, `Power`, `Science`, `Culture`, `Population`) usable both mid-game (fog-respecting) and in the Replay Viewer (`Graphs [F9]`).

### Milestone 16 — Final UI Rework & Visual Polish (Pre-1.0) `[COMPLETED]`
- [x] **Cohesive Visual Redesign (`@arete/client-sdl`)**: Added a 4-tier TTF typography scale (`small` / `body` / `heading` / `title` in `sdl3.ts`) and shared **Imperial Slate & Gold** design system (`ui-theme.ts`: unified modal frames, drop shadows, gold top accent bars, buttons, pill badges, and tooltips) applied across Main Menu, HUD, City, Tech Tree, Diplomacy, Government, Civilopedia, and Empire/Graphs screens.
- [x] **Map Readability & UX Polish**: Added fog-safe Settler 19-tile city-radius yield preview on hover (`settler-preview.ts` + Pass 3/4 overlays with per-tile `F/S/T`, validity checks, and `Freshwater`/`Coastal` tooltip), last-turn combat/bombard/capture/founding/wonder Pass 4 map markers, polished unit stack (`xN`), veteran star, and standing-order (`A-E`/`A-W`/`GOTO`/`FRT`) badges, and expanded semantic SFX cues (`diplomacy`, `war`, `wonder`, `city_founded`, `city_captured`, `promotion`).
