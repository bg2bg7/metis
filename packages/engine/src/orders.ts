import {
  BUILDINGS,
  canResearchTech,
  GOVERNMENTS,
  type GovernmentId,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getFoodWastePct,
  getMissingPrereqChain,
  getNextTechForGoal,
  getRushBuyCost,
  getUnitUpgradeCost,
  getUpgradeTarget,
  type HexCoord,
  hasSmallWonderBit,
  hexDistance,
  hexToIndex,
  SPECIALISTS,
  TECHS,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import { computeTileYield, getGovernorWeights, type TileYieldOptions } from "./city";
import {
  CITY_GOVERNOR_FOCUSES,
  type CityEconomySummary,
  type CityGovernorFocus,
  type CitySpecialists,
  type CityView,
  type PlayerView,
  type ProductionTarget,
  type TreatyClause,
  type UnitAutoMode,
  type UnitOrderAction,
  type UnitView,
} from "./state";

export const TURN_ORDERS_VERSION = 1;

export const ORDER_LIMITS = {
  maxUnits: 1024,
  maxCities: 512,
  maxPathLength: 256,
  maxBuildQueue: 32,
  maxWorkedTiles: 32,
  maxDiplomacyEntries: 64,
  maxTreatyClauses: 32,
  maxCityNameLength: 64,
} as const;

export interface UnitOrder {
  readonly unitId: number;
  /** Ordered sequence of adjacent hex steps (may enter fogged/unknown tiles). */
  readonly path?: readonly HexCoord[];
  /** Optional terminal action performed after path completes (or immediately if no path). */
  readonly action?: UnitOrderAction;
  /** Explicitly clears any persisted multi-turn standing order on this unit. */
  readonly clearStandingOrder?: boolean;
}

export interface CityOrder {
  readonly cityId: number;
  readonly production?: ProductionTarget;
  readonly buildQueue?: readonly ProductionTarget[];
  /** `null` re-enables Auto-Governor; array sets manual worked tile indices. */
  readonly workedTileIndices?: readonly number[] | null;
  readonly specialists?: Readonly<CitySpecialists>;
  /** Sets the Auto-Governor focus preset (also re-enables Auto-Governor unless manual workers are specified). */
  readonly governorFocus?: CityGovernorFocus;
  readonly buyProduction?: boolean;
  /** Next unowned tile in city radius to acquire on cultural border expansion (`null` clears selection). */
  readonly cultureTargetTileIdx?: number | null;
}

export interface EmpireOrder {
  readonly research?: TechId;
  readonly researchGoal?: TechId | null;
  readonly taxRates?: { readonly tax: number; readonly luxury: number; readonly science: number };
  readonly revolution?: Exclude<GovernmentId, "anarchy">;
  readonly launchSpaceship?: boolean;
}

export interface ProposeTreatyOrder {
  readonly toPlayerId: number;
  readonly clauses: readonly TreatyClause[];
}

export interface RespondTreatyOrder {
  readonly treatyId: number;
  readonly accept: boolean;
}

export interface DiplomacyOrder {
  readonly proposeTreaties?: readonly ProposeTreatyOrder[];
  readonly respondTreaties?: readonly RespondTreatyOrder[];
  readonly declareWars?: readonly number[];
  readonly cancelOpenBorders?: readonly number[];
}

export interface TurnOrders {
  readonly version: number;
  readonly turn: number;
  readonly units: readonly UnitOrder[];
  readonly cities: readonly CityOrder[];
  readonly empire?: EmpireOrder;
  readonly diplomacy?: DiplomacyOrder;
}

export interface OrderValidationIssue {
  readonly scope: "turn" | "unit" | "city" | "empire" | "diplomacy";
  readonly entityId?: number;
  readonly reason: string;
}

export interface EffectiveUnitPlan {
  readonly unitId: number;
  readonly path: readonly HexCoord[];
  readonly action?: UnitOrderAction;
  readonly autoMode?: UnitAutoMode;
  readonly isStanding: boolean;
  /** True when the player queued `clearStandingOrder` to cancel an active multi-turn worker task. */
  readonly cancelQueued?: boolean;
}

export interface PlanningPreview {
  /** Derived PlayerView reflecting planned empire/city/gold changes (strictly fog-safe). */
  readonly view: PlayerView;
  /** Planned gold spent this turn (rush-buys + unit upgrades). */
  readonly plannedGoldSpent: number;
  /** Effective planned orders per owned unit (merging TurnOrders + unit.standingOrder). */
  readonly unitPlans: ReadonlyMap<number, EffectiveUnitPlan>;
  /** Non-fatal validation issues detected against current PlayerView. */
  readonly issues: readonly OrderValidationIssue[];
}

export function createEmptyTurnOrders(turn: number): TurnOrders {
  return {
    version: TURN_ORDERS_VERSION,
    turn,
    units: [],
    cities: [],
  };
}

function isHexCoord(v: unknown): v is HexCoord {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.col === "number" && Number.isInteger(o.col) && typeof o.row === "number" && Number.isInteger(o.row);
}

const VALID_WORKER_TASKS = new Set<string>([
  "road",
  "railroad",
  "maglev",
  "irrigation",
  "farmland",
  "mine",
  "fortress",
  "airbase",
  "buoy",
  "clear_terrain",
  "plant_forest",
  "transform_terrain",
  "clean_pollution",
  "clean_fallout",
]);

const VALID_DIPLOMAT_ACTIONS = new Set<string>([
  "establish_embassy",
  "investigate_city",
  "steal_tech",
  "sabotage_production",
  "sabotage_building",
  "bribe_unit",
  "incite_revolt",
  "poison_water",
  "sabotage_unit",
]);

function isUnitOrderAction(v: unknown): v is UnitOrderAction {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (typeof o.kind !== "string") return false;
  switch (o.kind) {
    case "attack":
    case "bombard":
    case "detonate_nuke":
      return isHexCoord(o.target);
    case "unload":
    case "paradrop":
      return isHexCoord(o.to);
    case "fortify":
    case "upgrade":
    case "auto_explore":
    case "auto_worker":
    case "auto_connect":
    case "disband":
    case "set_home_city":
    case "pillage":
    case "skip":
      return true;
    case "found_city":
      return o.name === undefined || (typeof o.name === "string" && o.name.length <= ORDER_LIMITS.maxCityNameLength);
    case "work_tile":
      return typeof o.task === "string" && VALID_WORKER_TASKS.has(o.task);
    case "load":
      return typeof o.transportId === "number" && Number.isInteger(o.transportId);
    case "diplomat_action":
      return (
        typeof o.action === "string" &&
        VALID_DIPLOMAT_ACTIONS.has(o.action) &&
        (o.targetCityId === undefined || (typeof o.targetCityId === "number" && Number.isInteger(o.targetCityId))) &&
        (o.targetUnitId === undefined || (typeof o.targetUnitId === "number" && Number.isInteger(o.targetUnitId))) &&
        (o.targetTechId === undefined || (typeof o.targetTechId === "string" && o.targetTechId in TECHS)) &&
        (o.targetBuildingId === undefined ||
          (typeof o.targetBuildingId === "string" && o.targetBuildingId in BUILDINGS))
      );
    case "establish_trade_route":
    case "establish_embassy":
      return typeof o.targetCityId === "number" && Number.isInteger(o.targetCityId);
    default:
      return false;
  }
}

function parseTreatyClause(v: unknown): TreatyClause | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.kind !== "string") return null;
  switch (o.kind) {
    case "cease_fire":
    case "peace":
    case "alliance":
    case "open_borders":
      return { kind: o.kind };
    case "embassy":
    case "shared_vision":
    case "map": {
      if (
        typeof o.fromPlayerId !== "number" ||
        !Number.isInteger(o.fromPlayerId) ||
        typeof o.toPlayerId !== "number" ||
        !Number.isInteger(o.toPlayerId) ||
        o.fromPlayerId === o.toPlayerId
      ) {
        return null;
      }
      return { kind: o.kind, fromPlayerId: o.fromPlayerId, toPlayerId: o.toPlayerId };
    }
    case "gold": {
      if (
        typeof o.fromPlayerId !== "number" ||
        !Number.isInteger(o.fromPlayerId) ||
        typeof o.toPlayerId !== "number" ||
        !Number.isInteger(o.toPlayerId) ||
        o.fromPlayerId === o.toPlayerId ||
        typeof o.amount !== "number" ||
        !Number.isSafeInteger(o.amount) ||
        o.amount <= 0
      ) {
        return null;
      }
      return { kind: "gold", fromPlayerId: o.fromPlayerId, toPlayerId: o.toPlayerId, amount: o.amount };
    }
    case "gold_per_turn": {
      if (
        typeof o.fromPlayerId !== "number" ||
        !Number.isInteger(o.fromPlayerId) ||
        typeof o.toPlayerId !== "number" ||
        !Number.isInteger(o.toPlayerId) ||
        o.fromPlayerId === o.toPlayerId ||
        typeof o.amountPerTurn !== "number" ||
        !Number.isSafeInteger(o.amountPerTurn) ||
        o.amountPerTurn <= 0
      ) {
        return null;
      }
      return {
        kind: "gold_per_turn",
        fromPlayerId: o.fromPlayerId,
        toPlayerId: o.toPlayerId,
        amountPerTurn: o.amountPerTurn,
      };
    }
    case "city": {
      if (
        typeof o.fromPlayerId !== "number" ||
        !Number.isInteger(o.fromPlayerId) ||
        typeof o.toPlayerId !== "number" ||
        !Number.isInteger(o.toPlayerId) ||
        o.fromPlayerId === o.toPlayerId ||
        typeof o.cityId !== "number" ||
        !Number.isInteger(o.cityId) ||
        o.cityId <= 0
      ) {
        return null;
      }
      return {
        kind: "city",
        fromPlayerId: o.fromPlayerId,
        toPlayerId: o.toPlayerId,
        cityId: o.cityId,
      };
    }
    default:
      return null;
  }
}

function isProductionTarget(v: unknown): v is ProductionTarget {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (o.kind === "unit") return typeof o.id === "string" && o.id in UNIT_TYPES;
  if (o.kind === "building") return typeof o.id === "string" && o.id in BUILDINGS;
  return false;
}

const validatedTurnOrders = new WeakSet<TurnOrders>();

/**
 * Returns true if `orders` was already produced by `parseTurnOrders()` so callers
 * (e.g., `GameRoom` receiving messages already parsed by `parseClientMessage()`)
 * can avoid redundant validation passes.
 */
export function isValidatedTurnOrders(orders: TurnOrders): boolean {
  return validatedTurnOrders.has(orders);
}

/**
 * Validates and parses an untrusted JSON payload into a clean `TurnOrders` object.
 * Returns `null` if structurally invalid.
 */
export function parseTurnOrders(raw: unknown): TurnOrders | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== "number" || obj.version !== TURN_ORDERS_VERSION) return null;
  if (typeof obj.turn !== "number" || !Number.isInteger(obj.turn) || obj.turn < 1) return null;
  if (!Array.isArray(obj.units) || !Array.isArray(obj.cities)) return null;
  if (obj.units.length > ORDER_LIMITS.maxUnits || obj.cities.length > ORDER_LIMITS.maxCities) return null;

  const units: UnitOrder[] = [];
  for (const item of obj.units) {
    if (!item || typeof item !== "object") return null;
    const u = item as Record<string, unknown>;
    if (typeof u.unitId !== "number" || !Number.isInteger(u.unitId)) return null;
    let path: HexCoord[] | undefined;
    if (u.path !== undefined) {
      if (!Array.isArray(u.path) || u.path.length > ORDER_LIMITS.maxPathLength) return null;
      path = [];
      for (const h of u.path) {
        if (!isHexCoord(h)) return null;
        path.push({ col: h.col, row: h.row });
      }
    }
    let action: UnitOrderAction | undefined;
    if (u.action !== undefined) {
      if (!isUnitOrderAction(u.action)) return null;
      action = u.action;
    }
    if (u.clearStandingOrder !== undefined && typeof u.clearStandingOrder !== "boolean") return null;
    units.push({
      unitId: u.unitId,
      ...(path ? { path } : {}),
      ...(action ? { action } : {}),
      ...(u.clearStandingOrder ? { clearStandingOrder: true } : {}),
    });
  }

  const cities: CityOrder[] = [];
  for (const item of obj.cities) {
    if (!item || typeof item !== "object") return null;
    const c = item as Record<string, unknown>;
    if (typeof c.cityId !== "number" || !Number.isInteger(c.cityId)) return null;
    if (c.production !== undefined && !isProductionTarget(c.production)) return null;
    if (c.buildQueue !== undefined) {
      if (
        !Array.isArray(c.buildQueue) ||
        c.buildQueue.length > ORDER_LIMITS.maxBuildQueue ||
        !c.buildQueue.every(isProductionTarget)
      ) {
        return null;
      }
    }
    if (c.workedTileIndices !== undefined && c.workedTileIndices !== null) {
      if (
        !Array.isArray(c.workedTileIndices) ||
        c.workedTileIndices.length > ORDER_LIMITS.maxWorkedTiles ||
        !c.workedTileIndices.every((n) => typeof n === "number" && Number.isInteger(n))
      ) {
        return null;
      }
    }
    if (c.specialists !== undefined) {
      if (!c.specialists || typeof c.specialists !== "object") return null;
      const sp = c.specialists as Record<string, unknown>;
      if (
        typeof sp.entertainer !== "number" ||
        !Number.isInteger(sp.entertainer) ||
        sp.entertainer < 0 ||
        typeof sp.taxman !== "number" ||
        !Number.isInteger(sp.taxman) ||
        sp.taxman < 0 ||
        typeof sp.scientist !== "number" ||
        !Number.isInteger(sp.scientist) ||
        sp.scientist < 0
      ) {
        return null;
      }
    }
    if (c.governorFocus !== undefined) {
      if (
        typeof c.governorFocus !== "string" ||
        !CITY_GOVERNOR_FOCUSES.includes(c.governorFocus as CityGovernorFocus)
      ) {
        return null;
      }
    }
    if (c.buyProduction !== undefined && typeof c.buyProduction !== "boolean") return null;
    if (
      c.cultureTargetTileIdx !== undefined &&
      c.cultureTargetTileIdx !== null &&
      (typeof c.cultureTargetTileIdx !== "number" || !Number.isInteger(c.cultureTargetTileIdx))
    ) {
      return null;
    }
    cities.push({
      cityId: c.cityId,
      ...(c.production ? { production: c.production as ProductionTarget } : {}),
      ...(c.buildQueue ? { buildQueue: [...(c.buildQueue as ProductionTarget[])] } : {}),
      ...(c.workedTileIndices !== undefined
        ? { workedTileIndices: c.workedTileIndices === null ? null : [...(c.workedTileIndices as number[])] }
        : {}),
      ...(c.specialists ? { specialists: { ...(c.specialists as CitySpecialists) } } : {}),
      ...(c.governorFocus !== undefined ? { governorFocus: c.governorFocus as CityGovernorFocus } : {}),
      ...(c.buyProduction !== undefined ? { buyProduction: c.buyProduction } : {}),
      ...(c.cultureTargetTileIdx !== undefined
        ? { cultureTargetTileIdx: c.cultureTargetTileIdx as number | null }
        : {}),
    });
  }

  let empire: EmpireOrder | undefined;
  if (obj.empire !== undefined) {
    if (!obj.empire || typeof obj.empire !== "object") return null;
    const e = obj.empire as Record<string, unknown>;
    if (e.research !== undefined && (typeof e.research !== "string" || !(e.research in TECHS))) return null;
    if (
      e.researchGoal !== undefined &&
      e.researchGoal !== null &&
      (typeof e.researchGoal !== "string" || !(e.researchGoal in TECHS))
    ) {
      return null;
    }
    if (
      e.revolution !== undefined &&
      (typeof e.revolution !== "string" || e.revolution === "anarchy" || !(e.revolution in GOVERNMENTS))
    ) {
      return null;
    }
    if (e.launchSpaceship !== undefined && typeof e.launchSpaceship !== "boolean") return null;
    if (e.taxRates !== undefined) {
      if (!e.taxRates || typeof e.taxRates !== "object") return null;
      const tr = e.taxRates as Record<string, unknown>;
      if (
        typeof tr.tax !== "number" ||
        !Number.isInteger(tr.tax) ||
        tr.tax < 0 ||
        tr.tax > 100 ||
        typeof tr.luxury !== "number" ||
        !Number.isInteger(tr.luxury) ||
        tr.luxury < 0 ||
        tr.luxury > 100 ||
        typeof tr.science !== "number" ||
        !Number.isInteger(tr.science) ||
        tr.science < 0 ||
        tr.science > 100
      ) {
        return null;
      }
    }
    empire = {
      ...(e.research !== undefined ? { research: e.research as TechId } : {}),
      ...(e.researchGoal !== undefined ? { researchGoal: e.researchGoal as TechId | null } : {}),
      ...(e.taxRates !== undefined
        ? { taxRates: { ...(e.taxRates as { tax: number; luxury: number; science: number }) } }
        : {}),
      ...(e.revolution !== undefined ? { revolution: e.revolution as Exclude<GovernmentId, "anarchy"> } : {}),
      ...(e.launchSpaceship !== undefined ? { launchSpaceship: e.launchSpaceship } : {}),
    };
  }

  let diplomacy: DiplomacyOrder | undefined;
  if (obj.diplomacy !== undefined) {
    if (!obj.diplomacy || typeof obj.diplomacy !== "object") return null;
    const d = obj.diplomacy as Record<string, unknown>;
    let declareWars: number[] | undefined;
    if (d.declareWars !== undefined) {
      if (
        !Array.isArray(d.declareWars) ||
        d.declareWars.length > ORDER_LIMITS.maxDiplomacyEntries ||
        !d.declareWars.every((n) => typeof n === "number" && Number.isInteger(n))
      ) {
        return null;
      }
      declareWars = [...(d.declareWars as number[])];
    }
    let respondTreaties: RespondTreatyOrder[] | undefined;
    if (d.respondTreaties !== undefined) {
      if (!Array.isArray(d.respondTreaties) || d.respondTreaties.length > ORDER_LIMITS.maxDiplomacyEntries) {
        return null;
      }
      respondTreaties = [];
      for (const r of d.respondTreaties) {
        if (!r || typeof r !== "object") return null;
        const ro = r as Record<string, unknown>;
        if (typeof ro.treatyId !== "number" || !Number.isInteger(ro.treatyId) || typeof ro.accept !== "boolean") {
          return null;
        }
        respondTreaties.push({ treatyId: ro.treatyId, accept: ro.accept });
      }
    }
    let proposeTreaties: ProposeTreatyOrder[] | undefined;
    if (d.proposeTreaties !== undefined) {
      if (!Array.isArray(d.proposeTreaties) || d.proposeTreaties.length > ORDER_LIMITS.maxDiplomacyEntries) {
        return null;
      }
      proposeTreaties = [];
      for (const p of d.proposeTreaties) {
        if (!p || typeof p !== "object") return null;
        const po = p as Record<string, unknown>;
        if (
          typeof po.toPlayerId !== "number" ||
          !Number.isInteger(po.toPlayerId) ||
          !Array.isArray(po.clauses) ||
          po.clauses.length === 0 ||
          po.clauses.length > ORDER_LIMITS.maxTreatyClauses
        ) {
          return null;
        }
        const clauses: TreatyClause[] = [];
        for (const rawClause of po.clauses) {
          const parsedClause = parseTreatyClause(rawClause);
          if (!parsedClause) return null;
          clauses.push(parsedClause);
        }
        proposeTreaties.push({ toPlayerId: po.toPlayerId, clauses });
      }
    }
    let cancelOpenBorders: number[] | undefined;
    if (d.cancelOpenBorders !== undefined) {
      if (
        !Array.isArray(d.cancelOpenBorders) ||
        d.cancelOpenBorders.length > ORDER_LIMITS.maxDiplomacyEntries ||
        !d.cancelOpenBorders.every((n) => typeof n === "number" && Number.isInteger(n))
      ) {
        return null;
      }
      cancelOpenBorders = [...(d.cancelOpenBorders as number[])];
    }
    diplomacy = {
      ...(declareWars ? { declareWars } : {}),
      ...(cancelOpenBorders ? { cancelOpenBorders } : {}),
      ...(respondTreaties ? { respondTreaties } : {}),
      ...(proposeTreaties ? { proposeTreaties } : {}),
    };
  }

  const parsed: TurnOrders = {
    version: TURN_ORDERS_VERSION,
    turn: obj.turn,
    units,
    cities,
    ...(empire ? { empire } : {}),
    ...(diplomacy ? { diplomacy } : {}),
  };
  validatedTurnOrders.add(parsed);
  return parsed;
}

/**
 * Pure fog-safe validation of `TurnOrders` against a player's `PlayerView`.
 */
export function validateTurnOrders(view: PlayerView, orders: TurnOrders): readonly OrderValidationIssue[] {
  const issues: OrderValidationIssue[] = [];
  if (orders.turn !== view.turn) {
    issues.push({ scope: "turn", reason: `Order turn ${orders.turn} does not match current turn ${view.turn}` });
  }

  const ownUnits = new Map<number, UnitView>();
  for (const u of view.units) {
    if (u.ownerId === view.self.id) ownUnits.set(u.id, u);
  }
  const ownCities = new Map<number, CityView>();
  for (const c of view.cities) {
    if (c.ownerId === view.self.id) ownCities.set(c.id, c);
  }
  const knownTechs = new Set<TechId>(view.self.knownTechs);

  const seenUnits = new Set<number>();
  for (const uo of orders.units) {
    if (seenUnits.has(uo.unitId)) {
      issues.push({ scope: "unit", entityId: uo.unitId, reason: "Duplicate order for unit" });
      continue;
    }
    seenUnits.add(uo.unitId);
    const unit = ownUnits.get(uo.unitId);
    if (!unit) {
      issues.push({ scope: "unit", entityId: uo.unitId, reason: "Unit not found or not owned" });
      continue;
    }
    if (uo.path && uo.path.length > 0) {
      let prev: HexCoord = { col: unit.col, row: unit.row };
      for (const step of uo.path) {
        if (step.col < 0 || step.col >= view.topology.width || step.row < 0 || step.row >= view.topology.height) {
          issues.push({ scope: "unit", entityId: uo.unitId, reason: "Path step out of bounds" });
          break;
        }
        if (hexDistance(prev, step, view.topology) !== 1) {
          issues.push({ scope: "unit", entityId: uo.unitId, reason: "Path steps must be adjacent hexes" });
          break;
        }
        prev = step;
      }
    }
  }

  let plannedGold = view.self.gold;
  const seenCities = new Set<number>();
  for (const co of orders.cities) {
    if (seenCities.has(co.cityId)) {
      issues.push({ scope: "city", entityId: co.cityId, reason: "Duplicate order for city" });
      continue;
    }
    seenCities.add(co.cityId);
    const city = ownCities.get(co.cityId);
    if (!city?.ownDetails) {
      issues.push({ scope: "city", entityId: co.cityId, reason: "City not found or not owned" });
      continue;
    }
    if (co.buyProduction) {
      const target = co.production ?? city.ownDetails.production;
      if (target.kind === "building" && BUILDINGS[target.id].isCapitalization) {
        issues.push({ scope: "city", entityId: co.cityId, reason: "Cannot rush-buy Coinage" });
      } else {
        const prevCat =
          city.ownDetails.production.kind === "unit"
            ? "unit"
            : BUILDINGS[city.ownDetails.production.id].isSmallWonder
              ? "wonder"
              : "improvement";
        const buyKind: "unit" | "improvement" | "wonder" =
          target.kind === "unit" ? "unit" : BUILDINGS[target.id].isSmallWonder ? "wonder" : "improvement";
        const changed = target.kind !== city.ownDetails.production.kind || target.id !== city.ownDetails.production.id;
        const effectiveShieldStock =
          changed && prevCat !== buyKind ? Math.floor(city.ownDetails.shieldStock / 2) : city.ownDetails.shieldStock;
        const targetCost =
          target.kind === "unit"
            ? getEffectiveUnitBuildCost(target.id, view.self.nationId)
            : getEffectiveBuildingBuildCost(target.id, view.self.nationId);
        const remaining = Math.max(0, targetCost - effectiveShieldStock);
        const cost =
          remaining > 0
            ? getRushBuyCost(remaining, effectiveShieldStock, buyKind, Boolean(city.ownDetails.firstProductionTurn))
            : 0;
        if (cost > plannedGold) {
          issues.push({ scope: "city", entityId: co.cityId, reason: `Insufficient gold for rush-buy (need ${cost}g)` });
        } else {
          plannedGold -= cost;
        }
      }
    }
  }

  for (const uo of orders.units) {
    if (uo.action?.kind !== "upgrade") continue;
    const unit = ownUnits.get(uo.unitId);
    if (!unit) continue;
    const target = getUpgradeTarget(unit.type, knownTechs);
    if (!target) {
      issues.push({ scope: "unit", entityId: uo.unitId, reason: `No upgrade available for ${unit.type}` });
      continue;
    }
    const cost = getUnitUpgradeCost(unit.type, target, knownTechs.has("invention"));
    if (cost > plannedGold) {
      issues.push({ scope: "unit", entityId: uo.unitId, reason: `Insufficient gold to upgrade (need ${cost}g)` });
    } else {
      plannedGold -= cost;
    }
  }

  if (orders.empire?.research && !canResearchTech(orders.empire.research, knownTechs)) {
    issues.push({ scope: "empire", reason: `Cannot research ${orders.empire.research}` });
  }
  if (orders.empire?.taxRates) {
    const { tax, luxury, science } = orders.empire.taxRates;
    const gov = GOVERNMENTS[view.self.government];
    if (view.self.government === "anarchy") {
      issues.push({ scope: "empire", reason: "Cannot change tax rates during Anarchy" });
    } else if (tax + luxury + science !== 100) {
      issues.push({ scope: "empire", reason: "Tax, luxury, and science rates must sum to 100" });
    } else if (
      tax < 0 ||
      luxury < 0 ||
      science < 0 ||
      tax > gov.maxRatePct ||
      luxury > gov.maxRatePct ||
      science > gov.maxRatePct
    ) {
      issues.push({ scope: "empire", reason: `Rates must be between 0 and ${gov.maxRatePct}` });
    }
  }
  if (orders.empire?.launchSpaceship && !view.self.spaceship.canLaunch) {
    issues.push({ scope: "empire", reason: "Spaceship cannot be launched yet" });
  }

  return issues;
}

/**
 * Computes a live, strictly fog-safe planning preview from `PlayerView` + `TurnOrders`.
 * Never reads or leaks hidden server state.
 */
/**
 * Fog-safe real-time recomputation of a city's economy summary from `PlayerView`
 * when the player edits worked tiles, specialists, production, or tax/lux/sci rates during planning.
 */
function recomputePreviewCitySummary(
  view: PlayerView,
  city: CityView,
  knownTechs: ReadonlySet<TechId>,
  workedTileIndices: readonly number[],
  specialists: Readonly<CitySpecialists>,
  production: ProductionTarget,
  rates: { readonly taxRate: number; readonly luxuryRate: number; readonly scienceRate: number },
): CityEconomySummary {
  const details = city.ownDetails!;
  const baseSum = details.summary;
  const gov = GOVERNMENTS[view.self.government];
  const bldgSet = new Set(details.buildings);

  const yieldOpts: TileYieldOptions = {
    celebrating: details.celebrating,
    hasRailroad: knownTechs.has("railroad"),
    hasSupermarket: bldgSet.has("supermarket"),
    hasHarbor: bldgSet.has("harbor"),
    hasOffshorePlatform: bldgSet.has("offshore_platform"),
    hasSuperHighways: bldgSet.has("super_highways"),
    hasColossus: hasSmallWonderBit(details.smallWonderMask, "colossus"),
    hasAppianWayHome: hasSmallWonderBit(details.smallWonderMask, "appian_way"),
  };

  const toTileYield = (tileIdx: number, isCenter: boolean) => {
    const t = view.tiles[tileIdx];
    if (!t?.terrain) return { food: 0, shields: 0, trade: 0 };
    return computeTileYield(
      {
        col: t.col,
        row: t.row,
        terrain: t.terrain,
        resource: t.resource ?? null,
        extras: new Set(t.extras ?? []),
        ownerId: t.ownerId ?? null,
        fortressOwnerId: null,
        continentId: 0,
      },
      view.self.government,
      isCenter,
      yieldOpts,
    );
  };

  const centerIdx = hexToIndex(city, view.topology);
  const centerY = toTileYield(centerIdx, true);
  let food = centerY.food;
  let shields = centerY.shields;
  let trade = centerY.trade;

  for (const idx of workedTileIndices) {
    const y = toTileYield(idx, false);
    food += y.food;
    shields += y.shields;
    trade += y.trade;
  }

  trade += baseSum.tradeRouteBonus;
  if (hasSmallWonderBit(view.self.smallWonderMask, "marco_polo")) {
    trade = Math.floor((trade * 125) / 100);
  }

  // Distance to nearest capital (Palace or Forbidden Palace)
  let distToCap = 16;
  for (const oc of view.cities) {
    if (oc.ownerId !== view.self.id || !oc.ownDetails) continue;
    if (
      hasSmallWonderBit(oc.ownDetails.smallWonderMask, "palace") ||
      hasSmallWonderBit(oc.ownDetails.smallWonderMask, "forbidden_palace")
    ) {
      const d = oc.id === city.id ? 0 : hexDistance(city, oc, view.topology);
      if (d < distToCap) distToCap = d;
    }
  }

  const hasCorp = knownTechs.has("the_corporation");
  const hasTrade = knownTechs.has("trade");
  let corruptionPct =
    gov.baseCorruptionPct + distToCap * (hasCorp ? gov.corruptionDistPctAfterCorp : gov.corruptionDistPctBeforeCorp);
  let wastePct = gov.baseWastePct + distToCap * (hasTrade ? gov.wasteDistPctAfterTrade : gov.wasteDistPctBeforeTrade);

  let wasteRedPct = 0;
  let corruptRedPct = 0;
  let foodWasteRedPct = 0;
  for (const bId of details.buildings) {
    const bDef = BUILDINGS[bId];
    if (bDef.wasteReductionPct > 0) wasteRedPct = Math.min(100, wasteRedPct + bDef.wasteReductionPct);
    if (bDef.corruptionReductionPct > 0) corruptRedPct = Math.min(100, corruptRedPct + bDef.corruptionReductionPct);
    foodWasteRedPct += bDef.foodWasteReductionPct;
  }
  if (wasteRedPct > 0) wastePct = Math.floor((wastePct * (100 - wasteRedPct)) / 100);
  if (corruptRedPct > 0) corruptionPct = Math.floor((corruptionPct * (100 - corruptRedPct)) / 100);
  corruptionPct = Math.max(0, Math.min(95, corruptionPct));
  wastePct = Math.max(0, Math.min(95, wastePct));

  const corruptionTrade = Math.floor((trade * corruptionPct) / 100);
  const netTrade = Math.max(0, trade - corruptionTrade);

  const foodWastePct = getFoodWastePct(distToCap, foodWasteRedPct, view.self.government === "anarchy");
  const wasteFood = Math.floor((food * foodWastePct) / 100);

  const wasteShields = Math.floor((shields * wastePct) / 100);
  let netShields = Math.max(0, shields - wasteShields);
  let shieldBonusPct = 0;
  if (bldgSet.has("factory")) {
    shieldBonusPct += 25;
    if (bldgSet.has("mfg_plant")) shieldBonusPct += 25;
    if (
      bldgSet.has("power_plant") ||
      bldgSet.has("hydro_plant") ||
      bldgSet.has("nuclear_plant") ||
      bldgSet.has("solar_plant")
    ) {
      shieldBonusPct += 25;
    }
  }
  if (hasSmallWonderBit(details.smallWonderMask, "ironworks")) {
    shieldBonusPct += 100;
  }
  if (
    hasSmallWonderBit(details.smallWonderMask, "heroic_epic") &&
    production.kind === "unit" &&
    UNIT_TYPES[production.id].attack > 0
  ) {
    shieldBonusPct += 50;
  }
  if (shieldBonusPct > 0) {
    netShields = Math.floor((netShields * (100 + shieldBonusPct)) / 100);
  }

  const foodSurplus = food - wasteFood - city.size * 2 - baseSum.unitFoodUpkeep;
  const shieldSurplus = netShields - baseSum.unitShieldUpkeep;

  let rawGold = 0;
  let rawLuxury = 0;
  let rawScience = 0;
  if (view.self.government === "anarchy") {
    rawLuxury = Math.floor(netTrade / 2);
  } else {
    rawGold = Math.round((netTrade * rates.taxRate) / 100);
    rawLuxury = Math.round((netTrade * rates.luxuryRate) / 100);
    rawScience = Math.max(0, netTrade - rawGold - rawLuxury);
  }

  rawLuxury += specialists.entertainer * SPECIALISTS.entertainer.luxuryBonus + gov.bonusLuxuryPerCity;
  rawGold += specialists.taxman * SPECIALISTS.taxman.goldBonus;
  rawScience += specialists.scientist * SPECIALISTS.scientist.scienceBonus;

  let goldMult = 100;
  let luxMult = 100;
  let sciMult = 100 + gov.scienceBonusPct;
  let buildingContent = 0;
  const hasMysticism = knownTechs.has("mysticism");
  const hasTheology = knownTechs.has("theology");

  for (const bId of details.buildings) {
    const bDef = BUILDINGS[bId];
    const active = bDef.isSmallWonder || !bDef.obsoleteBy || !knownTechs.has(bDef.obsoleteBy);
    if (active) {
      goldMult += bDef.goldBonusPct;
      luxMult += bDef.luxuryBonusPct;
      sciMult += bDef.scienceBonusPct;
    }
    if (bId === "palace" && gov.palaceGoldBonusPct > 0) {
      goldMult += gov.palaceGoldBonusPct;
    }
    let contentFromBldg = active ? bDef.contentCitizens : 0;
    if (bId === "temple" && hasMysticism && !gov.cancelsMysticism) contentFromBldg += 1;
    if (bId === "cathedral" && hasTheology) contentFromBldg += 1;
    if (!(gov.happinessToGold && contentFromBldg > 0)) {
      buildingContent += contentFromBldg;
    }
  }

  const goldOutput = Math.floor((rawGold * Math.max(0, goldMult)) / 100) + baseSum.tithesGold;
  const luxuryOutput = Math.floor((rawLuxury * Math.max(0, luxMult)) / 100);
  const scienceOutput = view.self.government === "anarchy" ? 0 : Math.floor((rawScience * Math.max(0, sciMult)) / 100);

  // Recompute happiness from updated specialists & luxuryOutput
  const specCount = specialists.entertainer + specialists.taxman + specialists.scientist;
  const workingCitizens = Math.max(0, city.size - specCount);
  const baseContentCap = Math.max(0, 4 - baseSum.empireSizeUnhappy);
  let content = Math.min(workingCitizens, baseContentCap);
  let unhappy = Math.max(0, workingCitizens - content);
  let happy = 0;

  let luxSteps = Math.floor(luxuryOutput / 2);
  const luxFromUnhappy = Math.min(unhappy, luxSteps);
  unhappy -= luxFromUnhappy;
  content += luxFromUnhappy;
  luxSteps -= luxFromUnhappy;
  const luxToHappy = Math.min(content, luxSteps);
  content -= luxToHappy;
  happy += luxToHappy;

  const pacifiedByBldgs = Math.min(unhappy, buildingContent + gov.bonusContentCitizens);
  unhappy -= pacifiedByBldgs;
  content += pacifiedByBldgs;

  const martialPacified = Math.min(unhappy, baseSum.martialLawPacified);
  unhappy -= martialPacified;
  content += martialPacified;

  if (baseSum.warWearinessUnhappy > 0) {
    let toMakeUnhappy = baseSum.warWearinessUnhappy;
    const fromContent = Math.min(content, toMakeUnhappy);
    content -= fromContent;
    unhappy += fromContent;
    toMakeUnhappy -= fromContent;
    const fromHappy = Math.min(happy, toMakeUnhappy);
    happy -= fromHappy;
    unhappy += fromHappy;
  }

  const inDisorder = unhappy > happy;
  const celebrating = !inDisorder && city.size >= 3 && unhappy === 0 && happy >= Math.ceil(city.size / 2);

  return {
    ...baseSum,
    foodOutput: food,
    foodSurplus,
    wasteFood,
    shieldOutput: shields,
    wasteShields,
    shieldSurplus,
    tradeOutput: trade,
    corruptionTrade,
    netTrade,
    goldOutput,
    luxuryOutput,
    scienceOutput,
    happyCitizens: happy,
    contentCitizens: content,
    unhappyCitizens: unhappy,
    celebrating,
    inDisorder,
  };
}

/**
 * Fog-safe mirror of `assignCityWorkers()` for real-time City UI planning preview.
 * Computes the exact worked tiles, specialists, and economy summary the Auto-Governor
 * will assign for `focus` under the planned rates and production.
 */
function simulateCityGovernorPreview(
  view: PlayerView,
  city: CityView,
  knownTechs: ReadonlySet<TechId>,
  focus: CityGovernorFocus,
  production: ProductionTarget,
  rates: { readonly taxRate: number; readonly luxuryRate: number; readonly scienceRate: number },
): {
  readonly workedTileIndices: number[];
  readonly specialists: CitySpecialists;
  readonly summary: CityEconomySummary;
} {
  const details = city.ownDetails!;
  const bldgSet = new Set(details.buildings);
  const maxSize = bldgSet.has("sewer_system") ? 99 : bldgSet.has("aqueduct") ? 12 : 8;
  const weights = getGovernorWeights(focus, city.size, maxSize);
  const yieldOpts: TileYieldOptions = {
    celebrating: details.celebrating,
    hasRailroad: knownTechs.has("railroad"),
    hasSupermarket: bldgSet.has("supermarket"),
    hasHarbor: bldgSet.has("harbor"),
    hasOffshorePlatform: bldgSet.has("offshore_platform"),
    hasSuperHighways: bldgSet.has("super_highways"),
    hasColossus: hasSmallWonderBit(details.smallWonderMask, "colossus"),
    hasAppianWayHome: hasSmallWonderBit(details.smallWonderMask, "appian_way"),
  };

  const scored = details.workableTileIndices.map((idx) => {
    const t = view.tiles[idx];
    const y = t?.terrain
      ? computeTileYield(
          {
            col: t.col,
            row: t.row,
            terrain: t.terrain,
            resource: t.resource ?? null,
            extras: new Set(t.extras ?? []),
            ownerId: t.ownerId ?? null,
            fortressOwnerId: null,
            continentId: 0,
          },
          view.self.government,
          false,
          yieldOpts,
        )
      : { food: 0, shields: 0, trade: 0 };
    return {
      idx,
      yield: y,
      score: y.food * weights.food + y.shields * weights.shields + y.trade * weights.trade,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const chosen = scored.slice(0, city.size);
  const remaining = scored.slice(city.size);

  let workedTileIndices = chosen.map((s) => s.idx);
  const unassigned = Math.max(0, city.size - workedTileIndices.length);
  const specialists: CitySpecialists = {
    entertainer: focus === "science" || focus === "gold" ? 0 : unassigned,
    taxman: focus === "gold" ? unassigned : 0,
    scientist: focus === "science" ? unassigned : 0,
  };

  let cachedSummary: CityEconomySummary | null = null;
  const getSummary = (): CityEconomySummary => {
    if (!cachedSummary) {
      cachedSummary = recomputePreviewCitySummary(
        view,
        city,
        knownTechs,
        workedTileIndices,
        specialists,
        production,
        rates,
      );
    }
    return cachedSummary;
  };

  // 1. No-starve guard
  if (remaining.length > 0 && chosen.length > 0) {
    let starveGuard = 0;
    while (starveGuard++ < chosen.length) {
      const summary = getSummary();
      if (summary.foodSurplus >= 0) break;

      let bestRemIdx = -1;
      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i]!;
        if (
          bestRemIdx === -1 ||
          cand.yield.food > remaining[bestRemIdx]!.yield.food ||
          (cand.yield.food === remaining[bestRemIdx]!.yield.food && cand.score > remaining[bestRemIdx]!.score)
        ) {
          bestRemIdx = i;
        }
      }
      if (bestRemIdx === -1) break;
      const bestRem = remaining[bestRemIdx]!;

      let worstChosenIdx = -1;
      for (let i = 0; i < chosen.length; i++) {
        const cur = chosen[i]!;
        if (cur.yield.food >= bestRem.yield.food) continue;
        if (
          worstChosenIdx === -1 ||
          cur.yield.food < chosen[worstChosenIdx]!.yield.food ||
          (cur.yield.food === chosen[worstChosenIdx]!.yield.food && cur.score < chosen[worstChosenIdx]!.score)
        ) {
          worstChosenIdx = i;
        }
      }
      if (worstChosenIdx === -1) break;

      const swappedOut = chosen[worstChosenIdx]!;
      chosen[worstChosenIdx] = bestRem;
      remaining[bestRemIdx] = swappedOut;
      chosen.sort((a, b) => b.score - a.score || a.idx - b.idx);
      workedTileIndices = chosen.map((s) => s.idx);
      cachedSummary = null;
    }
  }

  // 2. Specialist optimization for science/gold focus or growth-capped cities
  const preferSpec: "scientist" | "taxman" | null =
    focus === "science"
      ? "scientist"
      : focus === "gold"
        ? "taxman"
        : city.size >= maxSize
          ? rates.scienceRate >= rates.taxRate
            ? "scientist"
            : "taxman"
          : null;

  if (preferSpec && chosen.length > 0) {
    const specOutput = preferSpec === "scientist" ? SPECIALISTS.scientist.scienceBonus : SPECIALISTS.taxman.goldBonus;
    const specScore = specOutput * (focus === "science" || focus === "gold" ? 3.2 : 1.8);

    let specGuard = 0;
    while (specGuard++ < chosen.length && chosen.length > 0) {
      const summary = getSummary();
      const weakest = chosen[chosen.length - 1]!;
      if (summary.foodSurplus - weakest.yield.food < 0) break;
      if (weakest.score >= specScore) break;
      chosen.pop();
      workedTileIndices = chosen.map((s) => s.idx);
      specialists[preferSpec] += 1;
      cachedSummary = null;
    }
  }

  // 3. Prevent Civil Disorder
  let guard = 0;
  while (guard++ < city.size) {
    const summary = getSummary();
    if (!summary.inDisorder) break;
    if (specialists.scientist > 0) {
      specialists.scientist -= 1;
      specialists.entertainer += 1;
      cachedSummary = null;
    } else if (specialists.taxman > 0) {
      specialists.taxman -= 1;
      specialists.entertainer += 1;
      cachedSummary = null;
    } else if (chosen.length > 0) {
      let pickIdx = chosen.length - 1;
      for (let i = chosen.length - 1; i >= 0; i--) {
        if (summary.foodSurplus - chosen[i]!.yield.food >= 0) {
          pickIdx = i;
          break;
        }
      }
      chosen.splice(pickIdx, 1);
      workedTileIndices = chosen.map((s) => s.idx);
      specialists.entertainer += 1;
      cachedSummary = null;
    } else {
      break;
    }
  }

  // 4. Celebration solver under "celebrate" focus
  if (focus === "celebrate" && city.size >= 3) {
    const baseSummary = getSummary();
    if (!baseSummary.celebrating && !baseSummary.inDisorder && workedTileIndices.length > 0) {
      const savedWorked = [...workedTileIndices];
      const savedSpec = { ...specialists };
      let achieved = false;
      for (let extra = 1; extra <= Math.min(2, savedWorked.length); extra++) {
        workedTileIndices.pop();
        specialists.entertainer += 1;
        const testSummary = recomputePreviewCitySummary(
          view,
          city,
          knownTechs,
          workedTileIndices,
          specialists,
          production,
          rates,
        );
        if (testSummary.foodSurplus < 0) break;
        if (testSummary.celebrating) {
          achieved = true;
          cachedSummary = testSummary;
          break;
        }
      }
      if (!achieved) {
        workedTileIndices = savedWorked;
        specialists.entertainer = savedSpec.entertainer;
        specialists.taxman = savedSpec.taxman;
        specialists.scientist = savedSpec.scientist;
        cachedSummary = baseSummary;
      }
    }
  }

  return { workedTileIndices, specialists, summary: getSummary() };
}

/**
 * Computes a purely local, fog-safe preview of `orders` applied onto `view` without mutating
 * any server state or leaking hidden information. Used by the SDL3 planning UI.
 */
export function previewTurnOrders(view: PlayerView, orders: TurnOrders): PlanningPreview {
  const issues = validateTurnOrders(view, orders);
  const knownTechs = new Set<TechId>(view.self.knownTechs);
  const unitOrderMap = new Map<number, UnitOrder>();
  for (const uo of orders.units) unitOrderMap.set(uo.unitId, uo);

  const cityOrderMap = new Map<number, CityOrder>();
  for (const co of orders.cities) cityOrderMap.set(co.cityId, co);

  const effectiveRates = orders.empire?.taxRates
    ? {
        taxRate: orders.empire.taxRates.tax,
        luxuryRate: orders.empire.taxRates.luxury,
        scienceRate: orders.empire.taxRates.science,
      }
    : {
        taxRate: view.self.taxRate,
        luxuryRate: view.self.luxuryRate,
        scienceRate: view.self.scienceRate,
      };
  const ratesChanged = orders.empire?.taxRates !== undefined;

  let plannedGoldSpent = 0;

  // 1. Preview cities (production, queue, workers, specialists, rush-buy, live yields)
  const previewCities: CityView[] = view.cities.map((c) => {
    if (c.ownerId !== view.self.id || !c.ownDetails) return c;
    const co = cityOrderMap.get(c.id);
    if (!co && !ratesChanged) return c;

    const production = co?.production ?? c.ownDetails.production;
    const buildQueue = co?.buildQueue !== undefined ? [...co.buildQueue] : c.ownDetails.buildQueue;
    const manualWorkers =
      co?.workedTileIndices === null ||
      (co?.governorFocus !== undefined && co.workedTileIndices === undefined && co.specialists === undefined)
        ? false
        : co?.workedTileIndices !== undefined || co?.specialists !== undefined
          ? true
          : c.ownDetails.manualWorkers;
    const governorFocus = co?.governorFocus ?? c.ownDetails.governorFocus;
    let workedTileIndices: readonly number[] =
      co?.workedTileIndices !== undefined
        ? co.workedTileIndices === null
          ? c.ownDetails.workedTileIndices
          : [...co.workedTileIndices]
        : c.ownDetails.workedTileIndices;
    let specialists: Readonly<CitySpecialists> = co?.specialists ? { ...co.specialists } : c.ownDetails.specialists;
    const cultureTargetTileIdx =
      co?.cultureTargetTileIdx !== undefined ? co.cultureTargetTileIdx : c.ownDetails.cultureTargetTileIdx;

    const prevCat =
      c.ownDetails.production.kind === "unit"
        ? "unit"
        : BUILDINGS[c.ownDetails.production.id].isSmallWonder
          ? "wonder"
          : "improvement";
    const nextCat: "unit" | "improvement" | "wonder" =
      production.kind === "unit" ? "unit" : BUILDINGS[production.id].isSmallWonder ? "wonder" : "improvement";
    const prodChanged =
      production.kind !== c.ownDetails.production.kind || production.id !== c.ownDetails.production.id;
    let shieldStock =
      prodChanged && prevCat !== nextCat ? Math.floor(c.ownDetails.shieldStock / 2) : c.ownDetails.shieldStock;
    let boughtThisTurn = c.ownDetails.boughtThisTurn;
    if (co?.buyProduction && !boughtThisTurn) {
      if (!(production.kind === "building" && BUILDINGS[production.id].isCapitalization)) {
        const targetCost =
          production.kind === "unit"
            ? getEffectiveUnitBuildCost(production.id, view.self.nationId)
            : getEffectiveBuildingBuildCost(production.id, view.self.nationId);
        const remaining = Math.max(0, targetCost - shieldStock);
        if (remaining > 0) {
          const cost = getRushBuyCost(remaining, shieldStock, nextCat, Boolean(c.ownDetails.firstProductionTurn));
          if (view.self.gold - plannedGoldSpent >= cost) {
            plannedGoldSpent += cost;
            shieldStock = targetCost;
            boughtThisTurn = true;
          }
        }
      }
    }

    const governorPreviewNeeded =
      !manualWorkers && (co?.workedTileIndices === null || co?.governorFocus !== undefined || ratesChanged);
    let summary: CityEconomySummary;
    if (governorPreviewNeeded) {
      const govSim = simulateCityGovernorPreview(view, c, knownTechs, governorFocus, production, effectiveRates);
      workedTileIndices = govSim.workedTileIndices;
      specialists = govSim.specialists;
      summary = govSim.summary;
    } else {
      const yieldsDirty =
        ratesChanged || co?.workedTileIndices !== undefined || co?.specialists !== undefined || prodChanged;
      summary = yieldsDirty
        ? recomputePreviewCitySummary(view, c, knownTechs, workedTileIndices, specialists, production, effectiveRates)
        : c.ownDetails.summary;
    }

    return {
      ...c,
      ownDetails: {
        ...c.ownDetails,
        production,
        buildQueue,
        workedTileIndices,
        cultureTargetTileIdx,
        manualWorkers,
        governorFocus,
        specialists,
        shieldStock,
        boughtThisTurn,
        celebrating: summary.celebrating,
        inDisorder: summary.inDisorder,
        summary,
      },
    };
  });

  // 2. Preview effective unit plans (merging explicit orders with standing orders) & upgrade gold cost
  const unitPlans = new Map<number, EffectiveUnitPlan>();
  for (const u of view.units) {
    if (u.ownerId !== view.self.id) continue;
    const uo = unitOrderMap.get(u.id);
    if (uo) {
      if (uo.action?.kind === "upgrade") {
        const target = getUpgradeTarget(u.type, knownTechs);
        if (target) {
          const cost = getUnitUpgradeCost(u.type, target, knownTechs.has("invention"));
          if (view.self.gold - plannedGoldSpent >= cost) {
            plannedGoldSpent += cost;
          }
        }
      }
      if (uo.clearStandingOrder) {
        if (u.workerTask) {
          unitPlans.set(u.id, {
            unitId: u.id,
            path: [],
            isStanding: false,
            cancelQueued: true,
          });
        }
      } else if ((uo.path && uo.path.length > 0) || uo.action) {
        const autoMode: UnitAutoMode | undefined =
          uo.action?.kind === "auto_explore"
            ? "explore"
            : uo.action?.kind === "auto_worker"
              ? "worker"
              : uo.action?.kind === "auto_connect"
                ? "connect"
                : undefined;
        unitPlans.set(u.id, {
          unitId: u.id,
          path: uo.path ?? [],
          ...(uo.action ? { action: uo.action } : {}),
          ...(autoMode ? { autoMode } : {}),
          isStanding: false,
        });
      }
    } else if (
      u.standingOrder &&
      (u.standingOrder.path.length > 0 || u.standingOrder.action || u.standingOrder.autoMode)
    ) {
      unitPlans.set(u.id, {
        unitId: u.id,
        path: u.standingOrder.path,
        ...(u.standingOrder.action ? { action: u.standingOrder.action } : {}),
        ...(u.standingOrder.autoMode ? { autoMode: u.standingOrder.autoMode } : {}),
        isStanding: true,
      });
    }
  }

  // 3. Preview empire settings (gold, research, goal, tax rates, revolution)
  let currentResearch = view.self.currentResearch;
  let researchGoal = view.self.researchGoal;
  if (orders.empire?.researchGoal !== undefined) {
    researchGoal = orders.empire.researchGoal;
    if (researchGoal) {
      const chain = getMissingPrereqChain(researchGoal, knownTechs);
      if (!currentResearch || !chain.includes(currentResearch)) {
        const next = getNextTechForGoal(researchGoal, knownTechs);
        if (next) currentResearch = next;
      }
    }
  }
  if (orders.empire?.research !== undefined) {
    currentResearch = orders.empire.research;
    if (researchGoal === currentResearch) researchGoal = null;
  }

  const taxRate = orders.empire?.taxRates?.tax ?? view.self.taxRate;
  const luxuryRate = orders.empire?.taxRates?.luxury ?? view.self.luxuryRate;
  const scienceRate = orders.empire?.taxRates?.science ?? view.self.scienceRate;
  const targetGovernment = orders.empire?.revolution ?? view.self.targetGovernment;

  // 4. Preview diplomacy (planned war declarations & responded treaties)
  const declaredWars = new Set(orders.diplomacy?.declareWars ?? []);
  const previewDiplomacy = view.diplomacy.map((d) =>
    declaredWars.has(d.playerId) ? { ...d, state: "war" as const, turnsLeft: 0 } : d,
  );
  const respondedTreatyIds = new Set((orders.diplomacy?.respondTreaties ?? []).map((r) => r.treatyId));
  const previewTreaties = view.treaties.filter((t) => !respondedTreatyIds.has(t.id));

  const previewView: PlayerView = {
    ...view,
    self: {
      ...view.self,
      gold: Math.max(0, view.self.gold - plannedGoldSpent),
      currentResearch,
      researchGoal,
      taxRate,
      luxuryRate,
      scienceRate,
      targetGovernment,
    },
    diplomacy: previewDiplomacy,
    treaties: previewTreaties,
    cities: previewCities,
  };

  return {
    view: previewView,
    plannedGoldSpent,
    unitPlans,
    issues,
  };
}

interface DraftSnapshot {
  units: Map<number, UnitOrder>;
  cities: Map<number, CityOrder>;
  empire: EmpireOrder | undefined;
  declareWars: number[];
  cancelOpenBorders: number[];
  proposeTreaties: ProposeTreatyOrder[];
  respondTreaties: RespondTreatyOrder[];
}

/**
 * Headless, undoable/redoable builder for `TurnOrders`.
 * Shared by `@metis/client-sdl`, `@metis/bot`, and external scripts.
 */
export class OrderDraft {
  private turn: number;
  private units = new Map<number, UnitOrder>();
  private cities = new Map<number, CityOrder>();
  private empire: EmpireOrder | undefined = undefined;
  private declareWars: number[] = [];
  private cancelOpenBorders: number[] = [];
  private proposeTreaties: ProposeTreatyOrder[] = [];
  private respondTreaties: RespondTreatyOrder[] = [];
  private undoStack: DraftSnapshot[] = [];
  private redoStack: DraftSnapshot[] = [];

  constructor(turn: number) {
    this.turn = turn;
  }

  getTurn(): number {
    return this.turn;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  hasAnyOrders(): boolean {
    return (
      this.units.size > 0 ||
      this.cities.size > 0 ||
      this.empire !== undefined ||
      this.declareWars.length > 0 ||
      this.cancelOpenBorders.length > 0 ||
      this.proposeTreaties.length > 0 ||
      this.respondTreaties.length > 0
    );
  }

  private captureSnapshot(): DraftSnapshot {
    return {
      units: new Map(this.units),
      cities: new Map(this.cities),
      empire: this.empire ? { ...this.empire } : undefined,
      declareWars: [...this.declareWars],
      cancelOpenBorders: [...this.cancelOpenBorders],
      proposeTreaties: this.proposeTreaties.map((p) => ({ toPlayerId: p.toPlayerId, clauses: [...p.clauses] })),
      respondTreaties: this.respondTreaties.map((r) => ({ ...r })),
    };
  }

  private restoreSnapshot(snap: DraftSnapshot): void {
    this.units = snap.units;
    this.cities = snap.cities;
    this.empire = snap.empire;
    this.declareWars = snap.declareWars;
    this.cancelOpenBorders = snap.cancelOpenBorders;
    this.proposeTreaties = snap.proposeTreaties;
    this.respondTreaties = snap.respondTreaties;
  }

  private pushUndo(): void {
    this.undoStack.push(this.captureSnapshot());
    if (this.undoStack.length > 100) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.captureSnapshot());
    if (this.redoStack.length > 100) {
      this.redoStack.shift();
    }
    this.restoreSnapshot(prev);
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.captureSnapshot());
    if (this.undoStack.length > 100) {
      this.undoStack.shift();
    }
    this.restoreSnapshot(next);
    return true;
  }

  reset(newTurn?: number): void {
    if (newTurn !== undefined) {
      this.turn = newTurn;
    }
    this.units.clear();
    this.cities.clear();
    this.empire = undefined;
    this.declareWars = [];
    this.cancelOpenBorders = [];
    this.proposeTreaties = [];
    this.respondTreaties = [];
    this.undoStack = [];
    this.redoStack = [];
  }

  getUnitOrder(unitId: number): UnitOrder | undefined {
    return this.units.get(unitId);
  }

  setUnitOrder(order: UnitOrder): void {
    this.pushUndo();
    this.units.set(order.unitId, order);
  }

  clearUnitOrder(unitId: number, clearStandingOrder = true): void {
    this.pushUndo();
    if (clearStandingOrder) {
      this.units.set(unitId, { unitId, clearStandingOrder: true });
    } else {
      this.units.delete(unitId);
    }
  }

  getCityOrder(cityId: number): CityOrder | undefined {
    return this.cities.get(cityId);
  }

  patchCityOrder(cityId: number, patch: Omit<CityOrder, "cityId">): void {
    this.pushUndo();
    const existing = this.cities.get(cityId);
    this.cities.set(cityId, { ...existing, ...patch, cityId });
  }

  patchEmpireOrder(patch: Partial<EmpireOrder>): void {
    this.pushUndo();
    this.empire = { ...(this.empire ?? {}), ...patch };
  }

  addDeclareWar(targetPlayerId: number): void {
    if (this.declareWars.includes(targetPlayerId)) return;
    this.pushUndo();
    this.declareWars.push(targetPlayerId);
  }

  removeDeclareWar(targetPlayerId: number): void {
    if (!this.declareWars.includes(targetPlayerId)) return;
    this.pushUndo();
    this.declareWars = this.declareWars.filter((id) => id !== targetPlayerId);
  }

  addCancelOpenBorders(targetPlayerId: number): void {
    if (this.cancelOpenBorders.includes(targetPlayerId)) return;
    this.pushUndo();
    this.cancelOpenBorders.push(targetPlayerId);
  }

  removeCancelOpenBorders(targetPlayerId: number): void {
    if (!this.cancelOpenBorders.includes(targetPlayerId)) return;
    this.pushUndo();
    this.cancelOpenBorders = this.cancelOpenBorders.filter((id) => id !== targetPlayerId);
  }

  addProposeTreaty(toPlayerId: number, clauses: readonly TreatyClause[]): void {
    this.pushUndo();
    this.proposeTreaties.push({ toPlayerId, clauses: [...clauses] });
  }

  removeProposeTreaty(index: number): void {
    if (index < 0 || index >= this.proposeTreaties.length) return;
    this.pushUndo();
    this.proposeTreaties.splice(index, 1);
  }

  addRespondTreaty(treatyId: number, accept: boolean): void {
    this.pushUndo();
    this.respondTreaties = this.respondTreaties.filter((r) => r.treatyId !== treatyId);
    this.respondTreaties.push({ treatyId, accept });
  }

  removeRespondTreaty(treatyId: number): void {
    if (!this.respondTreaties.some((r) => r.treatyId === treatyId)) return;
    this.pushUndo();
    this.respondTreaties = this.respondTreaties.filter((r) => r.treatyId !== treatyId);
  }

  toTurnOrders(): TurnOrders {
    const units = [...this.units.values()].sort((a, b) => a.unitId - b.unitId);
    const cities = [...this.cities.values()].sort((a, b) => a.cityId - b.cityId);
    const hasDiplo =
      this.declareWars.length > 0 ||
      this.cancelOpenBorders.length > 0 ||
      this.proposeTreaties.length > 0 ||
      this.respondTreaties.length > 0;
    return {
      version: TURN_ORDERS_VERSION,
      turn: this.turn,
      units,
      cities,
      ...(this.empire ? { empire: { ...this.empire } } : {}),
      ...(hasDiplo
        ? {
            diplomacy: {
              ...(this.declareWars.length > 0 ? { declareWars: [...this.declareWars] } : {}),
              ...(this.cancelOpenBorders.length > 0 ? { cancelOpenBorders: [...this.cancelOpenBorders] } : {}),
              ...(this.proposeTreaties.length > 0 ? { proposeTreaties: [...this.proposeTreaties] } : {}),
              ...(this.respondTreaties.length > 0 ? { respondTreaties: [...this.respondTreaties] } : {}),
            },
          }
        : {}),
    };
  }
}
