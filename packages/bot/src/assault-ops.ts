import type { CityView, OrderDraft, PlayerView, UnitView } from "@metis/engine";
import { hexDistance, hexToIndex, isAirClass, UNIT_TYPES } from "@metis/shared";
import { findAirBase, selectAirMission } from "./air-ops";
import {
  findMoveAndAttackApproach,
  findNearestHealCoord,
  getVeteranRetreatHpPct,
  type LandZocOptions,
  pathLandToward,
  pickFlankZocCoord,
} from "./land-tactics";
import { estimateViewCombatWinProb, selectViewBestDefender, shouldHoldForSiegeSupport } from "./tactics";
import type { UnitGroup } from "./unit-groups";

const ASSAULT_MIN_ATTACK_ODDS = 0.38;

export function orderAssaultGroup(
  draft: OrderDraft,
  view: PlayerView,
  group: UnitGroup,
  members: readonly UnitView[],
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  bombardedTiles: ReadonlySet<number>,
  ordered: Set<number>,
  zocOpts?: LandZocOptions,
): void {
  const dest =
    group.state === "forming" ? group.rallyCoord : group.state === "regrouping" ? group.regroupCoord : group.objective;
  const claimedFlankIdx = new Set<number>();
  // Lead assaults with healthier, higher-veterancy units first
  const orderedMembers = [...members].sort(
    (a, b) =>
      b.veteranLevel - a.veteranLevel ||
      b.hp / Math.max(1, UNIT_TYPES[b.type].hitpoints) - a.hp / Math.max(1, UNIT_TYPES[a.type].hitpoints) ||
      a.id - b.id,
  );

  for (const unit of orderedMembers) {
    if (ordered.has(unit.id) || unit.movesLeft <= 0) continue;
    const uDef = UNIT_TYPES[unit.type];

    // Veteran-aware retreat to nearest friendly city or fortress to heal
    const retreatPct = getVeteranRetreatHpPct(unit.veteranLevel);
    if (unit.hp < uDef.hitpoints * retreatPct && ownCities.length > 0) {
      const healCoord = findNearestHealCoord(view, unit, ownCities);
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

    // Flanking-ZoC Maneuvers for fast mobile units (moveRate >= 4, non-siege)
    const isFlanker =
      uDef.moveRate >= 4 && uDef.bombardRate === 0 && group.state !== "forming" && group.state !== "regrouping";
    if (isFlanker) {
      const adjEnemies = enemyUnits.filter((e) => hexDistance(unit, e, view.topology) === 1);
      const softTarget = adjEnemies.find((e) => {
        const eDef = UNIT_TYPES[e.type];
        const isSoft = e.hp <= eDef.hitpoints * 0.5 || eDef.bombardRate > 0 || eDef.canWorkTiles || eDef.canFoundCity;
        return isSoft && estimateViewCombatWinProb(view, unit, e) >= 0.55;
      });
      if (softTarget) {
        draft.setUnitOrder({
          unitId: unit.id,
          action: { kind: "attack", target: { col: softTarget.col, row: softTarget.row } },
        });
        ordered.add(unit.id);
        continue;
      }
      const distToObj = hexDistance(unit, group.objective, view.topology);
      if (distToObj <= 6 && adjEnemies.length === 0) {
        const flankHex = pickFlankZocCoord(
          view,
          unit,
          group.objective,
          enemyUnits,
          enemyCities,
          ownUnits,
          claimedFlankIdx,
        );
        if (flankHex) {
          claimedFlankIdx.add(hexToIndex(flankHex, view.topology));
          if (unit.col === flankHex.col && unit.row === flankHex.row) {
            if (!unit.fortified) {
              draft.setUnitOrder({ unitId: unit.id, action: { kind: "fortify" } });
              ordered.add(unit.id);
            }
            continue;
          }
          const flankPath = pathLandToward(view, unit, flankHex, enemyUnits, zocOpts);
          if (flankPath && flankPath.length > 0) {
            draft.setUnitOrder({ unitId: unit.id, path: flankPath });
            ordered.add(unit.id);
            continue;
          }
        }
      }
    }

    // Engage adjacent or Move+Attack reachable hostiles during active war
    if (group.state !== "forming") {
      if (uDef.attack > 0 && !uDef.noCityCapture && uDef.bombardRate === 0 && group.state !== "regrouping") {
        const emptyAdjCity = enemyCities.find(
          (ec) =>
            hexDistance(unit, ec, view.topology) === 1 && !enemyUnits.some((e) => e.col === ec.col && e.row === ec.row),
        );
        if (emptyAdjCity) {
          draft.setUnitOrder({
            unitId: unit.id,
            path: [{ col: emptyAdjCity.col, row: emptyAdjCity.row }],
          });
          ordered.add(unit.id);
          continue;
        }
      }

      const adjTileKeys = new Set<number>();
      let bestEnemy: UnitView | null = null;
      let bestProb = -1;
      for (const e of enemyUnits) {
        if (hexDistance(unit, e, view.topology) !== 1) continue;
        const idx = hexToIndex(e, view.topology);
        if (adjTileKeys.has(idx)) continue;
        adjTileKeys.add(idx);
        const tileBestDef = selectViewBestDefender(view, e, unit, enemyUnits) ?? e;
        const p = estimateViewCombatWinProb(view, unit, tileBestDef);
        if (p > bestProb) {
          bestProb = p;
          bestEnemy = tileBestDef;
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
        const vetOddsMargin = unit.veteranLevel >= 2 ? 0.08 : 0;
        const requiredOdds = (group.state === "regrouping" ? 0.55 : ASSAULT_MIN_ATTACK_ODDS) + vetOddsMargin;
        if (bestProb >= requiredOdds || bestEnemy.hp <= 4) {
          draft.setUnitOrder({
            unitId: unit.id,
            action: { kind: "attack", target: { col: bestEnemy.col, row: bestEnemy.row } },
          });
          ordered.add(unit.id);
          continue;
        }
      } else if (group.state !== "regrouping" && uDef.bombardRate === 0 && uDef.attack > 0) {
        const maxRange = Math.min(6, uDef.moveRate * 2 + 1);
        const candTileKeys = new Set<number>();
        const candidates: Array<{ def: UnitView; prob: number; dist: number }> = [];
        for (const e of enemyUnits) {
          const d = hexDistance(unit, e, view.topology);
          if (d < 2 || d > maxRange) continue;
          const idx = hexToIndex(e, view.topology);
          if (candTileKeys.has(idx)) continue;
          candTileKeys.add(idx);
          const tileBestDef = selectViewBestDefender(view, e, unit, enemyUnits) ?? e;
          const p = estimateViewCombatWinProb(view, unit, tileBestDef);
          if (p >= 0.45 || tileBestDef.hp <= 4) {
            candidates.push({ def: tileBestDef, prob: p, dist: d });
          }
        }
        candidates.sort((a, b) => b.prob - a.prob || a.dist - b.dist);
        let struck = false;
        for (const cand of candidates.slice(0, 3)) {
          if (shouldHoldForSiegeSupport(view, unit, cand.def, ownUnits, bombardedTiles)) continue;
          const approach = findMoveAndAttackApproach(view, unit, cand.def, enemyUnits, zocOpts);
          if (approach && approach.length > 0) {
            draft.setUnitOrder({
              unitId: unit.id,
              path: approach,
              action: { kind: "attack", target: { col: cand.def.col, row: cand.def.row } },
            });
            ordered.add(unit.id);
            struck = true;
            break;
          }
        }
        if (struck) continue;
      }
    }

    const destSlack = group.state === "forming" ? 2 : group.state === "regrouping" ? 1 : 0;
    if (hexDistance(unit, dest, view.topology) > destSlack) {
      const path = pathLandToward(view, unit, dest, enemyUnits, zocOpts);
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

export function orderAirWing(
  draft: OrderDraft,
  view: PlayerView,
  groups: readonly UnitGroup[],
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  ordered: Set<number>,
): void {
  const airUnits = ownUnits.filter((u) => isAirClass(UNIT_TYPES[u.type].unitClass));
  if (airUnits.length === 0) return;
  const wing = groups.find((g) => g.kind === "air_wing") ?? null;
  const objective = wing?.objective ?? null;
  const memberSet = wing ? new Set(wing.memberIds) : null;

  for (const unit of airUnits) {
    if (ordered.has(unit.id) || unit.movesLeft <= 0) continue;
    if (memberSet && !memberSet.has(unit.id)) continue;
    const base = findAirBase(view, unit, ownCities, ownUnits, objective) ?? {
      coord: { col: unit.col, row: unit.row },
      cityId: null,
      carrierId: null,
    };
    const mission = selectAirMission(view, unit, base, enemyUnits, enemyCities, objective);
    if (mission.kind === "attack" || mission.kind === "bombard") {
      draft.setUnitOrder({
        unitId: unit.id,
        path: mission.path,
        action: { kind: mission.kind, target: mission.target! },
      });
    } else if (mission.path.length > 0) {
      draft.setUnitOrder({ unitId: unit.id, path: mission.path });
    } else {
      draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
    }
    ordered.add(unit.id);
  }
}
