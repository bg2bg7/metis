# Terrain palette loader. `view/` only -- presentation data, never sim state.
#
# A palette answers exactly one question: given an interned terrain id, what color is that
# tile? It is deliberately NOT part of the ruleset. Colors are presentation, so they must
# never be hashed (Checkpoint.hash_ruleset), saved, or sent over the wire -- a palette tweak
# that invalidated every recorded checkpoint hash, or that desynced two peers who picked
# different colors, would be a real bug caused by a cosmetic edit.
#
# The ruleset manifest names a palette by RELATIVE PATH (`"palette": "terrain/default.json"`),
# which keeps "which palette belongs to this ruleset" in one place without putting the colors
# themselves in hashed data. Two rulesets that code terrain identically can share one file.
#
# Keyed by terrain ID, not by name: the engine resolves a palette without touching a string,
# and a palette does not have to agree with a ruleset about spelling -- only about numbers.
# That is the same discipline the sim uses, applied to the one place a string would be tempting.
#
# Colours are `Color`, which is a float type. That is correct HERE and only here: `view/` is
# outside the no-floats rule (AGENTS.md section 0 scopes it to simulation code), and a color is
# a rendering value rather than a game value. Nothing in this file is ever read by `core/`.

class_name TerrainPalette
extends RefCounted

# Where palettes live, relative to the project. The manifest's `palette` value is resolved
# against this, so a manifest never contains an absolute path.
const PALETTE_DIR := "res://view/palette/"

# Shown when a ruleset names no palette, or names one that is missing. Deliberately loud
# magenta rather than a plausible green: a missing palette should be obvious, not plausible.
const MISSING_COLOR := Color(1.0, 0.0, 1.0, 1.0)

# Chrome: grid lines, city and unit markers, selection. Same file, so a palette is one complete
# visual identity rather than half of one.
var background: Color = Color(0.06, 0.08, 0.06, 1.0)
var grid_line: Color = Color(0.16, 0.2, 0.15, 1.0)
var grid_line_width: int = 1
var city_fill: Color = Color(0.79, 0.63, 0.15, 1.0)
var city_text: Color = Color(0.1, 0.08, 0.03, 1.0)
var unit_fill: Color = Color(0.91, 0.91, 0.91, 1.0)
var unit_text: Color = Color(0.1, 0.1, 0.1, 1.0)
var city_border: Color = Color(0.94, 0.82, 0.38, 1.0)
var unit_border: Color = Color(0.0, 0.0, 0.0, 1.0)
var selection: Color = Color(0.32, 0.69, 0.69, 1.0)

# City NAME text, drawn under the city marker at the bottom of its tile. Separate from
# `city_text` (which is the glyph ON the marker) because the name sits over terrain rather than
# over the city fill, so it needs to contrast with the grass, not with the gold badge.
var city_name: Color = Color(0.97, 0.97, 0.90, 1.0)
# A dark outline behind that text, so a name stays legible over any terrain colour. A name is
# data-driven and a ruleset may add bright terrain; baking the contrast into the text colour
# alone would make it unreadable on some future palette.
var city_name_shadow: Color = Color(0.0, 0.0, 0.0, 0.75)

# Label toggles. The map screen may override these per session.
var show_terrain_labels: bool = false
var show_coord_labels: bool = false

var name: String = ""
var loaded: bool = false

# Palette entries, by interned terrain id. A PackedInt32Array of ids would not help here --
# this is looked up once per visible tile per redraw, and a Dictionary read by key is exactly
# what a palette is for. It is never iterated in a sim path, because this is not a sim path.
var _terrain: Dictionary = {}


# Loads a palette by the manifest's relative path. Never fails hard: a missing or malformed
# palette yields a palette whose tiles render as MISSING_COLOR, because a cosmetic file being
# absent must not stop the game from starting. `loaded` reports what happened.
static func load_palette(relative_path: String) -> TerrainPalette:
	var palette := new()
	if relative_path.strip_edges() == "":
		return palette
	var path := PALETTE_DIR + relative_path
	if not FileAccess.file_exists(path):
		push_warning("terrain palette not found: %s" % path)
		return palette
	var text := FileAccess.get_file_as_string(path)
	if text == "":
		push_warning("terrain palette unreadable: %s" % path)
		return palette
	var parsed: Variant = JSON.parse_string(text)
	if not parsed is Dictionary:
		push_warning("terrain palette is not a JSON object: %s" % path)
		return palette
	palette._read(parsed as Dictionary)
	palette.loaded = true
	return palette


# Resolves the palette a ruleset names, falling back to the default file.
static func for_ruleset(ruleset_path: String) -> TerrainPalette:
	var relative := "default.json"
	var text := FileAccess.get_file_as_string(ruleset_path)
	if text != "":
		var parsed: Variant = JSON.parse_string(text)
		if parsed is Dictionary:
			relative = str((parsed as Dictionary).get("palette", "default.json"))
	return load_palette(relative)


func _read(json: Dictionary) -> void:
	name = str(json.get("name", ""))

	var terrain_table: Variant = json.get("terrain", {})
	if terrain_table is Dictionary:
		# Iterated here without sorting: the RESULT is a keyed lookup table, so insertion order
		# cannot affect any outcome. This is view code and not a sim path, but the reason is
		# recorded because "unsorted dictionary iteration" is the kind of line that looks like a
		# violation on review and should not have to be re-litigated.
		for key: Variant in (terrain_table as Dictionary):
			var id := str(key).to_int()
			var entry: Variant = (terrain_table as Dictionary)[key]
			if not entry is Dictionary:
				continue
			var color := _color_of(entry as Dictionary, "color", MISSING_COLOR)
			var text_color := _color_of(entry as Dictionary, "text_color", _readable_on(color))
			# `label` is the human-readable name shown over a tile. Absent, it falls back to the
			# id at lookup time, which is honest rather than a blank.
			var label := str((entry as Dictionary).get("label", ""))
			_terrain[id] = {"color": color, "text_color": text_color, "label": label}

	var chrome: Variant = json.get("chrome", {})
	if chrome is Dictionary:
		var c: Dictionary = chrome
		background = _color_of(c, "background", background)
		grid_line = _color_of(c, "grid_line", grid_line)
		grid_line_width = maxi(0, int(c.get("grid_line_width", grid_line_width)))
		city_fill = _color_of(c, "city_fill", city_fill)
		city_text = _color_of(c, "city_text", city_text)
		unit_fill = _color_of(c, "unit_fill", unit_fill)
		unit_text = _color_of(c, "unit_text", unit_text)
		city_border = _color_of(c, "city_border", city_border)
		unit_border = _color_of(c, "unit_border", unit_border)
		selection = _color_of(c, "selection", selection)
		city_name = _color_of(c, "city_name", city_name)
		city_name_shadow = _color_of(c, "city_name_shadow", city_name_shadow)

	var labels: Variant = json.get("labels", {})
	if labels is Dictionary:
		show_terrain_labels = bool((labels as Dictionary).get("show_terrain", false))
		show_coord_labels = bool((labels as Dictionary).get("show_coords", false))


# The fill for a terrain id. An id with no entry gets MISSING_COLOR, so a ruleset that adds
# terrain is visibly unfinished rather than invisibly blank.
func terrain_color(terrain_id: int) -> Color:
	var entry: Variant = _terrain.get(terrain_id, null)
	if entry == null:
		return MISSING_COLOR
	return (entry as Dictionary)["color"]


func terrain_text_color(terrain_id: int) -> Color:
	var entry: Variant = _terrain.get(terrain_id, null)
	if entry == null:
		return _readable_on(MISSING_COLOR)
	return (entry as Dictionary)["text_color"]


# A short label for a tile, used when terrain labels are on. Returns the id as text when the
# palette names no label: a number is more useful than nothing, and it is honest about what it
# is. View-only, so a string here costs nothing.
func terrain_label(terrain_id: int) -> String:
	var entry: Variant = _terrain.get(terrain_id, null)
	if entry == null:
		return "?%d" % terrain_id
	var label := str((entry as Dictionary).get("label", ""))
	return label if label != "" else str(terrain_id)


# Black or white, whichever contrasts with the fill. Used when a palette omits `text_color`
# and when drawing a label over a color we did not choose.
static func _readable_on(fill: Color) -> Color:
	# Rec. 709 luma. The threshold is deliberately in the middle rather than tuned per color:
	# this is a fallback, and a palette that cares sets `text_color` explicitly.
	var luma := 0.2126 * fill.r + 0.7152 * fill.g + 0.0722 * fill.b
	return Color(0.0, 0.0, 0.0, 1.0) if luma > 0.5 else Color(1.0, 1.0, 1.0, 1.0)


static func _color_of(source: Dictionary, key: String, fallback: Color) -> Color:
	var raw: Variant = source.get(key, null)
	if raw == null:
		return fallback
	var text := str(raw)
	if not text.begins_with("#"):
		# `Color.html` also accepts named colors, which is a convenience a palette may use.
		var named := Color.from_string(text, fallback)
		return named
	# `Color.html` treats a leading `#` as part of an HTML color and parses it correctly.
	var parsed := Color.html(text)
	# An unparseable value yields opaque black, which is indistinguishable from a deliberate
	# choice. A palette that meant black can say so in another way; a typo should be visible.
	if parsed == Color(0, 0, 0, 1) and text.to_lower() not in ["#000", "#000000", "#000000ff"]:
		push_warning("terrain palette: could not parse color `%s`" % text)
	return parsed
