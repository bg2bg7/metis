/**
 * Freeciv 3.2 `civ2civ3` Diplomat & Spy espionage actions:
 * - Establish Embassy
 * - Investigate City (private city snapshot event)
 * - Steal Tech (random for Diplomat, optional targeted for Spy)
 * - Sabotage Production / Sabotage Building (random for Diplomat, optional targeted for Spy)
 * - Bribe Unit
 * - Incite City Revolt
 * - Poison Water (Spy only)
 * - Sabotage Unit (Spy only)
 * Includes diplomatic defender duel, Palace/Courthouse/Democracy protections,
 * Spy escape chance, and veteran promotion.
 */

import { BUILDINGS, type BuildingId, hexDistance, hexToIndex, type TechId, UNIT_TYPES } from "@metis/shared";
import { recomputeBorders } from "./borders";
import { assignCityWorkers, evaluateCity } from "./city";
import { cancelTradeRoutesBetween, mutateDirectedDiploMemory, setDiplomaticRelation } from "./diplomacy";
import type { CityState, DiplomatActionKind, GameEvent, GameState, InvestigatedCityReport, UnitState } from "./state";
import { recomputePlayerVision } from "./visibility";
import { cityHasSmallWonder, destroyCitySmallWondersOnCapture, hasSmallWonder } from "./wonders";

function findCapitalDist(state: GameState, city: CityState): number {
  for (const c of state.cities.values()) {
    if (c.ownerId === city.ownerId && c.buildings.has("palace")) {
      return c.id === city.id ? 0 : hexDistance(city, c, state.topology);
    }
  }
  return 16;
}

/**
 * `civ2civ3` unit bribe cost formula.
 */
export function getBribeUnitCost(state: GameState, target: UnitState): number {
  const owner = state.players.get(target.ownerId)!;
  const uDef = UNIT_TYPES[target.type];
  let dist = 16;
  for (const c of state.cities.values()) {
    if (c.ownerId === target.ownerId && c.buildings.has("palace")) {
      dist = Math.min(32, hexDistance(target, c, state.topology));
      break;
    }
  }
  const base = Math.floor(((owner.gold + 750) * uDef.buildCost) / ((dist + 2) * 10));
  const hpFactor = target.hp < uDef.hitpoints ? 0.5 : 1;
  const vetFactor = 1 + target.veteranLevel * 0.5;
  return Math.max(20, Math.floor(base * hpFactor * vetFactor));
}

/**
 * `civ2civ3` city incite revolt gold cost formula.
 */
export function getInciteRevoltCost(state: GameState, city: CityState): number {
  const owner = state.players.get(city.ownerId)!;
  const dist = Math.max(1, findCapitalDist(state, city));
  let cost = Math.floor(((owner.gold + 1000) * (city.size + 3)) / (dist + 3));
  if (city.buildings.has("courthouse")) cost *= 2;
  if (city.celebrating) cost *= 2;
  if (city.inDisorder) cost = Math.floor(cost / 2);

  let garrison = 0;
  for (const u of state.units.values()) {
    if (u.ownerId === city.ownerId && u.col === city.col && u.row === city.row) {
      garrison++;
    }
  }
  if (garrison === 0) cost = Math.floor(cost / 2);
  return Math.max(50, cost);
}

/**
 * Resolves diplomatic defender combat on the target tile.
 * Returns true if the attacking diplomat/spy survives (or no defender present), false if caught & destroyed.
 */
function resolveDiplomaticDefense(
  state: GameState,
  actor: UnitState,
  targetOwnerId: number,
  targetCoord: { col: number; row: number },
  city: CityState | null,
): boolean {
  const targetOwner = state.players.get(targetOwnerId);
  const hasAgency = targetOwner !== undefined && hasSmallWonder(targetOwner, "intelligence_agency");
  const defenders = [...state.units.values()]
    .filter(
      (u) =>
        u.ownerId === targetOwnerId &&
        u.col === targetCoord.col &&
        u.row === targetCoord.row &&
        UNIT_TYPES[u.type].isDiplomat,
    )
    .sort((a, b) => a.id - b.id);

  // Intelligence Agency: +50% counter-espionage defense (even without a stationed diplomat,
  // enemy operatives face a 35% interception check; with stationed defenders, attacker win odds are halved).
  if (defenders.length === 0) {
    if (hasAgency) {
      const interceptChance = Math.max(0.1, 0.35 - actor.veteranLevel * 0.05);
      if (state.rng.next() < interceptChance) {
        state.units.delete(actor.id);
        return false;
      }
    }
    return true;
  }

  const actorIsSpy = Boolean(UNIT_TYPES[actor.type].isSpy);
  for (const def of defenders) {
    const defIsSpy = Boolean(UNIT_TYPES[def.type].isSpy);
    let actorChance = 0.5;
    if (actorIsSpy && !defIsSpy) actorChance += 0.25;
    if (!actorIsSpy && defIsSpy) actorChance -= 0.25;
    actorChance += (actor.veteranLevel - def.veteranLevel) * 0.1;
    if (city?.buildings.has("courthouse")) actorChance -= 0.1;
    if (hasAgency) actorChance *= 0.5;
    actorChance = Math.max(0.1, Math.min(0.85, actorChance));

    if (state.rng.next() < actorChance) {
      // Attacker eliminates defending diplomat/spy
      state.units.delete(def.id);
    } else {
      // Attacker caught and destroyed
      state.units.delete(actor.id);
      return false;
    }
  }

  return true;
}

/**
 * Handles Spy survival & escape to nearest owned city (or consumption for Diplomats).
 */
function handlePostMissionEscape(state: GameState, actor: UnitState, baseEscapeChance: number): boolean {
  const isSpy = Boolean(UNIT_TYPES[actor.type].isSpy);
  if (!isSpy) {
    state.units.delete(actor.id);
    return false;
  }

  const chance = Math.min(0.95, baseEscapeChance + actor.veteranLevel * 0.1);
  if (state.rng.next() < chance) {
    // Teleport spy to nearest owned city and promote veteran level
    let bestCity: CityState | null = null;
    let bestDist = Infinity;
    for (const c of state.cities.values()) {
      if (c.ownerId !== actor.ownerId) continue;
      const d = hexDistance(actor, c, state.topology);
      if (d < bestDist || (d === bestDist && bestCity && c.id < bestCity.id)) {
        bestDist = d;
        bestCity = c;
      }
    }
    if (bestCity) {
      actor.col = bestCity.col;
      actor.row = bestCity.row;
    }
    actor.movesLeft = 0;
    actor.actedThisTurn = true;
    actor.veteranLevel = Math.min(3, actor.veteranLevel + 1);
    return true;
  }

  state.units.delete(actor.id);
  return false;
}

export interface DiplomatActionParams {
  readonly unit: UnitState;
  readonly action: DiplomatActionKind;
  readonly targetCityId?: number;
  readonly targetUnitId?: number;
  readonly targetTechId?: TechId;
  readonly targetBuildingId?: BuildingId;
}

export function executeDiplomatAction(
  state: GameState,
  params: DiplomatActionParams,
  events: GameEvent[],
): { ok: true } | { ok: false; reason: string } {
  const { unit, action } = params;
  const uDef = UNIT_TYPES[unit.type];
  if (!uDef.isDiplomat) {
    return { ok: false, reason: "Unit is not a Diplomat or Spy" };
  }
  if (unit.movesLeft <= 0) {
    return { ok: false, reason: "Unit has no moves left" };
  }
  const isSpy = Boolean(uDef.isSpy);
  const actorPlayer = state.players.get(unit.ownerId)!;

  // --- Unit-targeted actions ---
  if (action === "bribe_unit" || action === "sabotage_unit") {
    if (action === "sabotage_unit" && !isSpy) {
      return { ok: false, reason: "Only a Spy can sabotage units" };
    }
    const target = params.targetUnitId !== undefined ? state.units.get(params.targetUnitId) : undefined;
    if (!target || target.ownerId === unit.ownerId) {
      return { ok: false, reason: "Invalid foreign target unit" };
    }
    if (hexDistance(unit, target, state.topology) > 1) {
      return { ok: false, reason: "Must be adjacent to target unit" };
    }
    const targetOwner = state.players.get(target.ownerId)!;
    const tDef = UNIT_TYPES[target.type];

    // Cannot bribe/sabotage unit inside a city or stacked with multiple units for bribe
    const stackCount = [...state.units.values()].filter(
      (u) => u.col === target.col && u.row === target.row && u.ownerId === target.ownerId,
    ).length;

    if (action === "bribe_unit") {
      if (tDef.unbribable || targetOwner.government === "democracy") {
        return { ok: false, reason: "Target unit cannot be bribed" };
      }
      if (stackCount > 1) {
        return { ok: false, reason: "Cannot bribe a unit in a stack" };
      }
      const cost = getBribeUnitCost(state, target);
      if (actorPlayer.gold < cost) {
        return { ok: false, reason: `Insufficient gold (need ${cost}g)` };
      }
      actorPlayer.gold -= cost;
      target.ownerId = unit.ownerId;
      target.homeCityId = null;
      target.movesLeft = 0;
      if (isSpy) {
        unit.movesLeft = 0;
        unit.actedThisTurn = true;
        unit.veteranLevel = Math.min(3, unit.veteranLevel + 1);
      } else {
        state.units.delete(unit.id);
      }
      recomputePlayerVision(state, unit.ownerId);
      recomputePlayerVision(state, targetOwner.id);
      events.push({
        type: "spy_action",
        actorPlayerId: unit.ownerId,
        targetPlayerId: targetOwner.id,
        action,
        success: true,
        detail: `Bribed ${tDef.name} for ${cost}g`,
        coord: { col: target.col, row: target.row },
      });
      return { ok: true };
    }

    // sabotage_unit (Spy halves target HP, min 1)
    if (target.hp <= 1) {
      return { ok: false, reason: "Target unit is already at 1 HP" };
    }
    target.hp = Math.max(1, Math.floor(target.hp / 2));
    handlePostMissionEscape(state, unit, 0.7);
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: targetOwner.id,
      action,
      success: true,
      detail: `Sabotaged ${tDef.name} down to ${target.hp} HP`,
      coord: { col: target.col, row: target.row },
    });
    return { ok: true };
  }

  // --- City-targeted actions ---
  const city = params.targetCityId !== undefined ? state.cities.get(params.targetCityId) : undefined;
  if (!city || city.ownerId === unit.ownerId) {
    return { ok: false, reason: "Invalid foreign target city" };
  }
  if (hexDistance(unit, city, state.topology) > 1) {
    return { ok: false, reason: "Must be adjacent to target city" };
  }
  const targetOwner = state.players.get(city.ownerId)!;
  const cityCoord = { col: city.col, row: city.row };

  if (action === "establish_embassy") {
    if (actorPlayer.embassies.has(city.ownerId)) {
      return { ok: false, reason: "Embassy already established" };
    }
    actorPlayer.embassies.add(city.ownerId);
    if (!isSpy) {
      state.units.delete(unit.id);
    } else {
      unit.movesLeft = 0;
      unit.actedThisTurn = true;
    }
    events.push({ type: "embassy_established", viewerId: unit.ownerId, targetId: city.ownerId });
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: city.ownerId,
      action,
      success: true,
      detail: `Established embassy in ${city.name}`,
      coord: cityCoord,
    });
    return { ok: true };
  }

  if (action === "investigate_city") {
    let garrisonCount = 0;
    for (const u of state.units.values()) {
      if (u.ownerId === city.ownerId && u.col === city.col && u.row === city.row) {
        garrisonCount++;
      }
    }
    const report: InvestigatedCityReport = {
      cityId: city.id,
      name: city.name,
      ownerId: city.ownerId,
      col: city.col,
      row: city.row,
      size: city.size,
      foodStock: city.foodStock,
      shieldStock: city.shieldStock,
      production: city.production,
      buildings: [...city.buildings],
      garrisonCount,
      summary: evaluateCity(state, city),
    };
    unit.movesLeft = 0;
    unit.actedThisTurn = true;
    events.push({ type: "city_investigated", viewerId: unit.ownerId, report });
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: city.ownerId,
      action,
      success: true,
      detail: `Investigated ${city.name}`,
      coord: cityCoord,
    });
    return { ok: true };
  }

  // Hostile espionage actions check diplomatic defense first
  if (!resolveDiplomaticDefense(state, unit, city.ownerId, cityCoord, city)) {
    mutateDirectedDiploMemory(state, city.ownerId, unit.ownerId, (m) => {
      m.spiesCaught += 1;
    });
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: city.ownerId,
      action,
      success: false,
      detail: `Caught by defending diplomats in ${city.name}`,
      coord: cityCoord,
    });
    return { ok: true };
  }

  if (action === "steal_tech") {
    const stealable = [...targetOwner.knownTechs].filter((t) => !actorPlayer.knownTechs.has(t)).sort();
    if (stealable.length === 0) {
      return { ok: false, reason: "Target player has no unknown technologies to steal" };
    }
    const stealsSoFar = city.stealCount ?? 0;
    let stolen: TechId;
    if (isSpy && params.targetTechId && stealable.includes(params.targetTechId)) {
      stolen = params.targetTechId;
    } else {
      stolen = stealable[state.rng.nextInt(0, stealable.length - 1)]!;
    }

    // Difficulty increases with prior thefts from this city
    let successChance = isSpy ? 0.85 : 0.7;
    if (isSpy && params.targetTechId) successChance -= 0.15;
    successChance -= stealsSoFar * 0.2;
    if (city.buildings.has("palace")) successChance -= 0.15;
    successChance = Math.max(0.1, Math.min(0.95, successChance));

    if (state.rng.next() < successChance) {
      actorPlayer.knownTechs.add(stolen);
      city.stealCount = stealsSoFar + 1;
      events.push({ type: "tech_researched", playerId: unit.ownerId, techId: stolen });
      handlePostMissionEscape(state, unit, 0.65);
      events.push({
        type: "spy_action",
        actorPlayerId: unit.ownerId,
        targetPlayerId: city.ownerId,
        action,
        success: true,
        detail: `Stole ${stolen} from ${city.name}`,
        coord: cityCoord,
      });
    } else {
      state.units.delete(unit.id);
      mutateDirectedDiploMemory(state, city.ownerId, unit.ownerId, (m) => {
        m.spiesCaught += 1;
      });
      events.push({
        type: "spy_action",
        actorPlayerId: unit.ownerId,
        targetPlayerId: city.ownerId,
        action,
        success: false,
        detail: `Failed to steal tech from ${city.name}`,
        coord: cityCoord,
      });
    }
    return { ok: true };
  }

  if (action === "sabotage_production") {
    city.shieldStock = 0;
    handlePostMissionEscape(state, unit, 0.6);
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: city.ownerId,
      action,
      success: true,
      detail: `Sabotaged production in ${city.name}`,
      coord: cityCoord,
    });
    return { ok: true };
  }

  if (action === "sabotage_building") {
    const wallsProtected = cityHasSmallWonder(city, "citadel_aleppo");
    if (wallsProtected && params.targetBuildingId === "city_walls") {
      return { ok: false, reason: "City Walls are immune to sabotage while Citadel of Aleppo stands" };
    }
    const destructible = ([...city.buildings] as BuildingId[])
      .filter((bId) => BUILDINGS[bId].sabotage > 0 && !(wallsProtected && bId === "city_walls"))
      .sort();
    if (destructible.length === 0) {
      return { ok: false, reason: "No sabotageable buildings in city" };
    }
    const targetBldg =
      isSpy && params.targetBuildingId && destructible.includes(params.targetBuildingId)
        ? params.targetBuildingId
        : destructible[state.rng.nextInt(0, destructible.length - 1)]!;

    const bDef = BUILDINGS[targetBldg];
    let chance = (bDef.sabotage / 100) * (isSpy ? 0.85 : 0.7);
    if (isSpy && params.targetBuildingId) chance -= 0.1;
    chance = Math.max(0.15, Math.min(0.95, chance));

    if (state.rng.next() < chance) {
      city.buildings.delete(targetBldg);
      handlePostMissionEscape(state, unit, 0.6);
      events.push({
        type: "spy_action",
        actorPlayerId: unit.ownerId,
        targetPlayerId: city.ownerId,
        action,
        success: true,
        detail: `Destroyed ${bDef.name} in ${city.name}`,
        coord: cityCoord,
      });
    } else {
      state.units.delete(unit.id);
      mutateDirectedDiploMemory(state, city.ownerId, unit.ownerId, (m) => {
        m.spiesCaught += 1;
      });
      events.push({
        type: "spy_action",
        actorPlayerId: unit.ownerId,
        targetPlayerId: city.ownerId,
        action,
        success: false,
        detail: `Failed to sabotage ${bDef.name} in ${city.name}`,
        coord: cityCoord,
      });
    }
    return { ok: true };
  }

  if (action === "poison_water") {
    if (!isSpy) {
      return { ok: false, reason: "Only a Spy can poison water supply" };
    }
    if (city.size <= 1) {
      return { ok: false, reason: "Cannot poison a size 1 city" };
    }
    city.size -= 1;
    city.foodStock = 0;
    if (!city.manualWorkers) assignCityWorkers(state, city);
    recomputeBorders(state);
    handlePostMissionEscape(state, unit, 0.55);
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: city.ownerId,
      action,
      success: true,
      detail: `Poisoned water supply in ${city.name} (size -> ${city.size})`,
      coord: cityCoord,
    });
    return { ok: true };
  }

  if (action === "incite_revolt") {
    if (city.buildings.has("palace") || targetOwner.government === "democracy") {
      return { ok: false, reason: "City is immune to inciting revolt" };
    }
    const cost = getInciteRevoltCost(state, city);
    if (actorPlayer.gold < cost) {
      return { ok: false, reason: `Insufficient gold to incite revolt (need ${cost}g)` };
    }
    actorPlayer.gold -= cost;
    const oldOwnerId = city.ownerId;
    city.ownerId = unit.ownerId;
    city.inDisorder = false;
    city.disorderTurns = 0;
    city.manualWorkers = false;
    destroyCitySmallWondersOnCapture(state, city, oldOwnerId, unit.ownerId, events);
    // Flip any garrison units in the city to the new owner
    for (const u of state.units.values()) {
      if (u.ownerId === oldOwnerId && u.col === city.col && u.row === city.row) {
        u.ownerId = unit.ownerId;
        u.homeCityId = city.id;
      }
    }
    // Update tile ownership & trade routes
    const cTile = state.tiles[hexToIndex(city, state.topology)]!;
    cTile.ownerId = unit.ownerId;
    setDiplomaticRelation(state, unit.ownerId, oldOwnerId, "war", 0);
    cancelTradeRoutesBetween(state, unit.ownerId, oldOwnerId, events);
    assignCityWorkers(state, city);
    recomputeBorders(state);
    recomputePlayerVision(state, unit.ownerId);
    recomputePlayerVision(state, oldOwnerId);

    if (isSpy) {
      handlePostMissionEscape(state, unit, 0.8);
    } else {
      state.units.delete(unit.id);
    }

    events.push({ type: "city_captured", cityId: city.id, oldOwnerId, newOwnerId: unit.ownerId });
    events.push({
      type: "spy_action",
      actorPlayerId: unit.ownerId,
      targetPlayerId: oldOwnerId,
      action,
      success: true,
      detail: `Incited revolt in ${city.name} for ${cost}g`,
      coord: cityCoord,
    });
    return { ok: true };
  }

  return { ok: false, reason: `Unsupported diplomat action: ${action}` };
}
