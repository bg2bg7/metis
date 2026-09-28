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
const BASE_NATION := 3000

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

# --- nation ----------------------------------------------------------------------
#
# A nation carries the two pieces of DISPLAY data a ruleset may hold as strings: a leader
# name and an ordered list of city names. This is the format's first non-integer field kind,
# and it is kept safe by the same rule as every other category -- the strings are interned
# once at load and NOTHING downstream addresses them by anything but an integer index.
#
# Storage is a flat pair of arrays with a per-nation OFFSET rather than an array of
# PackedStringArrays in a Dictionary. Two reasons:
#
#   1. Reading a name is `city_name_offset[local] + index` into one flat array -- a single
#      index expression, no nested lookup, and no container that a sim path could be tempted
#      to iterate (AGENTS.md section 0 forbids dictionary iteration in sim logic).
#   2. It mirrors how every other category here stores its data: parallel arrays addressed by
#      local id. A nation is a "row" like a terrain or a unit is.
#
# The offset trick works because city names are never removed: an empty nation (0 names) gets
# an offset equal to the running total, so its range is empty rather than aliasing the next
# nation's names. Sum of `city_name_count` equals `city_names.size()`.
var nation_count: int = 0
var nation_leaders: PackedStringArray = PackedStringArray()
var nation_city_name_count: PackedInt32Array = PackedInt32Array()
var nation_city_name_offset: PackedInt32Array = PackedInt32Array()
var nation_city_names: PackedStringArray = PackedStringArray()

# --- cross-cutting ---------------------------------------------------------------

var min_city_distance: int = DEFAULT_MIN_CITY_DISTANCE

# Interned lookup tables: string id -> integer id. Built once, read during load validation.
# Simulation reads the integer-indexed fields above instead -- these dictionaries are a load
# artifact and are never iterated by sim code (AGENTS.md section 0).
var _terrain_by_name: Dictionary = {}
var _unit_by_name: Dictionary = {}
var _building_by_name: Dictionary = {}
var _nation_by_name: Dictionary = {}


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


func nation_id(name: String) -> int:
	return _nation_by_name.get(name, NO_ENTITY)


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


func nation_local(id: int) -> int:
	var local := id - BASE_NATION
	return local if local >= 0 and local < nation_count else NO_ENTITY


func is_water(id: int) -> bool:
	var local := terrain_local(id)
	return local != NO_ENTITY and terrain_is_water[local] != 0


func unit_can_found_city(id: int) -> bool:
	var local := unit_local(id)
	return local != NO_ENTITY and unit_found_city[local] != 0


# --- nation reads (VIEW-FACING) -------------------------------------------------------------
#
# These are the ONLY functions in this class that return a String, and they exist for the
# view: the sim addresses a city's name by an integer index and never needs the text itself.
# `CityRules`/`TurnPipeline` must never call them -- a name reaching sim state would put a
# string in a hashed field, which AGENTS.md section 0 forbids outright.
#
# Both are total: an unknown nation or an out-of-range index returns "", so a caller renders
# nothing rather than crashing or inventing a placeholder.

# How many names a nation declares. Public so the sim's "Nth city takes names[N]" rule can be
# implemented as a bound check rather than by probing for an empty string.
func nation_city_name_count_of(nation_id_value: int) -> int:
	var local := nation_local(nation_id_value)
	if local == NO_ENTITY:
		return 0
	return nation_city_name_count[local]


# The display name for the `index`-th city of a nation. "" for an unknown nation or an index
# outside that nation's list.
func nation_city_name(nation_id_value: int, index: int) -> String:
	var local := nation_local(nation_id_value)
	if local == NO_ENTITY or index < 0 or index >= nation_city_name_count[local]:
		return ""
	return nation_city_names[nation_city_name_offset[local] + index]


# The display name of a nation's leader. "" for an unknown nation.
func nation_leader(nation_id_value: int) -> String:
	var local := nation_local(nation_id_value)
	if local == NO_ENTITY:
		return ""
	return nation_leaders[local]
