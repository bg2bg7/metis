import {
  findHexPath,
  OrderDraft,
  type CityView,
  type GameEvent,
  type PlayerView,
  type ProductionTarget,
  type TileView,
  type TurnOrders,
  type UnitView,
} from "@arete/engine";
import { AgentClient, type ClientTransport, type PlayerAgent } from "@arete/protocol";
import {
  getAvailableTechs,
  getUnitUpgradeCost,
  getUpgradeTarget,
  GOVERNMENTS,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isSeaClass,
  RESOURCES,
  TERRAINS,
  UNIT_TYPES,
  type GovernmentId,
  type HexCoord,
  type TechId,
  type UnitTypeId,
} from "@arete/shared";

const PREFERRED_TECH_ORDER: readonly TechId[] = [
  "pottery",
  "bronze_working",
  "alphabet",
  "ceremonial_burial",
  "code_of_laws",
  "monarchy",
  "warrior_code",
  "horseback_riding",
  "masonry",
  "writing",
  "the_republic",
  "mathematics",
  "currency",
  "the_wheel",
  "iron_working",
  "map_making",
  "mysticism",
];

/**
 * Pure fog-of-war-respecting WeGo heuristic agent implementing `PlayerAgent`.
 * Never reads server `GameState` — consumes `PlayerView` and emits `TurnOrders`.
 */
export class HeuristicAgent implements PlayerAgent {
  readonly name: string;
  readonly isBot = true;

  constructor(name: string) {
    this.name = name;
  }

  decideTurn(view: PlayerView, _events: readonly GameEvent[]): TurnOrders {
    const draft = new OrderDraft(view.turn);

    // 1. Tech selection
    const known = new Set<TechId>(view.self.knownTechs);
    if (!view.self.currentResearch) {
      const avail = getAvailableTechs(known);
      const pick = PREFERRED_TECH_ORDER.find((t) => avail.includes(t)) ?? avail[0];
      if (pick) {
        draft.patchEmpireOrder({ research: pick });
      }
    }

    // 2. Government upgrade (prefer Democracy > Federation > Republic > Communism > Monarchy)
    if (view.self.government !== "anarchy") {
      const govPriority: Array<Exclude<GovernmentId, "anarchy">> = [
        "democracy",
        "federation",
        "republic",
        "communism",
        "monarchy",
      ];
      const curRank = govPriority.indexOf(view.self.government);
      for (let i = 0; i < govPriority.length; i++) {
        const candidate = govPriority[i]!;
        if (curRank !== -1 && i >= curRank) break;
        const gDef = GOVERNMENTS[candidate];
        if (!gDef.techReq || known.has(gDef.techReq)) {
          draft.patchEmpireOrder({ revolution: candidate });
          break;
        }
      }
    }

    // 2b. Evaluate incoming treaty proposals
    for (const treaty of view.treaties) {
      if (treaty.toPlayerId !== view.self.id) continue;
      let goldDemanded = 0;
      let goldOffered = 0;
      let techDemanded = 0;
      let techOffered = 0;
      let hasPeacefulClause = false;

      for (const c of treaty.clauses) {
        if (
          c.kind === "cease_fire" ||
          c.kind === "peace" ||
          c.kind === "alliance" ||
          c.kind === "embassy" ||
          c.kind === "map" ||
          c.kind === "shared_vision"
        ) {
          hasPeacefulClause = true;
        } else if (c.kind === "gold") {
          if (c.fromPlayerId === view.self.id) goldDemanded += c.amount;
          else if (c.toPlayerId === view.self.id) goldOffered += c.amount;
        } else if (c.kind === "tech") {
          if (c.fromPlayerId === view.self.id) techDemanded++;
          else if (c.toPlayerId === view.self.id) techOffered++;
        }
      }

      const fairGold = goldDemanded <= Math.floor(view.self.gold * 0.25) + goldOffered + techOffered * 40;
      const fairTech = techDemanded <= techOffered + Math.floor(goldOffered / 50);
      const accept = fairGold && fairTech && (hasPeacefulClause || goldOffered > 0 || techOffered > 0);
      draft.addRespondTreaty(treaty.id, accept);
    }

    // 2c. Space Race: launch spaceship once ready with high success probability
    if (view.self.spaceship.canLaunch && view.self.spaceship.successPct >= 80) {
      draft.patchEmpireOrder({ launchSpaceship: true });
    }

    // 3. City production, tax rates & disorder management
    const ownCities = view.cities.filter((c) => c.ownerId === view.self.id);
    const ownUnits = view.units.filter((u) => u.ownerId === view.self.id);
    const warPlayers = new Set(
      view.diplomacy.filter((d) => d.state === "war" || d.state === "no_contact").map((d) => d.playerId),
    );
    warPlayers.add(0); // Barbarians are always hostile
    const enemyUnits = view.units.filter((u) => u.ownerId !== view.self.id && warPlayers.has(u.ownerId));
    const enemyCities = view.cities.filter((c) => c.ownerId !== view.self.id && warPlayers.has(c.ownerId));

    if (view.self.government !== "anarchy") {
      const maxRate = GOVERNMENTS[view.self.government].maxRatePct;
      const disorderedCities = ownCities.filter((c) => c.ownDetails?.summary.inDisorder).length;
      let targetLux = disorderedCities >= 2 ? Math.min(maxRate, 30) : disorderedCities === 1 ? Math.min(maxRate, 20) : 0;
      let targetTax = view.self.netGoldPerTurn < 0 && view.self.gold < 40 ? Math.min(maxRate, 60) : Math.min(maxRate, 40);
      let targetSci = Math.max(0, 100 - targetTax - targetLux);
      if (targetSci > maxRate) {
        const excess = targetSci - maxRate;
        targetSci = maxRate;
        targetTax = Math.min(maxRate, targetTax + excess);
        if (targetTax + targetLux + targetSci !== 100) {
          targetLux = Math.max(0, 100 - targetTax - targetSci);
        }
      }
      if (
        targetTax + targetLux + targetSci === 100 &&
        (targetTax !== view.self.taxRate || targetLux !== view.self.luxuryRate || targetSci !== view.self.scienceRate)
      ) {
        draft.patchEmpireOrder({ taxRates: { tax: targetTax, luxury: targetLux, science: targetSci } });
      }
    }

    for (const city of ownCities) {
      if (city.ownDetails?.summary.inDisorder && city.ownDetails.manualWorkers) {
        draft.patchCityOrder(city.id, { workedTileIndices: null });
      } else if (city.ownDetails?.summary.inDisorder && city.size >= 2) {
        const sp = city.ownDetails.specialists;
        if (sp.entertainer + sp.taxman + sp.scientist < city.size) {
          draft.patchCityOrder(city.id, {
            specialists: { entertainer: sp.entertainer + 1, taxman: sp.taxman, scientist: sp.scientist },
          });
        }
      }
      const desired = this.chooseCityProduction(view, city, ownUnits, ownCities, known);
      if (
        city.ownDetails &&
        (city.ownDetails.production.kind !== desired.kind || city.ownDetails.production.id !== desired.id)
      ) {
        draft.patchCityOrder(city.id, { production: desired });
      }
    }

    // 4. Unit orders
    const plannedCitySites: HexCoord[] = view.cities.map((c) => ({ col: c.col, row: c.row }));
    let budgetGold = view.self.gold;

    for (const unit of ownUnits) {
      if (unit.movesLeft <= 0 || unit.workerTask || unit.transportId != null) continue;

      const inOwnCity = ownCities.some((c) => c.col === unit.col && c.row === unit.row);
      if (inOwnCity) {
        const upgTarget = getUpgradeTarget(unit.type, known);
        if (upgTarget) {
          const cost = getUnitUpgradeCost(unit.type, upgTarget, known.has("invention"));
          if (budgetGold >= cost + 50) {
            budgetGold -= cost;
            draft.setUnitOrder({ unitId: unit.id, action: { kind: "upgrade" } });
            continue;
          }
        }
      }

      const uCls = UNIT_TYPES[unit.type].unitClass;
      if (isAirClass(uCls) || isSeaClass(uCls)) {
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
        continue;
      }

      this.orderUnit(draft, view, unit, ownCities, enemyUnits, enemyCities, plannedCitySites);
    }

    return draft.toTurnOrders();
  }

  private pickBestUnlockedUnit(candidates: readonly UnitTypeId[], known: ReadonlySet<TechId>): UnitTypeId | null {
    for (const id of candidates) {
      const def = UNIT_TYPES[id];
      if (def.unbuildable || def.govReq) continue;
      if (def.techReq && !known.has(def.techReq)) continue;
      if (def.obsoleteBy) {
        const obs = UNIT_TYPES[def.obsoleteBy];
        if (!obs.unbuildable && (!obs.techReq || known.has(obs.techReq))) continue;
      }
      return id;
    }
    return null;
  }

  private chooseCityProduction(
    _view: PlayerView,
    city: CityView,
    ownUnits: readonly UnitView[],
    ownCities: readonly CityView[],
    known: ReadonlySet<TechId>,
  ): ProductionTarget {
    const buildings = new Set(city.ownDetails?.buildings ?? []);
    const garrison = ownUnits.filter(
      (u) => u.col === city.col && u.row === city.row && UNIT_TYPES[u.type].defense >= 1 && UNIT_TYPES[u.type].attack >= 1,
    );

    const bestDefender =
      this.pickBestUnlockedUnit(["mech_inf", "marines", "riflemen", "musketeers", "pikemen", "phalanx", "warriors"], known) ??
      "warriors";

    if (garrison.length === 0) return { kind: "unit", id: bestDefender };

    const settlersCount = ownUnits.filter((u) => u.type === "settlers").length;
    if (city.size >= 3 && ownCities.length < 4 && settlersCount < 2) {
      return { kind: "unit", id: "settlers" };
    }

    const workersCount = ownUnits.filter((u) => u.type === "workers" || u.type === "engineers").length;
    if (workersCount < ownCities.length) {
      return { kind: "unit", id: known.has("explosives") ? "engineers" : "workers" };
    }

    const hasAqueduct = buildings.has("aqueduct") || buildings.has("aqueduct_lake") || buildings.has("aqueduct_river");
    if (city.size >= 7 && !hasAqueduct && known.has("construction")) return { kind: "building", id: "aqueduct" };
    if (known.has("pottery") && !buildings.has("granary") && city.size >= 2) return { kind: "building", id: "granary" };
    if (!buildings.has("barracks") && !buildings.has("barracks_ii") && !buildings.has("barracks_iii") && city.size >= 2) {
      if (known.has("mobile_warfare")) return { kind: "building", id: "barracks_iii" };
      if (known.has("gunpowder")) return { kind: "building", id: "barracks_ii" };
      return { kind: "building", id: "barracks" };
    }
    if (known.has("ceremonial_burial") && !buildings.has("temple") && city.size >= 4) return { kind: "building", id: "temple" };
    if (known.has("writing") && !buildings.has("library") && city.size >= 3) return { kind: "building", id: "library" };
    if (known.has("currency") && !buildings.has("marketplace") && city.size >= 4) return { kind: "building", id: "marketplace" };
    if (known.has("university") && buildings.has("library") && !buildings.has("university") && city.size >= 5) {
      return { kind: "building", id: "university" };
    }
    if (known.has("banking") && buildings.has("marketplace") && !buildings.has("bank") && city.size >= 5) {
      return { kind: "building", id: "bank" };
    }
    if (known.has("industrialization") && !buildings.has("factory") && city.size >= 6) return { kind: "building", id: "factory" };

    const bestSiege = this.pickBestUnlockedUnit(["howitzer", "artillery", "cannon", "catapult"], known);
    if (bestSiege && ownUnits.filter((u) => UNIT_TYPES[u.type].bombardRate > 0).length < 2) {
      return { kind: "unit", id: bestSiege };
    }

    const bestOffense =
      this.pickBestUnlockedUnit(
        ["armor", "cavalry", "dragoons", "knights", "crusaders", "legion", "chariot", "archers", "horsemen", "phalanx", "warriors"],
        known,
      ) ?? bestDefender;
    return { kind: "unit", id: bestOffense };
  }

  private orderUnit(
    draft: OrderDraft,
    view: PlayerView,
    unit: UnitView,
    ownCities: readonly CityView[],
    enemyUnits: readonly UnitView[],
    enemyCities: readonly CityView[],
    plannedCitySites: HexCoord[],
  ): void {
    const uDef = UNIT_TYPES[unit.type];
    const here: HexCoord = { col: unit.col, row: unit.row };

    // Settler logic
    if (uDef.canFoundCity) {
      if (this.canFoundHere(view, here, plannedCitySites) && this.scoreCitySite(view, here) >= 18) {
        plannedCitySites.push(here);
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
        return;
      }
      const bestSite = this.findBestCitySite(view, here, plannedCitySites);
      if (bestSite) {
        if (bestSite.col === here.col && bestSite.row === here.row) {
          plannedCitySites.push(here);
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "found_city" } });
          return;
        }
        const path = this.pathToward(view, unit, bestSite, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          return;
        }
      }
      this.exploreStep(draft, view, unit, enemyUnits);
      return;
    }

    // Worker logic
    if (uDef.canWorkTiles) {
      const tile = view.tiles[hexToIndex(here, view.topology)]!;
      const nearOwnCity = ownCities.some((c) => hexDistance(here, c, view.topology) <= 2);
      if (nearOwnCity && tile.terrain) {
        const tDef = TERRAINS[tile.terrain];
        const extras = tile.extras ?? [];
        if (tDef.canIrrigate && !extras.includes("irrigation") && (tile.terrain === "grassland" || tile.terrain === "plains")) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "work_tile", task: "irrigation" } });
          return;
        }
        if (tDef.canMine && !extras.includes("mine") && tile.terrain === "hills") {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "work_tile", task: "mine" } });
          return;
        }
        if (!tDef.isWater && !extras.includes("road")) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "work_tile", task: "road" } });
          return;
        }
      }
      const target = this.findUnimprovedCityTile(view, here, ownCities);
      if (target) {
        const path = this.pathToward(view, unit, target, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          return;
        }
      }
      draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
      return;
    }

    // Military & Explorer logic
    if (uDef.attack > 0) {
      const adjacentEnemy = enemyUnits.find((e) => hexDistance(here, e, view.topology) === 1);
      if (adjacentEnemy) {
        const target = { col: adjacentEnemy.col, row: adjacentEnemy.row };
        if (uDef.bombardRate > 0) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "bombard", target } });
          return;
        }
        draft.setUnitOrder({ unitId: unit.id, action: { kind: "attack", target } });
        return;
      }

      const onOwnCity = ownCities.find((c) => c.col === unit.col && c.row === unit.row);
      if (onOwnCity) {
        const defendersHere = view.units.filter(
          (u) => u.ownerId === view.self.id && u.col === onOwnCity.col && u.row === onOwnCity.row && UNIT_TYPES[u.type].attack > 0,
        );
        if (defendersHere.length === 1 && !unit.fortified) {
          draft.setUnitOrder({ unitId: unit.id, action: { kind: "fortify" } });
          return;
        }
        if (defendersHere.length === 1) return;
      }

      const nearestTarget = this.findNearestHostile(view, here, enemyCities, enemyUnits);
      if (nearestTarget) {
        const path = this.pathToward(view, unit, nearestTarget, enemyUnits);
        if (path && path.length > 0) {
          draft.setUnitOrder({ unitId: unit.id, path });
          return;
        }
      }
    }

    this.exploreStep(draft, view, unit, enemyUnits);
  }

  private canFoundHere(view: PlayerView, coord: HexCoord, existingCities: readonly HexCoord[]): boolean {
    const tile = view.tiles[hexToIndex(coord, view.topology)];
    if (!tile || !tile.terrain || !TERRAINS[tile.terrain].canFoundCity) return false;
    return existingCities.every((c) => hexDistance(coord, c, view.topology) >= 3);
  }

  private scoreCitySite(view: PlayerView, coord: HexCoord): number {
    let score = 0;
    for (const h of hexSpiral(coord, 2, view.topology)) {
      const t = view.tiles[hexToIndex(h, view.topology)];
      if (!t || !t.terrain) continue;
      const def = TERRAINS[t.terrain];
      score += def.baseYield.food * 3 + def.baseYield.shields * 2 + def.baseYield.trade;
      if (t.resource) {
        const r = RESOURCES[t.resource];
        score += r.bonus.food * 3 + r.bonus.shields * 2 + r.bonus.trade;
      }
    }
    return score;
  }

  private findBestCitySite(
    view: PlayerView,
    from: HexCoord,
    existingCities: readonly HexCoord[],
  ): HexCoord | null {
    let best: HexCoord | null = null;
    let bestScore = -1;
    for (const h of hexSpiral(from, 5, view.topology)) {
      if (!this.canFoundHere(view, h, existingCities)) continue;
      const dist = hexDistance(from, h, view.topology);
      const score = this.scoreCitySite(view, h) - dist * 4;
      if (score > bestScore) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  }

  private findUnimprovedCityTile(
    view: PlayerView,
    from: HexCoord,
    ownCities: readonly CityView[],
  ): HexCoord | null {
    let best: HexCoord | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const city of ownCities) {
      for (const h of hexSpiral(city, 2, view.topology)) {
        const t = view.tiles[hexToIndex(h, view.topology)];
        if (!t || !t.terrain || TERRAINS[t.terrain].isWater) continue;
        const extras = t.extras ?? [];
        if (!extras.includes("road")) {
          const d = hexDistance(from, h, view.topology);
          if (d > 0 && d < bestDist) {
            bestDist = d;
            best = h;
          }
        }
      }
    }
    return best;
  }

  private findNearestHostile(
    view: PlayerView,
    from: HexCoord,
    enemyCities: readonly CityView[],
    enemyUnits: readonly UnitView[],
  ): HexCoord | null {
    let best: HexCoord | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const c of enemyCities) {
      const d = hexDistance(from, c, view.topology);
      if (d < bestDist) {
        bestDist = d;
        best = { col: c.col, row: c.row };
      }
    }
    for (const u of enemyUnits) {
      const d = hexDistance(from, u, view.topology);
      if (d < bestDist) {
        bestDist = d;
        best = { col: u.col, row: u.row };
      }
    }
    return best;
  }

  private pathToward(
    view: PlayerView,
    unit: UnitView,
    goal: HexCoord,
    enemyUnits: readonly UnitView[],
  ): HexCoord[] | null {
    const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
    const goalIdx = hexToIndex(goal, view.topology);
    const path = findHexPath(
      { col: unit.col, row: unit.row },
      goal,
      unit.type,
      view.topology,
      (idx) => {
        const t: TileView = view.tiles[idx]!;
        return {
          terrain: t.terrain,
          extras: t.extras,
          blocked: idx !== goalIdx && enemySet.has(idx),
        };
      },
      120,
    );
    if (!path || path.length === 0) return null;
    // Queue up to 1 turn's worth of steps so the bot re-evaluates freshly each turn
    const maxSteps = Math.max(1, UNIT_TYPES[unit.type].moveRate);
    return path.slice(0, maxSteps);
  }

  private exploreStep(
    draft: OrderDraft,
    view: PlayerView,
    unit: UnitView,
    enemyUnits: readonly UnitView[],
  ): void {
    const here: HexCoord = { col: unit.col, row: unit.row };
    const enemySet = new Set(enemyUnits.map((e) => hexToIndex(e, view.topology)));
    const neighbors = hexNeighbors(here, view.topology);
    let bestNeighbor: HexCoord | null = null;
    let bestScore = -1;

    for (const n of neighbors) {
      const idx = hexToIndex(n, view.topology);
      if (enemySet.has(idx)) continue;
      const t = view.tiles[idx]!;
      const uDef = UNIT_TYPES[unit.type];
      if (t.terrain) {
        const tDef = TERRAINS[t.terrain];
        if (uDef.unitClass === "land" && tDef.isWater) continue;
        if (uDef.unitClass === "sea" && !tDef.isWater) continue;
      }

      let unknownCount = 0;
      for (const h of hexSpiral(n, 2, view.topology)) {
        if (view.tiles[hexToIndex(h, view.topology)]!.visibility === "unknown") {
          unknownCount++;
        }
      }
      if (unknownCount > bestScore) {
        bestScore = unknownCount;
        bestNeighbor = n;
      }
    }

    if (bestNeighbor) {
      draft.setUnitOrder({ unitId: unit.id, path: [bestNeighbor] });
    } else {
      draft.setUnitOrder({ unitId: unit.id, action: { kind: "skip" } });
    }
  }
}

/**
 * Convenience wrapper connecting `HeuristicAgent` to a `ClientTransport` via `AgentClient`.
 */
export class HeuristicBot {
  readonly name: string;
  readonly agent: HeuristicAgent;
  readonly client: AgentClient;

  constructor(name: string, transport: ClientTransport) {
    this.name = name;
    this.agent = new HeuristicAgent(name);
    this.client = new AgentClient(this.agent, transport);
  }

  start(): void {
    this.client.start();
  }
}
