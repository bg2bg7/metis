# view/ui — placeholder

Intentionally holds no scenes or scripts yet (scaffold stage). This file exists only to keep
the directory in git; `AGENTS.md` section 1 requires `view/ui` to exist, and an empty
directory is not tracked by git.

What belongs here: scenes, UI controls, input routing presentation. `view/` may read `core/`
freely and must never write to it. No simulation logic and no authoritative state.

**Main entrypoint** — `res://view/main.tscn` (set as `application/run/main_scene`). "Everything
else should be scripted" is the project rule, so this is the one scene file that exists, and it
holds a single `Node` with `view/main.gd` attached and no children. All layout, all screens and
all theming are built in code beneath it.

What the entrypoint does, in order: installs input bindings, builds the theme, creates an
`InputRouter` and a `ScreenStack`, wires one to the other, and shows the start menu.