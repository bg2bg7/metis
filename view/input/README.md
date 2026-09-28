# view/input — placeholder

Intentionally holds no scripts yet (scaffold stage). This file exists only to keep the
directory in git; `AGENTS.md` section 1 requires `view/input` to exist, and an empty
directory is not tracked by git.

What belongs here: input routing — touch-first, gamepad-capable, desktop and mobile. The
input layer translates player intent into `Action` proposals and hands them to the command
queue; it never mutates simulation state directly (AGENTS.md section 0).

**`arete_input.gd`** (this directory) is the input library: it declares the device-independent
*intent* vocabulary (`NAV_UP`, `ACCEPT`, …) and installs the keyboard bindings into `InputMap`
at runtime, so `project.godot` carries no input entries and there is one source of truth for
them. Screens never see a key, button, tap or axis. `input_router.gd` converts events to
intents and emits a signal; adding gamepad is appending to the binding table in
`arete_input.gd` plus one event loop, with no screen changes. Touch needs no binding — a tap
arrives as a simulated mouse click on the `Control` under the finger.