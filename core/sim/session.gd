# A single-player game session: owns a GameState, drives the turn pipeline, exposes actions.
#
# This is the "one-player game session" of the hello world, and it sits in `core/` because it is
# the thing a view, an AI and a test all need to share. It is NOT a screen and holds no Node: a
# session is sim-side plumbing, and `view/` reads it while never writing to it.
#
# What it is deliberately not:
#
#   - Not a rules engine. It owns no rules; `TurnPipeline` and `CityRules` do.
#   - Not a network peer. Lockstep is `core/net/` (build-order phases 5-6); this is the local
#     half those phases will wrap, which is why it exposes `apply_local` rather than sending
#     anything.
#   - Not authoritative over the view. The view may call `request_*`, which goes through
#     validate -> apply exactly like any other caller, so there is no path that mutates state
#     without an Action (AGENTS.md section 0).
#
# The session is the seam for build-order phase 4's `ActionApi`: an AI will be handed one of
# these and be unable to tell it from a human's input path.

class_name GameSession
extends RefCounted

# Emitted after any state change, so a view can refresh. Signals live in the VIEW layer
# (AGENTS.md section 0: "Sim never emits signals"), so this signal is on the session rather than
# on GameState, and the session is view-adjacent plumbing rather than part of the state itself.
# A future net peer would drive the same path with no signal at all.
signal state_changed(reason: StringName)

# Reasons passed to `state_changed`, so a view can react narrowly instead of redrawing blindly.
const REASON_LOADED := &"loaded"
const REASON_UNIT_CREATED := &"unit_created"
const REASON_UNIT_MOVED := &"unit_moved"
const REASON_CITY_FOUNDED := &"city_founded"
const REASON_TURN_ENDED := &"turn_ended"

const RULESET_PATH := "res://data/rulesets/provincia/ruleset.json"
const MAP_PATH := "res://data/maps/test_map.json"

# The starting settler's position, from the hello-world scenario.
const START_X := 5
const START_Y := 5

# The human's player id. Player 0 until a player list exists (build-order phase 6).
const LOCAL_PLAYER := 0

var state: GameState = null
var ruleset: Ruleset = null
var turn: int = 1
var local_player: int = LOCAL_PLAYER

# The last failure a request produced, as a GameAction error code, or OK. A view reads this to
# explain a refused action; the sim never depends on it, and it is not part of the state.
var last_error: int = GameAction.OK

# Where the game was loaded from, for a save/load path that does not exist yet.
var ruleset_path: String = RULESET_PATH
var map_path: String = MAP_PATH

# A monotonically increasing seq, assigned by this session because there is no command queue yet
# (build-order phase 5). It starts high enough not to collide with the scenario's seed action.
var _seq: int = 1


# Builds a session with an empty state. Use `new_game` for a playable one.
func _init() -> void:
	pass


# Loads the ruleset and map and creates the starting position. Returns "" on success, or a
# one-line reason. A session that failed to start must not be used: `state` is null.
func new_game() -> String:
	var ruleset_result := RulesetLoader.load_ruleset(ruleset_path)
	if not ruleset_result.ok:
		return ruleset_result.error
	ruleset = ruleset_result.ruleset

	var map_result := RulesetLoader.load_map(map_path, ruleset)
	if not map_result.ok:
		return map_result.error

	state = GameState.new()
	state.ruleset = ruleset
	state.load_map_into(map_result.map)
	turn = 1
	last_error = GameAction.OK

	# The local player's nation. There is no lobby or civilisation-select yet (build-order phase
	# 6), so the hello world's scenario picks the first nation the ruleset declares and assigns
	# it to player 0. This is scenario glue of the same kind as the starting settler below, and
	# it is why it is here rather than in `GameState` -- a real game would assign nations at
	# lobby time and could just as well let two human players pick from the list.
	#
	# Note it is NOT an Action: nations are lobby-time setup, not a turn-time order, and there is
	# no player yet who could have ordered it. The assignment is still deterministic (the first
	# declared nation), so it cannot diverge between peers.
	if ruleset.nation_count > 0:
		state.player_nation[local_player] = ruleset.BASE_NATION

	# The starting settler, placed through the action pipeline rather than injected: the same
	# path a player's CREATE_UNIT would take, so the scenario exercises the engine's own rules.
	var settler_type := ruleset.unit_id("SETTLER")
	if settler_type == Ruleset.NO_ENTITY:
		return "ruleset has no SETTLER unit"
	var seed_action := GameAction.create_unit(local_player, settler_type, START_X, START_Y)
	seed_action.seq = 0
	if validate(seed_action) != GameAction.OK:
		return "could not place the starting settler at %d,%d" % [START_X, START_Y]
	if not apply(seed_action):
		return "placing the starting settler failed to apply"

	state_changed.emit(REASON_LOADED)
	return ""


# --- reads ------------------------------------------------------------------------------

# The interned id of a unit type by name. A convenience for the view and for tests; a hot path
# would hold the id it was given rather than re-resolving a string.
func unit_type_id(name: String) -> int:
	if ruleset == null:
		return Ruleset.NO_ENTITY
	return ruleset.unit_id(name)


# Every live unit as handles, ascending by slot. The order is fixed, so a view that iterates
# this gets a stable draw order and a selection that does not jump between frames.
func live_units() -> PackedInt32Array:
	var found := PackedInt32Array()
	if state == null:
		return found
	for index in GameState.MAX_UNITS:
		if state.unit_alive[index] == 1:
			found.append(GameState.make_handle(index, state.unit_generation[index]))
	return found


func live_cities() -> PackedInt32Array:
	var found := PackedInt32Array()
	if state == null:
		return found
	for index in GameState.MAX_CITIES:
		if state.city_alive[index] == 1:
			found.append(GameState.make_handle(index, state.city_generation[index]))
	return found


# The city on a cell, or NO_CITY. Thin passthrough so a view does not reach into GameState.
func city_at(x: int, y: int) -> int:
	if state == null:
		return GameState.NO_CITY
	return state.city_at(x, y)


# A one-line description of a unit, for a status line or a tooltip. View-facing text, built
# from interned ids and the ruleset's key list -- the only place a unit's name becomes a string.
func describe_unit(handle: int) -> String:
	if state == null or not state.unit_is_alive(handle):
		return "no unit"
	var index := GameState.handle_index(handle)
	var type_id: int = state.unit_type[index]
	var local := ruleset.unit_local(type_id) if ruleset != null else Ruleset.NO_ENTITY
	var type_name := "unit %d" % type_id
	if local != Ruleset.NO_ENTITY:
		var keys: Array = ruleset.keys_by_category.get("unit", [])
		if local < keys.size():
			type_name = str(keys[local])
	return "%s at %d,%d  mp %d/%d" % [
		type_name,
		state.unit_x[index],
		state.unit_y[index],
		state.unit_mp[index],
		state.unit_mp_max[index],
	]


# --- action path ------------------------------------------------------------------------

# Validates without applying. A view calls this to grey out an illegal order before the player
# commits it; it must never mutate, which is what makes that safe.
func validate(action: GameAction) -> int:
	if state == null:
		return GameAction.ERR_UNKNOWN_ACTION
	return TurnPipeline.validate(state, action)


# Applies an action and emits `state_changed`. Refuses an action that does not validate, so the
# ONLY way this session changes state is through a legal Action -- there is no force flag, and
# deliberately so.
func apply(action: GameAction) -> bool:
	if state == null:
		return false
	var code := validate(action)
	last_error = code
	if code != GameAction.OK:
		return false
	var ok := TurnPipeline.apply(state, action)
	if ok:
		state_changed.emit(_reason_for(action))
	return ok


# --- player requests --------------------------------------------------------------------
#
# What a view calls. Each returns a GameAction error code (OK on success), so a caller can show
# the reason rather than guessing. These build an Action and go through `apply` like anything
# else -- no shortcuts, which is the point.

func request_move_unit(handle: int, direction: int) -> int:
	var action := GameAction.move_unit(local_player, handle, direction)
	action.seq = _next_seq()
	if not apply(action):
		return last_error
	return GameAction.OK


func request_found_city(handle: int) -> int:
	var action := GameAction.found_city(local_player, handle)
	action.seq = _next_seq()
	if not apply(action):
		return last_error
	return GameAction.OK


func request_create_unit(type_id: int, x: int, y: int) -> int:
	var action := GameAction.create_unit(local_player, type_id, x, y)
	action.seq = _next_seq()
	if not apply(action):
		return last_error
	return GameAction.OK


# Ends the local player's turn: runs the pipeline's upkeep, then refreshes movement. The action
# batch is empty because a human's orders are applied as they are given; an AI peer would build a
# batch and hand it to `run_batch` instead.
func request_end_turn() -> int:
	var batch: Array[GameAction] = [GameAction.end_turn(local_player)]
	var ordered := TurnPipeline.run_turn(state, local_player, batch)
	turn += 1
	last_error = GameAction.OK if ordered > 0 else GameAction.ERR_UNKNOWN_ACTION
	state_changed.emit(REASON_TURN_ENDED)
	return last_error


# Runs a batch through the pipeline. This is the entry point an AI or a network peer will use
# (AGENTS.md turn pipeline steps 2-4); a human's requests above are the degenerate case of a
# batch of one. Returns the number of actions applied.
func run_batch(actions: Array[GameAction]) -> int:
	if state == null:
		return 0
	var applied := TurnPipeline.run_turn(state, local_player, actions)
	if applied > 0:
		state_changed.emit(REASON_TURN_ENDED)
	return applied


# The per-turn checkpoint hash, for a desync comparison (AGENTS.md section 9). Exposed here
# because the session is what knows the turn number.
func checkpoint() -> int:
	if state == null:
		return 0
	return Checkpoint.hash_state(state, turn)


# --- internals --------------------------------------------------------------------------

func _next_seq() -> int:
	_seq += 1
	return _seq


static func _reason_for(action: GameAction) -> StringName:
	match action.type:
		GameAction.TYPE_MOVE_UNIT:
			return REASON_UNIT_MOVED
		GameAction.TYPE_FOUND_CITY:
			return REASON_CITY_FOUNDED
		GameAction.TYPE_CREATE_UNIT:
			return REASON_UNIT_CREATED
		GameAction.TYPE_END_TURN:
			return REASON_TURN_ENDED
	return REASON_LOADED
