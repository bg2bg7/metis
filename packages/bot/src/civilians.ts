import {
  type CityView,
  findHexPath,
  type OrderDraft,
  type PlayerView,
  type TileView,
  type UnitView,
} from "@metis/engine";
import {
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  TERRAINS,
  TILE_EXTRAS,
  UNIT_TYPES,
} from "@metis/shared";
import { type CitySiteTurnCache, findBestCitySiteDynamic, scoreCitySiteDynamic } from "./expansion";
import { countUnimprovedWorkedTiles } from "./production";
import { slicePathByMoveBudget } from "./tactics";
import type { CityIntelEntry, WarPlan } from "./war-planner";

const RECON_STALE_TURNS = 6;

/**
 * Delegates Workers to engine `auto_worker`, Explorers to engine `auto_explore`,
 * and orders Settlers, Caravans/Freight, and Diplomats/Spies.
 */
export function planCivilianAndAutomationUnits(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  orderedUnits: Set<number>,
  explorerIds: ReadonlySet<number>,
  fortressTargets?: readonly HexCoord[],
  hasActiveWar = false,
  landmasses?: Int32Array,
  canSettleOverseas = false,
  siteCache?: CitySiteTurnCache,
  warPlan?: WarPlan | null,
  cityIntel?: ReadonlyMap<number, CityIntelEntry>,
): void {
  const plannedCitySites: HexCoord[] = view.cities.map((c) => ({ col: c.col, row: c.row }));
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const ownCityIdxSet = new Set(ownCities.map((c) => hexToIndex(c, view.topology)));
  const ownUnitIdxSet = new Set(ownUnits.map((u) => hexToIndex(u, view.topology)));
  // Enemy Zone of Control (ZoC): tiles occupied by or adjacent to visible hostile land combat units
  const enemyZocSet = new Set<number>();
  for (const e of enemyUnits) {
    const eDef = UNIT_TYPES[e.type];
    if (!isLandClass(eDef.unitClass) || eDef.attack <= 0 || eDef.canFoundCity || eDef.canWorkTiles) continue;
    const eIdx = hexToIndex(e, view.topology);
    enemyZocSet.add(eIdx);
    for (const nb of hexNeighbors(e, view.topology)) {
      enemyZocSet.add(hexToIndex(nb, view.topology));
    }
  }

  const pathSafe = (unit: UnitView, goal: HexCoord): HexCoord[] | null => {
    const goalIdx = hexToIndex(goal, view.topology);
    const uDef = UNIT_TYPES[unit.type];
    const enforceZocStep = isLandClass(uDef.unitClass) && !uDef.igZoc;
    const canStepZoc = enforceZocStep
      ? (fromIdx: number, toIdx: number): boolean => {
          if (ownCityIdxSet.has(fromIdx) || ownCityIdxSet.has(toIdx) || ownUnitIdxSet.has(toIdx)) {
            return true;
          }
          return !(enemyZocSet.has(fromIdx) && enemyZocSet.has(toIdx));
        }
      : undefined;

    const pathOpts = {
      ...(canStepZoc ? { canStep: canStepZoc } : {}),
      knownTechs: view.self.knownTechs,
    };

    const zocPath = findHexPath(
      { col: unit.col, row: unit.row },
      goal,
      unit.type,
      view.topology,
      (idx) => {
        const t: TileView = view.tiles[idx]!;
        const blocked = idx !== goalIdx && (enemySet.has(idx) || (enemyZocSet.has(idx) && !ownCityIdxSet.has(idx)));
        return { terrain: t.terrain, extras: t.extras, blocked };
      },
      120,
      pathOpts,
    );
    const path =
      zocPath ??
      findHexPath(
        { col: unit.col, row: unit.row },
        goal,
        unit.type,
        view.topology,
        (idx) => {
          const t: TileView = view.tiles[idx]!;
          return { terrain: t.terrain, extras: t.extras, blocked: idx !== goalIdx && enemySet.has(idx) };
        },
        120,
        pathOpts,
      );
    if (!path || path.length === 0) return null;
    const sliced = slicePathByMoveBudget(view, unit, path, 0);
    return sliced.steps.length > 0 ? sliced.steps : path.slice(0, 1);
  };

  const allWorkers = ownUnits.filter(
    (u) =>
      !orderedUnits.has(u.id) &&
      u.transportId === null &&
      UNIT_TYPES[u.type].canWorkTiles &&
      !UNIT_TYPES[u.type].canFoundCity,
  );
  const unimprovedWorked = countUnimprovedWorkedTiles(view, ownCities);
  const desiredConnect = ownCities.length >= 2 ? (ownCities.length >= 5 || hasActiveWar ? 2 : 1) : 0;
  const desiredReserve = unimprovedWorked > 0 ? 0 : ownCities.length >= 8 ? 2 : 1;
  const desiredWorkers = Math.min(
    Math.ceil(ownCities.length * 1.25),
    Math.ceil(unimprovedWorked / 3) + desiredConnect + desiredReserve,
  );
  let surplusToDisband = unimprovedWorked === 0 ? Math.max(0, allWorkers.length - desiredWorkers) : 0;
  let connectAssigned = allWorkers.filter((w) => w.standingOrder?.autoMode === "connect").length;
  const fortressReqTech = TILE_EXTRAS.fortress.techReq;
  const canBuildFortress = !fortressReqTech || view.self.knownTechs.includes(fortressReqTech);
  const claimedFortressIdx = new Set<number>();

  for (const unit of ownUnits) {
    if (orderedUnits.has(unit.id) || unit.transportId !== null) continue;
    const def = UNIT_TYPES[unit.type];
    const here: HexCoord = { col: unit.col, row: unit.row };
    const adjEnemy = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 1);

    // 1. Workers & Engineers -> Escorted Fortresses, Auto-Connect, Auto-Worker, or Disband surplus
    if (def.canWorkTiles && !def.canFoundCity) {
      const hereIdx = hexToIndex(here, view.topology);
      const hasEscortHere = ownUnits.some(
        (o) =>
          o.id !== unit.id &&
          o.col === here.col &&
          o.row === here.row &&
          !UNIT_TYPES[o.type].canFoundCity &&
          !UNIT_TYPES[o.type].canWorkTiles &&
          (UNIT_TYPES[o.type].attack > 0 || UNIT_TYPES[o.type].defense >= 1),
      );
      const enemyNear3 = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 3);
      if (!ownCityIdxSet.has(hereIdx) && !hasEscortHere && enemyNear3 && unit.movesLeft > 0) {
        const safeCity = [...ownCities].sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology),
        )[0];
        if (safeCity && (safeCity.col !== here.col || safeCity.row !== here.row)) {
          const flee = pathSafe(unit, { col: safeCity.col, row: safeCity.row });
          if (flee && flee.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: flee });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }

      if (
        surplusToDisband > 0 &&
        !unit.workerTask &&
        !enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 4) &&
        (ownCityIdxSet.has(hexToIndex(here, view.topology)) || ownCities.length >= 3)
      ) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "disband" } });
        orderedUnits.add(unit.id);
        surplusToDisband--;
        continue;
      }

      if (canBuildFortress && fortressTargets && fortressTargets.length > 0 && !unit.workerTask) {
        const ftTarget = fortressTargets.find((ft) => {
          const ftIdx = hexToIndex(ft, view.topology);
          if (claimedFortressIdx.has(ftIdx)) return false;
          if (hexDistance(here, ft, view.topology) > 12) return false;
          const tile = view.tiles[ftIdx];
          if (!tile || tile.extras?.includes("fortress") || tile.extras?.includes("river")) return false;
          if (enemyUnits.some((e) => hexDistance(ft, e, view.topology) <= 1)) return false;
          const hasEscort = ownUnits.some(
            (o) =>
              o.id !== unit.id &&
              !UNIT_TYPES[o.type].canFoundCity &&
              !UNIT_TYPES[o.type].canWorkTiles &&
              UNIT_TYPES[o.type].defense >= 1 &&
              hexDistance(o, ft, view.topology) <= 1,
          );
          if (!hasEscort) return false;
          const alreadyWorking = ownUnits.some(
            (o) => o.id !== unit.id && o.col === ft.col && o.row === ft.row && o.workerTask?.kind === "fortress",
          );
          return !alreadyWorking;
        });
        if (ftTarget) {
          claimedFortressIdx.add(hexToIndex(ftTarget, view.topology));
          if (here.col === ftTarget.col && here.row === ftTarget.row) {
            draft.setUnitOrder({ unitId: unit.id, action: { kind: "work_tile", task: "fortress" } });
            orderedUnits.add(unit.id);
            continue;
          }
          const ftPath = pathSafe(unit, ftTarget);
          if (ftPath && ftPath.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: ftPath });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }

      if (unit.standingOrder?.autoMode === "connect") {
        orderedUnits.add(unit.id);
        continue;
      }
      if (connectAssigned < desiredConnect && !unit.workerTask) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_connect" } });
        connectAssigned++;
        orderedUnits.add(unit.id);
        continue;
      }
      if (unit.standingOrder?.autoMode !== "worker" && !unit.workerTask) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_worker" } });
      }
      orderedUnits.add(unit.id);
      continue;
    }

    // 2. Dedicated Explorers -> delegate to shared engine Auto-Explore
    if (explorerIds.has(unit.id)) {
      if (adjEnemy && unit.movesLeft > 0) {
        const safeNb = hexNeighbors(here, view.topology).find((n) => {
          const t = view.tiles[hexToIndex(n, view.topology)];
          if (!t?.terrain || TERRAINS[t.terrain].isWater || TERRAINS[t.terrain].isImpassable) return false;
          return !enemyUnits.some((e) => hexDistance(n, e, view.topology) <= 1);
        });
        if (safeNb) {
          draft.setUnitOrder({ unitId: unit.id, path: [safeNb] });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      if (unit.standingOrder?.autoMode !== "explore") {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "auto_explore" } });
      }
      orderedUnits.add(unit.id);
      continue;
    }

    if (unit.movesLeft <= 0 || unit.workerTask) continue;

    // 3. Settlers -> enforce escort pairing outside friendly territory, move in lockstep with escort, never auto_explore
    if (def.canFoundCity) {
      const isEscortCandidate = (o: UnitView): boolean =>
        o.id !== unit.id &&
        o.col === here.col &&
        o.row === here.row &&
        o.transportId === null &&
        isLandClass(UNIT_TYPES[o.type].unitClass) &&
        UNIT_TYPES[o.type].defense >= 1 &&
        UNIT_TYPES[o.type].bombardRate === 0 &&
        !UNIT_TYPES[o.type].canFoundCity &&
        !UNIT_TYPES[o.type].canWorkTiles;

      const escortsHere = ownUnits.filter(isEscortCandidate);
      const hasEscort = escortsHere.length > 0;
      const freeEscort = escortsHere
        .filter((o) => !orderedUnits.has(o.id) && o.movesLeft > 0)
        .sort(
          (a, b) =>
            (a.homeCityId === null ? 0 : 1) - (b.homeCityId === null ? 0 : 1) ||
            UNIT_TYPES[b.type].defense -
              UNIT_TYPES[b.type].attack -
              (UNIT_TYPES[a.type].defense - UNIT_TYPES[a.type].attack) ||
            a.id - b.id,
        )[0];

      const nearThreat = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 2);
      const hereTile = view.tiles[hexToIndex(here, view.topology)];
      const inOwnTerritory = hereTile?.ownerId === view.self.id;
      if (nearThreat && !hasEscort && !inOwnTerritory && ownCities.length > 0) {
        const safeCity = [...ownCities].sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology),
        )[0];
        if (safeCity && (safeCity.col !== here.col || safeCity.row !== here.row)) {
          const flee = pathSafe(unit, { col: safeCity.col, row: safeCity.row });
          if (flee && flee.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: flee });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }
      const hereScore = scoreCitySiteDynamic(view, here, plannedCitySites, siteCache);
      const mustFoundCapital = ownCities.length === 0 && plannedCitySites.length === 0 && hereScore > 0;
      const threshold = ownCities.length < 4 ? 20 : 26;
      if ((mustFoundCapital || hereScore >= threshold) && !adjEnemy) {
        plannedCitySites.push(here);
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
        orderedUnits.add(unit.id);
        if (freeEscort) {
          draft.setUnitOrder({ unitId: freeEscort.id, action: { kind: "fortify" } });
          orderedUnits.add(freeEscort.id);
        }
        continue;
      }
      const best = findBestCitySiteDynamic(
        view,
        here,
        plannedCitySites,
        enemyUnits,
        undefined,
        landmasses,
        canSettleOverseas,
        siteCache,
      );
      if (best) {
        if (best.coord.col === here.col && best.coord.row === here.row) {
          plannedCitySites.push(here);
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
          orderedUnits.add(unit.id);
          if (freeEscort) {
            draft.setUnitOrder({ unitId: freeEscort.id, action: { kind: "fortify" } });
            orderedUnits.add(freeEscort.id);
          }
          continue;
        }
        const path = pathSafe(unit, best.coord);
        if (path && path.length > 0) {
          const nextTile = view.tiles[hexToIndex(path[0]!, view.topology)];
          const destTile = view.tiles[hexToIndex(best.coord, view.topology)];
          const leavingSafeTerritory = nextTile?.ownerId !== view.self.id;
          const destOutsideBorders = destTile?.ownerId !== view.self.id;
          const onOwnCity = ownCities.some((c) => c.col === here.col && c.row === here.row);
          // Require an available travelling escort before stepping outside own borders
          // (and if currently inside a city heading outside borders, wait in the city for the escort to link up)
          const hasTravellingEscort = freeEscort !== undefined || (!inOwnTerritory && hasEscort);
          if (
            (leavingSafeTerritory || (onOwnCity && destOutsideBorders)) &&
            !hasTravellingEscort &&
            ownCities.length > 0
          ) {
            draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
            orderedUnits.add(unit.id);
            continue;
          }
          // Move paired escort in lockstep on the exact same step(s)
          const lockstepEscort =
            freeEscort && (ownCities.length > 0 || escortsHere.length >= 2) ? freeEscort : undefined;
          if (lockstepEscort) {
            const escortPath = slicePathByMoveBudget(view, lockstepEscort, path, 0).steps;
            const sharedSteps = escortPath.length > 0 ? escortPath : path.slice(0, 1);
            draft.setUnitOrder({ unitId: unit.id, path: sharedSteps });
            draft.setUnitOrder({ unitId: lockstepEscort.id, path: sharedSteps });
            orderedUnits.add(unit.id);
            orderedUnits.add(lockstepEscort.id);
            continue;
          }
          draft.setUnitOrder({ unitId: unit.id, path });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      // No reachable valid city site: return to nearest city and disband to recycle shields & stop upkeep
      if (ownCities.length > 0 && (ownCities.length >= 2 || view.turn >= 25)) {
        const hereIdx = hexToIndex(here, view.topology);
        if (ownCityIdxSet.has(hereIdx)) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "disband" } });
          orderedUnits.add(unit.id);
          continue;
        }
        const nearestCity = [...ownCities].sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology),
        )[0];
        if (nearestCity) {
          const homePath = pathSafe(unit, { col: nearestCity.col, row: nearestCity.row });
          if (homePath && homePath.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: homePath });
            orderedUnits.add(unit.id);
            continue;
          }
        }
        // Stranded with no reachable city or valid site: disband to stop upkeep drain
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "disband" } });
        orderedUnits.add(unit.id);
        continue;
      }
      // Early game (single city, map still mostly fogged): return inside borders or hold in place
      if (!inOwnTerritory && ownCities.length > 0) {
        const nearestCity = [...ownCities].sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology),
        )[0];
        if (nearestCity) {
          const homePath = pathSafe(unit, { col: nearestCity.col, row: nearestCity.row });
          if (homePath && homePath.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: homePath });
            orderedUnits.add(unit.id);
            continue;
          }
        }
      }
      draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
      orderedUnits.add(unit.id);
      continue;
    }

    // 4. Caravans / Freight -> establish foreign trade route with peaceful neighbor
    if (def.canEstablishTradeRoute) {
      const peacefulIds = new Set(
        view.diplomacy.filter((d) => d.state === "peace" || d.state === "alliance").map((d) => d.playerId),
      );
      const foreignCities = view.cities
        .filter((c) => peacefulIds.has(c.ownerId))
        .sort((a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology));
      const target = foreignCities[0];
      if (target) {
        if (hexDistance(here, target, view.topology) <= 1) {
          draft.setUnitOrder({
            unitId: unit.id,
            action: { kind: "establish_trade_route", targetCityId: target.id },
          });
          orderedUnits.add(unit.id);
          continue;
        }
        const path = pathSafe(unit, { col: target.col, row: target.row });
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      orderedUnits.add(unit.id);
      continue;
    }

    // 5. Diplomats / Spies -> investigate war/mobilization target cities, establish embassies, or steal tech
    if (def.isDiplomat || def.isSpy) {
      // 5a. Priority recon: investigate offensive WarPlan target cities with missing or stale intel
      const reconTargetCity = (() => {
        if (!warPlan) return undefined;
        const candidates: CityView[] = [];
        for (const front of warPlan.fronts) {
          if (front.role !== "offensive" || front.objective.targetCityId === null) continue;
          const intel = cityIntel?.get(front.objective.targetCityId);
          const needsRecon =
            !intel ||
            intel.ownerId !== front.targetPlayerId ||
            view.turn - intel.observedTurn >= RECON_STALE_TURNS ||
            (intel.source !== "investigate" && view.turn - intel.observedTurn >= 3);
          if (!needsRecon) continue;
          const city = view.cities.find(
            (c) => c.id === front.objective.targetCityId && c.ownerId === front.targetPlayerId,
          );
          if (city) candidates.push(city);
        }
        return candidates.sort(
          (a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology) || a.id - b.id,
        )[0];
      })();

      if (reconTargetCity) {
        if (hexDistance(here, reconTargetCity, view.topology) <= 1) {
          draft.setUnitOrder({
            unitId: unit.id,
            action: { kind: "diplomat_action", action: "investigate_city", targetCityId: reconTargetCity.id },
          });
          orderedUnits.add(unit.id);
          continue;
        }
        const reconPath = pathSafe(unit, { col: reconTargetCity.col, row: reconTargetCity.row });
        if (reconPath && reconPath.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path: reconPath });
          orderedUnits.add(unit.id);
          continue;
        }
      }

      const needsEmbassy = new Set(
        view.diplomacy.filter((d) => d.state !== "no_contact" && !d.hasEmbassy).map((d) => d.playerId),
      );
      const warIds = new Set(view.diplomacy.filter((d) => d.state === "war").map((d) => d.playerId));
      const targetCity = view.cities
        .filter((c) => needsEmbassy.has(c.ownerId) || warIds.has(c.ownerId))
        .sort((a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology))[0];
      if (targetCity) {
        if (hexDistance(here, targetCity, view.topology) <= 1) {
          if (needsEmbassy.has(targetCity.ownerId)) {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "establish_embassy", targetCityId: targetCity.id },
            });
          } else {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "diplomat_action", action: "steal_tech", targetCityId: targetCity.id },
            });
          }
          orderedUnits.add(unit.id);
          continue;
        }
        const path = pathSafe(unit, { col: targetCity.col, row: targetCity.row });
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          orderedUnits.add(unit.id);
          continue;
        }
      }
      orderedUnits.add(unit.id);
    }
  }
}
