# Placement constraints — subsystem: placement (adjacency, improvements, city founding)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 8. Placement constraints

One pure predicate, all call sites.

```gdscript
func can_place_improvement(state, ruleset, owner: int, cell: int, improvement_id: int) -> int
func placement_failures(...) -> Array[int]
```

Callers: `validate(BUILD_IMPROVEMENT)`, UI highlight + tooltip, AI placement search, city
founding distance, wonder siting, resource rules. Never duplicate the logic.

### Relations

```gdscript
const R_SELF      := 0
const R_ORTHO     := 1
const R_DIAG      := 2
const R_ALL8      := 3
const R_RADIUS_2  := 4
const R_FAT_CROSS := 5
var REL_DELTAS: Array[PackedInt32Array]   # built at map load
```

Relation arg is a bitmask over relation ids; union semantics.

### Rule schema

```gdscript
class TileSelector:
    var terrain_mask: int
    var feature_mask: int
    var resource_mask: int
    var improvement_mask: int
    var tag_mask: int
    var owner_mode: int      # ANY / SELF / FOREIGN / UNOWNED
    var is_water: int        # -1 any, 0 land, 1 water
    var has_river: int       # -1 any, 0/1

class PlacementRule:
    var mode: int            # EXCLUDE, EXCLUDE_RADIUS, REQUIRE, REQUIRE_COUNT,
                             # REQUIRE_RADIUS, REQUIRE_OWNER
    var relations: int       # bitmask
    var selector: TileSelector
    var count: int
```

### Invariants (enforced at load)

- `EXCLUDE` is symmetric. Symmetrize silently; warn in linter.
- `REQUIRE` is directional and need not be symmetric.
- Requirement cycles within one relation = load error, fail loudly.
- `REQUIRE X` + `EXCLUDE X` with overlapping selectors in one relation = unsatisfiable, lint.
- Category tags (`FORT_CATEGORY`, etc.) expand to member improvements at load.

### Temporal semantics

Constraints are checked at placement time only. Later world changes grandfather existing
improvements. Never run a retroactive validity sweep. No cascading destruction.
