# City-founding hello world: the integration scenario, end to end.
#
# Run:  godot --headless --script tests/subsystem/run_city_founding.gd
# Exit 0 = pass, nonzero = fail. Failures print as "city-founding: FAIL <what>  (<file>:<line>)".
#
# What this proves, in one run: the engine can load a real ruleset and a real map from disk,
# create a unit through the action pipeline, move it, found a city with it, consume the settler,
# and advance a turn -- with every state change going through Action -> validate -> apply.
#
# On output discipline (AGENTS.md testing protocol: "Report only the exit code on success"):
# assertions compare INTEGERS and return codes. No case is narrated to stdout, so this suite's
# output is one line whether it makes 60 assertions or 600. The one deliberate exception is the
# final summary, which prints the founded city's handle, position and yields -- that is the
# hello-world payload, and it is the point of the suite rather than diagnostics.
#
# Every expected value below is written as the literal integer, not as an expression over the
# constants the sim uses. If a test computes its expectation the same way the code does, it
# agrees with the code by construction and proves nothing.

extends SceneTree

const RULESET_PATH := "res://data/rulesets/provincia/ruleset.json"
const MAP_PATH := "res://data/maps/test_map.json"

# The starting settler's position, from the scenario: place at (5, 5).
const SETTLER_X := 5
const SETTLER_Y := 5

const PLAYER := 0

var _checks: int = 0
var _failures: int = 0
var _state: GameState = null


func _init() -> void:
	_test_ruleset_loads()
	_test_map_loads()
	_test_settler_spawn()
	_test_movement()
	_test_city_founding()
	_test_city_naming()
	_test_settler_consumed()
	_test_min_city_distance()
	_test_turn_pipeline()
	_test_serialization()
	_test_checkpoint_detects_divergence()
	if _failures == 0:
		_report_hello_world()
		print("city-founding: OK (%d checks)" % _checks)
	quit(1 if _failures > 0 else 0)


# --- ruleset and map -------------------------------------------------------------------------

func _test_ruleset_loads() -> void:
	var result := RulesetLoader.load_ruleset(RULESET_PATH)
	_check(result.ok, "ruleset failed to load: %s" % result.error)
	if not result.ok:
		return
	var rs := result.ruleset
	# Interned ids are base + index. Pinned as literals because they are the ruleset's identity:
	# reordering `keys` changes behaviour, and this is what catches that.
	_check(rs.terrain_id("GRASS") == 0, "GRASS did not intern to 0")
	_check(rs.unit_id("SETTLER") == 1000, "SETTLER did not intern to 1000")
	_check(rs.unit_id("WARRIOR") == 1001, "WARRIOR did not intern to 1001")
	_check(rs.terrain_id("NOPE") == Ruleset.NO_ENTITY, "unknown terrain did not resolve to NO_ENTITY")
	_check(rs.terrain_count == 1, "terrain_count is %d, expected 1" % rs.terrain_count)
	_check(rs.unit_count == 2, "unit_count is %d, expected 2" % rs.unit_count)
	_check(rs.building_count == 0, "building_count is %d, expected 0" % rs.building_count)
	# Civ 4's minimum: two empty tiles between cities.
	_check(rs.min_city_distance == 3, "min_city_distance is %d, expected 3" % rs.min_city_distance)
	_check(not rs.is_water(0), "GRASS reported as water")
	_check(rs.unit_can_found_city(1000), "SETTLER cannot found a city")
	_check(not rs.unit_can_found_city(1001), "WARRIOR can found a city")
	_check(rs.unit_movement[0] == 2, "SETTLER movement is %d, expected 2" % rs.unit_movement[0])
	_check(rs.unit_movement[1] == 1, "WARRIOR movement is %d, expected 1" % rs.unit_movement[1])

	# Nations. The category's ids follow the same base+index rule, and the strings it carries are
	# reachable ONLY through the index-addressed accessors -- which is the property that keeps a
	# string out of sim state, so it is checked here rather than assumed.
	_check(rs.nation_id("TESTING") == 3000, "TESTING did not intern to 3000")
	_check(rs.nation_id("NOPE") == Ruleset.NO_ENTITY, "unknown nation did not resolve to NO_ENTITY")
	_check(rs.nation_count == 1, "nation_count is %d, expected 1" % rs.nation_count)
	_check(rs.nation_local(3000) == 0, "TESTING did not resolve to local id 0")
	_check(rs.nation_local(9999) == Ruleset.NO_ENTITY, "an unknown nation id had a local id")
	_check(rs.nation_leader(3000) == "Kernel Panic", "the nation leader is not `Kernel Panic`")
	_check(rs.nation_leader(9999) == "", "an unknown nation returned a leader")
	_check(rs.nation_city_name_count_of(3000) == 50, "nation name count is not 50")
	_check(rs.nation_city_name_count_of(9999) == 0, "an unknown nation declared names")
	# The first and last names, as literals: the list is ordered data, so its ENDS are the
	# cheapest check that interning preserved order and that the offset arithmetic reads the
	# right element at both extremes.
	_check(rs.nation_city_name(3000, 0) == "Kernel", "names[0] is not `Kernel`")
	_check(rs.nation_city_name(3000, 49) == "Hypervisor", "names[49] is not `Hypervisor`")
	# Out of range on either side, and an unknown nation, must all be empty rather than wrapping
	# into a neighbouring nation's range.
	_check(rs.nation_city_name(3000, 50) == "", "names[50] was not empty")
	_check(rs.nation_city_name(3000, -1) == "", "names[-1] was not empty")
	_check(rs.nation_city_name(9999, 0) == "", "an unknown nation returned a city name")


func _test_map_loads() -> void:
	var ruleset_result := RulesetLoader.load_ruleset(RULESET_PATH)
	if not ruleset_result.ok:
		return
	var map_result := RulesetLoader.load_map(MAP_PATH, ruleset_result.ruleset)
	_check(map_result.ok, "map failed to load: %s" % map_result.error)
	if not map_result.ok:
		return
	var map := map_result.map
	_check(map.width == 64, "map width is %d, expected 64" % map.width)
	_check(map.height == 48, "map height is %d, expected 48" % map.height)
	_check(map.pad == 4, "map pad is %d, expected 4" % map.pad)
	# The padded buffer, per AGENTS.md section 2: (64 + 8) x (48 + 8).
	_check(map.padded_width == 72, "padded_width is %d, expected 72" % map.padded_width)
	_check(map.padded_height == 56, "padded_height is %d, expected 56" % map.padded_height)
	_check(map.cell_count() == 4032, "cell count is %d, expected 4032" % map.cell_count())

	# Every playable cell is GRASS (id 0), and the whole margin is SENTINEL. Both, over the whole
	# grid, because "the padding is right" is exactly the invariant that is expensive to find
	# later and cheap to check once.
	var playable_bad := 0
	var margin_bad := 0
	for y in map.height:
		for x in map.width:
			if map.terrain[map.cell(x, y)] != 0:
				playable_bad += 1
	var margin := map.cell_count() - map.width * map.height
	for y in map.padded_height:
		for x in map.padded_width:
			var index := y * map.padded_width + x
			if not map.in_bounds(x - map.pad, y - map.pad):
				if map.terrain[index] != GameState.SENTINEL:
					margin_bad += 1
	_check(playable_bad == 0, "%d playable cells are not GRASS" % playable_bad)
	_check(margin_bad == 0, "%d margin cells are not SENTINEL" % margin_bad)
	_check(margin == 960, "padding is %d cells, expected 960" % margin)

	# The padded coordinate helper must round-trip, including the corner cases.
	_check(map.cell(0, 0) == 4 * 72 + 4, "cell(0,0) is %d, expected %d" % [map.cell(0, 0), 292])
	_check(map.coords(map.cell(63, 47)) == Vector2i(63, 47), "coords did not round-trip")
	_check(not map.in_bounds(-1, 0), "in_bounds accepted x = -1")
	_check(not map.in_bounds(64, 0), "in_bounds accepted x = 64")

	# Build the state this suite runs on.
	_state = GameState.new()
	_state.ruleset = ruleset_result.ruleset
	_state.load_map_into(map)


# --- the settler ---------------------------------------------------------------------------

func _test_settler_spawn() -> void:
	if _state == null:
		return
	# Spawned through CREATE_UNIT, not injected: the action pipeline is what puts a unit on the
	# map, which is the whole reason CREATE_UNIT is in this slice.
	var action := GameAction.create_unit(PLAYER, _state.ruleset.unit_id("SETTLER"), SETTLER_X, SETTLER_Y)
	_check(TurnPipeline.validate(_state, action) == GameAction.OK, "CREATE_UNIT did not validate")
	var applied := TurnPipeline.apply(_state, action)
	_check(applied, "CREATE_UNIT did not apply")

	var settler := _state.first_unit_at(_state.cell(SETTLER_X, SETTLER_Y))
	_check(settler != GameState.NO_HANDLE, "no unit at the settler's spawn cell")
	if settler == GameState.NO_HANDLE:
		return
	var index := GameState.handle_index(settler)
	_check(_state.unit_owner[index] == PLAYER, "settler owner is not the player")
	_check(_state.unit_type[index] == 1000, "settler type is %d, expected 1000" % _state.unit_type[index])
	_check(_state.unit_mp[index] == 2, "settler mp is %d, expected 2" % _state.unit_mp[index])
	_check(_state.unit_mp_max[index] == 2, "settler max mp is %d, expected 2" % _state.unit_mp_max[index])
	_check(_state.unit_x[index] == SETTLER_X, "settler x is %d" % _state.unit_x[index])
	_check(_state.unit_y[index] == SETTLER_Y, "settler y is %d" % _state.unit_y[index])
	_check(_state.units_at(_state.cell(SETTLER_X, SETTLER_Y)) == 1, "occupancy stack is not 1")
	# A fresh handle's generation is 0, so its packed value is just the slot index.
	_check(GameState.handle_index(settler) == 0, "first unit did not take slot 0")


func _test_movement() -> void:
	if _state == null:
		return
	var settler := _state.first_unit_at(_state.cell(SETTLER_X, SETTLER_Y))
	if settler == GameState.NO_HANDLE:
		return
	var index := GameState.handle_index(settler)

	# Direction 3 is (dx, dy) = (1, 1): down-right on a row-major padded grid.
	var move := GameAction.move_unit(PLAYER, settler, 3)
	_check(TurnPipeline.validate(_state, move) == GameAction.OK, "move did not validate")
	_check(TurnPipeline.apply(_state, move), "move did not apply")
	_check(_state.unit_x[index] == 6, "after move x is %d, expected 6" % _state.unit_x[index])
	_check(_state.unit_y[index] == 6, "after move y is %d, expected 6" % _state.unit_y[index])
	_check(_state.unit_mp[index] == 1, "after move mp is %d, expected 1" % _state.unit_mp[index])
	# The occupancy stack must have followed the unit: the old cell is empty, the new one is not.
	_check(_state.units_at(_state.cell(SETTLER_X, SETTLER_Y)) == 0, "old cell still occupied")
	_check(_state.units_at(_state.cell(6, 6)) == 1, "new cell not occupied")

	# A second move spends the last point; a third must be refused for lack of movement.
	var move2 := GameAction.move_unit(PLAYER, settler, 0)
	_check(TurnPipeline.validate(_state, move2) == GameAction.OK, "second move did not validate")
	_check(TurnPipeline.apply(_state, move2), "second move did not apply")
	_check(_state.unit_mp[index] == 0, "after second move mp is %d, expected 0" % _state.unit_mp[index])

	var move3 := GameAction.move_unit(PLAYER, settler, 0)
	_check(
		TurnPipeline.validate(_state, move3) == GameAction.ERR_NO_MOVEMENT,
		"a move with no movement points was not refused",
	)

	# Walking off the map must be refused, not clamped. Bounds belong in validate.
	var off := GameAction.move_unit(PLAYER, settler, 0)
	_state.unit_x[index] = 0
	_state.unit_y[index] = 0
	_state.unit_mp[index] = 1
	_check(
		TurnPipeline.validate(_state, off) == GameAction.ERR_OUT_OF_BOUNDS,
		"a move off the map was not refused",
	)
	# A bad direction index, and another player's unit.
	_check(
		TurnPipeline.validate(_state, GameAction.move_unit(PLAYER, settler, 8))
			== GameAction.ERR_BAD_DIRECTION,
		"direction 8 was not refused",
	)
	_check(
		TurnPipeline.validate(_state, GameAction.move_unit(1, settler, 0))
			== GameAction.ERR_NOT_YOUR_UNIT,
		"moving another player's unit was not refused",
	)
	_check(
		TurnPipeline.validate(_state, GameAction.move_unit(PLAYER, 999, 0))
			== GameAction.ERR_NO_SUCH_UNIT,
		"an invalid handle was not refused",
	)

	# Put the settler back at the scenario position with movement restored.
	_state.move_unit_to(settler, SETTLER_X, SETTLER_Y)
	_state.unit_mp[index] = 2
	_check(_state.rebuild_occupancy() == 0, "occupancy stack disagreed with the unit table")


# --- founding ------------------------------------------------------------------------------

func _test_city_founding() -> void:
	if _state == null:
		return
	var settler := _state.first_unit_at(_state.cell(SETTLER_X, SETTLER_Y))
	if settler == GameState.NO_HANDLE:
		return
	var found := GameAction.found_city(PLAYER, settler)
	_check(
		TurnPipeline.validate(_state, found) == GameAction.OK,
		"FOUND_CITY did not validate: %s"
		% CityRules.found_city_reason(TurnPipeline.validate(_state, found)),
	)
	_check(TurnPipeline.apply(_state, found), "FOUND_CITY did not apply")

	# apply() reports the created city's handle through the action.
	var city := found.param_int(GameAction.P_CITY, GameState.NO_CITY)
	_check(city != GameState.NO_CITY, "FOUND_CITY did not report a city handle")
	if city == GameState.NO_CITY:
		return
	var city_index := GameState.handle_index(city)
	_check(_state.city_is_alive(city), "the founded city is not alive")
	_check(_state.city_owner[city_index] == PLAYER, "city owner is not the player")
	_check(_state.city_x[city_index] == SETTLER_X, "city x is %d" % _state.city_x[city_index])
	_check(_state.city_y[city_index] == SETTLER_Y, "city y is %d" % _state.city_y[city_index])
	_check(_state.city_at(SETTLER_X, SETTLER_Y) == city, "city_at did not find the city")
	_check(_state.city_count(PLAYER) == 1, "city_count is %d, expected 1" % _state.city_count(PLAYER))
	# The founding tile becomes the founder's.
	_check(
		_state.owner[_state.cell(SETTLER_X, SETTLER_Y)] == PLAYER,
		"the founding tile is not owned by the founder",
	)
	# A fresh city at size 1, with the dummied economy's per-turn numbers.
	_check(CityRules.population_for_food(0) == 1, "a new city is not size 1")
	_check(CityRules.dummy_food_per_turn(1) == 2, "dummied food for size 1 is not 2")


# --- city naming -----------------------------------------------------------------------------

# The "the owner's Nth city takes names[N]" rule, on a state of its own so the assertions do not
# depend on what earlier cases left behind. Built the same way the suite's shared state is: load
# ruleset and map, then a bare GameState.
func _test_city_naming() -> void:
	var ruleset_result := RulesetLoader.load_ruleset(RULESET_PATH)
	if not ruleset_result.ok:
		return
	var rs := ruleset_result.ruleset
	var map_result := RulesetLoader.load_map(MAP_PATH, rs)
	if not map_result.ok:
		return
	var state := GameState.new()
	state.ruleset = rs
	state.load_map_into(map_result.map)
	# No nation yet: a city founded by a player with no nation must be UNNAMED rather than
	# failing, because that is the state a game is in before nations are assigned.
	var settler := GameAction.create_unit(PLAYER, 1000, 10, 10)
	TurnPipeline.apply(state, settler)
	var no_nation_city := CityRules.assign_city_name(state, 0, PLAYER)
	_check(no_nation_city == Ruleset.NO_ENTITY, "a nationless player's city got a name index")
	_check(state.city_name_index[0] == Ruleset.NO_ENTITY, "a nationless city stored a name index")

	# Assign the nation, as the session does at game start.
	state.player_nation[PLAYER] = rs.nation_id("TESTING")
	_check(state.player_cities_founded[PLAYER] == 0, "the founded counter did not start at 0")

	# The core rule, at four successive foundings: the Nth city takes names[N], in order. Each
	# slot's OWNER is set first, because that is the order `_apply_found_city` writes them in and
	# because resolving a name needs the owner: the index is into the OWNER's nation list.
	var expected: Array[String] = ["Kernel", "Daemon", "Buffer", "Cache"]
	for i in expected.size():
		state.city_owner[i] = PLAYER
		var index := CityRules.assign_city_name(state, i, PLAYER)
		_check(index == i, "city %d took name index %d, expected %d" % [i, index, i])
		_check(
			CityRules.city_display_name(state, i) == expected[i],
			"city %d is named `%s`, expected `%s`"
			% [i, CityRules.city_display_name(state, i), expected[i]],
		)
	_check(
		state.player_cities_founded[PLAYER] == 4,
		"the founded counter is %d after 4 foundings, expected 4" % state.player_cities_founded[PLAYER],
	)

	# Append-only: the counter, not the set of live cities, decides the next name. Making city 1
	# "disappear" from the owner's point of view must NOT hand its name to the next city -- a
	# lowest-free-index scan would do exactly that, and this is the assertion that forbids it.
	state.city_alive[1] = 0
	state.city_owner[4] = PLAYER
	var after_removal := CityRules.assign_city_name(state, 4, PLAYER)
	_check(after_removal == 4, "a founded-then-removed city shifted the next name to %d" % after_removal)
	_check(
		CityRules.city_display_name(state, 4) == "Stack",
		"the fifth city is named `%s`, expected `Stack`" % CityRules.city_display_name(state, 4),
	)
	state.city_alive[1] = 1

	# Running out of names yields an UNNAMED city rather than wrapping, and the counter keeps
	# advancing so a nation does not pin every later city to the last name.
	state.player_cities_founded[PLAYER] = 50
	state.city_owner[5] = PLAYER
	_check(
		CityRules.assign_city_name(state, 5, PLAYER) == Ruleset.NO_ENTITY,
		"the 51st city was given a name",
	)
	_check(CityRules.city_display_name(state, 5) == "", "an unnamed city returned display text")
	_check(state.player_cities_founded[PLAYER] == 51, "the counter did not advance past the list end")
	state.city_owner[6] = PLAYER
	_check(
		CityRules.assign_city_name(state, 6, PLAYER) == Ruleset.NO_ENTITY,
		"the 52nd city was given a name",
	)

	# The name is an INDEX in sim state and text only at the point of display: this is the
	# assertion that the sim half never holds a string, which is what AGENTS.md section 0 requires.
	_check(
		typeof(state.city_name_index[3]) == TYPE_INT,
		"the stored city name is not an integer",
	)


# --- settler consumption ---------------------------------------------------------------------

func _test_settler_consumed() -> void:
	if _state == null:
		return
	# The settler is gone, and -- the part that matters -- its handle is now DEAD rather than
	# pointing at whatever slot it occupied. That is what the generation counter buys.
	var city := _state.city_at(SETTLER_X, SETTLER_Y)
	if city == GameState.NO_CITY:
		return
	var stale := GameState.make_handle(0, 0)
	_check(not _state.unit_is_alive(stale), "the consumed settler's handle still resolves")
	_check(_state.units_at(_state.cell(SETTLER_X, SETTLER_Y)) == 0, "the settler is still on the tile")
	_check(
		TurnPipeline.validate(_state, GameAction.found_city(PLAYER, stale))
			== GameAction.ERR_NO_SUCH_UNIT,
		"the dead settler's handle was accepted for founding",
	)

	# Slot reuse must bump the generation, so the OLD handle stays dead after a new unit takes
	# the slot. That is the property that makes handles worth having.
	#
	# The freed slot is NOT reused immediately, and asserting that it would be wrong: `alloc_unit`
	# scans forward from a monotonic cursor with wrap-around, so a slot behind the cursor is only
	# reached once the cursor comes back around. That is deliberate -- the slot a unit takes must
	# depend only on state, never on allocation history, and a stack of free slots would make it
	# depend on the order things died. So this drives the cursor to where reuse is observable.
	var freed_index := GameState.handle_index(stale)
	_check(freed_index == 0, "the settler did not occupy slot 0")

	# Fill every remaining slot, so the table is full and the only way forward is the freed slot.
	var filled := 0
	for _i in GameState.MAX_UNITS:
		var fill_action := GameAction.create_unit(PLAYER, 1001, 30, 30)
		if TurnPipeline.validate(_state, fill_action) != GameAction.OK:
			break
		TurnPipeline.apply(_state, fill_action)
		filled += 1
	_check(filled > 0, "could not fill any unit slots")

	# The table is full, so one more allocation must fail cleanly rather than wrap onto a live
	# slot or crash. That is the other half of what a fixed-size table promises.
	var overflow := GameAction.create_unit(PLAYER, 1001, 40, 40)
	_check(
		TurnPipeline.validate(_state, overflow) == GameAction.ERR_UNIT_TABLE_FULL,
		"allocating past the unit table did not report ERR_UNIT_TABLE_FULL",
	)

	# Free one slot, then allocate: the replacement MUST take the only free slot, because there is
	# nowhere else for it to go. Reuse demonstrated without depending on the cursor's position.
	var victim := _state.first_unit_at(_state.cell(30, 30))
	_check(victim != GameState.NO_HANDLE, "no filled unit to free")
	if victim == GameState.NO_HANDLE:
		return
	var victim_index := GameState.handle_index(victim)
	var victim_generation := GameState.handle_generation(victim)
	_state.kill_unit(victim)

	var replacement := GameAction.create_unit(PLAYER, 1001, 1, 1)
	_check(TurnPipeline.validate(_state, replacement) == GameAction.OK, "replacement did not validate")
	_check(TurnPipeline.apply(_state, replacement), "replacement did not apply")
	var new_unit := _state.first_unit_at(_state.cell(1, 1))
	_check(new_unit != GameState.NO_HANDLE, "the replacement unit is missing")
	if new_unit == GameState.NO_HANDLE:
		return
	_check(
		GameState.handle_index(new_unit) == victim_index,
		"the replacement took slot %d, expected the freed slot %d"
		% [GameState.handle_index(new_unit), victim_index],
	)
	_check(
		GameState.handle_generation(new_unit) == victim_generation + 1,
		"the reused slot's generation is %d, expected %d" % [
			GameState.handle_generation(new_unit), victim_generation + 1,
		],
	)
	# The properties that motivated handles in the first place.
	_check(not _state.unit_is_alive(victim), "the killed unit's handle still resolved")
	_check(not _state.unit_is_alive(stale), "the original stale handle resolved after slot reuse")
	_check(_state.unit_is_alive(new_unit), "the new handle does not resolve")
	_check(stale != new_unit, "the stale handle aliased the replacement unit")
	_check(victim != new_unit, "the killed handle aliased the replacement unit")

	# Clear the filler units. They were scaffolding for the full-table case, and leaving ~250
	# units standing would make every later phase of this suite walk them.
	for index in GameState.MAX_UNITS:
		if _state.unit_alive[index] == 0:
			continue
		var x: int = _state.unit_x[index]
		var y: int = _state.unit_y[index]
		if x == 30 or x == 1:
			_state.kill_unit(GameState.make_handle(index, _state.unit_generation[index]))
	_check(_state.rebuild_occupancy() == 0, "occupancy stack disagreed after slot reuse")


func _test_min_city_distance() -> void:
	if _state == null:
		return
	var founding_settler := _state.first_unit_at(_state.cell(SETTLER_X, SETTLER_Y))
	if founding_settler != GameState.NO_HANDLE:
		return

	# min_city_distance is 3, Manhattan, so exactly two empty tiles between cities.
	#
	# The expectation is DERIVED from the rule rather than hand-listed, because hand-listing it
	# is how the first version of this test got (7,6) wrong: |7-5| + |6-5| is 3, which is legal.
	# The distance arithmetic here is deliberately written out independently of
	# `CityRules._too_close_to_a_city` -- it is the rule as stated, not a copy of the code -- so
	# a change to the rule shows up as a failing case rather than as agreement.
	var min_distance := 3
	var probes: Array[Vector2i] = [
		Vector2i(6, 5), Vector2i(7, 5), Vector2i(5, 6), Vector2i(6, 6),
		Vector2i(4, 5), Vector2i(7, 6), Vector2i(4, 4), Vector2i(5, 3),
		Vector2i(8, 5), Vector2i(5, 8), Vector2i(7, 7), Vector2i(8, 8),
		Vector2i(3, 5), Vector2i(5, 2),
	]
	for probe_at: Vector2i in probes:
		var x: int = probe_at.x
		var y: int = probe_at.y
		var distance: int = absi(x - SETTLER_X) + absi(y - SETTLER_Y)
		var expected: int = (
			GameAction.ERR_TOO_CLOSE_TO_CITY if distance < min_distance else GameAction.OK
		)
		var unit_action := GameAction.create_unit(PLAYER, 1000, x, y)
		if TurnPipeline.validate(_state, unit_action) != GameAction.OK:
			_check(false, "could not place a probe settler at %d,%d" % [x, y])
			continue
		TurnPipeline.apply(_state, unit_action)
		var probe := _state.first_unit_at(_state.cell(x, y))
		var got := TurnPipeline.validate(_state, GameAction.found_city(PLAYER, probe))
		_check(
			got == expected,
			"founding at %d,%d (d=%d) returned %d, expected %d" % [x, y, distance, got, expected],
		)
		# Clean up: kill the probe so the next case starts from one city.
		_state.kill_unit(probe)


func _test_turn_pipeline() -> void:
	if _state == null:
		return
	var city := _state.city_at(SETTLER_X, SETTLER_Y)
	if city == GameState.NO_CITY:
		return
	var city_index := GameState.handle_index(city)

	var food_before: int = _state.city_food[city_index]
	var production_before: int = _state.city_production[city_index]
	var trade_before: int = _state.city_trade[city_index]

	# A batch given in a deliberately shuffled order. The canonical ordering must make the result
	# identical to the sorted batch, which is what step 3 of the pipeline is for.
	var a := GameAction.create_unit(PLAYER, 1001, 10, 10)
	var b := GameAction.create_unit(PLAYER, 1001, 11, 11)
	a.seq = 7
	b.seq = 3
	var batch: Array[GameAction] = [a, b]
	var applied := TurnPipeline.run_turn(_state, PLAYER, batch)
	_check(applied == 2, "run_turn applied %d actions, expected 2" % applied)

	# Upkeep ran: the city accumulated its dummied yields.
	_check(
		_state.city_food[city_index] == food_before + 2,
		"city food is %d, expected %d" % [_state.city_food[city_index], food_before + 2],
	)
	_check(
		_state.city_production[city_index] == production_before + 1,
		"city production is %d, expected %d" % [
			_state.city_production[city_index], production_before + 1,
		],
	)
	_check(
		_state.city_trade[city_index] == trade_before + 1,
		"city trade is %d, expected %d" % [_state.city_trade[city_index], trade_before + 1],
	)

	# The two units exist, and the ignored-until-now `owner` layer was untouched by them.
	_check(_state.first_unit_at(_state.cell(10, 10)) != GameState.NO_HANDLE, "batched unit 1 missing")
	_check(_state.first_unit_at(_state.cell(11, 11)) != GameState.NO_HANDLE, "batched unit 2 missing")

	# END_TURN refreshes the acting player's movement. Warrior movement is 1.
	var warrior := _state.first_unit_at(_state.cell(10, 10))
	var warrior_index := GameState.handle_index(warrior)
	TurnPipeline.apply(_state, GameAction.move_unit(PLAYER, warrior, 3))
	_check(_state.unit_mp[warrior_index] == 0, "the warrior did not spend its movement point")
	TurnPipeline.apply(_state, GameAction.end_turn(PLAYER))
	_check(
		_state.unit_mp[warrior_index] == 1,
		"END_TURN left the warrior at %d mp, expected 1" % _state.unit_mp[warrior_index],
	)
	# A player who did not end their turn does not get refreshed: place a probe settler and give
	# it a spent point, then end PLAYER's turn and confirm the settler is untouched.
	var probe_action := GameAction.create_unit(1, 1000, 20, 20)
	TurnPipeline.apply(_state, probe_action)
	var probe := _state.first_unit_at(_state.cell(20, 20))
	var probe_index := GameState.handle_index(probe)
	_state.unit_mp[probe_index] = 0
	TurnPipeline.apply(_state, GameAction.end_turn(PLAYER))
	_check(
		_state.unit_mp[probe_index] == 0,
		"END_TURN refreshed another player's unit",
	)
	_state.kill_unit(probe)

	# A rejected action in a batch is skipped, not fatal, and is not counted.
	var invalid := GameAction.move_unit(PLAYER, GameState.NO_HANDLE, 0)
	invalid.seq = 99
	var mixed: Array[GameAction] = [invalid]
	_check(TurnPipeline.run_turn(_state, PLAYER, mixed) == 0, "an invalid action was counted as applied")

	_check(_state.rebuild_occupancy() == 0, "occupancy stack disagreed after the turn pipeline")


func _test_serialization() -> void:
	# Round-trip every action type. Serialization is the wire and replay format, so a mismatch
	# here is a desync that only shows up once two machines are involved.
	var actions: Array[GameAction] = [
		GameAction.move_unit(3, GameState.make_handle(7, 2), 5),
		GameAction.found_city(1, GameState.make_handle(200, 4)),
		GameAction.create_unit(0, 1001, 63, 47),
		GameAction.end_turn(2),
	]
	for original: GameAction in actions:
		original.seq = 42
		var bytes := GameAction.serialize(original)
		var restored := GameAction.deserialize(bytes)
		_check(restored != null, "deserialize returned null for type %d" % original.type)
		if restored == null:
			continue
		_check(restored.type == original.type, "type changed across serialization")
		_check(restored.actor == original.actor, "actor changed across serialization")
		_check(restored.seq == original.seq, "seq changed across serialization")
		_check(
			restored.params == original.params,
			"params changed across serialization for %s" % original.describe(),
		)
		_check(
			GameAction.serialize(restored) == bytes,
			"re-serialization is not byte-identical for %s" % original.describe(),
		)

	# Truncated and empty input must return null, not crash: a peer can send a partial packet.
	_check(GameAction.deserialize(PackedByteArray()) == null, "empty bytes did not return null")
	_check(GameAction.deserialize(PackedByteArray([1, 2, 3])) == null, "short bytes did not return null")


# --- checkpoint ------------------------------------------------------------------------------

# A desync detector that cannot detect a desync is decoration. These assertions check both
# directions: two identical states hash the same, and a single changed cell changes the hash.
func _test_checkpoint_detects_divergence() -> void:
	if _state == null:
		return

	# Same state, same turn: identical. This is the property the harness relies on.
	var a := Checkpoint.hash_state(_state, 7)
	var b := Checkpoint.hash_state(_state, 7)
	_check(a == b, "the same state hashed differently twice: %d vs %d" % [a, b])

	# A different turn number must hash differently even with identical state, or a peer that
	# failed to advance would agree with one that did.
	var c := Checkpoint.hash_state(_state, 8)
	_check(a != c, "the same state at two turn numbers hashed identically")

	# Every dynamic layer must feed the hash. One cell changed in each, checked separately so a
	# layer that is not hashed at all is identified rather than masked by another's change.
	var cell := _state.cell(SETTLER_X + 1, SETTLER_Y)
	var owner_before: int = _state.owner[cell]
	_state.owner[cell] = 12345
	_check(Checkpoint.hash_state(_state, 7) != a, "a changed `owner` cell did not change the hash")
	_state.owner[cell] = owner_before

	var improvement_before: int = _state.improvement[cell]
	_state.improvement[cell] = 7
	_check(
		Checkpoint.hash_state(_state, 7) != a, "a changed `improvement` cell did not change the hash"
	)
	_state.improvement[cell] = improvement_before

	var city_id_before: int = _state.city_id[cell]
	_state.city_id[cell] = 3
	_check(Checkpoint.hash_state(_state, 7) != a, "a changed `city_id` cell did not change the hash")
	_state.city_id[cell] = city_id_before

	# A unit's position, then its generation -- the field that makes a recycled slot visible.
	var unit := _state.first_unit_at(_state.cell(10, 10))
	if unit != GameState.NO_HANDLE:
		var unit_index := GameState.handle_index(unit)
		var x_before: int = _state.unit_x[unit_index]
		_state.unit_x[unit_index] = x_before + 1
		_check(Checkpoint.hash_state(_state, 7) != a, "a moved unit did not change the hash")
		_state.unit_x[unit_index] = x_before

		var generation_before: int = _state.unit_generation[unit_index]
		_state.unit_generation[unit_index] = generation_before + 1
		_check(
			Checkpoint.hash_state(_state, 7) != a, "a changed unit generation did not change the hash"
		)
		_state.unit_generation[unit_index] = generation_before

	# A city's accumulated food, so the dummied economy is covered too.
	var city := _state.city_at(SETTLER_X, SETTLER_Y)
	if city != GameState.NO_CITY:
		var city_index := GameState.handle_index(city)
		var food_before: int = _state.city_food[city_index]
		_state.city_food[city_index] = food_before + 1
		_check(Checkpoint.hash_state(_state, 7) != a, "a changed city food total did not change the hash")
		_state.city_food[city_index] = food_before

	# And the state must be restored to exactly what it was, or the earlier assertions above were
	# comparing against a moving target.
	_check(Checkpoint.hash_state(_state, 7) == a, "state was not restored after the divergence probes")

	# The static tier is separate and must be stable across repeated calls.
	var static_before := Checkpoint.hash_static(_state)
	_check(
		Checkpoint.hash_static(_state) == static_before,
		"the static tier hashed differently twice",
	)
	# A different map dimension must change the static hash, so the dimensions are covered.
	# The baseline is captured BEFORE the mutation: comparing two post-mutation calls would
	# compare a value against itself and pass whatever the code did.
	var width_before: int = _state.width
	_state.width = width_before + 1
	_check(
		Checkpoint.hash_static(_state) != static_before,
		"a changed map width did not change the static hash",
	)
	_state.width = width_before
	_check(
		Checkpoint.hash_static(_state) == static_before,
		"the static tier did not restore after the dimension probe",
	)

	# The ruleset hash, over the interned tables.
	_check(
		Checkpoint.hash_ruleset(_state.ruleset) == Checkpoint.hash_ruleset(_state.ruleset),
		"the ruleset hashed differently twice",
	)


# --- reporting -----------------------------------------------------------------------------

# The hello-world payload. Printed once, only on success, because it is the answer to "did it
# work?" in a form a human reads rather than an exit code.
func _report_hello_world() -> void:
	if _state == null:
		return
	var city := _state.city_at(SETTLER_X, SETTLER_Y)
	if city == GameState.NO_CITY:
		return
	var index := GameState.handle_index(city)
	print(
		"founded city at %d,%d: handle=%d pop=%d food=%d production=%d trade=%d"
		% [
			_state.city_x[index],
			_state.city_y[index],
			city,
			1,
			_state.city_food[index],
			_state.city_production[index],
			_state.city_trade[index],
		]
	)


# --- assertion helpers ----------------------------------------------------------------------

func _check(condition: bool, what: String) -> void:
	_checks += 1
	if condition:
		return
	_failures += 1
	print("city-founding: FAIL %s  (%s)" % [what, _caller()])


func _caller() -> String:
	var frames: Array = get_stack()
	if frames.size() >= 3:
		return "%s:%d" % [frames[2]["source"], frames[2]["line"]]
	return "<unknown>"
