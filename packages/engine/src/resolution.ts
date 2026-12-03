import {
  BUILDINGS,
  type BuildingId,
  FORTRESS_HEAL_PCT,
  getEffectiveBuildingBuildCost,
  getNextTechForGoal,
  getTechBulbCost,
  type HexCoord,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  type SeededRng,
  SINGLE_MOVE,
  TERRAIN_TRANSFORMS,
  UNIT_TYPES,
} from "@metis/shared";
import {
  type ActionExecResult,
  checkEliminationAndVictory,
  execAttackUnit,
  execBombardTile,
  execBuyProduction,
  execCancelOpenBorders,
  execDeclareWar,
  execDetonateNuke,
  execDiplomatAction,
  execDisbandUnit,
  execEstablishEmbassy,
  execEstablishTradeRoute,
  execFortifyUnit,
  execFoundCity,
  execLoadUnit,
  execMoveUnit,
  execParadropUnit,
  execProposeTreaty,
  execRespondTreaty,
  execSetCityCultureTarget,
  execSetCityGovernorFocus,
  execSetCityProduction,
  execSetCitySpecialists,
  execSetCityWorkers,
  execSetHomeCity,
  execSetResearch,
  execSetResearchGoal,
  execSetTaxRates,
  execStartRevolution,
  execUnloadUnit,
  execUpgradeUnit,
  execWorkTile,
  isAirRefuelPoint,
  removeUnitAndCargo,
} from "./actions";
import { recordTurnSnapshot } from "./analytics";
import {
  type AutomationTurnContext,
  createAutomationTurnContext,
  isAutomatedWorkerThreatened,
  isAutoWorkerCapable,
  planAutoConnect,
  planAutoExplore,
  planAutoWorker,
} from "./automation";
import { recomputeBorders } from "./borders";
import {
  assignCityWorkers,
  type CityTurnContext,
  clampRatesForGovernment,
  createCityTurnContext,
  evaluateCity,
  processCityTurn,
  processEmpireUnitGoldUpkeep,
} from "./city";
import { findCityAt } from "./combat";
import {
  advanceDiplomacyTurn,
  areAllied,
  canAttackPlayer,
  checkFirstContacts,
  getEmbassyTechLeakDiscount,
  getTechCatchupDiscount,
} from "./diplomacy";
import type { TurnOrders, UnitOrder } from "./orders";
import type { GameEvent, GameState, UnitAutoMode, UnitOrderAction } from "./state";
import { recomputePlayerVision } from "./visibility";
import { applyTurnStartWonderEffects, cityHasActiveBuilding, getEffectiveMoveRate, hasActiveWonder } from "./wonders";
import {
  ensureCityCenterInfra,
  execLaunchSpaceship,
  processBarbarianTurn,
  processClimateDegradation,
} from "./world-systems";

export interface TurnResolutionResult {
  readonly events: readonly GameEvent[];
  readonly rejectedOrders: ReadonlyMap<number, readonly string[]>;
}

type RejectRecorder = (playerId: number, res: ActionExecResult) => void;

interface ActiveUnitQueue {
  readonly ownerId: number;
  path: HexCoord[];
  action?: UnitOrderAction;
  autoMode?: UnitAutoMode;
  interrupted: boolean;
}

function shuffleDeterministic<T>(items: T[], rng: SeededRng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
  return items;
}

/**
 * Resolves contested simultaneous Great Wonder completions fairly:
 * highest shield surplus wins, with ties broken deterministically via `state.rng`.
 */
function resolveContestedWonders(state: GameState, cityCtx: CityTurnContext): Map<BuildingId, number> {
  const contenders = new Map<BuildingId, Array<{ cityId: number; shieldSurplus: number }>>();

  for (const pid of state.playerOrder) {
    const player = state.players.get(pid)!;
    if (!player.alive) continue;
    const playerCities = [...state.cities.values()].filter((c) => c.ownerId === pid).sort((a, b) => a.id - b.id);

    for (const city of playerCities) {
      if (city.production.kind !== "building") continue;
      const bDef = BUILDINGS[city.production.id];
      if (!bDef.isGreatWonder) continue;
      if (state.builtWonders.has(bDef.id) || state.destroyedWonders.has(bDef.id)) continue;
      if (city.buildings.has(bDef.id)) continue;

      let summary = !city.manualWorkers ? assignCityWorkers(state, city, cityCtx) : null;
      if (!summary) {
        summary = evaluateCity(state, city, cityCtx);
      }
      if (summary.inDisorder) continue;
      const projectedShields = city.shieldStock + Math.max(0, summary.shieldSurplus);
      const wonderCost = getEffectiveBuildingBuildCost(bDef.id, player.nationId);
      if (projectedShields >= wonderCost) {
        const list = contenders.get(bDef.id) ?? [];
        list.push({ cityId: city.id, shieldSurplus: summary.shieldSurplus });
        contenders.set(bDef.id, list);
      }
    }
  }

  const winners = new Map<BuildingId, number>();
  const sortedWonderIds = [...contenders.keys()].sort();
  for (const wonderId of sortedWonderIds) {
    const list = contenders.get(wonderId)!;
    if (list.length === 1) {
      winners.set(wonderId, list[0]!.cityId);
      continue;
    }
    list.sort((a, b) => b.shieldSurplus - a.shieldSurplus || a.cityId - b.cityId);
    const bestSurplus = list[0]!.shieldSurplus;
    const tied = list.filter((c) => c.shieldSurplus === bestSurplus);
    const pick = tied.length === 1 ? tied[0]! : tied[state.rng.nextInt(0, tied.length - 1)]!;
    winners.set(wonderId, pick.cityId);
  }
  return winners;
}

// =========================================================================
// PHASE 1: Diplomacy & Empire/City Administration
// =========================================================================
function resolvePhase1Admin(
  state: GameState,
  playerIds: readonly number[],
  ordersByPlayer: ReadonlyMap<number, TurnOrders>,
  events: GameEvent[],
  recordReject: RejectRecorder,
): void {
  for (const pid of playerIds) {
    const orders = ordersByPlayer.get(pid);
    if (!orders) continue;

    // 1a. Diplomacy: declare wars first (so attacks this turn are valid), then respond, then propose
    if (orders.diplomacy?.declareWars) {
      for (const targetId of orders.diplomacy.declareWars) {
        recordReject(pid, execDeclareWar(state, pid, targetId, events));
      }
    }
    if (orders.diplomacy?.cancelOpenBorders) {
      for (const targetId of orders.diplomacy.cancelOpenBorders) {
        recordReject(pid, execCancelOpenBorders(state, pid, targetId, events));
      }
    }
    if (orders.diplomacy?.respondTreaties) {
      for (const r of orders.diplomacy.respondTreaties) {
        recordReject(pid, execRespondTreaty(state, pid, r.treatyId, r.accept, events));
      }
    }
    if (orders.diplomacy?.proposeTreaties) {
      for (const p of orders.diplomacy.proposeTreaties) {
        recordReject(pid, execProposeTreaty(state, pid, p.toPlayerId, p.clauses, events));
      }
    }

    // 1b. Empire settings
    if (orders.empire) {
      if (orders.empire.researchGoal !== undefined) {
        recordReject(pid, execSetResearchGoal(state, pid, orders.empire.researchGoal));
      }
      if (orders.empire.research !== undefined) {
        recordReject(pid, execSetResearch(state, pid, orders.empire.research));
      }
      if (orders.empire.revolution !== undefined) {
        recordReject(pid, execStartRevolution(state, pid, orders.empire.revolution, events));
      }
      if (orders.empire.taxRates !== undefined) {
        const { tax, luxury, science } = orders.empire.taxRates;
        recordReject(pid, execSetTaxRates(state, pid, tax, luxury, science));
      }
      if (orders.empire.launchSpaceship) {
        recordReject(pid, execLaunchSpaceship(state, pid, events));
      }
    }

    // 1c. City settings (production, queue, workers, specialists)
    const sortedCityOrders = [...orders.cities].sort((a, b) => a.cityId - b.cityId);
    for (const co of sortedCityOrders) {
      if (co.production !== undefined) {
        recordReject(pid, execSetCityProduction(state, pid, co.cityId, co.production, co.buildQueue));
      } else if (co.buildQueue !== undefined) {
        const city = state.cities.get(co.cityId);
        if (city && city.ownerId === pid) {
          recordReject(pid, execSetCityProduction(state, pid, co.cityId, city.production, co.buildQueue));
        }
      }
      if (co.governorFocus !== undefined) {
        recordReject(pid, execSetCityGovernorFocus(state, pid, co.cityId, co.governorFocus));
      }
      if (co.workedTileIndices !== undefined) {
        recordReject(pid, execSetCityWorkers(state, pid, co.cityId, co.workedTileIndices));
      }
      if (co.specialists !== undefined) {
        recordReject(pid, execSetCitySpecialists(state, pid, co.cityId, co.specialists));
      }
      if (co.cultureTargetTileIdx !== undefined) {
        recordReject(pid, execSetCityCultureTarget(state, pid, co.cityId, co.cultureTargetTileIdx));
      }
    }
  }
}

// =========================================================================
// PHASE 2: Economic Spending (Rush-Buy & Unit Upgrades)
// =========================================================================
function resolvePhase2Economics(
  state: GameState,
  playerIds: readonly number[],
  ordersByPlayer: ReadonlyMap<number, TurnOrders>,
  events: GameEvent[],
  recordReject: RejectRecorder,
): void {
  for (const pid of playerIds) {
    const orders = ordersByPlayer.get(pid);
    if (!orders) continue;

    const sortedCityOrders = [...orders.cities].sort((a, b) => a.cityId - b.cityId);
    for (const co of sortedCityOrders) {
      if (co.buyProduction) {
        recordReject(pid, execBuyProduction(state, pid, co.cityId, events));
      }
    }

    const sortedUnitOrders = [...orders.units].sort((a, b) => a.unitId - b.unitId);
    for (const uo of sortedUnitOrders) {
      if (uo.action?.kind === "upgrade") {
        recordReject(pid, execUpgradeUnit(state, pid, uo.unitId, events));
      } else if (uo.action?.kind === "disband") {
        recordReject(pid, execDisbandUnit(state, pid, uo.unitId, events));
      } else if (uo.action?.kind === "set_home_city" && (!uo.path || uo.path.length === 0)) {
        recordReject(pid, execSetHomeCity(state, pid, uo.unitId, events));
      }
    }
  }
}

// =========================================================================
// PHASE 3: Immediate Embarkation (`load` with no preceding path)
// =========================================================================
function resolvePhase3Embarkation(
  state: GameState,
  submittedUnitOrders: ReadonlyMap<number, { playerId: number; order: UnitOrder }>,
  events: GameEvent[],
  recordReject: RejectRecorder,
): void {
  const immediateLoads = [...submittedUnitOrders.values()]
    .filter((entry) => entry.order.action?.kind === "load" && (!entry.order.path || entry.order.path.length === 0))
    .sort((a, b) => a.order.unitId - b.order.unitId);
  for (const entry of immediateLoads) {
    if (entry.order.action?.kind === "load") {
      recordReject(
        entry.playerId,
        execLoadUnit(state, entry.playerId, entry.order.unitId, entry.order.action.transportId, events),
      );
    }
  }
}

// =========================================================================
// PHASE 4: Interleaved Step-by-Step Movement & Combat
// =========================================================================
function resolvePhase4MovementAndCombat(
  state: GameState,
  submittedUnitOrders: ReadonlyMap<number, { playerId: number; order: UnitOrder }>,
  events: GameEvent[],
  recordReject: RejectRecorder,
): Map<number, ActiveUnitQueue> {
  const activeQueues = new Map<number, ActiveUnitQueue>();
  const reservedExploreByPlayer = new Map<number, Set<number>>();
  const reservedWorkerByPlayer = new Map<number, Set<number>>();
  const reservedConnectByPlayer = new Map<number, Set<number>>();
  const autoCtxByPlayer = new Map<number, AutomationTurnContext>();
  const getAutoCtx = (ownerId: number): AutomationTurnContext => {
    let ctx = autoCtxByPlayer.get(ownerId);
    if (!ctx) {
      ctx = createAutomationTurnContext(state, state.players.get(ownerId)!);
      autoCtxByPlayer.set(ownerId, ctx);
    }
    return ctx;
  };
  const getReserved = (map: Map<number, Set<number>>, ownerId: number): Set<number> => {
    let set = map.get(ownerId);
    if (!set) {
      set = new Set<number>();
      map.set(ownerId, set);
    }
    return set;
  };
  const allUnitsSorted = [...state.units.values()].sort((a, b) => a.id - b.id);
  for (const unit of allUnitsSorted) {
    const player = state.players.get(unit.ownerId);
    if (!player?.alive) continue;

    const sub = submittedUnitOrders.get(unit.id);
    if (sub) {
      if (sub.order.clearStandingOrder) {
        unit.standingOrder = null;
        // Cancelling also abandons any in-progress tile improvement (progress is lost)
        unit.workerTask = null;
        continue;
      }
      unit.standingOrder = null;
      const action = sub.order.action;
      if (action?.kind !== "auto_worker" && action?.kind !== "auto_connect") {
        unit.workerTask = null;
      }
      if (action?.kind === "auto_explore" || action?.kind === "auto_worker" || action?.kind === "auto_connect") {
        const autoMode: UnitAutoMode =
          action.kind === "auto_explore" ? "explore" : action.kind === "auto_connect" ? "connect" : "worker";
        if ((autoMode === "worker" || autoMode === "connect") && !isAutoWorkerCapable(unit)) {
          recordReject(unit.ownerId, { ok: false, reason: "Unit cannot perform Auto-Worker tasks" });
          continue;
        }
        if ((autoMode === "worker" || autoMode === "connect") && unit.workerTask !== null) {
          if (isAutomatedWorkerThreatened(state, unit, getAutoCtx(unit.ownerId))) {
            // Abandon in-progress task to flee from nearby hostile unit / barbarian
            unit.workerTask = null;
          } else {
            unit.standingOrder = { path: [], autoMode };
            const rMap = autoMode === "connect" ? reservedConnectByPlayer : reservedWorkerByPlayer;
            getReserved(rMap, unit.ownerId).add(hexToIndex(unit, state.topology));
            continue;
          }
        }
        const planned =
          autoMode === "explore"
            ? planAutoExplore(state, unit, getReserved(reservedExploreByPlayer, unit.ownerId), getAutoCtx(unit.ownerId))
            : autoMode === "connect"
              ? planAutoConnect(
                  state,
                  unit,
                  getReserved(reservedConnectByPlayer, unit.ownerId),
                  getAutoCtx(unit.ownerId),
                )
              : planAutoWorker(
                  state,
                  unit,
                  getReserved(reservedWorkerByPlayer, unit.ownerId),
                  getAutoCtx(unit.ownerId),
                );
        if (planned) {
          activeQueues.set(unit.id, {
            ownerId: unit.ownerId,
            path: planned.path,
            ...(planned.action ? { action: planned.action } : {}),
            autoMode,
            interrupted: false,
          });
        }
        continue;
      }

      const path = sub.order.path ? [...sub.order.path] : [];
      // Skip already-executed Phase 2/3 actions
      const remainingAction =
        action?.kind === "upgrade" ||
        action?.kind === "disband" ||
        ((action?.kind === "load" || action?.kind === "set_home_city") && path.length === 0)
          ? undefined
          : action;
      if (path.length > 0 || remainingAction) {
        activeQueues.set(unit.id, {
          ownerId: unit.ownerId,
          path,
          ...(remainingAction ? { action: remainingAction } : {}),
          interrupted: false,
        });
      }
    } else if (unit.standingOrder) {
      if (unit.standingOrder.autoMode) {
        const autoMode = unit.standingOrder.autoMode;
        if ((autoMode === "worker" || autoMode === "connect") && unit.workerTask !== null) {
          if (isAutomatedWorkerThreatened(state, unit, getAutoCtx(unit.ownerId))) {
            // Abandon in-progress task to flee from nearby hostile unit / barbarian while keeping autoMode armed
            unit.workerTask = null;
          } else {
            // Keep worker automation armed while finishing current tile improvement
            const rMap = autoMode === "connect" ? reservedConnectByPlayer : reservedWorkerByPlayer;
            getReserved(rMap, unit.ownerId).add(hexToIndex(unit, state.topology));
            continue;
          }
        }
        const planned =
          autoMode === "explore"
            ? planAutoExplore(state, unit, getReserved(reservedExploreByPlayer, unit.ownerId), getAutoCtx(unit.ownerId))
            : autoMode === "connect"
              ? planAutoConnect(
                  state,
                  unit,
                  getReserved(reservedConnectByPlayer, unit.ownerId),
                  getAutoCtx(unit.ownerId),
                )
              : planAutoWorker(
                  state,
                  unit,
                  getReserved(reservedWorkerByPlayer, unit.ownerId),
                  getAutoCtx(unit.ownerId),
                );
        if (planned) {
          activeQueues.set(unit.id, {
            ownerId: unit.ownerId,
            path: planned.path,
            ...(planned.action ? { action: planned.action } : {}),
            autoMode,
            interrupted: false,
          });
        } else {
          unit.standingOrder = null;
        }
      } else {
        activeQueues.set(unit.id, {
          ownerId: unit.ownerId,
          path: [...unit.standingOrder.path],
          ...(unit.standingOrder.action ? { action: unit.standingOrder.action } : {}),
          interrupted: false,
        });
      }
    }
  }

  // Lightweight per-tile unit index for O(1) Phase 4 occupancy & adjacency checks
  const unitsByTile = new Map<number, Set<number>>();
  const indexUnit = (unitId: number, tileIdx: number) => {
    let bucket = unitsByTile.get(tileIdx);
    if (!bucket) {
      bucket = new Set<number>();
      unitsByTile.set(tileIdx, bucket);
    }
    bucket.add(unitId);
  };
  const unindexUnit = (unitId: number, tileIdx: number) => {
    const bucket = unitsByTile.get(tileIdx);
    if (bucket) {
      bucket.delete(unitId);
      if (bucket.size === 0) unitsByTile.delete(tileIdx);
    }
  };
  const pruneDeadAtIdx = (tileIdx: number) => {
    const bucket = unitsByTile.get(tileIdx);
    if (!bucket) return;
    for (const uid of bucket) {
      if (!state.units.has(uid)) {
        bucket.delete(uid);
      }
    }
    if (bucket.size === 0) unitsByTile.delete(tileIdx);
  };
  for (const u of state.units.values()) {
    indexUnit(u.id, hexToIndex(u, state.topology));
  }
  const hasEnemyAtIdx = (tileIdx: number, playerId: number): boolean => {
    const bucket = unitsByTile.get(tileIdx);
    if (!bucket) return false;
    for (const uid of bucket) {
      const other = state.units.get(uid);
      if (!other) continue;
      if (other.ownerId !== playerId && canAttackPlayer(state, playerId, other.ownerId)) {
        return true;
      }
    }
    return false;
  };
  const hasNonAlliedForeignAtIdx = (tileIdx: number, playerId: number): boolean => {
    const bucket = unitsByTile.get(tileIdx);
    if (!bucket) return false;
    for (const uid of bucket) {
      const other = state.units.get(uid);
      if (!other) continue;
      if (other.ownerId !== playerId && !areAllied(state, playerId, other.ownerId)) {
        return true;
      }
    }
    return false;
  };
  const hasAdjacentEnemyFast = (playerId: number, coord: HexCoord): boolean => {
    for (const n of hexNeighbors(coord, state.topology)) {
      if (hasEnemyAtIdx(hexToIndex(n, state.topology), playerId)) return true;
    }
    return false;
  };

  let stepRounds = 0;
  while (stepRounds++ < 64) {
    const stepCandidates: number[] = [];
    for (const [unitId, q] of activeQueues.entries()) {
      if (q.interrupted || q.path.length === 0) continue;
      const unit = state.units.get(unitId);
      if (!unit || unit.movesLeft <= 0 || unit.transportId != null) continue;
      stepCandidates.push(unitId);
    }
    if (stepCandidates.length === 0) break;

    stepCandidates.sort((a, b) => a - b);
    shuffleDeterministic(stepCandidates, state.rng);

    let anyMovedOrFought = false;
    for (const unitId of stepCandidates) {
      const q = activeQueues.get(unitId);
      const unit = state.units.get(unitId);
      if (!q || !unit || q.interrupted || q.path.length === 0 || unit.movesLeft <= 0) continue;

      const nextHex = q.path[0]!;
      if (
        nextHex.col < 0 ||
        nextHex.col >= state.topology.width ||
        nextHex.row < 0 ||
        nextHex.row >= state.topology.height ||
        hexDistance(unit, nextHex, state.topology) !== 1
      ) {
        q.interrupted = true;
        q.path = [];
        continue;
      }

      const prevIdx = hexToIndex(unit, state.topology);
      const nextIdx = hexToIndex(nextHex, state.topology);

      if (hasEnemyAtIdx(nextIdx, unit.ownerId)) {
        const aDef = UNIT_TYPES[unit.type];
        if (aDef.attack > 0) {
          const attackerCargoSnapshot = unit.cargoIds ? [...unit.cargoIds] : null;
          recordReject(unit.ownerId, execAttackUnit(state, unit.ownerId, unit.id, nextHex, events));
          // Sync index for attacker, cargo, and prune any dead defenders/cargo on both tiles
          const attackerAfter = state.units.get(unit.id);
          if (!attackerAfter) {
            unindexUnit(unit.id, prevIdx);
          } else {
            const curIdx = hexToIndex(attackerAfter, state.topology);
            if (curIdx !== prevIdx) {
              unindexUnit(unit.id, prevIdx);
              indexUnit(unit.id, curIdx);
              if (attackerCargoSnapshot) {
                for (const cid of attackerCargoSnapshot) {
                  unindexUnit(cid, prevIdx);
                  if (state.units.has(cid)) indexUnit(cid, curIdx);
                }
              }
            }
          }
          pruneDeadAtIdx(prevIdx);
          pruneDeadAtIdx(nextIdx);
          anyMovedOrFought = true;
        }
        q.path = [];
        q.interrupted = true;
        continue;
      }

      if (hasNonAlliedForeignAtIdx(nextIdx, unit.ownerId)) {
        q.path = [];
        q.interrupted = true;
        continue;
      }

      const cargoSnapshot = unit.cargoIds ? [...unit.cargoIds] : null;
      const moveRes = execMoveUnit(state, unit.ownerId, unit.id, nextHex, events);
      if (!moveRes.ok) {
        recordReject(unit.ownerId, moveRes);
        q.path = [];
        q.interrupted = true;
        continue;
      }

      unindexUnit(unit.id, prevIdx);
      if (state.units.has(unit.id)) {
        indexUnit(unit.id, nextIdx);
      }
      if (cargoSnapshot) {
        for (const cid of cargoSnapshot) {
          unindexUnit(cid, prevIdx);
          if (state.units.has(cid)) indexUnit(cid, nextIdx);
        }
      }

      anyMovedOrFought = true;
      q.path.shift();

      // Enemy sighting along a multi-turn goto interrupts remaining standing path after this turn
      if (q.path.length > 0 && hasAdjacentEnemyFast(unit.ownerId, unit)) {
        q.interrupted = true;
      }
    }

    if (!anyMovedOrFought) break;
  }

  // Persist uncompleted multi-turn standing orders and active automation modes
  for (const [unitId, q] of activeQueues.entries()) {
    const unit = state.units.get(unitId);
    if (!unit) continue;
    if (q.autoMode) {
      if (!q.interrupted && !hasAdjacentEnemyFast(unit.ownerId, unit)) {
        unit.standingOrder = { path: [], autoMode: q.autoMode };
      } else {
        unit.standingOrder = null;
      }
    } else if (!q.interrupted && q.path.length > 0) {
      unit.standingOrder = {
        path: [...q.path],
        ...(q.action ? { action: q.action } : {}),
      };
    } else if (
      !q.interrupted &&
      q.path.length === 0 &&
      q.action &&
      unit.movesLeft <= 0 &&
      (q.action.kind === "work_tile" || q.action.kind === "found_city")
    ) {
      // Arrived at destination with 0 moves left: carry over terminal civil action to next turn
      unit.standingOrder = { path: [], action: q.action };
    } else {
      unit.standingOrder = null;
    }
  }

  return activeQueues;
}

// =========================================================================
// PHASE 5: Tactical & Special Actions (seeded shuffle)
// =========================================================================
function resolvePhase5TacticalActions(
  state: GameState,
  activeQueues: ReadonlyMap<number, ActiveUnitQueue>,
  events: GameEvent[],
  recordReject: RejectRecorder,
): void {
  const tacticalUnits = [...activeQueues.entries()]
    .filter(([unitId, q]) => {
      if (q.interrupted || q.path.length > 0 || !q.action) return false;
      if (!state.units.has(unitId)) return false;
      return (
        q.action.kind === "attack" ||
        q.action.kind === "bombard" ||
        q.action.kind === "load" ||
        q.action.kind === "unload" ||
        q.action.kind === "paradrop" ||
        q.action.kind === "detonate_nuke" ||
        q.action.kind === "diplomat_action" ||
        q.action.kind === "establish_trade_route" ||
        q.action.kind === "establish_embassy" ||
        q.action.kind === "set_home_city"
      );
    })
    .map(([unitId]) => unitId)
    .sort((a, b) => a - b);
  shuffleDeterministic(tacticalUnits, state.rng);

  for (const unitId of tacticalUnits) {
    const unit = state.units.get(unitId);
    const q = activeQueues.get(unitId);
    if (!unit || !q?.action) continue;
    const act = q.action;
    switch (act.kind) {
      case "attack":
        recordReject(unit.ownerId, execAttackUnit(state, unit.ownerId, unit.id, act.target, events));
        break;
      case "bombard":
        recordReject(unit.ownerId, execBombardTile(state, unit.ownerId, unit.id, act.target, events));
        break;
      case "load":
        recordReject(unit.ownerId, execLoadUnit(state, unit.ownerId, unit.id, act.transportId, events));
        break;
      case "unload":
        recordReject(unit.ownerId, execUnloadUnit(state, unit.ownerId, unit.id, act.to, events));
        break;
      case "paradrop":
        recordReject(unit.ownerId, execParadropUnit(state, unit.ownerId, unit.id, act.to, events));
        break;
      case "detonate_nuke":
        recordReject(unit.ownerId, execDetonateNuke(state, unit.ownerId, unit.id, act.target, events));
        break;
      case "set_home_city":
        recordReject(unit.ownerId, execSetHomeCity(state, unit.ownerId, unit.id, events));
        break;
      case "diplomat_action":
        recordReject(
          unit.ownerId,
          execDiplomatAction(
            state,
            unit.ownerId,
            unit.id,
            act.action,
            {
              targetCityId: act.targetCityId,
              targetUnitId: act.targetUnitId,
              targetTechId: act.targetTechId,
              targetBuildingId: act.targetBuildingId,
            },
            events,
          ),
        );
        break;
      case "establish_trade_route":
        recordReject(unit.ownerId, execEstablishTradeRoute(state, unit.ownerId, unit.id, act.targetCityId, events));
        break;
      case "establish_embassy":
        recordReject(unit.ownerId, execEstablishEmbassy(state, unit.ownerId, unit.id, act.targetCityId, events));
        break;
    }
  }
}

// =========================================================================
// PHASE 6: City Founding, Worker Tasks & Fortify (seeded shuffle)
// =========================================================================
function resolvePhase6CivilActions(
  state: GameState,
  activeQueues: ReadonlyMap<number, ActiveUnitQueue>,
  events: GameEvent[],
  recordReject: RejectRecorder,
): void {
  const civilUnits = [...activeQueues.entries()]
    .filter(([unitId, q]) => {
      if (q.interrupted || q.path.length > 0 || !q.action) return false;
      if (!state.units.has(unitId)) return false;
      return (
        q.action.kind === "found_city" ||
        q.action.kind === "work_tile" ||
        q.action.kind === "fortify" ||
        q.action.kind === "skip"
      );
    })
    .map(([unitId]) => unitId)
    .sort((a, b) => a - b);
  shuffleDeterministic(civilUnits, state.rng);

  for (const unitId of civilUnits) {
    const unit = state.units.get(unitId);
    const q = activeQueues.get(unitId);
    if (!unit || !q?.action) continue;
    const act = q.action;
    if (act.kind === "found_city") {
      if (unit.movesLeft <= 0 && unit.standingOrder?.action?.kind === "found_city") continue;
      recordReject(unit.ownerId, execFoundCity(state, unit.ownerId, unit.id, act.name, events));
    } else if (act.kind === "work_tile") {
      if (unit.movesLeft <= 0 && unit.standingOrder?.action?.kind === "work_tile") continue;
      recordReject(unit.ownerId, execWorkTile(state, unit.ownerId, unit.id, act.task));
    } else if (act.kind === "fortify") {
      recordReject(unit.ownerId, execFortifyUnit(state, unit.ownerId, unit.id));
    } else if (act.kind === "skip") {
      unit.movesLeft = 0;
    }
  }
}

// =========================================================================
// PHASE 7: End-of-Turn World Advancement
// =========================================================================
function resolvePhase7WorldAdvancement(state: GameState, playerIds: readonly number[], events: GameEvent[]): void {
  const cityCtx = createCityTurnContext(state);
  const contestedWonderWinners = resolveContestedWonders(state, cityCtx);

  for (const pid of playerIds) {
    const player = state.players.get(pid)!;
    if (!player.alive) continue;

    // Anarchy countdown
    if (player.government === "anarchy") {
      player.anarchyTurnsLeft = Math.max(0, player.anarchyTurnsLeft - 1);
      if (player.anarchyTurnsLeft === 0 && player.targetGovernment) {
        player.government = player.targetGovernment;
        player.targetGovernment = null;
        clampRatesForGovernment(player);
        events.push({ type: "government_changed", playerId: pid, government: player.government });
      }
    }

    // Cities
    const playerCities = [...state.cities.values()].filter((c) => c.ownerId === pid).sort((a, b) => a.id - b.id);
    for (const city of playerCities) {
      events.push(
        ...processCityTurn(state, city, player, contestedWonderWinners, cityCtx, { deferBorderRecompute: true }),
      );
    }

    // Mixed gold upkeep step 2: lump-sum unit gold upkeep across empire
    events.push(...processEmpireUnitGoldUpkeep(state, player, cityCtx));

    // Research completion
    if (!player.currentResearch && player.researchGoal) {
      player.currentResearch = getNextTechForGoal(player.researchGoal, player.knownTechs);
    }
    if (player.currentResearch) {
      const catchupDisc = getTechCatchupDiscount(state, pid, player.currentResearch);
      const leakDisc = getEmbassyTechLeakDiscount(state, pid, player.currentResearch);
      const cost = getTechBulbCost(player.currentResearch, player.knownTechs.size, Math.max(catchupDisc, leakDisc));
      if (player.researchBulbs >= cost) {
        const researched = player.currentResearch;
        player.researchBulbs -= cost;
        player.knownTechs.add(researched);
        events.push({ type: "tech_researched", playerId: pid, techId: researched });

        if (player.researchGoal === researched) {
          player.researchGoal = null;
        }
        player.currentResearch = player.researchGoal
          ? getNextTechForGoal(player.researchGoal, player.knownTechs)
          : null;
      }
    }

    // Refresh units, advance worker tasks, air fuel/heli attrition, and heal resting units
    const ownedUnits = [...state.units.values()].filter((u) => u.ownerId === pid).sort((a, b) => a.id - b.id);

    // Pre-compute pooled cooperative worker labor per (tileIdx, ownerId, taskKind)
    const pooledWorkGroups = new Map<string, { totalSpeed: number; minTurns: number; applied: boolean }>();
    for (const u of ownedUnits) {
      if (!u.workerTask) continue;
      const key = `${hexToIndex(u, state.topology)}:${u.ownerId}:${u.workerTask.kind}`;
      const speed = UNIT_TYPES[u.type].workSpeedMultiplier ?? 1;
      const existing = pooledWorkGroups.get(key);
      if (!existing) {
        pooledWorkGroups.set(key, {
          totalSpeed: speed,
          minTurns: u.workerTask.turnsRemaining,
          applied: false,
        });
      } else {
        existing.totalSpeed += speed;
        if (u.workerTask.turnsRemaining < existing.minTurns) {
          existing.minTurns = u.workerTask.turnsRemaining;
        }
      }
    }

    for (const unit of ownedUnits) {
      if (!state.units.has(unit.id)) continue;
      const uDef = UNIT_TYPES[unit.type];

      if (uDef.fuel > 0) {
        if (isAirRefuelPoint(state, unit)) {
          unit.fuelLeft = uDef.fuel;
        } else {
          const remaining = (unit.fuelLeft ?? uDef.fuel) - 1;
          if (remaining <= 0) {
            const coord = { col: unit.col, row: unit.row };
            removeUnitAndCargo(state, unit.id);
            events.push({ type: "unit_crashed_fuel", unitId: unit.id, ownerId: pid, coord });
            continue;
          }
          unit.fuelLeft = remaining;
        }
      }

      if (uDef.unitClass === "heli" && !isAirRefuelPoint(state, unit)) {
        const loss = Math.max(1, Math.floor(uDef.hitpoints * 0.1));
        unit.hp = Math.max(1, unit.hp - loss);
      }

      if (unit.workerTask) {
        const workKey = `${hexToIndex(unit, state.topology)}:${unit.ownerId}:${unit.workerTask.kind}`;
        const workGroup = pooledWorkGroups.get(workKey)!;
        const nextTurns = workGroup.minTurns - workGroup.totalSpeed;
        if (nextTurns <= 0) {
          if (!workGroup.applied) {
            workGroup.applied = true;
            const tile = state.tiles[hexToIndex(unit, state.topology)]!;
            const kind = unit.workerTask.kind;
            if (kind === "clear_terrain") {
              const nextTerrain = TERRAIN_TRANSFORMS[tile.terrain].clearResult;
              if (nextTerrain) {
                tile.terrain = nextTerrain;
                events.push({
                  type: "terrain_transformed",
                  coord: { col: unit.col, row: unit.row },
                  newTerrain: nextTerrain,
                });
              }
            } else if (kind === "plant_forest") {
              const nextTerrain = TERRAIN_TRANSFORMS[tile.terrain].plantResult;
              if (nextTerrain) {
                tile.terrain = nextTerrain;
                tile.extras.delete("irrigation");
                tile.extras.delete("farmland");
                events.push({
                  type: "terrain_transformed",
                  coord: { col: unit.col, row: unit.row },
                  newTerrain: nextTerrain,
                });
              }
            } else if (kind === "transform_terrain") {
              const nextTerrain = TERRAIN_TRANSFORMS[tile.terrain].transformResult;
              if (nextTerrain) {
                tile.terrain = nextTerrain;
                events.push({
                  type: "terrain_transformed",
                  coord: { col: unit.col, row: unit.row },
                  newTerrain: nextTerrain,
                });
              }
            } else if (kind === "clean_pollution") {
              tile.extras.delete("pollution");
            } else if (kind === "clean_fallout") {
              tile.extras.delete("fallout");
            } else {
              tile.extras.add(kind);
              if (kind === "fortress" || kind === "airbase" || kind === "buoy") {
                tile.fortressOwnerId = unit.ownerId;
              }
              events.push({
                type: "tile_improved",
                coord: { col: unit.col, row: unit.row },
                extra: kind,
              });
            }
          }
          unit.workerTask = null;
        } else {
          unit.workerTask = { ...unit.workerTask, turnsRemaining: nextTurns };
        }
      } else if (
        !unit.actedThisTurn &&
        unit.hp < uDef.hitpoints &&
        (uDef.unitClass !== "heli" || isAirRefuelPoint(state, unit))
      ) {
        const city = findCityAt(state, unit);
        const tile = state.tiles[hexToIndex(unit, state.topology)]!;
        const fullCityHeal =
          city &&
          city.ownerId === pid &&
          ((isLandClass(uDef.unitClass) &&
            (cityHasActiveBuilding(state, city, "barracks") ||
              cityHasActiveBuilding(state, city, "barracks_ii") ||
              cityHasActiveBuilding(state, city, "barracks_iii") ||
              hasActiveWonder(state, pid, "sun_tzus_war_academy"))) ||
            (isSeaClass(uDef.unitClass) && city.buildings.has("port_facility")) ||
            (isAirClass(uDef.unitClass) && city.buildings.has("airport")));
        const healAmount =
          city && city.ownerId === pid
            ? fullCityHeal
              ? uDef.hitpoints
              : Math.ceil(uDef.hitpoints * 0.35)
            : isLandClass(uDef.unitClass) && (tile.extras.has("fortress") || tile.extras.has("airbase"))
              ? Math.ceil((uDef.hitpoints * FORTRESS_HEAL_PCT) / 100)
              : Math.ceil(uDef.hitpoints * (unit.fortified ? 0.2 : 0.1));
        unit.hp = Math.min(uDef.hitpoints, unit.hp + healAmount);
      }

      const effectiveMove = getEffectiveMoveRate(state, player, unit.type);
      unit.movesLeft = unit.workerTask ? 0 : effectiveMove * SINGLE_MOVE;
      unit.actedThisTurn = false;
      unit.paradroppedThisTurn = false;
    }

    applyTurnStartWonderEffects(state, player, events);
    player.turnReady = false;
  }

  advanceDiplomacyTurn(state, events);
  processClimateDegradation(state, events);
  ensureCityCenterInfra(state);
  recomputeBorders(state);
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid)!;
    if (p.alive) recomputePlayerVision(state, pid);
  }
  if (state.players.has(0)) {
    recomputePlayerVision(state, 0);
  }
  checkFirstContacts(state, events);

  state.turn += 1;
  checkEliminationAndVictory(state, events);
  recordTurnSnapshot(state);

  if (!state.gameOver) {
    events.push({ type: "turn_started", turn: state.turn });
  }
}

/**
 * Deterministic 7-phase Dominions-style WeGo simultaneous turn resolution.
 *
 * Phases:
 * 1. Diplomacy & Empire/City Administration
 * 2. Economic Spending (Rush-Buy & Unit Upgrades)
 * 3. Embarkation (`load`)
 * 4. Interleaved Step-by-Step Movement & Combat (seeded shuffle per step)
 * 5. Tactical & Special Actions (attack, bombard, unload, paradrop, nuke, spy, trade, embassy)
 * 6. City Founding, Worker Tasks & Fortify (seeded shuffle)
 * 7. End-of-Turn World Advancement (cities, wonders, upkeep, research, healing, borders, vision, turn++)
 */
export function resolveTurn(state: GameState, ordersByPlayer: ReadonlyMap<number, TurnOrders>): TurnResolutionResult {
  const events: GameEvent[] = [];
  const rejectedByPlayer = new Map<number, string[]>();
  const recordReject: RejectRecorder = (playerId, res) => {
    if (res.ok) return;
    const list = rejectedByPlayer.get(playerId) ?? [];
    list.push(res.reason);
    rejectedByPlayer.set(playerId, list);
  };

  if (state.gameOver) {
    return { events, rejectedOrders: rejectedByPlayer };
  }

  const alivePlayerIds = state.playerOrder.filter((pid) => state.players.get(pid)?.alive).sort((a, b) => a - b);
  ensureCityCenterInfra(state);

  // Shuffle player resolution order in Phases 1, 2, and 7 for WeGo fairness on simultaneous collisions
  const phase1Order = shuffleDeterministic([...alivePlayerIds], state.rng);
  resolvePhase1Admin(state, phase1Order, ordersByPlayer, events, recordReject);

  const phase2Order = shuffleDeterministic([...alivePlayerIds], state.rng);
  resolvePhase2Economics(state, phase2Order, ordersByPlayer, events, recordReject);

  // Build lookup of submitted UnitOrder per unitId
  const submittedUnitOrders = new Map<number, { playerId: number; order: UnitOrder }>();
  for (const pid of alivePlayerIds) {
    const orders = ordersByPlayer.get(pid);
    if (!orders) continue;
    for (const uo of orders.units) {
      const u = state.units.get(uo.unitId);
      if (u && u.ownerId === pid) {
        submittedUnitOrders.set(uo.unitId, { playerId: pid, order: uo });
      }
    }
  }

  resolvePhase3Embarkation(state, submittedUnitOrders, events, recordReject);
  const activeQueues = resolvePhase4MovementAndCombat(state, submittedUnitOrders, events, recordReject);
  resolvePhase5TacticalActions(state, activeQueues, events, recordReject);
  resolvePhase6CivilActions(state, activeQueues, events, recordReject);

  // PHASE 6b: Engine-Owned Barbarian AI & Uprisings (playerId = 0)
  processBarbarianTurn(state, events);

  const phase7Order = shuffleDeterministic([...alivePlayerIds], state.rng);
  resolvePhase7WorldAdvancement(state, phase7Order, events);

  return { events, rejectedOrders: rejectedByPlayer };
}
