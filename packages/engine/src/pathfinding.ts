import {
  hexDistance,
  hexEquals,
  hexNeighbors,
  hexToIndex,
  indexToHex,
  isAirClass,
  isLandClass,
  isSeaClass,
  SINGLE_MOVE,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
  type MapTopology,
  type TerrainId,
  type TileExtraId,
  type UnitTypeId,
} from "@arete/shared";

export interface PathTileInfo {
  readonly terrain?: TerrainId;
  readonly extras?: ReadonlySet<TileExtraId> | readonly TileExtraId[];
  readonly blocked?: boolean;
  /** True if a friendly city occupies this tile (allows sea units to enter coastal cities). */
  readonly hasFriendlyCity?: boolean;
}

export interface PathOptions {
  /** True if the moving player owns the Lighthouse (allows Triremes on deep ocean). */
  readonly hasLighthouse?: boolean;
}

function hasExtra(extras: ReadonlySet<TileExtraId> | readonly TileExtraId[] | undefined, extra: TileExtraId): boolean {
  if (!extras) return false;
  return extras instanceof Set ? extras.has(extra) : (extras as readonly TileExtraId[]).includes(extra);
}

/**
 * Computes movement fragment cost to move from `fromTile` to `toTile` for `unitType`.
 * Returns Infinity if impassable.
 */
export function getStepMoveCost(
  unitType: UnitTypeId,
  fromTile: PathTileInfo,
  toTile: PathTileInfo,
  options?: PathOptions,
): number {
  if (toTile.blocked) return Number.POSITIVE_INFINITY;
  if (!toTile.terrain) {
    // Unknown tile: optimistic cost of 1 whole move so units can explore into fog
    return SINGLE_MOVE;
  }

  const uDef = UNIT_TYPES[unitType];
  const tDef = TERRAINS[toTile.terrain];

  // Inaccessible terrain blocks all unit classes (land, sea, and air)
  if (tDef.isImpassable) {
    return Number.POSITIVE_INFINITY;
  }

  // Air, Helicopter, and Missile units fly freely over both land and water
  if (isAirClass(uDef.unitClass)) {
    return SINGLE_MOVE;
  }

  // Land classes cannot enter water tiles
  if (isLandClass(uDef.unitClass)) {
    if (tDef.isWater) return Number.POSITIVE_INFINITY;

    // Arete balance: Maglev-to-maglev costs 1/9 move (1/3 fragment) — fast strategic rail without infinite WeGo teleportation
    if (hasExtra(fromTile.extras, "maglev") && hasExtra(toTile.extras, "maglev")) {
      return SINGLE_MOVE / 9;
    }
    // Railroad-to-railroad costs 0.5 fragment (1/6 move) in civ2civ3 — use 1 fragment for integer safety or 0.5
    if (hasExtra(fromTile.extras, "railroad") && hasExtra(toTile.extras, "railroad")) {
      return 0.5;
    }
    // Road-to-road or river-to-river costs 1 fragment (1/3 move) in civ2civ3
    if (hasExtra(fromTile.extras, "road") && hasExtra(toTile.extras, "road")) {
      return 1;
    }
    if (hasExtra(fromTile.extras, "river") && hasExtra(toTile.extras, "river")) {
      return 1;
    }
    if (uDef.igTer) {
      return 1;
    }
    return tDef.moveCost * SINGLE_MOVE;
  }

  // Sea & Trireme classes
  if (isSeaClass(uDef.unitClass)) {
    if (!tDef.isWater && !toTile.hasFriendlyCity) return Number.POSITIVE_INFINITY;
    if (uDef.unitClass === "trireme" && tDef.isDeepWater && !options?.hasLighthouse) {
      return Number.POSITIVE_INFINITY;
    }
    return SINGLE_MOVE;
  }

  return tDef.moveCost * SINGLE_MOVE;
}

/**
 * Wrap-aware hex A* pathfinder. Works identically on server GameState or client PlayerView.
 * Returns the sequence of steps (excluding `start`, including `goal`), or null if unreachable.
 */
export function findHexPath(
  start: HexCoord,
  goal: HexCoord,
  unitType: UnitTypeId,
  topology: MapTopology,
  getTile: (idx: number) => PathTileInfo,
  maxSteps = 400,
  options?: PathOptions,
): HexCoord[] | null {
  if (hexEquals(start, goal)) return [];

  const startIdx = hexToIndex(start, topology);
  const goalIdx = hexToIndex(goal, topology);

  const open = new Set<number>([startIdx]);
  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>([[startIdx, 0]]);
  const fScore = new Map<number, number>([[startIdx, hexDistance(start, goal, topology)]]);

  let expanded = 0;

  while (open.size > 0 && expanded < maxSteps) {
    let current = -1;
    let bestF = Number.POSITIVE_INFINITY;
    for (const idx of open) {
      const f = fScore.get(idx) ?? Number.POSITIVE_INFINITY;
      if (f < bestF) {
        bestF = f;
        current = idx;
      }
    }

    if (current === -1) break;
    if (current === goalIdx) {
      const path: HexCoord[] = [];
      let cur = goalIdx;
      while (cur !== startIdx) {
        path.push(indexToHex(cur, topology));
        cur = cameFrom.get(cur)!;
      }
      path.reverse();
      return path;
    }

    open.delete(current);
    expanded++;

    const curHex = indexToHex(current, topology);
    const curTile = getTile(current);
    const curG = gScore.get(current) ?? Number.POSITIVE_INFINITY;

    for (const neighbor of hexNeighbors(curHex, topology)) {
      const nIdx = hexToIndex(neighbor, topology);
      const nTile = getTile(nIdx);
      const stepCost = getStepMoveCost(unitType, curTile, nTile, options);
      if (!Number.isFinite(stepCost)) continue;

      const tentativeG = curG + stepCost;
      if (tentativeG < (gScore.get(nIdx) ?? Number.POSITIVE_INFINITY)) {
        cameFrom.set(nIdx, current);
        gScore.set(nIdx, tentativeG);
        fScore.set(nIdx, tentativeG + hexDistance(neighbor, goal, topology) * 0.5);
        open.add(nIdx);
      }
    }
  }

  return null;
}
