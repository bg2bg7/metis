import {
  BUILDINGS,
  canResearchTech,
  FORTRESS_BUILD_TURNS,
  FORTRESS_HEAL_PCT,
  FORTRESS_TECH_REQ,
  getAvailableTechs,
  getMissingPrereqChain,
  getNextTechForGoal,
  getRushBuyCost,
  getTechBulbCost,
  getUnitUpgradeCost,
  getUpgradeTarget,
  GOVERNMENTS,
  hexDistance,
  hexToIndex,
  isAirClass,
  isLandClass,
  isSeaClass,
  SINGLE_MOVE,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  TILE_EXTRAS,
  UNIT_TYPES,
  type BuildingId,
  type GovernmentId,
  type HexCoord,
  type TechId,
} from "@arete/shared";
import { recomputeBorders } from "./borders";
import {
  assignCityWorkers,
  canFoundCityAt,
  clampRatesForGovernment,
  getWorkableTileIndices,
  processCityTurn,
  processEmpireUnitGoldUpkeep,
  reconcileCityCitizens,
} from "./city";
import {
  advanceDiplomacyTurn,
  areAllied,
  canAttackPlayer,
  cancelTradeRoutesBetween,
  checkFirstContacts,
  executeTreaty,
  getDiplomaticRelation,
  getEmbassyTechLeakDiscount,
  installTradeRoute,
  pruneInvalidTradeRoutesForCity,
  setDiplomaticRelation,
} from "./diplomacy";
import {
  canUnitAttackTarget,
  findCityAt,
  resolveBombard,
  resolveCombat,
  resolveNuclearStrike,
  selectBestDefender,
} from "./combat";
import { executeDiplomatAction } from "./espionage";
import { getStepMoveCost } from "./pathfinding";
import type {
  CitySpecialists,
  DiplomatActionKind,
  GameEvent,
  GameState,
  ProductionTarget,
  TreatyClause,
  UnitState,
  WorkerTaskKind,
} from "./state";
import { recomputePlayerVision } from "./visibility";
import {
  applyTurnStartWonderEffects,
  canBuildBuildingInCity,
  canBuildUnitInCity,
  cityHasActiveBuilding,
  getEffectiveMoveRate,
  hasActiveWonder,
} from "./wonders";

export type GameCommand =
  | { readonly type: "move_unit"; readonly unitId: number; readonly to: HexCoord }
  | { readonly type: "attack_unit"; readonly unitId: number; readonly target: HexCoord }
  | { readonly type: "bombard_tile"; readonly unitId: number; readonly target: HexCoord }
  | { readonly type: "fortify_unit"; readonly unitId: number }
  | { readonly type: "found_city"; readonly unitId: number; readonly name?: string }
  | { readonly type: "work_tile"; readonly unitId: number; readonly task: WorkerTaskKind }
  | { readonly type: "load_unit"; readonly unitId: number; readonly transportId: number }
  | { readonly type: "unload_unit"; readonly unitId: number; readonly to: HexCoord }
  | { readonly type: "paradrop_unit"; readonly unitId: number; readonly to: HexCoord }
  | { readonly type: "detonate_nuke"; readonly unitId: number; readonly target: HexCoord }
  | { readonly type: "upgrade_unit"; readonly unitId: number }
  | { readonly type: "buy_production"; readonly cityId: number }
  | {
      readonly type: "diplomat_action";
      readonly unitId: number;
      readonly action: DiplomatActionKind;
      readonly targetCityId?: number;
      readonly targetUnitId?: number;
      readonly targetTechId?: TechId;
      readonly targetBuildingId?: BuildingId;
    }
  | { readonly type: "establish_trade_route"; readonly unitId: number; readonly targetCityId: number }
  | { readonly type: "establish_embassy"; readonly unitId: number; readonly targetCityId: number }
  | { readonly type: "skip_unit"; readonly unitId: number }
  | { readonly type: "set_city_production"; readonly cityId: number; readonly production: ProductionTarget }
  | {
      readonly type: "set_city_build_queue";
      readonly cityId: number;
      readonly production: ProductionTarget;
      readonly buildQueue: readonly ProductionTarget[];
    }
  | { readonly type: "set_city_workers"; readonly cityId: number; readonly tileIndices: readonly number[] | null }
  | { readonly type: "set_city_specialists"; readonly cityId: number; readonly specialists: Readonly<CitySpecialists> }
  | { readonly type: "set_research"; readonly techId: TechId }
  | { readonly type: "set_research_goal"; readonly techId: TechId | null }
  | { readonly type: "set_tax_rates"; readonly tax: number; readonly luxury: number; readonly science: number }
  | { readonly type: "start_revolution"; readonly targetGovernment: Exclude<GovernmentId, "anarchy"> }
  | { readonly type: "propose_treaty"; readonly toPlayerId: number; readonly clauses: readonly TreatyClause[] }
  | { readonly type: "respond_treaty"; readonly treatyId: number; readonly accept: boolean }
  | { readonly type: "declare_war"; readonly targetPlayerId: number }
  | { readonly type: "end_turn" };

export type CommandResult =
  | { readonly ok: true; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly reason: string };

function hasNonAlliedForeignUnitsAt(state: GameState, coord: HexCoord, playerId: number): boolean {
  for (const u of state.units.values()) {
    if (u.ownerId !== playerId && !areAllied(state, playerId, u.ownerId) && u.col === coord.col && u.row === coord.row) {
      return true;
    }
  }
  return false;
}

function hasEnemyUnitsAt(state: GameState, coord: HexCoord, playerId: number): boolean {
  for (const u of state.units.values()) {
    if (u.ownerId !== playerId && canAttackPlayer(state, playerId, u.ownerId) && u.col === coord.col && u.row === coord.row) {
      return true;
    }
  }
  return false;
}

function getOwnedUnit(state: GameState, playerId: number, unitId: number): UnitState | null {
  const unit = state.units.get(unitId);
  if (!unit || unit.ownerId !== playerId) return null;
  return unit;
}

function detachFromTransport(state: GameState, unit: UnitState): void {
  if (unit.transportId != null) {
    const tr = state.units.get(unit.transportId);
    if (tr?.cargoIds) {
      tr.cargoIds = tr.cargoIds.filter((id) => id !== unit.id);
    }
    unit.transportId = null;
  }
}

function removeUnitAndCargo(state: GameState, unitId: number): void {
  const unit = state.units.get(unitId);
  if (!unit) return;
  detachFromTransport(state, unit);
  if (unit.cargoIds && unit.cargoIds.length > 0) {
    for (const cid of [...unit.cargoIds]) {
      state.units.delete(cid);
    }
    unit.cargoIds = [];
  }
  state.units.delete(unitId);
}

function syncTransportCargo(state: GameState, transport: UnitState): void {
  if (!transport.cargoIds || transport.cargoIds.length === 0) return;
  for (const cid of transport.cargoIds) {
    const cargo = state.units.get(cid);
    if (cargo) {
      cargo.col = transport.col;
      cargo.row = transport.row;
    }
  }
}

function isAirRefuelPoint(state: GameState, unit: UnitState): boolean {
  const city = findCityAt(state, unit);
  if (city && (city.ownerId === unit.ownerId || areAllied(state, unit.ownerId, city.ownerId))) {
    return true;
  }
  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  if (tile.extras.has("airbase")) return true;
  for (const other of state.units.values()) {
    if (
      other.id !== unit.id &&
      other.col === unit.col &&
      other.row === unit.row &&
      (other.ownerId === unit.ownerId || areAllied(state, unit.ownerId, other.ownerId))
    ) {
      const oDef = UNIT_TYPES[other.type];
      if (oDef.cargoCapacity > 0 && oDef.cargoClasses?.includes(UNIT_TYPES[unit.type].unitClass)) {
        return true;
      }
    }
  }
  return false;
}

function transferCityWonders(state: GameState, cityId: number, newOwnerId: number): void {
  for (const [bId, info] of state.builtWonders.entries()) {
    if (info.cityId === cityId) {
      state.builtWonders.set(bId, { cityId, ownerId: newOwnerId });
    }
  }
}

function checkEliminationAndVictory(state: GameState, events: GameEvent[]): void {
  const alivePlayers: number[] = [];
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid)!;
    if (!p.alive) continue;

    let hasCityOrUnit = false;
    for (const c of state.cities.values()) {
      if (c.ownerId === pid) {
        hasCityOrUnit = true;
        break;
      }
    }
    if (!hasCityOrUnit) {
      for (const u of state.units.values()) {
        if (u.ownerId === pid) {
          hasCityOrUnit = true;
          break;
        }
      }
    }

    if (!hasCityOrUnit) {
      p.alive = false;
      p.turnEnded = true;
      events.push({ type: "player_eliminated", playerId: pid });
    } else {
      alivePlayers.push(pid);
    }
  }

  if (alivePlayers.length <= 1 && state.playerOrder.length > 1) {
    state.gameOver = true;
    state.winnerId = alivePlayers[0] ?? null;
    events.push({ type: "game_over", winnerId: state.winnerId });
  } else if (state.turn > state.config.maxTurns) {
    state.gameOver = true;
    // Tie-break by cities * 10 + total population + techs * 5
    let bestPid: number | null = null;
    let bestScore = -1;
    for (const pid of alivePlayers) {
      const p = state.players.get(pid)!;
      let score = p.knownTechs.size * 5;
      for (const c of state.cities.values()) {
        if (c.ownerId === pid) score += 10 + c.size;
      }
      if (score > bestScore) {
        bestScore = score;
        bestPid = pid;
      }
    }
    state.winnerId = bestPid;
    events.push({ type: "game_over", winnerId: state.winnerId });
  }
}

function advanceFullTurn(state: GameState, events: GameEvent[]): void {
  // Process each alive player's cities, workers, research, and anarchy
  for (const pid of state.playerOrder) {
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
    const playerCities = [...state.cities.values()]
      .filter((c) => c.ownerId === pid)
      .sort((a, b) => a.id - b.id);
    for (const city of playerCities) {
      events.push(...processCityTurn(state, city, player));
    }

    // Mixed gold upkeep step 2: lump-sum unit gold upkeep across empire
    events.push(...processEmpireUnitGoldUpkeep(state, player));

    // Research completion
    if (!player.currentResearch) {
      if (player.researchGoal) {
        player.currentResearch = getNextTechForGoal(player.researchGoal, player.knownTechs);
      }
      if (!player.currentResearch) {
        const avail = getAvailableTechs(player.knownTechs);
        if (avail.length > 0) player.currentResearch = avail[0]!;
      }
    }
    if (player.currentResearch) {
      const leakDisc = getEmbassyTechLeakDiscount(state, pid, player.currentResearch);
      const cost = getTechBulbCost(player.currentResearch, player.knownTechs.size, leakDisc);
      if (player.researchBulbs >= cost) {
        const researched = player.currentResearch;
        player.researchBulbs -= cost;
        player.knownTechs.add(researched);
        events.push({ type: "tech_researched", playerId: pid, techId: researched });

        if (player.researchGoal === researched) {
          player.researchGoal = null;
        }
        if (player.researchGoal) {
          player.currentResearch = getNextTechForGoal(player.researchGoal, player.knownTechs);
        } else {
          const avail = getAvailableTechs(player.knownTechs);
          player.currentResearch = avail[0] ?? null;
        }
      }
    }

    // Refresh units, advance worker tasks, handle air fuel/heli attrition, and heal resting units
    const ownedUnits = [...state.units.values()]
      .filter((u) => u.ownerId === pid)
      .sort((a, b) => a.id - b.id);

    for (const unit of ownedUnits) {
      if (!state.units.has(unit.id)) continue;
      const uDef = UNIT_TYPES[unit.type];

      // Air / Missile fuel check at end of turn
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

      // Helicopter loses 10% max HP per turn outside friendly city/airbase/carrier (min 1 HP)
      if (uDef.unitClass === "heli" && !isAirRefuelPoint(state, unit)) {
        const loss = Math.max(1, Math.floor(uDef.hitpoints * 0.1));
        unit.hp = Math.max(1, unit.hp - loss);
      }

      if (unit.workerTask) {
        const nextTurns = unit.workerTask.turnsRemaining - 1;
        if (nextTurns <= 0) {
          const tile = state.tiles[hexToIndex(unit, state.topology)]!;
          const kind = unit.workerTask.kind;
          if (kind === "clear_terrain") {
            const nextTerrain = TERRAIN_TRANSFORMS[tile.terrain].clearResult;
            if (nextTerrain) {
              tile.terrain = nextTerrain;
              events.push({ type: "terrain_transformed", coord: { col: unit.col, row: unit.row }, newTerrain: nextTerrain });
            }
          } else if (kind === "plant_forest") {
            const nextTerrain = TERRAIN_TRANSFORMS[tile.terrain].plantResult;
            if (nextTerrain) {
              tile.terrain = nextTerrain;
              tile.extras.delete("irrigation");
              tile.extras.delete("farmland");
              events.push({ type: "terrain_transformed", coord: { col: unit.col, row: unit.row }, newTerrain: nextTerrain });
            }
          } else if (kind === "transform_terrain") {
            const nextTerrain = TERRAIN_TRANSFORMS[tile.terrain].transformResult;
            if (nextTerrain) {
              tile.terrain = nextTerrain;
              events.push({ type: "terrain_transformed", coord: { col: unit.col, row: unit.row }, newTerrain: nextTerrain });
            }
          } else if (kind === "clean_pollution") {
            tile.extras.delete("pollution");
          } else if (kind === "clean_fallout") {
            tile.extras.delete("fallout");
          } else {
            tile.extras.add(kind);
            if (kind === "fortress" || kind === "airbase" || kind === "buoy") {
              tile.fortressOwnerId = unit.ownerId;
              recomputeBorders(state);
            }
            events.push({
              type: "tile_improved",
              coord: { col: unit.col, row: unit.row },
              extra: kind,
            });
          }
          unit.workerTask = null;
        } else {
          unit.workerTask = { ...unit.workerTask, turnsRemaining: nextTurns };
        }
      } else if (!unit.actedThisTurn && unit.hp < uDef.hitpoints && (uDef.unitClass !== "heli" || isAirRefuelPoint(state, unit))) {
        const city = findCityAt(state, unit);
        const tile = state.tiles[hexToIndex(unit, state.topology)]!;
        const fullCityHeal =
          city &&
          city.ownerId === pid &&
          ((isLandClass(uDef.unitClass) &&
            (cityHasActiveBuilding(state, city, "barracks") ||
              cityHasActiveBuilding(state, city, "barracks_ii") ||
              cityHasActiveBuilding(state, city, "barracks_iii"))) ||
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

    // Turn-start Wonder hooks (Leonardo's Workshop, Great Library, United Nations)
    applyTurnStartWonderEffects(state, player, events);

    player.turnEnded = false;
  }

  advanceDiplomacyTurn(state, events);
  recomputeBorders(state);
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid)!;
    if (p.alive) recomputePlayerVision(state, pid);
  }
  checkFirstContacts(state, events);

  state.turn += 1;
  checkEliminationAndVictory(state, events);

  if (!state.gameOver) {
    if (state.config.turnMode === "alternating") {
      const firstAlive = state.playerOrder.find((pid) => state.players.get(pid)!.alive) ?? null;
      state.activePlayerId = firstAlive;
    } else {
      state.activePlayerId = null;
    }
    events.push({ type: "turn_started", turn: state.turn, activePlayerId: state.activePlayerId });
  }
}

export function applyCommand(state: GameState, playerId: number, cmd: GameCommand): CommandResult {
  if (state.gameOver) {
    return { ok: false, reason: "Game is already over" };
  }

  const player = state.players.get(playerId);
  if (!player || !player.alive) {
    return { ok: false, reason: "Player is not active" };
  }

  if (state.config.turnMode === "alternating" && state.activePlayerId !== playerId) {
    return { ok: false, reason: "Not your turn" };
  }

  if (state.config.turnMode === "simultaneous" && player.turnEnded && cmd.type !== "end_turn") {
    return { ok: false, reason: "Turn already ended" };
  }

  const events: GameEvent[] = [];

  switch (cmd.type) {
    case "move_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };
      if (hexDistance(unit, cmd.to, state.topology) !== 1) {
        return { ok: false, reason: "Destination must be an adjacent hex" };
      }

      if (unit.transportId != null) {
        return { ok: false, reason: "Unit is embarked; use unload_unit to disembark" };
      }

      const fromIdx = hexToIndex(unit, state.topology);
      const toIdx = hexToIndex(cmd.to, state.topology);
      const fromTile = state.tiles[fromIdx];
      const toTile = state.tiles[toIdx];
      if (!fromTile || !toTile) return { ok: false, reason: "Out of bounds" };

      if (hasNonAlliedForeignUnitsAt(state, cmd.to, playerId)) {
        return { ok: false, reason: "Tile occupied by foreign unit" };
      }

      const cityAtDest = findCityAt(state, cmd.to);
      const hasFriendlyCity =
        cityAtDest !== null && (cityAtDest.ownerId === playerId || areAllied(state, playerId, cityAtDest.ownerId));
      const cost = getStepMoveCost(
        unit.type,
        fromTile,
        { terrain: toTile.terrain, extras: toTile.extras, hasFriendlyCity },
        { hasLighthouse: hasActiveWonder(state, playerId, "lighthouse") },
      );
      if (!Number.isFinite(cost)) {
        return { ok: false, reason: `Terrain ${toTile.terrain} is impassable for ${unit.type}` };
      }

      // Check empty foreign city entry / capture
      const foreignCity = cityAtDest;
      if (foreignCity && foreignCity.ownerId !== playerId) {
        if (!areAllied(state, playerId, foreignCity.ownerId)) {
          if (!canAttackPlayer(state, playerId, foreignCity.ownerId)) {
            return { ok: false, reason: "Cannot enter a non-allied foreign city during peace/cease-fire" };
          }
          const uDef = UNIT_TYPES[unit.type];
          if (uDef.noCityCapture || uDef.attack <= 0) {
            return { ok: false, reason: `${unit.type} cannot capture cities` };
          }
          const oldOwnerId = foreignCity.ownerId;
          foreignCity.ownerId = playerId;
          foreignCity.size = Math.max(1, foreignCity.size - 1);
          foreignCity.manualWorkers = false;
          foreignCity.disorderTurns = 0;
          transferCityWonders(state, foreignCity.id, playerId);
          pruneInvalidTradeRoutesForCity(state, foreignCity, events);
          assignCityWorkers(state, foreignCity);
          recomputeBorders(state);
          events.push({ type: "city_captured", cityId: foreignCity.id, oldOwnerId, newOwnerId: playerId });
          recomputePlayerVision(state, oldOwnerId);
        }
      }

      const from = { col: unit.col, row: unit.row };
      unit.col = cmd.to.col;
      unit.row = cmd.to.row;
      unit.movesLeft = Math.max(0, unit.movesLeft - cost);
      unit.fortified = false;
      unit.workerTask = null;
      unit.actedThisTurn = true;

      // Sync any cargo aboard this transport
      syncTransportCargo(state, unit);

      // Refuel air unit immediately on reaching a refuel point
      const uDefMove = UNIT_TYPES[unit.type];
      if (uDefMove.fuel > 0 && isAirRefuelPoint(state, unit)) {
        unit.fuelLeft = uDefMove.fuel;
      }

      // Entering an empty enemy fortress/airbase captures its ownership
      if ((toTile.extras.has("fortress") || toTile.extras.has("airbase")) && toTile.fortressOwnerId !== playerId) {
        toTile.fortressOwnerId = playerId;
        recomputeBorders(state);
      }

      events.push({ type: "unit_moved", unitId: unit.id, from, to: cmd.to });
      recomputePlayerVision(state, playerId);
      checkFirstContacts(state, events);
      checkEliminationAndVictory(state, events);
      return { ok: true, events };
    }

    case "attack_unit": {
      const attacker = getOwnedUnit(state, playerId, cmd.unitId);
      if (!attacker) return { ok: false, reason: "Unit not found" };
      if (attacker.movesLeft <= 0) return { ok: false, reason: "No movement points left" };
      if (hexDistance(attacker, cmd.target, state.topology) !== 1) {
        return { ok: false, reason: "Target must be an adjacent hex" };
      }

      const aDef = UNIT_TYPES[attacker.type];
      if (aDef.attack <= 0) return { ok: false, reason: `${attacker.type} cannot attack` };

      // Nuclear weapon triggers nuclear detonation
      if (aDef.isNuclear) {
        resolveNuclearStrike(state, attacker, cmd.target, events);
        for (const pid of state.playerOrder) {
          if (state.players.get(pid)?.alive) recomputePlayerVision(state, pid);
        }
        checkEliminationAndVictory(state, events);
        return { ok: true, events };
      }

      const defender = selectBestDefender(state, cmd.target, playerId, attacker);
      if (!defender) return { ok: false, reason: "No enemy unit on target hex" };
      if (!canAttackPlayer(state, playerId, defender.ownerId)) {
        return { ok: false, reason: "Cannot attack a nation you are not at war with" };
      }
      const legalAttack = canUnitAttackTarget(state, attacker, defender);
      if (!legalAttack.ok) return legalAttack;

      const defenderOwnerId = defender.ownerId;
      attacker.fortified = false;
      attacker.workerTask = null;
      attacker.actedThisTurn = true;

      const result = resolveCombat(state, attacker, defender);
      attacker.movesLeft = Math.max(0, attacker.movesLeft - SINGLE_MOVE);

      events.push({
        type: "combat_resolved",
        attackerId: attacker.id,
        defenderId: defender.id,
        attackerWon: result.attackerWon,
        attackerHpLeft: result.attackerHpLeft,
        defenderHpLeft: result.defenderHpLeft,
        coord: cmd.target,
      });

      if (result.attackerWon) {
        // killstack = false: only the losing defender (and its embarked cargo if a transport) is removed
        removeUnitAndCargo(state, defender.id);

        if (aDef.isMissile) {
          // One-shot missiles are always consumed after attacking
          removeUnitAndCargo(state, attacker.id);
        } else if (!hasEnemyUnitsAt(state, cmd.target, playerId)) {
          const enemyCity = findCityAt(state, cmd.target);
          const targetTile = state.tiles[hexToIndex(cmd.target, state.topology)]!;
          const canAdvanceOntoTile =
            isAirClass(aDef.unitClass) ||
            (isLandClass(aDef.unitClass) && !TERRAINS[targetTile.terrain].isWater) ||
            (isSeaClass(aDef.unitClass) && TERRAINS[targetTile.terrain].isWater);

          if (canAdvanceOntoTile && (!enemyCity || !aDef.noCityCapture)) {
            detachFromTransport(state, attacker);
            const from = { col: attacker.col, row: attacker.row };
            attacker.col = cmd.target.col;
            attacker.row = cmd.target.row;
            syncTransportCargo(state, attacker);
            events.push({ type: "unit_moved", unitId: attacker.id, from, to: cmd.target });
            if (enemyCity && enemyCity.ownerId !== playerId) {
              const oldOwnerId = enemyCity.ownerId;
              enemyCity.ownerId = playerId;
              enemyCity.size = Math.max(1, enemyCity.size - 1);
              enemyCity.manualWorkers = false;
              enemyCity.disorderTurns = 0;
              transferCityWonders(state, enemyCity.id, playerId);
              pruneInvalidTradeRoutesForCity(state, enemyCity, events);
              assignCityWorkers(state, enemyCity);
              recomputeBorders(state);
              events.push({ type: "city_captured", cityId: enemyCity.id, oldOwnerId, newOwnerId: playerId });
            }
            if ((targetTile.extras.has("fortress") || targetTile.extras.has("airbase")) && targetTile.fortressOwnerId !== playerId) {
              targetTile.fortressOwnerId = playerId;
              recomputeBorders(state);
            }
          }
        }
      } else {
        removeUnitAndCargo(state, attacker.id);
      }

      recomputePlayerVision(state, playerId);
      recomputePlayerVision(state, defenderOwnerId);
      checkEliminationAndVictory(state, events);
      return { ok: true, events };
    }

    case "bombard_tile": {
      const attacker = getOwnedUnit(state, playerId, cmd.unitId);
      if (!attacker) return { ok: false, reason: "Unit not found" };
      if (attacker.movesLeft <= 0) return { ok: false, reason: "No movement points left" };
      if (hexDistance(attacker, cmd.target, state.topology) !== 1) {
        return { ok: false, reason: "Bombard target must be an adjacent hex" };
      }

      const aDef = UNIT_TYPES[attacker.type];
      if (aDef.bombardRate <= 0) return { ok: false, reason: `${attacker.type} cannot bombard` };
      if (!hasEnemyUnitsAt(state, cmd.target, playerId)) {
        return { ok: false, reason: "No enemy units to bombard" };
      }

      const damagedUnitIds = resolveBombard(state, attacker, cmd.target);
      events.push({ type: "tile_bombarded", attackerId: attacker.id, coord: cmd.target, damagedUnitIds });
      return { ok: true, events };
    }

    case "fortify_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      if (!isLandClass(UNIT_TYPES[unit.type].unitClass)) {
        return { ok: false, reason: "Only land units can fortify" };
      }
      unit.fortified = true;
      unit.workerTask = null;
      unit.movesLeft = 0;
      return { ok: true, events };
    }

    case "found_city": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      if (!UNIT_TYPES[unit.type].canFoundCity) {
        return { ok: false, reason: `${unit.type} cannot found cities` };
      }
      if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

      const coord = { col: unit.col, row: unit.row };
      const valid = canFoundCityAt(state, coord);
      if (!valid.ok) return valid;

      player.cityNameCounter += 1;
      const cityName = cmd.name ?? `${player.name} City ${player.cityNameCounter}`;
      const isFirstCity = ![...state.cities.values()].some((c) => c.ownerId === playerId);

      const city = {
        id: state.nextCityId++,
        name: cityName,
        ownerId: playerId,
        col: coord.col,
        row: coord.row,
        size: 1,
        foodStock: 0,
        shieldStock: 0,
        production: { kind: "unit" as const, id: "warriors" as const },
        buildQueue: [],
        buildings: new Set(isFirstCity ? (["palace"] as const) : []),
        workedTileIndices: [],
        specialists: { entertainer: 0, taxman: 0, scientist: 0 },
        manualWorkers: false,
        culture: 0,
        celebrating: false,
        inDisorder: false,
        disorderTurns: 0,
        tradeRoutes: [],
      };
      state.cities.set(city.id, city);
      state.units.delete(unit.id);
      assignCityWorkers(state, city);
      recomputeBorders(state);

      events.push({ type: "city_founded", cityId: city.id, ownerId: playerId, name: cityName, coord });
      recomputePlayerVision(state, playerId);
      checkFirstContacts(state, events);
      return { ok: true, events };
    }

    case "work_tile": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const uDef = UNIT_TYPES[unit.type];
      if (!uDef.canWorkTiles) {
        return { ok: false, reason: `${unit.type} cannot improve tiles` };
      }
      if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

      const tile = state.tiles[hexToIndex(unit, state.topology)]!;
      const tDef = TERRAINS[tile.terrain];
      let turns = 0;

      if (cmd.task === "road") {
        if (tile.extras.has("road")) return { ok: false, reason: "Tile already has road" };
        if (tDef.isWater) return { ok: false, reason: "Cannot build road on water" };
        turns = tDef.roadTurns;
      } else if (cmd.task === "railroad") {
        if (tile.extras.has("railroad")) return { ok: false, reason: "Tile already has railroad" };
        if (!player.knownTechs.has("railroad")) return { ok: false, reason: "Requires tech railroad" };
        if (!tile.extras.has("road")) return { ok: false, reason: "Railroad requires an existing road" };
        turns = TILE_EXTRAS.railroad.buildTurns;
      } else if (cmd.task === "maglev") {
        if (tile.extras.has("maglev")) return { ok: false, reason: "Tile already has maglev" };
        if (!player.knownTechs.has("superconductors")) return { ok: false, reason: "Requires tech superconductors" };
        if (!tile.extras.has("railroad")) return { ok: false, reason: "Maglev requires an existing railroad" };
        turns = TILE_EXTRAS.maglev.buildTurns;
      } else if (cmd.task === "irrigation") {
        if (tile.extras.has("irrigation")) return { ok: false, reason: "Tile already has irrigation" };
        if (!tDef.canIrrigate) return { ok: false, reason: `Cannot irrigate ${tile.terrain}` };
        turns = tDef.irrigationTurns;
      } else if (cmd.task === "farmland") {
        if (tile.extras.has("farmland")) return { ok: false, reason: "Tile already has farmland" };
        if (!player.knownTechs.has("refrigeration")) return { ok: false, reason: "Requires tech refrigeration" };
        if (!tile.extras.has("irrigation")) return { ok: false, reason: "Farmland requires existing irrigation" };
        turns = TILE_EXTRAS.farmland.buildTurns;
      } else if (cmd.task === "mine") {
        if (tile.extras.has("mine")) return { ok: false, reason: "Tile already has mine" };
        if (!tDef.canMine) return { ok: false, reason: `Cannot mine ${tile.terrain}` };
        turns = tDef.miningTurns;
      } else if (cmd.task === "fortress") {
        if (tile.extras.has("fortress")) return { ok: false, reason: "Tile already has fortress" };
        if (!player.knownTechs.has(FORTRESS_TECH_REQ)) {
          return { ok: false, reason: `Requires tech ${FORTRESS_TECH_REQ}` };
        }
        if (tDef.isWater) return { ok: false, reason: "Cannot build fortress on water" };
        if (tile.extras.has("river")) return { ok: false, reason: "Cannot build fortress on a river" };
        if (findCityAt(state, unit)) return { ok: false, reason: "Cannot build fortress inside a city" };
        turns = FORTRESS_BUILD_TURNS;
      } else if (cmd.task === "airbase") {
        if (tile.extras.has("airbase")) return { ok: false, reason: "Tile already has airbase" };
        if (!player.knownTechs.has("radio")) return { ok: false, reason: "Requires tech radio" };
        if (tDef.isWater) return { ok: false, reason: "Cannot build airbase on water" };
        if (findCityAt(state, unit)) return { ok: false, reason: "Cannot build airbase inside a city" };
        turns = TILE_EXTRAS.airbase.buildTurns;
      } else if (cmd.task === "buoy") {
        if (tile.extras.has("buoy")) return { ok: false, reason: "Tile already has buoy" };
        if (!player.knownTechs.has("radio")) return { ok: false, reason: "Requires tech radio" };
        if (!tDef.isWater) return { ok: false, reason: "Buoy can only be built on water" };
        turns = TILE_EXTRAS.buoy.buildTurns;
      } else if (cmd.task === "clear_terrain") {
        const spec = TERRAIN_TRANSFORMS[tile.terrain];
        if (!spec.clearResult) return { ok: false, reason: `Cannot clear ${tile.terrain}` };
        turns = spec.clearTurns;
      } else if (cmd.task === "plant_forest") {
        const spec = TERRAIN_TRANSFORMS[tile.terrain];
        if (!spec.plantResult) return { ok: false, reason: `Cannot plant forest on ${tile.terrain}` };
        turns = spec.plantTurns;
      } else if (cmd.task === "transform_terrain") {
        if (!uDef.canTransformTerrain) return { ok: false, reason: "Only Engineers can transform terrain" };
        const spec = TERRAIN_TRANSFORMS[tile.terrain];
        if (!spec.transformResult) return { ok: false, reason: `Cannot transform ${tile.terrain}` };
        turns = spec.transformTurns;
      } else if (cmd.task === "clean_pollution") {
        if (!tile.extras.has("pollution")) return { ok: false, reason: "No pollution on this tile" };
        turns = TILE_EXTRAS.pollution.buildTurns;
      } else if (cmd.task === "clean_fallout") {
        if (!tile.extras.has("fallout")) return { ok: false, reason: "No fallout on this tile" };
        turns = TILE_EXTRAS.fallout.buildTurns;
      }

      const speed = uDef.workSpeedMultiplier ?? 1;
      const adjustedTurns = Math.max(1, Math.ceil(turns / speed));
      unit.workerTask = { kind: cmd.task, turnsRemaining: adjustedTurns };
      unit.movesLeft = 0;
      unit.actedThisTurn = true;
      return { ok: true, events };
    }

    case "load_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      const transport = getOwnedUnit(state, playerId, cmd.transportId);
      if (!unit || !transport) return { ok: false, reason: "Unit or transport not found" };
      if (unit.id === transport.id) return { ok: false, reason: "Cannot load a unit into itself" };
      if (unit.transportId != null) return { ok: false, reason: "Unit is already embarked" };
      if (unit.movesLeft <= 0) return { ok: false, reason: "Unit has no moves left" };

      const uDef = UNIT_TYPES[unit.type];
      const tDef = UNIT_TYPES[transport.type];
      if (tDef.cargoCapacity <= 0 || !tDef.cargoClasses?.includes(uDef.unitClass)) {
        return { ok: false, reason: `${tDef.name} cannot carry ${uDef.name}` };
      }
      const cargo = transport.cargoIds ?? [];
      if (cargo.length >= tDef.cargoCapacity) {
        return { ok: false, reason: `${tDef.name} is at full cargo capacity` };
      }
      if (hexDistance(unit, transport, state.topology) > 1) {
        return { ok: false, reason: "Unit must be on or adjacent to the transport" };
      }

      unit.col = transport.col;
      unit.row = transport.row;
      unit.transportId = transport.id;
      unit.fortified = false;
      unit.workerTask = null;
      unit.movesLeft = Math.max(0, unit.movesLeft - SINGLE_MOVE);
      transport.cargoIds = [...cargo, unit.id];
      if (uDef.fuel > 0) unit.fuelLeft = uDef.fuel;

      events.push({ type: "unit_loaded", unitId: unit.id, transportId: transport.id });
      recomputePlayerVision(state, playerId);
      return { ok: true, events };
    }

    case "unload_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      if (unit.transportId == null) return { ok: false, reason: "Unit is not embarked" };
      if (unit.movesLeft <= 0) return { ok: false, reason: "Unit has no moves left" };
      if (hexDistance(unit, cmd.to, state.topology) !== 1) {
        return { ok: false, reason: "Unload target must be an adjacent hex" };
      }

      const toTile = state.tiles[hexToIndex(cmd.to, state.topology)];
      if (!toTile) return { ok: false, reason: "Out of bounds" };
      const uDef = UNIT_TYPES[unit.type];
      if (isLandClass(uDef.unitClass) && TERRAINS[toTile.terrain].isWater) {
        return { ok: false, reason: "Cannot unload land unit onto water" };
      }
      if (hasNonAlliedForeignUnitsAt(state, cmd.to, playerId)) {
        return { ok: false, reason: "Destination occupied by foreign units" };
      }

      const transportId = unit.transportId;
      detachFromTransport(state, unit);
      unit.col = cmd.to.col;
      unit.row = cmd.to.row;
      unit.movesLeft = 0;
      unit.actedThisTurn = true;

      events.push({ type: "unit_unloaded", unitId: unit.id, transportId, to: cmd.to });
      recomputePlayerVision(state, playerId);
      checkFirstContacts(state, events);
      return { ok: true, events };
    }

    case "paradrop_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const uDef = UNIT_TYPES[unit.type];
      if (!uDef.paratroopersRange || uDef.paratroopersRange <= 0) {
        return { ok: false, reason: `${uDef.name} cannot paradrop` };
      }
      if (unit.paradroppedThisTurn) return { ok: false, reason: "Unit already paradropped this turn" };
      if (unit.movesLeft < SINGLE_MOVE) return { ok: false, reason: "Requires full movement to paradrop" };

      const startCity = findCityAt(state, unit);
      const startTile = state.tiles[hexToIndex(unit, state.topology)]!;
      if ((!startCity || startCity.ownerId !== playerId) && !startTile.extras.has("airbase")) {
        return { ok: false, reason: "Must paradrop from a friendly city or airbase" };
      }

      const dist = hexDistance(unit, cmd.to, state.topology);
      if (dist < 1 || dist > uDef.paratroopersRange) {
        return { ok: false, reason: `Paradrop target out of range (max ${uDef.paratroopersRange})` };
      }
      const toTile = state.tiles[hexToIndex(cmd.to, state.topology)];
      if (!toTile || TERRAINS[toTile.terrain].isWater) {
        return { ok: false, reason: "Cannot paradrop onto water" };
      }
      if (hasNonAlliedForeignUnitsAt(state, cmd.to, playerId)) {
        return { ok: false, reason: "Cannot paradrop onto occupied enemy tile" };
      }

      const from = { col: unit.col, row: unit.row };
      unit.col = cmd.to.col;
      unit.row = cmd.to.row;
      unit.movesLeft = 0;
      unit.actedThisTurn = true;
      unit.paradroppedThisTurn = true;

      events.push({ type: "unit_paradropped", unitId: unit.id, from, to: cmd.to });
      recomputePlayerVision(state, playerId);
      checkFirstContacts(state, events);
      return { ok: true, events };
    }

    case "detonate_nuke": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const uDef = UNIT_TYPES[unit.type];
      if (!uDef.isNuclear) return { ok: false, reason: `${uDef.name} is not a nuclear weapon` };
      if (hexDistance(unit, cmd.target, state.topology) > 1) {
        return { ok: false, reason: "Nuclear target must be on or adjacent to the missile" };
      }
      resolveNuclearStrike(state, unit, cmd.target, events);
      for (const pid of state.playerOrder) {
        if (state.players.get(pid)?.alive) recomputePlayerVision(state, pid);
      }
      checkEliminationAndVictory(state, events);
      return { ok: true, events };
    }

    case "upgrade_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const city = findCityAt(state, unit);
      if (!city || city.ownerId !== playerId) {
        return { ok: false, reason: "Unit must be inside an owned city to upgrade" };
      }
      const target = getUpgradeTarget(unit.type, player.knownTechs);
      if (!target) {
        return { ok: false, reason: `No available upgrade for ${UNIT_TYPES[unit.type].name}` };
      }
      const cost = getUnitUpgradeCost(unit.type, target, player.knownTechs.has("invention"));
      if (player.gold < cost) {
        return { ok: false, reason: `Insufficient gold to upgrade (need ${cost}g)` };
      }

      const oldType = unit.type;
      const newDef = UNIT_TYPES[target];
      player.gold -= cost;
      unit.type = target;
      unit.hp = newDef.hitpoints;
      unit.movesLeft = 0;
      unit.actedThisTurn = true;
      unit.fuelLeft = newDef.fuel;

      events.push({
        type: "unit_upgraded",
        unitId: unit.id,
        ownerId: playerId,
        fromType: oldType,
        toType: target,
        costGold: cost,
      });
      return { ok: true, events };
    }

    case "buy_production": {
      const city = state.cities.get(cmd.cityId);
      if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };
      if (city.boughtThisTurn) return { ok: false, reason: "City already rush-bought production this turn" };
      if (city.inDisorder) return { ok: false, reason: "Cannot rush-buy while city is in Civil Disorder" };
      if (city.production.kind === "building" && BUILDINGS[city.production.id].isCapitalization) {
        return { ok: false, reason: "Cannot rush-buy Coinage" };
      }

      const targetCost =
        city.production.kind === "unit"
          ? UNIT_TYPES[city.production.id].buildCost
          : BUILDINGS[city.production.id].buildCost;
      const remaining = Math.max(0, targetCost - city.shieldStock);
      if (remaining === 0) {
        return { ok: false, reason: "Production is already funded" };
      }

      const buyKind: "unit" | "improvement" | "wonder" =
        city.production.kind === "unit"
          ? "unit"
          : BUILDINGS[city.production.id].isGreatWonder || BUILDINGS[city.production.id].isSmallWonder
            ? "wonder"
            : "improvement";
      const goldCost = getRushBuyCost(remaining, city.shieldStock, buyKind);
      if (player.gold < goldCost) {
        return { ok: false, reason: `Insufficient gold (need ${goldCost}g)` };
      }

      player.gold -= goldCost;
      city.shieldStock = targetCost;
      city.boughtThisTurn = true;
      events.push({
        type: "production_bought",
        cityId: city.id,
        ownerId: playerId,
        target: city.production,
        costGold: goldCost,
      });
      return { ok: true, events };
    }

    case "diplomat_action": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const res = executeDiplomatAction(
        state,
        {
          unit,
          action: cmd.action,
          targetCityId: cmd.targetCityId,
          targetUnitId: cmd.targetUnitId,
          targetTechId: cmd.targetTechId,
          targetBuildingId: cmd.targetBuildingId,
        },
        events,
      );
      if (!res.ok) return res;
      checkEliminationAndVictory(state, events);
      return { ok: true, events };
    }

    case "establish_trade_route": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const uDef = UNIT_TYPES[unit.type];
      if (!uDef.canEstablishTradeRoute) {
        return { ok: false, reason: `${uDef.name} cannot establish trade routes` };
      }
      if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

      const targetCity = state.cities.get(cmd.targetCityId);
      if (!targetCity) return { ok: false, reason: "Target city not found" };
      if (hexDistance(unit, targetCity, state.topology) > 1) {
        return { ok: false, reason: "Must be adjacent to or inside the target city" };
      }

      // Resolve home city (or nearest owned city if unit was homeless)
      let homeCity = unit.homeCityId !== null ? state.cities.get(unit.homeCityId) ?? null : null;
      if (!homeCity || homeCity.ownerId !== playerId) {
        const ownCities = [...state.cities.values()].filter((c) => c.ownerId === playerId).sort((a, b) => a.id - b.id);
        homeCity = ownCities[0] ?? null;
      }
      if (!homeCity) return { ok: false, reason: "You must own a home city to establish a trade route" };

      const installed = installTradeRoute(state, homeCity, targetCity, events);
      if (!installed.ok) return installed;

      player.gold += installed.oneTimeGold;
      state.units.delete(unit.id);
      events.push({
        type: "trade_route_established",
        cityAId: homeCity.id,
        cityBId: targetCity.id,
        ownerAId: homeCity.ownerId,
        ownerBId: targetCity.ownerId,
        tradePerTurn: installed.tradePerTurn,
        oneTimeGold: installed.oneTimeGold,
      });
      recomputePlayerVision(state, playerId);
      return { ok: true, events };
    }

    case "establish_embassy": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      const uDef = UNIT_TYPES[unit.type];
      if (!uDef.canEstablishEmbassy) {
        return { ok: false, reason: `${uDef.name} cannot establish embassies` };
      }
      if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

      const targetCity = state.cities.get(cmd.targetCityId);
      if (!targetCity || targetCity.ownerId === playerId) {
        return { ok: false, reason: "Target must be a foreign city" };
      }
      if (hexDistance(unit, targetCity, state.topology) > 1) {
        return { ok: false, reason: "Must be adjacent to the target city" };
      }
      if (player.embassies.has(targetCity.ownerId)) {
        return { ok: false, reason: "Embassy already established with this nation" };
      }

      player.embassies.add(targetCity.ownerId);
      unit.movesLeft = 0;
      unit.actedThisTurn = true;
      events.push({ type: "embassy_established", viewerId: playerId, targetId: targetCity.ownerId });
      return { ok: true, events };
    }

    case "propose_treaty": {
      const target = state.players.get(cmd.toPlayerId);
      if (!target || !target.alive || target.id === playerId) {
        return { ok: false, reason: "Invalid treaty recipient" };
      }
      if (getDiplomaticRelation(state, playerId, target.id).state === "no_contact") {
        return { ok: false, reason: "Have not yet made contact with this nation" };
      }
      if (cmd.clauses.length === 0) {
        return { ok: false, reason: "Treaty must contain at least one clause" };
      }
      const proposal = {
        id: state.nextTreatyId++,
        fromPlayerId: playerId,
        toPlayerId: target.id,
        clauses: [...cmd.clauses],
        createdTurn: state.turn,
      };
      state.treaties.set(proposal.id, proposal);
      events.push({ type: "treaty_proposed", treatyId: proposal.id, fromPlayerId: playerId, toPlayerId: target.id });
      return { ok: true, events };
    }

    case "respond_treaty": {
      const proposal = state.treaties.get(cmd.treatyId);
      if (!proposal) return { ok: false, reason: "Treaty proposal not found" };

      if (!cmd.accept) {
        if (proposal.fromPlayerId !== playerId && proposal.toPlayerId !== playerId) {
          return { ok: false, reason: "Not a party to this treaty" };
        }
        state.treaties.delete(proposal.id);
        events.push({
          type: "treaty_rejected",
          treatyId: proposal.id,
          fromPlayerId: proposal.fromPlayerId,
          toPlayerId: proposal.toPlayerId,
        });
        return { ok: true, events };
      }

      if (proposal.toPlayerId !== playerId) {
        return { ok: false, reason: "Only the recipient can accept a treaty proposal" };
      }
      const execRes = executeTreaty(state, proposal, events);
      if (!execRes.ok) return execRes;

      state.treaties.delete(proposal.id);
      events.push({
        type: "treaty_accepted",
        treatyId: proposal.id,
        fromPlayerId: proposal.fromPlayerId,
        toPlayerId: proposal.toPlayerId,
      });
      recomputePlayerVision(state, proposal.fromPlayerId);
      recomputePlayerVision(state, proposal.toPlayerId);
      return { ok: true, events };
    }

    case "declare_war": {
      const target = state.players.get(cmd.targetPlayerId);
      if (!target || !target.alive || target.id === playerId) {
        return { ok: false, reason: "Invalid target nation" };
      }
      const rel = getDiplomaticRelation(state, playerId, target.id).state;
      if (rel === "no_contact") {
        return { ok: false, reason: "Have not yet made contact with this nation" };
      }
      if (rel === "war") {
        return { ok: false, reason: "Already at war with this nation" };
      }
      const gov = GOVERNMENTS[player.government];
      if (gov.hasSenate && (rel === "cease_fire" || rel === "armistice" || rel === "peace")) {
        return { ok: false, reason: `The Senate blocks declaring war under ${gov.name}` };
      }

      const a = Math.min(playerId, target.id);
      const b = Math.max(playerId, target.id);
      setDiplomaticRelation(state, a, b, "war", 0);
      player.sharedVisionTo.delete(target.id);
      target.sharedVisionTo.delete(playerId);
      cancelTradeRoutesBetween(state, a, b, events);
      events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "war" });
      recomputePlayerVision(state, playerId);
      recomputePlayerVision(state, target.id);
      return { ok: true, events };
    }

    case "skip_unit": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      unit.movesLeft = 0;
      return { ok: true, events };
    }

    case "set_city_production": {
      const city = state.cities.get(cmd.cityId);
      if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

      if (cmd.production.kind === "unit") {
        const check = canBuildUnitInCity(state, city, player, cmd.production.id);
        if (!check.ok) return check;
      } else {
        const check = canBuildBuildingInCity(state, city, player, cmd.production.id);
        if (!check.ok) return check;
      }

      city.production = cmd.production;
      return { ok: true, events };
    }

    case "set_city_build_queue": {
      const city = state.cities.get(cmd.cityId);
      if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

      const allItems: ProductionTarget[] = [cmd.production, ...cmd.buildQueue];
      const seenBuildings = new Set<string>(city.buildings);
      for (const item of allItems) {
        if (item.kind === "unit") {
          const check = canBuildUnitInCity(state, city, player, item.id);
          if (!check.ok) return check;
        } else {
          const bDef = BUILDINGS[item.id];
          if (!bDef.isCapitalization && seenBuildings.has(bDef.id)) {
            return { ok: false, reason: `Duplicate or already built ${bDef.name}` };
          }
          const check = canBuildBuildingInCity(state, city, player, item.id);
          if (!check.ok) return check;
          if (!bDef.isCapitalization) seenBuildings.add(bDef.id);
        }
      }

      city.production = cmd.production;
      city.buildQueue = [...cmd.buildQueue];
      return { ok: true, events };
    }

    case "set_city_workers": {
      const city = state.cities.get(cmd.cityId);
      if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

      if (cmd.tileIndices === null) {
        city.manualWorkers = false;
        assignCityWorkers(state, city);
        return { ok: true, events };
      }

      if (cmd.tileIndices.length > city.size) {
        return { ok: false, reason: "Too many citizens assigned" };
      }
      const workable = new Set(getWorkableTileIndices(state, city));
      const unique = new Set<number>();
      for (const idx of cmd.tileIndices) {
        if (!workable.has(idx) || unique.has(idx)) {
          return { ok: false, reason: `Tile ${idx} is not workable` };
        }
        unique.add(idx);
      }

      city.manualWorkers = true;
      city.workedTileIndices = [...unique];
      reconcileCityCitizens(state, city);
      return { ok: true, events };
    }

    case "set_city_specialists": {
      const city = state.cities.get(cmd.cityId);
      if (!city || city.ownerId !== playerId) return { ok: false, reason: "City not found" };

      const { entertainer, taxman, scientist } = cmd.specialists;
      if (entertainer < 0 || taxman < 0 || scientist < 0) {
        return { ok: false, reason: "Specialist counts cannot be negative" };
      }
      const totalSpec = entertainer + taxman + scientist;
      if (totalSpec > city.size) {
        return { ok: false, reason: "Too many specialists for city size" };
      }

      city.manualWorkers = true;
      city.specialists = {
        entertainer: Math.floor(entertainer),
        taxman: Math.floor(taxman),
        scientist: Math.floor(scientist),
      };
      // Trim worked tiles if worked + specialists > city.size
      while (city.workedTileIndices.length + totalSpec > city.size && city.workedTileIndices.length > 0) {
        city.workedTileIndices.pop();
      }
      return { ok: true, events };
    }

    case "set_research": {
      if (!canResearchTech(cmd.techId, player.knownTechs)) {
        return { ok: false, reason: `Cannot research ${cmd.techId}` };
      }
      player.currentResearch = cmd.techId;
      if (player.researchGoal === cmd.techId) {
        player.researchGoal = null;
      }
      return { ok: true, events };
    }

    case "set_research_goal": {
      if (cmd.techId === null) {
        player.researchGoal = null;
        return { ok: true, events };
      }
      if (player.knownTechs.has(cmd.techId)) {
        return { ok: false, reason: `${cmd.techId} is already researched` };
      }
      player.researchGoal = cmd.techId;
      const chain = getMissingPrereqChain(cmd.techId, player.knownTechs);
      if (!player.currentResearch || !chain.includes(player.currentResearch)) {
        const next = getNextTechForGoal(cmd.techId, player.knownTechs);
        if (next) player.currentResearch = next;
      }
      return { ok: true, events };
    }

    case "set_tax_rates": {
      if (player.government === "anarchy") {
        return { ok: false, reason: "Cannot change tax rates during Anarchy" };
      }
      const gov = GOVERNMENTS[player.government];
      if (cmd.tax + cmd.luxury + cmd.science !== 100) {
        return { ok: false, reason: "Rates must sum to 100" };
      }
      if (
        cmd.tax < 0 ||
        cmd.luxury < 0 ||
        cmd.science < 0 ||
        cmd.tax > gov.maxRatePct ||
        cmd.luxury > gov.maxRatePct ||
        cmd.science > gov.maxRatePct
      ) {
        return { ok: false, reason: `Rates must be between 0 and ${gov.maxRatePct}` };
      }
      player.taxRate = cmd.tax;
      player.luxuryRate = cmd.luxury;
      player.scienceRate = cmd.science;
      return { ok: true, events };
    }

    case "start_revolution": {
      const targetGov = GOVERNMENTS[cmd.targetGovernment];
      const hasLiberty = hasActiveWonder(state, playerId, "statue_of_liberty");
      if (!hasLiberty && targetGov.techReq && !player.knownTechs.has(targetGov.techReq)) {
        return { ok: false, reason: `Requires tech ${targetGov.techReq}` };
      }
      if (player.government === cmd.targetGovernment) {
        return { ok: false, reason: "Already in this government" };
      }
      if (hasLiberty) {
        // Statue of Liberty: instant switch with zero Anarchy turns
        player.government = cmd.targetGovernment;
        player.targetGovernment = null;
        player.anarchyTurnsLeft = 0;
        clampRatesForGovernment(player);
        events.push({ type: "government_changed", playerId, government: player.government });
        return { ok: true, events };
      }
      if (player.government === "anarchy") {
        player.targetGovernment = cmd.targetGovernment;
        return { ok: true, events };
      }
      player.government = "anarchy";
      player.targetGovernment = cmd.targetGovernment;
      player.anarchyTurnsLeft = state.rng.nextInt(1, 3);
      events.push({ type: "government_changed", playerId, government: "anarchy" });
      return { ok: true, events };
    }

    case "end_turn": {
      player.turnEnded = true;

      if (state.config.turnMode === "alternating") {
        const curIdx = state.playerOrder.indexOf(playerId);
        let nextPid: number | null = null;
        for (let i = curIdx + 1; i < state.playerOrder.length; i++) {
          const candidate = state.players.get(state.playerOrder[i]!)!;
          if (candidate.alive) {
            nextPid = candidate.id;
            break;
          }
        }

        if (nextPid !== null) {
          state.activePlayerId = nextPid;
          events.push({ type: "turn_started", turn: state.turn, activePlayerId: nextPid });
        } else {
          advanceFullTurn(state, events);
        }
      } else {
        // Simultaneous: advance once all alive players have ended their turn
        const allEnded = state.playerOrder.every((pid) => {
          const p = state.players.get(pid)!;
          return !p.alive || p.turnEnded;
        });
        if (allEnded) {
          advanceFullTurn(state, events);
        }
      }

      return { ok: true, events };
    }
  }
}
