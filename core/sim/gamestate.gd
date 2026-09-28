# Authoritative simulation state: layer tiers, occupancy stacks, generational handles.
#
# The three-tier model of docs/architecture/layers.md is the architecture of this file, not a
# convention inside it. Static layers are written once at map load and never touched again;
# dynamic layers are the only thing a checkpoint hash covers and the only thing the wire ever
# carries as a delta; derived layers are recomputed and are deliberately ABSENT here, because
# a derived value that exists as a field is a derived value that can be stale.
#
# Determinism obligations this class carries (AGENTS.md section 0 and section 9):
#
#   - No floats. Every numeric field is an int or a packed int array.
#   - No Dictionary is iterated in a sim path. This class holds no Dictionary at all: every
#     grid and table is a packed int array indexed by a flat cell or a slot. `Ruleset` holds
#     string->id lookup dictionaries, but those are a load-time artifact and are read by key
#     only, never walked.
#   - Entities appear only as handles. A grid cell stores a handle, never a reference and never
#     a ruleset object, so a stale handle is detectably dead rather than a dangling pointer.
#
# Everything here is a plain RefCounted. AGENTS.md section 13: do not use `Node` for sim
# entities, and scenes are view-only.

class_name GameState
extends RefCounted

# Terrain id written into the padded margin. Matches the loader's SENTINEL and AGENTS.md
# section 2: it matches no selector, so padded neighbor iteration needs no bounds check.
const SENTINEL := -1

# Unit and city handles are (generation << 16) | index. AGENTS.md section 3.
const HANDLE_INDEX_BITS := 16
const HANDLE_INDEX_MASK := (1 << HANDLE_INDEX_BITS) - 1
const NO_HANDLE := -1

# Unit slots and city slots are pre-sized, not grown. A fixed ceiling keeps handle indices
# stable across a run, so a handle's index half never has to be remapped and a checkpoint hash
# over the unit table cannot change shape mid-game.
const MAX_UNITS := 256
const MAX_CITIES := 64

# Player slots. Small and fixed for the same reason as the unit and city tables: a player id is
# a stable index into per-player state, so the checkpoint hash cannot change shape mid-game.
# Eight is the Civ 4 ceiling and more than the hello world needs.
const MAX_PLAYERS := 8

# -1 in an owner or city layer, and "no player". Player 0 is the first real player.
const NO_PLAYER := -1
const NO_CITY := -1

# --- static tier: written at map load, immutable after ------------------------------------

var width: int = 0
var height: int = 0
var pad: int = 0
var padded_width: int = 0
var padded_height: int = 0

# Static layers. `terrain` is the only one the city-founding slice reads; the others exist
# because layers.md lists them in this tier and a padded grid wants them present so later
# phases have somewhere to write without changing the shape of a save.
var terrain: PackedInt32Array = PackedInt32Array()
var feature: PackedInt32Array = PackedInt32Array()
var resource: PackedInt32Array = PackedInt32Array()
var river_edges: PackedByteArray = PackedByteArray()
var elevation: PackedInt32Array = PackedInt32Array()

# --- dynamic tier: hashed every turn, deltaed on the wire ---------------------------------

var owner: PackedInt32Array = PackedInt32Array()
var improvement: PackedInt32Array = PackedInt32Array()
var route: PackedInt32Array = PackedInt32Array()
var city_id: PackedInt32Array = PackedInt32Array()
var visible: PackedInt64Array = PackedInt64Array()

# Occupancy: a linked-list stack per cell, not a per-cell id (layers.md section 3). The head is
# indexed by flat padded cell; `unit_next` threads the rest. Iteration is a while loop over the
# two arrays, which is why a cell can hold a stack without an allocation.
var cell_first_unit: PackedInt32Array = PackedInt32Array()
var unit_next: PackedInt32Array = PackedInt32Array()

# --- handle tables ------------------------------------------------------------------------

# Generational handles. `alive[i]` is whether slot i is live in the CURRENT generation;
# `generation[i]` is bumped every time slot i dies, which is what makes a stale handle fail to
# resolve instead of aliasing whoever moved into the slot next.
var unit_alive: PackedByteArray = PackedByteArray()
var unit_generation: PackedInt32Array = PackedInt32Array()
var city_alive: PackedByteArray = PackedByteArray()
var city_generation: PackedInt32Array = PackedInt32Array()

# Free-slot cursors. A monotonic cursor with a wrap-around scan, NOT a pop from a stack: the
# slot a unit reuses must depend only on the state that led there, never on allocation history.

# --- unit table ---------------------------------------------------------------------------

var unit_type: PackedInt32Array = PackedInt32Array()
var unit_owner: PackedInt32Array = PackedInt32Array()
var unit_cell: PackedInt32Array = PackedInt32Array()
var unit_x: PackedInt32Array = PackedInt32Array()
var unit_y: PackedInt32Array = PackedInt32Array()
var unit_mp: PackedInt32Array = PackedInt32Array()
var unit_mp_max: PackedInt32Array = PackedInt32Array()

# --- city table ---------------------------------------------------------------------------

var city_owner: PackedInt32Array = PackedInt32Array()
var city_cell: PackedInt32Array = PackedInt32Array()
var city_x: PackedInt32Array = PackedInt32Array()
var city_y: PackedInt32Array = PackedInt32Array()
# Dummied economy. Named, flat, and deliberately in one place so deleting them is one edit
# when tile/resource/citizen logic lands (see `core/sim/city.gd`). Storage is still generic:
# these are counts the city accumulates, not floats and not derived values.
var city_food: PackedInt32Array = PackedInt32Array()
var city_production: PackedInt32Array = PackedInt32Array()
var city_trade: PackedInt32Array = PackedInt32Array()

# Each city's NAME as an integer index into its owner's nation's `city_names` list, or NO_ENTITY
# for "this city has no name". The name TEXT is deliberately not here and never will be: storing
# a string would put one in a hashed field, which AGENTS.md section 0 forbids. The view turns
# this index into a display name by asking the ruleset (see `Ruleset.nation_city_name`), so a
# city's identity is an integer all the way to the renderer and becomes text only at the last
# possible moment.
var city_name_index: PackedInt32Array = PackedInt32Array()

# --- player table ---------------------------------------------------------------------------

# Which nation each player is running, as an interned ruleset nation id, or NO_ENTITY before a
# player has picked one. Two players can never hold the same nation, so a nation id identifies
# its player and the city-name sequence below needs no cross-player reconciliation.
var player_nation: PackedInt32Array = PackedInt32Array()

# How many cities each player has FOUNDED (not how many they still hold), which is the cursor
# into their nation's name list. A counter rather than a scan of live cities, and that is the
# whole design:
#
#   - It is append-only, so city 1 is always names[0] and city 2 is always names[1], no matter
#     which cities have since been captured, razed or kept. A name is fixed at founding and
#     never moves to another city.
#   - It is a single integer per player, so nothing has to be iterated and no dead-city edge
#     case can change the answer. A "lowest unused index" scan would depend on which cities are
#     currently alive, making a name depend on history in a way two peers could disagree about.
#   - It is bounded by the ruleset: `Ruleset.nation_city_name_count_of` caps it, and a player
#     past the end of their list founds an UNNAMED city rather than wrapping or failing.
#
# Per PLAYER rather than per nation, which is safe precisely because nations are exclusive -- a
# nation belongs to at most one player, so "this player's Nth city" and "this nation's Nth city"
# are the same city.
var player_cities_founded: PackedInt32Array = PackedInt32Array()

# The ruleset this state was built against, held so consumers get interned ids from one place.
# Not hashed and not serialized: it is static, and rulesets.md has the checkpoint hash the
# integer tables rather than the state carrying a copy of them.
var ruleset: Ruleset = null

# Free-slot cursors. A monotonic cursor with a wrap-around scan, NOT a pop from a stack: the
# slot a unit reuses must depend only on the state that led there, never on allocation history.
var _unit_next_free: int = 0
var _city_next_free: int = 0

# --- construction -------------------------------------------------------------------------

# Builds an empty state of the given playable size. Callers load a map into it with
# `load_map_into`; a state with unloaded layers is not valid to simulate.
func configure(map_width: int, map_height: int, map_pad: int) -> void:
	width = map_width
	height = map_height
	pad = map_pad
	padded_width = width + 2 * pad
	padded_height = height + 2 * pad
	var cells := padded_width * padded_height

	terrain.resize(cells)
	feature.resize(cells)
	resource.resize(cells)
	river_edges.resize(cells)
	elevation.resize(cells)
	owner.resize(cells)
	improvement.resize(cells)
	route.resize(cells)
	city_id.resize(cells)
	visible.resize(cells)
	cell_first_unit.resize(cells)
	terrain.fill(SENTINEL)
	feature.fill(SENTINEL)
	resource.fill(SENTINEL)
	river_edges.fill(0)
	elevation.fill(0)
	owner.fill(NO_PLAYER)
	improvement.fill(SENTINEL)
	route.fill(SENTINEL)
	city_id.fill(NO_CITY)
	visible.fill(0)
	cell_first_unit.fill(NO_HANDLE)

	unit_next.resize(MAX_UNITS)
	unit_alive.resize(MAX_UNITS)
	unit_generation.resize(MAX_UNITS)
	unit_type.resize(MAX_UNITS)
	unit_owner.resize(MAX_UNITS)
	unit_cell.resize(MAX_UNITS)
	unit_x.resize(MAX_UNITS)
	unit_y.resize(MAX_UNITS)
	unit_mp.resize(MAX_UNITS)
	unit_mp_max.resize(MAX_UNITS)
	unit_next.fill(NO_HANDLE)
	unit_alive.fill(0)
	unit_generation.fill(0)
	unit_type.fill(0)
	unit_owner.fill(NO_PLAYER)
	unit_cell.fill(SENTINEL)
	unit_x.fill(0)
	unit_y.fill(0)
	unit_mp.fill(0)
	unit_mp_max.fill(0)

	city_alive.resize(MAX_CITIES)
	city_generation.resize(MAX_CITIES)
	city_owner.resize(MAX_CITIES)
	city_cell.resize(MAX_CITIES)
	city_x.resize(MAX_CITIES)
	city_y.resize(MAX_CITIES)
	city_food.resize(MAX_CITIES)
	city_production.resize(MAX_CITIES)
	city_trade.resize(MAX_CITIES)
	city_name_index.resize(MAX_CITIES)
	city_alive.fill(0)
	city_generation.fill(0)
	city_owner.fill(NO_PLAYER)
	city_cell.fill(SENTINEL)
	city_x.fill(0)
	city_y.fill(0)
	city_food.fill(0)
	city_production.fill(0)
	city_trade.fill(0)
	city_name_index.fill(Ruleset.NO_ENTITY)

	player_nation.resize(MAX_PLAYERS)
	player_cities_founded.resize(MAX_PLAYERS)
	player_nation.fill(Ruleset.NO_ENTITY)
	player_cities_founded.fill(0)

	_unit_next_free = 0
	_city_next_free = 0


# Writes a loaded MapData into the static tier. The only writer of the static layers, and it
# runs once (layers.md: "Static layers are immutable after map load").
func load_map_into(map: RulesetLoader.MapData) -> void:
	configure(map.width, map.height, map.pad)
	terrain = map.terrain.duplicate()


# --- coordinate helpers (AGENTS.md section 2) ----------------------------------------------

# Flat index in the padded grid for a playable coordinate. Total: out-of-range coordinates
# land in the margin, which is SENTINEL terrain, so callers do not need to bound-check before
# a lookup. Bounds checks belong in `validate`, which must reject bad input rather than read it.
func cell(x: int, y: int) -> int:
	return (y + pad) * padded_width + (x + pad)


func coords(index: int) -> Vector2i:
	# Row-major unpacking: integer division is how a flat index becomes a row.
	@warning_ignore("integer_division")
	var y := index / padded_width - pad
	return Vector2i(index % padded_width - pad, y)


func in_bounds(x: int, y: int) -> bool:
	return x >= 0 and x < width and y >= 0 and y < height


# True when a flat index is a playable cell rather than padding. Used by anything that walks
# the padded grid and must skip the margin.
func is_playable(index: int) -> bool:
	var c := coords(index)
	return in_bounds(c.x, c.y)


# --- handles ------------------------------------------------------------------------------

static func make_handle(index: int, generation: int) -> int:
	return (generation << HANDLE_INDEX_BITS) | index


static func handle_index(handle: int) -> int:
	return handle & HANDLE_INDEX_MASK


static func handle_generation(handle: int) -> int:
	return handle >> HANDLE_INDEX_BITS


# --- units --------------------------------------------------------------------------------

# Allocates a unit slot and returns its handle, or NO_HANDLE when the table is full. The scan
# is a bounded wrap from a monotonic cursor, so slot choice is a pure function of state.
func alloc_unit() -> int:
	for _attempt in MAX_UNITS:
		var index := _unit_next_free
		_unit_next_free = (_unit_next_free + 1) % MAX_UNITS
		if unit_alive[index] == 0:
			unit_alive[index] = 1
			# Reset the slot's payload so nothing survives from its previous occupant, which
			# is the other half of what the generation counter promises a stale handle's owner.
			unit_type[index] = 0
			unit_owner[index] = NO_PLAYER
			unit_cell[index] = SENTINEL
			unit_x[index] = 0
			unit_y[index] = 0
			unit_mp[index] = 0
			unit_mp_max[index] = 0
			return make_handle(index, unit_generation[index])
	return NO_HANDLE


# Kills a unit and bumps its slot's generation, which is what makes every outstanding handle to
# it dead. Removing it from the occupancy stack is part of dying, not a separate step.
func kill_unit(handle: int) -> void:
	if not unit_is_alive(handle):
		return
	var index := handle_index(handle)
	_occupancy_remove(index)
	unit_alive[index] = 0
	unit_owner[index] = NO_PLAYER
	unit_cell[index] = SENTINEL
	unit_generation[index] = (unit_generation[index] + 1) & HANDLE_INDEX_MASK


func unit_is_alive(handle: int) -> bool:
	if handle == NO_HANDLE:
		return false
	var index := handle_index(handle)
	if index < 0 or index >= MAX_UNITS or unit_alive[index] == 0:
		return false
	return handle_generation(handle) == unit_generation[index]


# Appends a unit to its cell's occupancy stack. Prepend rather than append so the newest unit
# is at the head, but the ORDER of a stack is fixed by insertion and iteration is a linked-list
# walk, so it is deterministic either way; this choice is recorded because it is observable.
func _occupancy_add(index: int) -> void:
	var c: int = unit_cell[index]
	if c < 0 or c >= cell_first_unit.size():
		return
	unit_next[index] = cell_first_unit[c]
	cell_first_unit[c] = index


func _occupancy_remove(index: int) -> void:
	var c: int = unit_cell[index]
	if c < 0 or c >= cell_first_unit.size():
		return
	var current := cell_first_unit[c]
	if current == index:
		cell_first_unit[c] = unit_next[index]
	else:
		while current != NO_HANDLE:
			var following := unit_next[current]
			if following == index:
				unit_next[current] = unit_next[index]
				break
			current = following
	unit_next[index] = NO_HANDLE


# Moves a live unit to a cell, maintaining the occupancy stack. The one place unit position is
# written, so the stack and the position fields cannot disagree.
func move_unit_to(handle: int, x: int, y: int) -> void:
	var index := handle_index(handle)
	_occupancy_remove(index)
	unit_x[index] = x
	unit_y[index] = y
	unit_cell[index] = cell(x, y)
	_occupancy_add(index)


# Count of live units on a cell, by walking the stack. O(stack), not O(units).
func units_at(index: int) -> int:
	var count := 0
	var current := cell_first_unit[index]
	while current != NO_HANDLE:
		count += 1
		current = unit_next[current]
	return count


# The lowest-indexed live unit on a cell, or NO_HANDLE. "Lowest index" rather than "head of
# stack" is the deterministic tie-break AGENTS.md section 9 requires; the lowest flat cell
# index rule and this one are the same idea applied to a stack.
func first_unit_at(index: int) -> int:
	var best := NO_HANDLE
	var current := cell_first_unit[index]
	while current != NO_HANDLE:
		if best == NO_HANDLE or current < best:
			best = current
		current = unit_next[current]
	if best == NO_HANDLE:
		return NO_HANDLE
	return make_handle(best, unit_generation[best])


# All live units on a cell, as handles, ascending by slot index. Returns a packed array rather
# than a Dictionary or an untyped Array: AGENTS.md section 13 forbids untyped arrays in core.
func units_at_cell(index: int) -> PackedInt32Array:
	var found := PackedInt32Array()
	var current := cell_first_unit[index]
	while current != NO_HANDLE:
		found.append(make_handle(current, unit_generation[current]))
		current = unit_next[current]
	found.sort()
	return found


# --- cities -------------------------------------------------------------------------------

func alloc_city() -> int:
	for _attempt in MAX_CITIES:
		var index := _city_next_free
		_city_next_free = (_city_next_free + 1) % MAX_CITIES
		if city_alive[index] == 0:
			city_alive[index] = 1
			city_owner[index] = NO_PLAYER
			city_cell[index] = SENTINEL
			city_x[index] = 0
			city_y[index] = 0
			city_food[index] = 0
			city_production[index] = 0
			city_trade[index] = 0
			city_name_index[index] = Ruleset.NO_ENTITY
			return make_handle(index, city_generation[index])
	return NO_HANDLE


func kill_city(handle: int) -> void:
	if not city_is_alive(handle):
		return
	var index := handle_index(handle)
	city_alive[index] = 0
	city_owner[index] = NO_PLAYER
	city_cell[index] = SENTINEL
	city_generation[index] = (city_generation[index] + 1) & HANDLE_INDEX_MASK


func city_is_alive(handle: int) -> bool:
	if handle == NO_HANDLE:
		return false
	var index := handle_index(handle)
	if index < 0 or index >= MAX_CITIES or city_alive[index] == 0:
		return false
	return handle_generation(handle) == city_generation[index]


# Writes a city's position into the `city_id` layer. Paired with `clear_city_tile` so the layer
# and the city table cannot disagree about where a city is.
func set_city_tile(handle: int, x: int, y: int) -> void:
	var index := handle_index(handle)
	city_x[index] = x
	city_y[index] = y
	var c := cell(x, y)
	city_cell[index] = c
	city_id[c] = handle


func clear_city_tile(handle: int) -> void:
	var index := handle_index(handle)
	var c: int = city_cell[index]
	if c >= 0 and c < city_id.size() and city_id[c] == handle:
		city_id[c] = NO_CITY
	city_cell[index] = SENTINEL


# The city on a cell, or NO_CITY.
func city_at(x: int, y: int) -> int:
	if not in_bounds(x, y):
		return NO_CITY
	var found := city_id[cell(x, y)]
	return found if city_is_alive(found) else NO_CITY


# Live city count for a player. Walked over slots in index order; no dictionary is consulted.
func city_count(player: int) -> int:
	var count := 0
	for index in MAX_CITIES:
		if city_alive[index] == 1 and city_owner[index] == player:
			count += 1
	return count


# Live city count for a player, as alive handles, ascending. `city_count` is the cheap form;
# this one is for callers that need the handles themselves.
func cities_of(player: int) -> PackedInt32Array:
	var found := PackedInt32Array()
	for index in MAX_CITIES:
		if city_alive[index] == 1 and city_owner[index] == player:
			found.append(make_handle(index, city_generation[index]))
	return found


# --- occupancy invariant ------------------------------------------------------------------

# Rebuilds every occupancy stack from the unit table, and reports how many cells disagreed.
# Used by tests and by a debug build after a suspicious phase; never called by the sim itself,
# because a correctly maintained stack makes this a no-op and calling it would hide the bug
# that broke it.
func rebuild_occupancy() -> int:
	var expected := PackedInt32Array()
	expected.resize(cell_first_unit.size())
	expected.fill(NO_HANDLE)
	var disagreements := 0
	for index in MAX_UNITS:
		if unit_alive[index] == 0:
			continue
		var c: int = unit_cell[index]
		if c < 0 or c >= cell_first_unit.size():
			disagreements += 1
			continue
		var current := cell_first_unit[c]
		var found := false
		while current != NO_HANDLE:
			if current == index:
				found = true
				break
			current = unit_next[current]
		if not found:
			disagreements += 1
	# Rebuild unconditionally so a disagreement is repaired rather than merely reported.
	cell_first_unit.fill(NO_HANDLE)
	unit_next.fill(NO_HANDLE)
	for index in MAX_UNITS:
		if unit_alive[index] == 1:
			var c: int = unit_cell[index]
			if c >= 0 and c < cell_first_unit.size():
				unit_next[index] = cell_first_unit[c]
				cell_first_unit[c] = index
	return disagreements
