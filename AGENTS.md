# AGENTS.md

Project: from-scratch deterministic 4X/TBS engine, Civ 4 (BtS) ruleset semantics.
Engine: Godot 4.x, GDScript, typed. Target: touch-first, gamepad-capable, desktop+mobile.
Authority: this file is normative. `GDLLM.md`, if present, overrides. Do not restate this
file's contents back to the user; act on them.

## 0. Non-negotiables

- NO floats in simulation code. Ever. Fixed-point integer only, scale Q = 1000 (`+10%` = `100`).
- ALL authoritative state mutation flows through `Action` -> `validate` -> `apply`. No back doors.
- Simulation is a pure function. `signals` exist only in the view layer. Sim never emits signals.
- Integer-only IDs for all ruleset entities. Strings never appear in hot paths or on the wire.
- Determinism is load-bearing. If a change could make two machines diverge, stop and flag it.
- Never iterate a `Dictionary` in sim logic. Iterate `PackedInt32Array` or explicitly sorted keys.
- Never call `randf`/`randi`/system time in sim logic. Use the seeded PRNG stream only, if at all.
- Never serialize derived state. If a value can be recomputed, do not save or transmit it.

## 1. Repo layout

```
res://
  addons/gdllm-godot-agentic-harness/   # agent tooling, do not edit
  addons/markdown_label/                # optional, do not edit
  core/
    ruleset/        # static data: loaders, schema, validation, linter
    sim/            # authoritative state + Action pipeline + turn phases
    combat/         # deterministic resolver + modifier algebra
    logistics/      # capacity, load, attrition, stack aid
    placement/      # adjacency constraint engine
    ai/             # PlayerController implementations + StateView
    net/            # command broadcast, serialization, checkpoint hashing
    persist/        # save/load, schema migrators, replays
    util/           # fixed-point, PRNG, bit ops, packing helpers
  view/             # scenes, UI, input routing, rendering. Reads sim, never writes.
  view/ui/          # HUD, panels, overlays
  view/input/       # touch, gamepad and mouse routing
  data/
    rulesets/base/  # JSON rulesets
    maps/           # pre-made symmetrical maps
  tests/
    run_all.gd      # test entry point
    smoke/          # cheap load-and-tick checks
    subsystem/      # per-module unit assertions
    determinism/    # two-instance determinism harness
  docs/
    PROGRESS.md     # build progress tracker
    architecture/   # per-subsystem detail files (see Reading protocol)
  AGENTS.md
```

`core/` must not import from `view/`. `view/` may read `core/` freely.
Scaffold files carry a one-line header only; no implementation exists yet.

## 2. Coordinate + indexing

```gdscript
const W := 64
const H := 48
const PAD := 4                       # max radius used by any placement rule
const PADDED_W := W + 2 * PAD
const PADDED_H := H + 2 * PAD
const SENTINEL := -1                 # terrain id that matches no selector

static func cell(x: int, y: int) -> int:
    return (y + PAD) * PADDED_W + (x + PAD)
```

Square grid, 8-directional (Civ 4). Pad all map layers with `SENTINEL` so neighbor iteration
in placement/combat/pathfinding is branch-free. Precompute neighbor deltas once at map load;
never recompute per query.

## 4. Action pipeline

All state change is an `Action`.

```gdscript
class Action:
    var type: int
    var actor: int          # player id
    var params: Dictionary  # primitives + handles only
    var seq: int            # assigned by command queue

func validate(state: GameState, a: Action) -> int   # OK or failure code
func apply(state: GameState, a: Action) -> void     # deterministic, pure re: inputs
func serialize(a: Action) -> PackedByteArray
func deserialize(b: PackedByteArray) -> Action
```

## 5. Turn pipeline

```
1. Upkeep (economics, maintenance, growth)
2. Player input phase -> collect Actions
3. Canonical ordering (host sorts by actor, then seq; deterministic)
4. Resolve orders (movement, combat, city production)
5. End of turn:
   5a. Recompute capacity-invalidated derived fields
   5b. Compute per-tile logistics load
   5c. Apply attrition (load - cap), ordered by handle
   5d. Resolve deaths (ordered by handle)
   5e. Tech, religion spread, barbarian pressure, events
6. Checkpoint hash; compare across peers
```

## 6. Modifier algebra

```
1. Base values (unit type, HP-scaled; integer)
2. Stack aid modifiers                <- logistics/combined arms
3. ADD_FLAT
4. ADD_PCT (sum ALL, apply ONCE; never compound)
5. MUL_PCT (sequential; only for effects designed to compound)
6. MIN / MAX clamps
7. Ratio + resolution (single floor)
```

```
D = floor( Sa * K / (Sa + Sd) )
```

## 9. Determinism contract

- Checkpoint: CRC32 over dynamic layers, every turn boundary. Compare across peers.
- On mismatch: dump the turn, the action batch, and the divergent field. Fail the test.
- AI must tie-break deterministically (lowest flat cell index or documented priority order).
  This is the most common desync source in placement and target selection.
- RNG, if used: PCG or xoshiro, one stream per subsystem, seeded from the command stream,
  consumed in fixed order. Combat does not use RNG.

## 14. Working protocol

### Before changing anything
1. Read this file fully. Check `data/rulesets/base/` for current schema.
2. Run `tests/` headless. Establish a green baseline.
3. State the plan in one sentence before editing. If it spans multiple subsystems, split it.

### While working
- One concern per change. Do not mix a refactor with a feature.
- Add or update a test with every behavioral change. Determinism tests are mandatory for sim.
- If a rule in this file blocks a change, say so and stop. Do not quietly deviate.
- If you touch a pipeline phase or the modifier order, update this file in the same change.

### Definition of done
- Tests pass, including the two-instance determinism harness.
- No floats, no dictionary iteration, no unordered containers in `core/sim/`.
- No derived state added to save or network.
- `AGENTS.md` updated if a normative rule changed.

## Reading protocol

This file is law. Detail lives in docs/architecture/. Before working in a
subsystem, read exactly one detail file:

```
layers, sim, turn, action    -> docs/architecture/layers.md
combat, modifier, promotion  -> docs/architecture/modifiers.md
logistics, capacity, load,
attrition, stack aid         -> docs/architecture/logistics.md
placement, improvement,
city founding, adjacency     -> docs/architecture/placement.md
determinism, hashing,
desync, PRNG                 -> docs/architecture/determinism.md
serialization, save, load,
naming, lint, Godot API      -> docs/architecture/conventions.md
phase planning, what is next -> docs/architecture/build-order.md
parallel agents, ownership,
handoff                      -> docs/architecture/coordination.md
```

Do not read detail files outside the active subsystem. Do not read
docs/architecture/ proactively.

## Testing protocol

Run tests with passing output suppressed. The exit code is the signal.

```
tests/smoke/run_smoke.gd          every change
tests/subsystem/run_subsystem.gd  every change
tests/determinism/run_determinism.gd  before commit, or on any change
                                      to core/sim, core/net, core/persist
```

Report only the exit code on success. On failure, report only the first
failing assertion and its file:line. Do not read passing test output.
Do not run the determinism harness in a loop. The human runs it and reports
the result.

## 15. Agent coordination

### Contracts before code
- Interfaces in section 4 (Action), 6 (Modifier), 7 (StackContext), 8 (PlacementRule) are
  frozen contracts. Do not change a contract to fit an implementation. Change the contract
  deliberately, and update this file, and notify the other agents.
- If you need a new field on a frozen contract, propose it; do not add it unilaterally.

### Ordering
- Work in dependency order: `util` -> `ruleset` -> `sim` -> consumers (`combat`, `logistics`,
  `placement`, `ai`) -> `net`/`persist` -> `view`.
- Do not start a dependent subsystem until its dependency is committed and tested.
- Determinism harness must be green before any dependent work merges.

### Escalation
Stop and ask when: the change would alter determinism, the modifier order, the network
protocol, the save schema, or a non-negotiable in section 0. These are expensive to reverse.

### Communication shape
- Be terse and concrete. Cite file paths, line ranges, function names. No pleasantries.
- Report failures with the exact command and output, not a paraphrase.
- When blocked, state the blocker, what you tried, and the minimal decision needed.

## 19. Naming
Engine: Arete. Default ruleset: Provincia (data/rulesets/provincia/).
Engine code must not reference ruleset entity names (units, techs, promotions,
buildings). Rulesets are data; the engine is the machinery that interprets them.
Test: Arete must load any conforming ruleset with zero core/ changes.
