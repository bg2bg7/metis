# Provincia — default ruleset

Scope: the JSON data for the default ruleset. The engine is `core/`, which is ruleset-agnostic
(AGENTS.md section 19: Arete must load any conforming ruleset with zero `core/` changes).

## Status

**First real data.** `ruleset.json` carries three declared categories and one cross-cutting
scalar:

| category | base | keys |
|---|---|---|
| `terrain` | 0 | `GRASS` |
| `unit` | 1000 | `SETTLER`, `WARRIOR` |
| `building` | 2000 | *(declared, no members yet)* |
| `nation` | 3000 | `TESTING` |

Plus `min_city_distance: 3` — Manhattan, two empty tiles between cities, the Civ 4 rule.

The `TESTING` nation is the player's nation in the hello-world scenario. It carries a leader,
`"Kernel Panic"`, and 50 computer-term city names (`Kernel`, `Daemon`, `Buffer`, …). Cities take
those names in order: a player's first city is `Kernel`, the second `Daemon`, and so on, via the
monotonic counter described in `docs/architecture/ruleset-json.md`, "String fields". There is
deliberately **no custom-name mechanism** — a name is an index into this list, so the engine
never holds the text and `AGENTS.md` section 0's integer-only rule is not bent for a label.

The list is longer than any real game will need, which is fine: a player who somehow founds more
than 50 cities simply gets unnamed cities from the 51st on, rather than an error.

This is the minimum that exercises the whole load path end to end: entity interning, a closed
field set, a cross-cutting scalar, and a map that names terrain by id. It is not a playable
ruleset — there are no buildings, no improvements, no techs, and the city economy's numbers are
placeholders in `core/sim/city.gd`, not here.

The `building` category is declared with **no members on purpose**: it pins the category's
integer base before any building exists, so the first real building appends at id 2000 rather
than forcing a re-numbering of everything after it. A category's ids are its identity —
reordering or inserting `keys` changes behaviour (AGENTS.md section 0, `ruleset-json.md`).

Do not read this file as authoritative for the data model. The schema is specified in
`docs/architecture/ruleset-json.md`; this directory is one conforming instance of it.

## Adding data

1. Read `docs/architecture/ruleset-json.md`.
2. Add a category to `entities` and its keyed table at the top level, in the same change.
3. If the entry needs a field the loader does not know, add it to the loader's closed field
   list and to the schema doc **in the same change** — an unknown field is a load error, not a
   warning.
4. Run `godot --headless --script tests/subsystem/run_subsystem.gd`; the manifest, the category
   bases and the registry invariant are asserted there.
5. Keep every cross-reference by string id. The loader interns ids to integers at load time
   and nothing downstream sees a string (AGENTS.md sections 0 and 19).