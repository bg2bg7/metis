# Logistics — subsystem: logistics (capacity, load, attrition, stack aid)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 7. Logistics

Per-tile capacity is derived, not stored authoritatively.

```
cap(c) = base + terrain(c) + feature(c) + improvement(c)
              + tech(owner) + civic(owner) + era(owner)
```

Expressed as `Modifier` rows evaluated against `TileContext`. Recompute on invalidation events
(owner change, tech change, civic change, improvement change), not every turn.

Unit type carries `logistics_cost: int` and `roles: int` (bitmask). Load = sum of cost over
stack. Non-military defaults to `0`.

```gdscript
class StackContext:
    var roles_present: int
    var role_counts: PackedInt32Array
    var unit_count: int
    var load: int
    var capacity: int
    var over_capacity: int
```

Soft cap only. `validate` allows entering an over-capacity tile. Penalties:
- `over_capacity > 0` contributes a negative modifier at pipeline step 2.
- Attrition at turn phase 5c: `loss = max(0, load - cap) * k`, integer.
- Collateral from siege scales with `over_capacity`.

Capacity changes mid-turn NEVER retroactively kill units. Attrition applies at 5c only.
This rule is load-bearing for determinism and balance; do not "fix" it.
