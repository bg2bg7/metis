import type { CityView, OrderDraft, PlayerView, ProductionTarget, UnitView } from "@metis/engine";
import {
  BUILDINGS,
  type BuildingId,
  GOVERNMENTS,
  type GovernmentId,
  getRushBuyCost,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  TERRAINS,
  type TechId,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";

/** Curated high-impact Great & Small Wonders prioritized by HeuristicAgent. */
export const WONDER_PRIORITY: readonly BuildingId[] = [
  "pyramids",
  "great_library",
  "hanging_gardens",
  "colossus",
  "lighthouse",
  "michelangelos_chapel",
  "leonardos_workshop",
  "js_bachs_cathedral",
  "asmiths_trading_co",
  "statue_of_liberty",
  "hoover_dam",
  "united_nations",
  "apollo_program",
  "sdi_defense",
];

export function pickBestUnlockedUnit(candidates: readonly UnitTypeId[], known: ReadonlySet<TechId>): UnitTypeId | null {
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

export function isCoastalCity(view: PlayerView, city: CityView): boolean {
  for (const n of hexNeighbors(city, view.topology)) {
    const t = view.tiles[hexToIndex(n, view.topology)];
    if (t?.terrain && TERRAINS[t.terrain].isWater) return true;
  }
  return false;
}

export function ownsWonder(view: PlayerView, wonderId: BuildingId): boolean {
  return view.builtWonders.some((w) => w.id === wonderId && w.ownerId === view.self.id);
}

/**
 * Context-aware Government selection:
 * - Heavy war posture prefers Communism > Fundamentalism > Monarchy > Tribal (no war weariness).
 * - Peaceful / economic posture prefers Democracy > Federation > Republic > Monarchy.
 * - Avoids thrashing unless upgrading tiers or Statue of Liberty makes revolution instant.
 */
export function planGovernmentSwitch(
  draft: OrderDraft,
  view: PlayerView,
  known: ReadonlySet<TechId>,
  ownCities: readonly CityView[],
  enemyUnits: readonly UnitView[],
): void {
  if (view.self.government === "anarchy") return;

  const activeWars = view.diplomacy.filter((d) => d.state === "war").length;
  const threatenedCities = ownCities.filter((c) =>
    enemyUnits.some((e) => e.ownerId !== 0 && hexDistance(c, e, view.topology) <= 5),
  ).length;
  const inHeavyWar = activeWars >= 1 && (threatenedCities > 0 || activeWars >= 2);
  const hasStatueOfLiberty = ownsWonder(view, "statue_of_liberty");

  const warPriority: Array<Exclude<GovernmentId, "anarchy">> = ["communism", "fundamentalism", "monarchy", "tribal"];
  const peacePriority: Array<Exclude<GovernmentId, "anarchy">> = [
    "democracy",
    "federation",
    "republic",
    "monarchy",
    "tribal",
  ];

  const priority = inHeavyWar ? warPriority : peacePriority;
  const curGov = view.self.government;
  const curRank = priority.indexOf(curGov);

  for (let i = 0; i < priority.length; i++) {
    const candidate = priority[i]!;
    if (curRank !== -1 && i >= curRank) break;
    const gDef = GOVERNMENTS[candidate];
    if (gDef.techReq && !known.has(gDef.techReq)) continue;

    // Avoid switching out of an already solid peaceful gov into a war gov unless war is serious or instant
    if (!hasStatueOfLiberty && curRank === -1 && inHeavyWar && (curGov === "republic" || curGov === "democracy")) {
      const disordered = ownCities.filter((c) => c.ownDetails?.summary.inDisorder).length;
      if (disordered === 0 && threatenedCities === 0) continue;
    }

    draft.patchEmpireOrder({ revolution: candidate });
    return;
  }
}

/**
 * Dynamic Tax / Luxury / Science rate optimizer respecting `maxRatePct`:
 * - Eliminates Civil Disorder first via Luxury rate.
 * - Prevents treasury bankruptcy and maintains an upgrade/rush-buy reserve via Tax rate.
 * - Encourages Republic/Democracy celebration when cities are large and finances allow.
 * - Allocates all remaining budget to Science.
 */
export function planTaxRates(draft: OrderDraft, view: PlayerView, ownCities: readonly CityView[]): void {
  if (view.self.government === "anarchy") return;
  const maxRate = GOVERNMENTS[view.self.government].maxRatePct;
  const disorderedCities = ownCities.filter((c) => c.ownDetails?.summary.inDisorder).length;
  const largeCities = ownCities.filter((c) => c.size >= 3).length;

  let targetLux = 0;
  if (disorderedCities >= 2) {
    targetLux = Math.min(maxRate, 30);
  } else if (disorderedCities === 1) {
    targetLux = Math.min(maxRate, 20);
  } else if (
    (view.self.government === "republic" || view.self.government === "democracy") &&
    largeCities >= 2 &&
    view.self.gold >= 120
  ) {
    // Support celebration growth in Republic/Democracy
    targetLux = Math.min(maxRate, 20);
  }

  // Damp luxury shifts to +/-10%/turn unless multiple cities are in disorder
  if (disorderedCities < 2) {
    targetLux = Math.max(view.self.luxuryRate - 10, Math.min(view.self.luxuryRate + 10, targetLux));
  }

  // Stateful hysteresis tax controller (+/-10% step per turn with deadband)
  const curTax = view.self.taxRate;
  const gold = view.self.gold;
  const net = view.self.netGoldPerTurn;
  let targetTax = curTax;
  if (gold + net < 0) {
    targetTax = Math.min(maxRate, curTax + 20);
  } else if (gold + net < 15 || (net < 0 && gold < 100) || (gold < 60 && net < 2)) {
    targetTax = Math.min(maxRate, curTax + 10);
  } else if (
    (curTax >= 30 && gold >= 160 && net >= 15) ||
    (curTax >= 20 && gold >= 240 && net >= 10) ||
    (curTax >= 10 && gold >= 360 && net >= 14)
  ) {
    targetTax = Math.max(0, curTax - 10);
  }
  targetTax = Math.min(maxRate, Math.max(0, targetTax));

  // Clamp tax + lux <= 100
  if (targetTax + targetLux > 100) {
    targetTax = Math.max(0, 100 - targetLux);
  }

  let targetSci = Math.max(0, 100 - targetTax - targetLux);
  if (targetSci > maxRate) {
    const excess = targetSci - maxRate;
    targetSci = maxRate;
    const addTax = Math.min(excess, maxRate - targetTax);
    targetTax += addTax;
    const rem = excess - addTax;
    if (rem > 0) {
      targetLux = Math.min(maxRate, targetLux + rem);
    }
  }

  // Final normalization so sum is strictly 100 and multiples of 10
  targetTax = Math.round(targetTax / 10) * 10;
  targetLux = Math.round(targetLux / 10) * 10;
  targetSci = 100 - targetTax - targetLux;

  if (
    targetTax >= 0 &&
    targetLux >= 0 &&
    targetSci >= 0 &&
    targetTax <= maxRate &&
    targetLux <= maxRate &&
    targetSci <= maxRate &&
    targetTax + targetLux + targetSci === 100 &&
    (targetTax !== view.self.taxRate || targetLux !== view.self.luxuryRate || targetSci !== view.self.scienceRate)
  ) {
    draft.patchEmpireOrder({ taxRates: { tax: targetTax, luxury: targetLux, science: targetSci } });
  }
}

/**
 * Proactive diplomacy + strength-aware treaty evaluation using only `PlayerView`.
 */
export function planDiplomacy(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  enemyUnits: readonly UnitView[],
): void {
  const selfScore = view.self.score;
  const activeWarPartners = view.diplomacy.filter((d) => d.state === "war").map((d) => d.playerId);
  const scoreByPlayer = new Map<number, number>(view.players.map((p) => [p.id, p.score]));
  const aliveByPlayer = new Map<number, boolean>(view.players.map((p) => [p.id, p.alive]));

  // 1. Evaluate incoming treaty proposals
  for (const treaty of view.treaties) {
    if (treaty.toPlayerId !== view.self.id) continue;
    const senderScore = scoreByPlayer.get(treaty.fromPlayerId) ?? selfScore;
    const senderStronger = senderScore > selfScore * 1.15;
    const multiFrontWar = activeWarPartners.length >= 2;

    let goldDemanded = 0;
    let goldOffered = 0;
    let techDemanded = 0;
    let techOffered = 0;
    let cityDemanded = false;
    let proposesPeace = false;
    let proposesAlliance = false;
    let hasPositiveClause = false;

    for (const c of treaty.clauses) {
      if (c.kind === "cease_fire" || c.kind === "peace") {
        proposesPeace = true;
        hasPositiveClause = true;
      } else if (c.kind === "alliance") {
        proposesAlliance = true;
        hasPositiveClause = true;
      } else if (c.kind === "open_borders" || c.kind === "embassy" || c.kind === "map" || c.kind === "shared_vision") {
        hasPositiveClause = true;
      } else if (c.kind === "gold") {
        if (c.fromPlayerId === view.self.id) goldDemanded += c.amount;
        else if (c.toPlayerId === view.self.id) goldOffered += c.amount;
      } else if (c.kind === "gold_per_turn") {
        if (c.fromPlayerId === view.self.id) goldDemanded += c.amountPerTurn * 15;
        else if (c.toPlayerId === view.self.id) goldOffered += c.amountPerTurn * 15;
      } else if (c.kind === "tech") {
        if (c.fromPlayerId === view.self.id) techDemanded++;
        else if (c.toPlayerId === view.self.id) techOffered++;
      } else if (c.kind === "city") {
        if (c.fromPlayerId === view.self.id) cityDemanded = true;
        else if (c.toPlayerId === view.self.id) hasPositiveClause = true;
      }
    }

    if (cityDemanded) {
      draft.addRespondTreaty(treaty.id, false);
      continue;
    }

    // Reject peace if we are actively besieging a much weaker enemy's city
    const besiegingSender =
      proposesPeace &&
      !senderStronger &&
      !multiFrontWar &&
      enemyCities.some(
        (ec) =>
          ec.ownerId === treaty.fromPlayerId &&
          ownUnits.some((u) => UNIT_TYPES[u.type].attack > 0 && hexDistance(u, ec, view.topology) <= 2),
      );

    const maxGoldConcession =
      senderStronger || multiFrontWar ? Math.floor(view.self.gold * 0.4) : Math.floor(view.self.gold * 0.2);
    const fairGold = goldDemanded <= maxGoldConcession + goldOffered + techOffered * 45;
    const fairTech =
      techDemanded <= techOffered + Math.floor(goldOffered / 50) + (senderStronger && proposesPeace ? 1 : 0);

    const accept =
      !besiegingSender &&
      fairGold &&
      fairTech &&
      (hasPositiveClause || goldOffered > 0 || techOffered > 0 || proposesAlliance);
    draft.addRespondTreaty(treaty.id, accept);
  }

  // 2. Proactive proposals & war declarations (throttle using deterministic turn cadence)
  const pendingTo = new Set(view.treaties.filter((t) => t.fromPlayerId === view.self.id).map((t) => t.toPlayerId));
  const offensiveUnits = ownUnits.filter((u) => UNIT_TYPES[u.type].attack >= 2);
  const siegeUnits = ownUnits.filter((u) => UNIT_TYPES[u.type].bombardRate > 0);
  const ownThreatened = ownCities.some((c) =>
    enemyUnits.some((e) => e.ownerId !== 0 && hexDistance(c, e, view.topology) <= 4),
  );

  for (const rel of view.diplomacy) {
    if (!aliveByPlayer.get(rel.playerId)) continue;
    if (rel.state === "no_contact" || pendingTo.has(rel.playerId)) continue;

    const theirScore = scoreByPlayer.get(rel.playerId) ?? selfScore;

    // Propose mutual embassy if peaceful and lacking embassy
    if (
      (rel.state === "peace" || rel.state === "alliance" || rel.state === "cease_fire") &&
      !rel.hasEmbassy &&
      view.turn % 4 === view.self.id % 4
    ) {
      draft.addProposeTreaty(rel.playerId, [
        { kind: "embassy", fromPlayerId: view.self.id, toPlayerId: rel.playerId },
        { kind: "embassy", fromPlayerId: rel.playerId, toPlayerId: view.self.id },
      ]);
      continue;
    }

    // Propose cease-fire/peace when outmatched or fighting multi-front wars
    if (
      rel.state === "war" &&
      (theirScore > selfScore * 1.35 || (activeWarPartners.length >= 2 && ownThreatened)) &&
      view.turn % 5 === 0
    ) {
      draft.addProposeTreaty(rel.playerId, [{ kind: "cease_fire" }]);
      continue;
    }

    // Propose alliance with a peaceful peer if we share a war pressure
    if (
      rel.state === "peace" &&
      activeWarPartners.length >= 1 &&
      theirScore >= selfScore * 0.8 &&
      view.turn % 6 === 0
    ) {
      draft.addProposeTreaty(rel.playerId, [{ kind: "alliance" }]);
      continue;
    }

    // Opportunistic war declaration when militarily dominant and not already overextended
    if (
      rel.state === "cease_fire" &&
      rel.turnsLeft === 0 &&
      activeWarPartners.length === 0 &&
      !ownThreatened &&
      selfScore > theirScore * 1.25 &&
      offensiveUnits.length >= Math.max(4, ownCities.length + 2) &&
      (siegeUnits.length >= 1 || offensiveUnits.length >= 6)
    ) {
      draft.addDeclareWar(rel.playerId);
    }
  }
}

/**
 * Selects the best available Wonder for a strong production city (or returns null).
 */
export function pickWonderForCity(
  view: PlayerView,
  city: CityView,
  ownCities: readonly CityView[],
  known: ReadonlySet<TechId>,
  alreadyPlannedWonders: ReadonlySet<BuildingId>,
  enemyUnits: readonly UnitView[],
): BuildingId | null {
  if (city.size < 4 || !city.ownDetails) return null;
  if (city.ownDetails.summary.inDisorder || city.ownDetails.summary.shieldSurplus < 4) return null;

  // Never start a wonder while an enemy is right outside the city
  if (enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 4)) return null;

  // Only our top shield-producing city builds Great Wonders (avoid empire-wide stall)
  const bestProdCity = [...ownCities]
    .filter((c) => c.ownDetails && !c.ownDetails.summary.inDisorder)
    .sort((a, b) => b.ownDetails!.summary.shieldSurplus - a.ownDetails!.summary.shieldSurplus || a.id - b.id)[0];
  if (!bestProdCity || bestProdCity.id !== city.id) return null;

  const builtGlobal = new Set(view.builtWonders.map((w) => w.id));
  const cityBuildings = new Set(city.ownDetails.buildings);

  for (const wId of WONDER_PRIORITY) {
    const def = BUILDINGS[wId];
    if (def.techReq && !known.has(def.techReq)) continue;
    if (def.obsoleteBy && known.has(def.obsoleteBy)) continue;
    if (def.genus === "great_wonder" && builtGlobal.has(wId)) continue;
    if (cityBuildings.has(wId)) continue;
    if (alreadyPlannedWonders.has(wId)) continue;
    if (def.buildingReq && !cityBuildings.has(def.buildingReq)) continue;
    // Keep going if already investing in this wonder, or start if build time <= 25 turns
    const alreadyBuilding = city.ownDetails.production.kind === "building" && city.ownDetails.production.id === wId;
    const turnsEst = Math.ceil(
      Math.max(1, def.buildCost - city.ownDetails.shieldStock) / Math.max(1, city.ownDetails.summary.shieldSurplus),
    );
    if (alreadyBuilding || turnsEst <= 35) {
      return wId;
    }
  }
  return null;
}

/**
 * Selects a Space Race part if Apollo Program is built and spaceship isn't launched yet.
 */
export function pickSpaceshipPart(view: PlayerView, city: CityView, known: ReadonlySet<TechId>): BuildingId | null {
  if (!view.builtWonders.some((w) => w.id === "apollo_program")) return null;
  if (view.self.spaceship.launched) return null;
  const bldgs = new Set(city.ownDetails?.buildings ?? []);
  const ss = view.self.spaceship;

  if (
    known.has("superconductors") &&
    bldgs.has("research_lab") &&
    (ss.habitation < 1 || ss.lifeSupport < 1 || ss.solarPanel < 1)
  ) {
    return "space_module";
  }
  if (known.has("plastics") && bldgs.has("factory") && (ss.propulsion < 2 || ss.fuel < 2)) {
    return "space_component";
  }
  if (known.has("space_flight") && bldgs.has("factory") && ss.structurals < 8) {
    return "space_structural";
  }
  return null;
}

/**
 * Considers rush-buying urgent defenders or key infrastructure when treasury permits.
 */
export function maybeRushBuyCity(
  draft: OrderDraft,
  view: PlayerView,
  city: CityView,
  ownUnits: readonly UnitView[],
  enemyUnits: readonly UnitView[],
  budgetGold: number,
): number {
  if (!city.ownDetails || city.ownDetails.boughtThisTurn || city.ownDetails.summary.inDisorder) {
    return budgetGold;
  }
  const prod = city.ownDetails.production;
  const buildCost = prod.kind === "unit" ? UNIT_TYPES[prod.id].buildCost : BUILDINGS[prod.id].buildCost;
  const isWonder =
    prod.kind === "building" &&
    (BUILDINGS[prod.id].genus === "great_wonder" || BUILDINGS[prod.id].genus === "small_wonder");
  const rushKind = prod.kind === "unit" ? "unit" : isWonder ? "wonder" : "improvement";
  const remaining = Math.max(0, buildCost - city.ownDetails.shieldStock);
  const cost = getRushBuyCost(
    remaining,
    city.ownDetails.shieldStock,
    rushKind,
    Boolean(city.ownDetails.firstProductionTurn),
  );
  if (cost <= 0 || cost > budgetGold) return budgetGold;

  const enemyNear = enemyUnits.some((e) => hexDistance(city, e, view.topology) <= 3);
  const garrisonCount = ownUnits.filter(
    (u) => u.col === city.col && u.row === city.row && UNIT_TYPES[u.type].defense >= 1,
  ).length;

  // Emergency defender rush-buy
  if (enemyNear && garrisonCount === 0 && prod.kind === "unit" && budgetGold >= cost + 20) {
    draft.patchCityOrder(city.id, { buyProduction: true });
    return budgetGold - cost;
  }

  // Surplus treasury rush-buy for infrastructure
  if (!isWonder && budgetGold >= cost + 240 && city.ownDetails.shieldStock >= Math.floor(buildCost * 0.4)) {
    draft.patchCityOrder(city.id, { buyProduction: true });
    return budgetGold - cost;
  }

  return budgetGold;
}

export function chooseNavalProduction(
  view: PlayerView,
  city: CityView,
  ownUnits: readonly UnitView[],
  known: ReadonlySet<TechId>,
  hasRemoteTargets: boolean,
): ProductionTarget | null {
  if (!hasRemoteTargets || !isCoastalCity(view, city)) return null;

  const transports = ownUnits.filter(
    (u) =>
      UNIT_TYPES[u.type].cargoCapacity > 0 &&
      (UNIT_TYPES[u.type].unitClass === "sea" || UNIT_TYPES[u.type].unitClass === "trireme"),
  );
  const escorts = ownUnits.filter(
    (u) =>
      (UNIT_TYPES[u.type].unitClass === "sea" || UNIT_TYPES[u.type].unitClass === "trireme") &&
      UNIT_TYPES[u.type].attack >= 2 &&
      UNIT_TYPES[u.type].cargoCapacity === 0,
  );

  const bestTransport = pickBestUnlockedUnit(["transport", "galleon", "caravel", "trireme"], known);
  if (bestTransport && transports.length < 2) {
    return { kind: "unit", id: bestTransport };
  }

  const bestEscort = pickBestUnlockedUnit(["battleship", "cruiser", "destroyer", "ironclad", "frigate"], known);
  if (bestEscort && transports.length >= 1 && escorts.length < transports.length) {
    return { kind: "unit", id: bestEscort };
  }

  return null;
}
