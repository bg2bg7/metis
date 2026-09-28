# Provincia — default ruleset

Scope: the JSON data for the default ruleset. The engine is `core/`, which is ruleset-agnostic
(AGENTS.md section 19: Arete must load any conforming ruleset with zero `core/` changes).

## Status

Scaffold. `ruleset.json` carries only the required top-level keys and an EMPTY `entities`
block. The real Provincia data does not exist yet, and `core/ruleset/loader.gd` and
`core/ruleset/linter.gd` have no implementation to consume it.

Do not read this file as authoritative for the data model. The schema is specified in
`docs/architecture/ruleset-json.md`; this directory is one conforming instance of it.

The empty `entities` block is deliberate and is in line with the entity-registry rule in
that spec: absent categories normalize to an empty table, so a manifest with no entities
loads successfully and registers no ids. It becomes a linter error only once `entities`
declares a category that has no corresponding top-level table.

## Adding data

1. Read `docs/architecture/ruleset-json.md`.
2. Add a category to `entities` and its keyed table at the top level, in the same change.
3. Run `godot --headless --script tests/subsystem/run_subsystem.gd`; the manifest and the
   entity-registry invariant are asserted there.
4. Keep every cross-reference by string id. The loader interns ids to integers at load time
   and nothing downstream sees a string (AGENTS.md sections 0 and 19).