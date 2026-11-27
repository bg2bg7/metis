import type { GameEvent, PlayerView, UnitView } from "@metis/engine";
import type { HexCoord } from "@metis/shared";

export interface UnitMovementTrail {
  readonly unitId: number;
  readonly ownerId: number;
  readonly steps: readonly HexCoord[];
}

function sameHex(a: HexCoord, b: HexCoord): boolean {
  return a.col === b.col && a.row === b.row;
}

/**
 * Extracts multi-step previous-turn movement trails for units currently visible
 * in `view`. Steps into non-visible tiles are excluded to preserve fog-of-war.
 */
export function buildMovementTrails(
  events: readonly GameEvent[],
  view: PlayerView,
): readonly UnitMovementTrail[] {
  const visibleUnits = new Map<number, UnitView>();
  for (const u of view.units) {
    visibleUnits.set(u.id, u);
  }

  const isTileVisible = (coord: HexCoord): boolean => {
    if (
      coord.col < 0 ||
      coord.row < 0 ||
      coord.col >= view.topology.width ||
      coord.row >= view.topology.height
    ) {
      return false;
    }
    const tile = view.tiles[coord.row * view.topology.width + coord.col];
    return tile?.visibility === "visible";
  };

  const stepsByUnit = new Map<number, HexCoord[]>();

  for (const ev of events) {
    let unitId: number;
    let from: HexCoord;
    let to: HexCoord;

    if (ev.type === "unit_moved" || ev.type === "unit_paradropped") {
      unitId = ev.unitId;
      from = ev.from;
      to = ev.to;
    } else if (ev.type === "unit_unloaded") {
      const transport = visibleUnits.get(ev.transportId);
      if (!transport) continue;
      unitId = ev.unitId;
      from = { col: transport.col, row: transport.row };
      to = ev.to;
    } else {
      continue;
    }

    if (!visibleUnits.has(unitId)) continue;
    if (sameHex(from, to)) continue;
    if (!isTileVisible(to)) continue;

    const existing = stepsByUnit.get(unitId);
    if (!existing || existing.length === 0) {
      stepsByUnit.set(unitId, [from, to]);
    } else {
      const last = existing[existing.length - 1]!;
      if (sameHex(last, from)) {
        existing.push(to);
      } else {
        stepsByUnit.set(unitId, [from, to]);
      }
    }
  }

  const trails: UnitMovementTrail[] = [];
  for (const [unitId, steps] of stepsByUnit.entries()) {
    const unit = visibleUnits.get(unitId);
    if (!unit || steps.length < 2) continue;
    const end = steps[steps.length - 1]!;
    if (end.col !== unit.col || end.row !== unit.row) continue;
    trails.push({
      unitId,
      ownerId: unit.ownerId,
      steps,
    });
  }

  trails.sort((a, b) => a.unitId - b.unitId);
  return trails;
}
