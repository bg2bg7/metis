# The map screen: the game itself. A MapCanvas plus a status panel and a selection panel.
#
# Built entirely in code, like every other screen (AGENTS.md: "everything else is scripted").
# It READS a GameSession and never mutates sim state except through the session's `request_*`
# methods, each of which builds an Action and runs it through validate -> apply.
#
# Two deliberate absences, both documented in docs/architecture/view.md:
#
#   - No fog of war. The whole map is drawn, always. Terrain, units, cities and ownership are
#     public information by design (chess-like), which is why there is no visibility test in
#     `_draw` anywhere.
#   - No orders by drag. Selection is by click or by the arrow keys, and orders are buttons in
#     the panel. A drag-to-order gesture is a later concern, and keeping the two apart means the
#     camera's pan never has to guess a player's intent.

class_name MapScreen
extends Screen

# The panel on the right. Wide enough for a unit line and three buttons at FS_BODY.
const PANEL_WIDTH := 300

var _session: GameSession
var _palette: TerrainPalette
var _canvas: MapCanvas
var _status: Label
var _selection_title: Label
var _selection_detail: Label
var _orders: VBoxContainer

# Buttons that act on the selection. Held so they can be enabled/disabled as the selection
# changes, rather than built and freed per selection.
var _button_found: Button
var _button_move: Button
var _button_create: Button


func _init() -> void:
	super()
	# Named, so the screen is addressable in the scene tree and in a debugger's node list.
	# Without this a Screen shows up as an anonymous @Control@N, which makes "which screen is
	# this?" a question the tree cannot answer.
	name = "MapScreen"
	_session = GameSession.new()


func _build() -> void:
	var error := _session.new_game()
	_palette = TerrainPalette.for_ruleset(_session.ruleset_path)

	_add_backdrop()
	_canvas = _add_canvas()
	_add_panel()

	if error != "":
		# A failed load leaves the canvas empty and says why, rather than crashing or showing a
		# silently blank map. This is the one place the screen reports an error as text.
		_status.text = "failed to start: %s" % error
		return

	_session.state_changed.connect(_on_state_changed)
	_canvas.bind(_session.state, _palette)
	_canvas.cell_selected.connect(_on_cell_selected)
	# Open with the starting settler SELECTED and the camera ON it, so the first thing on screen
	# is the unit the player is meant to give orders to. Centring on the map's middle instead
	# would leave the settler at (5,5) off in a corner of a 64x48 map, which is easy to miss.
	var start := _session.state.cell(GameSession.START_X, GameSession.START_Y)
	_canvas.select_cell(start)
	_canvas.center_on_cell(start)
	_refresh()


# --- layout ----------------------------------------------------------------------------

func _add_backdrop() -> void:
	var backdrop := ColorRect.new()
	backdrop.name = "Backdrop"
	backdrop.color = AreteTheme.COLOR_VOID
	backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(backdrop)


func _add_canvas() -> MapCanvas:
	var canvas := MapCanvas.new()
	canvas.name = "MapCanvas"
	# Fills everything except the right-hand panel.
	canvas.anchor_left = 0.0
	canvas.anchor_top = 0.0
	canvas.anchor_right = 1.0
	canvas.anchor_bottom = 1.0
	canvas.offset_right = -PANEL_WIDTH
	canvas.offset_bottom = 0.0
	add_child(canvas)
	return canvas


func _add_panel() -> void:
	var panel := PanelContainer.new()
	panel.name = "Panel"
	panel.theme_type_variation = AreteTheme.VAR_PANEL
	panel.anchor_left = 1.0
	panel.anchor_top = 0.0
	panel.anchor_right = 1.0
	panel.anchor_bottom = 1.0
	panel.offset_left = -PANEL_WIDTH
	panel.offset_top = 0.0
	panel.offset_right = 0.0
	panel.offset_bottom = 0.0
	add_child(panel)

	var column := VBoxContainer.new()
	column.name = "Column"
	column.add_theme_constant_override("separation", AreteTheme.SPACE_MD)
	panel.add_child(column)

	var title := Label.new()
	title.name = "Title"
	title.text = "Arete"
	title.theme_type_variation = AreteTheme.VAR_TITLE
	title.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(title)

	_status = Label.new()
	_status.name = "Status"
	_status.theme_type_variation = AreteTheme.VAR_MUTED
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_status.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(_status)

	column.add_child(_separator())

	_selection_title = Label.new()
	_selection_title.name = "SelectionTitle"
	_selection_title.theme_type_variation = AreteTheme.VAR_BODY
	_selection_title.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(_selection_title)

	_selection_detail = Label.new()
	_selection_detail.name = "SelectionDetail"
	_selection_detail.theme_type_variation = AreteTheme.VAR_MUTED
	_selection_detail.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_selection_detail.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(_selection_detail)

	column.add_child(_separator())

	_orders = VBoxContainer.new()
	_orders.name = "Orders"
	_orders.add_theme_constant_override("separation", AreteTheme.SPACE_XS)
	column.add_child(_orders)

	_button_found = _add_order_button("Found City", _on_found_city)
	_button_move = _add_order_button("Move to Selected", _on_move_to_selected)
	_button_create = _add_order_button("Create Settler Here", _on_create_settler)

	var spacer := Control.new()
	spacer.size_flags_vertical = Control.SIZE_EXPAND
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(spacer)

	_add_order_button("End Turn", _on_end_turn)

	var hint := Label.new()
	hint.name = "Hint"
	hint.text = "Wheel to zoom    Middle-drag to pan    Arrows to pan    Click a tile"
	hint.theme_type_variation = AreteTheme.VAR_MUTED
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(hint)


func _separator() -> HSeparator:
	var line := HSeparator.new()
	line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return line


func _add_order_button(text: String, handler: Callable) -> Button:
	var button := Button.new()
	button.name = text.replace(" ", "")
	button.text = text
	button.theme_type_variation = AreteTheme.VAR_MENU_ITEM
	button.add_theme_font_size_override("font_size", AreteTheme.FS_BODY)
	# These are click targets, not a focus chain: the map keeps the keyboard for panning.
	button.focus_mode = Control.FOCUS_NONE
	button.pressed.connect(handler)
	_orders.add_child(button)
	return button


# --- refresh ---------------------------------------------------------------------------

func _on_state_changed(_reason: StringName) -> void:
	_refresh()


func _refresh() -> void:
	if _session.state == null:
		return
	_canvas.queue_redraw()

	var units := _session.live_units()
	var cities := _session.live_cities()
	# The first unit is named in the status line, because "Units 1" does not say WHICH unit is
	# under the cursor, and at low zoom the circle marker is easy to lose among the tiles.
	var subject := ""
	if not units.is_empty():
		subject = "    " + _session.describe_unit(units[0]).split("  ")[0]
	_status.text = "Turn %d    Units %d    Cities %d    Zoom %.0f%%%s" % [
		_session.turn,
		units.size(),
		cities.size(),
		_canvas.zoom() * 100.0,
		subject,
	]

	var selected := _canvas.selected_cell()
	if selected < 0:
		_selection_title.text = "No selection"
		_selection_detail.text = "Click a tile."
		_set_orders_enabled(false, false, false)
		return

	var coords := _session.state.coords(selected)
	var terrain_id: int = _session.state.terrain[selected]
	_selection_title.text = "Tile %d,%d" % [coords.x, coords.y]

	# What is on the tile, in priority order: a city, then the first unit, then terrain alone.
	var lines := PackedStringArray()
	var city := _session.city_at(coords.x, coords.y)
	if city != GameState.NO_CITY:
		var city_index := GameState.handle_index(city)
		# The city's name, which the sim stores as an index into its nation's list. The screen is
		# the right place to show the FULL name: the map label is small and skipped when it will
		# not fit, so this panel is where a long name is always readable.
		var city_name := CityRules.city_display_name(_session.state, city_index)
		lines.append("City %s, owner %d" % [city_name, _session.state.city_owner[city_index]])
		lines.append(
			"food %d  production %d  trade %d" % [
				_session.state.city_food[city_index],
				_session.state.city_production[city_index],
				_session.state.city_trade[city_index],
			]
		)

	var unit := _session.state.first_unit_at(selected)
	if unit != GameState.NO_HANDLE:
		lines.append(_session.describe_unit(unit))

	lines.append("terrain: %s" % _palette.terrain_label(terrain_id))
	lines.append("owner %d" % _session.state.owner[selected])
	_selection_detail.text = "\n".join(lines)

	# Button state comes from the SAME validation the apply path uses, so a button is enabled
	# exactly when its order would be accepted. A view that decided this for itself could
	# disagree with the sim, which is how a UI ends up offering an order that then fails.
	var unit_handle := _session.state.first_unit_at(selected)
	var can_found := (
		unit_handle != GameState.NO_HANDLE
		and _session.validate(GameAction.found_city(_session.local_player, unit_handle))
			== GameAction.OK
	)
	_set_orders_enabled(can_found, unit_handle != GameState.NO_HANDLE, _session.live_units().size() > 0)


func _set_orders_enabled(found: bool, move: bool, create: bool) -> void:
	if _button_found != null:
		_button_found.disabled = not found
	if _button_move != null:
		_button_move.disabled = not move
	if _button_create != null:
		_button_create.disabled = not create


func _on_cell_selected(_cell: int) -> void:
	_refresh()


# --- orders ----------------------------------------------------------------------------

# Every handler reports a refusal in the status line rather than failing silently. The error
# code is the sim's, so what the player reads is the reason the engine actually gave.
func _on_found_city() -> void:
	var unit := _session.state.first_unit_at(_canvas.selected_cell())
	if unit == GameState.NO_HANDLE:
		return
	var code := _session.request_found_city(unit)
	_report(code, "founded a city")


func _on_create_settler() -> void:
	var coords := _session.state.coords(_canvas.selected_cell())
	var code := _session.request_create_unit(_session.unit_type_id("SETTLER"), coords.x, coords.y)
	_report(code, "created a settler")


# Moves the currently selected unit to the currently selected tile, one step at a time. A real
# move order is a path (build-order phase 8's pathfinding); this walks the single step that
# brings the unit closer, which is enough to exercise the movement rules by hand.
func _on_move_to_selected() -> void:
	var target := _canvas.selected_cell()
	var unit := _first_movable_unit()
	if unit == GameState.NO_HANDLE:
		_report(GameAction.ERR_NO_SUCH_UNIT, "")
		return
	var direction := _direction_toward(unit, target)
	if direction < 0:
		_report(GameAction.ERR_BAD_DIRECTION, "")
		return
	var code := _session.request_move_unit(unit, direction)
	_report(code, "moved a unit")


func _on_end_turn() -> void:
	var code := _session.request_end_turn()
	_report(code, "ended the turn")


# The unit to move: one on the selected tile if there is one, else the first live unit. Keeping
# this rule in one function means the button's subject is the same as its label's promise.
func _first_movable_unit() -> int:
	var on_tile := _session.state.first_unit_at(_canvas.selected_cell())
	if on_tile != GameState.NO_HANDLE:
		return on_tile
	var live := _session.live_units()
	if live.is_empty():
		return GameState.NO_HANDLE
	return live[0]


# The direction index (GameAction's packed order) that steps `unit` toward `target`. Returns -1
# when they are the same cell. Uses the same 8-way delta table the sim moves by, read from
# TurnPipeline so the view cannot disagree with the engine about what a direction means.
func _direction_toward(unit: int, target: int) -> int:
	var index := GameState.handle_index(unit)
	var from := Vector2i(_session.state.unit_x[index], _session.state.unit_y[index])
	var to := _session.state.coords(target)
	var dx := signi(to.x - from.x)
	var dy := signi(to.y - from.y)
	if dx == 0 and dy == 0:
		return -1
	for dir in GameAction.DIR_COUNT:
		if TurnPipeline.DIR_DX[dir] == dx and TurnPipeline.DIR_DY[dir] == dy:
			return dir
	return -1


# The single place a refusal is turned into player-facing text.
func _report(code: int, what: String) -> void:
	_refresh()
	if code == GameAction.OK:
		_status.text = "%s.  Turn %d" % [what.capitalize(), _session.turn]
		return
	var reason := CityRules.found_city_reason(code)
	if reason == "":
		reason = _generic_reason(code)
	_status.text = "refused: %s" % reason


# Reasons for codes that are not city-founding. `found_city_reason` covers the shared ones;
# these are the movement-specific refusals.
func _generic_reason(code: int) -> String:
	match code:
		GameAction.ERR_NO_MOVEMENT:
			return "no movement points left (end the turn)"
		GameAction.ERR_BAD_DIRECTION:
			return "no direction from here to there"
		GameAction.ERR_OUT_OF_BOUNDS:
			return "that is off the map"
		GameAction.ERR_NOT_YOUR_UNIT:
			return "that unit is not yours"
		GameAction.ERR_NO_SUCH_UNIT:
			return "no unit to order"
		GameAction.ERR_UNIT_TABLE_FULL:
			return "no free unit slots"
		GameAction.ERR_UNKNOWN_UNIT_TYPE:
			return "the ruleset has no such unit"
		GameAction.ERR_UNKNOWN_ACTION:
			return "the action failed"
	return "reason %d" % code


# --- intents ---------------------------------------------------------------------------

func handle_intent(intent: int) -> bool:
	match intent:
		AreteInput.Intent.NAV_UP:
			_canvas.move_selection(0, -1)
			return true
		AreteInput.Intent.NAV_DOWN:
			_canvas.move_selection(0, 1)
			return true
		AreteInput.Intent.NAV_LEFT:
			_canvas.move_selection(-1, 0)
			return true
		AreteInput.Intent.NAV_RIGHT:
			_canvas.move_selection(1, 0)
			return true
		AreteInput.Intent.ACCEPT:
			# Enter is the primary order on the selection: found a city if that is legal,
			# otherwise move toward the selected tile. The order is chosen by what the sim
			# accepts, not by a guess, so Enter never does something the engine would refuse.
			if _button_found != null and not _button_found.disabled:
				_on_found_city()
				return true
			_on_move_to_selected()
			return true
		AreteInput.Intent.BACK:
			# No screen is stacked above the map yet, so there is nothing to return to.
			# Consuming Esc keeps it from quitting the game mid-turn.
			return true
	return false
