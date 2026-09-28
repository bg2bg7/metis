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

## Visibility: the AI gets exactly what a human gets

**There is no fog of war and the AI does not cheat.** The map, unit positions, city locations
and ownership are public to every player at all times — see `view.md`, "Information model".
`StateView` therefore applies **no visibility filtering**: there is nothing to filter, and a
future change that hides a tile from a human must hide it from the AI in the same change.

Secret information — city production queues, unit promotions, research — is gated by the
`visible` layer, and that gate applies to the AI on the same terms as to a human. An AI that
needs a player's production queue must scout for it like anyone else. `visible` is the only such
layer: the vestigial `explored` layer was removed (see `view.md`, "Consequences for the code"),
so there is nothing an AI could read about who has "seen" a tile.

If an AI genuinely needs more information than this, that is a proposed change to the rule in
`view.md`, not a private exception for the AI. The whole point of the rule is that the players
share one ruleset.

Barbarians: deterministic pressure field, spawns at integer thresholds, units owned by
`PLAYER_BARBARIAN` and using the normal Action/combat/movement machinery. No special cases.
