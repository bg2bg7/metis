import type { BuildingId } from "../buildings";
import type { LoreEntry } from "./types";

export const BUILDING_LORE: Record<BuildingId, LoreEntry> = {
  airport: {
    tagline: "Runways and control towers turn a city into an aerial hub.",
    history:
      "Modern airfields with paved strips, hangars, and radar guidance allow squadrons to launch, refuel, and repair rapidly while moving personnel across continents in hours.",
    tip: "Produces veteran air units and repairs damaged aircraft stationed in the city.",
  },
  aqueduct: {
    tagline: "Gravity-fed stone channels bring fresh water to growing cities.",
    history:
      "Engineered arches and subterranean conduits carried mountain springs miles into urban fountains and baths, preventing drought and disease in densely populated districts.",
    tip: "Allows a city without adjacent river or lake water to grow past size 8.",
  },
  aqueduct_lake: {
    tagline: "Lakefront cisterns quench a rising metropolis at lower cost.",
    history:
      "Cities founded beside freshwater lakes needed only short canals and pumping basins rather than long mountain viaducts to supply clean drinking water.",
    tip: "Cheaper Aqueduct variant available to cities adjacent to a freshwater Lake.",
  },
  aqueduct_river: {
    tagline: "River intakes feed urban fountains with minimal stonework.",
    history:
      "Drawing directly from a flowing river simplified urban waterworks, letting riverside towns expand rapidly into regional capitals.",
    tip: "Cheaper Aqueduct variant available to cities adjacent to a River.",
  },
  bank: {
    tagline: "Vaults and ledgers multiply the wealth of thriving markets.",
    history:
      "Commercial banks pooled merchant deposits, extended credit, and financed regional trade, turning modest tax bases into formidable treasuries.",
    tip: "Adds +50% Tax and Luxury output (requires Marketplace).",
  },
  barracks: {
    tagline: "Drill grounds forge raw recruits into seasoned soldiers.",
    history:
      "Dedicated training yards, armories, and veteran instructors instilled formation discipline and weapon mastery before troops ever marched to the front.",
    tip: "Produces veteran land units and rapidly heals garrisoned land troops.",
  },
  barracks_ii: {
    tagline: "Musket drill and officer academies modernize the garrison.",
    history:
      "Early modern military academies standardized volley fire, bayonet tactics, and logistics as gunpowder replaced medieval levies.",
    tip: "Replaces obsolete Barracks after Gunpowder/Leadership to keep training veteran land units.",
  },
  barracks_iii: {
    tagline: "Mechanized proving grounds prepare troops for modern war.",
    history:
      "Twentieth-century training centers integrated armored maneuvers, radio coordination, and live-fire exercises to produce elite mechanized divisions.",
    tip: "Replaces obsolete Barracks II after Mobile Warfare for veteran modern ground forces.",
  },
  cathedral: {
    tagline: "Soaring vaults and stained glass lift the spirits of the faithful.",
    history:
      "Monumental houses of worship took generations to raise, serving as focal points of civic pride, music, scholarship, and spiritual solace.",
    tip: "Makes 3 unhappy citizens content (enhanced by Theology).",
  },
  city_walls: {
    tagline: "High ramparts turn a vulnerable town into a bastion.",
    history:
      "Battlements, gatehouses, and watchtowers gave defenders height and cover, forcing besiegers to bring siege engines or starve the garrison out.",
    tip: "Provides a major defense multiplier against non-siege land attackers.",
  },
  coastal_defense: {
    tagline: "Fortified shore batteries keep hostile fleets at bay.",
    history:
      "Casemated coastal guns and harbor forts guarded key ports against naval bombardment and amphibious raids from the age of sail through the dreadnought era.",
    tip: "Doubles city defense against attacking naval units.",
  },
  colosseum: {
    tagline: "Grand arenas unite the populace in spectacle and sport.",
    history:
      "Tiered stone amphitheaters hosted athletic contests, theater, and public celebrations that eased urban tension and showcased imperial splendor.",
    tip: "Makes 3 unhappy citizens content (4 with Electricity).",
  },
  courthouse: {
    tagline: "Impartial magistrates curb graft in distant provinces.",
    history:
      "Permanent halls of justice enforced codified law, audited tax collectors, and deterred local extortion across far-flung territories.",
    tip: "Halves corruption and waste, adds +1 content citizen under Democracy, and resists bribery.",
  },
  factory: {
    tagline: "Mechanized production lines multiply industrial output.",
    history:
      "Steam- and electric-driven factories concentrated skilled labor and heavy machinery under one roof, transforming cities into engines of manufacturing.",
    tip: "Adds +50% shield production (increases industrial pollution).",
  },
  granary: {
    tagline: "Sealed grain silos turn bumper crops into rapid population growth.",
    history:
      "Elevated, dry storehouses protected harvests from rot and pests, ensuring families had surplus food even in lean seasons.",
    tip: "Retains 50% of the city's food box upon growth—essential in early expansion cities.",
  },
  harbor: {
    tagline: "Piers and breakwaters open the bounty of the sea.",
    history:
      "Sheltered docks allowed fishing fleets and coastal merchants to operate year-round, turning ocean tiles into reliable sources of sustenance.",
    tip: "Adds +1 Food to every worked water tile in the city's radius.",
  },
  hydro_plant: {
    tagline: "Falling rivers generate clean, relentless industrial power.",
    history:
      "Turbines housed in concrete dams converted river current into electricity without burning coal, powering factories with minimal smoke.",
    tip: "Adds +25% shields with Factory (and +25% with Mfg. Plant) while reducing industrial pollution.",
  },
  library: {
    tagline: "Scrolls and codices concentrate a civilization's learning.",
    history:
      "From Nineveh and Alexandria to modern archives, libraries preserved treatises and gave scholars the foundation for new discoveries.",
    tip: "Adds +50% Science output and generates steady Culture.",
  },
  marketplace: {
    tagline: "Bustling stalls turn local surplus into coin and comfort.",
    history:
      "Organized town squares and merchant halls brought farmers, artisans, and traders together, boosting both civic revenue and everyday prosperity.",
    tip: "Adds +50% Tax and Luxury output; foundation for Banks and Stock Exchanges.",
  },
  mass_transit: {
    tagline: "Railways and subways clear the smog of crowded metropolises.",
    history:
      "Electric trams, commuter rail, and underground metro systems moved millions cleanly, curbing the emissions of sprawling industrial cities.",
    tip: "Eliminates population-based pollution in large late-game cities.",
  },
  mfg_plant: {
    tagline: "Automated heavy industry pushes output to its peak.",
    history:
      "Computer-assisted assembly halls and robotic tooling dramatically expanded precision manufacturing capacity for late-game infrastructure and space parts.",
    tip: "Adds another +50% shield production (requires Factory).",
  },
  nuclear_plant: {
    tagline: "Immense clean power—provided the city stays calm.",
    history:
      "Civilian nuclear reactors delivered vast electrical output without coal smoke, though public anxiety and meltdown risks demanded careful oversight.",
    tip: "High industrial power bonus with low pollution, like a Hydro Plant without needing a river.",
  },
  offshore_platform: {
    tagline: "Steel rigs harvest energy and minerals from the seabed.",
    history:
      "Anchored deep-water platforms extended industrial extraction beyond the coastline, bringing heavy production to maritime cities.",
    tip: "Adds +1 Shield to every worked ocean and deep ocean tile.",
  },
  palace: {
    tagline: "The ceremonial and administrative heart of your empire.",
    history:
      "Royal residences and ministries anchored imperial authority, projecting administrative order outward and inspiring loyalty across nearby provinces.",
    tip: "Designates your Capital, minimizing corruption and waste in surrounding cities.",
  },
  police_station: {
    tagline: "Civic order calms unrest during prolonged foreign wars.",
    history:
      "Professional municipal constabularies maintained public peace and helped democracies manage domestic dissent during wartime mobilization.",
    tip: "Reduces war weariness from aggressively deployed military units.",
  },
  port_facility: {
    tagline: "Drydocks and naval yards forge elite fleets.",
    history:
      "Specialized shipyards equipped with cranes, slipways, and gunnery schools produced battle-ready warships and rapidly refitted damaged hulls.",
    tip: "Produces veteran naval units and repairs ships docked in the city.",
  },
  power_plant: {
    tagline: "Coal-fired turbines supercharge factory floors.",
    history:
      "Thermal generating stations supplied abundant electricity to industrial districts, multiplying factory output at the cost of heavy soot.",
    tip: "Boosts Factory/Mfg. Plant shield output by +25% each, but increases pollution.",
  },
  recycling_center: {
    tagline: "Industrial recovery slashes smokestack emissions.",
    history:
      "Sorting plants and closed-loop smelters reclaimed scrap metal, glass, and chemicals before they could foul air and water.",
    tip: "Significantly reduces industrial pollution generated by city shields.",
  },
  research_lab: {
    tagline: "Dedicated laboratories push science into the future.",
    history:
      "Equipped with computers, clean rooms, and particle detectors, modern research institutes compressed decades of discovery into years.",
    tip: "Adds +50% Science output (requires University); required for Space Modules.",
  },
  sam_battery: {
    tagline: "Guided missiles turn city skies into a lethal web.",
    history:
      "Radar-directed surface-to-air batteries defended strategic centers against high-altitude bombers and fast jet strikes.",
    tip: "Doubles city defense against attacking air units.",
  },
  sdi_defense: {
    tagline: "Orbital and laser interceptors shield the city from atomic fire.",
    history:
      "Advanced missile-defense grids tracked ballistic warheads in flight, offering cities a crucial safeguard against nuclear devastation.",
    tip: "Intercepts incoming Nuclear attacks targeting the city and nearby tiles.",
  },
  sewer_system: {
    tagline: "Modern drainage unlocks true metropolitan scale.",
    history:
      "Pressurized water mains and subterranean treatment networks allowed nineteenth- and twentieth-century cities to grow into teeming millions.",
    tip: "Allows a city to grow past size 12 (requires Aqueduct).",
  },
  solar_plant: {
    tagline: "Sunlight converted directly into clean industrial power.",
    history:
      "Photovoltaic arrays and thermal collectors harvested renewable solar energy, powering modern factories without choking the atmosphere.",
    tip: "Provides Power Plant shield bonuses while cutting industrial pollution.",
  },
  space_component: {
    tagline: "Propulsion and fuel systems to drive a starship across the void.",
    history:
      "High-efficiency engines and cryogenic fuel tanks bridge the gulf between orbital assembly and interstellar transit.",
    tip: "Repeatable Space Race part (max 8); increases spaceship travel speed.",
  },
  space_module: {
    tagline: "Habitation, life support, and solar arrays for the voyage.",
    history:
      "Self-contained ecological habitats, power arrays, and cryo-bays keep colonists alive across light-years of empty space.",
    tip: "Repeatable Space Race part (max 4); increases launch success probability and capacity.",
  },
  space_structural: {
    tagline: "Lightweight alloy trusses form the starship's skeleton.",
    history:
      "Modular orbital frames bind propulsion, fuel, and habitation modules into a vessel capable of withstanding deep-space acceleration.",
    tip: "Repeatable Space Race part (max 16); provides the structural frame for Components and Modules.",
  },
  stock_exchange: {
    tagline: "Capital markets channel global finance through your city.",
    history:
      "Trading floors and clearinghouses mobilized immense investment, turning commercial hubs into financial superpowers.",
    tip: "Adds +50% Tax and Luxury output (requires Bank).",
  },
  super_highways: {
    tagline: "Multi-lane expressways accelerate regional commerce.",
    history:
      "Grade-separated motorways linked factories, ports, and suburbs, dramatically increasing trade velocity across developed terrain.",
    tip: "Adds +50% trade on tiles that already have Roads, Railroads, or Maglev.",
  },
  supermarket: {
    tagline: "Modern food distribution unlocks the bounty of Farmland.",
    history:
      "Refrigerated supply chains and large-scale markets connected industrialized farms directly to urban tables.",
    tip: "Enables the +50% Food bonus on worked Farmland tiles.",
  },
  temple: {
    tagline: "A quiet sanctuary steadies the heart of a growing town.",
    history:
      "Sacred precincts offered ritual, charity, and shared identity, easing social friction in early urban centers.",
    tip: "Makes 1 unhappy citizen content (2 with Mysticism unless under Communism).",
  },
  university: {
    tagline: "Halls of higher learning ignite scientific breakthroughs.",
    history:
      "Faculties of natural philosophy, medicine, and mathematics trained generations of thinkers who propelled empires into the modern era.",
    tip: "Adds +50% Science output (requires Library).",
  },
  pyramids: {
    tagline: "Monumental stone granaries preserve harvests across generations.",
    history:
      "Towering stepped tombs and royal storehouses demonstrated an empire's capacity to organize labor and safeguard grain surpluses against lean seasons.",
    tip: "Empire Small Wonder granting +25% food retained on city growth in all cities (stacks with Granaries, capped at 75%).",
  },
  colossus: {
    tagline: "A bronze titan straddling the harbor beckons the world's ships.",
    history:
      "Inspired by the famed statue of Helios at Rhodes, this towering monument symbolized maritime prosperity and drew merchants from every shore.",
    tip: "City Small Wonder granting +1 Trade on every worked tile in this city that already produces at least 1 Trade.",
  },
  appian_way: {
    tagline: "Paved imperial highways bind provinces and speed marching legions.",
    history:
      "Engineered with layered stone foundations and milestones, Rome's queen of roads carried commerce, couriers, and frontier engineers across the peninsula.",
    tip: "Empire Small Wonder: Workers build roads and forts 2x faster (-50% turns, min 1); +1 Trade on roaded worked tiles in its home city.",
  },
  heroic_epic: {
    tagline: "Songs of legendary deeds steel new recruits for the battlefield.",
    history:
      "Recited in barracks and public squares, foundational epics forged a martial identity that drew volunteers and hardened regiments before their first campaign.",
    tip: "City Small Wonder: +50% shield production toward military units in this city; military units trained here start with +1 veteran promotion.",
  },
  forbidden_palace: {
    tagline: "A second imperial seat brings order to distant provinces.",
    history:
      "Regional courts and grand administrative palaces allowed sprawling empires to govern far-flung frontiers without losing revenue and shields to distance.",
    tip: "Empire Small Wonder acting as a second capital for distance-based corruption and waste calculations.",
  },
  copernicus: {
    tagline: "Lenses aimed at the stars redefine the cosmos.",
    history:
      "Dedicated astronomical observatories overturned ancient dogma through patient measurement, becoming beacons of Renaissance scientific prestige.",
    tip: "City Small Wonder granting +100% base Science output in this city.",
  },
  citadel_aleppo: {
    tagline: "Concentric stone bastions defy siege engines and saboteurs alike.",
    history:
      "Crowning a steep fortified hill with deep glacis walls, iron gates, and subterranean cisterns, the Citadel of Aleppo withstood centuries of assault.",
    tip: "City Small Wonder: 3x city land defense (replaces City Walls), garrisoned units are immune to siege bombardment, and City Walls are immune to Spy sabotage.",
  },
  marco_polo: {
    tagline: "Merchant envoys weave caravan networks and frontier watchposts.",
    history:
      "Long-distance commercial missions opened lucrative trade routes across continents while returning invaluable intelligence on neighboring realms.",
    tip: "Empire Small Wonder: +25% Trade in all cities; +1 vision range on all border cities and garrisoned Forts.",
  },
  adam_smith: {
    tagline: "Free enterprise subsidizes the upkeep of civic institutions.",
    history:
      "Named for the Scottish pioneer of political economy, this great trading house streamlined logistics so efficiently that civic infrastructure cost less to maintain.",
    tip: "Empire Small Wonder reducing gold upkeep by 1 per turn on every building empire-wide (buildings costing <= 1 become free).",
  },
  military_academy: {
    tagline: "A permanent staff college professionalizes the entire officer corps.",
    history:
      "Formal academies standardized tactics, logistics, and weapons modernization, allowing armies to refit obsolete regiments at a fraction of the cost.",
    tip: "Empire Small Wonder: all newly trained military units empire-wide start with +1 veteran promotion; -50% gold cost for unit upgrades.",
  },
  intelligence_agency: {
    tagline: "Cryptographers and field operatives guard state secrets and read enemy intent.",
    history:
      "Centralized intelligence bureaus trained elite spies, disrupted foreign sabotage rings, and compiled dossiers on rival governments and troop dispositions.",
    tip: "Empire Small Wonder: newly trained Spies start with +1 veteran level, +50% counter-espionage defense, automatic embassies with contacted civs, and reveals visible enemy unit posture.",
  },
  ironworks: {
    tagline: "Blast furnaces and rolling mills forge an industrial powerhouse.",
    history:
      "Concentrating coal, iron ore, and steam-driven foundries in a single district multiplied heavy manufacturing output to unprecedented scale.",
    tip: "City Small Wonder granting +100% base Shield production in this city.",
  },
  capitalization: {
    tagline: "Direct industrial capacity straight into the national treasury.",
    history:
      "When a city has built all the infrastructure and armies it needs, its workshops can mint coin and fulfill commercial contracts directly.",
    tip: "Repeatable city project converting 100% of net shields into Gold each turn.",
  },
};
