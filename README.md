# Metis

Metis is a playable, modernized take on **Freeciv 3.2's `civ2civ3` ruleset**, written in TypeScript on [Bun](https://bun.sh). It has a Freeciv-style authoritative server, bots that play through the same interface as humans, and a native **SDL3** desktop client (no Electron, no browser) that draws Freeciv's **Hexemplio** tileset.

It is not a clone of any one game. It takes Civ 2/3's rules, Civ 4's diplomacy and leader personalities, and Civ 5's hexes and barbarian camps, and combines them with simultaneous turns (WeGo).

> **Status:** active development (**v0.9.5-beta** on `master`; latest packaged release is **v0.9.5-beta** for Linux x64 and Windows x64 — see [Installing the v0.9.5-beta build](#installing-the-v095-beta-build)). The ruleset content is complete (see the table below), and milestones **v0.2-alpha** through **v0.8-alpha** plus **v0.9-beta Parts 1–4** (hex-only worlds, mapgen overhaul, 12-Wonder Small Wonder system, 20 Nations / 40 Leaders & AI overhaul) are included; see [ROADMAP.md](ROADMAP.md).

---

## Screenshots

Real frames captured from the native SDL3 client (1600×1000) during a local game and an AI Tournament.

| | |
|---|---|
| **Main menu**<br>![Metis main menu](docs/screenshots/main-menu.png) | **New Game setup**<br>![New Game setup](docs/screenshots/new-game-setup.png) |
| **AI Tournament setup**<br>![AI Tournament setup](docs/screenshots/ai-tournament-setup.png) | **AI Tournament spectator**<br>![AI Tournament spectator](docs/screenshots/ai-tournament.png) |
| **Game map and HUD**<br>![In-game map and HUD](docs/screenshots/game-map.png) | **Civilopedia**<br>![Civilopedia](docs/screenshots/civilopedia.png) |
| **Tech tree**<br>![Tech tree](docs/screenshots/tech-tree.png) | **Multiplayer host setup**<br>![Multiplayer host setup](docs/screenshots/multiplayer-host.png) |

---

## Where the design comes from

| Influence | What Metis takes from it |
|---|---|
| **Civ 2 / Civ 3 (via Freeciv `civ2civ3`)** | The core ruleset: 87 techs, 14 terrains, 20 resources, 9 governments, 57 `civ2civ3` units plus 4 Wild Animals (61 unit types), and 54 buildings & Small Wonders (including a curated 12-Wonder per-player Small Wonder roster plus Palace, destroyed on capture). It also takes the combat model (HP and firepower rounds, terrain, fortify and veteran multipliers), city radius, waste and corruption by distance, Zone of Control, and tile-based borders. Game rules are hardcoded in `packages/shared/src/ruleset/` rather than loaded from `.ruleset` files, and there is no modding layer. |
| **Civ 4** | Diplomacy with visible attitude modifiers, leaders with distinct personalities, and early-game Wild Animals that harass anyone outside their borders. |
| **Civ 5** | Flat-top hex maps and **barbarian camps** that spawn raiders until someone clears them. |
| **Dominions** | **WeGo** turns: every player plans in secret, then everything resolves at once. |

Content values are checked against the files in `/usr/share/freeciv/civ2civ3/`. The Hexemplio and Amplio2 sprites and the sound effects are copied from Freeciv and are GPLv2+. Artists are credited in [`assets/hexemplio/CREDITS.txt`](assets/hexemplio/CREDITS.txt) and [`assets/sounds/CREDITS.txt`](assets/sounds/CREDITS.txt).

---

## Key mechanics

### No killstack

When a defender loses, only that unit dies, not every unit on its tile. Stacking is a real tradeoff, but no single bad fight wipes out an army. A dynamic-programming solver over Freeciv's HP and firepower rounds computes the win probability (`predictCombatOdds` in `engine/src/combat.ts`), while combat itself resolves as stochastic rounds. The client shows odds with the fog-safe `estimateClientCombatOdds` (`client-state.ts`), and bots score attacks with `estimateViewCombatWinProb` (`bot/src/tactics.ts`); both work only from a `PlayerView`.

### WeGo: simultaneous turns

Every player, human or AI, is treated the same:

1. **Planning.** The game state is frozen. Each player gets a fog-filtered `PlayerView` and builds a serializable `TurnOrders` document: unit paths, city production, diplomacy, tax rates. They can freely undo, redo, and change their mind.
2. **Commit.** Each player sends `submit_orders` and marks themselves ready.
3. **Resolution.** `resolveTurn` runs in a fixed order:
   1. Diplomacy and empire admin
   2. Rush-buys and upgrades
   3. Embarkation
   4. **Movement and combat**, one step at a time across all units
   5. Special actions
   6. City founding and worker tasks
   6b. Barbarian AI and uprisings
   7. Growth, wonders, upkeep, research, borders, and the turn increment

Movement in phase 4 is interleaved. Every unit takes its first step, then every unit takes its second, and so on. The order within a step comes from a **seeded shuffle**, so ties are fair and the result can be replayed exactly. Multi-turn `standingOrder` paths continue automatically between turns.

All randomness comes from `state.rng` and nothing uses `Math.random()`. `hashGameState()` hashes the simulation state (turn, RNG, map, players, cities, units, diplomacy, treaties, wonders, and telemetry), so the same seed and orders always give the same result. This makes replays verifiable and makes the AI testable.

### Zone of Control

WeGo makes ZoC more important. You cannot know where the enemy will be, so a screen of units can block a march.

A tile is in enemy ZoC if it is adjacent to a non-allied land military unit that can attack. Settlers and Workers do not project ZoC.

A land unit cannot move **directly from one enemy-ZoC tile to another**, unless one of these holds:

- it has `igZoc` (the "ignores ZoC" flag, held by Diplomats, Spies, Explorers, Partisans, and the Barbarian Leader),
- it is leaving or entering a friendly or allied city,
- the destination already holds a friendly or allied unit.

The rule is applied consistently across the game. Movement resolution uses `isMoveBlockedByZoc` (`engine/src/actions.ts`); automated explore, work, and connect modes use `isAutoStepBlockedByZoc` (`engine/src/automation.ts`); barbarian movement uses `isBarbMoveBlockedByZoc` (`engine/src/world-systems.ts`). Bot pathfinding passes a ZoC-aware `canStep` predicate (`bot/src/tactics.ts`). Client-planned paths do not, so they are re-checked at execution and can be blocked mid-turn by a unit that was not there when you planned it.

### Prediction: planning without peeking

Because turns resolve simultaneously, the planning UI should show what you can know without revealing what you can't.

- **`previewTurnOrders(view, orders)`** takes your `PlayerView` and your draft orders and returns a derived view of your own empire. It shows production changes, shield loss from switching category, rush-buy costs against your gold, validation issues, and the effective plan for each unit. It never reads hidden state and works only from your fog-filtered view.
- **`OrderDraft`** is the editable draft shared by the SDL client, the bots, and external scripts.
- The client draws queued paths and action badges for every owned unit. Hovering over a target shows the combat odds. Settler placement has its own preview.
- Fog of war is enforced at the protocol boundary. Clients and bots never receive unseen tiles, hidden enemy units, enemy city internals, or out-of-vision events.

### Diplomacy

Diplomacy is a mix of Freeciv's formal states and Civ 4's attitudes.

**States:** No Contact, War, Cease-Fire, Armistice, Peace, Alliance. Embassies give tech leakage. Shared vision and trade routes are also tied into diplomacy.

**Treaties** are deterministic proposals made up of clauses: cease-fire, peace, alliance, open borders, embassy, shared vision, map, gold, gold-per-turn, and cities. They are validated and executed atomically in phase 1 of resolution. Technology trading is intentionally omitted — techs instead get cheaper as more civilizations discover them (with additional embassy tech leakage).

**Attitudes** are directed. Each AI computes its opinion of every other player as a sum of named modifiers, and the player can see the same list. They map to five tiers: Furious, Annoyed, Cautious, Pleased, Friendly. Modifiers include:

| Positive | Negative |
|---|---|
| Alliance, peace, years of peace | War, war declared on us, broken cease-fire |
| Fair dealings | Refused offers |
| Shared war against a common enemy | Spies caught |
| Open trade routes, embassies, shared vision | Close borders (friction from shared border tiles) |

Each of the 24 leaders has dialogue for each of the five attitude tiers.

Other design points:

- Breaking a cease-fire costs you attitude with the victim, and so does declaring war on them.
- Governments with a Senate cannot declare war during a cease-fire, armistice, or peace, as in `civ2civ3`.
- Bots evaluate incoming treaties by comparing score, war pressure, gold, and the clauses offered, and they never read hidden state.

### Barbarians and wild animals

- **Turns 2–17:** unbuildable **Wild Animals** (Wolf, Lion, Panther, Bear) spawn on unowned, unseen land. They harass units but never enter cultural borders. They stop spawning when the barbarian era begins.
- **Turn 18 on:** **barbarian camps** spawn in fog. Each has a fortified, tech-scaled garrison and periodically sends raiders that hunt units, pillage improvements, and threaten cities. Clearing a camp pays an era-scaled gold bounty.
- The early game has no starting Explorer and no goody huts. Scouting costs something, and so does escorting.

### Hexes

The map uses flat-top `odd-q` hexes with six neighbors (N, NE, SE, S, SW, NW), matching Hexemplio's 126×64 sprites. Worlds are strictly hexagonal with two shapes (`WORLD_SHAPE_IDS`): **Hex Wrap** (6-way seamless Eisenstein hex-torus) and **Hex Ice Wall** (bounded radial polar climate ringed by impassable ice). Cities work a 19-tile area with a minimum spacing of 4 hexes (`MIN_CITY_DISTANCE = 4`, reducing ICS), and size presets (`R = 20 / 25 / 31 / 36`) target ~8–12 cities per player. The seeded map generator produces continents, downhill rivers, biomes, resources, and Despotism/Ring-1-balanced starts.

---

## The AI

The AI is a priority of this project. Two bots share one interface (`PlayerAgent` over `ClientTransport`) and neither one can see anything a human player can't.

| Bot | Role |
|---|---|
| **`StrategicAgent`** | The main priority. It values units, buildings, wonders, governments, techs, and victory paths by return on investment, using real ruleset numbers (`getEffectiveUnitBuildCost()`, city yields, and so on). It has no hardcoded unit/building priority lists; its numeric weights are ROI- and ruleset-derived. |
| **`HeuristicAgent`** | The baseline for A/B comparisons. It may be tuned with explicit hand-written heuristics. |

**Difficulty:** there is one difficulty, identical for humans and bots. Bot behavior differs only by leader personality, and no AI receives production, research, starting-gold, unit, or fog-of-war advantages.

**Personalities (Civ 4 style).** Each of the 12 nations has two leaders, and each leader has a profile: aggression, expansion, infrastructure, science, wonder affinity, naval affinity, diplomatic trust, and preferred government style. Examples include Conqueror, Fortress Builder, Maritime Merchant, Peaceful Sage, and Sea Raider. Each leader's numbers shift the ROI scoring. They do not replace it. For example, aggression scales military scores by up to about ±25%, and trust scales how much gold the AI will pay for peace. Personalities also pick each empire's victory focus (conquest, space race, culture, or allied) and the pace of expansion.

**Recent AI work**
- More dangerous war play: neighbor assessment, war plans with rally points, objective selection, and amphibious assaults (`war-planner.ts`, `unit-groups.ts`).
- Early-game aggression: escorting Settlers, clearing barbarian camps for gold, and retreating civilians from threats.
- Using ZoC and combat prediction in tactics, so the AI screens its flanks and attacks when the odds are good (`tactics.ts`).
- ROI-driven military modernization: high-leverage unit upgrades (e.g. Warrior/Phalanx to Musketeers/Riflemen) take priority over routine building rush-buys with upgrade escrow, short-burst tax surges for upgrade waves, power-weighted military role deficits, and recall of obsolete field units to cities (`economy.ts`, `military-deficit.ts`, `unit-groups.ts`).
- A leader benchmark (`bun run sim --benchmark-leaders`) that pits contrasting personalities against each other across seeds.
- Still open: making personality matter more in diplomacy without making any leader harmless.

---

## Installing the v0.9.5-beta build

`bun run package` produces two self-contained folders and their archives:

| Platform | Archive | Requirements |
|---|---|---|
| Linux x64 | `Metis-0.9.5-beta-linux-x64.tar.gz` | glibc ≥ 2.35 (Ubuntu 22.04+, Debian 12+), X11 or XWayland |
| Windows x64 | `Metis-0.9.5-beta-win64.zip` | Windows 10/11 x64 |

```bash
tar -xzf Metis-0.9.5-beta-linux-x64.tar.gz
cd Metis-0.9.5-beta-linux-x64
./metis
```

```powershell
Expand-Archive Metis-0.9.5-beta-win64.zip -DestinationPath .
cd Metis-0.9.5-beta-win64
.\Metis.exe
```

The binaries are unsigned. On Windows, SmartScreen shows *"Windows protected your PC"*: choose **More info → Run anyway**. macOS is not part of this release.

Each folder is complete on its own: the compiled binary, SDL3, the Hexemplio/Amplio2 sprites, the sound effects, and the DejaVu Sans font. `SHA256SUMS` sits next to the archives.

```bash
./metis --version                  # Metis 0.9.5-beta
./metis --selftest                 # libraries, assets, font, renderer, and one real 2-bot turn
./metis --save-dir ~/games/metis   # where saves and replays are written
```

`--selftest` prints `SELFTEST_OK version=… root=… sheets=… turn=… hash=…` and exits 0, which is how a packaged build proves its own install. It runs on SDL's dummy video/audio drivers, so it needs no display.

| What | Linux | Windows |
|---|---|---|
| Config (`client.json`, `setup.json`, `multiplayer.json`) | `$XDG_CONFIG_HOME/metis` or `~/.config/metis` | `%APPDATA%\Metis` |
| Saves and replays | `$XDG_DATA_HOME/metis/saves` or `~/.local/share/metis/saves` | `%APPDATA%\Metis\saves` |
| Crash log | `…/metis/logs/crash.log` | `%APPDATA%\Metis\logs\crash.log` |

If the game files are moved away from the executable, set `METIS_HOME` to the folder containing `assets/`. Source: <https://github.com/bg2bg7/metis>.

## Running from source

You need Bun and SDL3, SDL3_image, and SDL3_ttf installed on your system.

```bash
bun install
bun run client --seed 42 --bots 3                      # local quick-play
bun run server --port 7777 --players 2                 # multiplayer server
bun run client --connect ws://127.0.0.1:7777/ws --name Human
bun run client --replay saves/demo.metis-replay.json   # replay viewer
bun run sim --seed 42 --turns 50 --bots 4              # headless bot-only sim
bun run sim --benchmark --seeds 11,22,33,44 --turns 60          # StrategicAgent vs HeuristicAgent A/B
bun run sim --benchmark-leaders --seeds 11,22,33,44 --turns 60  # leader personality benchmark
bun run replay --file saves/demo.metis-replay.json     # check deterministic replay
bun run package                                       # build both v0.9.5-beta archives into dist/release
bun run screenshots                                   # regenerate docs/screenshots from the SDL3 client
bun run lint && bun run typecheck && bun test
```

## Layout

```
packages/
  shared/      hex math, seeded RNG, the hardcoded civ2civ3 ruleset
  engine/      deterministic simulation, order previews, fog projection
  protocol/    wire messages and transport abstraction
  server/      authoritative game room and WebSocket server
  bot/         StrategicAgent, HeuristicAgent, sim runner
  client-sdl/  native SDL3 client
assets/        Hexemplio/Amplio2 sprites and Freeciv sounds (GPLv2+)
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the package rules and [ROADMAP.md](ROADMAP.md) for milestones.

## License

Code is **AGPLv3** ([LICENSE](LICENSE)). Bundled Freeciv art and sound assets are **GPLv2+**, with credits in `assets/`.
