# view/ui — placeholder

Intentionally holds no scenes or scripts yet (scaffold stage). This file exists only to keep
the directory in git; `AGENTS.md` section 1 requires `view/ui` to exist, and an empty
directory is not tracked by git.

What belongs here: scenes, UI controls, input routing presentation. `view/` may read `core/`
freely and must never write to it. No simulation logic and no authoritative state.

Delete this file when the first real UI script lands here.