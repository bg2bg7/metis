# Arete

A deterministic 4X strategy game engine: a turn-based game of exploration, expansion,
exploitation and extermination with **Civilization IV (Beyond the Sword)** ruleset semantics,
built from scratch in Godot 4 with GDScript.

Two things are being built here, and keeping them apart is the central idea of the project:

- **Arete** — the engine. The machinery: map, units, combat resolution, logistics, networks,
  saves. It knows *how* a 4X game works and nothing about *this* one.
- **Provincia** — the default ruleset. The content: which units exist, what they cost, which
  technologies unlock what, which improvements can be built where. It is pure data (JSON).

The test of whether that split is real: **Arete must load any conforming ruleset with zero
changes to engine code.** Nothing in the engine may mention a unit, tech, promotion or
building by name. A total conversion mod — a different tech tree, different units, a
different map — is a different folder of data, not a different build.

## Status: early scaffold, no gameplay yet

Be clear-eyed about this before reading further. As of now:

- Every simulation file under `core/` is a **one-line stub with no implementation.**
- The **view layer is empty** — there is nothing to look at and no way to play.
- There is **no ruleset content** yet; the default ruleset is an empty manifest.
- The build order has **15 phases, none of which is complete.**

What *does* work is the scaffolding, the documentation, and the test harnesses — including a
determinism harness that really does run three engine instances and compare their hashes.

If you are looking for a game to play, this is not it yet. If you are looking at how a
deterministic simulation is structured, this is the interesting part.

## The one rule everything else follows from

**The simulation is a pure function.** Give it the same starting state and the same sequence
of player actions, and it produces the same result — not "the same result in practice", but
**byte for byte identical**, on any machine, every time.

Almost every unusual decision in this codebase is downstream of that sentence:

- **No floating-point numbers in simulation code.** Different CPUs and compilers round floats
  differently, which is enough to split two machines apart over a few hundred turns.
  Fractions are integers at a fixed scale of 1/1000 (so "+10%" is stored as `100`).
- **No wall-clock time, no unseeded randomness.** A seeded number generator, consumed in a
  fixed order, is the only randomness available — and combat doesn't even use that.
- **All state change goes through one path.** Nothing mutates the game state directly. A
  player action is an `Action`, which is validated and then applied. No back doors.
- **Derived values are never saved.** If a number can be recomputed from other numbers, it is
  not written to disk and not sent over the network.
- **Iteration order is always pinned.** Anything whose order is undefined would let two
  machines walk the same data in different orders and drift apart.

Why so strict? Because the game is **deterministic lockstep multiplayer**: players exchange
only their *orders*, not their game state, and each machine simulates the whole world itself.
The bandwidth cost is tiny and the state stays private. The price is that any disagreement
between two machines — a single different integer — compounds and corrupts the game
permanently. So instead of trusting that the machines agree, every turn ends with a checksum
of the game state, and those checksums are compared. The moment they differ, the game knows
and can say exactly which turn and which value diverged.

## How a turn works

Each turn, in order:

1. **Upkeep** — economics, maintenance, growth.
2. **Orders** — every player submits their actions for the turn.
3. **Canonical ordering** — all orders from all players are sorted into one fixed sequence,
   so every machine processes them in exactly the same order.
4. **Resolution** — movement, combat, production.
5. **End of turn** — capacity recalculation, supply load, attrition for units left unsupplied,
   deaths, then technology, religion, barbarian pressure and events.
6. **Checksum** — hash the state, compare it with everyone else's.

Military units in the field are supplied through tiles that can only support so many of them.
Overload a region and your units there start attriting — the supply system, not just combat,
is what punishes overextension.

## How the code is organised

```
core/     the simulation — the rules engine. Never knows anything is being displayed.
view/     everything you look at and touch. Reads the simulation, never writes to it.
data/     rulesets and maps. Content, not code.
docs/     the design documents and the build progress tracker.
tests/    three test suites, all runnable headless.
```

The sim/view split is a hard boundary in one direction only: the view may read the
simulation as much as it likes, and the simulation must never so much as import anything from
the view. This is what makes the simulation testable without a screen and reusable behind a
network or an AI — and it's why `core/` can be checked for correctness by a script in a
terminal.

The project describes itself to AI coding agents through **`AGENTS.md`** in the project root,
with per-subsystem detail in `docs/architecture/`. If you are an engineer reading this to
understand the design, that is where the real documentation lives — start there.

## Running the tests

The three suites are headless; they need no window and print nothing when they pass.

```
godot --headless --script tests/smoke/run_smoke.gd              # fast shape/consistency checks
godot --headless --script tests/subsystem/run_subsystem.gd      # per-module checks
godot --headless --script tests/determinism/run_determinism.gd  # three-instance hash agreement
godot --headless --script tests/run_all.gd                      # all of the above
```

Exit code 0 means pass; anything else is a failure. `run_determinism.gd` is the interesting
one: it launches extra copies of the engine, has each simulate the same scenario, and fails if
their per-turn hashes are not identical.

## Where the project is going

The build order in `docs/architecture/build-order.md` runs from the map data structure, up
through game state and the action pipeline, then combat and supply, then placement rules, and
finally into the interface. `docs/PROGRESS.md` tracks what is actually done — today, almost
nothing.

The target is touch-first and gamepad-capable, on desktop and mobile, with AI opponents that
are themselves held to the determinism rules — an AI that ties a decision by iterating a
hash table in an unpredictable order is the single most common way deterministic games break.
