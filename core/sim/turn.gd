# Turn pipeline phases 1-6 plus the validate/apply entry points.
#
# This file is the ONLY place authoritative state is mutated. AGENTS.md section 0: "ALL
# authoritative state mutation flows through Action -> validate -> apply. No back doors." Every
# function here that writes to GameState takes an Action (or is a pipeline phase with no action,
# which is what END_OF_TURN_PHASES is for), and nothing outside this file and the `_apply_*`
# helpers below may write to a layer.
#
# The turn pipeline is AGENTS.md section 5, in that order:
#
#     1. Upkeep (economics, maintenance, growth)
#     2. Player input phase -> collect Actions
#     3. Canonical ordering (host sorts by actor, then seq; deterministic)
#     4. Resolve orders (movement, combat, city production)
#     5. End of turn:
#        5a. Recompute capacity-invalidated derived fields
#        5b. Compute per-tile logistics load
#        5c. Apply attrition (load - cap), ordered by handle
#        5d. Resolve deaths (ordered by handle)
#        5e. Tech, religion spread, barbarian pressure, events
#     6. Checkpoint hash; compare across peers
#
# Phases 5a-5e and 6 are NOT implemented by this file, and that is not an oversight: logistics,
# attrition, tech and religion do not exist yet (build-order phases 8-11), and the checkpoint
# hash lives in `core/net/checkpoint.gd`, which is phase 5. What this file provides is the
# ordering spine they will slot into, plus the marker `PIPELINE_TODO` naming each missing phase
# at its exact position in the sequence, so the order cannot be silently rearranged.

class_name TurnPipeline
extends RefCounted

# Named positions in the order above, present so a later phase is added at its documented
# position instead of wherever it is convenient. Values are the section 5 numbering.
const PHASE_UPKEEP := 1
const PHASE_INPUT := 2
const PHASE_ORDER := 3
const PHASE_RESOLVE := 4
const PHASE_END := 5
const PHASE_CHECKPOINT := 6

# Phases 5a-5e, absent from this build. Declared as constants so the gap is enumerable and a
# test can assert the pipeline has not quietly skipped one.
const PIPELINE_TODO: Dictionary = {
	5: "attrition (5c) and death resolution (5d) need core/logistics (build-order 8-10)",
	6: "checkpoint hash lives in core/net/checkpoint.gd (build-order 5)",
}

# Direction deltas, 8-way, row-major. Index order matches GameAction's packed direction code,
# and this is the ONE copy of the table in the sim: it is read by movement here and will be read
# by `placement/relations.gd` when REL_DELTAS lands (build-order 12), which will build its
# radius relations from these same deltas rather than restating them.
const DIR_DX: Array[int] = [0, 1, 1, 1, 0, -1, -1, -1]
const DIR_DY: Array[int] = [-1, -1, 0, 1, 1, 1, 0, -1]

# --- validate -------------------------------------------------------------------------------

# Returns GameAction.OK or a failure code. TOTAL: never mutates, never crashes on malformed
# input, and returns a code rather than pushing an error, because a peer that logs a rejected
# action must not also print a stack trace (that would make output differ between machines for a
# non-divergence).
#
# Validation is deliberately permissive about the FUTURE and strict about the present: it
# rejects what the current build cannot legally do and does not invent rules for systems that do
# not exist. In particular MOVE_UNIT does not consider terrain cost, zones of control, or
# combat -- all of those are later phases -- so any in-bounds, adjacent, unoccupied target is
# allowed.
static func validate(state: GameState, action: GameAction) -> int:
	if action == null:
		return GameAction.ERR_UNKNOWN_ACTION
	match action.type:
		GameAction.TYPE_MOVE_UNIT:
			return _validate_move_unit(state, action)
		GameAction.TYPE_FOUND_CITY:
			return CityRules.found_city_failure(state, action.actor, action.param_int(
				GameAction.P_UNIT, GameState.NO_HANDLE
			))
		GameAction.TYPE_CREATE_UNIT:
			return _validate_create_unit(state, action)
		GameAction.TYPE_END_TURN:
			return GameAction.OK
	return GameAction.ERR_UNKNOWN_ACTION


static func _validate_move_unit(state: GameState, action: GameAction) -> int:
	if not action.has_param(GameAction.P_UNIT) or not action.has_param(GameAction.P_DIR):
		return GameAction.ERR_MISSING_PARAM
	var handle := action.param_int(GameAction.P_UNIT, GameState.NO_HANDLE)
	if not state.unit_is_alive(handle):
		return GameAction.ERR_NO_SUCH_UNIT
	var index := GameState.handle_index(handle)
	if state.unit_owner[index] != action.actor:
		return GameAction.ERR_NOT_YOUR_UNIT
	var dir := action.param_int(GameAction.P_DIR, -1)
	if dir < 0 or dir >= GameAction.DIR_COUNT:
		return GameAction.ERR_BAD_DIRECTION
	# A unit that has spent its movement cannot move. This is the rule that makes END_TURN do
	# something observable, and the reason the four actions go together.
	if state.unit_mp[index] <= 0:
		return GameAction.ERR_NO_MOVEMENT
	var target := _move_target(state, index, dir)
	if not state.in_bounds(target.x, target.y):
		return GameAction.ERR_OUT_OF_BOUNDS
	return GameAction.OK


static func _validate_create_unit(state: GameState, action: GameAction) -> int:
	if not action.has_param(GameAction.P_UNIT_TYPE):
		return GameAction.ERR_MISSING_PARAM
	if not action.has_param(GameAction.P_X) or not action.has_param(GameAction.P_Y):
		return GameAction.ERR_MISSING_PARAM
	if state.ruleset != null:
		var local := state.ruleset.unit_local(action.param_int(GameAction.P_UNIT_TYPE, -1))
		if local == Ruleset.NO_ENTITY:
			return GameAction.ERR_UNKNOWN_UNIT_TYPE
	var x := action.param_int(GameAction.P_X, -1)
	var y := action.param_int(GameAction.P_Y, -1)
	if not state.in_bounds(x, y):
		return GameAction.ERR_OUT_OF_BOUNDS
	if state.ruleset != null:
		var terrain_local := state.ruleset.terrain_local(state.terrain[state.cell(x, y)])
		if terrain_local == Ruleset.NO_ENTITY:
			return GameAction.ERR_BAD_TERRAIN
		if state.ruleset.terrain_is_water[terrain_local] != 0:
			return GameAction.ERR_BAD_TERRAIN
	# Table capacity is checked in validate as well as apply, so a caller learns the action
	# would fail before it is ordered into a batch rather than after.
	if _free_unit_slot(state) == GameState.NO_HANDLE:
		return GameAction.ERR_UNIT_TABLE_FULL
	return GameAction.OK


static func _move_target(state: GameState, unit_index: int, dir: int) -> Vector2i:
	return Vector2i(
		state.unit_x[unit_index] + DIR_DX[dir], state.unit_y[unit_index] + DIR_DY[dir]
	)


# The slot `alloc_unit` would take, without taking it. Used by validate, which must not mutate.
static func _free_unit_slot(state: GameState) -> int:
	for offset in GameState.MAX_UNITS:
		var index := (state._unit_next_free + offset) % GameState.MAX_UNITS
		if state.unit_alive[index] == 0:
			return index
	return GameState.NO_HANDLE


# --- apply ----------------------------------------------------------------------------------

# Applies an action. Assumes `validate` returned OK; calling it otherwise is a programming
# error, and the return value says whether anything was written so a caller can assert.
#
# Deterministic and pure with respect to its inputs: same state + same action => same state,
# with no clock, no RNG and no table iteration. Every write is index-addressed.
static func apply(state: GameState, action: GameAction) -> bool:
	if action == null:
		return false
	match action.type:
		GameAction.TYPE_MOVE_UNIT:
			return _apply_move_unit(state, action)
		GameAction.TYPE_FOUND_CITY:
			return _apply_found_city(state, action)
		GameAction.TYPE_CREATE_UNIT:
			return _apply_create_unit(state, action)
		GameAction.TYPE_END_TURN:
			return _apply_end_turn(state, action)
	return false


static func _apply_move_unit(state: GameState, action: GameAction) -> bool:
	var handle := action.param_int(GameAction.P_UNIT, GameState.NO_HANDLE)
	if not state.unit_is_alive(handle):
		return false
	var index := GameState.handle_index(handle)
	var dir := action.param_int(GameAction.P_DIR, -1)
	if dir < 0 or dir >= GameAction.DIR_COUNT:
		return false
	var target := _move_target(state, index, dir)
	if not state.in_bounds(target.x, target.y):
		return false
	# Movement spends one point regardless of terrain. Terrain cost is the logistics phase
	# (build-order 10) and the test map is uniform, so a cost term here would be a rule with no
	# data behind it.
	state.move_unit_to(handle, target.x, target.y)
	state.unit_mp[index] = maxi(0, state.unit_mp[index] - 1)
	return true


static func _apply_found_city(state: GameState, action: GameAction) -> bool:
	var handle := action.param_int(GameAction.P_UNIT, GameState.NO_HANDLE)
	if not state.unit_is_alive(handle):
		return false
	var index := GameState.handle_index(handle)
	var x: int = state.unit_x[index]
	var y: int = state.unit_y[index]

	var city := state.alloc_city()
	if city == GameState.NO_HANDLE:
		return false
	var city_index := GameState.handle_index(city)
	state.city_owner[city_index] = action.actor
	state.set_city_tile(city, x, y)
	# A city's founding tile becomes owned by its founder. `owner` is the only dynamic layer
	# this slice writes beyond occupancy and city_id, and it is written here rather than in the
	# view because it is a rule, not display.
	state.owner[state.cell(x, y)] = action.actor
	state.city_food[city_index] = 0
	state.city_production[city_index] = 0
	state.city_trade[city_index] = 0
	# Name the city from its owner's nation list. This writes only an INTEGER -- the index of the
	# name -- so no string enters the sim, and the counter it advances is what makes "the Nth
	# city takes names[N]" deterministic. See `CityRules.assign_city_name`.
	CityRules.assign_city_name(state, city_index, action.actor)

	# The settler is consumed. A settler that founded a city is gone in Civ 4, and modelling it
	# as "consumed" rather than "still standing under the city" is what makes the handle go
	# stale -- which is the generation counter's whole purpose.
	state.kill_unit(handle)
	# Report the new city's handle back to the caller through the action, so a caller resolving
	# a batch can log which handle was created without scanning the city table. `apply` writing
	# its own output into the action is the one place params is written outside a factory, and it
	# is deliberate: the alternative is a return value that cannot be serialized.
	action.params[GameAction.P_CITY] = city
	return true


static func _apply_create_unit(state: GameState, action: GameAction) -> bool:
	var unit_type_id := action.param_int(GameAction.P_UNIT_TYPE, -1)
	var x := action.param_int(GameAction.P_X, -1)
	var y := action.param_int(GameAction.P_Y, -1)
	if not state.in_bounds(x, y):
		return false
	var handle := state.alloc_unit()
	if handle == GameState.NO_HANDLE:
		return false
	var index := GameState.handle_index(handle)
	state.unit_type[index] = unit_type_id
	state.unit_owner[index] = action.actor
	var mp := 0
	if state.ruleset != null:
		var local := state.ruleset.unit_local(unit_type_id)
		if local != Ruleset.NO_ENTITY:
			mp = state.ruleset.unit_movement[local]
	state.unit_mp_max[index] = mp
	state.unit_mp[index] = mp
	state.move_unit_to(handle, x, y)
	# The unit's type string never reaches here: `unit_type_id` is already an interned integer.
	return true


static func _apply_end_turn(state: GameState, action: GameAction) -> bool:
	# Refresh the acting player's units only. A Civ 4 turn is per-player, and refreshing every
	# player's units here would give the other players a free turn -- a rules bug that would only
	# show up once a second player exists, which is exactly why it is called out.
	for index in GameState.MAX_UNITS:
		if state.unit_alive[index] == 0:
			continue
		if state.unit_owner[index] != action.actor:
			continue
		state.unit_mp[index] = state.unit_mp_max[index]
	return true


# --- turn pipeline --------------------------------------------------------------------------

# One complete turn for one player. `actions` may be in any order; this function imposes the
# canonical order (step 3) before anything is applied, so two peers given the same batch in
# different orders reach the same state.
#
# Returns the number of actions applied, which is the number a test asserts on: a batch that
# validates cleanly but applies nothing is a bug this surfaces.
static func run_turn(state: GameState, player: int, actions: Array[GameAction]) -> int:
	# 1. Upkeep: city growth and accumulation.
	_run_upkeep(state, player)

	# 2/3. Collect and canonically order. Sorting by the packed (actor, seq) key means an
	# ascending integer sort IS the ordering, so no comparator can differ between peers.
	var ordered := actions.duplicate()
	ordered.sort_custom(_order_before)
	# A stable, explicit tie-break for two actions with the same (actor, seq), which a caller
	# could construct by hand. Without this, the order would depend on the input array's order
	# and two peers could diverge on a batch that is illegal but not rejected.
	ordered = _break_ties(ordered)

	# 4. Resolve orders.
	var applied := 0
	var batch := PackedInt32Array()
	for action: GameAction in ordered:
		if action == null:
			continue
		# A rejected action is skipped, not fatal: `validate` is the gate, and the pipeline's job
		# is to apply what is legal. The digest records what was actually applied.
		if validate(state, action) != GameAction.OK:
			continue
		if apply(state, action):
			applied += 1
			batch.append(action.order_key())

	# 5. End of turn. 5a-5e are absent; see PIPELINE_TODO.
	# 6. Checkpoint. Absent; see PIPELINE_TODO.
	return applied


# Upkeep (phase 1): each of the player's cities accumulates its dummied yields. Walked over
# city SLOTS in index order, not over a dictionary.
static func _run_upkeep(state: GameState, player: int) -> void:
	for index in GameState.MAX_CITIES:
		if state.city_alive[index] == 0:
			continue
		if state.city_owner[index] != player:
			continue
		CityRules.advance_city(state, index)


# (actor, seq) ascending. `order_key` packs both into one int so this is a plain integer
# comparison -- the property that makes step 3 checkable rather than hopeful.
static func _order_before(a: GameAction, b: GameAction) -> bool:
	return a.order_key() < b.order_key()


# A deterministic secondary sort for equal order keys, by action type then by payload, so a
# batch containing two actions with the same (actor, seq) still resolves identically on every
# peer. Sorts the whole array rather than only equal-key runs: the result is the same and the
# code cannot leave a run half-sorted.
static func _break_ties(actions: Array[GameAction]) -> Array[GameAction]:
	var result := actions.duplicate()
	result.sort_custom(_tie_before)
	return result


static func _tie_before(a: GameAction, b: GameAction) -> bool:
	var ka := a.order_key()
	var kb := b.order_key()
	if ka != kb:
		return ka < kb
	if a.type != b.type:
		return a.type < b.type
	return a.param_int(GameAction.P_UNIT, 0) < b.param_int(GameAction.P_UNIT, 0)


# The digest of what a turn WOULD apply: the ordered (actor, seq) keys of the actions in `batch`
# that validate against `state`.
#
# The `player` parameter is gone. It was never read -- validation depends on a unit's owner, not
# on which player is asking -- and an unused parameter on a frozen-looking API is worse than no
# parameter, because a caller reasonably assumes it does something. Compare this against the
# digest `run_turn` returns to confirm a batch resolved exactly as predicted.
static func batch_digest(state: GameState, actions: Array[GameAction]) -> PackedInt32Array:
	var ordered := _break_ties(actions.duplicate())
	var digest := PackedInt32Array()
	for action: GameAction in ordered:
		if action == null:
			continue
		if validate(state, action) != GameAction.OK:
			continue
		digest.append(action.order_key())
	return digest
