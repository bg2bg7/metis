import {
  ANIMAL_SPAWN_END_TURN,
  ANIMAL_SPAWN_START_TURN,
  BARBARIAN_CAMP_MIN_CITY_DIST,
  BARBARIAN_CAMP_MIN_SPACING,
  BARBARIAN_CAMP_START_TURN,
  BARBARIAN_PLAYER_ID,
  BASE_CITY_POLLUTION,
  BUILDINGS,
  CLIMATE_TRANSFORMS,
  CULTURE_VICTORY_LEAD_PCT,
  CULTURE_VICTORY_MIN_POINTS,
  DISASTER_BASE_FREQUENCY,
  evaluateSpaceship,
  getBarbarianCampBounty,
  getBarbarianDifficultyTuning,
  hexDistance,
  hexNeighbors,
  hexSpiral,
  hexToIndex,
  isLandClass,
  MEDICINE_HEALTH_PCT,
  PLAGUE_MIN_CITY_SIZE,
  PLAGUE_POLLUTION_FACTOR,
  PLAGUE_TRADE_INFECTION_PCT,
  resolveDifficultyId,
  SINGLE_MOVE,
  SPACESHIP_LIMITS,
  TERRAINS,
  UNIT_TYPES,
  type BuildingId,
  type HexCoord,
  type TerrainId,
  type TileExtraId,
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

function collectWorldKnownTechs(state: GameState): { allTechs: Set<string>; maxKnownCount: number } {
  const allTechs = new Set<string>();
  let maxKnownCount = 0;
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || !p.alive || p.isBarbarian) continue;
    if (p.knownTechs.size > maxKnownCount) maxKnownCount = p.knownTechs.size;
    for (const t of p.knownTechs) allTechs.add(t);
  }
  return { allTechs, maxKnownCount };
}

function chooseBarbarianUnitType(state: GameState): UnitTypeId {
  const { allTechs } = collectWorldKnownTechs(state);
  if (allTechs.has("conscription")) return "riflemen";
  if (allTechs.has("gunpowder")) return "musketeers";
  if (allTechs.has("chivalry")) return "knights";
  if (allTechs.has("iron_working")) return "legion";
  if (allTechs.has("horseback_riding")) return "horsemen";
  if (allTechs.has("warrior_code")) return "archers";
  return "warriors";
}

function chooseBarbarianGarrisonType(state: GameState): UnitTypeId {
  const { allTechs } = collectWorldKnownTechs(state);
  if (allTechs.has("conscription")) return "riflemen";
  if (allTechs.has("gunpowder")) return "musketeers";
  if (allTechs.has("feudalism")) return "pikemen";
  if (allTechs.has("iron_working")) return "legion";
  if (allTechs.has("bronze_working")) return "phalanx";
  return "warriors";
}

function chooseAnimalForTerrain(terrain: TerrainId, state: GameState): UnitTypeId {
  switch (terrain) {
    case "jungle":
      return "panther";
    case "tundra":
    case "glacier":
      return state.rng.nextInt(0, 1) === 0 ? "bear" : "wolf";
    case "hills":
      return "bear";
    case "forest": {
      const r = state.rng.nextInt(0, 2);
      return r === 0 ? "wolf" : r === 1 ? "panther" : "bear";
    }
    case "desert":
    case "grassland":
      return "lion";
    case "plains":
      return state.rng.nextInt(0, 1) === 0 ? "lion" : "wolf";
    default:
      return "wolf";
  }
}

function isTileVisibleToAnyNormalPlayer(state: GameState, tileIdx: number): boolean {
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || !p.alive || p.isBarbarian) continue;
    if ((p.vision.levels[tileIdx] ?? 0) === 2) return true;
  }
  return false;
}

function createBarbarianUnit(
  state: GameState,
  type: UnitTypeId,
  coord: HexCoord,
  opts?: { isCampGarrison?: boolean; fortified?: boolean },
): UnitState {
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
    fortified: opts?.fortified ?? false,
    actedThisTurn: false,
    homeCityId: null,
    workerTask: null,
    fuelLeft: def.fuel,
    transportId: null,
    cargoIds: [],
    paradroppedThisTurn: false,
    standingOrder: null,
    ...(opts?.isCampGarrison ? { isCampGarrison: true } : {}),
  };
  state.units.set(unit.id, unit);
  return unit;
}

/**
 * Spawns a Barbarian Camp on `coord` with a fortified garrison defender.
 */
export function spawnBarbarianCampAt(
  state: GameState,
  coord: HexCoord,
  events: GameEvent[],
): UnitState | null {
  if (state.config.barbarians === false) return null;
  ensureBarbarianPlayer(state);
  const idx = hexToIndex(coord, state.topology);
  const tile = state.tiles[idx];
  if (!tile) return null;
  const tDef = TERRAINS[tile.terrain];
  if (tDef.isWater || tDef.isImpassable) return null;
  if (findCityAt(state, coord)) return null;

  const tuning = getBarbarianDifficultyTuning(resolveDifficultyId(state.config.difficulty));
  tile.extras.add("barb_camp");
  tile.campNextSpawnTurn = state.turn + tuning.campSpawnInterval;
  const garrisonType = chooseBarbarianGarrisonType(state);
  const garrison = createBarbarianUnit(state, garrisonType, coord, {
    isCampGarrison: true,
    fortified: true,
  });
  events.push({ type: "barbarian_camp_spawned", coord });
  return garrison;
}

/**
 * Resolves a non-barbarian land unit entering/capturing a Barbarian Camp tile,
 * destroying the camp and awarding an era-scaled gold bounty.
 */
export function resolveBarbarianCampCapture(
  state: GameState,
  unit: UnitState,
  events: GameEvent[],
): void {
  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  if (!tile.extras.has("barb_camp")) return;
  const owner = state.players.get(unit.ownerId);
  if (!owner || owner.isBarbarian) return;
  if (!isLandClass(UNIT_TYPES[unit.type].unitClass)) return;

  tile.extras.delete("barb_camp");
  delete tile.campNextSpawnTurn;

  const { maxKnownCount } = collectWorldKnownTechs(state);
  const gold = getBarbarianCampBounty(maxKnownCount);
  owner.gold += gold;
  events.push({
    type: "barbarian_camp_cleared",
    playerId: owner.id,
    gold,
    coord: { col: unit.col, row: unit.row },
  });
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
  if (!TERRAINS[centerTile.terrain].isWater && !TERRAINS[centerTile.terrain].isImpassable && !findCityAt(state, coord)) {
    const hasForeign = [...state.units.values()].some(
      (u) => u.col === coord.col && u.row === coord.row && u.ownerId !== BARBARIAN_PLAYER_ID,
    );
    if (!hasForeign) landSpots.push(coord);
  }
  for (const n of hexNeighbors(coord, state.topology)) {
    const nt = state.tiles[hexToIndex(n, state.topology)]!;
    if (TERRAINS[nt.terrain].isWater || TERRAINS[nt.terrain].isImpassable || findCityAt(state, n)) continue;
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

const PILLAGE_PRIORITY: readonly TileExtraId[] = ["farmland", "irrigation", "mine", "railroad", "road"];

function tryBarbarianPillage(state: GameState, unit: UnitState, events: GameEvent[]): boolean {
  const tile = state.tiles[hexToIndex(unit, state.topology)]!;
  if (tile.ownerId === null || tile.ownerId === BARBARIAN_PLAYER_ID) return false;
  if (findCityAt(state, unit)) return false;
  for (const extra of PILLAGE_PRIORITY) {
    if (tile.extras.has(extra)) {
      tile.extras.delete(extra);
      unit.movesLeft = 0;
      events.push({
        type: "tile_pillaged",
        coord: { col: unit.col, row: unit.row },
        extra,
        pillagerId: unit.id,
      });
      return true;
    }
  }
  return false;
}

/**
 * Deterministic Phase 6b Wild Animal & Barbarian AI (Civ 4 / Civ 5 hybrid):
 * - Turns 2..17: Biome Wild Animals spawn on unowned, unseen land and harass units strictly outside cultural borders.
 * - Turn 18+: Animals cease spawning (unseen animals gradually despawn) and fog-spawning Barbarian Camps appear,
 *   each guarded by a fortified garrison and periodically spawning roaming raiders that hunt, pillage, and capture cities.
 */
export function processBarbarianTurn(state: GameState, events: GameEvent[]): void {
  if (state.config.barbarians === false) return;
  const barb = state.players.get(BARBARIAN_PLAYER_ID);
  if (!barb) return;

  const tuning = getBarbarianDifficultyTuning(resolveDifficultyId(state.config.difficulty));

  // Count unowned passable land tiles and existing camps
  let unownedLandCount = 0;
  const campTiles: TileState[] = [];
  for (const t of state.tiles) {
    const tDef = TERRAINS[t.terrain];
    if (!tDef.isWater && !tDef.isImpassable && t.ownerId === null) {
      unownedLandCount++;
    }
    if (t.extras.has("barb_camp")) {
      campTiles.push(t);
    }
  }

  // 1. Wild Animals (Turns 2..17) — Civ 4 model
  const existingBarbs = [...state.units.values()]
    .filter((u) => u.ownerId === BARBARIAN_PLAYER_ID)
    .sort((a, b) => a.id - b.id);
  const existingAnimals = existingBarbs.filter((u) => UNIT_TYPES[u.type].isAnimal);

  if (state.turn >= ANIMAL_SPAWN_START_TURN && state.turn <= ANIMAL_SPAWN_END_TURN) {
    const maxAnimals = Math.max(4, Math.floor(unownedLandCount / tuning.animalDensityDivisor));
    if (existingAnimals.length < maxAnimals) {
      const candidates: TileState[] = [];
      for (let idx = 0; idx < state.tiles.length; idx++) {
        const t = state.tiles[idx]!;
        const tDef = TERRAINS[t.terrain];
        if (tDef.isWater || tDef.isImpassable || t.terrain === "mountains") continue;
        if (t.ownerId !== null) continue;
        if (findCityAt(state, t)) continue;
        if (isTileVisibleToAnyNormalPlayer(state, idx)) continue;
        let tooClose = false;
        for (const c of state.cities.values()) {
          if (hexDistance(t, c, state.topology) < 3) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        for (const u of state.units.values()) {
          if (hexDistance(t, u, state.topology) <= 2) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) candidates.push(t);
      }

      const toSpawn = Math.min(2, maxAnimals - existingAnimals.length, candidates.length);
      for (let s = 0; s < toSpawn; s++) {
        const pickIdx = state.rng.nextInt(0, candidates.length - 1);
        const spot = candidates.splice(pickIdx, 1)[0]!;
        const animalType = chooseAnimalForTerrain(spot.terrain, state);
        createBarbarianUnit(state, animalType, { col: spot.col, row: spot.row });
      }
    }
  } else if (state.turn >= BARBARIAN_CAMP_START_TURN) {
    // Gradually despawn remaining unseen wild animals once Barbarian Camps emerge
    for (const animal of existingAnimals) {
      const idx = hexToIndex(animal, state.topology);
      if (!isTileVisibleToAnyNormalPlayer(state, idx) && state.rng.nextInt(1, 4) === 1) {
        state.units.delete(animal.id);
      }
    }
  }

  // 2. Barbarian Camps (Turn 18+) — Civ 5 model
  if (state.turn >= BARBARIAN_CAMP_START_TURN) {
    const maxCamps = Math.max(2, Math.floor(unownedLandCount / tuning.campDensityDivisor));
    const shouldTrySpawnCamp =
      campTiles.length < maxCamps &&
      (state.turn === BARBARIAN_CAMP_START_TURN || state.rng.nextInt(1, 3) === 1);

    if (shouldTrySpawnCamp) {
      const candidates: TileState[] = [];
      for (let idx = 0; idx < state.tiles.length; idx++) {
        const t = state.tiles[idx]!;
        const tDef = TERRAINS[t.terrain];
        if (tDef.isWater || tDef.isImpassable || t.terrain === "mountains" || t.terrain === "glacier") continue;
        if (t.ownerId !== null) continue;
        if (t.extras.has("barb_camp")) continue;
        if (findCityAt(state, t)) continue;
        if (isTileVisibleToAnyNormalPlayer(state, idx)) continue;

        let blocked = false;
        for (const camp of campTiles) {
          if (hexDistance(t, camp, state.topology) < BARBARIAN_CAMP_MIN_SPACING) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        for (const c of state.cities.values()) {
          if (hexDistance(t, c, state.topology) < BARBARIAN_CAMP_MIN_CITY_DIST) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        for (const u of state.units.values()) {
          if (u.ownerId !== BARBARIAN_PLAYER_ID && hexDistance(t, u, state.topology) <= 2) {
            blocked = true;
            break;
          }
        }
        if (!blocked) candidates.push(t);
      }

      const campsToPlace =
        state.turn === BARBARIAN_CAMP_START_TURN
          ? Math.min(2, maxCamps - campTiles.length)
          : 1;
      for (let k = 0; k < campsToPlace && candidates.length > 0; k++) {
        const pickIdx = state.rng.nextInt(0, candidates.length - 1);
        const spot = candidates.splice(pickIdx, 1)[0]!;
        if (campTiles.some((c) => hexDistance(spot, c, state.topology) < BARBARIAN_CAMP_MIN_SPACING)) {
          continue;
        }
        const garrison = spawnBarbarianCampAt(state, { col: spot.col, row: spot.row }, events);
        if (garrison) campTiles.push(spot);
      }
    }

    // Periodic raider spawning from active camps
    let activeNonAnimalBarbs = [...state.units.values()].filter(
      (u) => u.ownerId === BARBARIAN_PLAYER_ID && !UNIT_TYPES[u.type].isAnimal,
    ).length;
    const maxBarbs = Math.max(8, maxCamps * tuning.maxUnitsPerCamp);

    for (const camp of campTiles) {
      if (state.turn < (camp.campNextSpawnTurn ?? state.turn + 1)) continue;
      camp.campNextSpawnTurn = state.turn + tuning.campSpawnInterval;
      if (activeNonAnimalBarbs >= maxBarbs) continue;

      const campCoord: HexCoord = { col: camp.col, row: camp.row };
      const hasGarrison = [...state.units.values()].some(
        (u) => u.ownerId === BARBARIAN_PLAYER_ID && u.col === camp.col && u.row === camp.row && u.isCampGarrison,
      );
      if (!hasGarrison) {
        const gType = chooseBarbarianGarrisonType(state);
        createBarbarianUnit(state, gType, campCoord, { isCampGarrison: true, fortified: true });
        activeNonAnimalBarbs++;
        continue;
      }

      // Spawn a roaming raider on the camp or an adjacent free passable land hex
      const raiderType = chooseBarbarianUnitType(state);
      const spawnCandidates: HexCoord[] = [campCoord];
      for (const n of hexNeighbors(campCoord, state.topology)) {
        const nt = state.tiles[hexToIndex(n, state.topology)]!;
        const ntDef = TERRAINS[nt.terrain];
        if (ntDef.isWater || ntDef.isImpassable || findCityAt(state, n)) continue;
        const hasForeign = [...state.units.values()].some(
          (u) => u.col === n.col && u.row === n.row && u.ownerId !== BARBARIAN_PLAYER_ID,
        );
        if (!hasForeign) spawnCandidates.push(n);
      }
      const spot = spawnCandidates[state.rng.nextInt(0, spawnCandidates.length - 1)]!;
      createBarbarianUnit(state, raiderType, spot);
      activeNonAnimalBarbs++;
      events.push({
        type: "barbarian_uprising",
        coord: spot,
        count: 1,
        isSea: false,
      });
    }
  }

  // 3. Move/attack/pillage with all barbarian & wild animal units
  const barbUnits = [...state.units.values()]
    .filter((u) => u.ownerId === BARBARIAN_PLAYER_ID)
    .sort((a, b) => a.id - b.id);

  for (const unit of barbUnits) {
    if (!state.units.has(unit.id)) continue;
    const uDef = UNIT_TYPES[unit.type];
    unit.movesLeft = uDef.moveRate * SINGLE_MOVE;

    // Non-combatant (e.g. Barbarian Leader) stays put
    if (uDef.attack === 0) continue;

    // Camp garrison stays fortified on its camp tile
    if (unit.isCampGarrison) {
      const curTile = state.tiles[hexToIndex(unit, state.topology)]!;
      if (curTile.extras.has("barb_camp")) {
        unit.fortified = true;
        continue;
      }
      unit.isCampGarrison = false;
      unit.fortified = false;
    }

    const isAnimal = Boolean(uDef.isAnimal);
    const maxSteps = Math.max(1, uDef.moveRate);

    for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
      if (!state.units.has(unit.id) || unit.movesLeft <= 0) break;

      const searchRange = isAnimal ? 6 : 10;
      let bestTarget: HexCoord | null = null;
      let bestDist = searchRange + 1;

      if (!isAnimal) {
        for (const c of state.cities.values()) {
          if (c.ownerId === BARBARIAN_PLAYER_ID) continue;
          const d = hexDistance(unit, c, state.topology);
          if (d < bestDist) {
            bestDist = d;
            bestTarget = { col: c.col, row: c.row };
          }
        }
      }

      for (const other of state.units.values()) {
        if (other.ownerId === BARBARIAN_PLAYER_ID) continue;
        if (isAnimal) {
          // Animals strictly respect cultural borders and never attack into owned tiles or cities
          const ot = state.tiles[hexToIndex(other, state.topology)]!;
          if (ot.ownerId !== null || findCityAt(state, other)) continue;
        }
        const d = hexDistance(unit, other, state.topology);
        if (d < bestDist) {
          bestDist = d;
          bestTarget = { col: other.col, row: other.row };
        }
      }

      const neighbors = hexNeighbors(unit, state.topology);
      if (bestTarget && bestDist === 1) {
        const targetTile = state.tiles[hexToIndex(bestTarget, state.topology)]!;
        if (isAnimal && (targetTile.ownerId !== null || findCityAt(state, bestTarget))) {
          break;
        }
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
              if (!stillDefended && (!isAnimal || (targetTile.ownerId === null && !findCityAt(state, bestTarget)))) {
                unit.col = bestTarget.col;
                unit.row = bestTarget.row;
                if (!isAnimal) {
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
          }
          unit.movesLeft = 0;
          break;
        }
        // Undefended city capture (barbarian raiders only)
        if (!isAnimal && !TERRAINS[targetTile.terrain].isWater && !TERRAINS[targetTile.terrain].isImpassable) {
          const from = { col: unit.col, row: unit.row };
          unit.col = bestTarget.col;
          unit.row = bestTarget.row;
          unit.movesLeft = 0;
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
          break;
        }
      }

      // Roaming barbarian raiders pillage undefended enemy tile improvements if no adjacent target
      if (!isAnimal && tryBarbarianPillage(state, unit, events)) {
        break;
      }

      // Step toward bestTarget (or wander randomly on valid land)
      const validSteps = neighbors.filter((n) => {
        const nt = state.tiles[hexToIndex(n, state.topology)]!;
        const ntDef = TERRAINS[nt.terrain];
        if (ntDef.isWater || ntDef.isImpassable) return false;
        if (isAnimal && (nt.ownerId !== null || findCityAt(state, n))) return false;
        return ![...state.units.values()].some(
          (u) => u.col === n.col && u.row === n.row && u.ownerId !== BARBARIAN_PLAYER_ID,
        );
      });
      if (validSteps.length === 0) break;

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
      unit.movesLeft = Math.max(0, unit.movesLeft - SINGLE_MOVE);
      events.push({ type: "unit_moved", unitId: unit.id, from, to: step });
    }
  }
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

/**
 * civ2civ3: roads are always present on city centers (`AlwaysOnCityCenter`) and
 * city-center roads auto-upgrade to railroads once the owner knows Railroad
 * (`AutoOnCityCenter`). Idempotent; safe to call every turn.
 */
export function ensureCityCenterInfra(state: GameState): void {
  for (const city of state.cities.values()) {
    const tile = state.tiles[hexToIndex(city, state.topology)];
    if (!tile || TERRAINS[tile.terrain].isWater) continue;
    tile.extras.add("road");
    if (state.players.get(city.ownerId)?.knownTechs.has("railroad")) tile.extras.add("railroad");
  }
}
