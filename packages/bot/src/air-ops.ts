import { type CityView, findHexPath, type PlayerView, type UnitView } from "@metis/engine";
import {
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isAirClass,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
} from "@metis/shared";
import { estimateViewCombatWinProb, selectViewBestDefender, slicePathByMoveBudget } from "./tactics";

export interface AirBase {
  readonly coord: HexCoord;
  readonly cityId: number | null;
  readonly carrierId: number | null;
}

export interface AirMission {
  readonly kind: "attack" | "bombard" | "return" | "hold";
  readonly target: HexCoord | null;
  readonly path: readonly HexCoord[];
}

function fuelOf(unit: UnitView): number {
  const def = UNIT_TYPES[unit.type];
  return unit.fuelLeft || def.fuel;
}

function isCarrier(view: PlayerView, unit: UnitView): boolean {
  const def = UNIT_TYPES[unit.type];
  return (
    unit.ownerId === view.self.id &&
    isSeaClass(def.unitClass) &&
    def.cargoCapacity > 0 &&
    (def.cargoClasses?.some(isAirClass) ?? false)
  );
}

/**
 * Picks the air unit's refuel base: its transport, else the nearest city within fuel range,
 * preferring a closer carrier when one can be reached in one turn.
 */
export function findAirBase(
  view: PlayerView,
  unit: UnitView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  objective: HexCoord | null,
): AirBase | null {
  if (unit.transportId !== null) {
    const transport = ownUnits.find((u) => u.id === unit.transportId);
    if (transport) {
      return {
        coord: { col: transport.col, row: transport.row },
        cityId: null,
        carrierId: transport.id,
      };
    }
  }

  const def = UNIT_TYPES[unit.type];
  const reach = def.moveRate * Math.max(1, fuelOf(unit));
  const airClass = def.unitClass;
  const carrier = ownUnits
    .filter((u) => isCarrier(view, u) && (UNIT_TYPES[u.type].cargoClasses?.includes(airClass) ?? false))
    .sort((a, b) => hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology) || a.id - b.id)[0];
  const city = [...ownCities].sort(
    (a, b) => hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology) || a.id - b.id,
  )[0];

  const carrierDist = carrier ? hexDistance(unit, carrier, view.topology) : Infinity;
  const cityDist = city ? hexDistance(unit, city, view.topology) : Infinity;
  const carrierReachable = carrier !== undefined && carrierDist <= reach;
  const cityReachable = city !== undefined && cityDist <= reach;

  if (carrier && carrierReachable && objective) {
    const carrierToObjective = hexDistance(carrier, objective, view.topology);
    const cityToObjective = city ? hexDistance(city, objective, view.topology) : Infinity;
    if (
      carrierDist <= def.moveRate &&
      carrierToObjective < cityToObjective &&
      (cityReachable ? carrierDist < cityDist : true)
    ) {
      return { coord: { col: carrier.col, row: carrier.row }, cityId: null, carrierId: carrier.id };
    }
  }
  if (city && cityReachable) {
    return { coord: { col: city.col, row: city.row }, cityId: city.id, carrierId: null };
  }
  if (carrier && carrierReachable) {
    return { coord: { col: carrier.col, row: carrier.row }, cityId: null, carrierId: carrier.id };
  }
  if (city) {
    return { coord: { col: city.col, row: city.row }, cityId: city.id, carrierId: null };
  }
  if (carrier) {
    return { coord: { col: carrier.col, row: carrier.row }, cityId: null, carrierId: carrier.id };
  }
  return null;
}

function pathToward(
  view: PlayerView,
  unit: UnitView,
  target: HexCoord,
  leaveMoves: number,
): { steps: HexCoord[]; movesLeftAfter: number } | null {
  const path = findHexPath(
    { col: unit.col, row: unit.row },
    target,
    unit.type,
    view.topology,
    (idx) => {
      const t = view.tiles[idx]!;
      return { terrain: t.terrain, extras: t.extras, blocked: false };
    },
    100,
  );
  if (!path || path.length === 0) return null;
  return slicePathByMoveBudget(view, unit, path, leaveMoves);
}

function isAirRefuelCoord(
  view: PlayerView,
  unit: UnitView,
  coord: HexCoord,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
): boolean {
  const airClass = UNIT_TYPES[unit.type].unitClass;
  if (ownCities.some((c) => c.col === coord.col && c.row === coord.row)) return true;
  if (
    ownUnits.some(
      (u) =>
        u.col === coord.col &&
        u.row === coord.row &&
        isCarrier(view, u) &&
        (UNIT_TYPES[u.type].cargoClasses?.includes(airClass) ?? false),
    )
  ) {
    return true;
  }
  const tile = view.tiles[hexToIndex(coord, view.topology)];
  return Boolean(tile?.extras?.includes("airbase"));
}

/**
 * Verifies that an aircraft ending its turn on `strikeFrom` (after moving + attacking/bombarding)
 * will not crash from fuel exhaustion this turn AND can still reach a friendly refuel point
 * (own city, compatible carrier, or airbase) within its remaining fuel turns.
 */
export function canReturnSafelyAfterStrike(
  view: PlayerView,
  unit: UnitView,
  strikeFrom: HexCoord,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
): boolean {
  const def = UNIT_TYPES[unit.type];
  if (def.unitClass === "missile" || def.fuel <= 0) return true;
  if (isAirRefuelCoord(view, unit, strikeFrom, ownCities, ownUnits)) return true;

  const fuelAfterTurn = fuelOf(unit) - 1;
  if (fuelAfterTurn <= 0) return false;

  const maxReturnRange = fuelAfterTurn * def.moveRate;
  const airClass = def.unitClass;
  for (const c of ownCities) {
    if (hexDistance(strikeFrom, c, view.topology) <= maxReturnRange) return true;
  }
  for (const u of ownUnits) {
    if (
      isCarrier(view, u) &&
      (UNIT_TYPES[u.type].cargoClasses?.includes(airClass) ?? false) &&
      hexDistance(strikeFrom, u, view.topology) <= maxReturnRange
    ) {
      return true;
    }
  }
  for (const t of view.tiles) {
    if (t.extras?.includes("airbase") && hexDistance(strikeFrom, t, view.topology) <= maxReturnRange) {
      return true;
    }
  }
  return false;
}

/**
 * Chooses an air mission strictly from `PlayerView`: return/refuel, bombard, attack, or hold.
 * Enforces round-trip fuel/move safety so non-missile aircraft never crash after attacking.
 */
export function selectAirMission(
  view: PlayerView,
  unit: UnitView,
  base: AirBase,
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  objective: HexCoord | null,
): AirMission {
  const def = UNIT_TYPES[unit.type];
  const isMissile = def.unitClass === "missile";
  const fuelLeft = fuelOf(unit);
  const ownUnits = view.units.filter((u) => u.ownerId === view.self.id);
  const ownCities = view.cities.filter((c) => c.ownerId === view.self.id);
  const onBase =
    hexDistance(unit, base.coord, view.topology) === 0 || isAirRefuelCoord(view, unit, unit, ownCities, ownUnits);

  const distToBase = hexDistance(unit, base.coord, view.topology);
  const mustReturnForFuel =
    !onBase && !isMissile && def.fuel > 0 && (fuelLeft <= 1 || distToBase > Math.max(0, fuelLeft - 1) * def.moveRate);

  if (unit.hp <= Math.ceil(def.hitpoints * 0.3) || mustReturnForFuel) {
    const ret = pathToward(view, unit, base.coord, 0);
    return { kind: "return", target: null, path: ret?.steps ?? [] };
  }

  const maxTargetDist = Math.max(0, unit.movesLeft - 1);
  const enemyOnTile = (coord: HexCoord): number =>
    enemyUnits.filter((e) => e.col === coord.col && e.row === coord.row).length;

  let target: UnitView | CityView | null = null;
  let targetCoord: HexCoord | null = null;

  // 1. Enemy air adjacent to one of our cities or units (fighters first).
  const airThreats = enemyUnits
    .filter(
      (e) =>
        isAirClass(UNIT_TYPES[e.type].unitClass) &&
        (ownCities.some((c) => hexDistance(c, e, view.topology) <= 1) ||
          ownUnits.some((o) => hexDistance(o, e, view.topology) <= 1)),
    )
    .sort(
      (a, b) =>
        Number(UNIT_TYPES[b.type].isFighter ?? false) - Number(UNIT_TYPES[a.type].isFighter ?? false) ||
        hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology) ||
        a.id - b.id,
    );
  if (airThreats[0]) {
    target = airThreats[0];
    targetCoord = { col: airThreats[0].col, row: airThreats[0].row };
  }

  // 2. Enemy stack/city at the war objective.
  if (!target && objective) {
    const objectiveUnits = enemyUnits.filter((e) => e.col === objective.col && e.row === objective.row);
    const objectiveCity = enemyCities.find((c) => c.col === objective.col && c.row === objective.row);
    if (objectiveUnits.length >= 2 || objectiveCity) {
      target = objectiveCity ?? objectiveUnits[0]!;
      targetCoord = objective;
    }
  }

  // 3. Nearest visible enemy unit/city within striking range that satisfies round-trip fuel safety.
  if (!target) {
    const candidates: Array<{ unit: UnitView | CityView; coord: HexCoord; dist: number }> = [];
    for (const e of enemyUnits) {
      const dist = hexDistance(unit, e, view.topology);
      if (dist <= maxTargetDist) candidates.push({ unit: e, coord: { col: e.col, row: e.row }, dist });
    }
    for (const c of enemyCities) {
      const dist = hexDistance(unit, c, view.topology);
      if (dist <= maxTargetDist) candidates.push({ unit: c, coord: { col: c.col, row: c.row }, dist });
    }
    candidates.sort((a, b) => a.dist - b.dist || a.coord.col - b.coord.col || a.coord.row - b.coord.row);
    const first = candidates[0];
    if (first) {
      target = first.unit;
      targetCoord = first.coord;
    }
  }

  const fallbackSafeAction = (): AirMission => {
    if (onBase) return { kind: "hold", target: null, path: [] };
    if (!isMissile && def.fuel > 0 && fuelLeft <= 2) {
      const ret = pathToward(view, unit, base.coord, 0);
      return { kind: "return", target: null, path: ret?.steps ?? [] };
    }
    return { kind: "hold", target: null, path: [] };
  };

  if (!target || !targetCoord) {
    return fallbackSafeAction();
  }

  const targetDist = hexDistance(unit, targetCoord, view.topology);
  if (targetDist > maxTargetDist) {
    return fallbackSafeAction();
  }

  // Path to an adjacent tile so the strike can follow the move, enforcing round-trip fuel safety.
  let path: HexCoord[] = [];
  if (targetDist === 1) {
    if (!canReturnSafelyAfterStrike(view, unit, { col: unit.col, row: unit.row }, ownCities, ownUnits)) {
      return fallbackSafeAction();
    }
  } else if (targetDist > 1) {
    const approaches = hexNeighbors(targetCoord, view.topology).sort(
      (a, b) =>
        hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology) || a.col - b.col || a.row - b.row,
    );
    let best: { steps: HexCoord[]; movesLeftAfter: number } | null = null;
    for (const adj of approaches) {
      const t = view.tiles[hexToIndex(adj, view.topology)];
      if (!t?.terrain || TERRAINS[t.terrain].isImpassable) continue;
      if (!canReturnSafelyAfterStrike(view, unit, adj, ownCities, ownUnits)) continue;
      const sliced = pathToward(view, unit, adj, 0.001);
      if (!sliced || sliced.steps.length === 0 || sliced.movesLeftAfter <= 0) continue;
      if (!best || sliced.steps.length < best.steps.length) best = sliced;
    }
    if (!best) return fallbackSafeAction();
    path = best.steps;
  }

  const isBomber = def.bombardRate > 0 && !isMissile;
  if (isBomber) {
    const isEnemyCity = enemyCities.some((c) => c.col === targetCoord!.col && c.row === targetCoord!.row);
    const kind: "attack" | "bombard" = enemyOnTile(targetCoord) >= 2 || isEnemyCity ? "bombard" : "attack";
    return { kind, target: targetCoord, path };
  }

  if (isMissile) {
    return { kind: "attack", target: targetCoord, path };
  }

  // Fighters prefer adjacent enemy air, else the best defender at favourable odds.
  const defender =
    selectViewBestDefender(view, targetCoord, unit, enemyUnits) ??
    enemyUnits.find((e) => e.col === targetCoord!.col && e.row === targetCoord!.row) ??
    null;
  if (defender && estimateViewCombatWinProb(view, unit, defender) < 0.45) {
    return fallbackSafeAction();
  }
  return { kind: "attack", target: targetCoord, path };
}
