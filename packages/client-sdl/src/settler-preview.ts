import { CITY_RADIUS, computeTileYield, type PlayerView, type TileView } from "@metis/engine";
import {
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  MIN_CITY_DISTANCE,
  TERRAINS,
} from "@metis/shared";

export interface SettlerPreviewTile {
  readonly coord: HexCoord;
  readonly known: boolean;
  readonly isCenter: boolean;
  readonly food: number;
  readonly shields: number;
  readonly trade: number;
}

export interface SettlerSitePreview {
  readonly center: HexCoord;
  readonly valid: boolean;
  readonly invalidReason: string | null;
  readonly tiles: readonly SettlerPreviewTile[];
  readonly totalFood: number;
  readonly totalShields: number;
  readonly totalTrade: number;
  readonly knownTileCount: number;
  readonly isCoastal: boolean;
  readonly hasFreshwater: boolean;
}

/**
 * Fog-safe 19-tile city-radius yield preview for a selected Settler hovering `center`.
 * Uses `PlayerView` strictly — unknown tiles contribute 0 and are marked `known: false`.
 */
export function computeSettlerSitePreview(view: PlayerView, center: HexCoord): SettlerSitePreview {
  const centerIdx = hexToIndex(center, view.topology);
  const centerTile = view.tiles[centerIdx];

  let valid = true;
  let invalidReason: string | null = null;

  if (!centerTile || centerTile.visibility === "unknown" || !centerTile.terrain) {
    valid = false;
    invalidReason = "Unexplored tile";
  } else {
    const tDef = TERRAINS[centerTile.terrain];
    if (tDef.isWater || tDef.isImpassable || !tDef.canFoundCity) {
      valid = false;
      invalidReason = `Cannot found on ${tDef.name}`;
    } else {
      for (const city of view.cities) {
        const dist = hexDistance(center, city, view.topology);
        if (dist < MIN_CITY_DISTANCE) {
          valid = false;
          invalidReason = `Too close to ${city.name} (min ${MIN_CITY_DISTANCE} hexes)`;
          break;
        }
      }
    }
  }

  // Check coastal (adjacent ocean/deep_ocean) & freshwater (center or adjacent river/lake)
  let isCoastal = false;
  let hasFreshwater = Boolean(centerTile?.extras?.includes("river"));
  for (const nb of hexNeighbors(center, view.topology)) {
    const nbTile = view.tiles[hexToIndex(nb, view.topology)];
    if (!nbTile || nbTile.visibility === "unknown" || !nbTile.terrain) continue;
    if (nbTile.terrain === "ocean" || nbTile.terrain === "deep_ocean") isCoastal = true;
    if (nbTile.terrain === "lake" || nbTile.extras?.includes("river")) hasFreshwater = true;
  }

  const spiral = hexSpiral(center, CITY_RADIUS, view.topology);
  const tiles: SettlerPreviewTile[] = [];
  let totalFood = 0;
  let totalShields = 0;
  let totalTrade = 0;
  let knownTileCount = 0;

  for (let i = 0; i < spiral.length; i++) {
    const coord = spiral[i]!;
    const isCenter = i === 0;
    const tv: TileView | undefined = view.tiles[hexToIndex(coord, view.topology)];
    if (!tv || tv.visibility === "unknown" || !tv.terrain) {
      tiles.push({ coord, known: false, isCenter, food: 0, shields: 0, trade: 0 });
      continue;
    }

    const simTile = {
      col: tv.col,
      row: tv.row,
      terrain: tv.terrain,
      resource: tv.resource ?? null,
      extras: new Set(tv.extras ?? []),
      ownerId: tv.ownerId ?? null,
      fortressOwnerId: null,
      continentId: 0,
    };
    const y = computeTileYield(simTile, view.self.government, isCenter, {
      hasRailroad: view.self.knownTechs.includes("railroad"),
    });
    tiles.push({
      coord,
      known: true,
      isCenter,
      food: y.food,
      shields: y.shields,
      trade: y.trade,
    });
    totalFood += y.food;
    totalShields += y.shields;
    totalTrade += y.trade;
    knownTileCount += 1;
  }

  return {
    center,
    valid,
    invalidReason,
    tiles,
    totalFood,
    totalShields,
    totalTrade,
    knownTileCount,
    isCoastal,
    hasFreshwater,
  };
}
