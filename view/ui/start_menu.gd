# The start menu: black backdrop, "Arete" wordmark, and a column of menu entries.
#
# Everything is code. The entries come from a data array, so adding a screen is adding a
# row to `_entries()`, not building nodes in the editor.
#
# Selection is explicit rather than left to Godot's focus chain: the screen owns an index,
# and both keyboard intents and hover update it. That keeps arrow keys, mouse and (later)
# gamepad and touch all driving one piece of state.

class_name StartMenuScreen
extends Screen

# Emitted when the player commits an entry. `id` is the entry's StringName.
signal option_chosen(id: StringName)

# Emitted when the highlighted entry changes, by arrow key or by pointer. The future
# preview pane (a ruleset blurb, a save summary) listens to this.
signal option_selected(id: StringName)

const LOGO_TEXT := "Arete"

var _index: int = 0

# Parallel to the buttons actually in the tree, so the index can never drift out of range
# if an entry is later disabled or hidden.
var _buttons: Array[Button] = []
var _ids: Array[StringName] = []
var _buttons_column: VBoxContainer = null
var _hint: Label = null


# The menu contents. Order here is the order on screen and the order the arrow keys walk.
# `hint` is the line shown at the bottom while that entry is selected.
static func _entries() -> Array:
	return [
		{"id": &"new_game", "label": "New Game", "hint": "Start a new game. Not implemented yet."},
		{"id": &"load_game", "label": "Load Game", "hint": "Load a saved game. Not implemented yet."},
		{"id": &"options", "label": "Options", "hint": "Settings. Not implemented yet."},
		{"id": &"mods", "label": "Mods", "hint": "Manage rulesets and mods. Not implemented yet."},
		{"id": &"quit", "label": "Quit", "hint": "Leave Arete."},
	]


func _build() -> void:
	_add_backdrop()
	var column := _add_column()
	_add_logo(column)
	_add_entries(column)
	_add_hint(column)
	_add_footer(column)
	_select(0)


# --- layout ---------------------------------------------------------------------

func _add_backdrop() -> void:
	var backdrop := ColorRect.new()
	backdrop.name = "Backdrop"
	backdrop.color = AreteTheme.COLOR_VOID
	backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	# A backdrop must never eat clicks meant for the buttons above it.
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(backdrop)


func _add_column() -> VBoxContainer:
	var margin := MarginContainer.new()
	margin.name = "Margin"
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	# Custom margins come from the theme; this only makes them proportional on small screens.
	margin.add_theme_constant_override("margin_left", AreteTheme.SPACE_XL * 2)
	margin.add_theme_constant_override("margin_right", AreteTheme.SPACE_XL * 2)
	margin.add_theme_constant_override("margin_top", AreteTheme.SPACE_XL)
	margin.add_theme_constant_override("margin_bottom", AreteTheme.SPACE_XL)
	add_child(margin)

	var center := CenterContainer.new()
	center.name = "Center"
	center.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_child(center)

	var column := VBoxContainer.new()
	column.name = "Column"
	column.alignment = BoxContainer.ALIGNMENT_CENTER
	# The column itself must not swallow clicks, or the backdrop of a wide window becomes
	# dead space around narrow buttons.
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	center.add_child(column)
	return column


func _add_logo(parent: VBoxContainer) -> void:
	var logo := Label.new()
	logo.name = "Logo"
	logo.text = LOGO_TEXT
	logo.theme_type_variation = AreteTheme.VAR_LOGO
	logo.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	logo.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(logo)

	var tagline := Label.new()
	tagline.name = "Tagline"
	tagline.text = "a deterministic 4X engine"
	tagline.theme_type_variation = AreteTheme.VAR_MUTED
	tagline.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	tagline.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(tagline)

	var spacer := Control.new()
	spacer.custom_minimum_size = Vector2(0, AreteTheme.SPACE_XL)
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(spacer)


func _add_entries(parent: VBoxContainer) -> void:
	_buttons_column = VBoxContainer.new()
	_buttons_column.name = "Entries"
	_buttons_column.alignment = BoxContainer.ALIGNMENT_CENTER
	_buttons_column.add_theme_constant_override("separation", AreteTheme.SPACE_XS)
	_buttons_column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(_buttons_column)

	for entry: Dictionary in _entries():
		var id: StringName = entry["id"]
		var button := Button.new()
		button.name = String(id)
		button.text = entry["label"]
		button.theme_type_variation = AreteTheme.VAR_MENU_ITEM
		# The menu owns selection; Godot's own focus ring is redundant with it and would
		# give two competing highlights.
		button.focus_mode = Control.FOCUS_NONE
		button.custom_minimum_size = Vector2(AreteTheme.UI_SCALE * 280.0, 0)
		button.set_meta(&"hint", entry["hint"])
		button.pressed.connect(_on_button_pressed.bind(id))
		# Hover previews the selection the arrow keys would move; it must not re-announce
		# the selection the keyboard already made, or moving the pointer across the column
		# would spam the signal.
		button.mouse_entered.connect(_on_button_hovered.bind(_buttons.size()), CONNECT_DEFERRED)
		_buttons_column.add_child(button)
		_buttons.append(button)
		_ids.append(id)


func _add_hint(parent: VBoxContainer) -> void:
	var spacer := Control.new()
	spacer.custom_minimum_size = Vector2(0, AreteTheme.SPACE_LG)
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(spacer)

	_hint = Label.new()
	_hint.name = "Hint"
	_hint.theme_type_variation = AreteTheme.VAR_MUTED
	_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(_hint)


func _add_footer(parent: VBoxContainer) -> void:
	var spacer := Control.new()
	spacer.size_flags_vertical = Control.SIZE_EXPAND
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(spacer)

	var footer := Label.new()
	footer.name = "Footer"
	footer.text = "Arrow keys or W/S to move    Enter to choose    Esc to clear"
	footer.theme_type_variation = AreteTheme.VAR_MUTED
	footer.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	footer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(footer)


# --- selection ------------------------------------------------------------------

# The single place selection changes. Keyboard and mouse both funnel here, so an
# `option_selected` signal can only fire on a real change.
func _select(index: int) -> void:
	if _buttons.is_empty():
		return
	_index = wrapi(index, 0, _buttons.size())
	for i: int in _buttons.size():
		var button := _buttons[i]
		# `button_pressed` is the toggle state, which is what gives the selected entry its
		# press-style stylebox without moving Godot's global keyboard focus.
		button.set_pressed_no_signal(i == _index)
	var selected := _buttons[_index]
	_hint.text = selected.get_meta(&"hint", "")
	option_selected.emit(_ids[_index])


func selected_id() -> StringName:
	if _ids.is_empty():
		return &""
	return _ids[_index]


func handle_intent(intent: int) -> bool:
	match intent:
		AreteInput.Intent.NAV_UP:
			_select(_index - 1)
			return true
		AreteInput.Intent.NAV_DOWN:
			_select(_index + 1)
			return true
		AreteInput.Intent.ACCEPT:
			_activate()
			return true
		AreteInput.Intent.BACK:
			# Nothing is stacked above the start menu yet, so there is nothing to go back
			# to. Returning true consumes Esc rather than letting it quit the game; when
			# screens can be pushed, this is where the pop goes.
			return true
		_:
			return false


# Commits the current selection.
func _activate() -> void:
	_chosen(selected_id())


# --- events ---------------------------------------------------------------------

func _on_button_hovered(index: int) -> void:
	# Mouse hover moves the same selection the arrow keys move, so the pointer and the
	# keyboard never disagree about what is selected.
	_select(index)


func _on_button_pressed(id: StringName) -> void:
	# A mouse click activates the button directly, so it must not stay selected: the next
	# Enter would otherwise activate it a second time.
	_chosen(id)


func _chosen(id: StringName) -> void:
	option_chosen.emit(id)
	if id == &"quit":
		get_tree().quit()