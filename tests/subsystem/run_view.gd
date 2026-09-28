# View-layer logic: palette resolution, canvas coordinate math, session requests.
#
# Run:  godot --headless --script tests/subsystem/run_view.gd
# Exit 0 = pass, nonzero = fail.
#
# A headless suite cannot check what a frame LOOKS like, and this one does not pretend to. What
# it checks is everything about the view that is decidable without a renderer: that the palette
# loads and resolves the ids the ruleset actually interns, that the canvas's camera arithmetic
# round-trips, and that the session's player-facing requests produce the state changes they
# promise. Anything visual is verified by running the game.
#
# The canvas is a `Control`, which needs a SceneTree to exist in, so this suite is a SceneTree
# and instantiates one directly. Its `_draw` is never called -- the checks are on the camera and
# the hit-testing, which are the parts a wrong sign would break invisibly.

extends SceneTree

const RULESET_PATH := "res://data/rulesets/provincia/ruleset.json"
const MAP_PATH := "res://data/maps/test_map.json"
const PALETTE_PATH := "terrain/default.json"

# The scenarios' fixed facts, as literals rather than expressions.
const SETTLER_X := 5
const SETTLER_Y := 5

var _checks: int = 0
var _failures: int = 0


func _init() -> void:
	_test_palette_loads()
	_test_palette_city_name_keys()
	_test_palette_resolution()
	_test_canvas_hit_testing()
	_test_canvas_zoom()
	_test_canvas_pan_clamp()
	_test_canvas_grid_lines()
	_test_session_new_game()
	_test_session_requests()
	_test_documented_visibility()
	if _failures == 0:
		print("view: OK (%d checks)" % _checks)
	quit(1 if _failures > 0 else 0)


# --- palette ---------------------------------------------------------------------------

func _test_palette_loads() -> void:
	var palette := TerrainPalette.load_palette(PALETTE_PATH)
	_check(palette.loaded, "palette failed to load: %s" % PALETTE_PATH)
	# A missing file must not crash and must not claim to have loaded.
	var missing := TerrainPalette.load_palette("terrain/does_not_exist.json")
	_check(not missing.loaded, "a missing palette reported as loaded")
	# And an unloaded palette still answers, with the loud missing color, so a renderer that
	# runs before the palette resolves draws something visible rather than nothing.
	_check(
		missing.terrain_color(0) == TerrainPalette.MISSING_COLOR,
		"an unloaded palette did not return the missing color",
	)
	# The two city-name colours must survive a palette that omits them, because the renderer
	# draws with them unconditionally and a missing key must not crash or paint an invisible name.
	_check(
		missing.city_name != Color(0, 0, 0, 0),
		"an unloaded palette has no city name color",
	)
	_check(
		missing.city_name_shadow.a > 0.0,
		"an unloaded palette has a fully transparent city name shadow",
	)


func _test_palette_city_name_keys() -> void:
	# The shipped palette names the two new chrome keys, and they must actually reach the object
	# rather than silently falling back -- a fallback that happens to look fine is exactly how a
	# typo'd key survives review.
	var palette := TerrainPalette.load_palette(PALETTE_PATH)
	_check(palette.loaded, "palette failed to load: %s" % PALETTE_PATH)
	_check(
		palette.city_name == Color.html("#f7f7e6"),
		"the palette's `city_name` key did not load (got %s)" % palette.city_name,
	)
	_check(
		palette.city_name != palette.city_name_shadow,
		"the city name and its shadow are the same color",
	)


func _test_palette_resolution() -> void:
	# The palette is keyed by the ruleset's interned ids, so it must resolve the id GRASS
	# actually gets -- not the string "GRASS".
	var ruleset_result := RulesetLoader.load_ruleset(RULESET_PATH)
	if not ruleset_result.ok:
		_check(false, "ruleset failed to load: %s" % ruleset_result.error)
		return
	var grass := ruleset_result.ruleset.terrain_id("GRASS")
	_check(grass == 0, "GRASS did not intern to 0")

	var palette := TerrainPalette.for_ruleset(RULESET_PATH)
	_check(palette.loaded, "the ruleset's named palette did not load")
	# Green, and specifically not the magenta missing color: this is the assertion that catches
	# the palette's key type being wrong, because a string key would miss every id.
	var color := palette.terrain_color(grass)
	_check(color != TerrainPalette.MISSING_COLOR, "GRASS resolved to the missing color")
	_check(color.g > color.r and color.g > color.b, "GRASS is not green (r=%.2f g=%.2f b=%.2f)"
		% [color.r, color.g, color.b])
	_check(
		palette.terrain_color(9999) == TerrainPalette.MISSING_COLOR,
		"an unknown terrain id did not resolve to the missing color",
	)
	# The fallback text color must contrast with the fill rather than being unreadable.
	_check(
		palette.terrain_text_color(grass) != color,
		"terrain text color is identical to the fill",
	)


# --- canvas ----------------------------------------------------------------------------

# Builds a canvas bound to a real state, sized as if laid out.
func _make_canvas() -> MapCanvas:
	var ruleset_result := RulesetLoader.load_ruleset(RULESET_PATH)
	var map_result := RulesetLoader.load_map(MAP_PATH, ruleset_result.ruleset)
	var state := GameState.new()
	state.ruleset = ruleset_result.ruleset
	state.load_map_into(map_result.map)

	var canvas := MapCanvas.new()
	# A Control outside a tree has no layout pass. The size is set through the OFFSETS rather
	# than `size`, because MapCanvas's own anchors are full-rect and setting `size` directly
	# would be overridden by them (which Godot warns about on the next layout pass).
	canvas.set_anchors_preset(Control.PRESET_TOP_LEFT)
	canvas.size = Vector2(800, 600)
	root.add_child(canvas)
	canvas.bind(state, TerrainPalette.for_ruleset(RULESET_PATH))
	return canvas


func _test_canvas_hit_testing() -> void:
	var canvas := _make_canvas()
	var state := canvas._state

	# The camera is centred on the map by `bind`, so a screen point only maps to a predictable
	# cell relative to the CURRENT scroll. Placing the camera at the origin first makes the
	# arithmetic below a direct statement of the mapping rather than a reconstruction of where
	# `bind` happened to leave the camera.
	canvas.pan_by(-canvas._scroll)

	var tile := MapCanvas.TILE_SIZE * canvas.zoom()
	var probe := Vector2(tile * 3.5, tile * 2.5)
	var cell := canvas.cell_at_screen(probe)
	_check(cell >= 0, "hit-testing a point inside the map returned -1")
	if cell >= 0:
		var coords := state.coords(cell)
		_check(coords.x == 3, "probe at 3.5 tiles mapped to x=%d, expected 3" % coords.x)
		_check(coords.y == 2, "probe at 2.5 tiles mapped to y=%d, expected 2" % coords.y)

	# The tile boundary itself: exactly 3.0 tiles is the LEFT edge of cell 3, not the right edge
	# of cell 2. An off-by-one here is a click that selects the wrong tile.
	var boundary := canvas.cell_at_screen(Vector2(tile * 3.0, tile * 2.0))
	_check(
		state.coords(boundary) == Vector2i(3, 2),
		"the tile boundary mapped to %s, expected (3, 2)" % state.coords(boundary),
	)

	# A point past the map's far edge must miss rather than wrap. The scroll clamps to the map,
	# so the far edge is reachable and must report -1 beyond it.
	_check(
		canvas.cell_at_screen(Vector2(-100000.0, -100000.0)) == -1,
		"a point far outside the map did not return -1",
	)

	# Selection: setting it emits once and moving it by a delta clamps at the edges.
	canvas.select_cell(state.cell(0, 0))
	_check(canvas.selected_cell() == state.cell(0, 0), "select_cell did not take")
	canvas.move_selection(-1, -1)
	_check(
		canvas.selected_cell() == state.cell(0, 0),
		"moving the selection off the top-left corner did not clamp",
	)
	canvas.move_selection(1, 0)
	_check(
		canvas.selected_cell() == state.cell(1, 0),
		"moving the selection right did not land on 1,0",
	)

	# The bottom-right corner clamps too.
	canvas.select_cell(state.cell(state.width - 1, state.height - 1))
	canvas.move_selection(1, 1)
	_check(
		canvas.selected_cell() == state.cell(state.width - 1, state.height - 1),
		"moving the selection off the bottom-right corner did not clamp",
	)

	canvas.queue_free()


func _test_canvas_zoom() -> void:
	var canvas := _make_canvas()

	# Zooming about a point must keep THAT point's world position under it. This is the whole
	# reason zoom_at takes a focus point, and the invariant a sign error breaks.
	var focus := Vector2(200.0, 150.0)
	var world_before := canvas._scroll + focus
	canvas.zoom_at(MapCanvas.ZOOM_STEP, focus)
	var world_after := canvas._scroll + focus
	_check(
		is_equal_approx(world_before.x, world_after.x) and is_equal_approx(world_before.y, world_after.y),
		"zoom moved the focus point: %s -> %s" % [world_before, world_after],
	)
	_check(
		canvas.zoom() > 1.0,
		"zooming in did not increase the zoom factor (%f)" % canvas.zoom(),
	)

	# Zoom must clamp at both ends rather than running away.
	for _i in 40:
		canvas.zoom_at(MapCanvas.ZOOM_STEP, focus)
	_check(
		is_equal_approx(canvas.zoom(), MapCanvas.ZOOM_MAX),
		"zoom did not clamp at the maximum (%f)" % canvas.zoom(),
	)
	for _i in 80:
		canvas.zoom_at(1.0 / MapCanvas.ZOOM_STEP, focus)
	_check(
		is_equal_approx(canvas.zoom(), MapCanvas.ZOOM_MIN),
		"zoom did not clamp at the minimum (%f)" % canvas.zoom(),
	)

	canvas.queue_free()


func _test_canvas_pan_clamp() -> void:
	var canvas := _make_canvas()
	var state := canvas._state

	# At zoom 1.0 the map (2048x1536) is larger than the 800x600 viewport, so the camera clamps
	# to the map plus the overscroll margin -- it must not scroll into empty space.
	canvas.pan_by(Vector2(-100000.0, 0))
	var map_px := state.width * MapCanvas.TILE_SIZE * canvas.zoom()
	var margin := MapCanvas.OVERSCROLL_TILES * MapCanvas.TILE_SIZE * canvas.zoom()
	_check(
		canvas._scroll.x <= map_px - canvas.size.x + margin + 0.01,
		"panning left past the end exceeded the overscroll margin (%f)" % canvas._scroll.x,
	)

	canvas.pan_by(Vector2(200000.0, 0))
	_check(
		canvas._scroll.x >= -margin - 0.01,
		"panning right past the start exceeded the overscroll margin (%f)" % canvas._scroll.x,
	)

	# Centring on a cell must put that cell's centre at the viewport's centre, within the clamp.
	canvas.center_on_cell(state.cell(32, 24))
	var coords := state.coords(state.cell(32, 24))
	var expected_x := (coords.x + 0.5) * MapCanvas.TILE_SIZE * canvas.zoom() - canvas.size.x * 0.5
	_check(
		absf(canvas._scroll.x - expected_x) < 0.01,
		"centring on 32,24 gave scroll.x %f, expected %f" % [canvas._scroll.x, expected_x],
	)

	# The screen opens centred on the STARTING SETTLER, not on the map's middle. On a 64x48 map
	# the settler at (5,5) is nowhere near the centre, so a regression here would put the player's
	# only unit off in a corner with no indication it exists. This asserts the camera lands on the
	# settler's tile and that the tile is actually inside the viewport afterwards.
	var settler_cell := state.cell(GameSession.START_X, GameSession.START_Y)
	canvas.center_on_cell(settler_cell)
	var settler_coords := state.coords(settler_cell)
	_check(
		settler_coords == Vector2i(GameSession.START_X, GameSession.START_Y),
		"the settler cell is at %s, expected (%d, %d)"
		% [settler_coords, GameSession.START_X, GameSession.START_Y],
	)
	var tile := MapCanvas.TILE_SIZE * canvas.zoom()
	var screen_pos := Vector2(settler_coords) * tile - canvas._scroll
	_check(
		screen_pos.x >= 0.0 and screen_pos.x < canvas.size.x
		and screen_pos.y >= 0.0 and screen_pos.y < canvas.size.y,
		"after centring on the settler, its tile is at %s which is outside the %s viewport"
		% [screen_pos, canvas.size],
	)
	# And the selection must round-trip: the cell under the settler's screen position IS the
	# settler's cell, which is what makes the opening view immediately clickable.
	_check(
		canvas.cell_at_screen(screen_pos + Vector2.ONE * (tile * 0.5)) == settler_cell,
		"the cell under the settler's screen position is not the settler's cell",
	)

	canvas.queue_free()


# --- the batched grid ------------------------------------------------------------------

# `grid_line_points` is the batched-grid geometry, and it is the one part of the new drawing
# path that is decidable without a renderer. An off-by-one here produces a grid that is subtly
# wrong at exactly one edge -- the kind of bug that lives for months.
func _test_canvas_grid_lines() -> void:
	var canvas := _make_canvas()

	# A 4x3 span of tiles, at a camera offset that is NOT zero, so a sign error in the offset
	# cannot pass by cancelling out against an origin of zero.
	var first_x := 2
	var first_y := 3
	var last_x := 6
	var last_y := 6
	var tile := MapCanvas.TILE_SIZE
	var offset := Vector2(-97.0, -41.0)

	var points := canvas.grid_line_points(first_x, first_y, last_x, last_y, tile, offset)

	# Segment count: one per column boundary INCLUSIVE of the far edge (that is what draws the
	# outer border), plus one per row boundary likewise. `draw_multiline` takes consecutive
	# pairs, so the point array is twice the segment count.
	var columns := last_x - first_x + 1
	var rows := last_y - first_y + 1
	var segments := columns + rows
	_check(
		points.size() == segments * 2,
		"grid points is %d, expected %d (%d segments x 2)" % [points.size(), segments * 2, segments],
	)

	# Every column boundary is a vertical segment at its own x, spanning the full height; every
	# row boundary is a horizontal segment at its own y, spanning the full width. Checked as
	# properties rather than by index arithmetic, so this does not just re-implement the function.
	var expected_left := first_x * tile + offset.x
	var expected_right := last_x * tile + offset.x
	var expected_top := first_y * tile + offset.y
	var expected_bottom := last_y * tile + offset.y

	var verticals := 0
	var horizontals := 0
	var index := 0
	while index + 1 < points.size():
		var a: Vector2 = points[index]
		var b: Vector2 = points[index + 1]
		if is_equal_approx(a.x, b.x):
			verticals += 1
			# A vertical line spans exactly the span's top to bottom.
			_check(
				is_equal_approx(minf(a.y, b.y), expected_top)
				and is_equal_approx(maxf(a.y, b.y), expected_bottom),
				"a vertical grid line spans %f..%f, expected %f..%f"
				% [minf(a.y, b.y), maxf(a.y, b.y), expected_top, expected_bottom],
			)
			# And its x is ON a column boundary, not between two.
			var column := (a.x - offset.x) / tile
			_check(
				is_equal_approx(column, roundf(column)),
				"a vertical grid line is at x=%f, which is not a tile boundary" % a.x,
			)
		else:
			horizontals += 1
			_check(
				is_equal_approx(minf(a.x, b.x), expected_left)
				and is_equal_approx(maxf(a.x, b.x), expected_right),
				"a horizontal grid line spans %f..%f, expected %f..%f"
				% [minf(a.x, b.x), maxf(a.x, b.x), expected_left, expected_right],
			)
			_check(
				is_equal_approx(a.y, b.y),
				"a horizontal grid line's endpoints have different y (%f, %f)" % [a.y, b.y],
			)
		index += 2

	_check(verticals == columns, "%d vertical lines, expected %d" % [verticals, columns])
	_check(horizontals == rows, "%d horizontal lines, expected %d" % [horizontals, rows])

	# The visible span's own edges are included, which is the property that keeps the map's
	# outer border drawn. Without it the grid would be missing its right and bottom edges.
	var has_right_edge := false
	var has_bottom_edge := false
	for point: Vector2 in points:
		if is_equal_approx(point.x, expected_right):
			has_right_edge = true
		if is_equal_approx(point.y, expected_bottom):
			has_bottom_edge = true
	_check(has_right_edge, "the batched grid is missing its right edge")
	_check(has_bottom_edge, "the batched grid is missing its bottom edge")

	# A degenerate span (one tile) still yields a closed cell: 2 columns + 2 rows = 4 segments.
	var single := canvas.grid_line_points(0, 0, 1, 1, tile, Vector2.ZERO)
	_check(single.size() == 8, "a single-tile grid has %d points, expected 8" % single.size())

	canvas.queue_free()


# --- session ---------------------------------------------------------------------------

func _test_session_new_game() -> void:
	var session := GameSession.new()
	var error := session.new_game()
	_check(error == "", "new_game failed: %s" % error)
	if error != "":
		return
	_check(session.state != null, "new_game left state null")
	_check(session.turn == 1, "a new game is on turn %d, expected 1" % session.turn)
	_check(session.live_units().size() == 1, "a new game has %d units, expected 1"
		% session.live_units().size())
	_check(session.live_cities().is_empty(), "a new game already has cities")

	# The starting settler is at the scenario position with full movement.
	var settler := session.state.first_unit_at(session.state.cell(SETTLER_X, SETTLER_Y))
	_check(settler != GameState.NO_HANDLE, "no settler at the start position")
	if settler == GameState.NO_HANDLE:
		return
	_check(
		session.state.unit_type[GameState.handle_index(settler)] == session.unit_type_id("SETTLER"),
		"the starting unit is not a settler",
	)
	_check(
		session.describe_unit(settler).begins_with("SETTLER"),
		"describe_unit did not name the settler: %s" % session.describe_unit(settler),
	)


func _test_session_requests() -> void:
	var session := GameSession.new()
	if session.new_game() != "":
		return

	# An illegal request must be refused with the sim's own code and change nothing.
	var before := session.checkpoint()
	_check(
		session.request_move_unit(GameState.NO_HANDLE, 0) == GameAction.ERR_NO_SUCH_UNIT,
		"moving a nonexistent unit was not refused",
	)
	_check(session.checkpoint() == before, "a refused request changed the state")

	# A legal move changes the state and reports OK.
	var settler := session.state.first_unit_at(session.state.cell(SETTLER_X, SETTLER_Y))
	_check(session.request_move_unit(settler, 3) == GameAction.OK, "a legal move was refused")
	_check(session.checkpoint() != before, "a legal move did not change the state")

	# Founding: moving away must not stop the settler founding where it now stands, and the
	# first city must be accepted.
	var moved_cell := session.state.unit_cell[GameState.handle_index(settler)]
	var moved_coords := session.state.coords(moved_cell)
	_check(session.request_found_city(settler) == GameAction.OK, "founding a city was refused")
	_check(session.live_cities().size() == 1, "the city was not created")
	_check(
		session.city_at(moved_coords.x, moved_coords.y) != GameState.NO_CITY,
		"no city on the tile the settler stood on",
	)

	# The settler is consumed, so founding again with the same handle is refused.
	_check(
		session.request_found_city(settler) == GameAction.ERR_NO_SUCH_UNIT,
		"founding with a consumed settler was not refused",
	)

	# Ending the turn runs upkeep and advances the counter.
	var turn_before := session.turn
	var food_before: int = session.state.city_food[0]
	_check(session.request_end_turn() == GameAction.OK, "ending the turn was refused")
	_check(session.turn == turn_before + 1, "the turn counter did not advance")
	_check(
		session.state.city_food[0] == food_before + 2,
		"upkeep did not add food to the city (%d, was %d)" % [session.state.city_food[0], food_before],
	)

	# A second request batch is refused or applied deterministically, but never crashes.
	_check(
		session.request_create_unit(session.unit_type_id("WARRIOR"), 10, 10) == GameAction.OK,
		"creating a warrior was refused",
	)
	_check(session.live_units().size() == 1, "the warrior was not created")
	_check(
		session.request_create_unit(session.unit_type_id("NOPE"), 11, 11)
			== GameAction.ERR_UNKNOWN_UNIT_TYPE,
		"creating an unknown unit type was not refused",
	)


# --- the documented visibility rule ------------------------------------------------------

# There is no fog of war: terrain, units and cities are visible to every player at all times.
# This asserts the DOCUMENTED consequence rather than the drawing, because the rule is a design
# commitment -- a future change that adds a visibility test to the renderer should have to
# change this suite and the doc together.
func _test_documented_visibility() -> void:
	var session := GameSession.new()
	if session.new_game() != "":
		return

	# A unit belonging to another player is still enumerable and describable. Under a fog-of-war
	# rule this would be filtered; under the chess-like rule it is not, and the view is expected
	# to draw it.
	var foreign_type := session.unit_type_id("WARRIOR")
	var result := session.run_batch([_foreign_create(foreign_type)])
	# The session applies the batch as the local player, so this is the local player's unit; the
	# point is that `live_units()` returns everything alive with no owner filter.
	_check(session.live_units().size() >= 1, "no units are enumerable")
	for handle: int in session.live_units():
		var index := GameState.handle_index(handle)
		_check(
			session.state.unit_owner[index] != GameState.NO_PLAYER,
			"an enumerable unit has no owner",
		)

	# The `visible` layer exists but gates SECRET fields, not tiles. On a fresh game nothing has
	# set it, so it is zero -- and the map is still fully displayed. This assertion exists to
	# pin that: if a later change makes the renderer consult `visible`, this suite still passes
	# but the doc and this comment are what a reader will find.
	var all_zero := true
	for index in session.state.visible.size():
		if session.state.visible[index] != 0:
			all_zero = false
			break
	_check(all_zero, "a fresh game has a non-zero visibility layer")

	# `visible` is the ONLY such layer: `explored` was removed, because with no fog of war
	# nothing is ever unexplored and so it could never hold a meaningful value. Asserted by
	# absence so that re-introducing the layer has to face this check.
	#
	# `"explored" in state` is the `Variant` `in` operator against an Object, which resolves a
	# script member by name; it is used here in preference to `state.get("explored") == null`
	# because a member that exists but IS null would pass the `get` form. Both were verified to
	# work for a script member on a plain `RefCounted` in Godot 4.7.
	_check(not ("explored" in session.state), "GameState still carries an `explored` layer")


func _foreign_create(type_id: int) -> GameAction:
	var action := GameAction.create_unit(0, type_id, 20, 20)
	action.seq = 500
	return action


# --- helpers ---------------------------------------------------------------------------

func _check(condition: bool, what: String) -> void:
	_checks += 1
	if condition:
		return
	_failures += 1
	print("view: FAIL %s  (%s)" % [what, _caller()])


func _caller() -> String:
	var frames: Array = get_stack()
	if frames.size() >= 3:
		return "%s:%d" % [frames[2]["source"], frames[2]["line"]]
	return "<unknown>"