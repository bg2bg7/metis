# Holds one visible Screen at a time and routes intents to it.
#
# The stack is the only thing that owns screen lifetimes, so a screen can be freed without
# any other screen knowing. It deliberately holds no game state: what to show is decided by
# whoever calls push().

class_name ScreenStack
extends Control

signal screen_changed(screen: Screen)

var _current: Screen = null


func _init() -> void:
	anchor_left = 0.0
	anchor_top = 0.0
	anchor_right = 1.0
	anchor_bottom = 1.0
	offset_left = 0.0
	offset_top = 0.0
	offset_right = 0.0
	offset_bottom = 0.0
	mouse_filter = Control.MOUSE_FILTER_PASS


# Replaces the visible screen, freeing the previous one.
func push(screen: Screen) -> void:
	if _current != null:
		_current.queue_free()
		_current = null
	_current = screen
	add_child(screen)
	# The subclass builds in open(), not _ready, so construction cannot race the tree.
	screen.open()
	screen_changed.emit(screen)


func current() -> Screen:
	return _current


# Connected to the InputRouter. Kept as a plain method so the router signal and any future
# input source feed the exact same path.
func forward_intent(intent: int) -> void:
	if _current == null:
		return
	_current.handle_intent(intent)