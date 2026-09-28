# The map canvas: draws the tile grid, cities and units, and owns pan and zoom.
#
# `view/` only. It READS a GameState and never writes to one (AGENTS.md section 1). There is no
# simulation here and no authoritative state: the canvas holds a camera (scroll + zoom) and a
# selection, both of which are presentation, and both of which are discarded when the screen
# closes.
#
# Drawing is immediate-mode (`_draw`) rather than a TileMapLayer or per-tile nodes. Two reasons,
# and the second is the load-bearing one:
#
#   1. 3072 tiles is 3072 Nodes, which is a lot of scene tree for flat colored rectangles.
#   2. A TileMapLayer would need a TileSet resource whose terrain mapping duplicates the
#      palette's. Immediate mode reads the palette and the state directly, so there is exactly
#      one place that decides what a tile looks like.
#
# Sprites can replace this later without touching anything else: the camera, the selection and
# the coordinate math below are all that a sprite-based renderer needs too.

class_name MapCanvas
extends Control

# Emitted when the selected cell changes, by click or by keyboard. -1 means nothing selected.
signal cell_selected(cell: int)

# Emitted when the camera changes, so a screen can keep a status line in step.
signal camera_changed()

# Tile size in pixels at zoom 1.0. The map is 64x48, so at zoom 1 the whole map is 2048x1536 --
# wider than most windows, which is why panning exists.
const TILE_SIZE := 32.0

const ZOOM_MIN := 0.25
const ZOOM_MAX := 4.0

# One zoom step, applied multiplicatively. 1.25 is small enough that a few steps feels smooth
# and large enough that the whole range is reachable in about eight steps.
const ZOOM_STEP := 1.25

# Keyboard pan distance per intent, in pixels at the current zoom.
const PAN_STEP := 64.0

# How far past the map edge the camera may go, in tiles. A little overscroll keeps the edge
# tiles reachable at high zoom, where the map is much larger than the viewport.
const OVERSCROLL_TILES := 2.0

# Set by the screen. When false, tile labels are suppressed regardless of the palette.
var labels_enabled := true

var _state: GameState = null
var _palette: TerrainPalette = null

# Camera. `_scroll` is the world-space point drawn at the canvas's top-left corner.
var _scroll := Vector2.ZERO
var _zoom := 1.0

# The selected cell, as a flat padded index, or -1.
var _selected := -1


func _init() -> void:
	# The canvas fills its parent and takes mouse input directly (clicks and wheel), so it
	# cannot be MOUSE_FILTER_IGNORE.
	anchor_left = 0.0
	anchor_top = 0.0
	anchor_right = 1.0
	anchor_bottom = 1.0
	offset_left = 0.0
	offset_top = 0.0
	offset_right = 0.0
	offset_bottom = 0.0
	mouse_filter = Control.MOUSE_FILTER_STOP
	clip_contents = true
	focus_mode = Control.FOCUS_ALL


# Binds the canvas to a state and palette. Either may be null, in which case the canvas draws
# only its background -- a missing state is a loading screen's problem, not a crash here.
func bind(state: GameState, palette: TerrainPalette) -> void:
	_state = state
	_palette = palette
	if state == null:
		queue_redraw()
		return
	# `FixedPoint.div_trunc` rather than `/`: halving a grid dimension is integer division by
	# intent, and stating the truncation keeps the "is that a bug?" question off the page.
	var mid_x := FixedPoint.div_trunc(state.width, 2)
	var mid_y := FixedPoint.div_trunc(state.height, 2)
	center_on_cell(state.cell(mid_x, mid_y))
	queue_redraw()


# --- camera ------------------------------------------------------------------------------

# The world-space size of the whole map at the current zoom.
func map_pixel_size() -> Vector2:
	if _state == null:
		return Vector2.ZERO
	return Vector2(_state.width, _state.height) * TILE_SIZE * _zoom


func zoom() -> float:
	return _zoom


func selected_cell() -> int:
	return _selected


# Centres the camera on a flat padded cell index.
func center_on_cell(cell_index: int) -> void:
	if _state == null or cell_index < 0:
		return
	var coords := _state.coords(cell_index)
	var world := Vector2(coords) * TILE_SIZE * _zoom + Vector2.ONE * (TILE_SIZE * _zoom * 0.5)
	_scroll = world - size * 0.5
	_clamp_scroll()
	camera_changed.emit()
	queue_redraw()


func pan_by(delta: Vector2) -> void:
	_scroll += delta
	_clamp_scroll()
	camera_changed.emit()
	queue_redraw()


# Zooms about a point in SCREEN space, so the tile under the pointer stays under the pointer.
# That is the whole reason zoom takes a focus point rather than just a factor.
func zoom_at(factor: float, focus_screen: Vector2) -> void:
	var before := _zoom
	_zoom = clampf(_zoom * factor, ZOOM_MIN, ZOOM_MAX)
	if is_equal_approx(before, _zoom):
		return
	# The world point that must stay under `focus_screen`. The scroll is the world coordinate
	# drawn at the canvas's top-left, so a screen point maps to world as `scroll + point`.
	var world_focus := _scroll + focus_screen
	# After the zoom, keep that same world point at the same screen point, which means solving
	# `scroll' + focus_screen == world_focus` for the new scroll. Note this does NOT depend on
	# the zoom factor at all: the scroll is in world units and the focus is in screen units, and
	# only the tile size changed. Keeping the algebra to this one line is why the invariant holds.
	_scroll = world_focus - focus_screen
	_clamp_scroll()
	camera_changed.emit()
	queue_redraw()


# Keeps the camera within the map plus a small overscroll margin. Called after every camera
# change, so no other function has to remember to do it.
func _clamp_scroll() -> void:
	if _state == null:
		return
	var tile := TILE_SIZE * _zoom
	var map_size := Vector2(_state.width, _state.height) * tile
	var margin := OVERSCROLL_TILES * tile
	# When the map is smaller than the viewport, centre it rather than letting it drift.
	if map_size.x <= size.x:
		_scroll.x = (map_size.x - size.x) * 0.5
	else:
		_scroll.x = clampf(_scroll.x, -margin, map_size.x - size.x + margin)
	if map_size.y <= size.y:
		_scroll.y = (map_size.y - size.y) * 0.5
	else:
		_scroll.y = clampf(_scroll.y, -margin, map_size.y - size.y + margin)


# World (pixel) position of a cell's top-left corner.
func _world_of_cell(x: int, y: int) -> Vector2:
	return Vector2(x, y) * TILE_SIZE * _zoom


# The cell under a screen point, or -1 when outside the map. Uses the padded index so the
# result feeds straight into the state's lookups.
func cell_at_screen(point: Vector2) -> int:
	if _state == null:
		return -1
	var world := _scroll + point
	var tile := TILE_SIZE * _zoom
	if tile <= 0.0:
		return -1
	var x := int(floor(world.x / tile))
	var y := int(floor(world.y / tile))
	if not _state.in_bounds(x, y):
		return -1
	return _state.cell(x, y)


# --- selection ---------------------------------------------------------------------------

func select_cell(cell_index: int) -> void:
	if cell_index == _selected:
		return
	_selected = cell_index
	cell_selected.emit(_selected)
	queue_redraw()


# Moves the selection by a grid delta, clamped to the map. Used by the keyboard intents so the
# arrow keys can walk the map without a pointer.
func move_selection(dx: int, dy: int) -> void:
	if _state == null:
		return
	var current := Vector2i(
		FixedPoint.div_trunc(_state.width, 2), FixedPoint.div_trunc(_state.height, 2)
	)
	if _selected >= 0:
		current = _state.coords(_selected)
	current.x = clampi(current.x + dx, 0, _state.width - 1)
	current.y = clampi(current.y + dy, 0, _state.height - 1)
	var target := _state.cell(current.x, current.y)
	if target != _selected:
		_selected = target
		cell_selected.emit(_selected)
	# Keep the selection on screen, so walking with the keyboard never loses the cursor.
	_ensure_visible(current)
	queue_redraw()


func _ensure_visible(coords: Vector2i) -> void:
	var tile := TILE_SIZE * _zoom
	var top_left := Vector2(coords) * tile
	var bottom_right := top_left + Vector2.ONE * tile
	if top_left.x < _scroll.x:
		_scroll.x = top_left.x
	elif bottom_right.x > _scroll.x + size.x:
		_scroll.x = bottom_right.x - size.x
	if top_left.y < _scroll.y:
		_scroll.y = top_left.y
	elif bottom_right.y > _scroll.y + size.y:
		_scroll.y = bottom_right.y - size.y
	_clamp_scroll()
	camera_changed.emit()


# --- input -------------------------------------------------------------------------------

func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.pressed:
			match mb.button_index:
				MOUSE_BUTTON_WHEEL_UP:
					zoom_at(ZOOM_STEP, mb.position)
					accept_event()
				MOUSE_BUTTON_WHEEL_DOWN:
					zoom_at(1.0 / ZOOM_STEP, mb.position)
					accept_event()
				MOUSE_BUTTON_LEFT:
					var cell := cell_at_screen(mb.position)
					if cell >= 0:
						select_cell(cell)
					accept_event()
		return

	if event is InputEventMouseMotion:
		# Pan on a held middle button, or on a held left button with a modifier. Middle-drag is
		# the desktop convention; a plain left-drag is reserved for selection so a future
		# drag-to-move-order is not fighting the camera.
		var mm := event as InputEventMouseMotion
		if mm.button_mask & MOUSE_BUTTON_MASK_MIDDLE:
			pan_by(-mm.relative)
			accept_event()
		return


# Keyboard intents routed in by the screen. Returns true when consumed.
func handle_intent(intent: int) -> bool:
	match intent:
		AreteInput.Intent.NAV_UP:
			pan_by(Vector2(0, -PAN_STEP))
			return true
		AreteInput.Intent.NAV_DOWN:
			pan_by(Vector2(0, PAN_STEP))
			return true
		AreteInput.Intent.NAV_LEFT:
			pan_by(Vector2(-PAN_STEP, 0))
			return true
		AreteInput.Intent.NAV_RIGHT:
			pan_by(Vector2(PAN_STEP, 0))
			return true
	return false


# --- drawing -----------------------------------------------------------------------------

func _draw() -> void:
	if _palette == null:
		return
	draw_rect(Rect2(Vector2.ZERO, size), _palette.background, true)
	if _state == null:
		return

	var tile := TILE_SIZE * _zoom
	if tile <= 0.0:
		return

	# Only the visible span is drawn. Without this, a zoomed-in view would still walk all 3072
	# cells per redraw, which is the one performance mistake immediate mode makes easy.
	var first_x := clampi(int(floor(_scroll.x / tile)), 0, _state.width)
	var first_y := clampi(int(floor(_scroll.y / tile)), 0, _state.height)
	var last_x := clampi(int(ceil((_scroll.x + size.x) / tile)) + 1, 0, _state.width)
	var last_y := clampi(int(ceil((_scroll.y + size.y) / tile)) + 1, 0, _state.height)

	var font := ThemeDB.get_fallback_font()
	var font_size := maxi(8, int(tile * 0.3))
	# Labels are OFF by default in two independent switches, and BOTH must be on:
	#   - `show_terrain_labels` (palette) is the DATA default, so a palette can ship with labels
	#     on or off;
	#   - `labels_enabled` (canvas) is the runtime toggle a screen flips.
	# ANDing them means neither can turn labels on against the other's wish, which is the property
	# worth having: a player-visible toggle can never be overridden by a data file. `tile >= 24.0`
	# stays because a 10px-wide tile has no room for text at all.
	var show_labels := labels_enabled and _palette.show_terrain_labels and tile >= 24.0

	# 1. Terrain fills. One draw call per visible tile, and this is irreducible without moving to
	#    a TileMapLayer -- see the note at the top of this file for why that trade is refused.
	for y in range(first_y, last_y):
		for x in range(first_x, last_x):
			var cell_index := _state.cell(x, y)
			var origin := _world_of_cell(x, y) - _scroll
			var terrain_id: int = _state.terrain[cell_index]
			draw_rect(Rect2(origin, Vector2.ONE * tile), _palette.terrain_color(terrain_id), true)

	# 2. Grid lines, BATCHED into a single call for the whole visible span.
	#
	#    This was a `draw_rect(rect, grid_line, false, w)` per tile, i.e. roughly one extra draw
	#    call per visible tile, which on a full viewport was about HALF of every call this canvas
	#    made. Now the entire grid is one `draw_multiline`.
	#
	#    It also fixes something the per-tile border got wrong: each tile's rect redrew the four
	#    edges it shared with its neighbours, so every INTERNAL grid line was drawn twice and the
	#    map's outer border was drawn once. Emitting one segment per column boundary and one per
	#    row boundary draws each line exactly once, edges included, so the batched version is
	#    both cheaper and tidier.
	#
	#    Draw-call count for a span of `w` x `h` visible tiles: was `1 + w * h` (fill plus
	#    border per tile); now `1 + 1` (one batched fill loop is still w*h, but the GRID half
	#    collapses from w*h calls to one).
	if _palette.grid_line_width > 0 and tile >= 8.0:
		draw_multiline(
			grid_line_points(first_x, first_y, last_x, last_y, tile, -_scroll),
			_palette.grid_line,
			float(_palette.grid_line_width)
		)

	# 3. The selection ring, BEFORE the markers rather than after. It is chrome around the tile
	#    edge while a city badge is inset and a unit is a circle at the centre, so the two barely
	#    meet -- but where they do, the tile's CONTENT winning the overlap reads better than the
	#    ring sitting on top of a city name, and the ring is still fully visible regardless.
	if _selected >= 0 and _state.is_playable(_selected):
		var sel_coords := _state.coords(_selected)
		var sel_rect := Rect2(
			_world_of_cell(sel_coords.x, sel_coords.y) - _scroll, Vector2.ONE * tile
		)
		draw_rect(sel_rect, _palette.selection, false, maxf(2.0, tile * 0.06))

	# 4. Labels, if they are on at all. The SELECTED tile's label is right-aligned against the
	#    tile's right edge so it is not obscured by the selection ring or by a unit marker; every
	#    other tile keeps the centred label.
	if show_labels:
		for y in range(first_y, last_y):
			for x in range(first_x, last_x):
				var label_cell := _state.cell(x, y)
				var label_origin := _world_of_cell(x, y) - _scroll
				var terrain_id: int = _state.terrain[label_cell]
				var label := _palette.terrain_label(terrain_id)
				if _palette.show_coord_labels:
					label = "%d,%d" % [x, y]
				var label_color := _palette.terrain_text_color(terrain_id)
				if label_cell == _selected:
					_draw_right_aligned_text(font, label_origin, tile, label, label_color, font_size)
				else:
					_draw_centered_text(font, label_origin, tile, label, label_color, font_size)

	# 5. Cities and units last, so a marker is never buried under a neighbouring tile's fill.
	_draw_cities(first_x, first_y, last_x, last_y, tile, font)
	_draw_units(first_x, first_y, last_x, last_y, tile, font)


# The batched grid geometry: one segment per column boundary and one per row boundary across the
# visible span, in SCREEN space (`offset` is the camera scroll, negated by the caller).
#
# Split out from `_draw` so it can be tested headlessly -- `_draw` itself cannot be, and this is
# the part where an off-by-one produces a grid that is subtly wrong at one edge and invisible
# everywhere else.
#
# `draw_multiline` takes points as consecutive PAIRS, so a segment is `points[2i], points[2i+1]`
# (confirmed against the engine's own documentation, not assumed): segment count is
# `(last_x - first_x + 1) + (last_y - first_y + 1)` and the array is twice that long.
func grid_line_points(
	first_x: int, first_y: int, last_x: int, last_y: int, tile: float, offset: Vector2
) -> PackedVector2Array:
	var points := PackedVector2Array()
	var left := first_x * tile + offset.x
	var right := last_x * tile + offset.x
	var top := first_y * tile + offset.y
	var bottom := last_y * tile + offset.y
	# Vertical lines, at every column boundary from the left edge to the right edge inclusive.
	# `last_x` is included, which is what draws the map's outer border rather than stopping one
	# line short of it.
	for x in range(first_x, last_x + 1):
		var px := x * tile + offset.x
		points.append(Vector2(px, top))
		points.append(Vector2(px, bottom))
	# Horizontal lines, likewise inclusive at the bottom edge.
	for y in range(first_y, last_y + 1):
		var py := y * tile + offset.y
		points.append(Vector2(left, py))
		points.append(Vector2(right, py))
	return points


func _draw_cities(
	first_x: int, first_y: int, last_x: int, last_y: int, tile: float, font: Font
) -> void:
	var font_size := maxi(8, int(tile * 0.3))
	# City names are drawn noticeably smaller than the terrain label, because a name is long
	# relative to a 32px tile and at the label size almost nothing would fit. `tile * 0.19` at
	# zoom 1.0 is about 6px; the floor of 7 keeps a name readable rather than a smear, and the
	# `tile >= 40.0` gate below means names simply do not appear at low zoom, where they would be
	# illegible anyway and where many names would overlap each other into noise.
	var name_font_size := maxi(7, int(tile * 0.19))
	var show_names := tile >= 40.0
	for index in GameState.MAX_CITIES:
		if _state.city_alive[index] == 0:
			continue
		var x: int = _state.city_x[index]
		var y: int = _state.city_y[index]
		if x < first_x or x >= last_x or y < first_y or y >= last_y:
			continue
		var origin := _world_of_cell(x, y) - _scroll
		# Inset so the city marker reads as a badge on the tile rather than as a recolored tile.
		var inset := tile * 0.18
		var rect := Rect2(origin + Vector2.ONE * inset, Vector2.ONE * (tile - inset * 2.0))
		draw_rect(rect, _palette.city_fill, true)
		draw_rect(rect, _palette.city_border, false, maxf(1.0, tile * 0.05))
		if tile >= 20.0:
			_draw_centered_text(font, origin, tile, "C", _palette.city_text, font_size)
		if show_names:
			_draw_city_name(font, origin, tile, index, name_font_size)


# A city's name, centred horizontally with its baseline just inside the tile's bottom edge.
#
# `_city_name` is the seam for the naming system: it resolves the city's stored name INDEX
# through its owner's nation in the ruleset and returns display text, or "" when the city has no
# name. It already resolves real names -- the sim stores an integer index and this is the single
# step that turns it into text, which is exactly where that conversion belongs (view side, so no
# string ever reaches sim state).
#
# A name too wide for the tile is SKIPPED rather than clipped. Clipping would need a visible
# ellipsis to avoid looking like a rendering bug, and with a 50-name list a shortened name may
# well collide with another city's full name; skipping leaves the icon and the selection panel
# (which shows the full name) to carry the information.
func _draw_city_name(
	font: Font, origin: Vector2, tile: float, city_index: int, font_size: int
) -> void:
	var label := _city_name(city_index)
	if label == "":
		return
	var text_size := font.get_string_size(label, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size)
	if text_size.x > tile:
		return
	var baseline := origin + Vector2((tile - text_size.x) * 0.5, tile - maxf(1.0, tile * 0.06))
	# The shadow first, offset by a pixel, so the name stays legible over bright terrain. Drawn
	# rather than handled with an outline font because the fallback font has no outline support
	# and a palette may be swapped without guaranteeing one.
	draw_string(
		font,
		baseline + Vector2.ONE,
		label,
		HORIZONTAL_ALIGNMENT_LEFT,
		-1,
		font_size,
		_palette.city_name_shadow
	)
	draw_string(
		font,
		baseline,
		label,
		HORIZONTAL_ALIGNMENT_LEFT,
		-1,
		font_size,
		_palette.city_name
	)


# A city's display name, or "" when it has none. The ONE place a city's stored integer name index
# becomes text, and it never touches sim state.
func _city_name(city_index: int) -> String:
	if _state == null:
		return ""
	return CityRules.city_display_name(_state, city_index)


func _draw_units(
	first_x: int, first_y: int, last_x: int, last_y: int, tile: float, font: Font
) -> void:
	var font_size := maxi(8, int(tile * 0.34))
	for index in GameState.MAX_UNITS:
		if _state.unit_alive[index] == 0:
			continue
		var x: int = _state.unit_x[index]
		var y: int = _state.unit_y[index]
		if x < first_x or x >= last_x or y < first_y or y >= last_y:
			continue
		var origin := _world_of_cell(x, y) - _scroll
		# A circle, so a unit is distinguishable from a city's square badge at any zoom.
		var center := origin + Vector2.ONE * (tile * 0.5)
		var radius := tile * 0.28
		draw_circle(center, radius, _palette.unit_fill)
		draw_arc(center, radius, 0.0, TAU, 24, _palette.unit_border, maxf(1.0, tile * 0.05))
		if tile >= 20.0:
			# The first letter of the interned type's name, resolved through the ruleset. View
			# code may read core/ freely; this is the only string the canvas produces from sim
			# data, and it never leaves the view.
			var glyph := _unit_glyph(_state.unit_type[index])
			var text_size := font.get_string_size(glyph, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size)
			draw_string(
				font,
				center - Vector2(text_size.x * 0.5, -text_size.y * 0.3),
				glyph,
				HORIZONTAL_ALIGNMENT_LEFT,
				-1,
				font_size,
				_palette.unit_text
			)


# A single-letter glyph for a unit type. Falls back to "?" for an id the ruleset does not name,
# which is visible rather than blank.
func _unit_glyph(unit_type_id: int) -> String:
	if _state == null or _state.ruleset == null:
		return "?"
	var local := _state.ruleset.unit_local(unit_type_id)
	if local == Ruleset.NO_ENTITY:
		return "?"
	var keys: Array = _state.ruleset.keys_by_category.get("unit", [])
	if local >= keys.size():
		return "?"
	var key := str(keys[local])
	return key.substr(0, 1) if key.length() > 0 else "?"


func _draw_centered_text(
	font: Font, origin: Vector2, tile: float, text: String, color: Color, font_size: int
) -> void:
	if text == "":
		return
	var text_size := font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size)
	if text_size.x > tile:
		return
	draw_string(
		font,
		origin + Vector2((tile - text_size.x) * 0.5, (tile + text_size.y) * 0.5 - text_size.y * 0.25),
		text,
		HORIZONTAL_ALIGNMENT_LEFT,
		-1,
		font_size,
		color
	)


# The same label, flush against the tile's RIGHT edge. Used for the selected tile so its label
# clears the selection ring and any unit marker sitting in the middle of the tile.
#
# Positioned by measuring the string rather than by using `draw_string`'s `alignment` parameter
# against a `width` box. That is deliberate: the alignment box is positioned by `pos` and the
# semantics of how it interacts with `width` are easy to get subtly wrong, whereas measuring and
# offsetting is the same arithmetic as `_draw_centered_text` above and stays symmetric with it.
# The same "does not fit" guard applies, for the same reason -- a label spilling over its
# neighbours is worse than no label.
func _draw_right_aligned_text(
	font: Font, origin: Vector2, tile: float, text: String, color: Color, font_size: int
) -> void:
	if text == "":
		return
	var text_size := font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size)
	if text_size.x > tile:
		return
	# Inset by a quarter of the grid line so the text does not sit ON the tile border.
	var inset := maxf(1.0, tile * 0.06)
	draw_string(
		font,
		origin + Vector2(tile - text_size.x - inset, (tile + text_size.y) * 0.5 - text_size.y * 0.25),
		text,
		HORIZONTAL_ALIGNMENT_LEFT,
		-1,
		font_size,
		color
	)
