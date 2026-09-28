# Ruleset JSON schema — subsystem: ruleset (data format)

Pointer: law file is `res://AGENTS.md`. This file carries no monolith section number; it was
written to fill a gap. Section numbers used elsewhere are resolved through the
cross-reference table in `AGENTS.md`, "Reading protocol".

Domain: the JSON under `data/rulesets/<name>/`, loaded once and immutable at runtime
(`conventions.md`, "Serialization"). It is the single source of truth that
`core/ruleset/loader.gd`, `core/ruleset/linter.gd`, `placement.md`, `modifiers.md` and
`logistics.md` must agree on. If an implementation needs a field that is not here, add it
here first.

## Top-level shape

```json
{
  "schema_version": 1,
  "ruleset_version": "0.1.0",
  "engine_min": "4.7",
  "entities": {
    "terrain":     { "base": 0, "keys": ["GRASS", "PLAINS"] },
    "unit":        { "base": 1000, "keys": ["WARRIOR"] },
    "improvement": { "base": 2000, "keys": ["FARM"] },
    "nation":      { "base": 3000, "keys": ["TESTING"] }
  },
  "terrain":     { "GRASS": { }, "PLAINS": { } },
  "unit":        { "WARRIOR": { } },
  "improvement": { "FARM": { } },
  "nation":      { "TESTING": { "leader": "Kernel Panic", "city_names": ["Kernel", "Daemon"] } }
}
```

Required top-level keys: `schema_version`, `ruleset_version`, `engine_min`, `entities`.
Every other top-level key is a **table**: the string-id keys of one entity category, mapping
to an object of that entity's fields.

**Optional top-level scalars** are the exception: they are cross-cutting values with no entity
to hang off. Today there is one.

| key | meaning | default |
|---|---|---|
| `min_city_distance` | Minimum Manhattan distance between two cities, in cells. `3` means two empty tiles between cities on a shared row or column (the Civ 4 rule). | `3` |

A scalar's value must be an integer. `core/ruleset/linter.gd` rejects a `min_city_distance`
below 1, which would let a city collide with itself.

## Entity registry and integer interning

This is the rule that keeps strings out of the simulation (AGENTS.md, "Non-negotiables").

- Each category declares `base` and `keys`. The loader interns `keys[i]` to the integer
  `base + i`, and that assignment is part of the ruleset's identity: reordering `keys`
  changes integer ids and therefore changes behaviour. Append; never reorder or delete a key
  that shipped.
- Bases are spaced by 1000 (`terrain` 0, `unit` 1000, `building` 2000, `nation` 3000, …) to leave
  room for small relative sub-ids where a category needs them. A category's ids must not overlap
  another's.
- Absent category = empty table. A category listing a key with no corresponding entry in its
  top-level table is a load error.
- After load, nothing downstream may see a string: entity structs and grids carry integers
  and ruleset ids only (`layers.md`, "Layer model").

## Field conventions

- **Cross-references between entities are string ids in the JSON**, interned to integers by
  the loader. `<entity>_id` and `*_ids` fields are the interned form and do not appear in the
  JSON.
- **Percentages and multipliers are integers in fixed point, Q = 1000** (AGENTS.md,
  "Non-negotiables" and "Coordinate + indexing"). `+10%` is `100`. A `*_pct` / `*_mult` field
  is never a float, and usually not a raw number either: prefer expressing it as `Modifier`
  rows (below), so the algebra stays in one evaluator (`modifiers.md`).
- **Masks** (`*_mask`) are bitmasks over a category's interned ids; a layer or selector tests
  them with `bitops.gd`. They are the compact form used in hot paths.
- **`logistics_cost` is integer, and non-military entities default to `0`**
  (`logistics.md`, "Logistics").

## Entity fields, and why the set is closed

`core/ruleset/loader.gd` **rejects an unknown field** rather than ignoring it. A typo in a
ruleset would otherwise be a silent behaviour change — the class of bug that costs a day of
desync hunting — so the field sets below are the complete list of what a manifest may carry.
Adding a field means adding it here, to the loader's list, and to `Ruleset`'s integer-indexed
table in the same change.

| category | fields | notes |
|---|---|---|
| `terrain` | `is_water` (0/1), `has_river` (0/1) | |
| `unit` | `movement`, `found_city` (0/1), `logistics_cost`, `roles` | `movement` is in movement points, an integer |
| `building` | *(none yet)* | declared with no members today; the first real field arrives with the building system |
| `nation` | `leader` (string), `city_names` (array of strings) | the format's only non-integer fields; see "String fields" below |

Everything omitted takes the inert default `Ruleset` declares for it, which is why a unit that
does not say `found_city` cannot found one. An omitted field is always "this behavior is off",
never "this behavior is on by default". The two `nation` fields are the exception in that they
have no inert default: a nation that omits either is a **load error**, because a nation exists
precisely to carry them.

## String fields

`nation.leader` and `nation.city_names` are the first non-integer fields in this format, so the
rule that makes them safe is stated once here and applies to any future string field:

**A string is interned at load and addressed by an integer index from then on.** The loader reads
the strings once and builds index-addressed tables on `Ruleset`
(`nation_leaders`, `nation_city_names` with a per-nation `nation_city_name_offset`); nothing
downstream of the loader sees a string. The non-negotiable that strings never appear in hot paths
or on the wire therefore still holds, because a string never leaves load.

Consequences, all load-bearing:

- **Sim state stores an index, never text.** `GameState.city_name_index[i]` is an integer; the
  view resolves it through `Ruleset.nation_city_name(nation_id, index)` at draw time. Storing the
  text would put a string in a hashed field, which is forbidden outright.
- **The only string-returning functions on `Ruleset` are the nation accessors**
  (`nation_leader`, `nation_city_name`), and they are documented as view-facing. Sim code must
  not call them.
- **City names are an ordered list with no custom-name mechanism**, deliberately. The rule is
  "a player's Nth founded city takes `city_names[N]`", implemented as a monotonic per-player
  counter (`GameState.player_cities_founded`). This is append-only, needs no scan, and cannot
  desync on a dead-city edge case. A nation may legally declare an EMPTY list, which means its
  cities are simply unnamed; a player past the end of the list founds an unnamed city rather
  than wrapping.
- **A string field is never a cross-reference.** Entity references remain string ids that the
  loader interns to integers (below). `leader` and `city_names` are display data with no entity
  behind them, which is why they are read by index rather than resolved to an id.

## Modifier rows

Anywhere an entity contributes to a stat, it contributes `Modifier` rows, using the field
names of `modifiers.md` verbatim:

```json
{ "stat": "STRENGTH", "op": "ADD_PCT", "value": 250,
  "condition": "ALWAYS", "role": "ATTACK_ONLY", "target": "VS_UNITCLASS" }
```

- `stat`, `op`, `condition`, `role`, `target` are enum **names** in the JSON, interned to
  their integer constants at load (`0 = ALWAYS` for `condition`).
- `op` names come from the frozen set `ADD_FLAT, ADD_PCT, MUL_PCT, SET, MIN, MAX`. `MUL_PCT`
  is only for effects designed to compound; everything else is `ADD_PCT`, which is summed
  across all rows and applied exactly once.
- Rows are data. The order in which they are applied is not: it is the immutable seven-step
  order in `modifiers.md`. A ruleset cannot express a different order.
- No row may be unconditional on a stat that is normally conditional — for example a defender
  bonus with `condition: ALWAYS`. The linter rejects it; the rule exists to stop
  cross-context modifier leaks (`determinism.md`, "Known hazards").

## Placement rules

`improvement` and `building` entries carry a `rules` array of `PlacementRule` objects, using
the modes and the `TileSelector` fields of `placement.md` verbatim: `mode` (`EXCLUDE`,
`EXCLUDE_RADIUS`, `REQUIRE`, `REQUIRE_COUNT`, `REQUIRE_RADIUS`, `REQUIRE_OWNER`), `relations`
(a bitmask over the relation ids, or the names), `selector` (`terrain_mask`, `feature_mask`,
`resource_mask`, `improvement_mask`, `tag_mask`, `owner_mode`, `is_water`, `has_river`), and
`count`.

Masks and category names in a selector are interned at load, so they are written as string
arrays:

```json
{ "mode": "REQUIRE", "relations": ["R_ORTHO"],
  "selector": { "terrain_mask": ["FRESH_WATER"], "is_water": 0 }, "count": 1 }
```

Load-time invariants the linter enforces, from `placement.md`, "Invariants (enforced at load)":

- `EXCLUDE` is symmetrized silently (warn in the linter); `REQUIRE` is directional.
- A requirement cycle within one relation is a loud load error.
- `REQUIRE X` together with `EXCLUDE X` over overlapping selectors in one relation is
  unsatisfiable and is a lint error.
- Category tags (`FORT_CATEGORY`, …) are declared in the `tag` category and expand to their
  member improvements at load.
- A `R_RADIUS_2` / `R_FAT_CROSS` rule must fit inside `PAD` (AGENTS.md, "Coordinate +
  indexing"), or the padded grid will read `SENTINEL` cells as if they were real ones.

## Map blobs (`data/maps/*.json`)

Loaded by `RulesetLoader.load_map(path, ruleset)`. A map is JSON, but it is a **static-tier
blob** rather than data in the ruleset sense: it is hashed once at load and assumed equal across
peers (`layers.md`, the layer model), so it is exchanged at lobby time rather than referenced by
id.

| key | required | meaning |
|---|---|---|
| `width`, `height` | yes | Playable size in cells. Must match the fixed grid of the engine's coordinate conventions for a shipping map; `GameState.configure` accepts any size. |
| `pad` | yes | Margin in cells. `4`, matching `PAD`. |
| `terrain` | yes | Either a single terrain **name** (a uniform map, expanded to `width * height` cells) or an explicit `width * height` array of names or interned ids, row-major. |
| `name` | no | For diagnostics only. Never hashed. |
| `note` | no | For diagnostics only. Never hashed. |

`terrain` values are **string ids from the ruleset**, interned at load by the same rules that
apply to entity cross-references. A map therefore cannot be read without its ruleset, which is
why `load_map` takes one.

The loader allocates `(width + 2*pad) x (height + 2*pad)` cells and fills the margin with
`SENTINEL`, so neighbor iteration needs no bounds check. A 64x48 map is 4032 cells, 960 of them
margin. Cell index is `(y + pad) * padded_width + (x + pad)`.

Only `terrain` is populated from a map file today. `feature`, `resource`, `river_edges` and
`elevation` exist in `GameState` as empty layers; when a map may set them, they are added here
and to the loader together.

## Versioning

`schema_version` is bumped by a change to this format. `ruleset_version` is bumped by data
changes within a format. `core/persist/migrate.gd` gets one migrator per `schema_version`;
old saves are upgraded, never mutated in place (`net.md`, "Networking").

`core/net/checkpoint.gd` hashes the interned integer tables, not the JSON text, so whitespace,
key order and comments in a ruleset file cannot change the hash — but reordering an entity's
`keys` does, which is why that is forbidden above.