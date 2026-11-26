import {
  BUILDINGS,
  canResearchTech,
  getAvailableTechs,
  getMissingPrereqChain,
  getNextTechForGoal,
  getTechBulbCost,
  GOVERNMENTS,
  hexDistance,
  hexToIndex,
  SINGLE_MOVE,
  TERRAINS,
  UNIT_TYPES,
  type GovernmentId,
  type HexCoord,
  type TechId,
} from "@arete/shared";
import { assignCityWorkers, canFoundCityAt, getWorkableTileIndices, processCityTurn } from "./city";
import { findCityAt, resolveBombard, resolveCombat, selectBestDefender } from "./combat";
import { getStepMoveCost } from "./pathfinding";
import type { GameEvent, GameState, PlayerState, ProductionTarget, UnitState } from "./state";
import { recomputePlayerVision } from "./visibility";

export type GameCommand =
  | { readonly type: "move_unit"; readonly unitId: number; readonly to: HexCoord }
  | { readonly type: "attack_unit"; readonly unitId: number; readonly target: HexCoord }
  | { readonly type: "bombard_tile"; readonly unitId: number; readonly target: HexCoord }
  | { readonly type: "fortify_unit"; readonly unitId: number }
  | { readonly type: "found_city"; readonly unitId: number; readonly name?: string }
  | { readonly type: "work_tile"; readonly unitId: number; readonly task: "road" | "irrigation" | "mine" }
  | { readonly type: "skip_unit"; readonly unitId: number }
  | { readonly type: "set_city_production"; readonly cityId: number; readonly production: ProductionTarget }
  | {
      readonly type: "set_city_build_queue";
      readonly cityId: number;
      readonly production: ProductionTarget;
      readonly buildQueue: readonly ProductionTarget[];
    }
  | { readonly type: "set_city_workers"; readonly cityId: number; readonly tileIndices: readonly number[] | null }
  | { readonly type: "set_research"; readonly techId: TechId }
  | { readonly type: "set_research_goal"; readonly techId: TechId | null }
  | { readonly type: "set_tax_rates"; readonly tax: number; readonly luxury: number; readonly science: number }
  | { readonly type: "start_revolution"; readonly targetGovernment: Exclude<GovernmentId, "anarchy"> }
  | { readonly type: "end_turn" };

export type CommandResult =
  | { readonly ok: true; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly reason: string };

function hasEnemyUnitsAt(state: GameState, coord: HexCoord, playerId: number): boolean {
  for (const u of state.units.values()) {
    if (u.ownerId !== playerId && u.col === coord.col && u.row === coord.row) {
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
      }
    }

    // Cities
    const playerCities = [...state.cities.values()]
      .filter((c) => c.ownerId === pid)
      .sort((a, b) => a.id - b.id);
    for (const city of playerCities) {
      events.push(...processCityTurn(state, city, player));
    }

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
      const cost = getTechBulbCost(player.currentResearch, player.knownTechs.size);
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

    // Refresh units, advance worker tasks, and heal resting units
    for (const unit of state.units.values()) {
      if (unit.ownerId !== pid) continue;
      const uDef = UNIT_TYPES[unit.type];

      if (unit.workerTask) {
        const nextTurns = unit.workerTask.turnsRemaining - 1;
        if (nextTurns <= 0) {
          const tile = state.tiles[hexToIndex(unit, state.topology)]!;
          tile.extras.add(unit.workerTask.kind);
          events.push({
            type: "tile_improved",
            coord: { col: unit.col, row: unit.row },
            extra: unit.workerTask.kind,
          });
          unit.workerTask = null;
        } else {
          unit.workerTask = { ...unit.workerTask, turnsRemaining: nextTurns };
        }
      } else if (!unit.actedThisTurn && unit.hp < uDef.hitpoints) {
        const city = findCityAt(state, unit);
        const healAmount =
          city && city.ownerId === pid
            ? city.buildings.has("barracks")
              ? uDef.hitpoints
              : Math.ceil(uDef.hitpoints * 0.35)
            : Math.ceil(uDef.hitpoints * (unit.fortified ? 0.2 : 0.1));
        unit.hp = Math.min(uDef.hitpoints, unit.hp + healAmount);
      }

      unit.movesLeft = unit.workerTask ? 0 : uDef.moveRate * SINGLE_MOVE;
      unit.actedThisTurn = false;
    }

    player.turnEnded = false;
    recomputePlayerVision(state, pid);
  }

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

      const fromIdx = hexToIndex(unit, state.topology);
      const toIdx = hexToIndex(cmd.to, state.topology);
      const fromTile = state.tiles[fromIdx];
      const toTile = state.tiles[toIdx];
      if (!fromTile || !toTile) return { ok: false, reason: "Out of bounds" };

      if (hasEnemyUnitsAt(state, cmd.to, playerId)) {
        return { ok: false, reason: "Tile occupied by enemy unit; use attack_unit" };
      }

      const cost = getStepMoveCost(unit.type, fromTile, toTile);
      if (!Number.isFinite(cost)) {
        return { ok: false, reason: `Terrain ${toTile.terrain} is impassable for ${unit.type}` };
      }

      // Check empty enemy city capture
      const enemyCity = findCityAt(state, cmd.to);
      if (enemyCity && enemyCity.ownerId !== playerId) {
        const uDef = UNIT_TYPES[unit.type];
        if (uDef.noCityCapture || uDef.attack <= 0) {
          return { ok: false, reason: `${unit.type} cannot capture cities` };
        }
        const oldOwnerId = enemyCity.ownerId;
        enemyCity.ownerId = playerId;
        enemyCity.size = Math.max(1, enemyCity.size - 1);
        enemyCity.manualWorkers = false;
        assignCityWorkers(state, enemyCity);
        events.push({ type: "city_captured", cityId: enemyCity.id, oldOwnerId, newOwnerId: playerId });
        recomputePlayerVision(state, oldOwnerId);
      }

      const from = { col: unit.col, row: unit.row };
      unit.col = cmd.to.col;
      unit.row = cmd.to.row;
      unit.movesLeft = Math.max(0, unit.movesLeft - cost);
      unit.fortified = false;
      unit.workerTask = null;
      unit.actedThisTurn = true;

      events.push({ type: "unit_moved", unitId: unit.id, from, to: cmd.to });
      recomputePlayerVision(state, playerId);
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

      const defender = selectBestDefender(state, cmd.target, playerId);
      if (!defender) return { ok: false, reason: "No enemy unit on target hex" };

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
        // killstack = false: only the losing defender is removed
        state.units.delete(defender.id);

        // If no enemy units remain on target tile, advance into it (and capture city if any)
        if (!hasEnemyUnitsAt(state, cmd.target, playerId)) {
          const enemyCity = findCityAt(state, cmd.target);
          if (!enemyCity || !aDef.noCityCapture) {
            const from = { col: attacker.col, row: attacker.row };
            attacker.col = cmd.target.col;
            attacker.row = cmd.target.row;
            events.push({ type: "unit_moved", unitId: attacker.id, from, to: cmd.target });
            if (enemyCity && enemyCity.ownerId !== playerId) {
              const oldOwnerId = enemyCity.ownerId;
              enemyCity.ownerId = playerId;
              enemyCity.size = Math.max(1, enemyCity.size - 1);
              enemyCity.manualWorkers = false;
              assignCityWorkers(state, enemyCity);
              events.push({ type: "city_captured", cityId: enemyCity.id, oldOwnerId, newOwnerId: playerId });
            }
          }
        }
      } else {
        state.units.delete(attacker.id);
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
      if (UNIT_TYPES[unit.type].unitClass !== "land") {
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
        manualWorkers: false,
      };
      state.cities.set(city.id, city);
      state.units.delete(unit.id);
      assignCityWorkers(state, city);

      events.push({ type: "city_founded", cityId: city.id, ownerId: playerId, name: cityName, coord });
      recomputePlayerVision(state, playerId);
      return { ok: true, events };
    }

    case "work_tile": {
      const unit = getOwnedUnit(state, playerId, cmd.unitId);
      if (!unit) return { ok: false, reason: "Unit not found" };
      if (!UNIT_TYPES[unit.type].canWorkTiles) {
        return { ok: false, reason: `${unit.type} cannot improve tiles` };
      }
      if (unit.movesLeft <= 0) return { ok: false, reason: "No movement points left" };

      const tile = state.tiles[hexToIndex(unit, state.topology)]!;
      const tDef = TERRAINS[tile.terrain];
      if (tile.extras.has(cmd.task)) {
        return { ok: false, reason: `Tile already has ${cmd.task}` };
      }

      let turns = 0;
      if (cmd.task === "road") {
        if (tDef.isWater) return { ok: false, reason: "Cannot build road on water" };
        turns = tDef.roadTurns;
      } else if (cmd.task === "irrigation") {
        if (!tDef.canIrrigate) return { ok: false, reason: `Cannot irrigate ${tile.terrain}` };
        turns = tDef.irrigationTurns;
      } else if (cmd.task === "mine") {
        if (!tDef.canMine) return { ok: false, reason: `Cannot mine ${tile.terrain}` };
        turns = tDef.miningTurns;
      }

      unit.workerTask = { kind: cmd.task, turnsRemaining: Math.max(1, turns) };
      unit.movesLeft = 0;
      unit.actedThisTurn = true;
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
        const uDef = UNIT_TYPES[cmd.production.id];
        if (uDef.techReq && !player.knownTechs.has(uDef.techReq)) {
          return { ok: false, reason: `Requires tech ${uDef.techReq}` };
        }
      } else {
        const bDef = BUILDINGS[cmd.production.id];
        if (city.buildings.has(bDef.id)) {
          return { ok: false, reason: `City already has ${bDef.name}` };
        }
        if (bDef.techReq && !player.knownTechs.has(bDef.techReq)) {
          return { ok: false, reason: `Requires tech ${bDef.techReq}` };
        }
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
          const uDef = UNIT_TYPES[item.id];
          if (uDef.techReq && !player.knownTechs.has(uDef.techReq)) {
            return { ok: false, reason: `Requires tech ${uDef.techReq}` };
          }
        } else {
          const bDef = BUILDINGS[item.id];
          if (seenBuildings.has(bDef.id)) {
            return { ok: false, reason: `Duplicate or already built ${bDef.name}` };
          }
          if (bDef.techReq && !player.knownTechs.has(bDef.techReq)) {
            return { ok: false, reason: `Requires tech ${bDef.techReq}` };
          }
          seenBuildings.add(bDef.id);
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
      if (targetGov.techReq && !player.knownTechs.has(targetGov.techReq)) {
        return { ok: false, reason: `Requires tech ${targetGov.techReq}` };
      }
      if (player.government === cmd.targetGovernment) {
        return { ok: false, reason: "Already in this government" };
      }
      player.government = "anarchy";
      player.targetGovernment = cmd.targetGovernment;
      player.anarchyTurnsLeft = state.rng.nextInt(1, 3);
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
