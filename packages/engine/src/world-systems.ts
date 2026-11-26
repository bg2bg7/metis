import {
  BARBARIAN_PLAYER_ID,
  BASE_CITY_POLLUTION,
  BUILDINGS,
  CLIMATE_TRANSFORMS,
  CULTURE_VICTORY_LEAD_PCT,
  CULTURE_VICTORY_MIN_POINTS,
  DISASTER_BASE_FREQUENCY,
  evaluateSpaceship,
  getAvailableTechs,
  getTechBulbCost,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isAirClass,
  isLandClass,
  MEDICINE_HEALTH_PCT,
  PLAGUE_MIN_CITY_SIZE,
  PLAGUE_POLLUTION_FACTOR,
  PLAGUE_TRADE_INFECTION_PCT,
  SINGLE_MOVE,
  SPACESHIP_LIMITS,
  TERRAINS,
  UNIT_TYPES,
  type BuildingId,
  type HexCoord,
  type UnitTypeId,
} from "@arete/shared";
import { findCityAt, resolveCombat, selectBestDefender } from "./combat";
import { getDiplomaticRelation, setDiplomaticRelation } from "./diplomacy";
import type {
  CityState,
  GameEvent,
  GameState,
  PlayerState,
  SpaceshipState,
  SpaceshipView,
  TileState,
  UnitState,
} from "./state";
import { createEmptyVision } from "./visibility";
import { cityHasActiveBuilding, hasActiveWonder } from "./wonders";

// ============================================================================
// Space Race
// ============================================================================

export function createEmptySpaceship(): SpaceshipState {
  return {
    structurals: 0,
    propulsion: 0,
    fuel: 0,
    habitation: 0,
    lifeSupport: 0,
    solarPanel: 0,
    launched: false,
    launchTurn: null,
    arrivalTurn: null,
  };
}

export function buildSpaceshipView(ss: SpaceshipState): SpaceshipView {
  const evalRes = evaluateSpaceship(ss);
  return {
    structurals: ss.structurals,
    propulsion: ss.propulsion,
    fuel: ss.fuel,
    habitation: ss.habitation,
    lifeSupport: ss.lifeSupport,
    solarPanel: ss.solarPanel,
    launched: ss.launched,
    launchTurn: ss.launchTurn,
    arrivalTurn: ss.arrivalTurn,
    canLaunch: !ss.launched && evalRes.canLaunch,
    mass: evalRes.mass,
    travelTurns: evalRes.travelTurns,
    successPct: evalRes.successPct,
    population: evalRes.population,
  };
}

export function canAddSpaceshipPart(
  player: PlayerState,
  partKind: "structural" | "component" | "module",
): boolean {
  const ss = player.spaceship;
  if (ss.launched) return false;
  if (partKind === "structural") {
    return ss.structurals < SPACESHIP_LIMITS.structurals;
  }
  if (partKind === "component") {
    return ss.propulsion < SPACESHIP_LIMITS.propulsion || ss.fuel < SPACESHIP_LIMITS.fuel;
  }
  return (
    ss.habitation < SPACESHIP_LIMITS.habitation ||
    ss.lifeSupport < SPACESHIP_LIMITS.lifeSupport ||
    ss.solarPanel < SPACESHIP_LIMITS.solarPanel
  );
}

/**
 * Adds a completed Space Race part using Freeciv's auto-balanced placement:
 * - structural -> structurals
 * - component -> alternates propulsion & fuel (balancing lower count first)
 * - module -> balances habitation, lifeSupport, solarPanel (ensuring 1 solar per 2 others, min 1 each)
 */
export function addSpaceshipPart(
  player: PlayerState,
  partKind: "structural" | "component" | "module",
): "structural" | "propulsion" | "fuel" | "habitation" | "life_support" | "solar_panel" | null {
  const ss = player.spaceship;
  if (!canAddSpaceshipPart(player, partKind)) return null;

  if (partKind === "structural") {
    ss.structurals += 1;
    return "structural";
  }
  if (partKind === "component") {
    if (ss.propulsion <= ss.fuel && ss.propulsion < SPACESHIP_LIMITS.propulsion) {
      ss.propulsion += 1;
      return "propulsion";
    }
    ss.fuel += 1;
    return "fuel";
  }

  // Module auto-placement: guarantee at least 1 of each, then keep lifeSupport >= habitation and solarPanel >= ceil((hab+ls)/2)
  if (ss.habitation === 0) {
    ss.habitation += 1;
    return "habitation";
  }
  if (ss.lifeSupport < ss.habitation && ss.lifeSupport < SPACESHIP_LIMITS.lifeSupport) {
    ss.lifeSupport += 1;
    return "life_support";
  }
  if (
    ss.solarPanel * 2 < ss.habitation + ss.lifeSupport &&
    ss.solarPanel < SPACESHIP_LIMITS.solarPanel
  ) {
    ss.solarPanel += 1;
    return "solar_panel";
  }
  if (ss.habitation < SPACESHIP_LIMITS.habitation) {
    ss.habitation += 1;
    return "habitation";
  }
  if (ss.lifeSupport < SPACESHIP_LIMITS.lifeSupport) {
    ss.lifeSupport += 1;
    return "life_support";
  }
  if (ss.solarPanel < SPACESHIP_LIMITS.solarPanel) {
    ss.solarPanel += 1;
    return "solar_panel";
  }
  return null;
}

export function execLaunchSpaceship(
  state: GameState,
  playerId: number,
  events: GameEvent[],
): { ok: true } | { ok: false; reason: string } {
  const player = state.players.get(playerId);
  if (!player || !player.alive || player.isBarbarian) {
    return { ok: false, reason: "Player not found" };
  }
  if (state.config.victorySpaceRace === false) {
    return { ok: false, reason: "Space Race victory is disabled" };
  }
  if (player.spaceship.launched) {
    return { ok: false, reason: "Spaceship has already been launched" };
  }
  const evalRes = evaluateSpaceship(player.spaceship);
  if (!evalRes.canLaunch) {
    return { ok: false, reason: "Spaceship does not meet minimum launch requirements" };
  }
  player.spaceship.launched = true;
  player.spaceship.launchTurn = state.turn;
  player.spaceship.arrivalTurn = state.turn + evalRes.travelTurns;
  events.push({
    type: "spaceship_launched",
    playerId,
    launchTurn: state.turn,
    arrivalTurn: player.spaceship.arrivalTurn,
    successPct: evalRes.successPct,
  });
  return { ok: true };
}

export function destroyPlayerSpaceship(
  state: GameState,
  playerId: number,
  reason: "capital_lost" | "flight_failed",
  events: GameEvent[],
): void {
  const player = state.players.get(playerId);
  if (!player) return;
  const ss = player.spaceship;
  const hasAnyParts =
    ss.structurals + ss.propulsion + ss.fuel + ss.habitation + ss.lifeSupport + ss.solarPanel > 0;
  if (!hasAnyParts && !ss.launched) return;
  player.spaceship = createEmptySpaceship();
  events.push({ type: "spaceship_destroyed", playerId, reason });
}

// ============================================================================
// Pollution, Global Warming & Nuclear Winter
// ============================================================================

/**
 * Exact Freeciv 3.2 `civ2civ3` city pollution calculation:
 * - Production pollution: shieldOutput * max(0, 100 + prodPolluPct) / 100
 *   (Recycling Center -50%, Hydro/Nuclear -50% (-75% w/ Recycling), Solar/Hoover -75% (-100% w/ Recycling))
 * - Population pollution: starts at 0% (effect_pollu_pop = -100 cancels base 100%);
 *   +25% each for Factory, Mfg. Plant, Offshore Platform, Super Highways;
 *   -50% for Mass Transit; -25% for Eiffel Tower (player-wide).
 * - Net city pollution = max(0, prodPollu + popPollu + BASE_CITY_POLLUTION (-20)).
 */
export function computeCityPollution(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  shieldOutput: number,
): number {
  let prodPct = 100;
  const hasRecycling = city.buildings.has("recycling_center");
  const hasHooverHere = city.buildings.has("hoover_dam");
  const hasHooverEmpire = hasActiveWonder(state, owner.id, "hoover_dam");
  const hasSolar = city.buildings.has("solar_plant");
  const hasHydro = city.buildings.has("hydro_plant");
  const hasNuclear = city.buildings.has("nuclear_plant");

  if (hasHooverHere || hasSolar) {
    prodPct -= 75;
    if (hasRecycling) prodPct -= 25;
  } else if (hasHydro) {
    prodPct -= 50;
    if (hasRecycling) prodPct -= 25;
    if (hasHooverEmpire) prodPct -= 25;
  } else if (hasNuclear) {
    prodPct -= 50;
    if (hasRecycling) prodPct -= 25;
  } else if (hasRecycling) {
    prodPct -= 50;
  }
  const prodPollution = Math.floor((shieldOutput * Math.max(0, prodPct)) / 100);

  let popPct = 0;
  if (city.buildings.has("factory")) popPct += 25;
  if (city.buildings.has("mfg_plant")) popPct += 25;
  if (city.buildings.has("offshore_platform")) popPct += 25;
  if (city.buildings.has("super_highways")) popPct += 25;
  if (city.buildings.has("mass_transit")) popPct -= 50;
  if (hasActiveWonder(state, owner.id, "eiffel_tower")) popPct -= 25;
  const popPollution = Math.floor((city.size * Math.max(0, popPct)) / 100);

  return Math.max(0, prodPollution + popPollution + BASE_CITY_POLLUTION);
}

export function processCityPollution(
  state: GameState,
  city: CityState,
  pollution: number,
  events: GameEvent[],
): void {
  if (pollution <= 0) return;
  const chance = Math.min(100, pollution);
  if (state.rng.nextInt(1, 100) > chance) return;

  const ring = hexSpiral(city, 2, state.topology);
  const candidates: TileState[] = [];
  for (const h of ring) {
    const tile = state.tiles[hexToIndex(h, state.topology)]!;
    // civ2civ3: pollution can appear on land and coastal ocean, not deep_ocean/lake, and not already polluted
    if (tile.terrain === "deep_ocean" || tile.terrain === "lake") continue;
    if (tile.extras.has("pollution")) continue;
    candidates.push(tile);
  }
  if (candidates.length === 0) return;
  const chosen = candidates[state.rng.nextInt(0, candidates.length - 1)]!;
  chosen.extras.add("pollution");
  events.push({
    type: "tile_polluted",
    coord: { col: chosen.col, row: chosen.row },
    extra: "pollution",
  });
}

function isTileWet(state: GameState, tile: TileState): boolean {
  if (tile.extras.has("river") || tile.terrain === "ocean" || tile.terrain === "lake") return true;
  for (const n of hexNeighbors(tile, state.topology)) {
    const nt = state.tiles[hexToIndex(n, state.topology)]!;
    if (nt.terrain === "ocean" || nt.terrain === "lake" || nt.extras.has("river")) return true;
  }
  return false;
}

export function getClimateThreshold(state: GameState): number {
  let landTiles = 0;
  for (const t of state.tiles) {
    if (!TERRAINS[t.terrain].isWater) landTiles++;
  }
  return Math.max(8, Math.floor(landTiles * 0.08));
}

export function processClimateDegradation(state: GameState, events: GameEvent[]): void {
  if (state.config.globalWarming === false) return;

  let pollutionCount = 0;
  let falloutCount = 0;
  let landTiles = 0;
  for (const t of state.tiles) {
    if (!TERRAINS[t.terrain].isWater) landTiles++;
    if (t.extras.has("pollution")) pollutionCount++;
    if (t.extras.has("fallout")) falloutCount++;
  }

  const threshold = Math.max(8, Math.floor(landTiles * 0.08));

  // Global Warming driven by pollution
  if (pollutionCount > 0) {
    state.globalWarmingCounter += pollutionCount;
    if (state.globalWarmingCounter >= threshold) {
      state.globalWarmingCounter = Math.max(0, state.globalWarmingCounter - threshold);
      const batch = Math.max(1, Math.ceil(landTiles / 20));
      const changed = applyClimateWave(state, "warming", batch, events);
      state.globalWarmingEvents += 1;
      events.push({
        type: "global_warming",
        changedTiles: changed,
        eventCount: state.globalWarmingEvents,
      });
    }
  } else if (state.globalWarmingCounter > 0) {
    state.globalWarmingCounter = Math.max(0, state.globalWarmingCounter - 1);
  }

  // Nuclear Winter driven by fallout
  if (falloutCount > 0) {
    state.nuclearWinterCounter += falloutCount;
    if (state.nuclearWinterCounter >= threshold) {
      state.nuclearWinterCounter = Math.max(0, state.nuclearWinterCounter - threshold);
      const batch = Math.max(1, Math.ceil(landTiles / 20));
      const changed = applyClimateWave(state, "cooling", batch, events);
      state.nuclearWinterEvents += 1;
      events.push({
        type: "nuclear_winter",
        changedTiles: changed,
        eventCount: state.nuclearWinterEvents,
      });
    }
  } else if (state.nuclearWinterCounter > 0) {
    state.nuclearWinterCounter = Math.max(0, state.nuclearWinterCounter - 1);
  }
}

function applyClimateWave(
  state: GameState,
  mode: "warming" | "cooling",
  maxChanges: number,
  events: GameEvent[],
): number {
  const candidates: Array<{ tile: TileState; nextTerrain: TileState["terrain"] }> = [];
  for (const tile of state.tiles) {
    const spec = CLIMATE_TRANSFORMS[tile.terrain];
    const wet = isTileWet(state, tile);
    const nextTerrain =
      mode === "warming"
        ? wet
          ? spec.warmerWetter
          : spec.warmerDrier
        : wet
          ? spec.coolerWetter
          : spec.coolerDrier;
    if (nextTerrain && nextTerrain !== tile.terrain) {
      // Do not turn a city tile into water/glacier
      if (TERRAINS[nextTerrain].isWater && findCityAt(state, tile)) continue;
      candidates.push({ tile, nextTerrain });
    }
  }
  if (candidates.length === 0) return 0;

  let changed = 0;
  const targetCount = Math.min(maxChanges, candidates.length);
  for (let i = 0; i < targetCount; i++) {
    const pickIdx = state.rng.nextInt(0, candidates.length - 1);
    const pick = candidates.splice(pickIdx, 1)[0]!;
    pick.tile.terrain = pick.nextTerrain;
    // Clear incompatible improvements if turned into water/glacier/desert/swamp
    if (TERRAINS[pick.nextTerrain].isWater) {
      pick.tile.extras.delete("road");
      pick.tile.extras.delete("railroad");
      pick.tile.extras.delete("maglev");
      pick.tile.extras.delete("irrigation");
      pick.tile.extras.delete("farmland");
      pick.tile.extras.delete("mine");
    }
    events.push({
      type: "terrain_transformed",
      coord: { col: pick.tile.col, row: pick.tile.row },
      newTerrain: pick.nextTerrain,
    });
    changed++;
  }
  return changed;
}

// ============================================================================
// City Disasters & Plague
// ============================================================================

/**
 * Returns plague risk in tenths of a percent (0..1000) for `city`.
 * Per civ2civ3: cities with size > 4 risk plague, increased by pollution & trade routes,
 * reduced by Aqueduct (+30%), Sewer System (+30%), Medicine (+30%), Cure for Cancer (+10%).
 */
export function computeCityPlagueRiskPct(
  state: GameState,
  city: CityState,
  owner: PlayerState,
): number {
  if (city.size < PLAGUE_MIN_CITY_SIZE) return 0;

  let pollutedCount = 0;
  for (const h of hexSpiral(city, 2, state.topology)) {
    const t = state.tiles[hexToIndex(h, state.topology)]!;
    if (t.extras.has("pollution") || t.extras.has("fallout")) pollutedCount++;
  }

  // Base illness in permille: grows with size above 4, +pollution, +trade routes
  const baseIllness = (city.size - 4) * 12 + pollutedCount * (PLAGUE_POLLUTION_FACTOR / 5) + city.tradeRoutes.length * (PLAGUE_TRADE_INFECTION_PCT / 10);

  let healthPct = 0;
  if (
    city.buildings.has("aqueduct") ||
    city.buildings.has("aqueduct_river") ||
    city.buildings.has("aqueduct_lake")
  ) {
    healthPct += 30;
  }
  if (city.buildings.has("sewer_system")) healthPct += 30;
  if (owner.knownTechs.has("medicine")) healthPct += MEDICINE_HEALTH_PCT;
  if (hasActiveWonder(state, owner.id, "cure_for_cancer")) healthPct += 10;

  const effective = Math.floor((baseIllness * Math.max(0, 100 - healthPct)) / 100);
  return Math.max(0, Math.min(1000, effective));
}

export function processCityDisastersAndPlague(
  state: GameState,
  city: CityState,
  owner: PlayerState,
  events: GameEvent[],
): void {
  if (state.config.disasters === false) return;
  const freq = state.config.disasterFrequency ?? DISASTER_BASE_FREQUENCY;
  if (freq <= 0) return;

  const centerTile = state.tiles[hexToIndex(city, state.topology)]!;
  const coord: HexCoord = { col: city.col, row: city.row };

  // 1. Plague check (in permille, scaled by disasterFrequency / 10)
  const plagueRisk = computeCityPlagueRiskPct(state, city, owner);
  if (plagueRisk > 0) {
    const scaledPlague = Math.min(1000, Math.floor((plagueRisk * freq) / DISASTER_BASE_FREQUENCY));
    if (state.rng.nextInt(1, 1000) <= scaledPlague) {
      if (city.size > 1) {
        city.size -= 1;
        while (city.workedTileIndices.length > city.size) city.workedTileIndices.pop();
      }
      events.push({
        type: "city_disaster",
        cityId: city.id,
        ownerId: owner.id,
        coord,
        kind: "plague",
        detail: `Plague struck ${city.name}! Population reduced to ${city.size}.`,
      });
    }
  }

  // 2. The 5 named civ2civ3 city disasters
  // Freeciv formula: prob = (disaster.frequency * game.disasters) / 1_000_000;
  // each disaster has frequency = 10 -> (10 * freq) / 1_000_000
  const rollDisaster = (): boolean => state.rng.nextInt(1, 1_000_000) <= 10 * freq;

  // Earthquake: city on Hills -> EmptyProdStock
  if (centerTile.terrain === "hills" && rollDisaster()) {
    city.shieldStock = 0;
    events.push({
      type: "city_disaster",
      cityId: city.id,
      ownerId: owner.id,
      coord,
      kind: "earthquake",
      detail: `Earthquake in ${city.name} destroyed production stock!`,
    });
  }

  // Flood: River adjacent -> EmptyFoodStock
  const adjRiver =
    centerTile.extras.has("river") ||
    hexNeighbors(city, state.topology).some((n) => state.tiles[hexToIndex(n, state.topology)]!.extras.has("river"));
  if (adjRiver && rollDisaster()) {
    city.foodStock = 0;
    events.push({
      type: "city_disaster",
      cityId: city.id,
      ownerId: owner.id,
      coord,
      kind: "flood",
      detail: `Flood in ${city.name} emptied food stock!`,
    });
  }

  // Fire: size >= 9 -> DestroyBuilding (random non-wonder improvement)
  if (city.size >= 9 && rollDisaster()) {
    const destroyable = [...city.buildings]
      .filter((bId) => {
        const bDef = BUILDINGS[bId];
        return bDef.genus === "improvement";
      })
      .sort();
    if (destroyable.length > 0) {
      const lost = destroyable[state.rng.nextInt(0, destroyable.length - 1)]!;
      city.buildings.delete(lost);
      events.push({
        type: "city_disaster",
        cityId: city.id,
        ownerId: owner.id,
        coord,
        kind: "fire",
        detail: `Fire in ${city.name} destroyed ${BUILDINGS[lost].name}!`,
      });
    }
  }

  // Industrial Accident: Mfg. Plant -> ReducePopulation + Pollution
  if (city.buildings.has("mfg_plant") && rollDisaster()) {
    if (city.size > 1) {
      city.size -= 1;
      while (city.workedTileIndices.length > city.size) city.workedTileIndices.pop();
    }
    const ring = hexNeighbors(city, state.topology);
    const valid = ring
      .map((h) => state.tiles[hexToIndex(h, state.topology)]!)
      .filter((t) => t.terrain !== "deep_ocean" && t.terrain !== "lake");
    if (valid.length > 0) {
      const target = valid[state.rng.nextInt(0, valid.length - 1)]!;
      target.extras.add("pollution");
      events.push({ type: "tile_polluted", coord: { col: target.col, row: target.row }, extra: "pollution" });
    }
    events.push({
      type: "city_disaster",
      cityId: city.id,
      ownerId: owner.id,
      coord,
      kind: "industrial_accident",
      detail: `Industrial accident in ${city.name} reduced population and polluted nearby land!`,
    });
  }

  // Nuclear Accident: Nuclear Plant -> ReducePopulation + Fallout
  if (city.buildings.has("nuclear_plant") && rollDisaster()) {
    if (city.size > 1) {
      city.size -= 1;
      while (city.workedTileIndices.length > city.size) city.workedTileIndices.pop();
    }
    const ring = hexNeighbors(city, state.topology);
    const valid = ring
      .map((h) => state.tiles[hexToIndex(h, state.topology)]!)
      .filter((t) => !TERRAINS[t.terrain].isWater);
    if (valid.length > 0) {
      const target = valid[state.rng.nextInt(0, valid.length - 1)]!;
      target.extras.add("fallout");
      events.push({ type: "tile_polluted", coord: { col: target.col, row: target.row }, extra: "fallout" });
    }
    events.push({
      type: "city_disaster",
      cityId: city.id,
      ownerId: owner.id,
      coord,
      kind: "nuclear_accident",
      detail: `Nuclear meltdown in ${city.name} reduced population and caused fallout!`,
    });
  }
}

// ============================================================================
// Barbarians (Engine-Owned NPC Faction: playerId = 0)
// ============================================================================

export function ensureBarbarianPlayer(state: GameState): PlayerState {
  let barb = state.players.get(BARBARIAN_PLAYER_ID);
  if (!barb) {
    barb = {
      id: BARBARIAN_PLAYER_ID,
      name: "Barbarians",
      alive: true,
      isBot: true,
      isBarbarian: true,
      gold: 0,
      culture: 0,
      government: "despotism",
      anarchyTurnsLeft: 0,
      targetGovernment: null,
      taxRate: 100,
      luxuryRate: 0,
      scienceRate: 0,
      knownTechs: new Set(),
      currentResearch: null,
      researchGoal: null,
      researchBulbs: 0,
      turnReady: true,
      cityNameCounter: 1,
      embassies: new Set(),
      sharedVisionTo: new Set(),
      spaceship: createEmptySpaceship(),
      vision: createEmptyVision(state.tiles.length),
    };
    state.players.set(BARBARIAN_PLAYER_ID, barb);
  }
  // Always at war with every normal player
  for (const pid of state.playerOrder) {
    if (pid === BARBARIAN_PLAYER_ID) continue;
    setDiplomaticRelation(state, BARBARIAN_PLAYER_ID, pid, "war", 0);
  }
  return barb;
}

function chooseBarbarianUnitType(state: GameState): UnitTypeId {
  // Scale barbarian strength with the most advanced normal player's techs
  const allTechs = new Set<string>();
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || !p.alive || p.isBarbarian) continue;
    for (const t of p.knownTechs) allTechs.add(t);
  }
  if (allTechs.has("conscription")) return "riflemen";
  if (allTechs.has("gunpowder")) return "musketeers";
  if (allTechs.has("chivalry")) return "knights";
  if (allTechs.has("iron_working")) return "legion";
  if (allTechs.has("horseback_riding")) return "horsemen";
  return "warriors";
}

function createBarbarianUnit(state: GameState, type: UnitTypeId, coord: HexCoord): UnitState {
  const def = UNIT_TYPES[type];
  const unit: UnitState = {
    id: state.nextUnitId++,
    type,
    ownerId: BARBARIAN_PLAYER_ID,
    col: coord.col,
    row: coord.row,
    hp: def.hitpoints,
    movesLeft: def.moveRate * SINGLE_MOVE,
    veteranLevel: 0,
    fortified: false,
    actedThisTurn: false,
    homeCityId: null,
    workerTask: null,
    fuelLeft: def.fuel,
    transportId: null,
    cargoIds: [],
    paradroppedThisTurn: false,
    standingOrder: null,
  };
  state.units.set(unit.id, unit);
  return unit;
}

export function spawnBarbariansAt(
  state: GameState,
  coord: HexCoord,
  count: number,
  includeLeader: boolean,
  events: GameEvent[],
  isSea = false,
): UnitState[] {
  if (state.config.barbarians === false) return [];
  ensureBarbarianPlayer(state);

  const spawned: UnitState[] = [];
  const unitType = chooseBarbarianUnitType(state);
  const landSpots: HexCoord[] = [];
  const centerTile = state.tiles[hexToIndex(coord, state.topology)]!;
  if (!TERRAINS[centerTile.terrain].isWater && !findCityAt(state, coord)) {
    const hasForeign = [...state.units.values()].some(
      (u) => u.col === coord.col && u.row === coord.row && u.ownerId !== BARBARIAN_PLAYER_ID,
    );
    if (!hasForeign) landSpots.push(coord);
  }
  for (const n of hexNeighbors(coord, state.topology)) {
    const nt = state.tiles[hexToIndex(n, state.topology)]!;
    if (TERRAINS[nt.terrain].isWater || findCityAt(state, n)) continue;
    const hasForeign = [...state.units.values()].some(
      (u) => u.col === n.col && u.row === n.row && u.ownerId !== BARBARIAN_PLAYER_ID,
    );
    if (!hasForeign) landSpots.push(n);
  }
  if (landSpots.length === 0) return [];

  for (let i = 0; i < count; i++) {
    const spot = landSpots[i % landSpots.length]!;
    spawned.push(createBarbarianUnit(state, unitType, spot));
  }
  if (includeLeader) {
    spawned.push(createBarbarianUnit(state, "barbarian_leader", landSpots[0]!));
  }
  events.push({
    type: "barbarian_uprising",
    coord: landSpots[0]!,
    count: spawned.length,
    isSea,
  });
  return spawned;
}

/**
 * Deterministic Phase 6b Barbarian AI:
 * - Moves and attacks nearest normal unit or city within 8 hexes.
 * - Periodically spawns land uprisings on unowned/unoccupied land tiles after turn 15.
 */
export function processBarbarianTurn(state: GameState, events: GameEvent[]): void {
  if (state.config.barbarians === false) return;
  const barb = state.players.get(BARBARIAN_PLAYER_ID);
  if (!barb) return;

  // Periodic uprising chance after turn 15 (roughly every ~25 turns, capped at 12 active barbarians)
  const existingBarbs = [...state.units.values()]
    .filter((u) => u.ownerId === BARBARIAN_PLAYER_ID)
    .sort((a, b) => a.id - b.id);

  if (state.turn >= 15 && existingBarbs.length < 12 && state.rng.nextInt(1, 25) === 1) {
    const candidates: TileState[] = [];
    for (const t of state.tiles) {
      if (TERRAINS[t.terrain].isWater || t.terrain === "glacier" || t.terrain === "mountains") continue;
      if (t.ownerId !== null) continue;
      if (findCityAt(state, t)) continue;
      // Not directly adjacent to any normal unit
      let tooClose = false;
      for (const u of state.units.values()) {
        if (u.ownerId !== BARBARIAN_PLAYER_ID && hexDistance(t, u, state.topology) <= 2) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) candidates.push(t);
    }
    if (candidates.length > 0) {
      const spot = candidates[state.rng.nextInt(0, candidates.length - 1)]!;
      const count = state.rng.nextInt(2, 3);
      spawnBarbariansAt(state, { col: spot.col, row: spot.row }, count, true, events, false);
    }
  }

  // Move/attack with all barbarian units
  const barbUnits = [...state.units.values()]
    .filter((u) => u.ownerId === BARBARIAN_PLAYER_ID)
    .sort((a, b) => a.id - b.id);

  for (const unit of barbUnits) {
    if (!state.units.has(unit.id)) continue;
    const uDef = UNIT_TYPES[unit.type];
    unit.movesLeft = uDef.moveRate * SINGLE_MOVE;

    // Barbarian Leader stays put / does not attack
    if (uDef.attack === 0) continue;

    // Find nearest normal city or unit within range 8
    let bestTarget: HexCoord | null = null;
    let bestDist = 9;
    for (const c of state.cities.values()) {
      if (c.ownerId === BARBARIAN_PLAYER_ID) continue;
      const d = hexDistance(unit, c, state.topology);
      if (d < bestDist) {
        bestDist = d;
        bestTarget = { col: c.col, row: c.row };
      }
    }
    for (const other of state.units.values()) {
      if (other.ownerId === BARBARIAN_PLAYER_ID) continue;
      const d = hexDistance(unit, other, state.topology);
      if (d < bestDist) {
        bestDist = d;
        bestTarget = { col: other.col, row: other.row };
      }
    }

    const neighbors = hexNeighbors(unit, state.topology);
    if (bestTarget && bestDist === 1) {
      // Attack adjacent enemy unit or capture undefended city
      const defenders = [...state.units.values()].filter(
        (u) => u.col === bestTarget!.col && u.row === bestTarget!.row && u.ownerId !== BARBARIAN_PLAYER_ID,
      );
      if (defenders.length > 0) {
        const defender = selectBestDefender(state, bestTarget, BARBARIAN_PLAYER_ID, unit);
        if (defender) {
          const res = resolveCombat(state, unit, defender);
          events.push({
            type: "combat_resolved",
            attackerId: unit.id,
            defenderId: defender.id,
            attackerWon: res.attackerWon,
            attackerHpLeft: res.attackerHpLeft,
            defenderHpLeft: res.defenderHpLeft,
            coord: bestTarget,
          });
          if (!res.attackerWon) {
            state.units.delete(unit.id);
          } else {
            state.units.delete(defender.id);
            const stillDefended = [...state.units.values()].some(
              (u) => u.col === bestTarget!.col && u.row === bestTarget!.row && u.ownerId !== BARBARIAN_PLAYER_ID,
            );
            if (!stillDefended) {
              unit.col = bestTarget.col;
              unit.row = bestTarget.row;
              const city = findCityAt(state, bestTarget);
              if (city && city.ownerId !== BARBARIAN_PLAYER_ID) {
                const oldOwner = city.ownerId;
                const hadPalace = city.buildings.has("palace");
                city.ownerId = BARBARIAN_PLAYER_ID;
                city.buildings.delete("palace");
                if (hadPalace) destroyPlayerSpaceship(state, oldOwner, "capital_lost", events);
                events.push({
                  type: "city_captured",
                  cityId: city.id,
                  oldOwnerId: oldOwner,
                  newOwnerId: BARBARIAN_PLAYER_ID,
                });
              }
            }
          }
        }
        continue;
      }
      // Undefended city capture
      const targetTile = state.tiles[hexToIndex(bestTarget, state.topology)]!;
      if (!TERRAINS[targetTile.terrain].isWater) {
        const from = { col: unit.col, row: unit.row };
        unit.col = bestTarget.col;
        unit.row = bestTarget.row;
        events.push({ type: "unit_moved", unitId: unit.id, from, to: bestTarget });
        const city = findCityAt(state, bestTarget);
        if (city && city.ownerId !== BARBARIAN_PLAYER_ID) {
          const oldOwner = city.ownerId;
          const hadPalace = city.buildings.has("palace");
          city.ownerId = BARBARIAN_PLAYER_ID;
          city.buildings.delete("palace");
          if (hadPalace) destroyPlayerSpaceship(state, oldOwner, "capital_lost", events);
          events.push({
            type: "city_captured",
            cityId: city.id,
            oldOwnerId: oldOwner,
            newOwnerId: BARBARIAN_PLAYER_ID,
          });
        }
        continue;
      }
    }

    // Step toward bestTarget (or wander randomly on land)
    const validSteps = neighbors.filter((n) => {
      const nt = state.tiles[hexToIndex(n, state.topology)]!;
      if (TERRAINS[nt.terrain].isWater) return false;
      return ![...state.units.values()].some(
        (u) => u.col === n.col && u.row === n.row && u.ownerId !== BARBARIAN_PLAYER_ID,
      );
    });
    if (validSteps.length === 0) continue;

    let step: HexCoord;
    if (bestTarget) {
      validSteps.sort(
        (a, b) =>
          hexDistance(a, bestTarget!, state.topology) - hexDistance(b, bestTarget!, state.topology) ||
          a.col - b.col ||
          a.row - b.row,
      );
      step = validSteps[0]!;
    } else {
      step = validSteps[state.rng.nextInt(0, validSteps.length - 1)]!;
    }

    const from = { col: unit.col, row: unit.row };
    unit.col = step.col;
    unit.row = step.row;
    unit.movesLeft = 0;
    events.push({ type: "unit_moved", unitId: unit.id, from, to: step });
  }
}

// ============================================================================
// Goody Huts (Freeciv 3.2 default.lua exact 14-slot table)
// ============================================================================

export function seedGoodyHuts(state: GameState, startPositions: readonly HexCoord[]): void {
  if (state.config.goodyHuts === false) return;

  const eligible: TileState[] = [];
  for (const t of state.tiles) {
    if (
      TERRAINS[t.terrain].isWater ||
      t.terrain === "glacier" ||
      t.terrain === "mountains"
    ) {
      continue;
    }
    if (startPositions.some((s) => hexDistance(s, t, state.topology) < 3)) continue;
    eligible.push(t);
  }
  // Place ~1 hut per 35 eligible land tiles, minimum spacing 3 hexes
  const targetHuts = Math.max(2, Math.floor(eligible.length / 35));
  const placed: HexCoord[] = [];
  let attempts = 0;
  while (placed.length < targetHuts && eligible.length > 0 && attempts++ < eligible.length * 2) {
    const idx = state.rng.nextInt(0, eligible.length - 1);
    const tile = eligible.splice(idx, 1)[0]!;
    if (placed.some((p) => hexDistance(p, tile, state.topology) < 3)) continue;
    tile.extras.add("hut");
    placed.push({ col: tile.col, row: tile.row });
  }
}

function revealRadiusFromHut(state: GameState, player: PlayerState, center: HexCoord, radius: number): void {
  const ring = hexSpiral(center, radius, state.topology);
  for (const h of ring) {
    const idx = hexToIndex(h, state.topology);
    if (player.vision.levels[idx] === 0) {
      player.vision.levels[idx] = 1; // VIS_FOGGED
    }
    const tile = state.tiles[idx]!;
    const city = findCityAt(state, h);
    player.vision.memory.set(idx, {
      terrain: tile.terrain,
      resource: tile.resource,
      extras: [...tile.extras],
      ownerId: tile.ownerId,
      citySummary: city
        ? { id: city.id, name: city.name, ownerId: city.ownerId, size: city.size }
        : null,
    });
  }
}

/**
 * Resolves entering a Goody Hut tile using Freeciv 3.2 `default.lua`'s 14-slot roll (0..13):
 * - Air units frighten the tribe (hut vanishes).
 * - Land units roll 0..13:
 *   0: 25g | 1..3: 50g | 4: 100g | 5..7: cheapest available tech (fallback 25g)
 *   8..9: mercenary unit | 10: barbarians (unless disabled or near a city)
 *   11: friendly city or settlers (fallback 25g) | 12..13: reveal map radius 5
 */
export function resolveGoodyHutEntry(
  state: GameState,
  unit: UnitState,
  events: GameEvent[],
): void {
  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  if (!tile.extras.has("hut")) return;
  const owner = state.players.get(unit.ownerId);
  if (!owner || owner.isBarbarian) return;

  tile.extras.delete("hut");
  const coord: HexCoord = { col: unit.col, row: unit.row };
  const uDef = UNIT_TYPES[unit.type];

  if (isAirClass(uDef.unitClass)) {
    events.push({
      type: "hut_entered",
      playerId: owner.id,
      coord,
      outcome: "frightened",
      detail: "Overflight frightened the minor tribe; they scattered.",
    });
    return;
  }

  if (!isLandClass(uDef.unitClass)) return;

  const giveGold = (amount: number) => {
    owner.gold += amount;
    events.push({
      type: "hut_entered",
      playerId: owner.id,
      coord,
      outcome: "gold",
      detail: `Found ${amount} gold in the village!`,
    });
  };

  const roll = state.rng.nextInt(0, 13);
  if (roll === 0) {
    giveGold(25);
    return;
  }
  if (roll >= 1 && roll <= 3) {
    giveGold(50);
    return;
  }
  if (roll === 4) {
    giveGold(100);
    return;
  }
  if (roll >= 5 && roll <= 7) {
    const avail = getAvailableTechs(owner.knownTechs);
    if (avail.length > 0) {
      // civ2civ3 free_tech_method = "Cheapest"
      avail.sort(
        (a, b) =>
          getTechBulbCost(a, owner.knownTechs.size) - getTechBulbCost(b, owner.knownTechs.size) ||
          a.localeCompare(b),
      );
      const tech = avail[0]!;
      owner.knownTechs.add(tech);
      if (owner.currentResearch === tech) {
        owner.currentResearch = null;
        owner.researchBulbs = 0;
      }
      events.push({ type: "tech_researched", playerId: owner.id, techId: tech });
      events.push({
        type: "hut_entered",
        playerId: owner.id,
        coord,
        outcome: "tech",
        detail: `Discovered ${tech} in ancient scrolls!`,
      });
    } else {
      giveGold(25);
    }
    return;
  }
  if (roll === 8 || roll === 9) {
    const mercType: UnitTypeId = owner.knownTechs.has("horseback_riding")
      ? "horsemen"
      : owner.knownTechs.has("iron_working")
        ? "legion"
        : "warriors";
    const mDef = UNIT_TYPES[mercType];
    const merc: UnitState = {
      id: state.nextUnitId++,
      type: mercType,
      ownerId: owner.id,
      col: coord.col,
      row: coord.row,
      hp: mDef.hitpoints,
      movesLeft: mDef.moveRate * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: unit.homeCityId,
      workerTask: null,
      fuelLeft: mDef.fuel,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      standingOrder: null,
    };
    state.units.set(merc.id, merc);
    events.push({
      type: "hut_entered",
      playerId: owner.id,
      coord,
      outcome: "mercenary",
      detail: `Friendly ${mDef.name} mercenaries joined your cause!`,
    });
    return;
  }
  if (roll === 10) {
    const nearCity = [...state.cities.values()].some(
      (c) => hexDistance(c, coord, state.topology) <= 2,
    );
    if (state.config.barbarians === false || nearCity) {
      events.push({
        type: "hut_entered",
        playerId: owner.id,
        coord,
        outcome: "abandoned",
        detail: "An abandoned village was found.",
      });
      return;
    }
    const spawned = spawnBarbariansAt(state, coord, 2, true, events, false);
    events.push({
      type: "hut_entered",
      playerId: owner.id,
      coord,
      outcome: spawned.length > 0 ? "barbarians" : "abandoned",
      detail:
        spawned.length > 0
          ? `Unleashed ${spawned.length} barbarians from the village!`
          : "An abandoned village was found.",
    });
    return;
  }
  if (roll === 11) {
    // Try founding a friendly city if terrain permits and no city within 2 hexes
    const canFoundHere =
      TERRAINS[tile.terrain].canFoundCity &&
      ![...state.cities.values()].some((c) => hexDistance(c, coord, state.topology) <= 2);
    if (canFoundHere) {
      const cityId = state.nextCityId++;
      const name = `${owner.name} ${owner.cityNameCounter++}`;
      const hasPalace = [...state.cities.values()].some(
        (c) => c.ownerId === owner.id && c.buildings.has("palace"),
      );
      const buildings = new Set<BuildingId>();
      if (!hasPalace) buildings.add("palace");
      state.cities.set(cityId, {
        id: cityId,
        name,
        ownerId: owner.id,
        col: coord.col,
        row: coord.row,
        size: 1,
        foodStock: 0,
        shieldStock: 0,
        production: { kind: "unit", id: "warriors" },
        buildQueue: [],
        buildings,
        workedTileIndices: [],
        specialists: { entertainer: 0, taxman: 0, scientist: 0 },
        manualWorkers: false,
        culture: 0,
        celebrating: false,
        inDisorder: false,
        disorderTurns: 0,
        tradeRoutes: [],
      });
      events.push({ type: "city_founded", cityId, ownerId: owner.id, name, coord });
      events.push({
        type: "hut_entered",
        playerId: owner.id,
        coord,
        outcome: "city",
        detail: `A friendly tribe founded ${name}!`,
      });
      return;
    }
    // Otherwise grant friendly Settlers (nomads)
    const sDef = UNIT_TYPES.settlers;
    const nomad: UnitState = {
      id: state.nextUnitId++,
      type: "settlers",
      ownerId: owner.id,
      col: coord.col,
      row: coord.row,
      hp: sDef.hitpoints,
      movesLeft: sDef.moveRate * SINGLE_MOVE,
      veteranLevel: 0,
      fortified: false,
      actedThisTurn: false,
      homeCityId: null,
      workerTask: null,
      fuelLeft: 0,
      transportId: null,
      cargoIds: [],
      paradroppedThisTurn: false,
      standingOrder: null,
    };
    state.units.set(nomad.id, nomad);
    events.push({
      type: "hut_entered",
      playerId: owner.id,
      coord,
      outcome: "settlers",
      detail: "Friendly nomads (Settlers) joined your empire!",
    });
    return;
  }

  // 12..13: Reveal map around hut
  revealRadiusFromHut(state, owner, coord, 5);
  events.push({
    type: "hut_entered",
    playerId: owner.id,
    coord,
    outcome: "map",
    detail: "Found an ancient map revealing the surrounding terrain!",
  });
}

// ============================================================================
// Scoring & All 5 Victory Conditions
// ============================================================================

export function computePlayerScore(state: GameState, playerId: number): number {
  const player = state.players.get(playerId);
  if (!player || player.isBarbarian) return 0;

  let cityCount = 0;
  let totalPop = 0;
  for (const c of state.cities.values()) {
    if (c.ownerId === playerId) {
      cityCount++;
      totalPop += c.size;
    }
  }
  let wonderCount = 0;
  for (const info of state.builtWonders.values()) {
    if (info.ownerId === playerId) wonderCount++;
  }
  const ss = player.spaceship;
  const ssParts =
    ss.structurals + ss.propulsion + ss.fuel + ss.habitation + ss.lifeSupport + ss.solarPanel;

  return (
    totalPop * 10 +
    cityCount * 10 +
    player.knownTechs.size * 5 +
    wonderCount * 25 +
    Math.floor(player.culture / 100) +
    ssParts * 5 +
    (ss.launched ? 50 : 0)
  );
}

/**
 * Checks player elimination and evaluates all 5 Milestone 5 victory conditions:
 * 1. Space Race (first launched spaceship reaching arrivalTurn & passing success check)
 * 2. Conquest (<= 1 alive normal player remaining)
 * 3. Allied Victory (>= 2 alive normal players and all pairs are mutually allied)
 * 4. Culture Victory (>= 20,000 culture and >= 2x second-best alive normal player)
 * 5. Turn-Limit Score Victory (turn > maxTurns)
 */
export function evaluateVictoryConditions(state: GameState, events: GameEvent[]): void {
  if (state.gameOver) return;

  // 1. Update elimination status for normal players only (never eliminate/count Barbarians)
  const aliveNormal: number[] = [];
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || p.isBarbarian || !p.alive) continue;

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
      p.turnReady = true;
      destroyPlayerSpaceship(state, pid, "capital_lost", events);
      events.push({ type: "player_eliminated", playerId: pid });
    } else {
      aliveNormal.push(pid);
    }
  }

  const finishGame = (winnerIds: number[], victoryType: NonNullable<GameState["victoryType"]>) => {
    state.gameOver = true;
    state.winnerIds = winnerIds;
    state.winnerId = winnerIds[0] ?? null;
    state.victoryType = victoryType;
    events.push({
      type: "game_over",
      winnerId: state.winnerId,
      winnerIds,
      victoryType,
    });
  };

  // 2. Space Race arrival check
  if (state.config.victorySpaceRace !== false) {
    const arrivals: Array<{ pid: number; launchTurn: number; population: number }> = [];
    for (const pid of aliveNormal) {
      const p = state.players.get(pid)!;
      const ss = p.spaceship;
      if (ss.launched && ss.arrivalTurn !== null && state.turn >= ss.arrivalTurn) {
        const evalRes = evaluateSpaceship(ss);
        const succeeded = evalRes.successPct >= 100 || state.rng.nextInt(1, 100) <= evalRes.successPct;
        if (succeeded) {
          arrivals.push({ pid, launchTurn: ss.launchTurn ?? state.turn, population: evalRes.population });
        } else {
          destroyPlayerSpaceship(state, pid, "flight_failed", events);
        }
      }
    }
    if (arrivals.length > 0) {
      arrivals.sort(
        (a, b) => a.launchTurn - b.launchTurn || b.population - a.population || a.pid - b.pid,
      );
      finishGame([arrivals[0]!.pid], "space_race");
      return;
    }
  }

  // 3. Conquest victory
  if (state.config.victoryConquest !== false && aliveNormal.length <= 1 && state.playerOrder.length > 1) {
    finishGame(aliveNormal.length === 1 ? [aliveNormal[0]!] : [], "conquest");
    return;
  }

  // 4. Allied victory (all remaining alive normal players are mutually allied)
  if (state.config.victoryAllied !== false && aliveNormal.length >= 2) {
    let allAllied = true;
    for (let i = 0; i < aliveNormal.length && allAllied; i++) {
      for (let j = i + 1; j < aliveNormal.length; j++) {
        const rel = getDiplomaticRelation(state, aliveNormal[i]!, aliveNormal[j]!);
        if (rel.state !== "alliance") {
          allAllied = false;
          break;
        }
      }
    }
    if (allAllied) {
      finishGame([...aliveNormal], "allied");
      return;
    }
  }

  // 5. Culture victory (>= 20,000 culture and >= 2x second-best alive normal player)
  if (state.config.victoryCulture !== false && aliveNormal.length >= 1) {
    const byCulture = aliveNormal
      .map((pid) => ({ pid, culture: state.players.get(pid)!.culture }))
      .sort((a, b) => b.culture - a.culture || a.pid - b.pid);
    const top = byCulture[0]!;
    const secondCulture = byCulture[1]?.culture ?? 0;
    const requiredForLead = Math.ceil((secondCulture * (100 + CULTURE_VICTORY_LEAD_PCT)) / 100);
    if (top.culture >= CULTURE_VICTORY_MIN_POINTS && top.culture >= requiredForLead) {
      finishGame([top.pid], "culture");
      return;
    }
  }

  // 6. Turn-limit Score victory
  if (state.config.victoryScore !== false && state.turn > state.config.maxTurns) {
    const scored = aliveNormal
      .map((pid) => ({ pid, score: computePlayerScore(state, pid) }))
      .sort((a, b) => b.score - a.score || a.pid - b.pid);
    if (scored.length === 0) {
      finishGame([], "score");
    } else {
      const topScore = scored[0]!.score;
      const winners = scored.filter((s) => s.score === topScore).map((s) => s.pid);
      finishGame(winners, "score");
    }
  }
}
