import { type GameEvent, OrderDraft, type PlayerView, type TurnOrders } from "@metis/engine";
import { AgentClient, type ClientTransport, type PlayerAgent } from "@metis/protocol";
import {
  BUILDINGS,
  type BuildingId,
  canPlayerEmbark,
  type HexCoord,
  isLandClass,
  LEADERS,
  type LeaderId,
  listSmallWondersFromMask,
  type NationId,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import {
  type CityProductionTrace,
  DecisionTraceBuffer,
  type DiplomacyTraceEntry,
  type ScoredCandidate,
  type TechDecisionTrace,
  type TurnDecisionTrace,
} from "./decision-trace";
import {
  buildCityProductionTurnCache,
  chooseCityGovernorFocus,
  chooseCityProductionDynamic,
  chooseVictoryGoal,
  classifyCityRoles,
  computeEmpirePosture,
  computeUnknownFraction,
  createCitySiteTurnCache,
  createStrategicMemory,
  detectRunawayLeader,
  hasOpenCitySiteDynamic,
  planCivilianAndAutomationUnits,
  planDynamicTaxRates,
  planEconomySpending,
  planHomeCityRebalancing,
  planSmartDiplomacy,
  planSurplusDefenderRecycling,
  type StrategicMemory,
  updateMemoryFromEvents,
} from "./macro";
import { getOrComputeKnownLandmasses, hasRemoteOverseasTargets } from "./tactics";
import { UnitGroupManager } from "./unit-groups";
import {
  computeDagTechValues,
  pickBestAvailableTech,
  pickBestGovernmentSwitch,
  type ValuationContext,
} from "./valuation";
import { assessNeighbors, updateWarPlan } from "./war-planner";

export interface StrategicAgentOptions {
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
  /** Opt-in per-turn decision trace ring buffer (default false — zero overhead when disabled). */
  readonly traceEnabled?: boolean;
  readonly traceCapacity?: number;
}

/**
 * Competent, ruleset-driven, strictly fog-of-war-respecting WeGo AI (`PlayerAgent`).
 * - Relies on shared `@metis/engine` automation (`CityGovernorFocus`, `auto_worker`, `auto_explore`)
 * - Owns macro "nation as organism" reasoning (posture, Core/Fringe/Frontier/Naval city roles)
 * - Uses zero hardcoded balance lists (all tech/building/wonder/unit/gov choices introspect `@metis/shared`)
 * - Maintains persistent fog-safe `StrategicMemory`, `WarPlan`, and combined-arms `UnitGroup`s
 * - Strictly deterministic (zero `Math.random()`)
 */
export class StrategicAgent implements PlayerAgent {
  readonly name: string;
  readonly isBot = true;
  readonly nationId?: NationId;
  readonly leaderId?: LeaderId;
  readonly memory: StrategicMemory = createStrategicMemory();
  readonly groupManager = new UnitGroupManager();
  readonly traceBuffer: DecisionTraceBuffer | null;

  constructor(name: string, opts?: StrategicAgentOptions) {
    this.name = name;
    this.nationId = opts?.nationId;
    this.leaderId = opts?.leaderId;
    this.traceBuffer = opts?.traceEnabled ? new DecisionTraceBuffer(opts.traceCapacity) : null;
  }

  getDecisionTraces(): readonly TurnDecisionTrace[] {
    return this.traceBuffer ? this.traceBuffer.getAll() : [];
  }

  decideTurn(view: PlayerView, events: readonly GameEvent[]): TurnOrders {
    const traceActive = this.traceBuffer !== null;
    const t0 = traceActive ? performance.now() : 0;

    const draft = new OrderDraft(view.turn);
    updateMemoryFromEvents(this.memory, view, events);

    const known = new Set<TechId>(view.self.knownTechs);
    const ownCities = view.cities.filter((c) => c.ownerId === view.self.id).sort((a, b) => a.id - b.id);
    const ownUnits = view.units.filter((u) => u.ownerId === view.self.id).sort((a, b) => a.id - b.id);

    const warPlayers = new Set(
      view.diplomacy.filter((d) => d.state === "war" || d.state === "no_contact").map((d) => d.playerId),
    );
    warPlayers.add(0); // Barbarians are always hostile

    const enemyUnits = view.units
      .filter((u) => u.ownerId !== view.self.id && warPlayers.has(u.ownerId))
      .sort((a, b) => a.id - b.id);
    const enemyCities = view.cities
      .filter((c) => c.ownerId !== view.self.id && warPlayers.has(c.ownerId))
      .sort((a, b) => a.id - b.id);

    // 1. Spatial & neighbor strategic analysis (strictly over PlayerView, with cross-turn landmass cache)
    const personality = view.self.leaderId ? LEADERS[view.self.leaderId].personality : null;
    const lmResult = getOrComputeKnownLandmasses(view, this.memory.landmassCache);
    this.memory.landmassCache = lmResult.cache;
    const landmasses = lmResult.landmasses;
    const remoteTargets = hasRemoteOverseasTargets(view, landmasses, ownCities, enemyCities);
    const unknownFraction = computeUnknownFraction(view);
    const neighbors = assessNeighbors(view, landmasses, ownCities, ownUnits);
    const victoryGoal = chooseVictoryGoal(view, neighbors, personality);
    const runawayPlayerId = detectRunawayLeader(view, this.memory.recentConquestsByPlayer);

    // 2. Update persistent WarPlan (with anti-runaway priority boost, city intel & coalition power)
    const warTargetScores: ScoredCandidate[] | undefined = traceActive ? [] : undefined;
    this.memory.warPlan = updateWarPlan(
      this.memory.warPlan,
      view,
      landmasses,
      ownCities,
      ownUnits,
      neighbors,
      personality,
      victoryGoal,
      runawayPlayerId,
      warTargetScores,
      this.memory.cityIntel,
      this.memory.knownActiveWars,
    );
    const warPlan = this.memory.warPlan;
    const activeWars = view.diplomacy.filter((d) => d.state === "war").length;
    const warIntensity = activeWars > 0 ? activeWars : warPlan?.fronts.some((f) => f.phase === "mobilize") ? 0.5 : 0;

    // 3. Check whether viable expansion sites exist across the known map (shared per-turn city-site cache)
    const allCityCoords: HexCoord[] = view.cities.map((c) => ({ col: c.col, row: c.row }));
    const siteCache = createCitySiteTurnCache(allCityCoords);
    const canSettleOverseas = canPlayerEmbark(known);
    const openSitesAvailable =
      ownCities.length > 0 &&
      hasOpenCitySiteDynamic(view, ownCities, allCityCoords, landmasses, canSettleOverseas, siteCache);

    // 4. Empire macro posture & City Roles (Core / Fringe / Frontier / Naval Hub)
    const postureReasons: string[] | undefined = traceActive ? [] : undefined;
    const posture = computeEmpirePosture(
      view,
      ownCities,
      warPlan,
      unknownFraction,
      openSitesAvailable,
      personality,
      victoryGoal,
      postureReasons,
    );
    const cityRoles = classifyCityRoles(view, ownCities, enemyUnits, enemyCities, remoteTargets, personality);
    this.memory.cityRoles = cityRoles;

    const ownWonders = new Set<BuildingId>(listSmallWondersFromMask(view.self.smallWonderMask, false));
    const valuationCtx: ValuationContext = {
      posture,
      warIntensity,
      hasRemoteOverseasTargets: remoteTargets,
      expansionNeeded: openSitesAvailable && posture === "expand",
      knownTechs: known,
      ownWonders,
      personality,
      victoryGoal,
    };

    // 5. Dynamic Tech Selection (zero hardcoded tech lists)
    const justResearched = events.some((ev) => ev.type === "tech_researched" && ev.playerId === view.self.id);
    const needsTechPick = !view.self.currentResearch || justResearched;
    const dagTechValues = needsTechPick
      ? computeDagTechValues(view, known, ownCities, ownUnits, valuationCtx)
      : undefined;

    let techTrace: TechDecisionTrace | null = null;
    if (needsTechPick) {
      const techCandidates: ScoredCandidate[] | undefined = traceActive ? [] : undefined;
      const pick = pickBestAvailableTech(view, known, ownCities, ownUnits, valuationCtx, dagTechValues, techCandidates);
      if (pick && pick !== view.self.currentResearch) {
        draft.patchEmpireOrder({ research: pick });
      }
      if (traceActive && techCandidates) {
        techTrace = { chosen: pick ?? view.self.currentResearch, topCandidates: techCandidates };
      }
    }

    // 6. Dynamic Government Selection (empire simulation over GOVERNMENTS table with 20-turn revolution cooldown)
    const govSwitch = pickBestGovernmentSwitch(
      view,
      known,
      ownCities,
      ownUnits,
      warIntensity,
      personality,
      this.memory.lastRevolutionTurn,
    );
    if (govSwitch) {
      draft.patchEmpireOrder({ revolution: govSwitch });
      this.memory.lastRevolutionTurn = view.turn;
    }

    // 7. Space Race Launch
    if (view.self.spaceship.canLaunch && view.self.spaceship.successPct >= 80) {
      draft.patchEmpireOrder({ launchSpaceship: true });
    }

    // 8. Dynamic Tax / Luxury / Science Rates (with short-burst upgrade-wave funding)
    planDynamicTaxRates(draft, view, ownCities, ownUnits, known);

    // 9. Diplomacy & War Declaration (synchronized with per-front assault readiness)
    const readyFronts = new Set<number>();
    for (const front of warPlan?.fronts ?? []) {
      if (front.role === "offensive" && front.phase === "mobilize" && this.groupManager.isFrontReady(view, front)) {
        readyFronts.add(front.targetPlayerId);
      }
    }
    const diploTraces: DiplomacyTraceEntry[] | undefined = traceActive ? [] : undefined;
    planSmartDiplomacy(
      draft,
      view,
      ownCities,
      ownUnits,
      enemyCities,
      enemyUnits,
      neighbors,
      warPlan,
      readyFronts,
      personality,
      victoryGoal,
      this.memory,
      runawayPlayerId,
      diploTraces,
      this.memory.knownActiveWars,
    );

    // 10. City Governor Focus & Dynamic Production across Core / Fringe / Frontier / Naval cities
    const deficit = this.groupManager.computeMilitaryDeficit(
      ownCities,
      cityRoles,
      ownUnits,
      warPlan,
      remoteTargets,
      known,
      view.self.government,
      view.self.nationId,
    );
    const topProdCity = [...ownCities]
      .filter((c) => c.ownDetails && !c.ownDetails.summary.inDisorder && cityRoles.get(c.id) === "core")
      .sort((a, b) => b.ownDetails!.summary.shieldSurplus - a.ownDetails!.summary.shieldSurplus || a.id - b.id)[0];

    const prodTurnCache = buildCityProductionTurnCache(view, ownCities);
    const plannedWonders = new Set<BuildingId>();
    const productionTraces: CityProductionTrace[] | undefined = traceActive ? [] : undefined;
    let plannedSettlers = 0;
    let plannedWorkers = 0;
    let plannedExplorers = 0;
    let plannedDiplomats = ownUnits.filter((u) => UNIT_TYPES[u.type].isDiplomat || UNIT_TYPES[u.type].isSpy).length;
    const hasUninvestigatedWarTarget = (warPlan?.fronts ?? []).some((f) => {
      if (f.role !== "offensive" || f.objective.targetCityId === null) return false;
      const intel = this.memory.cityIntel.get(f.objective.targetCityId);
      return !intel || intel.ownerId !== f.targetPlayerId || view.turn - intel.observedTurn >= 6;
    });

    for (const city of ownCities) {
      if (!city.ownDetails) continue;
      const role = cityRoles.get(city.id) ?? "core";
      const desiredFocus = chooseCityGovernorFocus(view, city, role, posture);

      if (city.ownDetails.manualWorkers || city.ownDetails.governorFocus !== desiredFocus) {
        draft.patchCityOrder(city.id, { governorFocus: desiredFocus, workedTileIndices: null });
      }

      const blockedWonders = new Set<BuildingId>(plannedWonders);
      for (const other of ownCities) {
        if (other.id === city.id || !other.ownDetails) continue;
        const op = other.ownDetails.production;
        if (op.kind === "building" && BUILDINGS[op.id].isSmallWonder) {
          blockedWonders.add(op.id);
        }
      }
      const prodCandidates: ScoredCandidate[] | undefined = traceActive ? [] : undefined;
      const desiredProd = chooseCityProductionDynamic(
        view,
        city,
        role,
        ownCities,
        ownUnits,
        enemyUnits,
        valuationCtx,
        deficit,
        topProdCity?.id === city.id,
        blockedWonders,
        plannedSettlers,
        plannedWorkers,
        plannedExplorers,
        unknownFraction,
        openSitesAvailable,
        prodTurnCache,
        prodCandidates,
        hasUninvestigatedWarTarget && plannedDiplomats === 0,
      );

      if (productionTraces && prodCandidates) {
        productionTraces.push({
          cityId: city.id,
          cityName: city.name,
          role,
          focus: desiredFocus,
          chosen: `${desiredProd.kind}:${desiredProd.id}`,
          topCandidates: prodCandidates,
        });
      }

      if (desiredProd.kind === "building") {
        if (BUILDINGS[desiredProd.id].isSmallWonder) {
          plannedWonders.add(desiredProd.id);
        }
      } else {
        const uDef = UNIT_TYPES[desiredProd.id];
        if (uDef.canFoundCity) plannedSettlers++;
        else if (uDef.canWorkTiles) plannedWorkers++;
        else if (uDef.igTer) plannedExplorers++;
        else if (uDef.isDiplomat || uDef.isSpy) plannedDiplomats++;
      }

      if (city.ownDetails.production.kind !== desiredProd.kind || city.ownDetails.production.id !== desiredProd.id) {
        draft.patchCityOrder(city.id, { production: desiredProd });
      }
    }

    // 11. Designate dedicated explorer units (delegated to engine `auto_explore`)
    const explorerIds = this.selectDedicatedExplorers(view, ownCities, ownUnits, enemyUnits, unknownFraction);

    // 12. Economic Spending: emergency rush-buys, unit upgrades, surplus infrastructure rush-buy
    const orderedUnits = new Set<number>();
    planEconomySpending(draft, view, ownCities, ownUnits, enemyUnits, known, orderedUnits);

    // 12b. Per-city Home Upkeep Balancing & Surplus Core Defender Recycling
    planHomeCityRebalancing(draft, view, ownCities, ownUnits, orderedUnits);
    planSurplusDefenderRecycling(draft, view, ownCities, cityRoles, ownUnits, enemyUnits, orderedUnits, explorerIds);

    // 13. Combined-Arms Military Unit Groups (Naval, Air, Garrison, Defense Reserve, ZoC Outposts, Assault Group)
    const milOrdered = this.groupManager.executeMilitaryGroups(
      draft,
      view,
      landmasses,
      ownCities,
      cityRoles,
      ownUnits,
      enemyUnits,
      enemyCities,
      warPlan,
      explorerIds,
      orderedUnits,
      openSitesAvailable,
      this.memory.cityIntel,
    );
    for (const id of milOrdered) orderedUnits.add(id);

    // 14. Civilian & Engine Automation Delegation (`auto_worker`, `auto_connect`, `auto_explore`, Fortresses, Disband, Settlers, Trade, Spy)
    planCivilianAndAutomationUnits(
      draft,
      view,
      ownCities,
      ownUnits,
      enemyUnits,
      orderedUnits,
      explorerIds,
      this.groupManager.getFortressTargets(),
      warPlan !== null,
      landmasses,
      canSettleOverseas,
      siteCache,
      warPlan,
      this.memory.cityIntel,
    );

    if (this.traceBuffer) {
      this.traceBuffer.push({
        turn: view.turn,
        playerId: view.self.id,
        posture,
        victoryGoal,
        postureReasons: postureReasons ?? [],
        tech: techTrace,
        production: productionTraces ?? [],
        warPlan: {
          activeFronts: (warPlan?.fronts ?? []).map((f) => ({
            targetPlayerId: f.targetPlayerId,
            role: f.role,
            phase: f.phase,
            objective: `${f.objective.coord.col},${f.objective.coord.row}`,
          })),
          targetScores: warTargetScores ?? [],
          runawayPlayerId,
        },
        diplomacy: diploTraces ?? [],
        computeMs: performance.now() - t0,
      });
    }

    return draft.toTurnOrders();
  }

  private selectDedicatedExplorers(
    _view: PlayerView,
    ownCities: readonly { col: number; row: number }[],
    ownUnits: readonly {
      id: number;
      type: keyof typeof UNIT_TYPES;
      col: number;
      row: number;
      homeCityId: number | null;
      transportId: number | null;
      standingOrder?: { autoMode?: string } | null;
    }[],
    enemyUnits: readonly { col: number; row: number }[],
    unknownFraction: number,
  ): Set<number> {
    const result = new Set<number>();
    if (unknownFraction <= 0.08) return result;

    for (const u of ownUnits) {
      if (u.transportId !== null) continue;
      const def = UNIT_TYPES[u.type];
      if (def.igTer && !def.canFoundCity && !def.canWorkTiles) {
        result.add(u.id);
      }
    }

    const isLandCombat = (u: { type: keyof typeof UNIT_TYPES; transportId: number | null }) => {
      if (u.transportId !== null) return false;
      const def = UNIT_TYPES[u.type];
      return (
        isLandClass(def.unitClass) &&
        def.defense >= 1 &&
        !def.canFoundCity &&
        !def.canWorkTiles &&
        def.bombardRate === 0
      );
    };
    const totalCombat = ownUnits.filter(isLandCombat).length;
    const anyCityUndefended = ownCities.some(
      (c) => !ownUnits.some((u) => u.col === c.col && u.row === c.row && isLandCombat(u)),
    );

    if (result.size === 0 && !anyCityUndefended && totalCombat >= ownCities.length + 2) {
      const candidates = ownUnits
        .filter((u) => {
          if (result.has(u.id) || !isLandCombat(u)) return false;
          // Preserve no-upkeep starting defensive units (e.g. Phalanxes) for garrison/escort duty
          const uDef = UNIT_TYPES[u.type];
          if (u.homeCityId === null && uDef.defense > uDef.attack) return false;
          if (
            enemyUnits.some((e) => {
              const dc = Math.abs(u.col - e.col);
              const dr = Math.abs(u.row - e.row);
              return dc + dr <= 5;
            })
          ) {
            return false;
          }
          const inCity = ownCities.some((c) => c.col === u.col && c.row === u.row);
          if (inCity) {
            const defendersHere = ownUnits.filter((o) => o.col === u.col && o.row === u.row && isLandCombat(o)).length;
            if (defendersHere <= 1) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const aExp = a.standingOrder?.autoMode === "explore" ? 1 : 0;
          const bExp = b.standingOrder?.autoMode === "explore" ? 1 : 0;
          if (bExp !== aExp) return bExp - aExp;
          return UNIT_TYPES[b.type].moveRate - UNIT_TYPES[a.type].moveRate || a.id - b.id;
        });

      const pick = candidates[0];
      if (pick) {
        result.add(pick.id);
      }
    }

    return result;
  }
}

/**
 * Convenience wrapper connecting `StrategicAgent` to a `ClientTransport` via `AgentClient`.
 */
export class StrategicBot {
  readonly name: string;
  readonly agent: StrategicAgent;
  readonly client: AgentClient;

  constructor(name: string, transport: ClientTransport, opts?: StrategicAgentOptions) {
    this.name = name;
    this.agent = new StrategicAgent(name, opts);
    this.client = new AgentClient(this.agent, transport);
  }

  start(): void {
    this.client.start();
  }
}
