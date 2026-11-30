/**
 * Hardcoded Freeciv 3.2 `civ2civ3` complete buildings, Small Wonders, Great Wonders,
 * Space parts, and Coinage (73 / 73 buildings).
 * Exact values verified against `/usr/share/freeciv/civ2civ3/buildings.ruleset` & `effects.ruleset`.
 */

import type { TechId } from "./techs";

export type BuildingId =
  | "airport"
  | "aqueduct"
  | "aqueduct_lake"
  | "aqueduct_river"
  | "bank"
  | "barracks"
  | "barracks_ii"
  | "barracks_iii"
  | "cathedral"
  | "city_walls"
  | "coastal_defense"
  | "colosseum"
  | "courthouse"
  | "factory"
  | "granary"
  | "harbor"
  | "hydro_plant"
  | "library"
  | "marketplace"
  | "mass_transit"
  | "mfg_plant"
  | "nuclear_plant"
  | "offshore_platform"
  | "palace"
  | "ecclesiastical_palace"
  | "police_station"
  | "port_facility"
  | "power_plant"
  | "recycling_center"
  | "research_lab"
  | "sam_battery"
  | "sdi_defense"
  | "sewer_system"
  | "solar_plant"
  | "space_component"
  | "space_module"
  | "space_structural"
  | "stock_exchange"
  | "super_highways"
  | "supermarket"
  | "temple"
  | "university"
  | "apollo_program"
  | "asmiths_trading_co"
  | "colossus"
  | "copernicus_observatory"
  | "cure_for_cancer"
  | "darwins_voyage"
  | "eiffel_tower"
  | "great_library"
  | "great_wall"
  | "hanging_gardens"
  | "hoover_dam"
  | "isaac_newtons_college"
  | "js_bachs_cathedral"
  | "king_richards_crusade"
  | "leonardos_workshop"
  | "lighthouse"
  | "magellans_expedition"
  | "manhattan_project"
  | "marco_polos_embassy"
  | "michelangelos_chapel"
  | "mausoleum_of_mausolos"
  | "statue_of_zeus"
  | "temple_of_artemis"
  | "pyramids"
  | "internet"
  | "shakespeares_theatre"
  | "statue_of_liberty"
  | "sun_tzus_war_academy"
  | "united_nations"
  | "womens_suffrage"
  | "capitalization";

export type BuildingGenus = "improvement" | "small_wonder" | "great_wonder" | "special" | "convert";

export interface BuildingDef {
  readonly id: BuildingId;
  readonly name: string;
  readonly genus: BuildingGenus;
  readonly techReq: TechId | null;
  readonly buildingReq?: BuildingId;
  /** Additional required buildings in the same city (e.g. Space Parts require Factory, Library, University, Research Lab). */
  readonly requiredBuildings?: readonly BuildingId[];
  readonly obsoleteBy?: TechId;
  readonly buildCost: number;
  readonly upkeep: number;
  /** Sabotage vulnerability (0 = immune, 50 = half, 100 = normal). */
  readonly sabotage: number;
  readonly isSmallWonder: boolean;
  readonly isGreatWonder: boolean;
  /** Placement constraints. */
  readonly requiresAdjacentOcean?: boolean;
  readonly requiresAdjacentRiver?: boolean;
  readonly requiresAdjacentLake?: boolean;
  readonly forbidsAdjacentRiverOrLake?: boolean;
  readonly minCitySize?: number;
  /** Marks a building that provides civ2civ3 Growth_Food/Shrink_Food savings (Granary); see `getGranarySavingsPct`. */
  readonly growthFoodPct: number;
  /** civ2civ3 Output_Waste_Pct for food (Granary = 25, Courthouse = 25; base 50 always applies). */
  readonly foodWasteReductionPct: number;
  /** City size cap unlocked (8 -> 12 for Aqueducts, 12 -> unlimited for Sewer System). */
  readonly sizeCapUnlock?: 8 | 12;
  /** Land defense bonus percentage (City Walls = 100 in civ2civ3, i.e. 2x). */
  readonly landDefenseBonusPct: number;
  readonly seaDefenseBonusPct?: number;
  readonly airDefenseBonusPct?: number;
  readonly sdiDefensePct?: number;
  readonly shieldBonusPct?: number;
  /** Mutually exclusive power plant tier (+25% shields with Factory). */
  readonly powerPlantTier?: "coal" | "hydro" | "nuclear" | "solar";
  readonly scienceBonusPct: number;
  readonly goldBonusPct: number;
  readonly luxuryBonusPct: number;
  readonly contentCitizens: number;
  readonly warWearinessReduction?: number;
  readonly producesVeteranLand: boolean;
  readonly producesVeteranSea?: boolean;
  readonly producesVeteranAir?: boolean;
  /** Shield waste reduction percentage (Palace = 50, Courthouse = 50). */
  readonly wasteReductionPct: number;
  /** Trade corruption reduction percentage (Palace = 50, Courthouse = 50). */
  readonly corruptionReductionPct: number;
  /** Culture (History) accumulated per turn. */
  readonly culturePerTurn: number;
  /** Special tile yield bonuses. */
  readonly oceanFoodBonus?: number;
  readonly oceanShieldBonus?: number;
  readonly farmlandFoodPct?: number;
  readonly roadTradeBonusPct?: number;
  /** Converts shield surplus into gold (Coinage). */
  readonly isCapitalization?: boolean;
  /** Space Race part type. */
  readonly isSpacePart?: "structural" | "component" | "module";
  /** Population pollution percentage modifier (civ2civ3: Factory/Mfg/Offshore/Highways +25, Mass Transit -50, Eiffel -25). */
  readonly pollutionPopPct?: number;
  /** Production pollution percentage modifier. */
  readonly pollutionProdPct?: number;
  /** City plague resistance percentage (civ2civ3 Health_Pct: Aqueducts +30, Sewer +30, Cure for Cancer +10). */
  readonly healthPct?: number;
}

function makeBuilding(
  base: Pick<BuildingDef, "id" | "name" | "genus" | "techReq" | "buildCost" | "upkeep"> &
    Partial<Omit<BuildingDef, "id" | "name" | "genus" | "techReq" | "buildCost" | "upkeep">>,
): BuildingDef {
  return {
    sabotage: base.genus === "improvement" || base.genus === "special" ? 100 : 0,
    isSmallWonder: base.genus === "small_wonder",
    isGreatWonder: base.genus === "great_wonder",
    growthFoodPct: 0,
    foodWasteReductionPct: 0,
    landDefenseBonusPct: 0,
    scienceBonusPct: 0,
    goldBonusPct: 0,
    luxuryBonusPct: 0,
    contentCitizens: 0,
    producesVeteranLand: false,
    wasteReductionPct: 0,
    corruptionReductionPct: 0,
    culturePerTurn: 0,
    ...base,
  };
}

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  airport: makeBuilding({
    id: "airport",
    name: "Airport",
    genus: "improvement",
    techReq: "radio",
    buildCost: 120,
    upkeep: 3,
    producesVeteranAir: true,
  }),
  aqueduct: makeBuilding({
    id: "aqueduct",
    name: "Aqueduct",
    genus: "improvement",
    techReq: "construction",
    buildCost: 60,
    upkeep: 0,
    sizeCapUnlock: 8,
    forbidsAdjacentRiverOrLake: true,
    healthPct: 30,
  }),
  aqueduct_lake: makeBuilding({
    id: "aqueduct_lake",
    name: "Aqueduct, Lake",
    genus: "improvement",
    techReq: null,
    buildCost: 20,
    upkeep: 0,
    sizeCapUnlock: 8,
    requiresAdjacentLake: true,
    healthPct: 30,
  }),
  aqueduct_river: makeBuilding({
    id: "aqueduct_river",
    name: "Aqueduct, River",
    genus: "improvement",
    techReq: null,
    buildCost: 20,
    upkeep: 0,
    sizeCapUnlock: 8,
    requiresAdjacentRiver: true,
    healthPct: 30,
  }),
  bank: makeBuilding({
    id: "bank",
    name: "Bank",
    genus: "improvement",
    techReq: "banking",
    buildingReq: "marketplace",
    buildCost: 80,
    upkeep: 1,
    goldBonusPct: 50,
    luxuryBonusPct: 50,
  }),
  barracks: makeBuilding({
    id: "barracks",
    name: "Barracks",
    genus: "improvement",
    techReq: null,
    obsoleteBy: "gunpowder",
    buildCost: 30,
    upkeep: 1,
    producesVeteranLand: true,
  }),
  barracks_ii: makeBuilding({
    id: "barracks_ii",
    name: "Barracks II",
    genus: "improvement",
    techReq: "gunpowder",
    obsoleteBy: "mobile_warfare",
    buildCost: 30,
    upkeep: 1,
    producesVeteranLand: true,
  }),
  barracks_iii: makeBuilding({
    id: "barracks_iii",
    name: "Barracks III",
    genus: "improvement",
    techReq: "mobile_warfare",
    buildCost: 30,
    upkeep: 1,
    producesVeteranLand: true,
  }),
  cathedral: makeBuilding({
    id: "cathedral",
    name: "Cathedral",
    genus: "improvement",
    techReq: "monotheism",
    buildingReq: "temple",
    buildCost: 80,
    upkeep: 3,
    contentCitizens: 3,
    culturePerTurn: 3,
  }),
  city_walls: makeBuilding({
    id: "city_walls",
    name: "City Walls",
    genus: "improvement",
    techReq: "masonry",
    buildCost: 30,
    upkeep: 0,
    sabotage: 50,
    landDefenseBonusPct: 100,
  }),
  coastal_defense: makeBuilding({
    id: "coastal_defense",
    name: "Coastal Defense",
    genus: "improvement",
    techReq: "navigation",
    buildCost: 60,
    upkeep: 1,
    requiresAdjacentOcean: true,
    seaDefenseBonusPct: 100,
  }),
  colosseum: makeBuilding({
    id: "colosseum",
    name: "Amphitheater",
    genus: "improvement",
    techReq: "construction",
    buildCost: 70,
    upkeep: 3,
    contentCitizens: 3,
    culturePerTurn: 2,
  }),
  courthouse: makeBuilding({
    id: "courthouse",
    name: "Courthouse",
    genus: "improvement",
    techReq: "code_of_laws",
    buildCost: 60,
    upkeep: 1,
    contentCitizens: 1,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    foodWasteReductionPct: 25,
  }),
  factory: makeBuilding({
    id: "factory",
    name: "Factory",
    genus: "improvement",
    techReq: "industrialization",
    buildCost: 140,
    upkeep: 3,
    shieldBonusPct: 25,
    pollutionPopPct: 25,
  }),
  granary: makeBuilding({
    id: "granary",
    name: "Granary",
    genus: "improvement",
    techReq: "pottery",
    buildCost: 40,
    upkeep: 0,
    growthFoodPct: 50,
    foodWasteReductionPct: 25,
  }),
  harbor: makeBuilding({
    id: "harbor",
    name: "Harbor",
    genus: "improvement",
    techReq: "seafaring",
    buildCost: 35,
    upkeep: 1,
    requiresAdjacentOcean: true,
    oceanFoodBonus: 1,
  }),
  hydro_plant: makeBuilding({
    id: "hydro_plant",
    name: "Hydro Plant",
    genus: "improvement",
    techReq: "electronics",
    buildingReq: "factory",
    buildCost: 180,
    upkeep: 4,
    requiresAdjacentRiver: true,
    powerPlantTier: "hydro",
    pollutionProdPct: -50,
  }),
  library: makeBuilding({
    id: "library",
    name: "Library",
    genus: "improvement",
    techReq: "writing",
    buildCost: 50,
    upkeep: 1,
    scienceBonusPct: 50,
    culturePerTurn: 1,
  }),
  marketplace: makeBuilding({
    id: "marketplace",
    name: "Marketplace",
    genus: "improvement",
    techReq: "currency",
    buildCost: 50,
    upkeep: 0,
    goldBonusPct: 50,
    luxuryBonusPct: 50,
  }),
  mass_transit: makeBuilding({
    id: "mass_transit",
    name: "Mass Transit",
    genus: "improvement",
    techReq: "mass_production",
    buildCost: 120,
    upkeep: 2,
    pollutionPopPct: -50,
  }),
  mfg_plant: makeBuilding({
    id: "mfg_plant",
    name: "Mfg. Plant",
    genus: "improvement",
    techReq: "plastics",
    buildingReq: "factory",
    buildCost: 220,
    upkeep: 4,
    shieldBonusPct: 25,
    pollutionPopPct: 25,
  }),
  nuclear_plant: makeBuilding({
    id: "nuclear_plant",
    name: "Nuclear Plant",
    genus: "improvement",
    techReq: "nuclear_power",
    buildingReq: "factory",
    buildCost: 240,
    upkeep: 2,
    powerPlantTier: "nuclear",
    pollutionProdPct: -50,
  }),
  offshore_platform: makeBuilding({
    id: "offshore_platform",
    name: "Offshore Platform",
    genus: "improvement",
    techReq: "miniaturization",
    buildCost: 100,
    upkeep: 3,
    requiresAdjacentOcean: true,
    oceanShieldBonus: 1,
    pollutionPopPct: 25,
  }),
  palace: makeBuilding({
    id: "palace",
    name: "Palace",
    genus: "small_wonder",
    techReq: "masonry",
    buildCost: 70,
    upkeep: 0,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    culturePerTurn: 2,
  }),
  ecclesiastical_palace: makeBuilding({
    id: "ecclesiastical_palace",
    name: "Ecclesiastical Palace",
    genus: "small_wonder",
    techReq: "theology",
    buildCost: 140,
    upkeep: 0,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    culturePerTurn: 1,
  }),
  police_station: makeBuilding({
    id: "police_station",
    name: "Police Station",
    genus: "improvement",
    techReq: "communism",
    buildCost: 50,
    upkeep: 2,
    warWearinessReduction: 2,
  }),
  port_facility: makeBuilding({
    id: "port_facility",
    name: "Port Facility",
    genus: "improvement",
    techReq: "amphibious_warfare",
    buildCost: 60,
    upkeep: 2,
    requiresAdjacentOcean: true,
    producesVeteranSea: true,
  }),
  power_plant: makeBuilding({
    id: "power_plant",
    name: "Power Plant",
    genus: "improvement",
    techReq: "refining",
    buildingReq: "factory",
    buildCost: 130,
    upkeep: 4,
    powerPlantTier: "coal",
  }),
  recycling_center: makeBuilding({
    id: "recycling_center",
    name: "Recycling Center",
    genus: "improvement",
    techReq: "recycling",
    buildCost: 140,
    upkeep: 2,
    pollutionProdPct: -50,
  }),
  research_lab: makeBuilding({
    id: "research_lab",
    name: "Research Lab",
    genus: "improvement",
    techReq: "computers",
    buildingReq: "university",
    buildCost: 120,
    upkeep: 3,
    scienceBonusPct: 50,
    culturePerTurn: 3,
  }),
  sam_battery: makeBuilding({
    id: "sam_battery",
    name: "SAM Battery",
    genus: "improvement",
    techReq: "rocketry",
    buildCost: 70,
    upkeep: 2,
    airDefenseBonusPct: 100,
  }),
  sdi_defense: makeBuilding({
    id: "sdi_defense",
    name: "SDI Defense",
    genus: "improvement",
    techReq: "laser",
    buildCost: 140,
    upkeep: 3,
    sdiDefensePct: 100,
  }),
  sewer_system: makeBuilding({
    id: "sewer_system",
    name: "Sewer System",
    genus: "improvement",
    techReq: "sanitation",
    buildCost: 80,
    upkeep: 1,
    minCitySize: 9,
    sizeCapUnlock: 12,
    healthPct: 30,
  }),
  solar_plant: makeBuilding({
    id: "solar_plant",
    name: "Solar Plant",
    genus: "improvement",
    techReq: "environmentalism",
    buildingReq: "factory",
    buildCost: 320,
    upkeep: 4,
    powerPlantTier: "solar",
    pollutionProdPct: -75,
  }),
  space_component: makeBuilding({
    id: "space_component",
    name: "Space Component",
    genus: "special",
    techReq: "superconductors",
    buildingReq: "research_lab",
    requiredBuildings: ["factory", "library", "university", "research_lab"],
    buildCost: 300,
    upkeep: 0,
    isSpacePart: "component",
  }),
  space_module: makeBuilding({
    id: "space_module",
    name: "Space Module",
    genus: "special",
    techReq: "environmentalism",
    buildingReq: "research_lab",
    requiredBuildings: ["factory", "library", "university", "research_lab"],
    buildCost: 600,
    upkeep: 0,
    isSpacePart: "module",
  }),
  space_structural: makeBuilding({
    id: "space_structural",
    name: "Space Structural",
    genus: "special",
    techReq: "space_flight",
    buildingReq: "research_lab",
    requiredBuildings: ["factory", "library", "university", "research_lab"],
    buildCost: 150,
    upkeep: 0,
    isSpacePart: "structural",
  }),
  stock_exchange: makeBuilding({
    id: "stock_exchange",
    name: "Stock Exchange",
    genus: "improvement",
    techReq: "economics",
    buildingReq: "bank",
    buildCost: 120,
    upkeep: 2,
    goldBonusPct: 50,
    luxuryBonusPct: 50,
  }),
  super_highways: makeBuilding({
    id: "super_highways",
    name: "Super Highways",
    genus: "improvement",
    techReq: "automobile",
    buildCost: 120,
    upkeep: 3,
    roadTradeBonusPct: 50,
    pollutionPopPct: 25,
  }),
  supermarket: makeBuilding({
    id: "supermarket",
    name: "Supermarket",
    genus: "improvement",
    techReq: "refrigeration",
    buildCost: 80,
    upkeep: 3,
    farmlandFoodPct: 50,
  }),
  temple: makeBuilding({
    id: "temple",
    name: "Temple",
    genus: "improvement",
    techReq: "ceremonial_burial",
    buildCost: 30,
    upkeep: 1,
    contentCitizens: 1,
    culturePerTurn: 2,
  }),
  university: makeBuilding({
    id: "university",
    name: "University",
    genus: "improvement",
    techReq: "university",
    buildingReq: "library",
    buildCost: 100,
    upkeep: 2,
    scienceBonusPct: 50,
    culturePerTurn: 2,
  }),

  // --- Great Wonders (30) ---
  apollo_program: makeBuilding({
    id: "apollo_program",
    name: "Apollo Program",
    genus: "great_wonder",
    techReq: "space_flight",
    buildCost: 600,
    upkeep: 0,
    culturePerTurn: 6,
  }),
  asmiths_trading_co: makeBuilding({
    id: "asmiths_trading_co",
    name: "A.Smith's Trading Co.",
    genus: "great_wonder",
    techReq: "economics",
    buildingReq: "stock_exchange",
    buildCost: 400,
    upkeep: 0,
    culturePerTurn: 4,
  }),
  colossus: makeBuilding({
    id: "colossus",
    name: "Colossus",
    genus: "great_wonder",
    techReq: "bronze_working",
    obsoleteBy: "automobile",
    buildCost: 160,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  copernicus_observatory: makeBuilding({
    id: "copernicus_observatory",
    name: "Copernicus' Observatory",
    genus: "great_wonder",
    techReq: "astronomy",
    obsoleteBy: "computers",
    buildCost: 300,
    upkeep: 0,
    scienceBonusPct: 100,
    culturePerTurn: 3,
  }),
  cure_for_cancer: makeBuilding({
    id: "cure_for_cancer",
    name: "Cure For Cancer",
    genus: "great_wonder",
    techReq: "genetic_engineering",
    buildCost: 450,
    upkeep: 0,
    culturePerTurn: 6,
    healthPct: 10,
  }),
  darwins_voyage: makeBuilding({
    id: "darwins_voyage",
    name: "Darwin's Voyage",
    genus: "great_wonder",
    techReq: "steam_engine",
    buildCost: 300,
    upkeep: 0,
    culturePerTurn: 3,
  }),
  eiffel_tower: makeBuilding({
    id: "eiffel_tower",
    name: "Eiffel Tower",
    genus: "great_wonder",
    techReq: "railroad",
    buildCost: 220,
    upkeep: 0,
    culturePerTurn: 5,
    pollutionPopPct: -25,
  }),
  great_library: makeBuilding({
    id: "great_library",
    name: "Great Library",
    genus: "great_wonder",
    techReq: "literacy",
    buildingReq: "library",
    buildCost: 350,
    upkeep: 0,
    scienceBonusPct: 50,
    culturePerTurn: 3,
  }),
  great_wall: makeBuilding({
    id: "great_wall",
    name: "Great Wall",
    genus: "great_wonder",
    techReq: "construction",
    obsoleteBy: "machine_tools",
    buildCost: 300,
    upkeep: 0,
    culturePerTurn: 3,
  }),
  hanging_gardens: makeBuilding({
    id: "hanging_gardens",
    name: "Hanging Gardens",
    genus: "great_wonder",
    techReq: "pottery",
    obsoleteBy: "electricity",
    buildCost: 160,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  hoover_dam: makeBuilding({
    id: "hoover_dam",
    name: "Hoover Dam",
    genus: "great_wonder",
    techReq: "electronics",
    buildingReq: "factory",
    requiresAdjacentRiver: true,
    buildCost: 550,
    upkeep: 0,
    culturePerTurn: 6,
  }),
  isaac_newtons_college: makeBuilding({
    id: "isaac_newtons_college",
    name: "Isaac Newton's College",
    genus: "great_wonder",
    techReq: "theory_of_gravity",
    buildingReq: "university",
    buildCost: 400,
    upkeep: 0,
    scienceBonusPct: 100,
    culturePerTurn: 4,
  }),
  js_bachs_cathedral: makeBuilding({
    id: "js_bachs_cathedral",
    name: "J.S. Bach's Cathedral",
    genus: "great_wonder",
    techReq: "theology",
    buildCost: 400,
    upkeep: 0,
    culturePerTurn: 4,
  }),
  king_richards_crusade: makeBuilding({
    id: "king_richards_crusade",
    name: "King Richard's Crusade",
    genus: "great_wonder",
    techReq: "chivalry",
    obsoleteBy: "communism",
    buildCost: 300,
    upkeep: 0,
    culturePerTurn: 3,
  }),
  leonardos_workshop: makeBuilding({
    id: "leonardos_workshop",
    name: "Leonardo's Workshop",
    genus: "great_wonder",
    techReq: "invention",
    obsoleteBy: "combustion",
    buildCost: 500,
    upkeep: 0,
    culturePerTurn: 4,
  }),
  lighthouse: makeBuilding({
    id: "lighthouse",
    name: "Lighthouse",
    genus: "great_wonder",
    techReq: "map_making",
    obsoleteBy: "engineering",
    requiresAdjacentOcean: true,
    buildCost: 200,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  magellans_expedition: makeBuilding({
    id: "magellans_expedition",
    name: "Magellan's Expedition",
    genus: "great_wonder",
    techReq: "magnetism",
    obsoleteBy: "nuclear_power",
    requiresAdjacentOcean: true,
    buildCost: 400,
    upkeep: 0,
    culturePerTurn: 4,
  }),
  manhattan_project: makeBuilding({
    id: "manhattan_project",
    name: "Manhattan Project",
    genus: "great_wonder",
    techReq: "nuclear_fission",
    buildCost: 600,
    upkeep: 0,
    culturePerTurn: 6,
  }),
  marco_polos_embassy: makeBuilding({
    id: "marco_polos_embassy",
    name: "Marco Polo's Embassy",
    genus: "great_wonder",
    techReq: "trade",
    obsoleteBy: "democracy",
    buildCost: 200,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  michelangelos_chapel: makeBuilding({
    id: "michelangelos_chapel",
    name: "Michelangelo's Chapel",
    genus: "great_wonder",
    techReq: "monotheism",
    buildingReq: "cathedral",
    buildCost: 400,
    upkeep: 0,
    culturePerTurn: 4,
  }),
  mausoleum_of_mausolos: makeBuilding({
    id: "mausoleum_of_mausolos",
    name: "Mausoleum of Mausolos",
    genus: "great_wonder",
    techReq: "ceremonial_burial",
    obsoleteBy: "sanitation",
    buildCost: 200,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  statue_of_zeus: makeBuilding({
    id: "statue_of_zeus",
    name: "Statue of Zeus",
    genus: "great_wonder",
    techReq: "polytheism",
    obsoleteBy: "conscription",
    buildCost: 200,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  temple_of_artemis: makeBuilding({
    id: "temple_of_artemis",
    name: "Temple of Artemis",
    genus: "great_wonder",
    techReq: "mysticism",
    buildingReq: "temple",
    obsoleteBy: "theology",
    buildCost: 160,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  pyramids: makeBuilding({
    id: "pyramids",
    name: "Pyramids",
    genus: "great_wonder",
    techReq: "masonry",
    obsoleteBy: "railroad",
    buildCost: 250,
    upkeep: 0,
    culturePerTurn: 2,
  }),
  internet: makeBuilding({
    id: "internet",
    name: "Internet",
    genus: "great_wonder",
    techReq: "computers",
    buildingReq: "research_lab",
    buildCost: 600,
    upkeep: 0,
    culturePerTurn: 6,
  }),
  shakespeares_theatre: makeBuilding({
    id: "shakespeares_theatre",
    name: "Shakespeare's Theater",
    genus: "great_wonder",
    techReq: "sanitation",
    buildCost: 300,
    upkeep: 0,
    culturePerTurn: 3,
  }),
  statue_of_liberty: makeBuilding({
    id: "statue_of_liberty",
    name: "Statue of Liberty",
    genus: "great_wonder",
    techReq: "democracy",
    buildCost: 300,
    upkeep: 0,
    culturePerTurn: 4,
  }),
  sun_tzus_war_academy: makeBuilding({
    id: "sun_tzus_war_academy",
    name: "Sun Tzu's War Academy",
    genus: "great_wonder",
    techReq: "feudalism",
    obsoleteBy: "mobile_warfare",
    buildCost: 300,
    upkeep: 0,
    culturePerTurn: 3,
  }),
  united_nations: makeBuilding({
    id: "united_nations",
    name: "United Nations",
    genus: "great_wonder",
    techReq: "communism",
    buildCost: 450,
    upkeep: 0,
    culturePerTurn: 6,
  }),
  womens_suffrage: makeBuilding({
    id: "womens_suffrage",
    name: "Women's Suffrage",
    genus: "great_wonder",
    techReq: "conscription",
    buildCost: 450,
    upkeep: 0,
    culturePerTurn: 6,
  }),
  capitalization: makeBuilding({
    id: "capitalization",
    name: "Coinage",
    genus: "convert",
    techReq: null,
    buildCost: 999,
    upkeep: 0,
    isCapitalization: true,
  }),
};

export const ALL_BUILDING_IDS = Object.keys(BUILDINGS) as readonly BuildingId[];

/**
 * Freeciv `civ2civ3` city production rush-buy gold cost formula:
 * - Units: `2 * rem + floor((rem^2) / 20)`
 * - Improvements: `2 * rem`
 * - Wonders (Small or Great): `4 * rem`
 * - Doubled (2x) if `shieldStock === 0` OR on the first turn of a new production
 *   (making consecutive-turn double-buys more expensive even with shield rollover).
 */
export function getRushBuyCost(
  remainingShields: number,
  shieldStock: number,
  kind: "unit" | "improvement" | "wonder",
  isFirstProductionTurn = false,
): number {
  const rem = Math.max(0, remainingShields);
  if (rem === 0) return 0;

  let cost: number;
  if (kind === "unit") {
    cost = 2 * rem + Math.floor((rem * rem) / 20);
  } else if (kind === "wonder") {
    cost = 4 * rem;
  } else {
    cost = 2 * rem;
  }

  if (shieldStock <= 0 || isFirstProductionTurn) {
    cost *= 2;
  }
  return cost;
}
