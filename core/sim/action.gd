# Action type, params and binary (de)serialization. The single unit of state change.
#
# AGENTS.md section 0: "ALL authoritative state mutation flows through Action -> validate ->
# apply. No back doors." That is why this file holds no mutation logic -- `validate` and
# `apply` live in `turn.gd` -- and why every writer of GameState in the whole project goes
# through the functions there, taking an Action.
#
# The shape is the frozen contract of AGENTS.md section 4:
#
#     var type: int
#     var actor: int          # player id
#     var params: Dictionary  # primitives + handles only
#     var seq: int            # assigned by command queue
#
# `params` is a Dictionary because the contract says so, and it is the one Dictionary the sim
# legitimately holds. The determinism obligation that comes with it is discharged by never
# ITERATING it: every read is by an explicit key, and the serialized form below walks a fixed
# key list in a fixed order. A Dictionary's own iteration order is not something this engine
# may depend on (AGENTS.md section 0, determinism.md "Dictionary iteration").
#
# Params are primitives and handles ONLY. No object references, no ruleset resources, no
# strings: a unit is referred to by its handle, a direction by its index, a ruleset entity by
# its interned integer id. That is what makes an Action loggable, hashable, and identical on
# two machines.

class_name GameAction
extends RefCounted

# Action types. Append only: these integers cross the wire and live in a replay log, so
# renumbering one would reinterpret an existing log rather than reject it.
const TYPE_NONE := 0
const TYPE_MOVE_UNIT := 1
const TYPE_FOUND_CITY := 2
const TYPE_CREATE_UNIT := 3
const TYPE_END_TURN := 4

# Param keys. String keys in a Dictionary, which is fine -- this is a load-time and
# once-per-action structure, not a per-cell hot path, and AGENTS.md section 0's "strings never
# appear in hot paths" is about grids and the wire, neither of which sees a key here. The
# WIRE form below is integers only.
const P_UNIT := &"unit"           # int handle
const P_DIR := &"dir"             # int direction index 0..7
const P_X := &"x"                 # int playable x
const P_Y := &"y"                 # int playable y
const P_UNIT_TYPE := &"unit_type" # int interned ruleset unit id
const P_PLAYER := &"player"       # int player id
const P_CITY := &"city"           # int handle, set by apply for FOUND_CITY

# Directions, 8-way, matching a padded square grid (AGENTS.md section 2). Index order is the
# packed direction code and must not be reordered: it appears in serialized actions.
const DIR_COUNT := 8

# Failure codes returned by `validate`. OK is 0 so a bare truthiness test is correct, and every
# nonzero code is a distinct, testable reason.
const OK := 0
const ERR_UNKNOWN_ACTION := 1
const ERR_NO_SUCH_UNIT := 2
const ERR_NOT_YOUR_UNIT := 3
const ERR_NO_MOVEMENT := 4
const ERR_OUT_OF_BOUNDS := 5
const ERR_BAD_DIRECTION := 6
const ERR_CANNOT_FOUND_CITY := 7
const ERR_TILE_OCCUPIED := 8
const ERR_TOO_CLOSE_TO_CITY := 9
const ERR_UNKNOWN_UNIT_TYPE := 10
const ERR_UNIT_TABLE_FULL := 11
const ERR_CITY_TABLE_FULL := 12
const ERR_NOT_YOUR_TURN := 13
const ERR_BAD_TERRAIN := 14
const ERR_MISSING_PARAM := 15

var type: int = TYPE_NONE
var actor: int = -1
var params: Dictionary = {}
var seq: int = 0


func _init(action_type: int = TYPE_NONE, action_actor: int = -1) -> void:
	type = action_type
	actor = action_actor


# --- construction helpers ------------------------------------------------------------------
#
# One factory per action type, so a call site cannot misspell a param key. Each returns an
# Action with `actor` set; `seq` is assigned later by the command queue (AGENTS.md section 4).

static func move_unit(owner: int, unit: int, dir: int) -> GameAction:
	var a := new(TYPE_MOVE_UNIT, owner)
	a.params[P_UNIT] = unit
	a.params[P_DIR] = dir
	return a


static func found_city(owner: int, unit: int) -> GameAction:
	var a := new(TYPE_FOUND_CITY, owner)
	a.params[P_UNIT] = unit
	return a


static func create_unit(owner: int, unit_type_id: int, x: int, y: int) -> GameAction:
	var a := new(TYPE_CREATE_UNIT, owner)
	a.params[P_UNIT_TYPE] = unit_type_id
	a.params[P_X] = x
	a.params[P_Y] = y
	return a


static func end_turn(owner: int) -> GameAction:
	return new(TYPE_END_TURN, owner)


# --- param reads ---------------------------------------------------------------------------
#
# Reads are by explicit key and return a declared default when absent, so a malformed action is
# a validate failure (ERR_MISSING_PARAM where it matters) rather than a crash. These never
# iterate `params`.

func param_int(key: StringName, default_value: int = 0) -> int:
	return int(params.get(key, default_value))


func has_param(key: StringName) -> bool:
	return params.has(key)


# A one-line description, for test failures and debug dumps. Never called in a sim path, and
# never serialized: the wire form is integers only.
func describe() -> String:
	match type:
		TYPE_MOVE_UNIT:
			return "MOVE_UNIT(actor=%d unit=%d dir=%d)" % [actor, param_int(P_UNIT), param_int(P_DIR)]
		TYPE_FOUND_CITY:
			return "FOUND_CITY(actor=%d unit=%d)" % [actor, param_int(P_UNIT)]
		TYPE_CREATE_UNIT:
			return "CREATE_UNIT(actor=%d type=%d at=%d,%d)" % [
				actor, param_int(P_UNIT_TYPE), param_int(P_X), param_int(P_Y),
			]
		TYPE_END_TURN:
			return "END_TURN(actor=%d)" % actor
	return "ACTION(type=%d actor=%d)" % [type, actor]


# --- binary form ---------------------------------------------------------------------------
#
# Hand-written flat binary (AGENTS.md section 12: "Network: hand-written binary, flat typed
# buffers. JSON is for debug dumps"). Deliberately not `var_to_bytes` over the Dictionary:
# that would put a Dictionary's key ordering and Godot's own encoding on the wire, so the
# bytes would depend on the engine version rather than on this schema.
#
# Layout, little-endian throughout:
#
#   [0]      type   (u8)
#   [1..4]   actor  (i32)
#   [5..8]   seq    (i32)
#   [9..]    payload, fixed width per action type:
#
#     MOVE_UNIT    unit i32, dir i32                  (8 bytes)
#     FOUND_CITY   unit i32                           (4)
#     CREATE_UNIT  unit_type i32, x i32, y i32        (12)
#     END_TURN     -                                  (0)
#
# Fixed width per type rather than a length prefix: a payload's size is a property of its type,
# so a length field would be a second source of truth that could disagree with it.

const HEADER_BYTES := 9


static func serialize(a: GameAction) -> PackedByteArray:
	var out := PackedByteArray()
	out.resize(HEADER_BYTES)
	out.encode_u8(0, a.type & 0xFF)
	out.encode_s32(1, a.actor)
	out.encode_s32(5, a.seq)
	match a.type:
		TYPE_MOVE_UNIT:
			_append_s32(out, a.param_int(P_UNIT))
			_append_s32(out, a.param_int(P_DIR))
		TYPE_FOUND_CITY:
			_append_s32(out, a.param_int(P_UNIT))
		TYPE_CREATE_UNIT:
			_append_s32(out, a.param_int(P_UNIT_TYPE))
			_append_s32(out, a.param_int(P_X))
			_append_s32(out, a.param_int(P_Y))
		TYPE_END_TURN:
			pass
		_:
			# An unknown type serializes as its header alone; `deserialize` will produce an
			# action that validate rejects, which is the honest outcome for a type this build
			# does not know.
			pass
	return out


static func deserialize(bytes: PackedByteArray) -> GameAction:
	if bytes.size() < HEADER_BYTES:
		return null
	var a := GameAction.new(bytes.decode_u8(0), bytes.decode_s32(1))
	a.seq = bytes.decode_s32(5)
	var offset := HEADER_BYTES
	match a.type:
		TYPE_MOVE_UNIT:
			if bytes.size() < offset + 8:
				return null
			a.params[P_UNIT] = bytes.decode_s32(offset)
			a.params[P_DIR] = bytes.decode_s32(offset + 4)
		TYPE_FOUND_CITY:
			if bytes.size() < offset + 4:
				return null
			a.params[P_UNIT] = bytes.decode_s32(offset)
		TYPE_CREATE_UNIT:
			if bytes.size() < offset + 12:
				return null
			a.params[P_UNIT_TYPE] = bytes.decode_s32(offset)
			a.params[P_X] = bytes.decode_s32(offset + 4)
			a.params[P_Y] = bytes.decode_s32(offset + 8)
		TYPE_END_TURN:
			pass
	return a


static func _append_s32(out: PackedByteArray, value: int) -> void:
	var at := out.size()
	out.resize(at + 4)
	out.encode_s32(at, value)


# Canonical ordering key for a batch (AGENTS.md turn pipeline step 3: "host sorts by actor,
# then seq"). Packed into one int so a plain ascending integer sort IS the ordering and no
# comparator can introduce a tie-break that differs between peers.
func order_key() -> int:
	return ((actor & 0xFFFF) << 32) | (seq & 0xFFFFFFFF)
