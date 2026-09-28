# Layer model — subsystem: sim (state layers, occupancy, handles)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 3. Layer model

Three tiers. This split is the architecture. Respect it.

| tier | example layers | serialized | networked |
|---|---|---|---|
| static | terrain, feature, resource, river_edges, elevation | yes, once | once at lobby |
| dynamic | owner, improvement, route, city_id, occupancy, visibility | yes | deltas only |
| derived | influence, threat, path_cost, logistics_capacity, logistics_load | NEVER | NEVER |

Static layers are immutable after map load. Hash them; assume equality.

### Dynamic layers

```gdscript
var terrain:          PackedInt32Array
var feature:          PackedInt32Array
var resource:         PackedInt32Array
var river_edges:      PackedByteArray   # 4-bit N/E/S/W mask, static tier
var owner:            PackedInt32Array  # player id, -1 unowned
var improvement:      PackedInt32Array  # improvement id, -1 none
var route:            PackedInt32Array  # road/rail id, -1 none
var city_id:          PackedInt32Array  # city handle, -1 none
var visible:          PackedInt64Array  # bit i = visible to player i
var explored:         PackedInt64Array  # bit i = ever seen by player i
```

`improvement` and `route` are separate layers. A tile may hold both.

### Occupancy: linked-list stack, not per-cell id

```gdscript
var cell_first_unit: PackedInt32Array   # head of stack, -1 empty
var unit_next:       PackedInt32Array   # next in stack, -1 end
```

Iterate: `var u := cell_first_unit[c]; while u != -1: ...; u = unit_next[u]`.

### Entity handles: generational

```gdscript
# handle = (generation << 16) | index
var alive:      PackedByteArray
var generation: PackedInt32Array
```

Stale handles resolve to dead. Never store object references in grids; store handles. Never
store resolved ruleset objects in entity structs; store ids.
