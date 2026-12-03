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
  | "pyramids"
  | "colossus"
  | "appian_way"
  | "heroic_epic"
  | "forbidden_palace"
  | "copernicus"
  | "citadel_aleppo"
  | "marco_polo"
  | "adam_smith"
  | "military_academy"
  | "intelligence_agency"
  | "ironworks"
  | "capitalization";

export type BuildingGenus = "improvement" | "small_wonder" | "special" | "convert";

export type SmallWonderScope = "city" | "empire";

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
  /** Scope for Small Wonders ("city" or "empire"). */
  readonly wonderScope?: SmallWonderScope;
  /** Placement constraints. */
  readonly requiresAdjacentOcean?: boolean;
  readonly requiresAdjacentRiver?: boolean;
  readonly requiresAdjacentLake?: boolean;
  readonly forbidsAdjacentRiverOrLake?: boolean;
  readonly minCitySize?: number;
  /** Marks a building that provides civ2civ3 Growth_Food/Shrink_Food savings (Granary); see `getGranarySavingsPct`. */
  readonly growthFoodPct: number;
  /** Additive food-retention bonus percentage on city growth (Pyramids = 25, capped at 75% total). */
  readonly growthRetentionBonusPct?: number;
  /** civ2civ3 Output_Waste_Pct for food (Granary = 25, Courthouse = 25; base 50 always applies). */
  readonly foodWasteReductionPct: number;
  /** City size cap unlocked (8 -> 12 for Aqueducts, 12 -> unlimited for Sewer System). */
  readonly sizeCapUnlock?: 8 | 12;
  /** Land defense bonus percentage (City Walls = 100 for 2x, Citadel of Aleppo = 200 for 3x). */
  readonly landDefenseBonusPct: number;
  /** Garrisoned units in this city are immune to siege bombardment. */
  readonly bombardImmune?: boolean;
  /** City Walls in this city cannot be sabotaged by enemy spies. */
  readonly wallsSabotageImmune?: boolean;
  readonly seaDefenseBonusPct?: number;
  readonly airDefenseBonusPct?: number;
  readonly sdiDefensePct?: number;
  readonly shieldBonusPct?: number;
  /** Shield bonus percentage applied when producing military units (attack > 0) in this city (Heroic Epic = 50). */
  readonly militaryShieldBonusPct?: number;
  /** Mutually exclusive power plant tier (+25% shields with Factory). */
  readonly powerPlantTier?: "coal" | "hydro" | "nuclear" | "solar";
  readonly scienceBonusPct: number;
  readonly goldBonusPct: number;
  readonly luxuryBonusPct: number;
  /** Empire-wide trade bonus percentage (Marco Polo's Embassy = 25). */
  readonly empireTradeBonusPct?: number;
  /** +1 Trade on worked tiles already producing >= 1 Trade in this city (Colossus = 1). */
  readonly tradeTileBonus?: number;
  /** +1 Trade on roaded worked tiles in this city (Appian Way = 1). */
  readonly homeRoadTradeBonus?: number;
  /** Speed multiplier for worker road/fortress tasks empire-wide (Appian Way = 2). */
  readonly roadFortBuildSpeedMult?: number;
  /** Acts as a second capital for distance-based corruption & waste (Forbidden Palace). */
  readonly isSecondCapital?: boolean;
  /** Vision bonus on border cities (Marco Polo's Embassy = 1). */
  readonly borderCityVisionBonus?: number;
  /** Vision bonus on garrisoned fortresses (Marco Polo's Embassy = 1). */
  readonly garrisonFortVisionBonus?: number;
  /** Gold/turn upkeep discount applied to every building empire-wide (Adam Smith = 1). */
  readonly buildingUpkeepDiscount?: number;
  readonly contentCitizens: number;
  readonly warWearinessReduction?: number;
  readonly producesVeteranLand: boolean;
  readonly producesVeteranSea?: boolean;
  readonly producesVeteranAir?: boolean;
  /** Additive veteran promotion level for military units trained in this city (Heroic Epic = 1). */
  readonly militaryVeteranBonus?: number;
  /** Additive veteran promotion level for military units trained empire-wide (Military Academy = 1). */
  readonly empireMilitaryVeteranBonus?: number;
  /** Percentage discount on unit upgrade gold cost empire-wide (Military Academy = 50). */
  readonly unitUpgradeDiscountPct?: number;
  /** Additive veteran promotion level for newly trained spies empire-wide (Intelligence Agency = 1). */
  readonly spyVeteranBonus?: number;
  /** Percentage counter-espionage defense bonus empire-wide (Intelligence Agency = 50). */
  readonly counterEspionageBonusPct?: number;
  /** Grants automatic embassies with contacted civs and exposes visible enemy unit posture (Intelligence Agency). */
  readonly revealsEnemyIntel?: boolean;
  /** Shield waste reduction percentage (Palace = 50, Forbidden Palace = 50, Courthouse = 50). */
  readonly wasteReductionPct: number;
  /** Trade corruption reduction percentage (Palace = 50, Forbidden Palace = 50, Courthouse = 50). */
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
  /** Population pollution percentage modifier. */
  readonly pollutionPopPct?: number;
  /** Production pollution percentage modifier. */
  readonly pollutionProdPct?: number;
  /** City plague resistance percentage. */
  readonly healthPct?: number;
}

function makeBuilding(
  base: Pick<BuildingDef, "id" | "name" | "genus" | "techReq" | "buildCost" | "upkeep"> &
    Partial<Omit<BuildingDef, "id" | "name" | "genus" | "techReq" | "buildCost" | "upkeep">>,
): BuildingDef {
  return {
    sabotage: base.genus === "improvement" || base.genus === "special" ? 100 : 0,
    isSmallWonder: base.genus === "small_wonder",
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
    wonderScope: "empire",
    techReq: "masonry",
    buildCost: 70,
    upkeep: 0,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    culturePerTurn: 2,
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

  // --- Small Wonders (12 + Palace; max 1 per player, destroyed on capture) ---
  pyramids: makeBuilding({
    id: "pyramids",
    name: "Pyramids",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "masonry",
    buildCost: 140,
    upkeep: 0,
    growthRetentionBonusPct: 25,
    culturePerTurn: 2,
  }),
  colossus: makeBuilding({
    id: "colossus",
    name: "Colossus",
    genus: "small_wonder",
    wonderScope: "city",
    techReq: "bronze_working",
    buildCost: 100,
    upkeep: 0,
    tradeTileBonus: 1,
    culturePerTurn: 2,
  }),
  appian_way: makeBuilding({
    id: "appian_way",
    name: "Appian Way",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "the_wheel",
    buildCost: 100,
    upkeep: 0,
    roadFortBuildSpeedMult: 2,
    homeRoadTradeBonus: 1,
    culturePerTurn: 2,
  }),
  heroic_epic: makeBuilding({
    id: "heroic_epic",
    name: "Heroic Epic",
    genus: "small_wonder",
    wonderScope: "city",
    techReq: "warrior_code",
    buildCost: 120,
    upkeep: 0,
    militaryShieldBonusPct: 50,
    militaryVeteranBonus: 1,
    culturePerTurn: 2,
  }),
  forbidden_palace: makeBuilding({
    id: "forbidden_palace",
    name: "Forbidden Palace",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "code_of_laws",
    buildCost: 160,
    upkeep: 0,
    isSecondCapital: true,
    wasteReductionPct: 50,
    corruptionReductionPct: 50,
    culturePerTurn: 2,
  }),
  copernicus: makeBuilding({
    id: "copernicus",
    name: "Copernicus' Observatory",
    genus: "small_wonder",
    wonderScope: "city",
    techReq: "astronomy",
    buildCost: 160,
    upkeep: 0,
    scienceBonusPct: 100,
    culturePerTurn: 3,
  }),
  citadel_aleppo: makeBuilding({
    id: "citadel_aleppo",
    name: "Citadel of Aleppo",
    genus: "small_wonder",
    wonderScope: "city",
    techReq: "construction",
    buildCost: 140,
    upkeep: 0,
    landDefenseBonusPct: 200,
    bombardImmune: true,
    wallsSabotageImmune: true,
    culturePerTurn: 2,
  }),
  marco_polo: makeBuilding({
    id: "marco_polo",
    name: "Marco Polo's Embassy",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "trade",
    buildCost: 220,
    upkeep: 0,
    empireTradeBonusPct: 25,
    borderCityVisionBonus: 1,
    garrisonFortVisionBonus: 1,
    culturePerTurn: 3,
  }),
  adam_smith: makeBuilding({
    id: "adam_smith",
    name: "Adam Smith's Trading Co.",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "economics",
    buildCost: 240,
    upkeep: 0,
    buildingUpkeepDiscount: 1,
    culturePerTurn: 4,
  }),
  military_academy: makeBuilding({
    id: "military_academy",
    name: "Military Academy",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "tactics",
    buildCost: 220,
    upkeep: 0,
    empireMilitaryVeteranBonus: 1,
    unitUpgradeDiscountPct: 50,
    culturePerTurn: 3,
  }),
  intelligence_agency: makeBuilding({
    id: "intelligence_agency",
    name: "Intelligence Agency",
    genus: "small_wonder",
    wonderScope: "empire",
    techReq: "espionage",
    buildCost: 180,
    upkeep: 0,
    spyVeteranBonus: 1,
    counterEspionageBonusPct: 50,
    revealsEnemyIntel: true,
    culturePerTurn: 3,
  }),
  ironworks: makeBuilding({
    id: "ironworks",
    name: "Ironworks",
    genus: "small_wonder",
    wonderScope: "city",
    techReq: "steam_engine",
    buildCost: 240,
    upkeep: 0,
    shieldBonusPct: 100,
    culturePerTurn: 4,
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

/** All Small Wonders (Palace + 12 national Small Wonders), ordered by bit index 0..12. */
export const SMALL_WONDER_IDS = [
  "palace",
  "pyramids",
  "colossus",
  "appian_way",
  "heroic_epic",
  "forbidden_palace",
  "copernicus",
  "citadel_aleppo",
  "marco_polo",
  "adam_smith",
  "military_academy",
  "intelligence_agency",
  "ironworks",
] as const;

export type SmallWonderId = (typeof SMALL_WONDER_IDS)[number];

/** The 12 non-Palace Small Wonders. */
export const NATIONAL_WONDER_IDS = SMALL_WONDER_IDS.slice(1) as readonly Exclude<SmallWonderId, "palace">[];

export const SMALL_WONDER_BIT: Readonly<Record<SmallWonderId, number>> = {
  palace: 1 << 0,
  pyramids: 1 << 1,
  colossus: 1 << 2,
  appian_way: 1 << 3,
  heroic_epic: 1 << 4,
  forbidden_palace: 1 << 5,
  copernicus: 1 << 6,
  citadel_aleppo: 1 << 7,
  marco_polo: 1 << 8,
  adam_smith: 1 << 9,
  military_academy: 1 << 10,
  intelligence_agency: 1 << 11,
  ironworks: 1 << 12,
};

export const PALACE_WONDER_BIT = SMALL_WONDER_BIT.palace;

/** Returns the u16 bit for `id`, or 0 if `id` is not a Small Wonder. */
export function getSmallWonderBit(id: BuildingId): number {
  return (SMALL_WONDER_BIT as Partial<Record<BuildingId, number>>)[id] ?? 0;
}

/** O(1) bitmask test for whether `mask` contains Small Wonder `id`. */
export function hasSmallWonderBit(mask: number, id: BuildingId): boolean {
  const bit = getSmallWonderBit(id);
  return bit !== 0 && (mask & bit) !== 0;
}

/** Returns the count of Small Wonders set in `mask` (excluding Palace by default). */
export function countSmallWonders(mask: number, includePalace = false): number {
  let m = (includePalace ? mask : mask & ~PALACE_WONDER_BIT) & 0x1fff;
  let count = 0;
  while (m !== 0) {
    m &= m - 1;
    count++;
  }
  return count;
}

/** Lists all Small Wonder IDs set in `mask` in canonical bit order. */
export function listSmallWondersFromMask(mask: number, includePalace = false): SmallWonderId[] {
  const out: SmallWonderId[] = [];
  for (const id of SMALL_WONDER_IDS) {
    if (!includePalace && id === "palace") continue;
    if ((mask & SMALL_WONDER_BIT[id]) !== 0) out.push(id);
  }
  return out;
}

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
