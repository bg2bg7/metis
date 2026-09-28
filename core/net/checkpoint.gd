# Per-turn checkpoint hash (CRC32 over dynamic layers). Cross-peer desync detection.
#
# AGENTS.md section 9: "Checkpoint: CRC32 over dynamic layers, every turn boundary. Compare
# across peers." This file implements exactly that and nothing more.
#
# Three obligations shape it, and each is why a naive implementation is wrong:
#
# 1. DYNAMIC TIER ONLY. The static layers (terrain, feature, resource, elevation, river_edges)
#    are hashed once at map load and assumed equal thereafter (layers.md section 3). Hashing
#    them every turn would be wasted work and, worse, would mean a desync in static data only
#    surfaced as a per-turn mismatch with no clue which tier diverged. Derived layers are not
#    hashed at all -- they are not stored, so there is nothing to hash.
#
# 2. A FIXED, EXPLICIT FIELD ORDER. The hash walks a written-down sequence of layers. It must
#    never iterate a Dictionary or rely on reflection over the object's fields, because either
#    would make the hash depend on something other than the state (AGENTS.md section 0, and
#    determinism.md's "Dictionary iteration: silent desync").
#
# 3. CRC32, NOT A HASH OF A STRING. No serialization to text anywhere on this path: a formatting
#    change in Godot's `str()` would silently invalidate every recorded hash across versions.
#
# The CRC implementation is the standard reflected CRC-32 (polynomial 0xEDB88320, the same one
# PNG and zip use), computed with a table built once. A table rather than bit-by-bit because
# this runs over every dynamic cell of the map every turn.

class_name Checkpoint
extends RefCounted

const CRC_POLY := 0xEDB88320
const CRC_INIT := 0xFFFFFFFF

# Built once, lazily. A static table is fine to memoize: it is a pure function of the polynomial
# and no simulation state reaches it.
static var _table: PackedInt32Array = PackedInt32Array()


# CRC32 over the dynamic tier of `state`, plus a turn number.
#
# The turn number is included so that the same state at two different turns does not produce the
# same hash: without it, a peer that failed to advance would agree with a peer that did, and the
# desync would hide until the state happened to differ.
static func hash_state(state: GameState, turn: int) -> int:
	if state == null:
		return 0
	_ensure_table()
	var crc := CRC_INIT

	# Dynamic layers, in the fixed order below. Each is hashed as its own typed buffer, and the
	# order is part of the hash's meaning -- reordering these lines invalidates every recorded
	# hash, so it is a deliberate act rather than a tidy-up.
	#
	# REMOVED (prototype stage): the `explored` layer used to be hashed here, between `visible`
	# and the unit table. It was deleted on purpose -- the no-fog-of-war rule (AGENTS.md section
	# 0, view.md) means nothing is ever unexplored, so the layer was vestigial. Doing it by
	# DELETION rather than by a reorder is what keeps the rule above true: the layers that
	# remain are still hashed in the order they always were, so nothing was reordered to make
	# room. There was no hash to invalidate: no save file exists and no recorded hash exists at
	# this stage, and `core/persist/save.gd` is a stub, so no schema bump or migrator was needed
	# for this change.
	crc = _hash_ints(crc, state.owner)
	crc = _hash_ints(crc, state.improvement)
	crc = _hash_ints(crc, state.route)
	crc = _hash_ints(crc, state.city_id)
	crc = _hash_longs(crc, state.visible)

	# The unit table. Only LIVE slots contribute, but their slot INDEX is hashed too, so a unit
	# that silently changed slot is caught even if the multiset of units is unchanged.
	crc = _hash_units(crc, state)

	# The city table, same treatment.
	crc = _hash_cities(crc, state)

	# The player table: each player's nation and how many cities they have founded. Hashed
	# because it is the cursor that decides the NEXT city's name, so two peers whose counters
	# disagree would hand different names to their next cities -- a genuine behavioural
	# divergence, not a cosmetic one.
	crc = _hash_players(crc, state)

	# The occupancy stack, derived-but-stored: it is a dynamic layer in layers.md and a desync in
	# it would desync movement, so it is hashed rather than trusted.
	crc = _hash_ints(crc, state.cell_first_unit)
	crc = _hash_ints(crc, state.unit_next)

	crc = _hash_int(crc, turn)
	return (crc ^ CRC_INIT) & 0xFFFFFFFF


# Hashes the STATIC tier: the map blob, once, at load. Returns a hash a lobby compares against
# its peers' before play starts (net.md: "exchange map blob ... Verify hashes match").
static func hash_static(state: GameState) -> int:
	if state == null:
		return 0
	_ensure_table()
	var crc := CRC_INIT
	# Dimensions first, so a map of the same bytes at a different size cannot collide.
	crc = _hash_int(crc, state.width)
	crc = _hash_int(crc, state.height)
	crc = _hash_int(crc, state.pad)
	crc = _hash_ints(crc, state.terrain)
	crc = _hash_ints(crc, state.feature)
	crc = _hash_ints(crc, state.resource)
	crc = _hash_ints(crc, state.elevation)
	crc = _hash_bytes(crc, state.river_edges)
	return (crc ^ CRC_INIT) & 0xFFFFFFFF


# Hashes the interned ruleset tables (ruleset-json.md: "hashes the interned integer tables, not
# the JSON text"). Whitespace, key order and comments in a ruleset file therefore cannot change
# the hash -- but reordering an entity's `keys` does, which is why that is forbidden.
static func hash_ruleset(ruleset: Ruleset) -> int:
	if ruleset == null:
		return 0
	_ensure_table()
	var crc := CRC_INIT
	crc = _hash_int(crc, ruleset.schema_version)
	# Category bases, over sorted keys: the one place a dictionary is touched, and it is sorted
	# so the result cannot depend on insertion order.
	var names: Array = ruleset.bases.keys()
	names.sort()
	for name: Variant in names:
		crc = _hash_int(crc, int(ruleset.bases[name]))
		crc = _hash_string(crc, str(name))
	# The interned integer tables themselves, which is what actually determines behaviour.
	crc = _hash_ints(crc, ruleset.terrain_is_water)
	crc = _hash_ints(crc, ruleset.terrain_has_river)
	crc = _hash_ints(crc, ruleset.unit_movement)
	crc = _hash_ints(crc, ruleset.unit_found_city)
	crc = _hash_ints(crc, ruleset.unit_logistics_cost)
	crc = _hash_ints(crc, ruleset.unit_roles)
	# The nation tables. The COUNTS are hashed but the name STRINGS are not, and the split is
	# deliberate rather than an omission:
	#
	#   - A count is behaviour. The sim's rule is "a nation's Nth city takes names[N]", so the
	#     count bounds which cities get a name at all -- two peers whose counts differ can reach
	#     different states, so the count belongs in the hash exactly like every other integer
	#     table above.
	#   - A name is presentation. The sim stores a name INDEX and never the text, so the same
	#     index means the same state on both peers no matter what either spells it. Hashing the
	#     strings would make two peers with cosmetically different name lists fail a lobby check
	#     for a difference that cannot change a single turn's outcome -- the same mistake as
	#     hashing a palette, which this file's palette rule forbids for the same reason. It also
	#     keeps the "only category NAMES reach `_hash_string`" property stated above true.
	crc = _hash_ints(crc, ruleset.nation_city_name_count)
	crc = _hash_int(crc, ruleset.min_city_distance)
	return (crc ^ CRC_INIT) & 0xFFFFFFFF


# A hex string, for logging and for the harness's RESULT line. Formatting is for humans and for
# comparison of two already-computed hashes; never hash a formatted string.
static func to_hex(value: int) -> String:
	return "%08X" % (value & 0xFFFFFFFF)


# --- the layers -----------------------------------------------------------------------------

static func _hash_units(crc: int, state: GameState) -> int:
	# A count first: a hash over only live slots would not distinguish "slot 7 died" from "slot 7
	# never existed" if the remaining payloads happened to match.
	var live := 0
	for index in GameState.MAX_UNITS:
		if state.unit_alive[index] == 1:
			live += 1
	crc = _hash_int(crc, live)
	for index in GameState.MAX_UNITS:
		if state.unit_alive[index] == 0:
			continue
		crc = _hash_int(crc, index)
		crc = _hash_int(crc, state.unit_generation[index])
		crc = _hash_int(crc, state.unit_type[index])
		crc = _hash_int(crc, state.unit_owner[index])
		crc = _hash_int(crc, state.unit_cell[index])
		crc = _hash_int(crc, state.unit_x[index])
		crc = _hash_int(crc, state.unit_y[index])
		crc = _hash_int(crc, state.unit_mp[index])
		crc = _hash_int(crc, state.unit_mp_max[index])
	return crc


static func _hash_cities(crc: int, state: GameState) -> int:
	var live := 0
	for index in GameState.MAX_CITIES:
		if state.city_alive[index] == 1:
			live += 1
	crc = _hash_int(crc, live)
	for index in GameState.MAX_CITIES:
		if state.city_alive[index] == 0:
			continue
		crc = _hash_int(crc, index)
		crc = _hash_int(crc, state.city_generation[index])
		crc = _hash_int(crc, state.city_owner[index])
		crc = _hash_int(crc, state.city_cell[index])
		crc = _hash_int(crc, state.city_x[index])
		crc = _hash_int(crc, state.city_y[index])
		# The dummied economy is state (it accumulates), so it is hashed. When it is replaced by
		# derived values, these three lines go and nothing else changes.
		crc = _hash_int(crc, state.city_food[index])
		crc = _hash_int(crc, state.city_production[index])
		crc = _hash_int(crc, state.city_trade[index])
		# The name INDEX, not the name. It is state that is fixed at founding and never changes,
		# so a peer that assigned the wrong one has diverged and must be caught here -- but the
		# text it resolves to is ruleset data, and hashing it would mean hashing a string, which
		# `hash_ruleset` above deliberately does not do.
		crc = _hash_int(crc, state.city_name_index[index])
	return crc


# The per-player nation and city-name cursor. A separate group from the city table because it is
# indexed by PLAYER, and it is hashed unconditionally over the whole fixed table -- including
# slots no player occupies -- so the hash cannot depend on how many players a game happens to
# have.
static func _hash_players(crc: int, state: GameState) -> int:
	for index in GameState.MAX_PLAYERS:
		crc = _hash_int(crc, state.player_nation[index])
		crc = _hash_int(crc, state.player_cities_founded[index])
	return crc


# --- the primitive --------------------------------------------------------------------------

static func _ensure_table() -> void:
	if _table.size() == 256:
		return
	_table.resize(256)
	for i in 256:
		var c := i
		for _bit in 8:
			if c & 1:
				c = (c >> 1) ^ CRC_POLY
			else:
				c >>= 1
		_table[i] = c & 0xFFFFFFFF


static func _crc_byte(crc: int, byte_value: int) -> int:
	return ((crc >> 8) ^ _table[(crc ^ byte_value) & 0xFF]) & 0xFFFFFFFF


static func _hash_int(crc: int, value: int) -> int:
	# Little-endian byte order, written out rather than relying on any packing helper: the hash
	# is compared across machines, so its byte order must be stated here and not inferred.
	crc = _crc_byte(crc, value & 0xFF)
	crc = _crc_byte(crc, (value >> 8) & 0xFF)
	crc = _crc_byte(crc, (value >> 16) & 0xFF)
	crc = _crc_byte(crc, (value >> 24) & 0xFF)
	return crc


static func _hash_ints(crc: int, values: PackedInt32Array) -> int:
	for v: int in values:
		crc = _hash_int(crc, v)
	return crc


static func _hash_longs(crc: int, values: PackedInt64Array) -> int:
	for v: int in values:
		crc = _hash_int(crc, v & 0xFFFFFFFF)
		crc = _hash_int(crc, (v >> 32) & 0xFFFFFFFF)
	return crc


static func _hash_bytes(crc: int, values: PackedByteArray) -> int:
	for v: int in values:
		crc = _crc_byte(crc, v & 0xFF)
	return crc


# Hashes a String by its UTF-8 bytes. Used ONLY for the ruleset's category NAMES, which is a
# fixed, tiny set at load. No string from a ruleset reaches the per-turn hash.
static func _hash_string(crc: int, value: String) -> int:
	var bytes := value.to_utf8_buffer()
	crc = _hash_int(crc, bytes.size())
	return _hash_bytes(crc, bytes)
