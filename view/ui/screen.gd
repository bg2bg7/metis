# Base class for every full-screen UI page. Screens are built in code and fill the viewport,
# so they never carry absolute positions or editor-authored layout.
#
# A screen declares its layout in `_build()` and reacts to `handle_intent`. It does not know
# which device produced an intent, and it does not read or write `core/` state.

class_name Screen
extends Control


func _init() -> void:
	# Full rect, spelled as anchors rather than a preset: this is resolution-independent and
	# does not depend on when the layout pass runs.
	anchor_left = 0.0
	anchor_top = 0.0
	anchor_right = 1.0
	anchor_bottom = 1.0
	offset_left = 0.0
	offset_top = 0.0
	offset_right = 0.0
	offset_bottom = 0.0
	# Screens let mouse events fall through to their own children.
	mouse_filter = Control.MOUSE_FILTER_PASS


# Called once by the ScreenStack after the screen is in the tree. Subclasses build their
# tree here instead of overriding `_ready`, so a subclass can never forget `super()`.
func open() -> void:
	_build()


# Handle a device-independent intent. Returns true if it was consumed, which is how the
# stack knows whether to try anything else (e.g. a future back-navigation fallback).
func handle_intent(_intent: int) -> bool:
	return false


# Override: build the screen's node tree.
func _build() -> void:
	pass