import type { CityView, OrderDraft, PlayerView, UnitView } from "@metis/engine";
import {
  type GovernmentId,
  getUpgradeTarget,
  type HexCoord,
  hexDistance,
  hexToIndex,
  isAirClass,
  isLandClass,
  type NationId,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import { findAirBase } from "./air-ops";
import { orderAirWing, orderAssaultGroup } from "./assault-ops";
import { computeUnitCombatPower, HIGH_LEVERAGE_UPGRADE_RATIO } from "./economy";
import { buildEnemyZocSet, findMoveAndAttackApproach, pathLandToward, selectKeyTerrainOutposts } from "./land-tactics";
import { computeMilitaryDeficit, type MilitaryRoleDeficit } from "./military-deficit";
import {
  estimateViewCombatWinProb,
  planNavalOperations,
  planSiegeBombardments,
  selectViewBestDefender,
} from "./tactics";
import type { CityRole } from "./valuation";
import { findWarFront, type WarFront, type WarPlan } from "./war-planner";

export { computeMilitaryDeficit, type MilitaryRoleDeficit, pickDeficitMilitaryRole } from "./military-deficit";

export type UnitGroupKind = "garrison" | "defense_reserve" | "assault" | "air_wing";
export type UnitGroupState = "forming" | "advancing" | "besieging" | "regrouping";

const RETREAT_HP_PCT = 0.4;
const REGROUP_HP_PCT = 0.6;

export interface UnitGroup {
  readonly id: number;
  readonly kind: UnitGroupKind;
  state: UnitGroupState;
  memberIds: number[];
  rallyCoord: HexCoord;
  objective: HexCoord;
  targetCityId: number | null;
  targetPlayerId: number | null;
  targetAssaultSize: number;
  regroupCoord: HexCoord;
}

/**
 * Manages persistent combined-arms `UnitGroup` task forces across turns (strictly fog-safe).
 */
export class UnitGroupManager {
  private nextGroupId = 1;
  private groups: UnitGroup[] = [];
  private lastFortressTargets: HexCoord[] = [];

  getGroups(): readonly UnitGroup[] {
    return this.groups;
  }

  getFortressTargets(): readonly HexCoord[] {
    return this.lastFortressTargets;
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
    knownTechs: ReadonlySet<TechId>,
    government: GovernmentId = "despotism",
    nationId?: NationId,
  ): MilitaryRoleDeficit {
    return computeMilitaryDeficit(
      ownCities,
      cityRoles,
      ownUnits,
      warPlan,
      hasRemoteTargets,
      knownTechs,
      government,
      nationId,
    );
  }

  /**
   * Returns true when the assault group for `front` is rallied and ready to declare war.
   */
  isFrontReady(view: PlayerView, front: WarFront): boolean {
    const assault = this.groups.find((g) => g.kind === "assault" && g.targetPlayerId === front.targetPlayerId);
    if (!assault) return false;
    const unitMap = new Map(view.units.filter((u) => u.ownerId === view.self.id).map((u) => [u.id, u]));
    const readyMembers = assault.memberIds
      .map((id) => unitMap.get(id))
      .filter((u): u is UnitView => u !== undefined && hexDistance(u, front.rallyCoord, view.topology) <= 5);
    return readyMembers.length >= Math.max(3, Math.ceil(front.targetAssaultSize * 0.6));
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
    preOrderedUnits?: ReadonlySet<number>,
  ): Set<number> {
    const ordered = new Set<number>(preOrderedUnits);
    const knownTechs = new Set<TechId>(view.self.knownTechs);
    const ownUnitMap = new Map(ownUnits.map((u) => [u.id, u]));
    const enemyZocSet = buildEnemyZocSet(view, enemyUnits);
    const ownCitySet = new Set(ownCities.map((c) => hexToIndex(c, view.topology)));
    const ownUnitSet = new Set(ownUnits.filter((u) => u.transportId === null).map((u) => hexToIndex(u, view.topology)));
    const zocOpts = { avoidEnemyZoc: true, enemyZocSet, ownCitySet, ownUnitSet } as const;

    // 1. Prune dead/missing units from existing groups, then reconcile groups with WarPlan fronts
    for (const g of this.groups) {
      g.memberIds = g.memberIds.filter((id) => ownUnitMap.has(id) && !explorerIds.has(id));
    }
    this.syncGroups(view, warPlan, ownCities, ownUnits);
    this.groups = this.groups.filter(
      (g) => g.memberIds.length > 0 || g.kind === "assault" || g.kind === "defense_reserve" || g.kind === "air_wing",
    );

    // 2. Naval operations (transports, embarkation, escorts) handled first
    const navalOrdered = planNavalOperations(
      draft,
      view,
      landmasses,
      ownCities,
      ownUnits,
      enemyUnits,
      enemyCities,
      warPlan,
    );
    for (const id of navalOrdered) ordered.add(id);

    // 3. Air wing operations
    orderAirWing(draft, view, this.groups, ownCities, ownUnits, enemyUnits, enemyCities, ordered);

    // 4. Garrison assignment: lock minimum defenders in each owned city & track deficits
    const garrisonUnitIds = new Set<number>();
    const cityNeedsGarrison: Array<{ city: CityView; deficit: number; threatened: boolean; curDefenders: number }> = [];
    for (const city of ownCities) {
      const role = cityRoles.get(city.id) ?? "core";
      const enemyNear = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 5);
      const minGarrison = role === "frontier" || enemyNear ? 2 : 1;

      const defendersHere = ownUnits
        .filter(
          (u) =>
            (!ordered.has(u.id) || (preOrderedUnits?.has(u.id) ?? false)) &&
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
            UNIT_TYPES[b.type].defense -
              UNIT_TYPES[b.type].attack -
              (UNIT_TYPES[a.type].defense - UNIT_TYPES[a.type].attack) || a.id - b.id,
        );

      const locked = Math.min(minGarrison, defendersHere.length);
      for (let i = 0; i < locked; i++) {
        const gUnit = defendersHere[i]!;
        garrisonUnitIds.add(gUnit.id);
        ordered.add(gUnit.id);
        // Preserve pre-issued economy orders (e.g. unit upgrade or home-city rebalance)
        if (preOrderedUnits?.has(gUnit.id)) continue;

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

      if (locked < minGarrison) {
        cityNeedsGarrison.push({
          city,
          deficit: minGarrison - locked,
          threatened: enemyNear,
          curDefenders: locked,
        });
      }
    }

    // 5. Combined-arms siege bombardments (adjacent enemies)
    const bombardedTiles = planSiegeBombardments(draft, view, ownUnits, enemyUnits, enemyCities, ordered);

    const mobileCombatUnits = ownUnits.filter(
      (u) =>
        !ordered.has(u.id) &&
        !garrisonUnitIds.has(u.id) &&
        !explorerIds.has(u.id) &&
        u.transportId === null &&
        !u.workerTask &&
        isLandClass(UNIT_TYPES[u.type].unitClass) &&
        (UNIT_TYPES[u.type].attack > 0 || UNIT_TYPES[u.type].defense >= 1) &&
        !UNIT_TYPES[u.type].canFoundCity &&
        !UNIT_TYPES[u.type].canWorkTiles,
    );

    // 5b. Urgent Garrison Reinforcement (BEFORE Assault Group):
    //     Pull nearest available defenders to undefended or threatened under-garrisoned cities first.
    if (cityNeedsGarrison.length > 0) {
      cityNeedsGarrison.sort(
        (a, b) =>
          (a.curDefenders === 0 ? 0 : 1) - (b.curDefenders === 0 ? 0 : 1) ||
          (b.threatened ? 1 : 0) - (a.threatened ? 1 : 0) ||
          a.city.id - b.city.id,
      );
      for (const need of cityNeedsGarrison) {
        const cLm = landmasses[hexToIndex(need.city, view.topology)] ?? 0;
        let rem = need.deficit;
        while (rem > 0) {
          let bestUnit: UnitView | null = null;
          let bestScore = Infinity;
          for (const u of mobileCombatUnits) {
            if (ordered.has(u.id) || u.movesLeft <= 0) continue;
            const uDef = UNIT_TYPES[u.type];
            if (uDef.bombardRate > 0) continue;
            const uLm = landmasses[hexToIndex(u, view.topology)] ?? 0;
            if (cLm > 0 && uLm > 0 && cLm !== uLm) continue;
            const d = hexDistance(u, need.city, view.topology);
            const maxRecallDist = need.curDefenders === 0 || need.threatened ? 10 : 6;
            if (d > maxRecallDist) continue;
            // Prefer closer units and pure defenders
            const score = d - (uDef.defense - uDef.attack) * 0.6;
            if (score < bestScore) {
              bestScore = score;
              bestUnit = u;
            }
          }
          if (!bestUnit) break;
          const path = pathLandToward(view, bestUnit, { col: need.city.col, row: need.city.row }, enemyUnits, zocOpts);
          if (path && path.length > 0) {
            draft.setUnitOrder({ unitId: bestUnit.id, path });
            ordered.add(bestUnit.id);
            rem--;
          } else {
            break;
          }
        }
      }
    }

    // 6. Homeland Defense Reserve: intercept enemies threatening cities (within 5 hexes) or civilians (within 3 hexes)
    const threatenedCities = ownCities.filter((c) => enemyUnits.some((e) => hexDistance(c, e, view.topology) <= 5));
    const threatenedCivilians = ownUnits.filter(
      (u) =>
        (UNIT_TYPES[u.type].canFoundCity || UNIT_TYPES[u.type].canWorkTiles) &&
        u.transportId === null &&
        enemyUnits.some((e) => hexDistance(u, e, view.topology) <= 3),
    );

    if (threatenedCities.length > 0 || threatenedCivilians.length > 0) {
      for (const unit of mobileCombatUnits) {
        if (ordered.has(unit.id) || unit.movesLeft <= 0) continue;
        const uDef = UNIT_TYPES[unit.type];

        // Retreat severely wounded field units to nearest friendly city to heal
        if (unit.hp < uDef.hitpoints * RETREAT_HP_PCT && ownCities.length > 0) {
          const nearestOwn = [...ownCities].sort(
            (a, b) => hexDistance(unit, a, view.topology) - hexDistance(unit, b, view.topology),
          )[0]!;
          if (unit.col !== nearestOwn.col || unit.row !== nearestOwn.row) {
            const healPath = pathLandToward(
              view,
              unit,
              { col: nearestOwn.col, row: nearestOwn.row },
              enemyUnits,
              zocOpts,
            );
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

        // Find nearest enemy threatening one of our cities or civilians
        let nearestThreat: UnitView | null = null;
        let bestDist = Infinity;
        for (const tc of threatenedCities) {
          for (const e of enemyUnits) {
            if (hexDistance(tc, e, view.topology) > 5) continue;
            const d = hexDistance(unit, e, view.topology);
            if (d <= 7 && d < bestDist) {
              bestDist = d;
              nearestThreat = e;
            }
          }
        }
        if (!nearestThreat) {
          for (const civ of threatenedCivilians) {
            for (const e of enemyUnits) {
              if (hexDistance(civ, e, view.topology) > 3) continue;
              const d = hexDistance(unit, e, view.topology);
              if (d <= 5 && d < bestDist) {
                bestDist = d;
                nearestThreat = e;
              }
            }
          }
        }
        if (!nearestThreat) continue;

        const bestThreatDef = selectViewBestDefender(view, nearestThreat, unit, enemyUnits) ?? nearestThreat;
        if (bestDist === 1) {
          if (uDef.bombardRate > 0) {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "bombard", target: { col: nearestThreat.col, row: nearestThreat.row } },
            });
            ordered.add(unit.id);
            continue;
          }
          const prob = estimateViewCombatWinProb(view, unit, bestThreatDef);
          if (prob >= 0.48 || bestThreatDef.hp <= 4) {
            draft.setUnitOrder({
              unitId: unit.id,
              action: { kind: "attack", target: { col: nearestThreat.col, row: nearestThreat.row } },
            });
            ordered.add(unit.id);
            continue;
          }
          // Bad attack odds: hold defensive ground & fortify to force the attacker into +50% defense bonus
          draft.setUnitOrder({ unitId: unit.id, action: { kind: unit.fortified ? "skip" : "fortify" } });
          ordered.add(unit.id);
          continue;
        }
        // Try same-turn Move + Attack when threat is reachable with remaining moves and favorable odds
        if (uDef.bombardRate === 0) {
          const prob = estimateViewCombatWinProb(view, unit, bestThreatDef);
          if (prob >= 0.5 || bestThreatDef.hp <= 4) {
            const approach = findMoveAndAttackApproach(view, unit, nearestThreat, enemyUnits, zocOpts);
            if (approach && approach.length > 0) {
              draft.setUnitOrder({
                unitId: unit.id,
                path: approach,
                action: { kind: "attack", target: { col: nearestThreat.col, row: nearestThreat.row } },
              });
              ordered.add(unit.id);
              continue;
            }
          }
        }
        const path = pathLandToward(
          view,
          unit,
          { col: nearestThreat.col, row: nearestThreat.row },
          enemyUnits,
          zocOpts,
        );
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          ordered.add(unit.id);
        }
      }
    }

    // 7. One task force per WarFront: deterministic assignment + regroup/retreat state
    this.assignFrontMembers(view, landmasses, warPlan, mobileCombatUnits, ordered);
    const frontGroups = this.groups
      .filter((g) => g.kind === "assault" || g.kind === "defense_reserve")
      .sort(
        (a, b) =>
          (a.kind === b.kind ? 0 : a.kind === "defense_reserve" ? -1 : 1) ||
          (a.targetPlayerId ?? 0) - (b.targetPlayerId ?? 0) ||
          a.id - b.id,
      );
    for (const group of frontGroups) {
      const front =
        group.targetPlayerId === null || !warPlan
          ? null
          : findWarFront(warPlan, group.targetPlayerId, group.kind === "assault" ? "offensive" : "defensive");
      if (!front) continue;
      const members = group.memberIds
        .map((id) => ownUnitMap.get(id))
        .filter((u): u is UnitView => u !== undefined && !ordered.has(u.id) && u.transportId === null);
      group.state = this.nextGroupState(view, group, members, front);
      orderAssaultGroup(
        draft,
        view,
        group,
        members,
        ownCities,
        ownUnits,
        enemyUnits,
        enemyCities,
        bombardedTiles,
        ordered,
        zocOpts,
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

    const outposts = selectKeyTerrainOutposts(view, landmasses, ownCities, cityRoles, enemyCities, warPlan);
    this.lastFortressTargets = outposts
      .filter((op) => {
        const t = view.tiles[hexToIndex(op.coord, view.topology)];
        return (
          t?.terrain !== null &&
          t?.terrain !== undefined &&
          !t.extras?.includes("fortress") &&
          !t.extras?.includes("river")
        );
      })
      .slice(0, 2)
      .map((op) => op.coord);

    for (const u of mobileCombatUnits) {
      if (ordered.has(u.id) || u.movesLeft <= 0) continue;
      const uDef = UNIT_TYPES[u.type];

      // Retreat severely wounded units to nearest friendly city to heal
      if (u.hp < uDef.hitpoints * RETREAT_HP_PCT && ownCities.length > 0) {
        const nearestOwn = [...ownCities].sort(
          (a, b) => hexDistance(u, a, view.topology) - hexDistance(u, b, view.topology),
        )[0]!;
        if (u.col !== nearestOwn.col || u.row !== nearestOwn.row) {
          const healPath = pathLandToward(view, u, { col: nearestOwn.col, row: nearestOwn.row }, enemyUnits, zocOpts);
          if (healPath && healPath.length > 0) {
            draft.setUnitOrder({ unitId: u.id, path: healPath });
            ordered.add(u.id);
            continue;
          }
        } else {
          draft.setUnitOrder({ unitId: u.id, action: { kind: u.fortified ? "skip" : "fortify" } });
          ordered.add(u.id);
          continue;
        }
      }

      // Recall high-leverage obsolete field/outpost units to the nearest friendly city to upgrade
      const upgTarget = getUpgradeTarget(u.type, knownTechs);
      if (
        upgTarget &&
        ownCities.length > 0 &&
        !ownCitySet.has(hexToIndex(u, view.topology)) &&
        computeUnitCombatPower(upgTarget) / Math.max(1, computeUnitCombatPower(u.type)) >=
          HIGH_LEVERAGE_UPGRADE_RATIO &&
        !enemyUnits.some((e) => hexDistance(u, e, view.topology) <= 2)
      ) {
        const uLmHere = landmasses[hexToIndex(u, view.topology)] ?? 0;
        const sameLand = ownCities.filter(
          (c) => uLmHere === 0 || (landmasses[hexToIndex(c, view.topology)] ?? 0) === uLmHere,
        );
        const targetCity = (sameLand.length > 0 ? sameLand : ownCities)
          .slice()
          .sort((a, b) => hexDistance(u, a, view.topology) - hexDistance(u, b, view.topology) || a.id - b.id)[0]!;
        const recallPath = pathLandToward(view, u, { col: targetCity.col, row: targetCity.row }, enemyUnits, zocOpts);
        if (recallPath && recallPath.length > 0) {
          draft.setUnitOrder({ unitId: u.id, path: recallPath });
          ordered.add(u.id);
          continue;
        }
      }

      // Check adjacent hostile first (stack-safe: evaluate against tile's best defender)
      const adjEnemyRaw = enemyUnits.find((e) => hexDistance(u, e, view.topology) === 1);
      const adjEnemy = adjEnemyRaw
        ? (selectViewBestDefender(view, adjEnemyRaw, u, enemyUnits) ?? adjEnemyRaw)
        : undefined;
      if (adjEnemy) {
        if (uDef.bombardRate > 0) {
          draft.setUnitOrder({
            unitId: u.id,
            action: { kind: "bombard", target: { col: adjEnemy.col, row: adjEnemy.row } },
          });
          ordered.add(u.id);
          continue;
        }
        const prob = estimateViewCombatWinProb(view, u, adjEnemy);
        if (prob >= 0.48 || adjEnemy.hp <= 4) {
          draft.setUnitOrder({
            unitId: u.id,
            action: { kind: "attack", target: { col: adjEnemy.col, row: adjEnemy.row } },
          });
          ordered.add(u.id);
          continue;
        }
        // Hold defensive ground instead of suiciding at bad odds
        draft.setUnitOrder({ unitId: u.id, action: { kind: u.fortified ? "skip" : "fortify" } });
        ordered.add(u.id);
        continue;
      }

      // Reinforce an undefended city if one exists
      const undefended = ownCities.find(
        (c) =>
          !ownUnits.some(
            (o) =>
              o.col === c.col && o.row === c.row && UNIT_TYPES[o.type].defense >= 1 && !UNIT_TYPES[o.type].canFoundCity,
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

      // Attack nearest visible hostile unit/city on same landmass (only at reasonable odds / healthy HP)
      const uLm = landmasses[hexToIndex(u, view.topology)] ?? 0;
      const nearbyHostile = [...enemyCities, ...enemyUnits]
        .filter((h) => (landmasses[hexToIndex(h, view.topology)] ?? 0) === uLm && hexDistance(u, h, view.topology) <= 8)
        .sort((a, b) => hexDistance(u, a, view.topology) - hexDistance(u, b, view.topology))[0];
      if (nearbyHostile) {
        const path = pathLandToward(view, u, { col: nearbyHostile.col, row: nearbyHostile.row }, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: u.id, path });
          ordered.add(u.id);
          continue;
        }
      }

      // Key Terrain ZoC Outpost / Chokepoint Control:
      // Station idle defensive/reserve units on high-defense frontier tiles & chokepoints
      // to project ZoC instead of stacking all reserves inside cities.
      if (outposts.length > 0 && uDef.bombardRate === 0) {
        const assignedOutpost = outposts.find((op) => {
          if (uLm > 0 && op.landmass > 0 && op.landmass !== uLm) return false;
          if (hexDistance(u, op.coord, view.topology) > 8) return false;
          const defendersOnOp = ownUnits.filter(
            (o) =>
              o.col === op.coord.col &&
              o.row === op.coord.row &&
              !UNIT_TYPES[o.type].canFoundCity &&
              !UNIT_TYPES[o.type].canWorkTiles &&
              UNIT_TYPES[o.type].defense >= 1,
          ).length;
          return defendersOnOp < 1;
        });
        if (assignedOutpost) {
          if (u.col === assignedOutpost.coord.col && u.row === assignedOutpost.coord.row) {
            draft.setUnitOrder({ unitId: u.id, action: { kind: u.fortified ? "skip" : "fortify" } });
            ordered.add(u.id);
            continue;
          }
          const path = pathLandToward(view, u, assignedOutpost.coord, enemyUnits, zocOpts);
          if (path && path.length > 0) {
            draft.setUnitOrder({ unitId: u.id, path });
            ordered.add(u.id);
            continue;
          }
        }
      }

      // Homeland Defense Reserve staging: move remaining idle combat units to the most exposed / frontier city and fortify
      if (ownCities.length > 0) {
        const sameLandCities = ownCities.filter(
          (c) => uLm === 0 || (landmasses[hexToIndex(c, view.topology)] ?? 0) === uLm,
        );
        const stageCity = (sameLandCities.length > 0 ? sameLandCities : ownCities).slice().sort((a, b) => {
          const aFront = cityRoles.get(a.id) === "frontier" ? 0 : 1;
          const bFront = cityRoles.get(b.id) === "frontier" ? 0 : 1;
          if (aFront !== bFront) return aFront - bFront;
          return hexDistance(u, a, view.topology) - hexDistance(u, b, view.topology) || a.id - b.id;
        })[0]!;
        if (u.col !== stageCity.col || u.row !== stageCity.row) {
          const path = pathLandToward(view, u, { col: stageCity.col, row: stageCity.row }, enemyUnits, zocOpts);
          if (path && path.length > 0) {
            draft.setUnitOrder({ unitId: u.id, path });
            ordered.add(u.id);
            continue;
          }
        }
        draft.setUnitOrder({ unitId: u.id, action: { kind: u.fortified ? "skip" : "fortify" } });
        ordered.add(u.id);
      }
    }

    return ordered;
  }

  /**
   * Reconciles assault/defense_reserve groups with `WarPlan.fronts`: creates missing groups,
   * refreshes their objectives, anchors `regroupCoord` on the nearest own city, and deletes
   * groups whose `(kind, targetPlayerId)` no longer has a front.
   */
  private syncGroups(
    view: PlayerView,
    warPlan: WarPlan | null,
    ownCities: readonly CityView[],
    ownUnits: readonly UnitView[],
  ): void {
    const fronts = warPlan?.fronts ?? [];
    const wanted = new Set(
      fronts.map((f) => `${f.role === "offensive" ? "assault" : "defense_reserve"}:${f.targetPlayerId}`),
    );
    this.groups = this.groups.filter(
      (g) => (g.kind !== "assault" && g.kind !== "defense_reserve") || wanted.has(`${g.kind}:${g.targetPlayerId}`),
    );
    for (const front of fronts) {
      const kind: UnitGroupKind = front.role === "offensive" ? "assault" : "defense_reserve";
      let group = this.groups.find((g) => g.kind === kind && g.targetPlayerId === front.targetPlayerId);
      if (!group) {
        group = {
          id: this.nextGroupId++,
          kind,
          state: front.phase === "mobilize" ? "forming" : "advancing",
          memberIds: [],
          rallyCoord: front.rallyCoord,
          objective: front.objective.coord,
          targetCityId: front.objective.targetCityId,
          targetPlayerId: front.targetPlayerId,
          targetAssaultSize: front.targetAssaultSize,
          regroupCoord: front.rallyCoord,
        };
        this.groups.push(group);
      } else {
        group.rallyCoord = front.rallyCoord;
        group.objective = front.objective.coord;
        group.targetCityId = front.objective.targetCityId;
        group.targetAssaultSize = front.targetAssaultSize;
      }
      let nearest: CityView | null = null;
      let bestDist = Infinity;
      for (const c of [...ownCities].sort((a, b) => a.id - b.id)) {
        const d = hexDistance(c, front.objective.coord, view.topology);
        if (d < bestDist) {
          bestDist = d;
          nearest = c;
        }
      }
      group.regroupCoord = nearest ? { col: nearest.col, row: nearest.row } : front.rallyCoord;
    }

    // One air wing when an active front exists; otherwise aircraft return/hold at their bases.
    const airUnits = ownUnits.filter((u) => isAirClass(UNIT_TYPES[u.type].unitClass));
    const activeFronts = fronts.filter((f) => f.phase === "active");
    const wingFront = activeFronts.find((f) => f.role === "offensive") ?? activeFronts[0];
    if (airUnits.length === 0 || !wingFront) {
      this.groups = this.groups.filter((g) => g.kind !== "air_wing");
      return;
    }
    const wingObjective = wingFront.objective.coord;
    const base = findAirBase(view, airUnits[0]!, ownCities, ownUnits, wingObjective);
    const rally = base ? base.coord : { col: airUnits[0]!.col, row: airUnits[0]!.row };
    let wing = this.groups.find((g) => g.kind === "air_wing");
    if (!wing) {
      wing = {
        id: this.nextGroupId++,
        kind: "air_wing",
        state: "advancing",
        memberIds: [],
        rallyCoord: rally,
        objective: wingObjective,
        targetCityId: wingFront.objective.targetCityId,
        targetPlayerId: wingFront.targetPlayerId,
        targetAssaultSize: airUnits.length,
        regroupCoord: rally,
      };
      this.groups.push(wing);
    }
    wing.memberIds = airUnits.map((u) => u.id);
    wing.rallyCoord = rally;
    wing.regroupCoord = rally;
    wing.objective = wingObjective;
    wing.targetCityId = wingFront.objective.targetCityId;
    wing.targetPlayerId = wingFront.targetPlayerId;
    wing.targetAssaultSize = wing.memberIds.length;
  }

  /**
   * Deterministically rebuilds front group membership each turn. Units join the nearest group
   * with spare capacity on their own landmass (unless the front is amphibious).
   */
  private assignFrontMembers(
    view: PlayerView,
    landmasses: Int32Array,
    warPlan: WarPlan | null,
    mobileCombatUnits: readonly UnitView[],
    ordered: ReadonlySet<number>,
  ): void {
    const groups = this.groups
      .filter((g) => g.kind === "assault" || g.kind === "defense_reserve")
      .sort(
        (a, b) =>
          (a.kind === b.kind ? 0 : a.kind === "defense_reserve" ? -1 : 1) ||
          (a.targetPlayerId ?? 0) - (b.targetPlayerId ?? 0) ||
          a.id - b.id,
      );
    for (const g of groups) g.memberIds = [];
    if (!warPlan) return;

    for (const unit of [...mobileCombatUnits].sort((a, b) => a.id - b.id)) {
      if (ordered.has(unit.id)) continue;
      const uLm = landmasses[hexToIndex(unit, view.topology)] ?? 0;
      let best: UnitGroup | null = null;
      let bestDist = Infinity;
      for (const g of groups) {
        if (g.targetPlayerId === null) continue;
        if (g.memberIds.length >= g.targetAssaultSize) continue;
        const front = findWarFront(warPlan, g.targetPlayerId, g.kind === "assault" ? "offensive" : "defensive");
        if (!front) continue;
        if (!front.requiresNaval && uLm > 0) {
          const gLm = landmasses[hexToIndex(g.rallyCoord, view.topology)] ?? 0;
          if (gLm > 0 && gLm !== uLm) continue;
        }
        const d = hexDistance(unit, g.rallyCoord, view.topology);
        if (!Number.isFinite(d)) continue;
        if (d < bestDist) {
          bestDist = d;
          best = g;
        }
      }
      if (best) best.memberIds.push(unit.id);
    }
  }

  /** Regroup/retreat state machine for a front group. */
  private nextGroupState(
    view: PlayerView,
    group: UnitGroup,
    members: readonly UnitView[],
    front: WarFront,
  ): UnitGroupState {
    const target = Math.max(1, group.targetAssaultSize);
    let hpSum = 0;
    for (const u of members) {
      hpSum += u.hp / Math.max(1, UNIT_TYPES[u.type].hitpoints);
    }
    const avgHp = members.length > 0 ? hpSum / members.length : 0;

    if (group.state === "regrouping") {
      const gathered = members.every((u) => hexDistance(u, group.regroupCoord, view.topology) <= 4);
      if (members.length >= Math.ceil(target * 0.6) && avgHp >= REGROUP_HP_PCT && gathered) {
        return front.phase === "mobilize" ? "forming" : "advancing";
      }
      return "regrouping";
    }

    if (members.length < Math.max(2, Math.ceil(target * 0.4)) || avgHp < RETREAT_HP_PCT) {
      return "regrouping";
    }
    if (front.phase === "mobilize") return "forming";
    if (members.some((u) => hexDistance(u, group.objective, view.topology) <= 2)) return "besieging";
    return "advancing";
  }
}
