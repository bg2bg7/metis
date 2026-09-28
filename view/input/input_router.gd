# Turns device input into AreteInput.Intent signals. Lives above the GUI on purpose.
#
# `_input` runs before Godot's Control focus handling, so consuming an event here keeps the
# built-in arrow-key focus navigation from fighting the screen's own selection model. Only
# events we have an Intent for are consumed -- everything else (mouse, clicks, text) flows
# on to the Controls untouched.
#
# This node is the seam for future devices: a touch-gesture recognizer or an on-screen
# gamepad pad can call `emit_intent` and the screens cannot tell the difference.

class_name InputRouter
extends Node

signal intent_received(intent: int)


func _input(event: InputEvent) -> void:
	# Held keys repeat; a menu wants one step per physical press.
	if event.is_echo():
		return
	var intent := AreteInput.intent_of(event)
	if intent == AreteInput.NO_INTENT:
		return
	emit_intent(intent)
	get_viewport().set_input_as_handled()


# Public entry point for any non-event input source (touch gestures, on-screen controls).
func emit_intent(intent: int) -> void:
	intent_received.emit(intent)