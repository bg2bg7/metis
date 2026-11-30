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
| Nations, Traits & Leaders | Metis Custom | **8 Traits / 12 Nations / 24 Leaders** |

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

**Status:** complete in `8a68abb` (2026-11-27). Not yet packaged as a release; `METIS_VERSION` remains `0.1.0-alpha`.

**Goal:** make `StrategicAgent` the strongest and most consistent opponent, and make regressions measurable.

- **War and tactics** — multi-front `WarPlan` with per-front task forces, deterministic assignment, objective selection, regroup/retreat under ZoC, stack-safe odds including walls and terrain, and clean Move+Attack/Bombard sequencing.
- **Naval and air** — coordinated invasions with repeat waves, one-to-one escorts, carriers and a fog-safe air-ops wing, with amphibious follow-up instead of one-way landings.
- **Economy** — near-complete wonder rush-buys, a dynamic upgrade reserve, carrier/aircraft valuation, deficit-driven production, city-role assignment and governor coherence.
- **Personalities and difficulty** — all in-game bots now run `StrategicBot` with their leader's personality; `HeuristicBot` is A/B-only. Difficulty presets were removed instead of retuned: one fair difficulty, with no AI production, research, starting-gold, unit or fog-of-war bonuses. Save and replay formats bumped to v2.
- **Measurement** — strict `bun run sim --benchmark --gate` (win rate, score ratio) and `--benchmark-leaders --gate` (leader score spread) gates, both with `--max-ms-per-turn` CPU budgets.

**Acceptance:** enforced by the benchmark gates above — `StrategicAgent` beats `HeuristicBot` on fixed seeds, leader personalities diverge measurably, per-turn CPU stays within budget, and no fog-of-war leaks.
