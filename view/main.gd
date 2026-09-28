# Godot entry point (application/run/main_scene). The only script the engine starts.
#
# Its whole job: create the window-level layer, install input bindings, wire the input
# router to the screen stack, and show the first screen. No layout, no game state.
#
# Everything below the root node is built in code -- there are no scene files to edit.

extends Node

var _stack: ScreenStack
var _router: InputRouter

# The built theme. Held so it is not collected while the stack references it, and so a
# later Options screen has a handle to retune live.
var _theme: Theme


func _ready() -> void:
	# The engine's clear colour is what shows through before the first frame of UI, and
	# behind any window aspect the UI does not cover. Black, matching the start menu.
	RenderingServer.set_default_clear_color(AreteTheme.COLOR_VOID)
	get_window().title = "Arete"

	# Bindings are registered here rather than in project.godot, so this file is the single
	# source of truth for the input map.
	AreteInput.install()

	var theme := AreteTheme.build()
	_theme = theme

	_router = InputRouter.new()
	_router.name = "InputRouter"
	add_child(_router)

	_stack = ScreenStack.new()
	_stack.name = "ScreenStack"
	_stack.theme = theme
	add_child(_stack)

	_router.intent_received.connect(_stack.forward_intent)
	_stack.screen_changed.connect(_on_screen_changed)

	show_screen(StartMenuScreen.new())


# Replaces the visible screen.
func show_screen(screen: Screen) -> void:
	_stack.push(screen)


func _on_screen_changed(screen: Screen) -> void:
	if screen is StartMenuScreen:
		(screen as StartMenuScreen).option_chosen.connect(_on_option_chosen)


# The menu's single funnel point. Each entry is a hook for the screen it will eventually
# open; until those screens exist, this logs so the wiring is visibly exercised.
func _on_option_chosen(id: StringName) -> void:
	match id:
		&"quit":
			pass # StartMenuScreen quits itself.
		&"new_game":
			show_screen(MapScreen.new())
		_:
			print("start menu: chose \"%s\" (no screen implemented yet)" % id)