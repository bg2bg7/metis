import {
  findHexPath,
  type CityView,
  type OrderDraft,
  type PlayerView,
  type TileView,
  type UnitView,
} from "@arete/engine";
import {
  hexDistance,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  TERRAINS,
  UNIT_TYPES,
  type HexCoord,
} from "@arete/shared";
import {
  estimateViewCombatWinProb,
  planNavalOperations,
  planSiegeBombardments,
  shouldHoldForSiegeSupport,
} from "./tactics";
import type { CityRole, UnitRole } from "./valuation";
import type { WarPlan } from "./war-planner";

export type UnitGroupKind = "garrison" | "defense_reserve" | "assault" | "naval_invasion" | "air_wing";
export type UnitGroupState = "forming" | "advancing" | "besieging" | "regrouping";

export interface UnitGroup {
  readonly id: number;
  readonly kind: UnitGroupKind;
  state: UnitGroupState;
  memberIds: number[];
  rallyCoord: HexCoord;
  objective: HexCoord;
  targetCityId: number | null;
  targetPlayerId: number | null;
}

export interface MilitaryRoleDeficit {
  readonly defender: number;
  readonly attacker: number;
  readonly siege: number;
  readonly raider: number;
  readonly transport: number;
  readonly naval_escort: number;
}

function pathLandToward(
  view: PlayerView,
  unit: UnitView,
  goal: HexCoord,
  enemyUnits: readonly UnitView[],
): HexCoord[] | null {
  const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
  const goalIdx = hexToIndex(goal, view.topology);
  const path = findHexPath(
    { col: unit.col, row: unit.row },
    goal,
    unit.type,
    view.topology,
    (idx) => {
      const t: TileView = view.tiles[idx]!;
      return {
        terrain: t.terrain,
        extras: t.extras,
        blocked: idx !== goalIdx && enemySet.has(idx),
      };
    },
    120,
  );
  if (!path || path.length === 0) return null;
  const maxSteps = Math.max(1, UNIT_TYPES[unit.type].moveRate);
  return path.slice(0, maxSteps);
}

/**
 * Manages persistent combined-arms `UnitGroup` task forces across turns (strictly fog-safe).
 */
export class UnitGroupManager {
  private nextGroupId = 1;
  private groups: UnitGroup[] = [];

  getGroups(): readonly UnitGroup[] {
    return this.groups;
  }

  /**
   * Computes how many units of each military role the empire currently lacks
   * relative to city garrisons, active war plan compositions, and naval needs.
   */
  computeMilitaryDeficit(
    ownCities: readonly CityView[],
    cityRoles: ReadonlyMap<number, CityRole>,
    ownUnits: readonly UnitView[],
    warPlan: WarPlan | null,
    hasRemoteTargets: boolean,
  ): MilitaryRoleDeficit {
    let desiredDefenders = 0;
    for (const c of ownCities) {
      const role = cityRoles.get(c.id) ?? "core";
      desiredDefenders += role === "frontier" ? 2 : 1;
    }

    const landMil = ownUnits.filter(
      (u) => isLandClass(UNIT_TYPES[u.type].unitClass) && !UNIT_TYPES[u.type].canFoundCity && !UNIT_TYPES[u.type].canWorkTiles,
    );
    const curDefenders = landMil.filter((u) => {
      const d = UNIT_TYPES[u.type];
      return d.defense >= d.attack && d.defense >= 1 && d.bombardRate === 0;
    }).length;
    const curSiege = landMil.filter((u) => UNIT_TYPES[u.type].bombardRate > 0).length;
    const curRaiders = landMil.filter((u) => UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].moveRate >= 2 && UNIT_TYPES[u.type].bombardRate === 0).length;
    const curAttackers = landMil.filter((u) => UNIT_TYPES[u.type].attack >= 2 && UNIT_TYPES[u.type].bombardRate === 0).length;

    const assaultSize = warPlan ? warPlan.targetAssaultSize : Math.max(2, Math.floor(ownCities.length * 0.6));
    const desiredSiege = warPlan ? Math.max(2, Math.round(assaultSize * 0.3)) : Math.max(1, Math.floor(ownCities.length * 0.4));
    const desiredAttackers = Math.max(2, Math.round(assaultSize * 0.55));
    const desiredRaiders = warPlan ? Math.max(1, Math.round(assaultSize * 0.25)) : 1;

    const seaUnits = ownUnits.filter((u) => isSeaClass(UNIT_TYPES[u.type].unitClass));
    const curTransports = seaUnits.filter((u) => UNIT_TYPES[u.type].cargoCapacity > 0).length;
    const curEscorts = seaUnits.filter((u) => UNIT_TYPES[u.type].cargoCapacity === 0 && UNIT_TYPES[u.type].attack >= 2).length;
    const desiredTransports = hasRemoteTargets
      ? warPlan?.requiresNaval
        ? 3
        : Math.min(2, Math.max(1, Math.floor(ownCities.length / 2)))
      : 0;
    const desiredEscorts = hasRemoteTargets ? Math.max(curTransports, warPlan?.requiresNaval ? 2 : 1) : 0;

    return {
      defender: Math.max(0, desiredDefenders - curDefenders),
      attacker: Math.max(0, desiredAttackers - curAttackers),
      siege: Math.max(0, desiredSiege - curSiege),
      raider: Math.max(0, desiredRaiders - curRaiders),
      transport: Math.max(0, desiredTransports - curTransports),
      naval_escort: Math.max(0, desiredEscorts - curEscorts),
    };
  }

  /**
   * Returns true if our primary assault group is rallied and ready to declare war.
   */
  isAssaultGroupReady(view: PlayerView, warPlan: WarPlan | null): boolean {
    if (!warPlan) return false;
    const assault = this.groups.find((g) => g.kind === "assault");
    if (!assault) return false;
    const unitMap = new Map(view.units.filter((u) => u.ownerId === view.self.id).map((u) => [u.id, u]));
    const readyMembers = assault.memberIds
      .map((id) => unitMap.get(id))
      .filter((u): u is UnitView => u !== undefined && hexDistance(u, warPlan.rallyCoord, view.topology) <= 4);
    return readyMembers.length >= Math.max(3, Math.ceil(warPlan.targetAssaultSize * 0.65));
  }

  /**
   * Reconciles groups with current live units and emits coordinated military `UnitOrder`s.
   * Returns the set of unit IDs that were issued orders (or held in garrison/group duty).
   */
  executeMilitaryGroups(
    draft: OrderDraft,
    view: PlayerView,
    landmasses: Int32Array,
    ownCities: readonly CityView[],
    cityRoles: ReadonlyMap<number, CityRole>,
    ownUnits: readonly UnitView[],
    enemyUnits: readonly UnitView[],
    enemyCities: readonly CityView[],
    warPlan: WarPlan | null,
    explorerIds: ReadonlySet<number>,
  ): Set<number> {
    const ordered = new Set<number>();
    const ownUnitMap = new Map(ownUnits.map((u) => [u.id, u]));

    // 1. Prune dead/missing units from existing groups
    for (const g of this.groups) {
      g.memberIds = g.memberIds.filter((id) => ownUnitMap.has(id) && !explorerIds.has(id));
    }
    this.groups = this.groups.filter((g) => g.memberIds.length > 0 || g.kind === "assault");

    // 2. Naval operations (transports, embarkation, escorts) handled first
    const navalOrdered = planNavalOperations(
      draft,
      view,
      landmasses,
      ownCities,
      ownUnits,
      enemyUnits,
      enemyCities,
    );
    for (const id of navalOrdered) ordered.add(id);

    // 3. Air wing operations
    this.orderAirUnits(draft, view, ownCities, ownUnits, enemyUnits, enemyCities, ordered);

    // 4. Garrison assignment: lock minimum defenders in each owned city
    const garrisonUnitIds = new Set<number>();
    for (const city of ownCities) {
      const role = cityRoles.get(city.id) ?? "core";
      const enemyNear = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 4);
      const minGarrison = role === "frontier" || enemyNear ? 2 : 1;

      const defendersHere = ownUnits
        .filter(
          (u) =>
            !ordered.has(u.id) &&
            !explorerIds.has(u.id) &&
            u.transportId === null &&
            u.col === city.col &&
            u.row === city.row &&
            isLandClass(UNIT_TYPES[u.type].unitClass) &&
            UNIT_TYPES[u.type].defense >= 1 &&
            UNIT_TYPES[u.type].bombardRate === 0 &&
            !UNIT_TYPES[u.type].canFoundCity &&
            !UNIT_TYPES[u.type].canWorkTiles,
        )
        // Prefer pure defenders (higher defense-to-attack ratio) for static garrison
        .sort(
          (a, b) =>
            UNIT_TYPES[b.type].defense - UNIT_TYPES[b.type].attack - (UNIT_TYPES[a.type].defense - UNIT_TYPES[a.type].attack) ||
            a.id - b.id,
        );

      for (let i = 0; i < Math.min(minGarrison, defendersHere.length); i++) {
        const gUnit = defendersHere[i]!;
        garrisonUnitIds.add(gUnit.id);
        ordered.add(gUnit.id);

        // Opportunistic sally only if a weak adjacent enemy is a very high-prob kill AND we have another defender
        const adjWeak =
          defendersHere.length >= 2
            ? enemyUnits.find(
                (e) => hexDistance(gUnit, e, view.topology) === 1 && estimateViewCombatWinProb(view, gUnit, e) >= 0.78,
              )
            : undefined;
        if (adjWeak && gUnit.movesLeft > 0) {
          draft.setUnitOrder({
            unitId: gUnit.id,
            action: { kind: "attack", target: { col: adjWeak.col, row: adjWeak.row } },
          });
        } else if (!gUnit.fortified && gUnit.movesLeft > 0) {
          draft.setUnitOrder({ unitId: gUnit.id, action: { kind: "fortify" } });
        }
      }
    }

    // 5. Combined-arms siege bombardments (adjacent enemies)
    const bombardedTiles = planSiegeBombardments(
      draft,
      view,
      ownUnits,
      enemyUnits,
      enemyCities,
      ordered,
    );

    // 6. Defense reserve: intercept enemies threatening our cities (within 4 hexes)
    const threatenedCities = ownCities.filter((c) =>
      enemyUnits.some((e) => hexDistance(c, e, view.topology) <= 4),
    );
    const mobileCombatUnits = ownUnits.filter(
      (u) =>
        !ordered.has(u.id) &&
        !garrisonUnitIds.has(u.id) &&
        !explorerIds.has(u.id) &&
        u.transportId === null &&
        !u.workerTask &&
        isLandClass(UNIT_TYPES[u.type].unitClass) &&
        UNIT_TYPES[u.type].attack > 0 &&
        !UNIT_TYPES[u.type].canFoundCity &&
        !UNIT_TYPES[u.type].canWorkTiles,
    );

    if (threatenedCities.length > 0) {
      for (const unit of mobileCombatUnits) {
        if (ordered.has(unit.id) || unit.movesLeft <= 0) continue;
        // Find nearest enemy threatening one of our cities
        let nearestThreat: UnitView | null = null;
        let bestDist = Infinity;
        for (const tc of threatenedCities) {
          for (const e of enemyUnits) {
            if (hexDistance(tc, e, view.topology) > 4) continue;
            const d = hexDistance(unit, e, view.topology);
            if (d <= 6 && d < bestDist) {
              bestDist = d;
              nearestThreat = e;
            }
          }
        }
        if (!nearestThreat) continue;

        if (bestDist === 1) {
          const uDef = UNIT_TYPES[unit.type];
          if (uDef.bombardRate > 0) {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "bombard", target: { col: nearestThreat.col, row: nearestThreat.row } },
            });
            ordered.add(unit.id);
            continue;
          }
          const prob = estimateViewCombatWinProb(view, unit, nearestThreat);
          if (prob >= 0.42 || nearestThreat.hp <= 4) {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "attack", target: { col: nearestThreat.col, row: nearestThreat.row } },
            });
            ordered.add(unit.id);
            continue;
          }
        }
        const path = pathLandToward(view, unit, { col: nearestThreat.col, row: nearestThreat.row }, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          ordered.add(unit.id);
        }
      }
    }

    // 7. Primary Assault Group (synchronized with WarPlan)
    let assault = this.groups.find((g) => g.kind === "assault");
    if (warPlan) {
      if (!assault) {
        assault = {
          id: this.nextGroupId++,
          kind: "assault",
          state: warPlan.phase === "active" ? "advancing" : "forming",
          memberIds: [],
          rallyCoord: warPlan.rallyCoord,
          objective: warPlan.primaryObjective.coord,
          targetCityId: warPlan.primaryObjective.targetCityId,
          targetPlayerId: warPlan.targetPlayerId,
        };
        this.groups.push(assault);
      } else {
        assault.rallyCoord = warPlan.rallyCoord;
        assault.objective = warPlan.primaryObjective.coord;
        assault.targetCityId = warPlan.primaryObjective.targetCityId;
        assault.targetPlayerId = warPlan.targetPlayerId;
      }

      // Recruit unassigned mobile combat units into the assault group
      const inAssault = new Set(assault.memberIds);
      for (const u of mobileCombatUnits) {
        if (ordered.has(u.id) || inAssault.has(u.id)) continue;
        // Skip units that belong to a different landmass than the objective if naval transport isn't needed
        assault.memberIds.push(u.id);
        inAssault.add(u.id);
      }

      // Transition assault group state
      const members = assault.memberIds
        .map((id) => ownUnitMap.get(id))
        .filter((u): u is UnitView => u !== undefined && !ordered.has(u.id) && u.transportId === null);

      const ralliedCount = members.filter(
        (u) => hexDistance(u, assault!.rallyCoord, view.topology) <= 4,
      ).length;
      const nearObjCount = members.filter(
        (u) => hexDistance(u, assault!.objective, view.topology) <= 2,
      ).length;

      if (warPlan.phase === "mobilize") {
        assault.state = "forming";
      } else if (nearObjCount >= 1) {
        assault.state = "besieging";
      } else if (ralliedCount >= Math.min(2, members.length) || members.length >= 2) {
        assault.state = "advancing";
      } else {
        assault.state = "forming";
      }

      this.orderAssaultGroup(
        draft,
        view,
        assault,
        members,
        ownCities,
        ownUnits,
        enemyUnits,
        bombardedTiles,
        ordered,
      );
    }

    // 8. Any remaining idle military units: reinforce under-garrisoned cities, escort exposed Settlers, or clear Barbarian Camps
    const knownCampCoords: HexCoord[] = [];
    for (const t of view.tiles) {
      if (t.extras?.includes("barb_camp")) {
        knownCampCoords.push({ col: t.col, row: t.row });
      }
    }
    const exposedSettlers = ownUnits.filter((s) => {
      if (!UNIT_TYPES[s.type].canFoundCity || s.transportId !== null) return false;
      const st = view.tiles[hexToIndex(s, view.topology)];
      if (st?.ownerId === view.self.id) return false;
      const hasEscort = ownUnits.some(
        (o) =>
          o.id !== s.id &&
          UNIT_TYPES[o.type].attack > 0 &&
          !UNIT_TYPES[o.type].canFoundCity &&
          hexDistance(o, s, view.topology) <= 1,
      );
      return !hasEscort;
    });
    const escortedSettlerIds = new Set<number>();

    for (const u of mobileCombatUnits) {
      if (ordered.has(u.id) || u.movesLeft <= 0) continue;

      // Check adjacent hostile first
      const adjEnemy = enemyUnits.find((e) => hexDistance(u, e, view.topology) === 1);
      if (adjEnemy) {
        const prob = estimateViewCombatWinProb(view, u, adjEnemy);
        if (prob >= 0.45 || adjEnemy.hp <= 4) {
          draft.setUnitOrder({
            unitId: u.id,
            action: { kind: "attack", target: { col: adjEnemy.col, row: adjEnemy.row } },
          });
          ordered.add(u.id);
          continue;
        }
      }

      // Reinforce an undefended city if one exists
      const undefended = ownCities.find(
        (c) =>
          !ownUnits.some(
            (o) =>
              o.col === c.col &&
              o.row === c.row &&
              UNIT_TYPES[o.type].defense >= 1 &&
              !UNIT_TYPES[o.type].canFoundCity,
          ),
      );
      if (undefended) {
        const path = pathLandToward(view, u, { col: undefended.col, row: undefended.row }, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: u.id, path });
          ordered.add(u.id);
          continue;
        }
      }

      // Escort an exposed Settler outside cultural borders
      const settlerToEscort = exposedSettlers.find(
        (s) => !escortedSettlerIds.has(s.id) && hexDistance(u, s, view.topology) <= 6,
      );
      if (settlerToEscort) {
        const path = pathLandToward(view, u, { col: settlerToEscort.col, row: settlerToEscort.row }, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: u.id, path });
          ordered.add(u.id);
          escortedSettlerIds.add(settlerToEscort.id);
          continue;
        }
      }

      // Hunt & clear nearby Barbarian Camps for gold bounty and border safety
      if (knownCampCoords.length > 0 && u.hp >= Math.ceil(UNIT_TYPES[u.type].hitpoints * 0.6)) {
        const uLm = landmasses[hexToIndex(u, view.topology)] ?? 0;
        let nearestCamp: HexCoord | null = null;
        let nearestCampDist = 11;
        for (const camp of knownCampCoords) {
          const cLm = landmasses[hexToIndex(camp, view.topology)] ?? 0;
          if (uLm > 0 && cLm > 0 && uLm !== cLm) continue;
          const d = hexDistance(u, camp, view.topology);
          if (d < nearestCampDist) {
            nearestCampDist = d;
            nearestCamp = camp;
          }
        }
        if (nearestCamp) {
          if (nearestCampDist === 1) {
            const campDef = enemyUnits.find((e) => e.col === nearestCamp!.col && e.row === nearestCamp!.row);
            if (!campDef) {
              draft.setUnitOrder({ unitId: u.id, path: [nearestCamp] });
              ordered.add(u.id);
              continue;
            }
            if (estimateViewCombatWinProb(view, u, campDef) >= 0.48) {
              draft.setUnitOrder({ unitId: u.id, action: { kind: "attack", target: nearestCamp } });
              ordered.add(u.id);
              continue;
            }
          } else {
            const path = pathLandToward(view, u, nearestCamp, enemyUnits);
            if (path && path.length > 0) {
              draft.setUnitOrder({ unitId: u.id, path });
              ordered.add(u.id);
              continue;
            }
          }
        }
      }

      // Attack nearest visible hostile unit/city on same landmass
      const uLm = landmasses[hexToIndex(u, view.topology)] ?? 0;
      const nearbyHostile = [...enemyCities, ...enemyUnits]
        .filter((h) => (landmasses[hexToIndex(h, view.topology)] ?? 0) === uLm && hexDistance(u, h, view.topology) <= 10)
        .sort((a, b) => hexDistance(u, a, view.topology) - hexDistance(u, b, view.topology))[0];
      if (nearbyHostile) {
        const path = pathLandToward(view, u, { col: nearbyHostile.col, row: nearbyHostile.row }, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: u.id, path });
          ordered.add(u.id);
          continue;
        }
      }
    }

    return ordered;
  }

  private orderAssaultGroup(
    draft: OrderDraft,
    view: PlayerView,
    group: UnitGroup,
    members: readonly UnitView[],
    ownCities: readonly CityView[],
    ownUnits: readonly UnitView[],
    enemyUnits: readonly UnitView[],
    bombardedTiles: ReadonlySet<number>,
    ordered: Set<number>,
  ): void {
    const dest = group.state === "forming" ? group.rallyCoord : group.objective;

    for (const unit of members) {
      if (ordered.has(unit.id) || unit.movesLeft <= 0) continue;
      const uDef = UNIT_TYPES[unit.type];

      // Retreat severely wounded units (< 40% HP) to nearest friendly city to heal
      if (unit.hp < uDef.hitpoints * 0.4 && ownCities.length > 0) {
        const nearestOwn = [...ownCities].sort(
          (a, b) => hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology),
        )[0]!;
        if (unit.col !== nearestOwn.col || unit.row !== nearestOwn.row) {
          const healPath = pathLandToward(view, unit, { col: nearestOwn.col, row: nearestOwn.row }, enemyUnits);
          if (healPath && healPath.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: healPath });
            ordered.add(unit.id);
            continue;
          }
        } else {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "fortify" } });
          ordered.add(unit.id);
          continue;
        }
      }

      // Engage adjacent hostiles during active war
      if (group.state !== "forming") {
        const adjEnemies = enemyUnits.filter((e) => hexDistance(unit, e, view.topology) === 1);
        if (adjEnemies.length > 0) {
          let bestEnemy: UnitView | null = null;
          let bestProb = -1;
          for (const e of adjEnemies) {
            const p = estimateViewCombatWinProb(view, unit, e);
            if (p > bestProb) {
              bestProb = p;
              bestEnemy = e;
            }
          }
          if (bestEnemy) {
            if (uDef.bombardRate > 0) {
              draft.setUnitOrder({
                unitId: unit.id,
                action: { kind: "bombard", target: { col: bestEnemy.col, row: bestEnemy.row } },
              });
              ordered.add(unit.id);
              continue;
            }
            if (shouldHoldForSiegeSupport(view, unit, bestEnemy, ownUnits, bombardedTiles)) {
              draft.setUnitOrder({ unitId: unit.id, action: { kind: unit.fortified ? "skip" : "fortify" } });
              ordered.add(unit.id);
              continue;
            }
            if (bestProb >= 0.38 || bestEnemy.hp <= 4) {
              draft.setUnitOrder({
                unitId: unit.id,
                action: { kind: "attack", target: { col: bestEnemy.col, row: bestEnemy.row } },
              });
              ordered.add(unit.id);
              continue;
            }
          }
        }
      }

      // Move toward rally point or war objective
      if (hexDistance(unit, dest, view.topology) > (group.state === "forming" ? 2 : 0)) {
        const path = pathLandToward(view, unit, dest, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          ordered.add(unit.id);
          continue;
        }
      }

      if (!unit.fortified) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "fortify" } });
        ordered.add(unit.id);
      }
    }
  }

  private orderAirUnits(
    draft: OrderDraft,
    view: PlayerView,
    ownCities: readonly CityView[],
    ownUnits: readonly UnitView[],
    enemyUnits: readonly UnitView[],
    enemyCities: readonly CityView[],
    ordered: Set<number>,
  ): void {
    const airUnits = ownUnits.filter(
      (u) => !ordered.has(u.id) && u.movesLeft > 0 && isAirClass(UNIT_TYPES[u.type].unitClass),
    );
    for (const unit of airUnits) {
      const def = UNIT_TYPES[unit.type];
      const fuelLeft = unit.fuelLeft ?? def.fuel;
      const onRefuel = ownCities.some((c) => c.col === unit.col && c.row === unit.row);

      // Return to nearest friendly city if low on fuel
      if (def.fuel > 0 && fuelLeft <= 1 && !onRefuel && ownCities.length > 0) {
        const nearestHome = [...ownCities].sort(
          (a, b) => hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology),
        )[0]!;
        const path = findHexPath(
          { col: unit.col, row: unit.row },
          { col: nearestHome.col, row: nearestHome.row },
          unit.type,
          view.topology,
          (idx) => {
            const t = view.tiles[idx]!;
            return { terrain: t.terrain, extras: t.extras, blocked: false };
          },
          40,
        );
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path: path.slice(0, def.moveRate) });
          ordered.add(unit.id);
          continue;
        }
      }

      // Strike adjacent hostile unit if win prob is decent
      const adjEnemy = enemyUnits.find(
        (e) => hexDistance(unit, e, view.topology) === 1 && estimateViewCombatWinProb(view, unit, e) >= 0.5,
      );
      if (adjEnemy && !def.isNuclear) {
        draft.setUnitOrder({
          unitId: unit.id,
          action: { kind: "attack", target: { col: adjEnemy.col, row: adjEnemy.row } },
        });
        ordered.add(unit.id);
        continue;
      }

      // Otherwise sortie toward enemy within safe fuel radius
      const maxRange = def.fuel > 0 ? Math.max(1, Math.floor((def.moveRate * fuelLeft) / 2)) : def.moveRate * 2;
      const target = [...enemyUnits, ...enemyCities]
        .filter((t) => hexDistance(unit, t, view.topology) <= maxRange)
        .sort((a, b) => hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology))[0];
      if (target && !def.isNuclear) {
        const path = findHexPath(
          { col: unit.col, row: unit.row },
          { col: target.col, row: target.row },
          unit.type,
          view.topology,
          (idx) => {
            const t = view.tiles[idx]!;
            return { terrain: t.terrain, extras: t.extras, blocked: false };
          },
          40,
        );
        if (path && path.length > 1) {
          draft.setUnitOrder({ unitId: unit.id, path: path.slice(0, Math.min(def.moveRate, path.length - 1)) });
          ordered.add(unit.id);
          continue;
        }
      }

      draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
      ordered.add(unit.id);
    }
  }
}

export function pickDeficitMilitaryRole(deficit: MilitaryRoleDeficit, role: CityRole): UnitRole | null {
  if (role === "naval_hub") {
    if (deficit.transport > 0) return "transport";
    if (deficit.naval_escort > 0) return "naval_escort";
  }
  if (deficit.defender > 0 && (role === "frontier" || role === "fringe")) return "defender";
  if (deficit.siege > 0 && role === "core") return "siege";
  if (deficit.attacker > 0) return "attacker";
  if (deficit.raider > 0) return "raider";
  if (deficit.defender > 0) return "defender";
  return null;
}
