# View-only theme factory. Builds Arete's entire UI theme in code, so no .tres theme
# resource and no Inspector work is needed (AGENTS.md section 1: view/ holds no sim logic,
# reads engine API only).
#
# Every theme item name used here was read from the live default theme
# (`ThemeDB.get_default_theme().get_*_list(type)`) rather than recalled.
#
# Naming: this file owns the *design tokens* (palette + metrics) and the theme variants
# derived from them. Screens consume tokens by name; they never hardcode a color.

class_name AreteTheme
extends RefCounted

# --- Palette ---------------------------------------------------------------------
# Dark, near-black base. Contrast ratios against PANEL are all comfortably legible at
# the sizes used by the start menu.

const COLOR_VOID := Color(0.0, 0.0, 0.0, 1.0)          # start-menu backdrop
const COLOR_BACKDROP := Color(0.035, 0.039, 0.047, 1.0)
const COLOR_PANEL := Color(0.078, 0.086, 0.102, 0.96)
const COLOR_PANEL_EDGE := Color(0.22, 0.24, 0.29, 1.0)
const COLOR_INK := Color(0.902, 0.914, 0.937, 1.0)      # primary text
const COLOR_INK_MUTED := Color(0.51, 0.545, 0.604, 1.0) # secondary text
const COLOR_INK_DIM := Color(0.278, 0.302, 0.345, 1.0)  # disabled text
const COLOR_ACCENT := Color(0.898, 0.706, 0.278, 1.0)   # aged-gold accent
const COLOR_ACCENT_DEEP := Color(0.612, 0.451, 0.145, 1.0)
const COLOR_FOCUS := Color(0.318, 0.686, 0.882, 1.0)

# --- Metrics ---------------------------------------------------------------------
# One knob drives nearly every size in the UI, so a UI-scale setting or a small-screen
# breakpoint can retune the whole interface by changing UI_SCALE.

const UI_SCALE := 1.0

const SPACE_XS := 4
const SPACE_SM := 8
const SPACE_MD := 16
const SPACE_LG := 24
const SPACE_XL := 40

const RADIUS := 4

const FS_CAPTION := 14
const FS_BODY := 18
const FS_TITLE := 28
const FS_LOGO := 104

# Theme type variations, registered on the returned Theme. Screens set these on a
# Control via `theme_type_variation`, which keeps per-node overrides out of screen code.
const VAR_LOGO := &"AreteLogo"
const VAR_TITLE := &"AreteTitle"
const VAR_BODY := &"AreteBody"
const VAR_MUTED := &"AreteMuted"
const VAR_MENU_ITEM := &"AreteMenuItem"
const VAR_PANEL := &"AretePanel"


# Builds the theme. Returns a fresh Theme each call; callers hand it to the root Control,
# from which every descendant inherits it.
static func build() -> Theme:
	var theme := Theme.new()

	# Inherit the engine's font (and its system-font fallback) as the default, so this
	# theme never has to ship a font file to render legible text. A project that later
	# adds a font replaces just this line.
	theme.default_font = ThemeDB.get_fallback_font()
	theme.default_font_size = _scaled(FS_BODY)

	_add_panel_styleboxes(theme)
	_add_text_variations(theme)
	_add_menu_button_styleboxes(theme)
	_add_container_constants(theme)
	return theme


# --- styleboxes ------------------------------------------------------------------

static func _add_panel_styleboxes(theme: Theme) -> void:
	var panel := _flat(COLOR_PANEL, RADIUS, COLOR_PANEL_EDGE, 1)
	panel.set_content_margin_all(_scaled(SPACE_MD))
	theme.set_stylebox(&"panel", &"PanelContainer", panel)
	theme.set_stylebox(&"panel", &"Panel", panel)

	var card := _flat(COLOR_PANEL, RADIUS + 2, COLOR_PANEL_EDGE, 1)
	card.set_content_margin_all(_scaled(SPACE_LG))
	theme.set_type_variation(VAR_PANEL, &"PanelContainer")
	theme.set_stylebox(&"panel", VAR_PANEL, card)


# Button styling lives on a type variation so plain engine Buttons stay unstyled and a
# screen opts in explicitly.
static func _add_menu_button_styleboxes(theme: Theme) -> void:
	theme.set_type_variation(VAR_MENU_ITEM, &"Button")
	var type := VAR_MENU_ITEM

	var idle := _flat(Color(0, 0, 0, 0), RADIUS, Color(0, 0, 0, 0), 0)
	idle.set_content_margin_all(_scaled(SPACE_SM))
	idle.content_margin_left = _scaled(SPACE_MD)
	idle.content_margin_right = _scaled(SPACE_MD)
	idle.content_margin_top = _scaled(SPACE_SM)
	idle.content_margin_bottom = _scaled(SPACE_SM)

	var hover := idle.duplicate()
	hover.bg_color = Color(COLOR_ACCENT.r, COLOR_ACCENT.g, COLOR_ACCENT.b, 0.13)
	hover.border_color = COLOR_ACCENT_DEEP
	hover.set_border_width_all(1)

	var pressed := idle.duplicate()
	pressed.bg_color = Color(COLOR_ACCENT.r, COLOR_ACCENT.g, COLOR_ACCENT.b, 0.22)
	pressed.border_color = COLOR_ACCENT
	pressed.set_border_width_all(1)

	var disabled := idle.duplicate()
	disabled.draw_center = false

	var focus := idle.duplicate()
	focus.bg_color = Color(0, 0, 0, 0)
	focus.border_color = COLOR_FOCUS
	focus.set_border_width_all(2)

	theme.set_stylebox(&"normal", type, idle)
	theme.set_stylebox(&"hover", type, hover)
	theme.set_stylebox(&"pressed", type, pressed)
	theme.set_stylebox(&"disabled", type, disabled)
	theme.set_stylebox(&"focus", type, focus)

	theme.set_font_size(&"font_size", type, _scaled(FS_TITLE))
	theme.set_color(&"font_color", type, COLOR_INK)
	theme.set_color(&"font_hover_color", type, COLOR_ACCENT)
	theme.set_color(&"font_pressed_color", type, COLOR_ACCENT)
	theme.set_color(&"font_focus_color", type, COLOR_INK)
	theme.set_color(&"font_disabled_color", type, COLOR_INK_DIM)
	theme.set_color(&"font_hover_pressed_color", type, COLOR_ACCENT)
	theme.set_constant(&"h_separation", type, _scaled(SPACE_SM))


static func _add_text_variations(theme: Theme) -> void:
	_text(theme, VAR_LOGO, FS_LOGO, COLOR_ACCENT, 2, Color(COLOR_ACCENT_DEEP.r, COLOR_ACCENT_DEEP.g, COLOR_ACCENT_DEEP.b, 0.45))
	_text(theme, VAR_TITLE, FS_TITLE, COLOR_INK, 0, Color(0, 0, 0, 0))
	_text(theme, VAR_BODY, FS_BODY, COLOR_INK, 0, Color(0, 0, 0, 0))
	_text(theme, VAR_MUTED, FS_CAPTION, COLOR_INK_MUTED, 0, Color(0, 0, 0, 0))


static func _text(
	theme: Theme, variation: StringName, font_size: int, color: Color, outline: int, outline_color: Color
) -> void:
	theme.set_type_variation(variation, &"Label")
	theme.set_font_size(&"font_size", variation, _scaled(font_size))
	theme.set_color(&"font_color", variation, color)
	theme.set_constant(&"outline_size", variation, _scaled(outline))
	theme.set_color(&"font_outline_color", variation, outline_color)


static func _add_container_constants(theme: Theme) -> void:
	var separation := _scaled(SPACE_SM)
	# A BoxContainer reads its gap from `separation`, which is why the grid's two keys
	# are named differently -- these are theme item names, not our own.
	theme.set_constant(&"separation", &"VBoxContainer", separation)
	theme.set_constant(&"separation", &"HBoxContainer", separation)
	theme.set_constant(&"h_separation", &"GridContainer", separation)
	theme.set_constant(&"v_separation", &"GridContainer", separation)

	var margin := _scaled(SPACE_MD)
	theme.set_constant(&"margin_left", &"MarginContainer", margin)
	theme.set_constant(&"margin_right", &"MarginContainer", margin)
	theme.set_constant(&"margin_top", &"MarginContainer", margin)
	theme.set_constant(&"margin_bottom", &"MarginContainer", margin)


# --- helpers ---------------------------------------------------------------------

# Every metric goes through here, so UI_SCALE (or a future per-platform override) is the
# one place sizing is decided. Returns an int because theme metrics are ints.
static func _scaled(value: int) -> int:
	return maxi(1, int(round(float(value) * UI_SCALE)))


static func _flat(bg: Color, radius: int, border: Color, border_width: int) -> StyleBoxFlat:
	var box := StyleBoxFlat.new()
	box.bg_color = bg
	box.border_color = border
	box.set_corner_radius_all(_scaled(radius))
	box.set_border_width_all(border_width)
	box.anti_aliasing = true
	return box