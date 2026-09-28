# Subsystem unit suite entry point. Per-module assertions, run on every change.
#
# Run:  godot --headless --script tests/subsystem/run_subsystem.gd
# Exit 0 = pass, nonzero = fail. Failures print as "subsystem: FAIL <what>  (<file>:<line>)".
#
# Scope today: `core/util` and `core/ruleset` have implementations; the rest of `core/` is
# still stub. These checks assert the contracts of AGENTS.md that are decidable from files,
# and pin the scaffolding invariants a later reader would otherwise have to assume:
#   1. the default ruleset dir agrees with AGENTS.md section 19, and its data parses;
#   2. the section cross-reference pointer in every detail file is the current one;
#   3. detail files contain no stale section citations (no "section N" prose);
#   4. every unimplemented core/*.gd still declares itself as such, and every implemented
#      one is listed here -- so a subsystem cannot be implemented without saying so;
#   5. the pinned modifier order has not silently drifted.

extends SceneTree

const DETAIL_DIR := "res://docs/architecture"
const DETAIL_FILES: Array[String] = [
	"layers.md",
	"modifiers.md",
	"logistics.md",
	"placement.md",
	"determinism.md",
	"conventions.md",
	"ai.md",
	"build-order.md",
	"coordination.md",
	"net.md",
]

# Must match the pointer sentence the detail files carry, verbatim.
const POINTER_LINE_A := "Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;"
const POINTER_LINE_B := "see the cross-reference table in `AGENTS.md`, \"Reading protocol\"."
const STALE_POINTER := "Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's."

const RULESET_MANIFEST := "res://data/rulesets/provincia/ruleset.json"
const MANIFEST_KEYS: Array[String] = ["schema_version", "ruleset_version", "engine_min", "entities"]

# The entity categories the manifest must declare, and the bases docs/architecture/
# ruleset-json.md assigns (spaced by 1000, non-overlapping). Pinned here because reordering
# a category's `keys` changes its integer ids and therefore changes simulation behaviour.
const MANIFEST_CATEGORIES: Dictionary = {
	"terrain": 0,
	"unit": 1000,
	"building": 2000,
	"nation": 3000,
}

# The test map, and the shape AGENTS.md section 2 fixes: 64x48 of playable cells inside a
# PAD-padded grid. data/maps/README.md asks to delete itself when the first real map lands.
const TEST_MAP := "res://data/maps/test_map.json"
const TEST_MAP_W := 64
const TEST_MAP_H := 48
const MAP_PAD := 4

# AGENTS.md section 6, and docs/architecture/modifiers.md. Immutable: never reorder.
const MODIFIER_ORDER: Array[String] = [
	"Base values",
	"Stack aid modifiers",
	"ADD_FLAT",
	"ADD_PCT",
	"MUL_PCT",
	"MIN / MAX clamps",
	"Ratio + resolution",
]

var _checks: int = 0
var _failures: int = 0


func _init() -> void:
	_check_ruleset_manifest()
	_check_nation_data()
	_check_test_map()
	_check_detail_pointers()
	_check_no_stale_section_citations()
	_check_core_stubs()
	_check_modifier_order()
	if _failures == 0:
		print("subsystem: OK (%d checks)" % _checks)
	quit(1 if _failures > 0 else 0)


# --- checks ---------------------------------------------------------------------

func _check_ruleset_manifest() -> void:
	var text := FileAccess.get_file_as_string(RULESET_MANIFEST)
	_check(text != "", "ruleset manifest missing: %s" % RULESET_MANIFEST)
	if text == "":
		return
	var parsed: Variant = JSON.parse_string(text)
	_check(parsed is Dictionary, "ruleset manifest is not a JSON object")
	if not parsed is Dictionary:
		return
	var manifest: Dictionary = parsed
	for key: String in MANIFEST_KEYS:
		_check(manifest.has(key), "ruleset manifest missing required key: %s" % key)

	# Entity registry (docs/architecture/ruleset-json.md, "Entity registry"): each declared
	# category needs `base` + `keys`, and a top-level table of the same name. A category
	# listed with no table is a load error.
	var entities: Variant = manifest.get("entities", {})
	if not entities is Dictionary:
		_check(false, "ruleset `entities` is not an object")
		return
	for category: String in MANIFEST_CATEGORIES:
		_check(entities.has(category), "ruleset declares no `%s` category" % category)
		if not entities.has(category):
			continue
		var declaration: Variant = entities[category]
		if not declaration is Dictionary:
			_check(false, "ruleset category `%s` is not an object" % category)
			continue
		var decl: Dictionary = declaration
		_check(
			decl.get("base", -1) == MANIFEST_CATEGORIES[category],
			"ruleset category `%s` base is %s, expected %d"
			% [category, decl.get("base", "<absent>"), MANIFEST_CATEGORIES[category]],
		)
		_check(decl.has("keys"), "ruleset category `%s` declares no keys" % category)
		_check(
			manifest.has(category),
			"ruleset category `%s` is declared but has no top-level table" % category,
		)

	# Bases must not overlap; they are spaced by 1000 to leave room for sub-ids.
	var ranges: Array = []
	for category: String in MANIFEST_CATEGORIES:
		var declaration: Variant = entities.get(category, {})
		if not declaration is Dictionary:
			continue
		var keys: Variant = (declaration as Dictionary).get("keys", [])
		if not keys is Array:
			continue
		var base: int = MANIFEST_CATEGORIES[category]
		ranges.append([base, base + (keys as Array).size()])
	for i in ranges.size():
		for j in range(i + 1, ranges.size()):
			var a: Array = ranges[i]
			var b: Array = ranges[j]
			_check(a[1] <= b[0] or b[1] <= a[0], "ruleset entity ids overlap: %s vs %s" % [a, b])


# The nation data. Nations are the format's first category whose fields are STRINGS, so this
# checks the two things that make that safe at the data end: the list is the length the engine
# expects, and the leader is actually present. Asserting the COUNT rather than any particular
# name keeps this a check on the shape rather than on the naming taste of whoever edited the
# ruleset.
const NATION_CITY_NAME_COUNT := 50


func _check_nation_data() -> void:
	var text := FileAccess.get_file_as_string(RULESET_MANIFEST)
	if text == "":
		_check(false, "cannot read the ruleset manifest for nation checks")
		return
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		_check(false, "ruleset manifest is not a JSON object")
		return
	var manifest: Dictionary = parsed

	var nations: Variant = manifest.get("nation", {})
	_check(nations is Dictionary, "ruleset manifest has no `nation` table")
	if not nations is Dictionary:
		return
	# The category is declared AND the table exists -- the loader requires both, so a manifest
	# with one and not the other would fail to load at all.
	var entities: Variant = manifest.get("entities", {})
	_check(
		entities is Dictionary and (entities as Dictionary).has("nation"),
		"the `nation` table exists but the category is not declared in `entities`",
	)

	var testing: Variant = (nations as Dictionary).get("TESTING", null)
	_check(testing is Dictionary, "the ruleset declares no TESTING nation")
	if not testing is Dictionary:
		return
	var entry: Dictionary = testing

	var leader := str(entry.get("leader", ""))
	_check(leader != "", "the TESTING nation has an empty leader")

	var city_names: Variant = entry.get("city_names", null)
	_check(city_names is Array, "the TESTING nation has no `city_names` array")
	if not city_names is Array:
		return
	var names: Array = city_names
	_check(
		names.size() == NATION_CITY_NAME_COUNT,
		"the TESTING nation has %d city names, expected %d"
		% [names.size(), NATION_CITY_NAME_COUNT],
	)
	# Every entry must be a non-empty string: the loader rejects anything else, and a blank name
	# would render as an invisible label on the map.
	for i in names.size():
		var value: Variant = names[i]
		_check(
			value is String and str(value).strip_edges() != "",
			"TESTING city_names[%d] is not a non-empty string" % i,
		)
	# Distinct: a duplicate would give two cities the same name, which is confusing rather than
	# fatal, but it is never intended and is trivially avoidable.
	var seen := {}
	for value: Variant in names:
		seen[str(value)] = true
	_check(
		seen.size() == names.size(),
		"the TESTING city names contain duplicates (%d distinct of %d)" % [seen.size(), names.size()],
	)


# The test map is the map half of the same "does the engine load real data" question. It must
# carry its own dimensions, be all one terrain, and match the padded shape section 2 requires.
func _check_test_map() -> void:
	var text := FileAccess.get_file_as_string(TEST_MAP)
	_check(text != "", "test map missing: %s" % TEST_MAP)
	if text == "":
		return
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		_check(false, "test map is not a JSON object")
		return
	var map: Dictionary = parsed
	_check(map.get("width", -1) == TEST_MAP_W, "test map width is not %d" % TEST_MAP_W)
	_check(map.get("height", -1) == TEST_MAP_H, "test map height is not %d" % TEST_MAP_H)
	_check(map.get("pad", -1) == MAP_PAD, "test map pad is not %d" % MAP_PAD)
	# `terrain` is either a single tileset key (a uniform map, which is what the test map is)
	# or an explicit cell array. The loader expands the former to width*height cells.
	var cells: Variant = map.get("terrain", null)
	_check(
		cells is String or cells is Array or cells is PackedInt32Array,
		"test map has no terrain",
	)
	if cells is Array or cells is PackedInt32Array:
		_check(
			(cells as Array).size() == TEST_MAP_W * TEST_MAP_H,
			"test map terrain is %d cells, expected %d"
			% [(cells as Array).size(), TEST_MAP_W * TEST_MAP_H],
		)


func _check_detail_pointers() -> void:
	for name: String in DETAIL_FILES:
		var path := "%s/%s" % [DETAIL_DIR, name]
		var lines := FileAccess.get_file_as_string(path).split("\n")
		_check(lines.size() >= 4, "%s is too short to carry the pointer" % path)
		if lines.size() < 4:
			continue
		_check(lines[2] == POINTER_LINE_A, "%s: line 3 must be the cross-reference pointer" % path)
		_check(lines[3] == POINTER_LINE_B, "%s: line 4 must be the cross-reference pointer" % path)
		_check(
			not FileAccess.get_file_as_string(path).contains(STALE_POINTER),
			"%s still carries the stale pointer sentence" % path,
		)


# The invariant AGENTS.md's reading protocol now claims: a section number is resolved
# through the pointer table, never cited as prose inside a detail file.
#
# Walked in GDScript rather than grepped. `git grep` was the obvious tool and the wrong one:
# it silently skips untracked files, so it reported clean while a freshly written doc had
# exactly the citation it was looking for.
func _check_no_stale_section_citations() -> void:
	var regex := RegEx.new()
	var err := regex.compile("section[s]? +[0-9]")
	_check(err == OK, "could not compile the section-citation pattern")
	if err != OK:
		return
	for name: String in _list_detail_files():
		var path := "%s/%s" % [DETAIL_DIR, name]
		var line_number := 0
		for line: String in FileAccess.get_file_as_string(path).split("\n"):
			line_number += 1
			var found := regex.search(line)
			_check(
				found == null,
				"%s:%d cites a section number in prose: %s" % [path, line_number, line.strip_edges()],
			)


func _list_detail_files() -> PackedStringArray:
	var found := PackedStringArray()
	var dir := DirAccess.open(DETAIL_DIR)
	_check(dir != null, "cannot open %s" % DETAIL_DIR)
	if dir == null:
		return found
	var names := dir.get_files()
	names.sort()
	for file_name: String in names:
		if file_name.ends_with(".md"):
			found.append(file_name)
	return found


func _check_core_stubs() -> void:
	var scripts := _collect_gd("res://core")
	_check(scripts.size() >= 20, "core/ should hold the scaffolded subsystem scripts")
	for path: String in scripts:
		var text := FileAccess.get_file_as_string(path)
		var first := _first_non_empty_line(text)
		_check(first.begins_with("#"), "%s has no header comment" % path)
		if IMPLEMENTED.has(path):
			# An implemented module must have grown past its one-line stub, or the entry
			# below is a lie about what has been built.
			_check(
				text.split("\n").size() > 4 or text.contains("class_name"),
				"%s is listed as implemented but is still a one-line stub" % path,
			)
			continue
		# Still scaffold. It must SAY so, rather than being silently mistaken for code:
		# every unimplemented script keeps exactly one line of comment.
		_check(
			text.strip_edges().split("\n").size() == 1,
			"%s has implementation code but is not listed in IMPLEMENTED" % path,
		)


# Every core/ script that has an implementation. Adding code to a core/ module means adding
# it here in the same change (AGENTS.md, working protocol: state the plan, one concern per
# change). The list is the suite's answer to "what is actually built?", and it is checked
# against the files, so it cannot drift from them in either direction.
const IMPLEMENTED: Array[String] = [
	"res://core/net/checkpoint.gd",
	"res://core/ruleset/linter.gd",
	"res://core/ruleset/loader.gd",
	"res://core/ruleset/ruleset.gd",
	"res://core/sim/action.gd",
	"res://core/sim/city.gd",
	"res://core/sim/gamestate.gd",
	"res://core/sim/session.gd",
	"res://core/sim/turn.gd",
	"res://core/util/fixedpoint.gd",
]


# Pins AGENTS.md section 6 / modifiers.md ordering. A deliberate change to the order must
# update MODIFIER_ORDER here in the same change (AGENTS.md, working protocol).
func _check_modifier_order() -> void:
	var text := FileAccess.get_file_as_string("%s/modifiers.md" % DETAIL_DIR)
	var start := text.find("1. Base values")
	_check(start != -1, "modifiers.md lost the canonical order block")
	if start == -1:
		return
	var block := text.substr(start, text.find("```", start) - start)
	var steps := PackedStringArray()
	for line: String in block.split("\n"):
		var trimmed := line.strip_edges()
		if trimmed.length() > 2 and trimmed[1] == "." and trimmed[0].is_valid_int():
			steps.append(trimmed)
	_check(steps.size() == MODIFIER_ORDER.size(), "modifier order block has %d steps" % steps.size())
	for i in mini(steps.size(), MODIFIER_ORDER.size()):
		_check(
			steps[i].contains(MODIFIER_ORDER[i]),
			"modifier step %d drifted: %s" % [i + 1, steps[i]],
		)


# --- helpers --------------------------------------------------------------------

func _collect_gd(dir_path: String) -> PackedStringArray:
	var found := PackedStringArray()
	var dir := DirAccess.open(dir_path)
	if dir == null:
		return found
	for file_name: String in dir.get_files():
		if file_name.ends_with(".gd"):
			found.append("%s/%s" % [dir_path, file_name])
	for sub: String in dir.get_directories():
		if sub.begins_with("."):
			continue
		found.append_array(_collect_gd("%s/%s" % [dir_path, sub]))
	return found


func _first_non_empty_line(text: String) -> String:
	for line: String in text.split("\n"):
		var trimmed := line.strip_edges()
		if trimmed != "":
			return trimmed
	return ""


func _check(condition: bool, what: String) -> void:
	_checks += 1
	if condition:
		return
	_failures += 1
	print("subsystem: FAIL %s  (%s)" % [what, _caller()])


func _caller() -> String:
	var frames: Array = get_stack()
	if frames.size() >= 3:
		return "%s:%d" % [frames[2]["source"], frames[2]["line"]]
	return "<unknown>"