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
    "improvement": { "base": 2000, "keys": ["FARM"] }
  },
  "terrain":     { "GRASS": { }, "PLAINS": { } },
  "unit":        { "WARRIOR": { } },
  "improvement": { "FARM": { } }
}
```

Required top-level keys: `schema_version`, `ruleset_version`, `engine_min`, `entities`.
Every other top-level key is a **table**: the string-id keys of one entity category, mapping
to an object of that entity's fields.

## Entity registry and integer interning

This is the rule that keeps strings out of the simulation (AGENTS.md, "Non-negotiables").

- Each category declares `base` and `keys`. The loader interns `keys[i]` to the integer
  `base + i`, and that assignment is part of the ruleset's identity: reordering `keys`
  changes integer ids and therefore changes behaviour. Append; never reorder or delete a key
  that shipped.
- Bases are spaced by 1000 (`terrain` 0, `unit` 1000, `improvement` 2000, …) to leave room
  for small relative sub-ids where a category needs them. A category's ids must not overlap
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

## Versioning

`schema_version` is bumped by a change to this format. `ruleset_version` is bumped by data
changes within a format. `core/persist/migrate.gd` gets one migrator per `schema_version`;
old saves are upgraded, never mutated in place (`net.md`, "Networking").

`core/net/checkpoint.gd` hashes the interned integer tables, not the JSON text, so whitespace,
key order and comments in a ruleset file cannot change the hash — but reordering an entity's
`keys` does, which is why that is forbidden above.