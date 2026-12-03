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
      canStepZoc ? { canStep: canStepZoc } : undefined,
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
        canStepZoc ? { canStep: canStepZoc } : undefined,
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

    // 3. Settlers -> retreat from nearby animals/barbarians if unescorted, else found city at best scored site
    if (def.canFoundCity) {
      const hasEscort = ownUnits.some(
        (o) =>
          o.id !== unit.id &&
          o.col === here.col &&
          o.row === here.row &&
          UNIT_TYPES[o.type].defense >= 1 &&
          !UNIT_TYPES[o.type].canFoundCity,
      );
      const nearThreat = enemyUnits.some((e) => hexDistance(here, e, view.topology) <= 2);
      const hereTile = view.tiles[hexToIndex(here, view.topology)];
      if (nearThreat && !hasEscort && hereTile?.ownerId !== view.self.id && ownCities.length > 0) {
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
      const mustFoundCapital = ownCities.length === 0 && hereScore > 0;
      const threshold = ownCities.length < 4 ? 20 : 26;
      if ((mustFoundCapital || hereScore >= threshold) && !adjEnemy) {
        plannedCitySites.push(here);
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
        orderedUnits.add(unit.id);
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
        if (best.isOverseas) {
          const coastalCity = ownCities
            .filter((c) =>
              hexNeighbors(c, view.topology).some((n) => {
                const nt = view.tiles[hexToIndex(n, view.topology)];
                return nt?.terrain !== undefined && TERRAINS[nt.terrain].isWater;
              }),
            )
            .sort((a, b) => hexDistance(here, a, view.topology) - hexDistance(here, b, view.topology))[0];
          if (coastalCity && (coastalCity.col !== here.col || coastalCity.row !== here.row)) {
            const coastPath = pathSafe(unit, { col: coastalCity.col, row: coastalCity.row });
            if (coastPath && coastPath.length > 0) {
              draft.setUnitOrder({ unitId: unit.id, path: coastPath });
              orderedUnits.add(unit.id);
              continue;
            }
          }
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
          orderedUnits.add(unit.id);
          continue;
        }
        if (best.coord.col === here.col && best.coord.row === here.row) {
          plannedCitySites.push(here);
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
          orderedUnits.add(unit.id);
          continue;
        }
        const path = pathSafe(unit, best.coord);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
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

    // 5. Diplomats / Spies -> establish embassies or steal tech / investigate war targets
    if (def.isDiplomat || def.isSpy) {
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
