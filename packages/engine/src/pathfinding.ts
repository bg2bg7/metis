import {
  canUnitEmbarkOnWater,
  type HexCoord,
  hexDistance,
  hexEquals,
  hexNeighbors,
  hexToIndex,
  indexToHex,
  isAirClass,
  isLandClass,
  isSeaClass,
  type MapTopology,
  SINGLE_MOVE,
  TERRAINS,
  type TechId,
  type TerrainId,
  type TileExtraId,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";

export interface PathTileInfo {
  readonly terrain?: TerrainId;
  readonly extras?: ReadonlySet<TileExtraId> | readonly TileExtraId[];
  readonly blocked?: boolean;
  /** True if a friendly city occupies this tile (allows sea units to enter coastal cities). */
  readonly hasFriendlyCity?: boolean;
}

export interface PathOptions {
  /** Optional edge-transition predicate (e.g., to disallow ZoC-to-ZoC steps). */
  readonly canStep?: (fromIdx: number, toIdx: number) => boolean;
  /** Optional known techs of the moving unit's owner (enables Civ 5-style embarkation across water). */
  readonly knownTechs?: ReadonlySet<TechId> | readonly TechId[];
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

  // Land classes: Civ 5-style embarkation onto water when unlocked by tech
  if (isLandClass(uDef.unitClass)) {
    const fromIsWater = fromTile.terrain ? TERRAINS[fromTile.terrain].isWater : false;
    if (tDef.isWater) {
      if (!canUnitEmbarkOnWater(unitType, tDef.isDeepWater, options?.knownTechs)) {
        return Number.POSITIVE_INFINITY;
      }
      // Embarking land -> water costs extra A* weight (ends turn movement); sailing water -> water costs 1 move
      return fromIsWater ? SINGLE_MOVE : SINGLE_MOVE * 2;
    }
    if (fromIsWater) {
      // Disembarking water -> land ends turn movement
      return SINGLE_MOVE * 2;
    }

    // Metis balance: Maglev-to-maglev costs 1/9 move (1/3 fragment) — fast strategic rail without infinite WeGo teleportation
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
    if (uDef.unitClass === "trireme" && tDef.isDeepWater) {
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

  const totalTiles = topology.width * topology.height;
  const startIdx = hexToIndex(start, topology);
  const goalIdx = hexToIndex(goal, topology);

  const gScore = new Float64Array(totalTiles);
  gScore.fill(Number.POSITIVE_INFINITY);
  gScore[startIdx] = 0;

  const cameFrom = new Int32Array(totalTiles);
  cameFrom.fill(-1);
  const closed = new Uint8Array(totalTiles);

  // Binary min-heap storing parallel (heapIdx, heapF, heapSeq) for deterministic O(log N) pops
  const heapIdx: number[] = [startIdx];
  const heapF: number[] = [hexDistance(start, goal, topology)];
  const heapSeq: number[] = [0];
  let nextSeq = 1;

  const heapLess = (a: number, b: number): boolean => {
    const fa = heapF[a]!;
    const fb = heapF[b]!;
    return fa < fb || (fa === fb && heapSeq[a]! < heapSeq[b]!);
  };

  const heapSwap = (a: number, b: number): void => {
    const ti = heapIdx[a]!;
    heapIdx[a] = heapIdx[b]!;
    heapIdx[b] = ti;
    const tf = heapF[a]!;
    heapF[a] = heapF[b]!;
    heapF[b] = tf;
    const ts = heapSeq[a]!;
    heapSeq[a] = heapSeq[b]!;
    heapSeq[b] = ts;
  };

  const heapPush = (idx: number, f: number): void => {
    let i = heapIdx.length;
    heapIdx.push(idx);
    heapF.push(f);
    heapSeq.push(nextSeq++);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!heapLess(i, parent)) break;
      heapSwap(i, parent);
      i = parent;
    }
  };

  const heapPop = (): number => {
    const top = heapIdx[0]!;
    const last = heapIdx.length - 1;
    if (last > 0) {
      heapIdx[0] = heapIdx[last]!;
      heapF[0] = heapF[last]!;
      heapSeq[0] = heapSeq[last]!;
      heapIdx.pop();
      heapF.pop();
      heapSeq.pop();
      let i = 0;
      const len = heapIdx.length;
      while (true) {
        const left = (i << 1) + 1;
        const right = left + 1;
        let smallest = i;
        if (left < len && heapLess(left, smallest)) smallest = left;
        if (right < len && heapLess(right, smallest)) smallest = right;
        if (smallest === i) break;
        heapSwap(i, smallest);
        i = smallest;
      }
    } else {
      heapIdx.pop();
      heapF.pop();
      heapSeq.pop();
    }
    return top;
  };

  let expanded = 0;

  while (heapIdx.length > 0 && expanded < maxSteps) {
    const current = heapPop();
    if (closed[current] === 1) continue;
    closed[current] = 1;

    if (current === goalIdx) {
      const path: HexCoord[] = [];
      let cur = goalIdx;
      while (cur !== startIdx) {
        path.push(indexToHex(cur, topology));
        cur = cameFrom[cur]!;
      }
      path.reverse();
      return path;
    }

    expanded++;

    const curHex = indexToHex(current, topology);
    const curTile = getTile(current);
    const curG = gScore[current]!;

    for (const neighbor of hexNeighbors(curHex, topology)) {
      const nIdx = hexToIndex(neighbor, topology);
      if (closed[nIdx] === 1) continue;
      if (options?.canStep && !options.canStep(current, nIdx)) continue;
      const nTile = getTile(nIdx);
      const stepCost = getStepMoveCost(unitType, curTile, nTile, options);
      if (!Number.isFinite(stepCost)) continue;

      const tentativeG = curG + stepCost;
      if (tentativeG < gScore[nIdx]!) {
        cameFrom[nIdx] = current;
        gScore[nIdx] = tentativeG;
        heapPush(nIdx, tentativeG + hexDistance(neighbor, goal, topology) * 0.5);
      }
    }
  }

  return null;
}
