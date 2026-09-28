# Build order — subsystem: cross-cutting (phase planning, what is next)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 18. Build order (current phase)

Completed phases are marked in `docs/PROGRESS.md` if present; otherwise assume none.

1. Static map blob + layers + hash. Prove byte-identical across three instances.
2. `GameState` + `Action` + `validate`/`apply` with `MOVE_UNIT` only.
3. Generational handles. Test recycle and stale-handle resolution.
4. `StateView` + `ActionApi`. Trivial deterministic AI returning actions.
5. Command queue + canonical ordering + per-turn hash. Three headless instances, 100 turns.
6. Binary serializer + lobby map exchange + reconnect-from-log.
7. Deterministic combat resolver.
8. `TileContext` + capacity evaluator + invalidation.
9. `logistics_cost` + load + `load/cap` UI overlay.
10. Soft-cap validate + move-cost term + attrition phase (5c).
11. `StackContext` + aid modifiers at pipeline step 2.
12. `REL_DELTAS` + map padding + `SENTINEL`. Branch-free neighbor iteration.
13. `TileSelector` + `PlacementRule` schema.
14. `can_place_improvement` + `placement_failures` + load-time normalization + lints.
15. Wire placement into validate + UI highlight + city founding distance.

If phases 5 and 6 pass locally with three processes, the foundation is sound. Do not proceed
past them without green determinism tests.
