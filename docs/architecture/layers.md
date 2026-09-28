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
var city_id:         PackedInt32Array  # city handle, -1 none
var visible:         PackedInt64Array  # bit i = secrets of player i are revealed at this cell
```

`improvement` and `route` are separate layers. A tile may hold both.

**`visible` does NOT mean "this tile is hidden" — there is no fog of war.** The whole map,
every unit position and every city is public information to every player at all times (see
`view.md`, "Information model"). `visible` marks whether a player has a unit close enough to
learn a tile's SECRETS — a city's production queue, a unit's promotions, research in progress.
A zero bit never suppresses terrain, units or cities.

`explored` was the vestigial companion of `visible`, and it has been **REMOVED** — see `view.md`
and `PROGRESS.md`. Under the no-fog-of-war rule nothing is ever unexplored, so the layer could
never hold a meaningful value. It is gone from `GameState`, from the checkpoint hash in
`core/net/checkpoint.gd`, and from the dynamic tier above. The removal was safe because no save
artifact exists at this stage: `core/persist/save.gd` is a stub, so there was no serialized layer
to migrate and no recorded checkpoint hash to invalidate, and no `schema_version` bump was needed.
`view.md`'s "Consequences for the code" has the longer account.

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
