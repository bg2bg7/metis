# AI interface — subsystem: ai (StateView, ActionApi, PlayerController, barbarians)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 11. Scriptable AI

```gdscript
# Tier 1: parameter JSON consumed by the built-in policy engine.
# Tier 2: PlayerController (core/ai/player_controller.gd), host-side only.

func PlayerController.take_turn(view: StateView, api: ActionApi) -> Array[Action]
```

`StateView` is read-only and projected. Never hand a script raw `GameState`.

```gdscript
# StateView, logistics subset
func logistics_capacity(cell: int) -> int
func logistics_load(cell: int) -> int
func over_capacity(cell: int) -> int
func stack_aid(cell: int) -> Array[Modifier]
func can_enter_safely(unit: int, cell: int) -> bool
func attrition_next_turn(cell: int) -> int
```

Influence and threat maps live in the derived tier and are the shared substrate for AI and
barbarian pressure. Build once, feed both.

Barbarians: deterministic pressure field, spawns at integer thresholds, units owned by
`PLAYER_BARBARIAN` and using the normal Action/combat/movement machinery. No special cases.
