# view/input — placeholder

Intentionally holds no scripts yet (scaffold stage). This file exists only to keep the
directory in git; `AGENTS.md` section 1 requires `view/input` to exist, and an empty
directory is not tracked by git.

What belongs here: input routing — touch-first, gamepad-capable, desktop and mobile. The
input layer translates player intent into `Action` proposals and hands them to the command
queue; it never mutates simulation state directly (AGENTS.md section 0).

Delete this file when the first real input-routing script lands here.