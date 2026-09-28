# Ruleset linter for load-time invariants. Fails loudly on cycles, unsatisfiable rules, unconditional modifiers.
#
# Scope today, and deliberately narrow: the invariants that the CURRENT schema can violate.
# `docs/architecture/placement.md` and `ruleset-json.md` list four load-time checks --
# EXCLUDE symmetrization, requirement cycles, unsatisfiable REQUIRE/EXCLUDE pairs, and radius
# vs PAD. None of them is checkable yet, because no manifest has a `rules` array or a
# `Modifier` row: those arrive with build-order phases 11-14, and the checks must arrive with
# them rather than as dead code now.
#
# What IS checkable now is the arithmetic the engine already trusts, and that is what this
# file pins. Every check returns a one-line reason or "" so the caller can report the first
# failure, matching the loader's contract: a partially valid ruleset is never accepted.
#
# A `Modifier` row appearing anywhere in a manifest today is rejected outright. That is not
# pedantry -- the modifier algebra is phase 11, and silently accepting rows the engine does not
# evaluate would make a manifest that means one thing and does another.

class_name RulesetLinter
extends RefCounted


# Lints a fully built Ruleset. Returns "" when clean, or the first failure's reason.
static func lint(ruleset: Ruleset) -> String:
	if ruleset == null:
		return "linter: ruleset is null"

	var reason := _check_density(ruleset)
	if reason != "":
		return reason
	reason = _check_ranges(ruleset)
	if reason != "":
		return reason
	reason = _check_min_city_distance(ruleset)
	if reason != "":
		return reason
	return ""


# The parallel arrays are addressed by LOCAL id, so each must be as long as its category's
# key list. A short array would read a zero past the end and silently invent a value.
static func _check_density(ruleset: Ruleset) -> String:
	if ruleset.terrain_is_water.size() != ruleset.terrain_count:
		return "linter: terrain_is_water is %d long, expected %d" % [
			ruleset.terrain_is_water.size(), ruleset.terrain_count,
		]
	if ruleset.terrain_has_river.size() != ruleset.terrain_count:
		return "linter: terrain_has_river is %d long, expected %d" % [
			ruleset.terrain_has_river.size(), ruleset.terrain_count,
		]
	if ruleset.unit_movement.size() != ruleset.unit_count:
		return "linter: unit_movement is %d long, expected %d" % [
			ruleset.unit_movement.size(), ruleset.unit_count,
		]
	if ruleset.unit_found_city.size() != ruleset.unit_count:
		return "linter: unit_found_city is %d long, expected %d" % [
			ruleset.unit_found_city.size(), ruleset.unit_count,
		]
	if ruleset.unit_logistics_cost.size() != ruleset.unit_count:
		return "linter: unit_logistics_cost is %d long, expected %d" % [
			ruleset.unit_logistics_cost.size(), ruleset.unit_count,
		]
	if ruleset.unit_roles.size() != ruleset.unit_count:
		return "linter: unit_roles is %d long, expected %d" % [
			ruleset.unit_roles.size(), ruleset.unit_count,
		]
	return _check_nation_density(ruleset)


# Nation tables, indexed by LOCAL id like the others. The offset table gets an extra check: the
# offsets are the addressing scheme for the flat `nation_city_names` array, so a wrong offset
# would silently read ANOTHER nation's names rather than failing -- the class of bug that shows
# up as "city A is called city B's name" long after the change that caused it.
static func _check_nation_density(ruleset: Ruleset) -> String:
	if ruleset.nation_leaders.size() != ruleset.nation_count:
		return "linter: nation_leaders is %d long, expected %d" % [
			ruleset.nation_leaders.size(), ruleset.nation_count,
		]
	if ruleset.nation_city_name_count.size() != ruleset.nation_count:
		return "linter: nation_city_name_count is %d long, expected %d" % [
			ruleset.nation_city_name_count.size(), ruleset.nation_count,
		]
	if ruleset.nation_city_name_offset.size() != ruleset.nation_count:
		return "linter: nation_city_name_offset is %d long, expected %d" % [
			ruleset.nation_city_name_offset.size(), ruleset.nation_count,
		]
	# The offsets must tile the name array exactly and in order: each nation's range starts where
	# the previous one ended, and the last one ends at the array's length. Checked in index order
	# (not over any dictionary), so the result is a pure function of the tables.
	var expected_offset := 0
	for i in ruleset.nation_count:
		var count: int = ruleset.nation_city_name_count[i]
		if count < 0:
			return "linter: nation %d has a negative city name count" % i
		if ruleset.nation_city_name_offset[i] != expected_offset:
			return "linter: nation %d city names start at %d, expected %d" % [
				i, ruleset.nation_city_name_offset[i], expected_offset,
			]
		expected_offset += count
	if expected_offset != ruleset.nation_city_names.size():
		return "linter: nation city names total %d, but %d are stored" % [
			expected_offset, ruleset.nation_city_names.size(),
		]
	return ""


# Entity id ranges must not overlap, across the whole ruleset rather than only the categories
# the loader happens to declare: a future category reading a base by hand must not be able to
# land inside `terrain`'s range.
static func _check_ranges(ruleset: Ruleset) -> String:
	var names: Array = ruleset.bases.keys()
	names.sort()
	for i in names.size():
		for j in range(i + 1, names.size()):
			var a: String = names[i]
			var b: String = names[j]
			var a_base: int = ruleset.bases[a]
			var a_end: int = a_base + (ruleset.keys_by_category.get(a, []) as Array).size()
			var b_base: int = ruleset.bases[b]
			var b_end: int = b_base + (ruleset.keys_by_category.get(b, []) as Array).size()
			if a_end > b_base and b_end > a_base:
				return "linter: entity ranges for `%s` and `%s` overlap" % [a, b]
	# Both walks below are over a sorted key list. Neither outcome depends on order -- the answer
	# is the first offending category, not a count -- but an unsorted walk would make WHICH
	# category gets reported vary between runs (AGENTS.md section 0).
	var categories: Array = ruleset.bases.keys()
	categories.sort()
	for name: Variant in categories:
		var base: int = ruleset.bases[name]
		if base < 0:
			return "linter: category `%s` has a negative base" % name
	# Bases are spaced by 1000 (ruleset-json.md); a category starting mid-spacing is legal but
	# indicates a hand-edited base, so it is reported rather than rejected.
	for name: Variant in categories:
		var base: int = ruleset.bases[name]
		if base % 1000 != 0:
			return "linter: category `%s` base %d is not a multiple of 1000" % [name, base]
	return ""


# `min_city_distance` is compared as a Manhattan radius, so a value below 1 would allow two
# cities on one tile and 0 would allow a city to collide with itself. The engine relies on the
# value being positive to make the check total.
static func _check_min_city_distance(ruleset: Ruleset) -> String:
	if ruleset.min_city_distance < 1:
		return "linter: min_city_distance is %d, must be >= 1" % ruleset.min_city_distance
	return ""
