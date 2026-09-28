# Build progress tracker. Purpose: record which phases of the build order are complete.

See `docs/architecture/build-order.md` for the 15 phases.

## Status

**City founding works end to end.** The engine loads the Provincia ruleset and a map from
disk, creates a unit through the Action pipeline, moves it, founds a city with it, consumes the
settler (leaving a dead handle), and advances a turn — every state change through
`Action -> validate -> apply`. `tests/subsystem/run_city_founding.gd` asserts it; a green run
prints the founded city's handle, position and yields.

Four test entry points under `tests/` run headlessly and pass — `run_all.gd` plus five suites:
`run_smoke.gd` (scaffold shape and doc invariants), `run_subsystem.gd` (module contracts, plus
the implemented-set guard described below), `run_city_founding.gd` (the city-founding
scenario), and `run_determinism.gd`. The determinism harness now runs the **real** engine —
`GameState` + `TurnPipeline` over 64 turns in three separate OS processes — and compares
per-turn `Checkpoint.hash_state` values byte for byte.

| phase | deliverable | status |
|---|---|---|
| 1 | static map blob + layers + hash | **done** |
| 2 | `GameState` + `Action` + validate/apply (`MOVE_UNIT` only) | **done** (plus `FOUND_CITY`, `CREATE_UNIT`, `END_TURN`) |
| 3 | generational handles | **done** |
| 4 | `StateView` + `ActionApi` + trivial AI | TODO |
| 5 | command queue + canonical ordering + per-turn hash | **partial**: canonical ordering + per-turn hash done; command queue is not |
| 6 | binary serializer + lobby map exchange + reconnect | **partial**: `Action` binary form + map/ruleset/state hashes done; lobby exchange and reconnect are not |
| 7 | deterministic combat resolver | TODO |
| 8 | `TileContext` + capacity evaluator + invalidation | TODO |
| 9 | `logistics_cost` + load + load/cap UI overlay | TODO |
| 10 | soft-cap validate + move-cost term + attrition (5c) | TODO |
| 11 | `StackContext` + aid modifiers at pipeline step 2 | TODO |
| 12 | `REL_DELTAS` + map padding + `SENTINEL` | **partial**: padding + `SENTINEL` done in `GameState`; `REL_DELTAS` is not (the 8-way delta table lives in `core/sim/turn.gd`) |
| 13 | `TileSelector` + `PlacementRule` schema | TODO |
| 14 | `can_place_improvement` + `placement_failures` + lints | TODO |
| 15 | placement in validate + UI highlight + city founding distance | **partial**: founding distance is a one-line Manhattan check in `core/sim/city.gd`, labelled `TODO(phase 14)` for routing through `can_place_improvement`; no UI |

Gate: do not proceed past phases 5 and 6 without green determinism tests (build-order.md).
The determinism harness exercises the real engine and is green, so the gate is met for the
parts of 5 and 6 that exist.

### What is implemented

Nine scripts in `core/` carry real code: `core/util/fixedpoint.gd`, `core/ruleset/ruleset.gd`,
`core/ruleset/loader.gd`, `core/ruleset/linter.gd`, `core/sim/gamestate.gd`,
`core/sim/action.gd`, `core/sim/city.gd`, `core/sim/turn.gd`, `core/net/checkpoint.gd`.
Everything else under `core/` is still a one-line stub.

`core/combat/modifier.gd` is deliberately still a stub. The modifier algebra (AGENTS.md section
6) has no consumer until phases 7 and 11, and the city economy's numbers are placeholders rather
than `Modifier` rows — see the DUMMY banner in `core/sim/city.gd`. Building the evaluator now
would mean guessing at its contexts.

## Notes

- Empty directories are carried in git by a `README.md` placeholder, not a `.gitkeep`. As of the
  city-founding change only `view/ui/` and `view/input/` still need one; `data/maps/` now holds
  `test_map.json` and has no placeholder, and `view/world/` is still empty and still needs one.
- `data/rulesets/base/` is a stale empty directory left over from the layout comment that named
  it. Nothing references it; it should be removed with `rmdir` (it holds no tracked file, so it
  was never in git). AGENTS.md section 1 now reads `rulesets/provincia/`.
- The default ruleset directory is `data/rulesets/provincia/`, per AGENTS.md section 19.
- The ruleset JSON schema lives in `docs/architecture/ruleset-json.md`, and is the contract that
  `core/ruleset/loader.gd`, `core/ruleset/linter.gd` and the placement/logistics/modifier detail
  files must agree on.
- **`ruleset.json`'s `entities` block is no longer empty.** It declares `terrain` (base 0:
  `GRASS`), `unit` (base 1000: `SETTLER`, `WARRIOR`) and `building` (base 2000: empty, declared
  so the category exists with no members). The loader treats an unknown field as a load error,
  so the closed field sets in `loader.gd` and `ruleset-json.md` must be extended together.
- `min_city_distance` is a new top-level manifest key (3, Manhattan, matching Civ 4's two empty
  tiles between cities). It is read by `core/ruleset/ruleset.gd` and used by
  `core/sim/city.gd`.
- **The `IMPLEMENTED` list in `tests/subsystem/run_subsystem.gd` is now the guard on what is
  built.** That suite used to assert every `core/` script was a one-line stub; it now asserts
  each script is either listed in `IMPLEMENTED` or still exactly one line of comment. Adding code
  to a `core/` module therefore fails the suite until the list is updated in the same change,
  and removing code fails it too. This is the mechanism that keeps this file's "what is
  implemented" section honest.
- Detail files carry the monolith's section numbers as headings. Numbers with no matching
  section in AGENTS.md are resolved through the cross-reference table in AGENTS.md's reading
  protocol; `docs/architecture/ruleset-json.md` is the one detail file with no number.
- **The determinism harness now runs the real engine.** Its private scenario, PRNG and CRC32 are
  gone: the batch generator's PRNG stays local to the harness (the sim has no randomness yet),
  but state, pipeline and hashing all come from `core/`. The peer-spawning skeleton is unchanged,
  as the previous note here instructed.
- `AGENTS.md` section 2's fixed grid (W=64, H=48, PAD=4) is unchanged and is what the test map
  uses. Map dimensions are *not* parameters: `GameState.configure` takes them, but the test map
  matches the constants rather than varying them.
