# Determinism and hazards — subsystem: cross-cutting (hashing, desync, PRNG)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 9. Determinism contract

- Checkpoint: CRC32 over dynamic layers, every turn boundary. Compare across peers.
- On mismatch: dump the turn, the action batch, and the divergent field. Fail the test.
- AI must tie-break deterministically (lowest flat cell index or documented priority order).
  This is the most common desync source in placement and target selection.
- RNG, if used: PCG or xoshiro, one stream per subsystem, seeded from the command stream,
  consumed in fixed order. Combat does not use RNG.

## 17. Known hazards

- **Capacity oscillation**: civic swap or capture changes cap mid-turn. Rule: attrition at 5c
  only. Never retroactive. Do not "fix".
- **Aid/promotion compounding**: both feed ADD_PCT, summed once. Lint for accidental MUL_PCT.
- **Retroactive placement sweeps**: forbidden. Grandfathering only.
- **Dictionary iteration**: silent desync. Second most common cause after floats.
- **AI tie-breaks**: non-deterministic target selection desyncs. Lowest index wins.
- **Godot 3 APIs**: `KinematicBody`, `yield`, `export var` do not exist in Godot 4.
  Use `CharacterBody*`, `await`, `@export`.
- **Cross-context modifier leaks**: a terrain condition applying in a combat context.
  Require explicit conditions; lint unconditional modifiers on conditional stats.
