import type { CityView, OrderDraft, PlayerView, UnitView } from "@metis/engine";
import {
  GOVERNMENTS,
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
import { orderAirWing, orderAssaultGroup, tryOrderUnitPillage } from "./assault-ops";
import { computeUnitCombatPower, HIGH_LEVERAGE_UPGRADE_RATIO } from "./economy";
import {
  buildEnemyZocSet,
  findMoveAndAttackApproach,
  findNearestHealCoord,
  getVeteranRetreatHpPct,
  pathLandToward,
  pickCityScreenCoord,
  selectKeyTerrainOutposts,
} from "./land-tactics";
import { computeCityMinGarrison, computeMilitaryDeficit, type MilitaryRoleDeficit } from "./military-deficit";
import {
  estimateViewCombatWinProb,
  planNavalOperations,
  planSiegeBombardments,
  selectViewBestDefender,
} from "./tactics";
import type { CityRole } from "./valuation";
import { type CityIntelEntry, estimateUnitPower, findWarFront, type WarFront, type WarPlan } from "./war-planner";

export { computeMilitaryDeficit, type MilitaryRoleDeficit, pickDeficitMilitaryRole } from "./military-deficit";

export type UnitGroupKind = "garrison" | "defense_reserve" | "assault" | "air_wing";
export type UnitGroupState = "forming" | "advancing" | "besieging" | "regrouping";

const RETREAT_HP_PCT = 0.3;
const REGROUP_HP_PCT = 0.55;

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
      .filter((u): u is UnitView => u !== undefined && hexDistance(u, front.rallyCoord, view.topology) <= 6);
    const minStrikeForce = Math.min(6, Math.max(3, Math.ceil(front.targetAssaultSize * 0.5)));
    return readyMembers.length >= minStrikeForce;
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
    openSitesAvailable = true,
    cityIntel?: ReadonlyMap<number, CityIntelEntry>,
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

    // 4. Garrison assignment: lock minimum defenders (including Martial Law MP) & rotate wounded units inside to heal
    const govDef = GOVERNMENTS[view.self.government];
    const garrisonUnitIds = new Set<number>();
    const cityNeedsGarrison: Array<{ city: CityView; deficit: number; threatened: boolean; curDefenders: number }> = [];
    for (const city of ownCities) {
      const role = cityRoles.get(city.id) ?? "core";
      const enemyNear = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 5);
      const minGarrison = computeCityMinGarrison(city, role, govDef, enemyNear);

      const rawDefendersHere = ownUnits.filter(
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
      );
      // When surplus defenders are present, lock damaged units in the city to heal so healthy units rotate out!
      const hasSurplus = rawDefendersHere.length > minGarrison;
      const defendersHere = rawDefendersHere.sort((a, b) => {
        if (hasSurplus) {
          const aDamaged = a.hp < UNIT_TYPES[a.type].hitpoints * 0.65 ? 0 : 1;
          const bDamaged = b.hp < UNIT_TYPES[b.type].hitpoints * 0.65 ? 0 : 1;
          if (aDamaged !== bDamaged) return aDamaged - bDamaged;
        }
        return (
          UNIT_TYPES[b.type].defense -
            UNIT_TYPES[b.type].attack -
            (UNIT_TYPES[a.type].defense - UNIT_TYPES[a.type].attack) ||
          b.veteranLevel - a.veteranLevel ||
          a.id - b.id
        );
      });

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

    // Track units already committed to an active offensive city assault so non-critical recalls,
    // settler escorts, and routine homeland defense do not abort an ongoing siege.
    const committedAssaultIds = new Set<number>();
    for (const g of this.groups) {
      if (g.kind === "assault" && (g.state === "advancing" || g.state === "besieging")) {
        for (const id of g.memberIds) committedAssaultIds.add(id);
      }
    }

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
        const isCriticalEmergency =
          need.curDefenders === 0 && enemyUnits.some((e) => hexDistance(need.city, e, view.topology) <= 3);
        const cLm = landmasses[hexToIndex(need.city, view.topology)] ?? 0;
        let rem = need.deficit;
        while (rem > 0) {
          let bestUnit: UnitView | null = null;
          let bestScore = Infinity;
          for (const u of mobileCombatUnits) {
            if (ordered.has(u.id) || u.movesLeft <= 0) continue;
            if (committedAssaultIds.has(u.id) && !isCriticalEmergency) continue;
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

    // 5c. Settler Escort Pairing: reserve same-hex escorts for lockstep movement in civilians.ts,
    //     and dispatch nearby available defenders to link up with unescorted Settlers (only when sites exist).
    const escortReservedIds = new Set<number>();
    if (ownCities.length > 0 && openSitesAvailable) {
      const activeSettlers = ownUnits.filter((u) => UNIT_TYPES[u.type].canFoundCity && u.transportId === null);
      for (const settler of activeSettlers) {
        const sLm = landmasses[hexToIndex(settler, view.topology)] ?? 0;
        let bestEscort: UnitView | null = null;
        let bestScore = Infinity;
        for (const u of mobileCombatUnits) {
          if (ordered.has(u.id) || escortReservedIds.has(u.id) || committedAssaultIds.has(u.id) || u.movesLeft <= 0) {
            continue;
          }
          const uDef = UNIT_TYPES[u.type];
          if (uDef.bombardRate > 0 || uDef.defense < 1) continue;
          const uLm = landmasses[hexToIndex(u, view.topology)] ?? 0;
          if (sLm > 0 && uLm > 0 && sLm !== uLm) continue;
          const d = hexDistance(u, settler, view.topology);
          if (d > 12) continue;
          // Prefer already-paired units, no-upkeep Phalanxes, and pure defenders
          const score = d * 2.5 - (u.homeCityId === null ? 1.5 : 0) - (uDef.defense - uDef.attack) * 0.6;
          if (score < bestScore) {
            bestScore = score;
            bestEscort = u;
          }
        }
        if (!bestEscort) continue;
        if (bestEscort.col === settler.col && bestEscort.row === settler.row) {
          // Leave un-ordered so civilians.ts moves Settler + Escort in lockstep on the same turn
          escortReservedIds.add(bestEscort.id);
        } else {
          const linkPath = pathLandToward(
            view,
            bestEscort,
            { col: settler.col, row: settler.row },
            enemyUnits,
            zocOpts,
          );
          if (linkPath && linkPath.length > 0) {
            draft.setUnitOrder({ unitId: bestEscort.id, path: linkPath });
            ordered.add(bestEscort.id);
          }
        }
      }
    }

    const fieldCombatUnits = mobileCombatUnits.filter((u) => !escortReservedIds.has(u.id));

    // 6. Homeland Defense Reserve: intercept enemies threatening cities (within 5 hexes) or civilians (within 3 hexes),
    //    screen approaches with ZoC on defensive terrain, and rotate damaged units to cities/fortresses to heal.
    const threatenedCities = ownCities.filter((c) => enemyUnits.some((e) => hexDistance(c, e, view.topology) <= 5));
    const threatenedCivilians = ownUnits.filter(
      (u) =>
        (UNIT_TYPES[u.type].canFoundCity || UNIT_TYPES[u.type].canWorkTiles) &&
        u.transportId === null &&
        enemyUnits.some((e) => hexDistance(u, e, view.topology) <= 3),
    );
    const claimedScreenIdx = new Set<number>();

    if (threatenedCities.length > 0 || threatenedCivilians.length > 0) {
      for (const unit of fieldCombatUnits) {
        if (ordered.has(unit.id) || committedAssaultIds.has(unit.id) || unit.movesLeft <= 0) continue;
        const uDef = UNIT_TYPES[unit.type];

        // Veteran-aware damaged-unit rotation to nearest friendly city or fortress to heal
        const retreatPct = getVeteranRetreatHpPct(unit.veteranLevel);
        if (unit.hp < uDef.hitpoints * retreatPct && ownCities.length > 0) {
          const healCoord = findNearestHealCoord(view, unit, ownCities, landmasses);
          if (healCoord) {
            if (unit.col !== healCoord.col || unit.row !== healCoord.row) {
              const healPath = pathLandToward(view, unit, healCoord, enemyUnits, zocOpts);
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
        }

        // Find nearest enemy threatening one of our cities or civilians
        let nearestThreat: UnitView | null = null;
        let threatenedCityForThreat: CityView | null = null;
        let bestDist = Infinity;
        for (const tc of threatenedCities) {
          for (const e of enemyUnits) {
            if (hexDistance(tc, e, view.topology) > 5) continue;
            const d = hexDistance(unit, e, view.topology);
            if (d <= 7 && d < bestDist) {
              bestDist = d;
              nearestThreat = e;
              threatenedCityForThreat = tc;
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
        const vetOddsMargin = unit.veteranLevel >= 2 ? 0.08 : 0;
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
          if (prob >= 0.48 + vetOddsMargin || bestThreatDef.hp <= 4) {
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
        const moveAttackProb = estimateViewCombatWinProb(view, unit, bestThreatDef);
        if (uDef.bombardRate === 0 && (moveAttackProb >= 0.52 + vetOddsMargin || bestThreatDef.hp <= 4)) {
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
        // Perimeter ZoC Screening: when enemies approach a city and attack odds are poor (or unit is a defender),
        // interpose on high-defense Ring 1-2 terrain to project ZoC and block enemy approaches.
        if (
          threatenedCityForThreat &&
          uDef.bombardRate === 0 &&
          (moveAttackProb < 0.52 || uDef.defense > uDef.attack)
        ) {
          const approaching = enemyUnits.filter((e) => hexDistance(threatenedCityForThreat!, e, view.topology) <= 5);
          const screenCoord = pickCityScreenCoord(
            view,
            unit,
            threatenedCityForThreat,
            approaching,
            ownUnits,
            claimedScreenIdx,
          );
          if (screenCoord) {
            claimedScreenIdx.add(hexToIndex(screenCoord, view.topology));
            if (unit.col === screenCoord.col && unit.row === screenCoord.row) {
              draft.setUnitOrder({ unitId: unit.id, action: { kind: unit.fortified ? "skip" : "fortify" } });
              ordered.add(unit.id);
              continue;
            }
            const screenPath = pathLandToward(view, unit, screenCoord, enemyUnits, zocOpts);
            if (screenPath && screenPath.length > 0) {
              draft.setUnitOrder({ unitId: unit.id, path: screenPath });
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
    this.assignFrontMembers(view, landmasses, warPlan, fieldCombatUnits, ordered);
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
      group.state = this.nextGroupState(view, group, members, front, enemyUnits, enemyCities, cityIntel);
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
        cityIntel,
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
    const warEnemyIds = new Set(view.diplomacy.filter((d) => d.state === "war").map((d) => d.playerId));
    const claimedFieldPillageIdx = new Set<number>();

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

    for (const u of fieldCombatUnits) {
      if (ordered.has(u.id) || u.movesLeft <= 0) continue;
      const uDef = UNIT_TYPES[u.type];

      // Veteran-aware retreat to nearest friendly city or fortress to heal
      const retreatPct = getVeteranRetreatHpPct(u.veteranLevel);
      if (u.hp < uDef.hitpoints * retreatPct && ownCities.length > 0) {
        const healCoord = findNearestHealCoord(view, u, ownCities, landmasses);
        if (healCoord) {
          if (u.col !== healCoord.col || u.row !== healCoord.row) {
            const healPath = pathLandToward(view, u, healCoord, enemyUnits, zocOpts);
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

      // Cross-border raiding: surplus offensive units during active war raid visible enemy improvements for gold & disruption
      if (
        warEnemyIds.size > 0 &&
        uDef.attack >= 2 &&
        uDef.bombardRate === 0 &&
        u.hp >= Math.ceil(uDef.hitpoints * 0.65)
      ) {
        const raidRange = uDef.moveRate >= 4 ? 7 : 4;
        if (
          tryOrderUnitPillage(
            draft,
            view,
            u,
            warEnemyIds,
            enemyUnits,
            enemyCities,
            claimedFieldPillageIdx,
            raidRange,
            zocOpts,
          )
        ) {
          ordered.add(u.id);
          continue;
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
   * Deterministically assigns front group membership each turn while retaining committed
   * members of active advancing/besieging assault groups so ongoing sieges do not churn.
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
    if (!warPlan) {
      for (const g of groups) g.memberIds = [];
      return;
    }

    const availableById = new Map<number, UnitView>();
    for (const u of mobileCombatUnits) {
      if (!ordered.has(u.id)) availableById.set(u.id, u);
    }

    // 1. Retain existing live members of active assault groups first (up to targetAssaultSize)
    const claimed = new Set<number>();
    for (const g of groups) {
      if (g.kind === "assault" && (g.state === "advancing" || g.state === "besieging")) {
        const retained: number[] = [];
        for (const id of g.memberIds) {
          if (retained.length >= g.targetAssaultSize) break;
          if (!availableById.has(id) || claimed.has(id)) continue;
          retained.push(id);
          claimed.add(id);
        }
        g.memberIds = retained;
      } else {
        g.memberIds = [];
      }
    }

    // 2. Fill remaining capacity with nearest unassigned mobile combat units
    for (const unit of [...mobileCombatUnits].sort((a, b) => a.id - b.id)) {
      if (ordered.has(unit.id) || claimed.has(unit.id)) continue;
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
        const anchor = g.state === "advancing" || g.state === "besieging" ? g.objective : g.rallyCoord;
        const d = hexDistance(unit, anchor, view.topology);
        if (!Number.isFinite(d)) continue;
        if (d < bestDist) {
          bestDist = d;
          best = g;
        }
      }
      if (best) {
        best.memberIds.push(unit.id);
        claimed.add(unit.id);
      }
    }
  }

  /** Regroup/retreat state machine for a front group (anti-pullback commitment for active city sieges). */
  private nextGroupState(
    view: PlayerView,
    group: UnitGroup,
    members: readonly UnitView[],
    front: WarFront,
    enemyUnits: readonly UnitView[],
    enemyCities: readonly CityView[],
    cityIntel?: ReadonlyMap<number, CityIntelEntry>,
  ): UnitGroupState {
    const target = Math.max(1, group.targetAssaultSize);
    let hpSum = 0;
    let groupPower = 0;
    let hasSiege = false;
    for (const u of members) {
      hpSum += u.hp / Math.max(1, UNIT_TYPES[u.type].hitpoints);
      groupPower += estimateUnitPower(u);
      if (UNIT_TYPES[u.type].bombardRate > 0) hasSiege = true;
    }
    const avgHp = members.length > 0 ? hpSum / members.length : 0;

    const regroupExitMin = Math.min(5, Math.max(2, Math.ceil(target * 0.45)));
    const regroupTriggerMin = Math.min(3, Math.max(2, Math.ceil(target * 0.3)));
    const activelyBesieging = members.some((u) => hexDistance(u, group.objective, view.topology) <= 2);
    const nearTargetCount = members.filter((u) => hexDistance(u, group.objective, view.topology) <= 4).length;

    // Estimate known garrison power at target city (live vision first, then cached cityIntel)
    let knownGarrisonPower = 0;
    if (group.targetCityId !== null) {
      const targetCity = enemyCities.find((c) => c.id === group.targetCityId);
      const visDefs = targetCity ? enemyUnits.filter((e) => e.col === targetCity.col && e.row === targetCity.row) : [];
      if (visDefs.length > 0) {
        const wallMult = targetCity?.hasWalls ? 1.5 : 1.0;
        knownGarrisonPower = visDefs.reduce((acc, e) => acc + estimateUnitPower(e), 0) * wallMult;
      } else {
        const intel = cityIntel?.get(group.targetCityId);
        if (intel && intel.ownerId === group.targetPlayerId) {
          knownGarrisonPower = intel.garrisonPower * (intel.hasWalls ? 1.5 : 1.0);
        }
      }
    }

    if (group.state === "regrouping") {
      const gathered = members.every((u) => hexDistance(u, group.regroupCoord, view.topology) <= 4);
      if (members.length >= regroupExitMin && avgHp >= REGROUP_HP_PCT && gathered) {
        return front.phase === "mobilize" ? "forming" : "advancing";
      }
      return "regrouping";
    }

    if (front.phase === "mobilize") return "forming";

    // Only retreat home if the assault force is genuinely broken or massively outmatched with no siege
    const massivelyOutmatched = !hasSiege && knownGarrisonPower > 0 && knownGarrisonPower > groupPower * 2.2;
    if (
      members.length === 0 ||
      avgHp < RETREAT_HP_PCT ||
      (members.length === 1 && knownGarrisonPower > 0) ||
      massivelyOutmatched
    ) {
      return "regrouping";
    }

    // Stay committed to active city advances/sieges instead of prematurely retreating home
    if (group.kind === "assault" && members.length >= 2 && (nearTargetCount >= 2 || activelyBesieging)) {
      return activelyBesieging ? "besieging" : "advancing";
    }

    if (members.length < regroupTriggerMin) {
      return "regrouping";
    }
    if (activelyBesieging) return "besieging";
    return "advancing";
  }
}
