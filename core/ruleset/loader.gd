# Ruleset JSON loader and load-time schema normalization. Builds the immutable Ruleset at startup.
#
# Two entry points, both static and both returning a result object rather than pushing errors
# into a global: `load_ruleset` for the manifest, `load_map` for a map blob. A caller that gets
# ok == false must not proceed; a partially built Ruleset is never returned.
#
# Design notes that are load-bearing:
#
# - JSON is read ONCE, at startup. Nothing in the simulation path parses text, and no string
#   from a ruleset survives load: cross-references are interned to integers here (see
#   `Ruleset`) and grids carry integers only.
#
# - The loader rejects unknown entity fields LOUDLY rather than ignoring them. A typo in a
#   ruleset is otherwise a silent behaviour change, which is exactly the class of bug that
#   costs a day of desync hunting later. `docs/architecture/ruleset-json.md` is the schema;
#   if a field is missing from this loader it must be added here and to that doc together.
#
# - Map loading EXPANDS a uniform map (`"terrain": "GRASS"`) into explicit cells. A test map
#   that is one terrain everywhere should read as one terrain everywhere, not as 400 copies.
#
# - Cells are indexed through the padded layout of AGENTS.md section 2, so a map's playable
#   area is width x height inside a (width + 2*pad) x (height + 2*pad) buffer whose margin is
#   `SENTINEL`. Neighbor iteration over the margin is then branch-free.

class_name RulesetLoader
extends RefCounted

const SENTINEL := -1

# Terrain id written into the padded margin. Not a ruleset id: it is the literal "matches no
# selector" value section 2 names, and it is what keeps the padded grid branch-free.
const MAP_KEYS: Array[String] = ["width", "height", "pad"]

# Fields the manifest may carry per category. Anything else is an error, not ignored.
const TERRAIN_FIELDS: Array[String] = ["is_water", "has_river"]
const UNIT_FIELDS: Array[String] = [
	"movement", "found_city", "logistics_cost", "roles",
]
const BUILDING_FIELDS: Array[String] = []

# The nation category. Note both fields are STRINGS or string arrays -- the format's first
# non-integer field kind. See `ruleset-json.md`, "String fields": the loader interns them at
# load, so what leaves this file is still integers plus an index-addressed string table.
const NATION_FIELDS: Array[String] = ["leader", "city_names"]

const DEFAULT_PAD := 4


# Result of a load attempt. `ok == false` means `ruleset` / `map` is unusable; `error` says
# why in one line. Errors are returned rather than pushed so tests can assert on them without
# the engine printing a stack trace per expected failure.
class LoadResult:
	var ok: bool = false
	var error: String = ""
	var ruleset: Ruleset = null
	var map: MapData = null


# A loaded map: its padded static layers, already expanded and interned.
class MapData:
	var width: int = 0
	var height: int = 0
	var pad: int = 0
	var padded_width: int = 0
	var padded_height: int = 0
	var terrain: PackedInt32Array = PackedInt32Array()

	# Flat cell index for a playable coordinate, in the padded layout (AGENTS.md section 2).
	func cell(x: int, y: int) -> int:
		return (y + pad) * padded_width + (x + pad)

	# Playable coordinates from a flat padded index. Returns Vector2i(-1, -1) outside.
	func coords(index: int) -> Vector2i:
		var x := index % padded_width - pad
		# Row-major unpacking: integer division is how a flat index becomes a row.
		@warning_ignore("integer_division")
		var y := index / padded_width - pad
		if x < 0 or x >= width or y < 0 or y >= height:
			return Vector2i(-1, -1)
		return Vector2i(x, y)

	func in_bounds(x: int, y: int) -> bool:
		return x >= 0 and x < width and y >= 0 and y < height

	func cell_count() -> int:
		return padded_width * padded_height


# Loads the ruleset manifest at `path`. Returns a LoadResult; on failure `ok` is false and
# nothing else is valid.
static func load_ruleset(path: String) -> LoadResult:
	var result := LoadResult.new()
	var text := FileAccess.get_file_as_string(path)
	if text == "":
		result.error = "ruleset manifest missing or unreadable: %s" % path
		return result
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		result.error = "ruleset manifest is not a JSON object: %s" % path
		return result
	var json: Dictionary = parsed

	for required: String in ["schema_version", "ruleset_version", "engine_min", "entities"]:
		if not json.has(required):
			result.error = "ruleset manifest missing required key `%s`" % required
			return result

	var ruleset := Ruleset.new()
	ruleset.schema_version = int(json["schema_version"])
	ruleset.ruleset_version = str(json["ruleset_version"])
	ruleset.engine_min = str(json["engine_min"])
	ruleset.min_city_distance = int(
		json.get("min_city_distance", Ruleset.DEFAULT_MIN_CITY_DISTANCE)
	)

	var entities: Variant = json["entities"]
	if not entities is Dictionary:
		result.error = "ruleset `entities` is not an object"
		return result

	# Pass 1: intern every category, so cross-category references could resolve in pass 2.
	# Iteration here is over the CATEGORY LIST, not the dictionary: AGENTS.md section 0 forbids
	# iterating a Dictionary in sim logic, and load is the one place it would be tempting.
	for category: String in _category_names():
		if not (entities as Dictionary).has(category):
			continue
		var declaration: Variant = (entities as Dictionary)[category]
		if not declaration is Dictionary:
			result.error = "ruleset category `%s` is not an object" % category
			return result
		var decl: Dictionary = declaration
		if not decl.has("base") or not decl.has("keys"):
			result.error = "ruleset category `%s` needs `base` and `keys`" % category
			return result
		var keys: Variant = decl["keys"]
		if not keys is Array:
			result.error = "ruleset category `%s` keys is not an array" % category
			return result
		var base := int(decl["base"])
		if _bases_overlap(base, (keys as Array).size(), ruleset.bases):
			result.error = "ruleset category `%s` id range overlaps another category" % category
			return result
		ruleset.bases[category] = base
		ruleset.keys_by_category[category] = keys
		# A declared category must have a top-level table of the same name.
		if not json.has(category):
			result.error = "ruleset category `%s` is declared but has no table" % category
			return result
		var table: Variant = json[category]
		if not table is Dictionary:
			result.error = "ruleset table `%s` is not an object" % category
			return result
		# Every declared key needs an entry, and every entry needs a declared key.
		for key: Variant in (keys as Array):
			if not (table as Dictionary).has(str(key)):
				result.error = "ruleset category `%s` lists key `%s` with no entry" % [category, key]
				return result
		# Sorted before iteration: the outcome here does not depend on order, but the error
		# message names the first offending key, and an unsorted walk would make that vary
		# between runs (AGENTS.md section 0).
		var present_keys: Array = (table as Dictionary).keys()
		present_keys.sort()
		for key: Variant in present_keys:
			if not (keys as Array).has(key):
				result.error = (
					"ruleset table `%s` has undeclared key `%s` (interning would change ids)"
					% [category, key]
				)
				return result

	ruleset._terrain_by_name = Ruleset._intern(
		ruleset.bases.get("terrain", Ruleset.BASE_TERRAIN),
		ruleset.keys_by_category.get("terrain", []),
	)
	ruleset._unit_by_name = Ruleset._intern(
		ruleset.bases.get("unit", Ruleset.BASE_UNIT),
		ruleset.keys_by_category.get("unit", []),
	)
	ruleset._building_by_name = Ruleset._intern(
		ruleset.bases.get("building", Ruleset.BASE_BUILDING),
		ruleset.keys_by_category.get("building", []),
	)
	ruleset._nation_by_name = Ruleset._intern(
		ruleset.bases.get("nation", Ruleset.BASE_NATION),
		ruleset.keys_by_category.get("nation", []),
	)

	# Pass 2: fill the integer-indexed tables. Field sets are closed: an unknown field is an
	# error, so a schema drift cannot hide.
	var terrain_keys: Array = ruleset.keys_by_category.get("terrain", [])
	var unit_keys: Array = ruleset.keys_by_category.get("unit", [])
	var building_keys: Array = ruleset.keys_by_category.get("building", [])
	var nation_keys: Array = ruleset.keys_by_category.get("nation", [])

	ruleset.terrain_count = terrain_keys.size()
	ruleset.terrain_is_water.resize(ruleset.terrain_count)
	ruleset.terrain_has_river.resize(ruleset.terrain_count)
	for i in ruleset.terrain_count:
		var name: String = str(terrain_keys[i])
		var entry: Dictionary = (json["terrain"] as Dictionary)[name]
		var bad := _unknown_field(entry, TERRAIN_FIELDS, "terrain", name)
		if bad != "":
			result.error = bad
			return result
		ruleset.terrain_is_water[i] = int(entry.get("is_water", Ruleset.DEFAULT_IS_WATER))
		ruleset.terrain_has_river[i] = int(entry.get("has_river", Ruleset.DEFAULT_HAS_RIVER))

	ruleset.unit_count = unit_keys.size()
	ruleset.unit_movement.resize(ruleset.unit_count)
	ruleset.unit_found_city.resize(ruleset.unit_count)
	ruleset.unit_logistics_cost.resize(ruleset.unit_count)
	ruleset.unit_roles.resize(ruleset.unit_count)
	for i in ruleset.unit_count:
		var name: String = str(unit_keys[i])
		var entry: Dictionary = (json["unit"] as Dictionary)[name]
		var bad := _unknown_field(entry, UNIT_FIELDS, "unit", name)
		if bad != "":
			result.error = bad
			return result
		ruleset.unit_movement[i] = int(entry.get("movement", Ruleset.DEFAULT_MOVEMENT))
		ruleset.unit_found_city[i] = int(entry.get("found_city", Ruleset.DEFAULT_FOUND_CITY))
		ruleset.unit_logistics_cost[i] = int(
			entry.get("logistics_cost", Ruleset.DEFAULT_LOGISTICS_COST)
		)
		ruleset.unit_roles[i] = int(entry.get("roles", Ruleset.DEFAULT_ROLES))

	ruleset.building_count = building_keys.size()
	for i in ruleset.building_count:
		var name: String = str(building_keys[i])
		var entry: Dictionary = (json["building"] as Dictionary)[name]
		var bad := _unknown_field(entry, BUILDING_FIELDS, "building", name)
		if bad != "":
			result.error = bad
			return result

	# Nations. The only category with string-valued fields, and the only place a string list is
	# interned: this block is what turns the manifest's display text into the two index-addressed
	# tables `Ruleset` exposes, so that nothing downstream handles a string by name.
	#
	# `offset` accumulates as we walk the keys in DECLARATION order, so nation i's names occupy
	# `[offset, offset + count)` in the flat `nation_city_names` array. Walking declaration order
	# (rather than the table's own key order) is what makes the offsets a pure function of the
	# manifest, which is required: they are the addressing scheme every later read depends on.
	ruleset.nation_count = nation_keys.size()
	ruleset.nation_leaders.resize(ruleset.nation_count)
	ruleset.nation_city_name_count.resize(ruleset.nation_count)
	ruleset.nation_city_name_offset.resize(ruleset.nation_count)
	var city_name_offset := 0
	for i in ruleset.nation_count:
		var name: String = str(nation_keys[i])
		var entry: Dictionary = (json["nation"] as Dictionary)[name]
		var bad := _unknown_field(entry, NATION_FIELDS, "nation", name)
		if bad != "":
			result.error = bad
			return result

		var leader: Variant = entry.get("leader", null)
		if not leader is String or str(leader).strip_edges() == "":
			result.error = "ruleset nation `%s` needs a non-empty `leader` string" % name
			return result
		ruleset.nation_leaders[i] = str(leader)

		var city_names: Variant = entry.get("city_names", null)
		if not city_names is Array:
			result.error = "ruleset nation `%s` needs a `city_names` array" % name
			return result
		var names: Array = city_names
		# An empty list is LEGAL and means "this nation can never name a city": the sim's rule
		# is "the Nth city takes names[N]", so with no names the Nth city simply has none and the
		# view draws nothing. Rejecting it here would forbid a nameless barbarian-style nation,
		# which is a legitimate thing for a ruleset to declare.
		ruleset.nation_city_name_count[i] = names.size()
		ruleset.nation_city_name_offset[i] = city_name_offset
		for j in names.size():
			var value: Variant = names[j]
			if not value is String or str(value).strip_edges() == "":
				result.error = (
					"ruleset nation `%s` city_names[%d] is not a non-empty string" % [name, j]
				)
				return result
			ruleset.nation_city_names.append(str(value))
		city_name_offset += names.size()

	# Load-time invariants live in the linter, so every entry point gets them.
	var lint := RulesetLinter.lint(ruleset)
	if lint != "":
		result.error = lint
		return result

	result.ruleset = ruleset
	result.ok = true
	return result


# Loads a map blob at `path` and interns its terrain to `ruleset`'s ids. The ruleset is
# required: a map stores terrain as a ruleset id, so it cannot be read without one.
static func load_map(path: String, ruleset: Ruleset) -> LoadResult:
	var result := LoadResult.new()
	var text := FileAccess.get_file_as_string(path)
	if text == "":
		result.error = "map missing or unreadable: %s" % path
		return result
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		result.error = "map is not a JSON object: %s" % path
		return result
	var json: Dictionary = parsed
	for key: String in MAP_KEYS:
		if not json.has(key):
			result.error = "map missing required key `%s`" % key
			return result

	var map := MapData.new()
	map.width = int(json["width"])
	map.height = int(json["height"])
	map.pad = int(json["pad"])
	if map.width <= 0 or map.height <= 0:
		result.error = "map dimensions must be positive"
		return result
	if map.pad < 0:
		result.error = "map pad must be non-negative"
		return result
	map.padded_width = map.width + 2 * map.pad
	map.padded_height = map.height + 2 * map.pad
	map.terrain.resize(map.cell_count())
	map.terrain.fill(SENTINEL)

	var terrain_field: Variant = json.get("terrain", null)
	if terrain_field == null:
		result.error = "map has no `terrain`"
		return result

	# Uniform map, expanded to explicit cells.
	if terrain_field is String:
		var terrain_id := ruleset.terrain_id(terrain_field)
		if terrain_id == Ruleset.NO_ENTITY:
			result.error = "map names unknown terrain `%s`" % terrain_field
			return result
		for y in map.height:
			for x in map.width:
				map.terrain[map.cell(x, y)] = terrain_id
		result.map = map
		result.ok = true
		return result

	# Explicit cell array, row-major, per-cell names or ids.
	if terrain_field is Array:
		var cells: Array = terrain_field
		if cells.size() != map.width * map.height:
			result.error = (
				"map terrain is %d cells, expected %d" % [cells.size(), map.width * map.height]
			)
			return result
		for i in cells.size():
			var value: Variant = cells[i]
			var terrain_id := Ruleset.NO_ENTITY
			if value is String:
				terrain_id = ruleset.terrain_id(value)
				if terrain_id == Ruleset.NO_ENTITY:
					result.error = "map names unknown terrain `%s`" % value
					return result
			elif value is float or value is int:
				terrain_id = int(value)
			else:
				result.error = "map cell %d is neither a terrain name nor an id" % i
				return result
			var x := i % map.width
			# Row-major unpacking of the cell array.
			@warning_ignore("integer_division")
			var y := i / map.width
			map.terrain[map.cell(x, y)] = terrain_id
		result.map = map
		result.ok = true
		return result

	result.error = "map `terrain` is neither a name nor a cell array"
	return result


# The three categories the engine knows how to read. A new category is a change here, to
# `Ruleset`, and to docs/architecture/ruleset-json.md, together.
static func _category_names() -> Array[String]:
	return ["terrain", "unit", "building", "nation"]


static func _bases_overlap(base: int, count: int, existing: Dictionary) -> bool:
	# Iterated over sorted keys, never the dictionary's own order.
	var taken: Array = existing.keys()
	taken.sort()
	for other: Variant in taken:
		var other_base: int = existing[other]
		var other_count: int = 1
		if other_base <= base and base < other_base + other_count:
			return true
		if base <= other_base and other_base < base + count:
			return true
	return false


static func _unknown_field(entry: Dictionary, allowed: Array[String], category: String, name: String) -> String:
	var present: Array = entry.keys()
	present.sort()
	for field: Variant in present:
		if not allowed.has(str(field)):
			return "ruleset %s `%s` has unknown field `%s`" % [category, name, field]
	return ""
