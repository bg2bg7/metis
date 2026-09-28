# Ruleset Resource holding immutable static data. Integer-id lookup tables for all ruleset entities.
#
# One Ruleset is built at load (see `loader.gd`), never mutated afterwards, and shared by every
# consumer. Nothing downstream of the loader may see a ruleset string id: cross-references are
# interned to integers at load, which is what keeps strings out of hot paths and off the wire
# (AGENTS.md, "Non-negotiables").
#
# The entity registry rule (docs/architecture/ruleset-json.md, "Entity registry") is what makes
# that interning stable: a category declares `base` and an ordered `keys` array, and keys[i]
# interns to base + i. Reordering `keys` therefore changes behaviour and is forbidden -- append
# only. The bases are spaced by 1000 so a category has room for sub-ids.

class_name Ruleset
extends Resource

# Entity-id bases, from docs/architecture/ruleset-json.md. A category absent from the manifest
# normalizes to an empty table (its ids simply never appear).
const BASE_TERRAIN := 0
const BASE_UNIT := 1000
const BASE_BUILDING := 2000

# Id used wherever the JSON has no entity: an unowned tile, an empty layer cell. Strictly less
# than every real id, so "no entity" can never collide with one.
const NO_ENTITY := -1

# Defaults for a field a manifest omits. Chosen so an absent field is inert rather than
# accidentally enabling behaviour: a unit that does not declare `found_city` cannot found.
const DEFAULT_MOVEMENT := 0
const DEFAULT_FOUND_CITY := 0
const DEFAULT_LOGISTICS_COST := 0
const DEFAULT_ROLES := 0
const DEFAULT_IS_WATER := 0
const DEFAULT_HAS_RIVER := 0

# Cross-cutting scalars, not tied to one category. Values are integers in the manifest too:
# the whole file is integer-valued, so nothing here can introduce a float into sim (AGENTS.md
# section 0). `min_city_distance` is in Manhattan cells and lives here rather than in core/ so
# the engine carries no ruleset numbers.
const DEFAULT_MIN_CITY_DISTANCE := 3

var schema_version: int = 0
var ruleset_version: String = ""
var engine_min: String = ""

# Category name -> base id. Present only for categories the manifest declares.
var bases: Dictionary = {}

# Category name -> Array[String], in declaration order. Kept for diagnostics and for the
# linter; it is NOT for reading during simulation.
var keys_by_category: Dictionary = {}

# --- terrain ---------------------------------------------------------------------

# Indexed by interned terrain id. Parallel arrays rather than an array of objects: the sim
# reads these per cell, and a flat int per property keeps that a single index.
var terrain_count: int = 0
var terrain_is_water: PackedInt32Array = PackedInt32Array()
var terrain_has_river: PackedInt32Array = PackedInt32Array()

# --- unit ------------------------------------------------------------------------

var unit_count: int = 0
var unit_movement: PackedInt32Array = PackedInt32Array()
var unit_found_city: PackedInt32Array = PackedInt32Array()
var unit_logistics_cost: PackedInt32Array = PackedInt32Array()
var unit_roles: PackedInt32Array = PackedInt32Array()

# --- building --------------------------------------------------------------------

var building_count: int = 0

# --- cross-cutting ---------------------------------------------------------------

var min_city_distance: int = DEFAULT_MIN_CITY_DISTANCE

# Interned lookup tables: string id -> integer id. Built once, read during load validation.
# Simulation reads the integer-indexed fields above instead -- these dictionaries are a load
# artifact and are never iterated by sim code (AGENTS.md section 0).
var _terrain_by_name: Dictionary = {}
var _unit_by_name: Dictionary = {}
var _building_by_name: Dictionary = {}


# Interns a category's declared keys. Ids are base + index, which is the identity of the
# ruleset: two manifests with the same keys in the same order produce the same ids.
static func _intern(base: int, keys: Array) -> Dictionary:
	var table := {}
	for i in keys.size():
		var key: String = str(keys[i])
		if table.has(key):
			# A duplicate key would give two names one id, so interning could not round-trip.
			push_error("ruleset: duplicate key `%s` in category at base %d" % [key, base])
			continue
		table[key] = base + i
	return table


# Id for a string key, or NO_ENTITY. Only the loader calls this in practice; consumers hold
# integers.
func terrain_id(name: String) -> int:
	return _terrain_by_name.get(name, NO_ENTITY)


func unit_id(name: String) -> int:
	return _unit_by_name.get(name, NO_ENTITY)


func building_id(name: String) -> int:
	return _building_by_name.get(name, NO_ENTITY)


# Local id (0..count-1) from a global interned id, or NO_ENTITY. The parallel arrays above are
# indexed by local id, so this is the step from "the id in a grid" to "the row for it".
func terrain_local(id: int) -> int:
	var local := id - BASE_TERRAIN
	return local if local >= 0 and local < terrain_count else NO_ENTITY


func unit_local(id: int) -> int:
	var local := id - BASE_UNIT
	return local if local >= 0 and local < unit_count else NO_ENTITY


func building_local(id: int) -> int:
	var local := id - BASE_BUILDING
	return local if local >= 0 and local < building_count else NO_ENTITY


func is_water(id: int) -> bool:
	var local := terrain_local(id)
	return local != NO_ENTITY and terrain_is_water[local] != 0


func unit_can_found_city(id: int) -> bool:
	var local := unit_local(id)
	return local != NO_ENTITY and unit_found_city[local] != 0
