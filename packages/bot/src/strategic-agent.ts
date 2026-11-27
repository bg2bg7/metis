import {
  OrderDraft,
  type GameEvent,
  type PlayerView,
  type TurnOrders,
} from "@metis/engine";
import { AgentClient, type ClientTransport, type PlayerAgent } from "@metis/protocol";
import {
  isLandClass,
  LEADERS,
  UNIT_TYPES,
  type BuildingId,
  type HexCoord,
  type LeaderId,
  type NationId,
  type TechId,
} from "@metis/shared";
import {
  buildCityProductionTurnCache,
  chooseCityGovernorFocus,
  chooseCityProductionDynamic,
  chooseVictoryGoal,
  classifyCityRoles,
  computeEmpirePosture,
  computeUnknownFraction,
  createStrategicMemory,
  hasOpenCitySiteDynamic,
  planCivilianAndAutomationUnits,
  planDynamicTaxRates,
  planEconomySpending,
  planHomeCityRebalancing,
  planSurplusDefenderRecycling,
  planSmartDiplomacy,
  updateMemoryFromEvents,
  type StrategicMemory,
} from "./macro";
import { computeKnownLandmasses, hasRemoteOverseasTargets } from "./tactics";
import { UnitGroupManager } from "./unit-groups";
import {
  pickBestAvailableTech,
  pickBestGovernmentSwitch,
  pickBestUnitForRole,
  type ValuationContext,
} from "./valuation";
import { assessNeighbors, updateWarPlan } from "./war-planner";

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

  constructor(name: string, opts?: { readonly nationId?: NationId; readonly leaderId?: LeaderId }) {
    this.name = name;
    this.nationId = opts?.nationId;
    this.leaderId = opts?.leaderId;
  }

  decideTurn(view: PlayerView, events: readonly GameEvent[]): TurnOrders {
    const draft = new OrderDraft(view.turn);
    updateMemoryFromEvents(this.memory, view, events);

    const known = new Set<TechId>(view.self.knownTechs);
    const ownCities = view.cities
      .filter((c) => c.ownerId === view.self.id)
      .sort((a, b) => a.id - b.id);
    const ownUnits = view.units
      .filter((u) => u.ownerId === view.self.id)
      .sort((a, b) => a.id - b.id);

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

    // 1. Spatial & neighbor strategic analysis (strictly over PlayerView)
    const personality = view.self.leaderId ? LEADERS[view.self.leaderId].personality : null;
    const landmasses = computeKnownLandmasses(view);
    const remoteTargets = hasRemoteOverseasTargets(view, landmasses, ownCities, enemyCities);
    const unknownFraction = computeUnknownFraction(view);
    const neighbors = assessNeighbors(view, landmasses, ownCities, ownUnits);
    const victoryGoal = chooseVictoryGoal(view, neighbors, personality);

    // 2. Update persistent WarPlan
    this.memory.warPlan = updateWarPlan(
      this.memory.warPlan,
      view,
      landmasses,
      ownCities,
      ownUnits,
      neighbors,
      personality,
      victoryGoal,
    );
    const warPlan = this.memory.warPlan;
    const activeWars = view.diplomacy.filter((d) => d.state === "war").length;
    const warIntensity = activeWars > 0 ? activeWars : warPlan?.fronts.some((f) => f.phase === "mobilize") ? 0.5 : 0;

    // 3. Check whether viable expansion sites exist across the known map (own landmasses + overseas if transports unlocked)
    const allCityCoords: HexCoord[] = view.cities.map((c) => ({ col: c.col, row: c.row }));
    const canSettleOverseas =
      pickBestUnitForRole("transport", known, view.self.government, {
        isCoastal: true,
        nationId: view.self.nationId,
      }) !== null;
    const openSitesAvailable =
      ownCities.length > 0 &&
      hasOpenCitySiteDynamic(view, ownCities, allCityCoords, landmasses, canSettleOverseas);

    // 4. Empire macro posture & City Roles (Core / Fringe / Frontier / Naval Hub)
    const posture = computeEmpirePosture(
      view,
      ownCities,
      warPlan,
      unknownFraction,
      openSitesAvailable,
      personality,
      victoryGoal,
    );
    const cityRoles = classifyCityRoles(view, ownCities, enemyUnits, enemyCities, remoteTargets, personality);
    this.memory.cityRoles = cityRoles;

    const builtWondersGlobal = new Set<BuildingId>(view.builtWonders.map((w) => w.id));
    const ownWonders = new Set<BuildingId>(
      view.builtWonders.filter((w) => w.ownerId === view.self.id).map((w) => w.id),
    );
    const valuationCtx: ValuationContext = {
      posture,
      warIntensity,
      hasRemoteOverseasTargets: remoteTargets,
      expansionNeeded: openSitesAvailable && posture === "expand",
      knownTechs: known,
      builtWondersGlobal,
      ownWonders,
      personality,
      victoryGoal,
    };

    // 5. Dynamic Tech Selection (zero hardcoded tech lists; re-pick whenever idle or right after completing a tech)
    const justResearched = events.some(
      (ev) => ev.type === "tech_researched" && ev.playerId === view.self.id,
    );
    if (!view.self.currentResearch || justResearched) {
      const pick = pickBestAvailableTech(view, known, ownCities, ownUnits, valuationCtx);
      if (pick && pick !== view.self.currentResearch) {
        draft.patchEmpireOrder({ research: pick });
      }
    }

    // 6. Dynamic Government Selection (empire simulation over GOVERNMENTS table)
    const govSwitch = pickBestGovernmentSwitch(view, known, ownCities, ownUnits, warIntensity, personality);
    if (govSwitch) {
      draft.patchEmpireOrder({ revolution: govSwitch });
    }

    // 7. Space Race Launch
    if (view.self.spaceship.canLaunch && view.self.spaceship.successPct >= 80) {
      draft.patchEmpireOrder({ launchSpaceship: true });
    }

    // 8. Dynamic Tax / Luxury / Science Rates
    planDynamicTaxRates(draft, view, ownCities);

    // 9. Diplomacy & War Declaration (synchronized with per-front assault readiness)
    const readyFronts = new Set<number>();
    for (const front of warPlan?.fronts ?? []) {
      if (front.role === "offensive" && front.phase === "mobilize" && this.groupManager.isFrontReady(view, front)) {
        readyFronts.add(front.targetPlayerId);
      }
    }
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
    );

    // 10. City Governor Focus & Dynamic Production across Core / Fringe / Frontier / Naval cities
    const deficit = this.groupManager.computeMilitaryDeficit(
      ownCities,
      cityRoles,
      ownUnits,
      warPlan,
      remoteTargets,
      known,
    );
    const topProdCity = [...ownCities]
      .filter((c) => c.ownDetails && !c.ownDetails.summary.inDisorder && cityRoles.get(c.id) === "core")
      .sort(
        (a, b) =>
          b.ownDetails!.summary.shieldSurplus - a.ownDetails!.summary.shieldSurplus || a.id - b.id,
      )[0];

    const prodTurnCache = buildCityProductionTurnCache(view, ownCities);
    const plannedWonders = new Set<BuildingId>();
    let plannedSettlers = 0;
    let plannedWorkers = 0;
    let plannedExplorers = 0;

    for (const city of ownCities) {
      if (!city.ownDetails) continue;
      const role = cityRoles.get(city.id) ?? "core";
      const desiredFocus = chooseCityGovernorFocus(view, city, role, posture);

      // Drive the shared engine City Governor via CityOrder
      if (city.ownDetails.manualWorkers || city.ownDetails.governorFocus !== desiredFocus) {
        draft.patchCityOrder(city.id, { governorFocus: desiredFocus, workedTileIndices: null });
      }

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
        plannedWonders,
        plannedSettlers,
        plannedWorkers,
        plannedExplorers,
        unknownFraction,
        openSitesAvailable,
        prodTurnCache,
      );

      if (desiredProd.kind === "building") {
        plannedWonders.add(desiredProd.id);
      } else {
        const uDef = UNIT_TYPES[desiredProd.id];
        if (uDef.canFoundCity) plannedSettlers++;
        else if (uDef.canWorkTiles) plannedWorkers++;
        else if (uDef.igTer) plannedExplorers++;
      }

      if (
        city.ownDetails.production.kind !== desiredProd.kind ||
        city.ownDetails.production.id !== desiredProd.id
      ) {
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
    );

    // 15. Only dedicated explorers use `auto_explore` — idle combat units stay in UnitGroupManager's Homeland Reserve
    //     rather than wandering into the fog and dying to barbarians.

    return draft.toTurnOrders();
  }

  private selectDedicatedExplorers(
    view: PlayerView,
    ownCities: readonly { col: number; row: number }[],
    ownUnits: readonly { id: number; type: keyof typeof UNIT_TYPES; col: number; row: number; transportId: number | null; standingOrder?: { autoMode?: string } | null }[],
    enemyUnits: readonly { col: number; row: number }[],
    unknownFraction: number,
  ): Set<number> {
    const result = new Set<number>();
    if (unknownFraction <= 0.08) return result;

    // 1. Always assign dedicated scout/igTer units (Explorer) first
    for (const u of ownUnits) {
      if (u.transportId !== null) continue;
      const def = UNIT_TYPES[u.type];
      if (def.igTer && !def.canFoundCity && !def.canWorkTiles) {
        result.add(u.id);
      }
    }

    // 2. Only recruit at most 1 non-scout combat unit to explore — and NEVER if any city is
    //    undefended or our empire lacks enough combat units to garrison its cities + keep a reserve.
    const isLandCombat = (u: { type: keyof typeof UNIT_TYPES; transportId: number | null }) => {
      if (u.transportId !== null) return false;
      const def = UNIT_TYPES[u.type];
      return isLandClass(def.unitClass) && def.defense >= 1 && !def.canFoundCity && !def.canWorkTiles && def.bombardRate === 0;
    };
    const totalCombat = ownUnits.filter(isLandCombat).length;
    const anyCityUndefended = ownCities.some(
      (c) => !ownUnits.some((u) => u.col === c.col && u.row === c.row && isLandCombat(u)),
    );

    if (result.size === 0 && !anyCityUndefended && totalCombat >= ownCities.length + 2) {
      const candidates = ownUnits
        .filter((u) => {
          if (result.has(u.id) || !isLandCombat(u)) return false;
          // Don't send a unit exploring if a visible hostile is nearby
          if (enemyUnits.some((e) => {
            const dc = Math.abs(u.col - e.col);
            const dr = Math.abs(u.row - e.row);
            return dc + dr <= 5;
          })) {
            return false;
          }
          // Don't pull the sole garrison out of an owned city
          const inCity = ownCities.some((c) => c.col === u.col && c.row === u.row);
          if (inCity) {
            const defendersHere = ownUnits.filter(
              (o) => o.col === u.col && o.row === u.row && isLandCombat(o),
            ).length;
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

  constructor(
    name: string,
    transport: ClientTransport,
    opts?: { readonly nationId?: NationId; readonly leaderId?: LeaderId },
  ) {
    this.name = name;
    this.agent = new StrategicAgent(name, opts);
    this.client = new AgentClient(this.agent, transport);
  }

  start(): void {
    this.client.start();
  }
}
