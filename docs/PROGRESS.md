# Build progress tracker. Purpose: record which phases of the build order are complete.

See `docs/architecture/build-order.md` for the 15 phases.

## Status

Scaffold complete. All directories and stub files from AGENTS.md section 1 exist; every
`.gd` carries a one-line header only, with no implementation.

No build-order phase is complete yet. Phases 1-15: all TODO.

## Notes

- `res://view/ui`, `res://view/input`, `res://data/rulesets/base`, `res://data/maps` and
  `res://view` may be absent from git: they hold no files, so nothing tracked them.
  Recreate with `mkdir -p` and a placeholder before relying on them.
- Test scripts are not yet runnable: each must `extends SceneTree`, do its work in `_init`,
  and end with `quit(code)` to be executable headless.
