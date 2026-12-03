import {
  axialToOffset,
  getHexWrapShifts,
  type HexCoord,
  hexDistance,
  hexSpiral,
  hexToIndex,
  isAirClass,
  type MapTopology,
  offsetToAxial,
  type TerrainId,
  UNIT_TYPES,
  wrapCoord,
} from "@metis/shared";
import { computeDemographics, computeObserverTelemetry, projectTurnHistoryForPlayer } from "./analytics";
import { getCultureExpandableTileIndices, getCultureTileThreshold, getNextCultureTileCost } from "./borders";
import { createCityTurnContext, evaluateCity, getWorkableTileIndices } from "./city";
import {
  areAllied,
  computeDiplomaticAttitude,
  getDiplomaticRelation,
  getNetGoldPerTurnBetween,
  getPlayerNetGoldPerTurnFromDeals,
  hasEmbassy,
  hasOpenBorders,
  hasSharedVision,
} from "./diplomacy";
import type {
  CityView,
  DiplomaticPlayerView,
  GameState,
  PlayerPublicInfo,
  PlayerView,
  PlayerVisionState,
  TileState,
  TileView,
  TradeRouteView,
  UnitView,
  VisibilityLevel,
} from "./state";
import { cityHasSmallWonder, hasSmallWonder } from "./wonders";
import { buildSpaceshipView, computePlayerScore, getClimateThreshold } from "./world-systems";

export const VIS_UNKNOWN = 0;
export const VIS_FOGGED = 1;
export const VIS_VISIBLE = 2;

export const LOS_BLOCKING_TERRAINS: ReadonlySet<TerrainId> = new Set(["forest", "jungle", "hills", "mountains"]);

export const ELEVATED_VISION_TERRAINS: ReadonlySet<TerrainId> = new Set(["hills", "mountains"]);

function roundCubeToOffset(fq: number, fr: number, fs: number): HexCoord {
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) {
    q = -r - s;
  } else if (dr > ds) {
    r = -q - s;
  }
  return axialToOffset({ q, r });
}

/**
 * Symmetric hex Line-of-Sight check (Civ 5/6 style):
 * - Distance <= 1 (adjacent tiles) is always visible.
 * - For distance >= 2, Forest, Jungle, Hills, and Mountains block vision behind them
 *   unless `ignoreBlocking` is true (unit standing on Hill/Mountain, Air unit, or City).
 * - Uses dual-nudge (+/- epsilon) cube interpolation so rays passing along a hex edge
 *   are visible if either side is unobstructed.
 */
export function hasLineOfSight(
  origin: HexCoord,
  target: HexCoord,
  tiles: readonly TileState[],
  topology: MapTopology,
  ignoreBlocking: boolean,
): boolean {
  if (ignoreBlocking) return true;
  const dist = hexDistance(origin, target, topology);
  if (dist <= 1) return true;

  // Unwrap target across 6-way Eisenstein hex-wrap seam to get shortest axial vector
  const a1 = offsetToAxial(origin);
  let a2 = offsetToAxial(target);
  if (topology.hexWrap) {
    let bestD = (Math.abs(a2.q - a1.q) + Math.abs(a2.q - a1.q + a2.r - a1.r) + Math.abs(a2.r - a1.r)) / 2;
    const rawA2 = a2;
    for (const s of getHexWrapShifts(topology.hexRadius)) {
      const cq = rawA2.q + s.q;
      const cr = rawA2.r + s.r;
      const dq = cq - a1.q;
      const dr = cr - a1.r;
      const d = (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
      if (d < bestD) {
        bestD = d;
        a2 = { q: cq, r: cr };
      }
    }
  }
  const q1 = a1.q;
  const r1 = a1.r;
  const s1 = -q1 - r1;
  const q2 = a2.q;
  const r2 = a2.r;
  const s2 = -q2 - r2;

  const isRayClear = (epsSign: 1 | -1): boolean => {
    const eq = epsSign * 1e-6;
    const er = epsSign * 2e-6;
    const es = -eq - er;
    for (let step = 1; step < dist; step++) {
      const t = step / dist;
      const fq = q1 + (q2 - q1) * t + eq;
      const fr = r1 + (r2 - r1) * t + er;
      const fs = s1 + (s2 - s1) * t + es;
      const rawCoord = roundCubeToOffset(fq, fr, fs);
      const wrapped = wrapCoord(rawCoord, topology);
      if (!wrapped) continue;
      const tile = tiles[hexToIndex(wrapped, topology)];
      if (tile && LOS_BLOCKING_TERRAINS.has(tile.terrain)) {
        return false;
      }
    }
    return true;
  };

  return isRayClear(1) || isRayClear(-1);
}

export function createEmptyVision(tileCount: number): PlayerVisionState {
  return {
    levels: new Uint8Array(tileCount),
    memory: new Map(),
  };
}

const EMPTY_TILE_EXTRAS_ARR: readonly import("@metis/shared").TileExtraId[] = [];

/**
 * Recomputes a player's visibility grid from their live units and cities.
 * Previously visible tiles become fogged while preserving their last-seen snapshot.
 */
export function recomputePlayerVision(state: GameState, playerId: number): void {
  const player = state.players.get(playerId);
  if (!player) return;

  const { levels, memory } = player.vision;

  // Demote currently visible tiles to fogged
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] === VIS_VISIBLE) {
      levels[i] = VIS_FOGGED;
    }
  }

  const cityByTileIdx = new Map<number, { id: number; name: string; ownerId: number; size: number }>();
  for (const city of state.cities.values()) {
    cityByTileIdx.set(hexToIndex(city, state.topology), {
      id: city.id,
      name: city.name,
      ownerId: city.ownerId,
      size: city.size,
    });
  }

  const revealedThisPass = new Uint8Array(levels.length);
  const reveal = (col: number, row: number, radius: number, ignoreBlocking: boolean) => {
    const origin = { col, row };
    for (const hex of hexSpiral(origin, radius, state.topology)) {
      const idx = hexToIndex(hex, state.topology);
      if (revealedThisPass[idx] === 1) continue;
      if (!hasLineOfSight(origin, hex, state.tiles, state.topology, ignoreBlocking)) {
        continue;
      }
      revealedThisPass[idx] = 1;
      levels[idx] = VIS_VISIBLE;
      const tile = state.tiles[idx]!;
      memory.set(idx, {
        terrain: tile.terrain,
        resource: tile.resource,
        extras: tile.extras.size === 0 ? EMPTY_TILE_EXTRAS_ARR : [...tile.extras],
        ownerId: tile.ownerId,
        citySummary: cityByTileIdx.get(idx) ?? null,
      });
    }
  };

  const visionProviders = new Set<number>([playerId]);
  for (const pid of state.playerOrder) {
    if (pid !== playerId && hasSharedVision(state, pid, playerId)) {
      visionProviders.add(pid);
    }
  }

  for (const unit of state.units.values()) {
    if (visionProviders.has(unit.ownerId)) {
      const def = UNIT_TYPES[unit.type];
      const originTile = state.tiles[hexToIndex(unit, state.topology)];
      const ignoreBlocking =
        isAirClass(def.unitClass) || (originTile !== undefined && ELEVATED_VISION_TERRAINS.has(originTile.terrain));
      let radius = def.visionRadius;
      // Marco Polo's Embassy: +1 vision range on garrisoned Forts (min radius 2)
      const uOwner = state.players.get(unit.ownerId);
      if (uOwner && hasSmallWonder(uOwner, "marco_polo") && originTile?.extras.has("fortress")) {
        radius = Math.max(2, radius + 1);
      }
      reveal(unit.col, unit.row, radius, ignoreBlocking);
    }
  }

  for (const city of state.cities.values()) {
    if (visionProviders.has(city.ownerId)) {
      // City sees its full 2-ring city radius (19 hexes); Marco Polo's Embassy grants +1 vision on border cities
      // (any owned city with an unowned or foreign tile within 3 hexes).
      let cityRadius = 2;
      const cOwner = state.players.get(city.ownerId);
      if (cOwner && hasSmallWonder(cOwner, "marco_polo")) {
        for (const c of hexSpiral(city, 3, state.topology)) {
          const t = state.tiles[hexToIndex(c, state.topology)];
          if (t && t.ownerId !== city.ownerId) {
            cityRadius = 3;
            break;
          }
        }
      }
      reveal(city.col, city.row, cityRadius, true);
    }
  }

  // Owned Buoys & Airbases provide radius-2 vision
  for (const tile of state.tiles) {
    if (
      (tile.extras.has("buoy") || tile.extras.has("airbase")) &&
      tile.fortressOwnerId !== null &&
      visionProviders.has(tile.fortressOwnerId)
    ) {
      reveal(tile.col, tile.row, 2, true);
    }
  }
}

export function getTileVisibility(state: GameState, playerId: number, tileIdx: number): VisibilityLevel {
  const player = state.players.get(playerId);
  if (!player) return "unknown";
  const level = player.vision.levels[tileIdx] ?? VIS_UNKNOWN;
  if (level === VIS_VISIBLE) return "visible";
  if (level === VIS_FOGGED) return "fogged";
  return "unknown";
}

/**
 * Builds a strictly fog-of-war-filtered snapshot for `playerId`.
 * Both human clients and bots consume this exact view, ensuring zero information leaks.
 */
export function buildPlayerView(state: GameState, playerId: number): PlayerView {
  const player = state.players.get(playerId);
  if (!player) {
    throw new Error(`Unknown playerId: ${playerId}`);
  }

  const { levels, memory } = player.vision;

  const tiles: TileView[] = new Array(state.tiles.length);
  const cities: CityView[] = [];
  const seenCityIds = new Set<number>();

  for (let idx = 0; idx < state.tiles.length; idx++) {
    const tile = state.tiles[idx]!;
    const lvl = levels[idx] ?? VIS_UNKNOWN;
    if (lvl === VIS_UNKNOWN) {
      tiles[idx] = { col: tile.col, row: tile.row, visibility: "unknown" };
    } else if (lvl === VIS_VISIBLE) {
      tiles[idx] = {
        col: tile.col,
        row: tile.row,
        visibility: "visible",
        terrain: tile.terrain,
        resource: tile.resource,
        extras: tile.extras.size === 0 ? EMPTY_TILE_EXTRAS_ARR : [...tile.extras],
        ownerId: tile.ownerId,
      };
    } else {
      const snap = memory.get(idx);
      tiles[idx] = {
        col: tile.col,
        row: tile.row,
        visibility: "fogged",
        terrain: snap?.terrain ?? tile.terrain,
        resource: snap?.resource ?? null,
        extras: snap?.extras ?? EMPTY_TILE_EXTRAS_ARR,
        ownerId: snap?.ownerId ?? null,
      };
      if (snap?.citySummary && !seenCityIds.has(snap.citySummary.id)) {
        seenCityIds.add(snap.citySummary.id);
        cities.push({
          id: snap.citySummary.id,
          name: snap.citySummary.name,
          ownerId: snap.citySummary.ownerId,
          col: tile.col,
          row: tile.row,
          size: snap.citySummary.size,
        });
      }
    }
  }

  // Add all own cities (full details) and currently visible enemy cities (live summary)
  const cityCtx = createCityTurnContext(state);
  let sciencePerTurn = 0;
  let grossGoldPerTurn = 0;
  let totalBuildingUpkeep = 0;
  let totalUnitGoldUpkeep = 0;

  for (const city of state.cities.values()) {
    const idx = hexToIndex(city, state.topology);
    const isOwn = city.ownerId === playerId;
    const isVisible = levels[idx] === VIS_VISIBLE;
    if (!isOwn && !isVisible) continue;

    let ownSummary: ReturnType<typeof evaluateCity> | undefined;
    if (isOwn) {
      ownSummary = evaluateCity(state, city, cityCtx);
      if (player.government !== "anarchy" && !ownSummary.inDisorder) {
        sciencePerTurn += ownSummary.scienceOutput;
      }
      if (!ownSummary.inDisorder) {
        grossGoldPerTurn += ownSummary.goldOutput;
      }
      totalBuildingUpkeep += ownSummary.buildingUpkeep;
      totalUnitGoldUpkeep += ownSummary.unitGoldUpkeep;
    }

    if (seenCityIds.has(city.id)) continue;
    seenCityIds.add(city.id);

    cities.push({
      id: city.id,
      name: city.name,
      ownerId: city.ownerId,
      col: city.col,
      row: city.row,
      size: city.size,
      hasWalls: city.buildings.has("city_walls"),
      hasCitadel: cityHasSmallWonder(city, "citadel_aleppo"),
      ownDetails: isOwn
        ? {
            foodStock: city.foodStock,
            shieldStock: city.shieldStock,
            production: city.production,
            buildQueue: [...city.buildQueue],
            buildings: [...city.buildings],
            smallWonderMask: city.smallWonderMask,
            workedTileIndices: [...city.workedTileIndices],
            workableTileIndices: getWorkableTileIndices(state, city, cityCtx),
            cultureTargetTileIdx: city.cultureTargetTileIdx ?? null,
            nextCultureTileProgress: Math.max(
              0,
              city.culture - getCultureTileThreshold((city.claimedTileIndices ?? []).length),
            ),
            nextCultureTileCost: getNextCultureTileCost((city.claimedTileIndices ?? []).length),
            cultureExpandableTileIndices: getCultureExpandableTileIndices(state, city),
            specialists: { ...city.specialists },
            manualWorkers: city.manualWorkers,
            governorFocus: city.governorFocus ?? "balanced",
            culture: city.culture,
            celebrating: city.celebrating,
            inDisorder: city.inDisorder,
            disorderTurns: city.disorderTurns,
            tradeRoutes: city.tradeRoutes.map((r): TradeRouteView => {
              const partner = state.cities.get(r.partnerCityId);
              return {
                partnerCityId: r.partnerCityId,
                partnerCityName: partner?.name ?? `City #${r.partnerCityId}`,
                partnerOwnerId: partner?.ownerId ?? 0,
                tradePerTurn: r.tradePerTurn,
                intercontinental: r.intercontinental,
              };
            }),
            boughtThisTurn: Boolean(city.boughtThisTurn),
            firstProductionTurn: Boolean(city.firstProductionTurn),
            summary: ownSummary!,
          }
        : undefined,
    });
  }

  // Only include own units or enemy units on currently VISIBLE tiles (respecting Submarine stealth)
  const units: UnitView[] = [];
  for (const unit of state.units.values()) {
    const idx = hexToIndex(unit, state.topology);
    if (unit.ownerId !== playerId) {
      if (levels[idx] !== VIS_VISIBLE) continue;
      if (UNIT_TYPES[unit.type].isSubmarine && !areAllied(state, playerId, unit.ownerId)) {
        // Submarine is only visible if adjacent to our unit/city or within vision of our anti-sub unit
        let detected = false;
        for (const ownU of state.units.values()) {
          if (ownU.ownerId !== playerId) continue;
          const dist = hexDistance(ownU, unit, state.topology);
          if (dist <= 1 || (UNIT_TYPES[ownU.type].isAntiSub && dist <= UNIT_TYPES[ownU.type].visionRadius)) {
            detected = true;
            break;
          }
        }
        if (!detected) {
          for (const ownC of state.cities.values()) {
            if (ownC.ownerId === playerId && hexDistance(ownC, unit, state.topology) <= 1) {
              detected = true;
              break;
            }
          }
        }
        if (!detected) continue;
      }
    }
    const hasIntelAgency = hasSmallWonder(player, "intelligence_agency");
    const intelStance: UnitView["intelStance"] =
      unit.ownerId !== playerId && hasIntelAgency
        ? unit.fortified
          ? "fortified"
          : unit.workerTask
            ? "working"
            : unit.standingOrder
              ? "moving"
              : "idle"
        : undefined;
    units.push({
      id: unit.id,
      type: unit.type,
      ownerId: unit.ownerId,
      col: unit.col,
      row: unit.row,
      hp: unit.hp,
      movesLeft: unit.movesLeft,
      veteranLevel: unit.veteranLevel,
      fortified: unit.fortified,
      actedThisTurn: unit.actedThisTurn,
      homeCityId: unit.ownerId === playerId ? unit.homeCityId : null,
      workerTask: unit.ownerId === playerId ? unit.workerTask : null,
      fuelLeft: unit.ownerId === playerId ? (unit.fuelLeft ?? UNIT_TYPES[unit.type].fuel) : 0,
      transportId: unit.ownerId === playerId ? (unit.transportId ?? null) : null,
      cargoIds: unit.ownerId === playerId ? [...(unit.cargoIds ?? [])] : [],
      standingOrder: unit.ownerId === playerId ? (unit.standingOrder ?? null) : null,
      ...(intelStance !== undefined ? { intelStance } : {}),
    });
  }

  let selfScore: number | undefined;
  const players: PlayerPublicInfo[] = state.playerOrder.map((pid) => {
    const p = state.players.get(pid)!;
    const score = computePlayerScore(state, p.id);
    if (p.id === playerId) selfScore = score;
    return {
      id: p.id,
      name: p.name,
      alive: p.alive,
      turnReady: p.turnReady,
      ...(p.nationId ? { nationId: p.nationId } : {}),
      ...(p.leaderId ? { leaderId: p.leaderId } : {}),
      score,
      culture: p.culture,
      spaceship: buildSpaceshipView(p.spaceship),
    };
  });

  const netGoldPerTurn =
    grossGoldPerTurn - totalBuildingUpkeep - totalUnitGoldUpkeep + getPlayerNetGoldPerTurnFromDeals(state, playerId);

  const diplomacy: DiplomaticPlayerView[] = [];
  for (const pid of state.playerOrder) {
    if (pid === playerId) continue;
    const other = state.players.get(pid)!;
    const rel = getDiplomaticRelation(state, playerId, pid);
    const emb = hasEmbassy(state, playerId, pid);
    let embassyIntel: DiplomaticPlayerView["embassyIntel"];
    if (emb) {
      let cityCount = 0;
      for (const c of state.cities.values()) {
        if (c.ownerId === pid) cityCount++;
      }
      embassyIntel = {
        government: other.government,
        gold: other.gold,
        culture: other.culture,
        cityCount,
        knownTechs: [...other.knownTechs],
      };
    }

    let tradableCitiesFromOther: { readonly id: number; readonly name: string; readonly size: number }[] | undefined;
    if (rel.state !== "no_contact" && other.alive && !other.isBarbarian) {
      // Only expose explored, non-capital, non-last cities owned by `other` (strictly fog-safe)
      const otherCities = [...state.cities.values()].filter((c) => c.ownerId === pid);
      if (otherCities.length > 1) {
        tradableCitiesFromOther = otherCities
          .filter(
            (c) => !c.buildings.has("palace") && (levels[hexToIndex(c, state.topology)] ?? VIS_UNKNOWN) > VIS_UNKNOWN,
          )
          .sort((a, b) => a.id - b.id)
          .map((c) => ({ id: c.id, name: c.name, size: c.size }));
      } else {
        tradableCitiesFromOther = [];
      }
    }

    diplomacy.push({
      playerId: pid,
      state: rel.state,
      turnsLeft: rel.turnsLeft,
      openBorders: hasOpenBorders(state, playerId, pid),
      goldPerTurnNet: getNetGoldPerTurnBetween(state, playerId, pid),
      hasEmbassy: emb,
      theyHaveEmbassy: hasEmbassy(state, pid, playerId),
      weShareVision: hasSharedVision(state, playerId, pid),
      theyShareVision: hasSharedVision(state, pid, playerId),
      attitude: computeDiplomaticAttitude(state, pid, playerId),
      ...(tradableCitiesFromOther ? { tradableCitiesFromOther } : {}),
      embassyIntel,
    });
  }

  const treaties = [...state.treaties.values()]
    .filter((t) => t.fromPlayerId === playerId || t.toPlayerId === playerId)
    .sort((a, b) => a.id - b.id);

  const climateThreshold = getClimateThreshold(state);
  const globalWarmingRiskPct = Math.min(
    100,
    Math.round((state.globalWarmingCounter / Math.max(1, climateThreshold)) * 100),
  );
  const nuclearWinterRiskPct = Math.min(
    100,
    Math.round((state.nuclearWinterCounter / Math.max(1, climateThreshold)) * 100),
  );

  return {
    turn: state.turn,
    turnMode: state.config.turnMode,
    topology: state.topology,
    maxTurns: state.config.maxTurns,
    gameOver: state.gameOver,
    winnerId: state.winnerId,
    winnerIds: [...state.winnerIds],
    victoryType: state.victoryType,
    globalWarmingRiskPct,
    nuclearWinterRiskPct,
    globalWarmingEvents: state.globalWarmingEvents,
    nuclearWinterEvents: state.nuclearWinterEvents,
    self: {
      id: player.id,
      name: player.name,
      alive: player.alive,
      turnReady: player.turnReady,
      ...(player.nationId ? { nationId: player.nationId } : {}),
      ...(player.leaderId ? { leaderId: player.leaderId } : {}),
      score: selfScore ?? computePlayerScore(state, player.id),
      spaceship: buildSpaceshipView(player.spaceship),
      gold: player.gold,
      culture: player.culture,
      government: player.government,
      targetGovernment: player.targetGovernment,
      anarchyTurnsLeft: player.anarchyTurnsLeft,
      taxRate: player.taxRate,
      luxuryRate: player.luxuryRate,
      scienceRate: player.scienceRate,
      knownTechs: [...player.knownTechs],
      currentResearch: player.currentResearch,
      researchGoal: player.researchGoal,
      researchBulbs: player.researchBulbs,
      sciencePerTurn,
      grossGoldPerTurn,
      totalBuildingUpkeep,
      totalUnitGoldUpkeep,
      netGoldPerTurn,
      smallWonderMask: player.smallWonderMask,
      goldPerTurnDeals: state.goldPerTurnDeals
        .filter((d) => d.fromPlayerId === playerId || d.toPlayerId === playerId)
        .map((d) => ({ ...d })),
    },
    players,
    diplomacy,
    treaties,
    tiles,
    units,
    cities,
    demographics: computeDemographics(state, playerId),
    turnHistory: projectTurnHistoryForPlayer(state, playerId, false),
  };
}

/**
 * Builds an observer `PlayerView` strictly for the Replay Viewer and AI Tournament Mode.
 * When `combinedFog` is true, visibility is the union of all non-barbarian players' vision
 * (`unknown` / `fogged` / `visible`), hiding units on non-visible tiles and unseen cities.
 * Must NEVER be sent to live game clients or AI bots.
 */
export function buildObserverView(state: GameState, focusPlayerId?: number, combinedFog = false): PlayerView {
  const focusId =
    focusPlayerId !== undefined && state.players.has(focusPlayerId) ? focusPlayerId : (state.playerOrder[0] ?? 1);
  const base = buildPlayerView(state, focusId);

  let combinedLevels: Uint8Array | null = null;
  if (combinedFog) {
    combinedLevels = new Uint8Array(state.tiles.length);
    for (const pid of state.playerOrder) {
      const p = state.players.get(pid);
      if (!p || p.isBarbarian) continue;
      const lvls = p.vision.levels;
      for (let i = 0; i < combinedLevels.length; i++) {
        const l = lvls[i] ?? 0;
        if (l > combinedLevels[i]!) combinedLevels[i] = l;
      }
    }
  }

  const tiles: TileView[] = state.tiles.map((tile, idx) => {
    if (!combinedLevels) {
      return {
        col: tile.col,
        row: tile.row,
        visibility: "visible",
        terrain: tile.terrain,
        resource: tile.resource,
        extras: [...tile.extras],
        ownerId: tile.ownerId,
      };
    }
    const lvl = combinedLevels[idx] ?? 0;
    if (lvl === 0) {
      return { col: tile.col, row: tile.row, visibility: "unknown" };
    }
    if (lvl === 2) {
      return {
        col: tile.col,
        row: tile.row,
        visibility: "visible",
        terrain: tile.terrain,
        resource: tile.resource,
        extras: [...tile.extras],
        ownerId: tile.ownerId,
      };
    }
    // lvl === 1 (fogged): pull memory snapshot from any normal player who has explored this tile
    let memSnap = null;
    for (const pid of state.playerOrder) {
      const p = state.players.get(pid);
      const m = p?.vision.memory.get(idx);
      if (m) {
        memSnap = m;
        break;
      }
    }
    return {
      col: tile.col,
      row: tile.row,
      visibility: "fogged",
      terrain: memSnap?.terrain ?? tile.terrain,
      resource: memSnap ? memSnap.resource : tile.resource,
      extras: memSnap ? [...memSnap.extras] : [...tile.extras],
      ownerId: memSnap ? memSnap.ownerId : tile.ownerId,
    };
  });

  const obsCityCtx = createCityTurnContext(state);
  const cities: CityView[] = [...state.cities.values()]
    .filter((city) => {
      if (!combinedLevels) return true;
      const idx = hexToIndex(city, state.topology);
      return (combinedLevels[idx] ?? 0) >= 1;
    })
    .sort((a, b) => a.id - b.id)
    .map((city) => ({
      id: city.id,
      name: city.name,
      ownerId: city.ownerId,
      col: city.col,
      row: city.row,
      size: city.size,
      hasWalls: city.buildings.has("city_walls"),
      hasCitadel: cityHasSmallWonder(city, "citadel_aleppo"),
      ownDetails:
        city.ownerId === focusId
          ? {
              foodStock: city.foodStock,
              shieldStock: city.shieldStock,
              production: city.production,
              buildQueue: [...city.buildQueue],
              buildings: [...city.buildings],
              smallWonderMask: city.smallWonderMask,
              workedTileIndices: [...city.workedTileIndices],
              workableTileIndices: getWorkableTileIndices(state, city, obsCityCtx),
              cultureTargetTileIdx: city.cultureTargetTileIdx ?? null,
              nextCultureTileProgress: Math.max(
                0,
                city.culture - getCultureTileThreshold((city.claimedTileIndices ?? []).length),
              ),
              nextCultureTileCost: getNextCultureTileCost((city.claimedTileIndices ?? []).length),
              cultureExpandableTileIndices: getCultureExpandableTileIndices(state, city),
              specialists: { ...city.specialists },
              manualWorkers: city.manualWorkers,
              governorFocus: city.governorFocus ?? "balanced",
              culture: city.culture,
              celebrating: city.celebrating,
              inDisorder: city.inDisorder,
              disorderTurns: city.disorderTurns,
              tradeRoutes: city.tradeRoutes.map((r): TradeRouteView => {
                const partner = state.cities.get(r.partnerCityId);
                return {
                  partnerCityId: r.partnerCityId,
                  partnerCityName: partner?.name ?? `City #${r.partnerCityId}`,
                  partnerOwnerId: partner?.ownerId ?? 0,
                  tradePerTurn: r.tradePerTurn,
                  intercontinental: r.intercontinental,
                };
              }),
              boughtThisTurn: Boolean(city.boughtThisTurn),
              firstProductionTurn: Boolean(city.firstProductionTurn),
              summary: evaluateCity(state, city, obsCityCtx),
            }
          : undefined,
    }));

  const units: UnitView[] = [...state.units.values()]
    .filter((unit) => {
      if (!combinedLevels) return true;
      const idx = hexToIndex(unit, state.topology);
      return (combinedLevels[idx] ?? 0) === 2;
    })
    .sort((a, b) => a.id - b.id)
    .map((unit) => ({
      id: unit.id,
      type: unit.type,
      ownerId: unit.ownerId,
      col: unit.col,
      row: unit.row,
      hp: unit.hp,
      movesLeft: unit.movesLeft,
      veteranLevel: unit.veteranLevel,
      fortified: unit.fortified,
      actedThisTurn: unit.actedThisTurn,
      homeCityId: unit.homeCityId,
      workerTask: unit.workerTask,
      fuelLeft: unit.fuelLeft ?? UNIT_TYPES[unit.type].fuel,
      transportId: unit.transportId ?? null,
      cargoIds: [...(unit.cargoIds ?? [])],
      standingOrder: unit.standingOrder ?? null,
    }));

  return {
    ...base,
    tiles,
    cities,
    units,
    demographics: computeDemographics(state, focusId),
    turnHistory: projectTurnHistoryForPlayer(state, focusId, true),
    observerTelemetry: computeObserverTelemetry(state),
  };
}
