# View layer — subsystem: view (rendering, UI, input, palettes)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

This file exists because `AGENTS.md`'s reading protocol routes `view/` to the law file and
nothing else, and the view now has decisions worth writing down: the visibility rule, the
palette format, and the split between what the view may and may not do.

## Information model — no fog of war, secret information instead

**There is no fog of war and no exploration. This is a deliberate design choice, not an
unimplemented feature.** Every player sees the entire map at all times: all terrain, all unit
positions, all city locations and ownership. The map is public information, like a chess board.

The game is divided into two kinds of information:

| kind | examples | who may see it |
|---|---|---|
| **public** | terrain, the map, unit positions and types, city locations, city ownership, who owns what tile | everyone, always |
| **secret** | a city's production queue, a unit's promotions, research in progress, treasury, anything a player has chosen but not yet revealed | only players with a unit within view range of the thing in question |

So a player always knows *where* an enemy army is. They do not automatically know *what it is*,
what it is building, or what it is researching. Secret information is revealed by proximity, and
that is the only thing `visible` is for.

### Why

Three reasons, in the order they matter:

1. **It removes a cheating vector.** With fog of war, a player who scouted, saw an enemy army,
   and then reloaded a save is strictly better off than one who did not — the information
   persists in the player even though the game state was rolled back. Full map visibility makes
   save-scumming worthless for information purposes, because there is no information to gain.
   A game whose competitive integrity depends on players not reloading is a game with a known
   exploit.

2. **It removes a randomizing input.** Fog of war means the same opening moves meet different
   amounts of information on different machines only if the fog resolves differently, and any
   asymmetry there is a desync surface. Removing it removes a whole class of divergence rather
   than testing for it.

3. **It makes a fair AI possible.** A good 4X AI is very hard to write without map knowledge,
   which is why most games in the genre let the AI cheat — seeing through fog, knowing the
   player's production. Once the AI cheats, the game cannot claim the players share a ruleset.
   Full visibility means the AI needs no exception: it gets exactly the public information a
   human gets, and the same secret-information rules apply to it. **The AI must not be given
   anything the human cannot see.** If a future AI needs more, that is a change to this rule,
   not a private exception for the AI.

### Consequences for the code

- **No renderer may test `visible` before drawing.** The map canvas draws every tile, every
  unit and every city unconditionally. `tests/subsystem/run_view.gd` pins this: it asserts that
  a fresh game has an all-zero `visible` layer *and* that the full map is enumerable.
- **`visible` and `explored` gate secret fields, not tiles.** They remain dynamic layers
  (`layers.md`), but a zero bit means "you cannot see what this unit is building", never "this
  tile is hidden".
- **`explored` is therefore vestigial under this rule.** Nothing is ever unexplored. It is kept
  in the layer list because removing a layer is a save-schema change, and the schema is frozen
  at `schema_version` 1 until migrations exist (`core/persist/migrate.gd` is a stub). A future
  schema bump should consider dropping it.
- **The AI interface reflects this.** `core/ai/state_view.gd` projects a state for the AI with
  no visibility filtering, because there is nothing to filter. Its secret-information subset,
  when it exists, must apply to every player including the AI.

## Palette: terrain colors are view data

A palette answers one question: given an interned terrain id, what color is that tile?

**Colors live in `view/palette/`, never in a ruleset.** They must never be hashed, saved, or
sent over the wire. `Checkpoint.hash_ruleset` hashes the ruleset's interned tables; a palette
tweak that invalidated every recorded checkpoint hash, or that desynced two peers who picked
different colors, would be a real bug caused by a cosmetic edit.

The link between the two is one string: a ruleset manifest may name a palette by relative path
under `view/palette/`.

```json
{ "palette": "terrain/default.json" }
```

That keeps "which palette belongs to this ruleset" in one place without putting colors into
hashed data, and lets two rulesets that code terrain identically share one file. A manifest that
names no palette gets `terrain/default.json`.

### Palette format

Keyed by **interned terrain id**, not by name — so `view/` resolves a palette without touching a
string, and a palette need not agree with a ruleset about spelling, only about numbers. A
palette is not required to know what a terrain is called.

| section | keys |
|---|---|
| `terrain["<id>"]` | `color` (required), `text_color`, `label` |
| `chrome` | `background`, `grid_line`, `grid_line_width`, `city_fill`, `city_text`, `unit_fill`, `unit_text`, `city_border`, `unit_border`, `selection` |
| `labels` | `show_terrain`, `show_coords` |

Colors are hex strings (`"#4a7c3f"`) or any name `Color.html` accepts. A terrain id with no
entry renders as `MISSING_COLOR` — deliberately loud magenta rather than a plausible green, so a
ruleset with new terrain is *visibly* unfinished rather than invisibly blank.

Colors are `Color`, a float type. That is correct here and only here: `view/` is outside the
no-floats rule (`AGENTS.md`'s non-negotiables scope it to simulation code), and a color is a
rendering value, not a game value. Nothing in `view/palette/` is ever read by `core/`.

## Rendering

`view/world/map_canvas.gd` draws immediately (`_draw`) rather than using a `TileMapLayer` or
per-tile nodes:

- 3072 tiles as 3072 `Node`s is a lot of scene tree for flat rectangles.
- A `TileMapLayer` would need a `TileSet` whose terrain mapping duplicates the palette's. There
  is exactly one place that decides what a tile looks like, and this keeps it that way.

Only the visible span of cells is drawn, so zooming in does not walk all 3072 cells per frame.

**Known cost.** Each tile is two draw calls (fill plus grid border). At zoom 1.0 in an 852x648
viewport that measured **~1240 draw calls at 60 FPS** on a Quadro M2000M. It holds, but this is
the first thing to optimize if a low-end target ever struggles: batching the grid lines into one
call, or drawing them as a shader pattern, would remove roughly half of them.

Sprites can replace immediate mode later without touching the camera, the selection or the
coordinate math, which is what a sprite renderer also needs.

## Controls

| input | effect |
|---|---|
| left click a tile | select it |
| mouse wheel | zoom about the pointer |
| middle-drag | pan |
| arrow keys | move the selection one tile (the camera follows it) |
| Enter | the primary order on the selection: found a city if legal, else move toward it |

Zoom keeps the world point under the pointer stationary. Panning clamps to the map plus a small
overscroll margin, and centres the map when it is smaller than the viewport.

Camera and selection are presentation state, held on the canvas, and are discarded when the
screen closes. They are never saved and never sent.

## Layering rules

- `view/` may read `core/` freely. `core/` must never import from `view/`.
- The view mutates sim state **only** through `GameSession.request_*`, each of which builds an
  `Action` and runs it through validate -> apply. There is no force path.
- A control's enabled state is decided by the **same validation the apply path uses**, so a
  button is enabled exactly when its order would be accepted. A view that decided this for
  itself could offer an order that then fails.
- `GameSession` lives in `core/sim/` rather than `view/` because a view, an AI and a test all
  need it. It is the seam build-order phase 4's `ActionApi` will formalize.
- Signals belong to the view layer. `GameState` emits none; `GameSession` emits
  `state_changed` because it is view-adjacent plumbing rather than the state itself.

## Testing

`tests/subsystem/run_view.gd` covers what is decidable without a renderer: palette loading and
id resolution, canvas hit-testing and boundary behaviour, zoom's focus-point invariant, pan
clamping, and the session's request/refusal behaviour. It also pins the visibility rule above.

**What it cannot check is what a frame looks like.** Anything visual is verified by running the
game (`run_game`), which is also how the draw-call figure above was measured.