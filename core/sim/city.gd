# City rules: founding preconditions, the dummied yield economy, and per-turn city growth.
#
# ============================================================================================
# THE DUMMIED ECONOMY
# ============================================================================================
#
# Everything below the "DUMMY" banner is placeholder. It exists so that a city has a food /
# production / trade number to print and accumulate, which is what makes the hello world
# observable -- not because any of it is the real rule. When tile yields, citizens, resources
# and inputs land, the whole block goes.
#
# It is written as named constants and small pure functions, in one file, in one block, so
# deleting it is one edit and no call site has to be found. It is deliberately NOT spread
# through the code as inline literals, and deliberately NOT read from the ruleset: the
# json schema has no yield fields yet (`docs/architecture/ruleset-json.md`), and inventing
# them here would put made-up data into the file that is supposed to be the truth.
#
# Every value here is an integer. The Q-scale of AGENTS.md section 0 applies to the modifier
# algebra and to percentages; a food count is a count, not a fraction, so these stay whole.
#
# ============================================================================================

class_name CityRules
extends RefCounted

# --- DUMMY: economy placeholder, delete wholesale when real yields land ---------------------

# Per-tile yields on the test map's single terrain. A real implementation reads these from
# `TileContext` via `core/logistics/capacity.gd`'s evaluator; here every city is on grassland
# and surrounded by grassland, so the only variable that matters is how many tiles it works.
const DUMMY_FOOD_PER_TILE := 2
const DUMMY_PRODUCTION_PER_TILE := 1
const DUMMY_TRADE_PER_TILE := 1

# A new city works its own tile plus the ring of neighbors it is allowed. Civ 4's fat cross is
# 21 tiles; this slice uses the 3x3 block minus the center for simplicity, and the number is a
# constant rather than a computed ring because `REL_DELTAS` and `TileSelector` are build-order
# phases 12-13 and do not exist yet.
const DUMMY_TILES_WORKED := 9

# Growth threshold, dummied as a flat number rather than a curve. A real game uses the
# BtS growth formula with a per-era modifier; here every size costs the same.
const DUMMY_FOOD_TO_GROW := 20

# Per-turn output of a city of size `population`. Linear in population, no buildings, no
# specialists, no corruption. Pure and total: any population >= 1 gives a defined answer.
#
# The city's own tile and its worked ring are not summed here, because every tile on the test
# map yields the same thing and the count is a constant. A real implementation sums the
# individual tiles; that is the whole difference, and it is why DUMMY_TILES_WORKED exists as a
# named number rather than being folded into these literals.
static func dummy_food_per_turn(population: int) -> int:
	return maxi(1, population) * DUMMY_FOOD_PER_TILE


static func dummy_production_per_turn(population: int) -> int:
	return maxi(1, population) * DUMMY_PRODUCTION_PER_TILE


static func dummy_trade_per_turn(population: int) -> int:
	return maxi(1, population) * DUMMY_TRADE_PER_TILE

# --- end DUMMY ------------------------------------------------------------------------------

# City size is not stored as a field on GameState; it is derived from accumulated food, which is
# derived state and therefore recomputed rather than saved (AGENTS.md section 0: "Never
# serialize derived state"). One function computes it so no two call sites can disagree.
static func population_for_food(food: int) -> int:
	# Integer division is the point, not an accident: population is a whole-number count of
	# growth thresholds crossed. `FixedPoint.div_trunc` is used instead of `/` so the truncation
	# direction is stated rather than inferred from GDScript's operator.
	return 1 + FixedPoint.div_trunc(maxi(0, food), DUMMY_FOOD_TO_GROW)


# --- city names -----------------------------------------------------------------------------

# Gives a newly founded city its name, as an INDEX into its owner's nation's city name list.
# Stores no text: `state.city_name_index[i]` is an integer and the view resolves it through
# `Ruleset.nation_city_name` at draw time, which is what keeps strings out of sim state.
#
# The rule is "the owner's Nth city takes names[N]", implemented as a monotonic per-player
# counter rather than a scan. See the comment on `GameState.player_cities_founded` for why that
# is the deterministic choice: a name is fixed at founding and never reassigned, so it does not
# depend on which cities are currently alive.
#
# Total and side-effect-bounded: it always writes a defined index, and an unknown nation, a
# nation with no names, or a player past the end of their list all yield NO_ENTITY -- an
# UNNAMED city, which the view renders as no label rather than as a placeholder.
static func assign_city_name(state: GameState, city_index: int, owner: int) -> int:
	state.city_name_index[city_index] = Ruleset.NO_ENTITY
	if state.ruleset == null:
		return Ruleset.NO_ENTITY
	if owner < 0 or owner >= GameState.MAX_PLAYERS:
		return Ruleset.NO_ENTITY
	var nation_id: int = state.player_nation[owner]
	if nation_id == Ruleset.NO_ENTITY:
		return Ruleset.NO_ENTITY
	var available := state.ruleset.nation_city_name_count_of(nation_id)
	var index: int = state.player_cities_founded[owner]
	# The counter advances whether or not a name was available, so a nation that runs out of
	# names keeps counting rather than handing names[last] to every subsequent city. Advancing
	# also keeps the counter a pure function of how many cities were founded, which is what the
	# determinism argument above rests on.
	if index < 0:
		index = 0
	state.player_cities_founded[owner] = index + 1
	if index >= available:
		return Ruleset.NO_ENTITY
	state.city_name_index[city_index] = index
	return index


# A city's name as display text, or "" when it has none. VIEW-FACING: this is the one step that
# turns the stored integer into a string, and it happens outside the sim.
static func city_display_name(state: GameState, city_index: int) -> String:
	if state == null or state.ruleset == null:
		return ""
	if city_index < 0 or city_index >= GameState.MAX_CITIES:
		return ""
	var index: int = state.city_name_index[city_index]
	if index == Ruleset.NO_ENTITY:
		return ""
	var owner: int = state.city_owner[city_index]
	if owner < 0 or owner >= GameState.MAX_PLAYERS:
		return ""
	return state.ruleset.nation_city_name(state.player_nation[owner], index)


# --- founding -------------------------------------------------------------------------------

# Why a unit may not found a city here, or GameAction.OK. One predicate, one reason string.
#
# The distance test is the one-line stand-in for `can_place_improvement`
# (`core/placement/constraints.gd`), which is build-order phase 14 and does not exist yet. It is
# labelled rather than silently inlined so the eventual replacement is a single call-site swap:
#
#   TODO(phase 14): route through can_place_improvement(state, ruleset, owner, cell, id)
#
# Manhattan distance, matching the `min_city_distance` value in the ruleset: two cities must be
# at least that many cells apart along the grid axes. `min_city_distance == 3` means exactly two
# empty tiles between two cities on the same row, column, or diagonal step -- the City 4 rule.
static func found_city_failure(state: GameState, actor: int, unit: int) -> int:
	if not state.unit_is_alive(unit):
		return GameAction.ERR_NO_SUCH_UNIT

	var index := GameState.handle_index(unit)
	if state.unit_owner[index] != actor:
		return GameAction.ERR_NOT_YOUR_UNIT

	var unit_type_id: int = state.unit_type[index]
	if state.ruleset != null and not state.ruleset.unit_can_found_city(unit_type_id):
		return GameAction.ERR_CANNOT_FOUND_CITY

	var x: int = state.unit_x[index]
	var y: int = state.unit_y[index]
	if not state.in_bounds(x, y):
		return GameAction.ERR_OUT_OF_BOUNDS

	var terrain_local := state.ruleset.terrain_local(state.terrain[state.cell(x, y)])
	if terrain_local == Ruleset.NO_ENTITY:
		return GameAction.ERR_BAD_TERRAIN
	if state.ruleset.terrain_is_water[terrain_local] != 0:
		return GameAction.ERR_BAD_TERRAIN

	# Another city on this exact tile. Checked separately from the distance rule so the two
	# failures are distinguishable in a test.
	if state.city_at(x, y) != GameState.NO_CITY:
		return GameAction.ERR_TILE_OCCUPIED

	if _too_close_to_a_city(state, x, y):
		return GameAction.ERR_TOO_CLOSE_TO_CITY

	return GameAction.OK


# TODO(phase 14): route through can_place_improvement. Scans city slots in index order and
# exits on the first conflict, so the result depends on the cities' positions and not on their
# handles -- see the note below on why the scan order does not affect the answer.
static func _too_close_to_a_city(state: GameState, x: int, y: int) -> bool:
	var min_distance: int = Ruleset.DEFAULT_MIN_CITY_DISTANCE
	if state.ruleset != null:
		min_distance = state.ruleset.min_city_distance
	for index in GameState.MAX_CITIES:
		if state.city_alive[index] == 0:
			continue
		var dx: int = absi(state.city_x[index] - x)
		var dy: int = absi(state.city_y[index] - y)
		if dx + dy < min_distance:
			return true
	return false


# The same predicate as a reason string, for tests and for a future UI tooltip. Empty means OK.
static func found_city_reason(failure: int) -> String:
	match failure:
		GameAction.OK:
			return ""
		GameAction.ERR_NO_SUCH_UNIT:
			return "no such unit"
		GameAction.ERR_NOT_YOUR_UNIT:
			return "not your unit"
		GameAction.ERR_CANNOT_FOUND_CITY:
			return "this unit type cannot found cities"
		GameAction.ERR_OUT_OF_BOUNDS:
			return "unit is off the map"
		GameAction.ERR_TILE_OCCUPIED:
			return "a city already stands here"
		GameAction.ERR_TOO_CLOSE_TO_CITY:
			return "too close to an existing city"
		GameAction.ERR_BAD_TERRAIN:
			return "cannot found a city on this terrain"
	return "unknown reason (%d)" % failure


# --- per-turn ----------------------------------------------------------------------------

# One city's turn: accumulate the dummied yields. Returns the population after accumulation, so
# a caller does not have to recompute it and cannot compute it differently.
#
# Deliberately does NOT apply growth as a discrete event (no "city grew" log, no building
# completion): there is nothing to grow into yet. This is the whole of phase 1's city economy.
static func advance_city(state: GameState, index: int) -> int:
	if state.city_alive[index] == 0:
		return 0
	var population := population_for_food(state.city_food[index])
	state.city_production[index] += dummy_production_per_turn(population)
	state.city_trade[index] += dummy_trade_per_turn(population)
	# Food is the growth counter, so it is what population is derived from. Kept as an
	# accumulating total rather than as "food toward next growth" so the derivation stays a pure
	# function of one field (population_for_food) with no second state to keep in sync.
	var food_gain := dummy_food_per_turn(population)
	var before := population_for_food(state.city_food[index])
	state.city_food[index] += food_gain
	if population_for_food(state.city_food[index]) != before:
		# On growth, reset the food counter to the new size's base so the cost of the NEXT size
		# is paid from zero. Without this, one turn of surplus food could carry a city up
		# several sizes at once, which is not the intended placeholder behaviour.
		state.city_food[index] = (population_for_food(state.city_food[index]) - 1) * DUMMY_FOOD_TO_GROW
	return population_for_food(state.city_food[index])
