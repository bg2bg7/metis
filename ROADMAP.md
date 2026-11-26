# ROADMAP.md — Path to Complete Freeciv 3.2 `civ2civ3` Implementation

> [!CAUTION]
> **PROTECTED FILE**: This file may **ONLY** be edited with **explicit user permission**. Do not check off or alter items without explicit user approval.

---

## Reference Baseline (Freeciv 3.2 `civ2civ3`)

Source of truth on disk: `/usr/share/freeciv/civ2civ3/*.ruleset` and `README.civ2civ3`.

| System | `civ2civ3` Total | Implemented Today |
|---|---|---|
| Technologies | 87 | **87 / 87** (100%) |
| Terrains | 14 | **13 / 14** (Inaccessible remaining) |
| Governments | 9 | **4 / 9** (Anarchy, Despotism, Monarchy, Republic) |
| Units | 57 | **10 / 57** (Ancient Era) |
| Buildings & Wonders | 73 | **7 / 73** (Ancient Era) |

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

---

## Upcoming Milestones

### Milestone 3 — Core Economy, Borders, All 9 Governments & Diplomacy
- [ ] **National Borders & Culture**: Tile ownership expanding from cities and forts; culture accumulation per city/empire; border rendering on the SDL3 map.
- [ ] **All 9 `civ2civ3` Governments**: Add **Tribal**, **Fundamentalism**, **Federation**, **Communism**, and **Democracy** with exact `civ2civ3` effects (unit upkeep in gold/shields/food, free upkeep, martial law, war weariness, senate/revolution rules, empire size unhappiness).
- [ ] **Full City Economy & Happiness**: Waste (shield loss) and Corruption (trade loss) by distance to capital/courthouse; Specialists (Entertainers, Taxmen, Scientists); Celebrate / Rapture growth; Civil Disorder (unhappy > happy halts production); Tax/Luxury/Science sliders respecting government max rates.
- [ ] **Trade Routes & Caravans**: Caravan/Freight units establishing inter-city trade routes (one-time gold/bulb bonus + ongoing trade), capped per city per `civ2civ3` rules.
- [ ] **Diplomacy & Treaties**: First-contact discovery, diplomatic states (`No Contact`, `War`, `Cease-Fire`, `Armistice`, `Peace`, `Alliance`), Embassies, Shared Vision, and treaty proposals (gold, tech exchange, maps, cease-fire/peace/alliance) over `@arete/protocol`.

### Milestone 4 — Complete `civ2civ3` Content (57 Units & 73 Buildings/Wonders)
- [ ] **Full 57 Units**: Import all Classical, Medieval, Renaissance, Industrial, Modern, and Future units from `units.ruleset` (including Pikemen, Legion, Knights, Musketeers, Riflemen, Alpine Troops, Marines, Paratroopers, Armor, Mech. Inf., Artillery, Howitzer, Galleon, Frigate, Ironclad, Destroyer, Cruiser, Battleship, Submarine, Carrier, Fighter, Bomber, Helicopter, Cruise Missile, Nuclear, Diplomat, Spy, Caravan, Freight, Engineers).
- [ ] **Naval Transport & Embarkation**: Cargo loading/unloading onto Trireme/Caravel/Galleon/Transport/Carrier, amphibious assaults (Marines), coastal/deep-ocean restrictions.
- [ ] **Air Units, Fuel & Missiles**: Air movement over land/sea, fuel turns & refueling at cities/airbases/carriers, air-to-air interception, helicopter rules, nuclear strike + fallout.
- [ ] **Diplomat & Spy Actions**: Establish embassy, investigate city, sabotage production/building, steal tech, bribe unit, incite revolt.
- [ ] **Full 73 Buildings, Small Wonders & Great Wonders**: Import all improvements and wonders from `buildings.ruleset` + `effects.ruleset` (Aqueduct/Sewer System size caps, Bank/Stock Exchange, University/Research Lab, Factory/Mfg. Plant/Power Plants, Harbour/Offshore Platform, Courthouse, Cathedral/Colosseum, Pyramids, Great Library, Leonardo's Workshop, Michelangelo's Chapel, Magellan's Expedition, United Nations, Apollo Program, etc.).
- [ ] **Full Terrain Extras & Transformations**: Farmland (Supermarket +50% food), Railroad, Maglev, Fortress, Airbase, Buoy, Fallout, Pollution, and Worker/Engineer terrain transformations (clear forest/jungle/swamp, plant forest, transform hills/desert/tundra).
- [ ] **Unit Upgrades & Rush-Buying**: Gold-based unit upgrades (and Leonardo's Workshop), city production rush-buying (with `civ2civ3` cost formula).

### Milestone 5 — Victory Conditions & World Systems
- [ ] **Space Race**: Apollo Program, Structural/Component/Module spaceship parts, launch & flight-time calculation, Space Race victory.
- [ ] **All Victory Modes**: Conquest, Allied victory, Space Race, Culture victory, and configurable turn-limit score victory.
- [ ] **Pollution & Global Warming**: Industrial/population pollution generation, Worker/Engineer cleanup, global warming terrain degradation counter.
- [ ] **Minor World Systems**: Goody Huts (gold, tech, mercenary, barbarians), Barbarian uprisings, city disasters (optional/configurable per `civ2civ3`).

### Milestone 6 — Client UX & Modernization (`@arete/client-sdl`)
- [ ] **Minimap**: Clickable/draggable fog-of-war minimap with camera viewport box and X-wrap support.
- [ ] **Government & Tax Rate Modal**: Switch governments (with revolution preview), adjust Tax/Luxury/Science sliders, view empire-wide income/upkeep summary.
- [ ] **Diplomacy & Nations Modal**: View all known civilizations, scores, treaties, and negotiate diplomatic offers.
- [ ] **Turn Event & Notification Feed**: Scrollable turn log with click-to-center on event hexes (combat, city growth, wonder built, tech discovered).
- [ ] **Modern Ergonomics**: Undo last move (when no new tiles/enemies were revealed), persistent multi-turn Goto orders, unit automation (`Auto-Explore`, `Auto-Worker`), unit stack selector panel, city citizen specialist clicking.
- [ ] **Audio & Lobby**: Optional `SDL3_mixer` sound effects and a clean start/lobby screen (New Local Game / Host / Join Server).

### Milestone 7 — Smarter AI, Persistence & Replays
- [ ] **Upgraded `HeuristicBot`**: Naval transport & island invasions, wonder prioritization, government switching & tax optimization, diplomatic evaluation, combined-arms siege (Catapult/Artillery bombard before assault).
- [ ] **Save / Load Games**: Full deterministic snapshot serialization (JSON or SQLite) with server `/save` and `/load` support.
- [ ] **Deterministic Action Log & Replay Viewer**: Record all validated `(turn, playerId, command)` entries + initial seed to replay any match turn-by-turn and verify `hashGameState()` checkpoints.

### Milestone 8 — Post-`civ2civ3` Balance Pass
- [ ] Lock a verified 100% Freeciv 3.2 `civ2civ3` baseline tag.
- [ ] Apply user-directed balance tweaks cleanly on top of the complete ruleset.
