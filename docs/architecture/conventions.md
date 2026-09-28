# Conventions — subsystem: cross-cutting (serialization, Godot API, lint)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 12. Serialization

- Network: hand-written binary, flat typed buffers. JSON is for debug dumps and AI params only.
- Rulesets: JSON, loaded once, immutable at runtime, referenced by integer id.
- `PackedInt32Array` / `PackedByteArray` / `PackedInt64Array` serialize via `var_to_bytes`.

## 13. Godot conventions

- Typed GDScript everywhere. No untyped arrays in `core/`.
- `PackedInt32Array` / `PackedByteArray` / `PackedInt64Array` for all layers.
- Ruleset is a `Resource`, loaded once, never mutated.
- `view/` may read `core/`; `core/` may not read `view/`.
- Do not use `Node` for sim entities. Plain `RefCounted` or `Resource`. Scenes are view-only.

## 16. Lint checklist (run before every commit)

- [ ] No floats in `core/sim/`, `core/combat/`, `core/logistics/`, `core/placement/`.
- [ ] No `Dictionary` iteration in sim paths.
- [ ] No derived field in `persist` or `net`.
- [ ] No `randf`/`randi`/`Time` in sim paths.
- [ ] EXCLUDE rules symmetrized; no requirement cycles.
- [ ] Modifier order unchanged, or explicitly and deliberately updated.
- [ ] Tests added/updated; determinism harness green.
- [ ] `AGENTS.md` updated if a normative rule changed.
