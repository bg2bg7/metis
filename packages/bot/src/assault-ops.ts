import { type CityView, type OrderDraft, PILLAGEABLE_EXTRAS, type PlayerView, type UnitView } from "@metis/engine";
import { type HexCoord, hexDistance, hexToIndex, isAirClass, SINGLE_MOVE, TERRAINS, UNIT_TYPES } from "@metis/shared";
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
import { type CityIntelEntry, estimateUnitPower } from "./war-planner";

const ASSAULT_MIN_ATTACK_ODDS = 0.35;
const COORDINATED_WAVE_ATTRITION_ODDS = 0.22;
const COORDINATED_WAVE_FINISHER_ODDS = 0.32;

function getPillageTileValue(
  view: PlayerView,
  coord: HexCoord,
  warEnemyIds: ReadonlySet<number>,
  enemyCities: readonly CityView[],
): number {
  const tile = view.tiles[hexToIndex(coord, view.topology)];
  if (!tile?.terrain || TERRAINS[tile.terrain].isWater || TERRAINS[tile.terrain].isImpassable) return 0;
  if (tile.ownerId == null || !warEnemyIds.has(tile.ownerId)) return 0;
  if (!tile.extras || tile.extras.length === 0) return 0;
  if (enemyCities.some((c) => c.col === coord.col && c.row === coord.row)) return 0;
  for (const extra of PILLAGEABLE_EXTRAS) {
    if (tile.extras.includes(extra)) {
      if (extra === "farmland") return 4;
      if (extra === "mine" || extra === "irrigation" || extra === "fortress" || extra === "airbase") return 3;
      if (extra === "railroad" || extra === "maglev") return 2;
      return 1;
    }
  }
  return 0;
}

export function findNearbyPillageTarget(
  view: PlayerView,
  unit: UnitView,
  warEnemyIds: ReadonlySet<number>,
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  claimedPillageIdx: ReadonlySet<number>,
  maxDist: number,
): HexCoord | null {
  if (warEnemyIds.size === 0) return null;
  let best: HexCoord | null = null;
  let bestScore = -Infinity;
  for (let idx = 0; idx < view.tiles.length; idx++) {
    const t = view.tiles[idx];
    if (!t || t.ownerId == null || !warEnemyIds.has(t.ownerId)) continue;
    if (!t.extras || t.extras.length === 0) continue;
    if (claimedPillageIdx.has(idx)) continue;
    const d = hexDistance(unit, t, view.topology);
    if (d < 1 || d > maxDist) continue;
    if (enemyUnits.some((e) => e.col === t.col && e.row === t.row)) continue;
    const val = getPillageTileValue(view, t, warEnemyIds, enemyCities);
    if (val <= 0) continue;
    const score = val * 3 - d * 1.35;
    if (score > bestScore) {
      bestScore = score;
      best = { col: t.col, row: t.row };
    }
  }
  return best;
}

export function tryOrderUnitPillage(
  draft: OrderDraft,
  view: PlayerView,
  unit: UnitView,
  warEnemyIds: ReadonlySet<number>,
  enemyUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  claimedPillageIdx: Set<number>,
  maxDist: number,
  zocOpts?: LandZocOptions,
): boolean {
  if (warEnemyIds.size === 0 || unit.movesLeft <= 0) return false;
  const uDef = UNIT_TYPES[unit.type];
  if (uDef.attack <= 0 || uDef.bombardRate > 0 || uDef.canFoundCity || uDef.canWorkTiles) return false;
  if (getPillageTileValue(view, unit, warEnemyIds, enemyCities) > 0) {
    draft.setUnitOrder({ unitId: unit.id, action: { kind: "pillage" } });
    return true;
  }
  const target = findNearbyPillageTarget(view, unit, warEnemyIds, enemyUnits, enemyCities, claimedPillageIdx, maxDist);
  if (!target) return false;
  const path = pathLandToward(view, unit, target, enemyUnits, zocOpts);
  if (!path || path.length === 0) return false;
  const targetIdx = hexToIndex(target, view.topology);
  claimedPillageIdx.add(targetIdx);
  const lastStep = path[path.length - 1]!;
  const landsOnTarget = lastStep.col === target.col && lastStep.row === target.row;
  const targetTile = view.tiles[targetIdx];
  const hasRoad = targetTile?.extras?.includes("road") || targetTile?.extras?.includes("railroad");
  const canChainPillage =
    landsOnTarget &&
    ((path.length === 1 && (unit.movesLeft >= SINGLE_MOVE + 1 || (hasRoad && unit.movesLeft >= 2))) ||
      (path.length === 2 && hasRoad && unit.movesLeft >= 3));
  if (canChainPillage) {
    draft.setUnitOrder({ unitId: unit.id, path, action: { kind: "pillage" } });
  } else {
    draft.setUnitOrder({ unitId: unit.id, path });
  }
  return true;
}

/**
 * Dedicated City Assault Coordinator for active offensive groups targeting a specific enemy city.
 * Coordinates:
 *  1. Immediate empty-city capture
 *  2. Siege-first bombardment (bombardRate > 0)
 *  3. Combined-arms force-sufficiency check vs. visible/scouted garrison (accounting for Walls)
 *  4. Coordinated multi-unit wave attacks (non-vet attrition -> high-odds finishers) when force is sufficient
 *  5. Forward siege holding (fortify/screen around the city while reinforcements march in) when temporarily understrength
 */
export function coordinateCityAssault(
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
  cityIntel?: ReadonlyMap<number, CityIntelEntry>,
): boolean {
  if (group.targetCityId === null || group.state === "forming" || group.state === "regrouping") {
    return false;
  }
  const targetCity = enemyCities.find((c) => c.id === group.targetCityId);
  if (!targetCity) return false;

  const targetCoord: HexCoord = { col: targetCity.col, row: targetCity.row };
  const targetIdx = hexToIndex(targetCoord, view.topology);
  const targetTile = view.tiles[targetIdx];
  const targetVisible = targetTile?.visibility === "visible";

  const warEnemyIds = new Set(view.diplomacy.filter((d) => d.state === "war").map((d) => d.playerId));
  const cityDefenders = enemyUnits.filter((e) => e.col === targetCoord.col && e.row === targetCoord.row);
  const intel = cityIntel?.get(targetCity.id);
  const sameOwnerIntel = intel && intel.ownerId === targetCity.ownerId ? intel : undefined;
  const hasWalls = targetCity.hasWalls || Boolean(sameOwnerIntel?.hasWalls);

  // 1. Immediate empty-city capture if target city is visible and undefended
  if (targetVisible && cityDefenders.length === 0) {
    const capturers = [...members]
      .filter((u) => {
        if (ordered.has(u.id) || u.movesLeft <= 0) return false;
        const d = UNIT_TYPES[u.type];
        return d.attack > 0 && !d.noCityCapture && d.bombardRate === 0;
      })
      .sort(
        (a, b) =>
          hexDistance(a, targetCoord, view.topology) - hexDistance(b, targetCoord, view.topology) || a.id - b.id,
      );

    const adjCap = capturers.find((u) => hexDistance(u, targetCoord, view.topology) === 1);
    if (adjCap) {
      draft.setUnitOrder({ unitId: adjCap.id, path: [targetCoord] });
      ordered.add(adjCap.id);
      // Remaining members march forward to consolidate the captured city
      for (const u of members) {
        if (ordered.has(u.id) || u.movesLeft <= 0) continue;
        const path = pathLandToward(view, u, targetCoord, enemyUnits, zocOpts);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: u.id, path });
          ordered.add(u.id);
        }
      }
      return true;
    }
  }

  // 2. Phase A — Adjacent siege units bombard the target city first
  let siegeFiringOnCity = bombardedTiles.has(targetIdx);
  for (const u of members) {
    if (ordered.has(u.id) || u.movesLeft <= 0) continue;
    const uDef = UNIT_TYPES[u.type];
    if (uDef.bombardRate <= 0) continue;
    if (hexDistance(u, targetCoord, view.topology) === 1 && cityDefenders.length > 0) {
      draft.setUnitOrder({
        unitId: u.id,
        action: { kind: "bombard", target: targetCoord },
      });
      ordered.add(u.id);
      siegeFiringOnCity = true;
    }
  }

  // 3. Phase B — Assess combined ready attacker power vs. known/visible garrison power
  const readyAttackers = members.filter((u) => {
    if (ordered.has(u.id) || u.movesLeft <= 0) return false;
    const uDef = UNIT_TYPES[u.type];
    if (uDef.attack <= 0 || uDef.bombardRate > 0) return false;
    const maxStrikeDist = Math.min(4, uDef.moveRate + 1);
    return hexDistance(u, targetCoord, view.topology) <= maxStrikeDist && u.hp >= uDef.hitpoints * 0.35;
  });

  const adjAttackers = readyAttackers.filter((u) => hexDistance(u, targetCoord, view.topology) === 1);
  const groupAttackPower =
    readyAttackers.reduce((acc, u) => acc + estimateUnitPower(u), 0) * (siegeFiringOnCity ? 1.25 : 1.0);

  let garrisonPower = 0;
  if (cityDefenders.length > 0) {
    for (const def of cityDefenders) {
      const wallMult = hasWalls ? 1.5 : 1.0;
      const fortMult = def.fortified ? 1.25 : 1.0;
      garrisonPower += estimateUnitPower(def) * wallMult * fortMult;
    }
  } else if (!targetVisible && sameOwnerIntel) {
    garrisonPower = sameOwnerIntel.garrisonPower * (hasWalls ? 1.5 : 1.0);
  }

  const weakDefenderPresent = cityDefenders.some((e) => e.hp <= 4);
  const canCrackCity =
    cityDefenders.length === 0 ||
    weakDefenderPresent ||
    groupAttackPower >= garrisonPower * 0.85 ||
    (adjAttackers.length >= 3 && groupAttackPower >= garrisonPower * 0.65);

  // Order wave: when cracking a defended city with multiple attackers, send lower-vet attrition
  // attackers before prized veterans so veterans finish off weakened defenders and capture the city.
  const waveOrdered = [...members].sort((a, b) => {
    const aDist = hexDistance(a, targetCoord, view.topology);
    const bDist = hexDistance(b, targetCoord, view.topology);
    if (canCrackCity && adjAttackers.length >= 2 && aDist === 1 && bDist === 1) {
      return (
        a.veteranLevel - b.veteranLevel ||
        b.hp / Math.max(1, UNIT_TYPES[b.type].hitpoints) - a.hp / Math.max(1, UNIT_TYPES[a.type].hitpoints) ||
        a.id - b.id
      );
    }
    return aDist - bDist || b.veteranLevel - a.veteranLevel || a.id - b.id;
  });

  for (const unit of waveOrdered) {
    if (ordered.has(unit.id) || unit.movesLeft <= 0) continue;
    const uDef = UNIT_TYPES[unit.type];
    const distToCity = hexDistance(unit, targetCoord, view.topology);

    // Only retreat critically wounded units if the city isn't about to fall this turn
    const retreatPct = getVeteranRetreatHpPct(unit.veteranLevel);
    const skipRetreatForKill = distToCity === 1 && (cityDefenders.length === 0 || weakDefenderPresent);
    if (!skipRetreatForKill && unit.hp < uDef.hitpoints * retreatPct && ownCities.length > 0) {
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

    // Adjacent to the target city
    if (distToCity === 1) {
      if (
        cityDefenders.length === 0 &&
        targetVisible &&
        !uDef.noCityCapture &&
        uDef.attack > 0 &&
        uDef.bombardRate === 0
      ) {
        draft.setUnitOrder({ unitId: unit.id, path: [targetCoord] });
        ordered.add(unit.id);
        continue;
      }

      if (cityDefenders.length > 0 && uDef.attack > 0 && uDef.bombardRate === 0) {
        const bestDef = selectViewBestDefender(view, targetCoord, unit, enemyUnits) ?? cityDefenders[0]!;
        const prob = estimateViewCombatWinProb(view, unit, bestDef);
        const holdForSiege =
          !siegeFiringOnCity && shouldHoldForSiegeSupport(view, unit, bestDef, ownUnits, bombardedTiles);
        if (holdForSiege) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: unit.fortified ? "skip" : "fortify" } });
          ordered.add(unit.id);
          continue;
        }

        const waveFloor =
          canCrackCity && adjAttackers.length >= 2
            ? unit.veteranLevel >= 2
              ? COORDINATED_WAVE_FINISHER_ODDS
              : siegeFiringOnCity
                ? 0.14
                : COORDINATED_WAVE_ATTRITION_ODDS
            : 0.52;

        if (prob >= waveFloor || bestDef.hp <= 4) {
          draft.setUnitOrder({
            unitId: unit.id,
            action: { kind: "attack", target: targetCoord },
          });
          ordered.add(unit.id);
          continue;
        }

        // Understrength right now: pillage underfoot if standing on an enemy improvement (staying in the siege ring),
        // otherwise hold forward siege in place (fortify) while reinforcements arrive.
        if (getPillageTileValue(view, unit, warEnemyIds, enemyCities) > 0) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "pillage" } });
          ordered.add(unit.id);
          continue;
        }
        draft.setUnitOrder({ unitId: unit.id, action: { kind: unit.fortified ? "skip" : "fortify" } });
        ordered.add(unit.id);
        continue;
      }
    }

    // Distance >= 2: engage any blocking adjacent enemy unit if favorable, else march straight onto the target city
    const adjBlocking = enemyUnits.find((e) => hexDistance(unit, e, view.topology) === 1);
    if (adjBlocking && uDef.attack > 0) {
      if (uDef.bombardRate > 0) {
        draft.setUnitOrder({
          unitId: unit.id,
          action: { kind: "bombard", target: { col: adjBlocking.col, row: adjBlocking.row } },
        });
        ordered.add(unit.id);
        continue;
      }
      const tileBest = selectViewBestDefender(view, adjBlocking, unit, enemyUnits) ?? adjBlocking;
      const p = estimateViewCombatWinProb(view, unit, tileBest);
      if (p >= ASSAULT_MIN_ATTACK_ODDS || tileBest.hp <= 4) {
        draft.setUnitOrder({
          unitId: unit.id,
          action: { kind: "attack", target: { col: tileBest.col, row: tileBest.row } },
        });
        ordered.add(unit.id);
        continue;
      }
    }

    // Move+Attack directly onto the target city if within strike range and wave can crack it
    if (
      canCrackCity &&
      cityDefenders.length > 0 &&
      uDef.attack > 0 &&
      uDef.bombardRate === 0 &&
      distToCity >= 2 &&
      distToCity <= Math.min(5, uDef.moveRate + 1)
    ) {
      const bestDef = selectViewBestDefender(view, targetCoord, unit, enemyUnits) ?? cityDefenders[0]!;
      const p = estimateViewCombatWinProb(view, unit, bestDef);
      if (p >= COORDINATED_WAVE_FINISHER_ODDS || bestDef.hp <= 4) {
        const approach = findMoveAndAttackApproach(view, unit, targetCoord, enemyUnits, zocOpts);
        if (approach && approach.length > 0) {
          draft.setUnitOrder({
            unitId: unit.id,
            path: approach,
            action: { kind: "attack", target: targetCoord },
          });
          ordered.add(unit.id);
          continue;
        }
      }
    }

    // March steadily toward the target city
    const marchPath = pathLandToward(view, unit, targetCoord, enemyUnits, zocOpts);
    if (marchPath && marchPath.length > 0) {
      draft.setUnitOrder({ unitId: unit.id, path: marchPath });
      ordered.add(unit.id);
      continue;
    }

    if (!unit.fortified) {
      draft.setUnitOrder({ unitId: unit.id, action: { kind: "fortify" } });
      ordered.add(unit.id);
    }
  }

  return true;
}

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
  cityIntel?: ReadonlyMap<number, CityIntelEntry>,
): void {
  // Delegate active city assaults to the dedicated City Assault Coordinator
  if (
    group.kind === "assault" &&
    coordinateCityAssault(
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
    )
  ) {
    return;
  }
  const dest =
    group.state === "forming" ? group.rallyCoord : group.state === "regrouping" ? group.regroupCoord : group.objective;
  const warEnemyIds = new Set(view.diplomacy.filter((d) => d.state === "war").map((d) => d.playerId));
  const claimedFlankIdx = new Set<number>();
  const claimedPillageIdx = new Set<number>();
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

    // Fast mobile raiders (moveRate >= 4, non-siege): cross-border raiding during active war even while forming/regrouping
    if (
      uDef.moveRate >= 4 &&
      uDef.bombardRate === 0 &&
      uDef.attack > 0 &&
      warEnemyIds.size > 0 &&
      (group.state === "forming" || group.state === "regrouping") &&
      unit.hp >= uDef.hitpoints * 0.65
    ) {
      if (tryOrderUnitPillage(draft, view, unit, warEnemyIds, enemyUnits, enemyCities, claimedPillageIdx, 7, zocOpts)) {
        ordered.add(unit.id);
        continue;
      }
    }

    // Flanking-ZoC Maneuvers & Deep Raiding for fast mobile units (moveRate >= 4, non-siege)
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
      if (tryOrderUnitPillage(draft, view, unit, warEnemyIds, enemyUnits, enemyCities, claimedPillageIdx, 5, zocOpts)) {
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
        // Cannot profitably attack adjacent defender: pillage underfoot or fan out up to 3 hexes to strip enemy tiles
        if (
          group.state !== "regrouping" &&
          tryOrderUnitPillage(draft, view, unit, warEnemyIds, enemyUnits, enemyCities, claimedPillageIdx, 3, zocOpts)
        ) {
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
        // No profitable enemy in strike range: pillage enemy improvement underfoot if standing on one
        if (getPillageTileValue(view, unit, warEnemyIds, enemyCities) > 0) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "pillage" } });
          ordered.add(unit.id);
          continue;
        }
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

    if (
      group.state !== "forming" &&
      tryOrderUnitPillage(draft, view, unit, warEnemyIds, enemyUnits, enemyCities, claimedPillageIdx, 4, zocOpts)
    ) {
      ordered.add(unit.id);
      continue;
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
