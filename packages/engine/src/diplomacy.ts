import {
  ARMISTICE_TURNS,
  type AttitudeBreakdown,
  type AttitudeModifier,
  attitudeScoreToTier,
  CEASE_FIRE_TURNS,
  canResearchTech,
  DIPLO_MEMORY_DECAY_INTERVAL,
  GPT_TREATY_TURNS,
  type HexCoord,
  hexDistance,
  hexToIndex,
  isSeaClass,
  LEADERS,
  MAX_KNOWN_TECH_DISCOUNT_PCT,
  MAX_TRADE_ROUTES_PER_CITY,
  OPEN_BORDERS_ATTITUDE_BONUS,
  TECHS,
  type TechId,
  TREATY_PROPOSAL_EXPIRY_TURNS,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import { getSharedBorderTileCount, recomputeBorders } from "./borders";
import { assignCityWorkers } from "./city";
import { getStepMoveCost } from "./pathfinding";
import type {
  CityState,
  DiplomaticRelation,
  DiplomaticState,
  DirectedDiploMemory,
  GameEvent,
  GameState,
  TreatyClause,
  TreatyProposal,
  UnitState,
} from "./state";

export function createEmptyDiploMemory(): DirectedDiploMemory {
  return {
    peaceTurns: 0,
    warDeclarations: 0,
    brokenCeaseFires: 0,
    spiesCaught: 0,
    treatiesAccepted: 0,
    treatiesRejected: 0,
    nonWarTurns: 0,
  };
}

export function diploKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function getDiplomaticRelation(state: GameState, a: number, b: number): DiplomaticRelation {
  if (a === b) return { state: "alliance", turnsLeft: 0, openBorders: true };
  const rel = state.diplomacy.get(diploKey(a, b));
  return rel
    ? { state: rel.state, turnsLeft: rel.turnsLeft, ...(rel.openBorders ? { openBorders: true } : {}) }
    : { state: "no_contact", turnsLeft: 0 };
}

export function setDiplomaticRelation(
  state: GameState,
  a: number,
  b: number,
  nextState: DiplomaticState,
  turnsLeft = 0,
): void {
  if (a === b) return;
  const key = diploKey(a, b);
  const existing = state.diplomacy.get(key);
  const keepOpenBorders = nextState !== "war" && nextState !== "no_contact" && Boolean(existing?.openBorders);
  state.diplomacy.set(key, {
    state: nextState,
    turnsLeft,
    ...(keepOpenBorders ? { openBorders: true } : {}),
    ...(existing?.aToB ? { aToB: existing.aToB } : {}),
    ...(existing?.bToA ? { bToA: existing.bToA } : {}),
  });
}

/**
 * Returns a read-only snapshot of directed diplomatic memory (`observerId` -> `subjectId`).
 */
export function getDirectedDiploMemory(state: GameState, observerId: number, subjectId: number): DirectedDiploMemory {
  if (observerId === subjectId) return createEmptyDiploMemory();
  const rel = state.diplomacy.get(diploKey(observerId, subjectId));
  if (!rel) return createEmptyDiploMemory();
  const mem = observerId < subjectId ? rel.aToB : rel.bToA;
  return mem ? { ...mem } : createEmptyDiploMemory();
}

/**
 * Mutates directed diplomatic memory (`observerId` -> `subjectId`) in place,
 * initializing the relation/memory record if needed.
 */
export function mutateDirectedDiploMemory(
  state: GameState,
  observerId: number,
  subjectId: number,
  fn: (mem: DirectedDiploMemory) => void,
): void {
  if (observerId === subjectId) return;
  const key = diploKey(observerId, subjectId);
  let rel = state.diplomacy.get(key);
  if (!rel) {
    rel = { state: "no_contact", turnsLeft: 0 };
    state.diplomacy.set(key, rel);
  }
  if (observerId < subjectId) {
    if (!rel.aToB) rel.aToB = createEmptyDiploMemory();
    fn(rel.aToB);
  } else {
    if (!rel.bToA) rel.bToA = createEmptyDiploMemory();
    fn(rel.bToA);
  }
}

/**
 * Computes Civ 4-style directed diplomatic attitude (`observerId`'s opinion of `subjectId`)
 * with transparent `+/-` modifiers and 5-tier classification (`furious`..`friendly`).
 */
export function computeDiplomaticAttitude(state: GameState, observerId: number, subjectId: number): AttitudeBreakdown {
  if (observerId === subjectId) {
    return { score: 10, tier: "friendly", modifiers: [] };
  }

  const observer = state.players.get(observerId);
  const subject = state.players.get(subjectId);
  const rel = getDiplomaticRelation(state, observerId, subjectId);
  if (!observer || !subject || rel.state === "no_contact") {
    return { score: 0, tier: "cautious", modifiers: [] };
  }

  const modifiers: AttitudeModifier[] = [];
  const push = (code: string, delta: number, label: string) => {
    if (delta !== 0) modifiers.push({ code, delta, label });
  };

  // 1. Base leader disposition from diplomacyTrust
  if (observer.leaderId) {
    const trust = LEADERS[observer.leaderId].personality.diplomacyTrust;
    if (trust >= 70) {
      push("leader_base", 2, "Warm first impression");
    } else if (trust >= 55) {
      push("leader_base", 1, "Favorable first impression");
    } else if (trust <= 35) {
      push("leader_base", -1, "Suspicious of outsiders");
    }
  }

  // 2. Active diplomatic state
  if (rel.state === "alliance") {
    push("state_alliance", 4, "We are steadfast allies");
  } else if (rel.state === "peace" || rel.state === "armistice") {
    push("state_peace", 1, "We are at peace");
  } else if (rel.state === "war") {
    push("state_war", -4, "We are at war!");
  }

  // 3. Directed historical memory
  const mem = getDirectedDiploMemory(state, observerId, subjectId);
  const peaceBonus = Math.min(3, Math.floor(mem.peaceTurns / 10));
  if (peaceBonus > 0 && (rel.state === "peace" || rel.state === "alliance")) {
    push("years_of_peace", peaceBonus, "Years of peace have supplied us with goods");
  }
  if (mem.warDeclarations > 0) {
    push("war_declared", -Math.min(6, mem.warDeclarations * 3), "You declared war on us!");
  }
  if (mem.brokenCeaseFires > 0) {
    push("broken_truce", -Math.min(6, mem.brokenCeaseFires * 3), "You broke our cease-fire!");
  }
  if (mem.spiesCaught > 0) {
    push("spies_caught", -Math.min(6, mem.spiesCaught * 2), "Your spies were caught in our territory!");
  }
  const fairDealsBonus = Math.min(2, Math.floor(mem.treatiesAccepted / 2));
  if (fairDealsBonus > 0) {
    push("fair_dealings", fairDealsBonus, "Our trade and diplomatic dealings have been fair");
  }
  const refusedPenalty = Math.min(2, Math.floor(mem.treatiesRejected / 2));
  if (refusedPenalty > 0) {
    push("refused_deals", -refusedPenalty, "You refused our diplomatic offers");
  }

  // 4. Shared war against a mutual enemy
  let sharedWars = 0;
  for (const pid of state.playerOrder) {
    if (pid === observerId || pid === subjectId) continue;
    const third = state.players.get(pid);
    if (!third?.alive || third.isBarbarian) continue;
    if (areAtWar(state, observerId, pid) && areAtWar(state, subjectId, pid)) {
      sharedWars++;
    }
  }
  if (sharedWars > 0) {
    push("mutual_war", Math.min(4, sharedWars * 2), "Our mutual military struggle brings us closer");
  }

  // 5. Active trade routes between observer and subject cities
  let tradeRoutes = 0;
  for (const c of state.cities.values()) {
    if (c.ownerId !== observerId) continue;
    for (const r of c.tradeRoutes) {
      const partner = state.cities.get(r.partnerCityId);
      if (partner?.ownerId === subjectId) tradeRoutes++;
    }
  }
  if (tradeRoutes > 0) {
    push("trade_routes", Math.min(3, tradeRoutes), "Our open trade routes benefit us both");
  }

  // 6. Embassies & Shared Vision
  const obsHasEmb = hasEmbassy(state, observerId, subjectId);
  const subHasEmb = hasEmbassy(state, subjectId, observerId);
  if (obsHasEmb && subHasEmb) {
    push("embassy", 2, "Mutual embassies foster trust");
  } else if (obsHasEmb || subHasEmb) {
    push("embassy", 1, "Diplomatic embassy established");
  }
  if (rel.state !== "alliance" && hasSharedVision(state, subjectId, observerId)) {
    push("shared_vision", 1, "You share your intelligence with us");
  }
  if (rel.state !== "alliance" && rel.openBorders) {
    push("open_borders", OPEN_BORDERS_ATTITUDE_BONUS, "Our open borders foster mutual trust");
  }

  // 7. Close border tension (adjacent owned tiles between observer and subject, O(1) via border-contact cache)
  const sharedBorderTiles = getSharedBorderTileCount(state, observerId, subjectId);
  if (sharedBorderTiles >= 10) {
    push("close_borders", -3, "Our close borders spark fierce tensions");
  } else if (sharedBorderTiles >= 5) {
    push("close_borders", -2, "Our close borders spark tensions");
  } else if (sharedBorderTiles >= 2) {
    push("close_borders", -1, "Our close borders cause minor friction");
  }

  const score = modifiers.reduce((sum, m) => sum + m.delta, 0);
  return {
    score,
    tier: attitudeScoreToTier(score),
    modifiers,
  };
}

export function areAtWar(state: GameState, a: number, b: number): boolean {
  if (a === b) return false;
  return state.diplomacy.get(diploKey(a, b))?.state === "war";
}

export function areAllied(state: GameState, a: number, b: number): boolean {
  if (a === b) return true;
  return state.diplomacy.get(diploKey(a, b))?.state === "alliance";
}

export function canAttackPlayer(state: GameState, a: number, b: number): boolean {
  if (a === b) return false;
  const rel = state.diplomacy.get(diploKey(a, b))?.state ?? "no_contact";
  return rel === "war" || rel === "no_contact";
}

export function hasOpenBorders(state: GameState, a: number, b: number): boolean {
  if (a === b) return true;
  const rel = state.diplomacy.get(diploKey(a, b));
  if (!rel) return false;
  return rel.state === "alliance" || Boolean(rel.openBorders);
}

/**
 * Civ 4-style border exemptions: Diplomats, Spies, Caravans/Freight, and Explorers
 * may enter foreign territory during peace/cease-fire/armistice without Open Borders.
 */
export function isBorderExemptUnitType(type: UnitTypeId): boolean {
  const def = UNIT_TYPES[type];
  return Boolean(def.isDiplomat || type === "caravan" || type === "freight" || type === "explorer");
}

/**
 * Returns true if `playerId`'s unit of `unitType` may enter a tile owned by `tileOwnerId`.
 * During peace/cease-fire/armistice, non-allied non-exempt units require Open Borders.
 */
export function canEnterForeignTerritory(
  state: GameState,
  playerId: number,
  tileOwnerId: number | null,
  unitType: UnitTypeId,
): boolean {
  if (tileOwnerId === null || tileOwnerId === playerId) return true;
  if (canAttackPlayer(state, playerId, tileOwnerId)) return true;
  if (hasOpenBorders(state, playerId, tileOwnerId)) return true;
  return isBorderExemptUnitType(unitType);
}

/**
 * Fog-safe version of `canEnterForeignTerritory` operating strictly on `PlayerView`.
 */
export function canEnterForeignTerritoryFromView(
  view: {
    readonly self: { readonly id: number };
    readonly diplomacy: readonly {
      readonly playerId: number;
      readonly state: DiplomaticState;
      readonly openBorders?: boolean;
    }[];
  },
  tileOwnerId: number | null | undefined,
  unitType: UnitTypeId,
): boolean {
  if (tileOwnerId == null || tileOwnerId === view.self.id) return true;
  if (isBorderExemptUnitType(unitType)) return true;
  const rel = view.diplomacy.find((d) => d.playerId === tileOwnerId);
  if (!rel) return true;
  if (rel.state === "war" || rel.state === "no_contact" || rel.state === "alliance") return true;
  return Boolean(rel.openBorders);
}

/**
 * Deterministically relocates a single unit to the nearest valid tile (friendly or unowned,
 * passable, without non-allied foreign units), falling back to the owner's capital/first city.
 */
function findNearestBounceDestination(state: GameState, unit: UnitState, excludeOwnerId: number): HexCoord | null {
  const fromTile = state.tiles[hexToIndex(unit, state.topology)];
  if (!fromTile) return null;
  const uDef = UNIT_TYPES[unit.type];
  let bestCoord: HexCoord | null = null;
  let bestDist = Infinity;

  for (let idx = 0; idx < state.tiles.length; idx++) {
    const tile = state.tiles[idx]!;
    if (tile.col === unit.col && tile.row === unit.row) continue;
    if (tile.ownerId === excludeOwnerId) continue;
    if (!canEnterForeignTerritory(state, unit.ownerId, tile.ownerId, unit.type)) continue;

    // Check passability
    let cityAtTile: CityState | null = null;
    for (const c of state.cities.values()) {
      if (c.col === tile.col && c.row === tile.row) {
        cityAtTile = c;
        break;
      }
    }
    const hasFriendlyCity =
      cityAtTile !== null &&
      (cityAtTile.ownerId === unit.ownerId || areAllied(state, unit.ownerId, cityAtTile.ownerId));
    if (cityAtTile && !hasFriendlyCity) continue;

    const cost = getStepMoveCost(unit.type, fromTile, {
      terrain: tile.terrain,
      extras: tile.extras,
      hasFriendlyCity,
    });
    if (!Number.isFinite(cost)) continue;

    // Ensure no non-allied foreign unit occupies destination
    let blockedByForeignUnit = false;
    for (const other of state.units.values()) {
      if (other.id === unit.id || other.transportId != null) continue;
      if (other.col === tile.col && other.row === tile.row && !areAllied(state, unit.ownerId, other.ownerId)) {
        blockedByForeignUnit = true;
        break;
      }
    }
    if (blockedByForeignUnit) continue;

    const dist = hexDistance(unit, tile, state.topology);
    if (dist < bestDist) {
      bestDist = dist;
      bestCoord = { col: tile.col, row: tile.row };
      if (dist === 1 && tile.ownerId === unit.ownerId) break;
    }
  }

  if (bestCoord) return bestCoord;

  // Fallback to owner's capital or first city (if non-sea or coastal)
  if (!isSeaClass(uDef.unitClass)) {
    const ownCities = [...state.cities.values()]
      .filter((c) => c.ownerId === unit.ownerId)
      .sort((a, b) => (b.buildings.has("palace") ? 1 : 0) - (a.buildings.has("palace") ? 1 : 0) || a.id - b.id);
    if (ownCities[0]) {
      return { col: ownCities[0].col, row: ownCities[0].row };
    }
  }
  return null;
}

function moveUnitWithCargo(state: GameState, unit: UnitState, dest: HexCoord, events: GameEvent[]): void {
  const from = { col: unit.col, row: unit.row };
  unit.col = dest.col;
  unit.row = dest.row;
  unit.fortified = false;
  unit.workerTask = null;
  unit.standingOrder = null;
  if (unit.cargoIds && unit.cargoIds.length > 0) {
    for (const cid of unit.cargoIds) {
      const cargo = state.units.get(cid);
      if (cargo) {
        cargo.col = dest.col;
        cargo.row = dest.row;
      }
    }
  }
  events.push({ type: "unit_moved", unitId: unit.id, from, to: dest });
}

/**
 * Ejects non-exempt units owned by `p1` from `p2`'s territory (and vice versa) when borders close.
 */
export function ejectUnitsFromClosedBorders(state: GameState, p1: number, p2: number, events: GameEvent[]): void {
  if (hasOpenBorders(state, p1, p2) || canAttackPlayer(state, p1, p2)) return;
  const units = [...state.units.values()].sort((a, b) => a.id - b.id);
  for (const unit of units) {
    if (unit.transportId != null) continue;
    if (unit.ownerId !== p1 && unit.ownerId !== p2) continue;
    const otherId = unit.ownerId === p1 ? p2 : p1;
    const tile = state.tiles[hexToIndex(unit, state.topology)];
    if (!tile || tile.ownerId !== otherId) continue;
    if (isBorderExemptUnitType(unit.type)) continue;
    const dest = findNearestBounceDestination(state, unit, otherId);
    if (dest) {
      moveUnitWithCargo(state, unit, dest, events);
    }
  }
}

/**
 * Ejects non-allied units from a specific tile (used when a city is traded).
 */
function ejectNonAlliedUnitsFromTile(state: GameState, coord: HexCoord, newOwnerId: number, events: GameEvent[]): void {
  const units = [...state.units.values()].sort((a, b) => a.id - b.id);
  for (const unit of units) {
    if (unit.transportId != null) continue;
    if (unit.col !== coord.col || unit.row !== coord.row) continue;
    if (unit.ownerId === newOwnerId || areAllied(state, unit.ownerId, newOwnerId)) continue;
    const dest = findNearestBounceDestination(state, unit, newOwnerId);
    if (dest) {
      moveUnitWithCargo(state, unit, dest, events);
    }
  }
}

/**
 * Cancels all active Gold-Per-Turn deals between `p1` and `p2`.
 */
export function cancelGptDealsBetween(
  state: GameState,
  p1: number,
  p2: number,
  reason: "war" | "insolvent" | "completed",
  events: GameEvent[],
): void {
  for (let i = state.goldPerTurnDeals.length - 1; i >= 0; i--) {
    const deal = state.goldPerTurnDeals[i]!;
    if ((deal.fromPlayerId === p1 && deal.toPlayerId === p2) || (deal.fromPlayerId === p2 && deal.toPlayerId === p1)) {
      state.goldPerTurnDeals.splice(i, 1);
      events.push({
        type: "gpt_deal_ended",
        dealId: deal.id,
        fromPlayerId: deal.fromPlayerId,
        toPlayerId: deal.toPlayerId,
        reason,
      });
    }
  }
}

/** Net GPT for `playerId` with a specific partner `otherId` (positive = receiving, negative = paying). */
export function getNetGoldPerTurnBetween(state: GameState, playerId: number, otherId: number): number {
  let net = 0;
  for (const deal of state.goldPerTurnDeals) {
    if (deal.toPlayerId === playerId && deal.fromPlayerId === otherId) {
      net += deal.amountPerTurn;
    } else if (deal.fromPlayerId === playerId && deal.toPlayerId === otherId) {
      net -= deal.amountPerTurn;
    }
  }
  return net;
}

/** Total net GPT for `playerId` across all active GPT agreements. */
export function getPlayerNetGoldPerTurnFromDeals(state: GameState, playerId: number): number {
  let net = 0;
  for (const deal of state.goldPerTurnDeals) {
    if (deal.toPlayerId === playerId) net += deal.amountPerTurn;
    else if (deal.fromPlayerId === playerId) net -= deal.amountPerTurn;
  }
  return net;
}

export function hasEmbassy(state: GameState, viewerId: number, targetId: number): boolean {
  if (viewerId === targetId) return true;
  const p = state.players.get(viewerId);
  return p ? p.embassies.has(targetId) : false;
}

export function hasSharedVision(state: GameState, fromId: number, toId: number): boolean {
  if (fromId === toId) return true;
  if (areAllied(state, fromId, toId)) return true;
  const from = state.players.get(fromId);
  return from ? from.sharedVisionTo.has(toId) : false;
}

/**
 * Computes global known-civilization tech catch-up discount (0..40%):
 * proportional to the fraction of other alive non-barbarian civilizations that already
 * know `techId`, capped at `MAX_KNOWN_TECH_DISCOUNT_PCT` (40%).
 */
export function getTechCatchupDiscount(state: GameState, playerId: number, techId: TechId): number {
  let totalOtherAlive = 0;
  let knownByOthers = 0;
  for (const pid of state.playerOrder) {
    if (pid === playerId) continue;
    const other = state.players.get(pid);
    if (!other?.alive || other.isBarbarian) continue;
    totalOtherAlive++;
    if (other.knownTechs.has(techId)) {
      knownByOthers++;
    }
  }
  if (totalOtherAlive === 0 || knownByOthers === 0) return 0;
  return Math.min(
    MAX_KNOWN_TECH_DISCOUNT_PCT,
    Math.round((knownByOthers / totalOtherAlive) * MAX_KNOWN_TECH_DISCOUNT_PCT),
  );
}

/**
 * Computes Embassy Tech Leakage discount (15% per embassy partner who already knows `techId`,
 * capped at 50%, matching Freeciv civ2civ3 `tech_leakage = "Embassies"`).
 */
export function getEmbassyTechLeakDiscount(state: GameState, playerId: number, techId: TechId): number {
  const player = state.players.get(playerId);
  if (!player) return 0;
  let partnersKnowing = 0;
  for (const targetId of player.embassies) {
    const other = state.players.get(targetId);
    if (other?.alive && other.knownTechs.has(techId)) {
      partnersKnowing++;
    }
  }
  return Math.min(50, partnersKnowing * 15);
}

/**
 * Checks if any alive player currently sees a unit or city belonging to an uncontacted player.
 * Transitions the pair from `no_contact` -> `war` (Freeciv default) and emits `first_contact`.
 */
export function checkFirstContacts(state: GameState, events: GameEvent[]): void {
  const aliveIds = state.playerOrder.filter((id) => state.players.get(id)?.alive);
  const VIS_VISIBLE = 2;

  for (const viewerId of aliveIds) {
    const viewer = state.players.get(viewerId)!;
    const levels = viewer.vision.levels;

    for (const unit of state.units.values()) {
      if (unit.ownerId === viewerId) continue;
      if (levels[hexToIndex(unit, state.topology)] !== VIS_VISIBLE) continue;
      if (getDiplomaticRelation(state, viewerId, unit.ownerId).state === "no_contact") {
        setDiplomaticRelation(state, viewerId, unit.ownerId, "war", 0);
        events.push({
          type: "first_contact",
          playerA: Math.min(viewerId, unit.ownerId),
          playerB: Math.max(viewerId, unit.ownerId),
        });
      }
    }

    for (const city of state.cities.values()) {
      if (city.ownerId === viewerId) continue;
      if (levels[hexToIndex(city, state.topology)] !== VIS_VISIBLE) continue;
      if (getDiplomaticRelation(state, viewerId, city.ownerId).state === "no_contact") {
        setDiplomaticRelation(state, viewerId, city.ownerId, "war", 0);
        events.push({
          type: "first_contact",
          playerA: Math.min(viewerId, city.ownerId),
          playerB: Math.max(viewerId, city.ownerId),
        });
      }
    }
  }
}

/**
 * Cancels all active trade routes between cities owned by `p1` and `p2`.
 */
export function cancelTradeRoutesBetween(state: GameState, p1: number, p2: number, events: GameEvent[]): void {
  const cities = [...state.cities.values()].sort((a, b) => a.id - b.id);
  for (const city of cities) {
    if (city.ownerId !== p1 && city.ownerId !== p2) continue;
    const otherOwner = city.ownerId === p1 ? p2 : p1;
    const before = city.tradeRoutes.length;
    city.tradeRoutes = city.tradeRoutes.filter((r) => {
      const partner = state.cities.get(r.partnerCityId);
      if (!partner || partner.ownerId === otherOwner) {
        if (city.id < r.partnerCityId) {
          events.push({
            type: "trade_route_canceled",
            cityAId: city.id,
            cityBId: r.partnerCityId,
            ownerAId: city.ownerId,
            ownerBId: partner?.ownerId ?? otherOwner,
          });
        }
        return false;
      }
      return true;
    });
    if (before !== city.tradeRoutes.length) {
      // already recorded
    }
  }
}

/**
 * Removes any trade routes pointing to or owned by the same player as `city` after capture/destruction.
 */
export function pruneInvalidTradeRoutesForCity(state: GameState, city: CityState, events: GameEvent[]): void {
  city.tradeRoutes = city.tradeRoutes.filter((r) => {
    const partner = state.cities.get(r.partnerCityId);
    if (!partner || partner.ownerId === city.ownerId || areAtWar(state, city.ownerId, partner.ownerId)) {
      if (partner) {
        partner.tradeRoutes = partner.tradeRoutes.filter((pr) => pr.partnerCityId !== city.id);
      }
      events.push({
        type: "trade_route_canceled",
        cityAId: city.id,
        cityBId: r.partnerCityId,
        ownerAId: city.ownerId,
        ...(partner ? { ownerBId: partner.ownerId } : {}),
      });
      return false;
    }
    return true;
  });
}

/**
 * Computes civ2civ3 trade route ongoing trade per turn and one-time Gold bonus on arrival.
 * Intercontinental routes (different land continentId) double ongoing trade (2x).
 */
export function computeTradeRouteYield(
  state: GameState,
  cityA: CityState,
  cityB: CityState,
): { readonly tradePerTurn: number; readonly oneTimeGold: number; readonly intercontinental: boolean } {
  const tileA = state.tiles[hexToIndex(cityA, state.topology)]!;
  const tileB = state.tiles[hexToIndex(cityB, state.topology)]!;
  const intercontinental = tileA.continentId > 0 && tileB.continentId > 0 && tileA.continentId !== tileB.continentId;
  const dist = hexDistance(cityA, cityB, state.topology);

  // Base ongoing trade scales with city sizes + distance, doubled for intercontinental routes
  const baseTrade = Math.max(1, Math.floor((cityA.size + cityB.size + dist) / 4));
  const tradePerTurn = intercontinental ? baseTrade * 2 : baseTrade;
  // civ2civ3 one-time Gold bonus (no bulbs)
  const oneTimeGold = Math.max(10, tradePerTurn * 6 + dist * 2);

  return { tradePerTurn, oneTimeGold, intercontinental };
}

/**
 * Attempts to register a bidirectional trade route between `homeCity` and `targetCity`.
 * Respects MAX_TRADE_ROUTES_PER_CITY = 2; if a city is full, replaces the lowest-value
 * existing route only if the new route yields strictly higher tradePerTurn.
 */
export function installTradeRoute(
  state: GameState,
  homeCity: CityState,
  targetCity: CityState,
  events: GameEvent[],
): { ok: true; tradePerTurn: number; oneTimeGold: number; intercontinental: boolean } | { ok: false; reason: string } {
  if (homeCity.id === targetCity.id) {
    return { ok: false, reason: "Cannot establish a trade route with the same city" };
  }
  if (homeCity.ownerId === targetCity.ownerId) {
    return { ok: false, reason: "civ2civ3 only allows trade routes to foreign cities" };
  }
  const rel = getDiplomaticRelation(state, homeCity.ownerId, targetCity.ownerId).state;
  if (rel === "war" || rel === "no_contact") {
    return { ok: false, reason: "Cannot establish a trade route with a nation at war" };
  }
  if (homeCity.tradeRoutes.some((r) => r.partnerCityId === targetCity.id)) {
    return { ok: false, reason: "Trade route already exists between these cities" };
  }

  const { tradePerTurn, oneTimeGold, intercontinental } = computeTradeRouteYield(state, homeCity, targetCity);

  const canFit = (c: CityState): boolean => {
    if (c.tradeRoutes.length < MAX_TRADE_ROUTES_PER_CITY) return true;
    const minExisting = Math.min(...c.tradeRoutes.map((r) => r.tradePerTurn));
    return tradePerTurn > minExisting;
  };

  if (!canFit(homeCity) || !canFit(targetCity)) {
    return { ok: false, reason: `City already has ${MAX_TRADE_ROUTES_PER_CITY} stronger trade routes` };
  }

  const evictWeakestIfFull = (c: CityState) => {
    if (c.tradeRoutes.length < MAX_TRADE_ROUTES_PER_CITY) return;
    let worstIdx = 0;
    for (let i = 1; i < c.tradeRoutes.length; i++) {
      if (c.tradeRoutes[i]!.tradePerTurn < c.tradeRoutes[worstIdx]!.tradePerTurn) {
        worstIdx = i;
      }
    }
    const [removed] = c.tradeRoutes.splice(worstIdx, 1);
    if (removed) {
      const oldPartner = state.cities.get(removed.partnerCityId);
      if (oldPartner) {
        oldPartner.tradeRoutes = oldPartner.tradeRoutes.filter((r) => r.partnerCityId !== c.id);
      }
      events.push({
        type: "trade_route_canceled",
        cityAId: c.id,
        cityBId: removed.partnerCityId,
        ownerAId: c.ownerId,
        ...(oldPartner ? { ownerBId: oldPartner.ownerId } : {}),
      });
    }
  };

  evictWeakestIfFull(homeCity);
  evictWeakestIfFull(targetCity);

  homeCity.tradeRoutes.push({ partnerCityId: targetCity.id, tradePerTurn, intercontinental });
  targetCity.tradeRoutes.push({ partnerCityId: homeCity.id, tradePerTurn, intercontinental });

  return { ok: true, tradePerTurn, oneTimeGold, intercontinental };
}

function decayNegativeDiploMemory(m: DirectedDiploMemory): void {
  m.nonWarTurns = (m.nonWarTurns ?? 0) + 1;
  if (m.nonWarTurns % DIPLO_MEMORY_DECAY_INTERVAL !== 0) return;
  if (m.warDeclarations > 0) m.warDeclarations -= 1;
  if (m.brokenCeaseFires > 0) m.brokenCeaseFires -= 1;
  if (m.spiesCaught > 0) m.spiesCaught -= 1;
  if (m.treatiesRejected > 0) m.treatiesRejected -= 1;
}

/**
 * Counts down Cease-Fire (16t -> war) and Armistice (5t -> peace) timers on full turn advance,
 * expires stale treaty proposals, decays negative diplomatic memory every 20 non-war turns,
 * processes ongoing Gold-Per-Turn agreements, and tracks consecutive peace/alliance turns.
 */
export function advanceDiplomacyTurn(state: GameState, events: GameEvent[]): void {
  // 1. Expire stale pending treaty proposals silently (no rejection penalty)
  const treatyIds = [...state.treaties.keys()].sort((a, b) => a - b);
  for (const tid of treatyIds) {
    const proposal = state.treaties.get(tid);
    if (!proposal) continue;
    if (state.turn - proposal.createdTurn >= TREATY_PROPOSAL_EXPIRY_TURNS) {
      state.treaties.delete(tid);
      events.push({
        type: "treaty_expired",
        treatyId: proposal.id,
        fromPlayerId: proposal.fromPlayerId,
        toPlayerId: proposal.toPlayerId,
      });
    }
  }

  // 2. Advance pairwise relations, timers, and memory decay
  const keys = [...state.diplomacy.keys()].sort();
  for (const key of keys) {
    const rel = state.diplomacy.get(key)!;
    const [aStr, bStr] = key.split(":");
    const a = Number(aStr);
    const b = Number(bStr);

    if (rel.state === "peace" || rel.state === "alliance") {
      mutateDirectedDiploMemory(state, a, b, (m) => {
        m.peaceTurns += 1;
        decayNegativeDiploMemory(m);
      });
      mutateDirectedDiploMemory(state, b, a, (m) => {
        m.peaceTurns += 1;
        decayNegativeDiploMemory(m);
      });
    } else if (rel.state === "cease_fire" || rel.state === "armistice") {
      mutateDirectedDiploMemory(state, a, b, (m) => {
        decayNegativeDiploMemory(m);
      });
      mutateDirectedDiploMemory(state, b, a, (m) => {
        decayNegativeDiploMemory(m);
      });
    } else if (rel.state === "war") {
      if (rel.aToB) {
        rel.aToB.peaceTurns = 0;
        rel.aToB.nonWarTurns = 0;
      }
      if (rel.bToA) {
        rel.bToA.peaceTurns = 0;
        rel.bToA.nonWarTurns = 0;
      }
    }

    if (rel.turnsLeft <= 0) continue;
    rel.turnsLeft -= 1;
    if (rel.turnsLeft === 0) {
      if (rel.state === "cease_fire") {
        rel.state = "war";
        if (rel.openBorders) {
          rel.openBorders = false;
          events.push({ type: "open_borders_changed", playerA: a, playerB: b, active: false });
        }
        if (rel.aToB) {
          rel.aToB.peaceTurns = 0;
          rel.aToB.nonWarTurns = 0;
        }
        if (rel.bToA) {
          rel.bToA.peaceTurns = 0;
          rel.bToA.nonWarTurns = 0;
        }
        cancelTradeRoutesBetween(state, a, b, events);
        cancelGptDealsBetween(state, a, b, "war", events);
        events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "war" });
      } else if (rel.state === "armistice") {
        rel.state = "peace";
        events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "peace" });
      }
    }
  }

  // 3. Process ongoing Gold-Per-Turn deals deterministically by deal ID
  state.goldPerTurnDeals.sort((x, y) => x.id - y.id);
  for (let i = state.goldPerTurnDeals.length - 1; i >= 0; i--) {
    const deal = state.goldPerTurnDeals[i]!;
    const payer = state.players.get(deal.fromPlayerId);
    const payee = state.players.get(deal.toPlayerId);
    if (!payer?.alive || !payee?.alive || areAtWar(state, deal.fromPlayerId, deal.toPlayerId)) {
      state.goldPerTurnDeals.splice(i, 1);
      events.push({
        type: "gpt_deal_ended",
        dealId: deal.id,
        fromPlayerId: deal.fromPlayerId,
        toPlayerId: deal.toPlayerId,
        reason: "war",
      });
      continue;
    }
    if (payer.gold < deal.amountPerTurn) {
      state.goldPerTurnDeals.splice(i, 1);
      events.push({
        type: "gpt_deal_ended",
        dealId: deal.id,
        fromPlayerId: deal.fromPlayerId,
        toPlayerId: deal.toPlayerId,
        reason: "insolvent",
      });
      continue;
    }
    payer.gold -= deal.amountPerTurn;
    payee.gold += deal.amountPerTurn;
    deal.turnsLeft -= 1;
    if (deal.turnsLeft <= 0) {
      state.goldPerTurnDeals.splice(i, 1);
      events.push({
        type: "gpt_deal_ended",
        dealId: deal.id,
        fromPlayerId: deal.fromPlayerId,
        toPlayerId: deal.toPlayerId,
        reason: "completed",
      });
    }
  }
}

/**
 * Shares explored map memory from `fromPlayerId` to `toPlayerId`.
 */
function shareMapMemory(state: GameState, fromPlayerId: number, toPlayerId: number): void {
  const from = state.players.get(fromPlayerId);
  const to = state.players.get(toPlayerId);
  if (!from || !to) return;
  const VIS_UNKNOWN = 0;
  const VIS_FOGGED = 1;
  for (let idx = 0; idx < state.tiles.length; idx++) {
    if (from.vision.levels[idx]! > VIS_UNKNOWN && to.vision.levels[idx] === VIS_UNKNOWN) {
      to.vision.levels[idx] = VIS_FOGGED;
      const snap = from.vision.memory.get(idx);
      if (snap) {
        to.vision.memory.set(idx, { ...snap, extras: [...snap.extras] });
      }
    }
  }
}

/**
 * Validates that every clause in a treaty belongs strictly to the two treaty participants
 * and has finite, safe-integer positive gold amounts and valid technology IDs.
 */
export function validateTreatyClauses(
  fromPlayerId: number,
  toPlayerId: number,
  clauses: readonly TreatyClause[],
): { ok: true } | { ok: false; reason: string } {
  if (!Number.isInteger(fromPlayerId) || !Number.isInteger(toPlayerId) || fromPlayerId === toPlayerId) {
    return { ok: false, reason: "Invalid treaty participants" };
  }
  if (clauses.length === 0) {
    return { ok: false, reason: "Treaty must contain at least one clause" };
  }
  const isParticipantPair = (a: number, b: number): boolean =>
    (a === fromPlayerId && b === toPlayerId) || (a === toPlayerId && b === fromPlayerId);

  for (const clause of clauses) {
    switch (clause.kind) {
      case "cease_fire":
      case "peace":
      case "alliance":
      case "open_borders":
        break;
      case "embassy":
      case "shared_vision":
      case "map":
        if (!isParticipantPair(clause.fromPlayerId, clause.toPlayerId)) {
          return { ok: false, reason: "Treaty clause participants must match treaty parties" };
        }
        break;
      case "gold":
        if (!isParticipantPair(clause.fromPlayerId, clause.toPlayerId)) {
          return { ok: false, reason: "Gold clause participants must match treaty parties" };
        }
        if (typeof clause.amount !== "number" || !Number.isSafeInteger(clause.amount) || clause.amount <= 0) {
          return { ok: false, reason: "Gold amount must be a positive integer" };
        }
        break;
      case "gold_per_turn":
        if (!isParticipantPair(clause.fromPlayerId, clause.toPlayerId)) {
          return { ok: false, reason: "Gold-per-turn clause participants must match treaty parties" };
        }
        if (
          typeof clause.amountPerTurn !== "number" ||
          !Number.isSafeInteger(clause.amountPerTurn) ||
          clause.amountPerTurn <= 0
        ) {
          return { ok: false, reason: "Gold-per-turn amount must be a positive integer" };
        }
        break;
      case "tech":
        if (!isParticipantPair(clause.fromPlayerId, clause.toPlayerId)) {
          return { ok: false, reason: "Tech clause participants must match treaty parties" };
        }
        if (typeof clause.techId !== "string" || !(clause.techId in TECHS)) {
          return { ok: false, reason: "Unknown technology in treaty clause" };
        }
        break;
      case "city":
        if (!isParticipantPair(clause.fromPlayerId, clause.toPlayerId)) {
          return { ok: false, reason: "City clause participants must match treaty parties" };
        }
        if (typeof clause.cityId !== "number" || !Number.isInteger(clause.cityId) || clause.cityId <= 0) {
          return { ok: false, reason: "Invalid city ID in treaty clause" };
        }
        break;
      default:
        return { ok: false, reason: "Unknown treaty clause kind" };
    }
  }
  return { ok: true };
}

/**
 * Validates and atomically executes all clauses in an accepted `TreatyProposal`.
 */
export function executeTreaty(
  state: GameState,
  proposal: TreatyProposal,
  events: GameEvent[],
): { ok: true } | { ok: false; reason: string } {
  const pA = state.players.get(proposal.fromPlayerId);
  const pB = state.players.get(proposal.toPlayerId);
  if (!pA || !pB || !pA.alive || !pB.alive || pA.id === pB.id) {
    return { ok: false, reason: "Invalid treaty participants" };
  }

  const clauseCheck = validateTreatyClauses(proposal.fromPlayerId, proposal.toPlayerId, proposal.clauses);
  if (!clauseCheck.ok) return clauseCheck;

  // Validate gold, city & chained tech clauses atomically before mutating anything
  const goldOut = new Map<number, number>();
  const citiesTradedAwayCount = new Map<number, number>();
  const seenCityIds = new Set<number>();
  const techClausesByRecipient = new Map<number, { giverId: number; techId: TechId }[]>();

  for (const clause of proposal.clauses) {
    if (clause.kind === "gold") {
      if (!Number.isSafeInteger(clause.amount) || clause.amount <= 0) {
        return { ok: false, reason: "Gold amount must be a positive integer" };
      }
      const giver = state.players.get(clause.fromPlayerId);
      const total = (goldOut.get(clause.fromPlayerId) ?? 0) + clause.amount;
      if (!giver || !Number.isSafeInteger(total) || giver.gold < total) {
        return { ok: false, reason: "Insufficient gold to fulfill treaty" };
      }
      goldOut.set(clause.fromPlayerId, total);
    } else if (clause.kind === "tech") {
      const giver = state.players.get(clause.fromPlayerId);
      const receiver = state.players.get(clause.toPlayerId);
      if (!giver || !receiver || !giver.knownTechs.has(clause.techId)) {
        return { ok: false, reason: "Giver does not know proposed technology" };
      }
      const list = techClausesByRecipient.get(clause.toPlayerId) ?? [];
      list.push({ giverId: clause.fromPlayerId, techId: clause.techId });
      techClausesByRecipient.set(clause.toPlayerId, list);
    } else if (clause.kind === "city") {
      if (seenCityIds.has(clause.cityId)) {
        return { ok: false, reason: "Duplicate city in treaty clauses" };
      }
      seenCityIds.add(clause.cityId);
      const city = state.cities.get(clause.cityId);
      if (!city || city.ownerId !== clause.fromPlayerId) {
        return { ok: false, reason: "Giver does not own proposed city" };
      }
      if (city.buildings.has("palace")) {
        return { ok: false, reason: "Cannot trade a civilization's capital city" };
      }
      citiesTradedAwayCount.set(clause.fromPlayerId, (citiesTradedAwayCount.get(clause.fromPlayerId) ?? 0) + 1);
    }
  }

  // Ensure neither player trades away their last remaining city
  for (const [giverId, count] of citiesTradedAwayCount) {
    let ownedCount = 0;
    for (const c of state.cities.values()) {
      if (c.ownerId === giverId) ownedCount++;
    }
    if (ownedCount - count < 1) {
      return { ok: false, reason: "Cannot trade away a civilization's last remaining city" };
    }
  }

  // Validate chained tech trades via fixed-point prerequisite resolution (order-independent)
  for (const [receiverId, pendingTechs] of techClausesByRecipient) {
    const receiver = state.players.get(receiverId)!;
    const simulatedKnown = new Set<TechId>(receiver.knownTechs);
    const remaining = pendingTechs.filter((t) => !simulatedKnown.has(t.techId));
    let progressed = true;
    while (remaining.length > 0 && progressed) {
      progressed = false;
      for (let i = remaining.length - 1; i >= 0; i--) {
        const entry = remaining[i]!;
        if (canResearchTech(entry.techId, simulatedKnown)) {
          simulatedKnown.add(entry.techId);
          remaining.splice(i, 1);
          progressed = true;
        }
      }
    }
    if (remaining.length > 0) {
      return { ok: false, reason: "Recipient lacks prerequisites for proposed technology" };
    }
  }

  const a = Math.min(pA.id, pB.id);
  const b = Math.max(pA.id, pB.id);
  const curRel = getDiplomaticRelation(state, a, b).state;
  let becameNonWar = false;
  let grantedOpenBorders = false;

  for (const clause of proposal.clauses) {
    switch (clause.kind) {
      case "cease_fire":
        setDiplomaticRelation(state, a, b, "cease_fire", CEASE_FIRE_TURNS);
        events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "cease_fire" });
        becameNonWar = true;
        break;
      case "peace":
        if (curRel === "war") {
          setDiplomaticRelation(state, a, b, "armistice", ARMISTICE_TURNS);
          events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "armistice" });
        } else {
          setDiplomaticRelation(state, a, b, "peace", 0);
          events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "peace" });
        }
        becameNonWar = true;
        break;
      case "alliance":
        setDiplomaticRelation(state, a, b, "alliance", 0);
        pA.sharedVisionTo.add(pB.id);
        pB.sharedVisionTo.add(pA.id);
        events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "alliance" });
        grantedOpenBorders = true;
        break;
      case "open_borders": {
        const key = diploKey(a, b);
        const rel = state.diplomacy.get(key);
        if (rel && !rel.openBorders) {
          rel.openBorders = true;
          events.push({ type: "open_borders_changed", playerA: a, playerB: b, active: true });
        } else if (!rel) {
          state.diplomacy.set(key, { state: "peace", turnsLeft: 0, openBorders: true });
          events.push({ type: "open_borders_changed", playerA: a, playerB: b, active: true });
        }
        grantedOpenBorders = true;
        break;
      }
      case "embassy": {
        const receiver = state.players.get(clause.toPlayerId);
        if (receiver) {
          receiver.embassies.add(clause.fromPlayerId);
          events.push({ type: "embassy_established", viewerId: clause.toPlayerId, targetId: clause.fromPlayerId });
        }
        break;
      }
      case "shared_vision": {
        const giver = state.players.get(clause.fromPlayerId);
        if (giver) giver.sharedVisionTo.add(clause.toPlayerId);
        break;
      }
      case "map":
        shareMapMemory(state, clause.fromPlayerId, clause.toPlayerId);
        break;
      case "gold": {
        const giver = state.players.get(clause.fromPlayerId)!;
        const receiver = state.players.get(clause.toPlayerId)!;
        giver.gold -= clause.amount;
        receiver.gold += clause.amount;
        break;
      }
      case "gold_per_turn": {
        state.goldPerTurnDeals.push({
          id: state.nextGptDealId++,
          fromPlayerId: clause.fromPlayerId,
          toPlayerId: clause.toPlayerId,
          amountPerTurn: clause.amountPerTurn,
          turnsLeft: GPT_TREATY_TURNS,
        });
        break;
      }
      case "tech": {
        const receiver = state.players.get(clause.toPlayerId)!;
        if (!receiver.knownTechs.has(clause.techId)) {
          receiver.knownTechs.add(clause.techId);
          events.push({ type: "tech_researched", playerId: receiver.id, techId: clause.techId });
          if (receiver.currentResearch === clause.techId) {
            receiver.currentResearch = null;
          }
          if (receiver.researchGoal === clause.techId) {
            receiver.researchGoal = null;
          }
        }
        break;
      }
      case "city": {
        const city = state.cities.get(clause.cityId)!;
        city.ownerId = clause.toPlayerId;
        city.manualWorkers = false;
        city.disorderTurns = 0;
        for (const info of state.builtWonders.values()) {
          if (info.cityId === city.id) info.ownerId = clause.toPlayerId;
        }
        pruneInvalidTradeRoutesForCity(state, city, events);
        assignCityWorkers(state, city);
        recomputeBorders(state);
        ejectNonAlliedUnitsFromTile(state, { col: city.col, row: city.row }, clause.toPlayerId, events);
        events.push({
          type: "city_traded",
          cityId: city.id,
          fromPlayerId: clause.fromPlayerId,
          toPlayerId: clause.toPlayerId,
          coord: { col: city.col, row: city.row },
        });
        break;
      }
    }
  }

  // If peace/cease-fire was signed without Open Borders, eject stranded military units cleanly
  if (becameNonWar && !grantedOpenBorders && !hasOpenBorders(state, a, b)) {
    ejectUnitsFromClosedBorders(state, a, b, events);
  }

  return { ok: true };
}
