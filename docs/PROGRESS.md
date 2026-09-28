# Build progress tracker. Purpose: record which phases of the build order are complete.

See `docs/architecture/build-order.md` for the 15 phases.

## Status

Scaffold complete. All directories and stub files from AGENTS.md section 1 exist. **No
implementation directory in `core/` contains working code**: every `.gd` under `core/` is a
one-line comment header stub, and none has been started.

The four test entry points under `tests/` run headlessly and pass: `run_all.gd` plus the
three suites `run_smoke.gd`, `run_subsystem.gd`, `run_determinism.gd`. They assert scaffold
shape and doc invariants today, and the determinism harness exercises the AGENTS.md section 9
hashing method across three real engine instances on a scenario of its own. None of them tests
engine behaviour yet, because there is none.

No build-order phase is complete. Phases 1-15: all TODO.

| phase | deliverable | status |
|---|---|---|
| 1 | static map blob + layers + hash | TODO |
| 2 | `GameState` + `Action` + validate/apply (`MOVE_UNIT` only) | TODO |
| 3 | generational handles | TODO |
| 4 | `StateView` + `ActionApi` + trivial AI | TODO |
| 5 | command queue + canonical ordering + per-turn hash | TODO |
| 6 | binary serializer + lobby map exchange + reconnect | TODO |
| 7 | deterministic combat resolver | TODO |
| 8 | `TileContext` + capacity evaluator + invalidation | TODO |
| 9 | `logistics_cost` + load + load/cap UI overlay | TODO |
| 10 | soft-cap validate + move-cost term + attrition (5c) | TODO |
| 11 | `StackContext` + aid modifiers at pipeline step 2 | TODO |
| 12 | `REL_DELTAS` + map padding + `SENTINEL` | TODO |
| 13 | `TileSelector` + `PlacementRule` schema | TODO |
| 14 | `can_place_improvement` + `placement_failures` + lints | TODO |
| 15 | placement in validate + UI highlight + city founding distance | TODO |

Gate: do not proceed past phases 5 and 6 without green determinism tests (build-order.md).

## Notes

- Empty directories are carried in git by a `README.md` placeholder, not a `.gitkeep`:
  `view/ui/`, `view/input/`, `data/maps/`. `data/rulesets/provincia/` has real (scaffold)
  content: `ruleset.json` plus `AGENTS.md`.
- `data/rulesets/base/` is a stale empty directory left over from the layout comment that
  named it. Nothing references it; it should be removed with `rmdir` (it holds no tracked
  file, so it was never in git). AGENTS.md section 1 now reads `rulesets/provincia/`.
- The default ruleset directory is `data/rulesets/provincia/`, per AGENTS.md section 19.
- The ruleset JSON schema was previously unspecified. It lives in
  `docs/architecture/ruleset-json.md` (no monolith section number), and is the contract that
  `core/ruleset/loader.gd`, `core/ruleset/linter.gd` and the placement/logistics/modifier
  detail files must agree on.
- `ruleset.json`'s `entities` block is empty on purpose. See the note in
  `data/rulesets/provincia/AGENTS.md`.
- Detail files carry the monolith's section numbers as headings. Numbers with no matching
  section in AGENTS.md are resolved through the cross-reference table in AGENTS.md's reading
  protocol; `docs/architecture/ruleset-json.md` is the one detail file with no number.
- The determinism harness's scenario is private to `tests/determinism/run_determinism.gd` and
  must not leak into `core/`. When `core/sim` lands, replace its scenario with `GameState` and
  the turn pipeline, keeping the peer-spawning skeleton.
