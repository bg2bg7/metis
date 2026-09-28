# The input library. `view/` only -- it reads no sim state and mutates none.
#
# Purpose: give the UI a *device-independent vocabulary*. Screens ask for intents
# (NAV_UP, ACCEPT, ...), never for keys, buttons, taps or axis values. Adding a device
# later is adding bindings here, not editing a screen.
#
# Bindings are installed at runtime from the table below, so `project.godot` carries no
# input entries and there is exactly one source of truth for them. Everything is
# programmatic by design.
#
# Adding gamepad later (no screen changes):
#   append {"action": ACTION_ACCEPT, "buttons": [JOY_BUTTON_A]} to the table, and in
#   `install()` add the matching InputEventJoypadButton / InputEventJoypadMotion loop.
# Touch needs no binding at all: a tap arrives as a simulated mouse click on the Control
# under the finger, which the menu already handles.

class_name AreteInput
extends RefCounted

# The vocabulary. Screens switch on these; nothing else.
enum Intent { NAV_UP, NAV_DOWN, NAV_LEFT, NAV_RIGHT, ACCEPT, BACK }

const ACTION_NAV_UP := &"arete_nav_up"
const ACTION_NAV_DOWN := &"arete_nav_down"
const ACTION_NAV_LEFT := &"arete_nav_left"
const ACTION_NAV_RIGHT := &"arete_nav_right"
const ACTION_ACCEPT := &"arete_accept"
const ACTION_BACK := &"arete_back"

# Returned by `intent_of` when an event means nothing to us.
const NO_INTENT := -1


# Maps an event to an Intent, or NO_INTENT. The router is the only caller; screens never
# see an InputEvent.
static func intent_of(event: InputEvent) -> int:
	for entry: Dictionary in _actions():
		if event.is_action_pressed(entry["action"]):
			return entry["intent"]
	return NO_INTENT


# Registers the actions and their keyboard bindings with InputMap. Idempotent: calling it
# twice does not duplicate events.
static func install() -> void:
	for entry: Dictionary in _actions():
		var action: StringName = entry["action"]
		if not InputMap.has_action(action):
			InputMap.add_action(action)

	for entry: Dictionary in _bindings():
		var action: StringName = entry["action"]
		for key: int in entry["keys"]:
			var event := InputEventKey.new()
			# Physical keycodes, so WASD keeps its shape on a non-QWERTY layout.
			event.physical_keycode = key as Key
			if not InputMap.action_has_event(action, event):
				InputMap.action_add_event(action, event)


# Action -> Intent. The arrow keys and WASD are both offered: WASD costs nothing and makes
# the menu usable one-handed.
static func _actions() -> Array:
	return [
		{"action": ACTION_NAV_UP, "intent": Intent.NAV_UP},
		{"action": ACTION_NAV_DOWN, "intent": Intent.NAV_DOWN},
		{"action": ACTION_NAV_LEFT, "intent": Intent.NAV_LEFT},
		{"action": ACTION_NAV_RIGHT, "intent": Intent.NAV_RIGHT},
		{"action": ACTION_ACCEPT, "intent": Intent.ACCEPT},
		{"action": ACTION_BACK, "intent": Intent.BACK},
	]


# Action -> physical keycodes.
static func _bindings() -> Array:
	return [
		{"action": ACTION_NAV_UP, "keys": [KEY_UP, KEY_W]},
		{"action": ACTION_NAV_DOWN, "keys": [KEY_DOWN, KEY_S]},
		{"action": ACTION_NAV_LEFT, "keys": [KEY_LEFT, KEY_A]},
		{"action": ACTION_NAV_RIGHT, "keys": [KEY_RIGHT, KEY_D]},
		{"action": ACTION_ACCEPT, "keys": [KEY_ENTER, KEY_KP_ENTER, KEY_SPACE]},
		{"action": ACTION_BACK, "keys": [KEY_ESCAPE]},
	]