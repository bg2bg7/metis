# Modifier algebra — subsystem: combat (single evaluator, modifier rows, deterministic resolver)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 6. Modifier algebra (single evaluator, many contexts)

One evaluator. Contexts: `CombatContext`, `TileContext`, `StackContext`. Do not fork it.

```gdscript
class Modifier:
    var stat: int       # STRENGTH, FIRST_STRIKE, HEAL, COLLATERAL, MOVE, CAPACITY, ...
    var op: int         # ADD_FLAT, ADD_PCT, MUL_PCT, SET, MIN, MAX
    var value: int      # fixed-point
    var condition: int  # condition id, 0 = ALWAYS
    var role: int       # BOTH, ATTACK_ONLY, DEFENSE_ONLY
    var target: int     # SELF, VS_UNITCLASS, VS_UNITTYPE, VS_CITY, STACK, TILE
```

### Canonical order of operations — immutable

```
1. Base values (unit type, HP-scaled; integer)
2. Stack aid modifiers                <- logistics/combined arms
3. ADD_FLAT
4. ADD_PCT (sum ALL, apply ONCE; never compound)
5. MUL_PCT (sequential; only for effects designed to compound)
6. MIN / MAX clamps
7. Ratio + resolution (single floor)
```

Never reorder. Never compound additive percentages. Lint for unconditional modifiers on
normally-conditional stats, and for accidental multiplicative stacking.

### Deterministic combat

```
D = floor( Sa * K / (Sa + Sd) )
```
All integer. `Sa`, `Sd` resolved before this step. No rolls anywhere.
