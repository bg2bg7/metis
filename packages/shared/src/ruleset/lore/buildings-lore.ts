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
  ecclesiastical_palace: {
    tagline: "A second seat of administration steadies distant provinces.",
    history:
      "Regional courts and sacred centers of authority allowed sprawling empires to govern far-flung frontiers without losing revenue to distance.",
    tip: "Small Wonder acting as a secondary capital for corruption and waste calculations.",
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
  apollo_program: {
    tagline: "One giant leap opens the race to Alpha Centauri.",
    history:
      "Mobilizing a nation's finest engineers, astrophysicists, and factories proved humanity could build vessels capable of escaping Earth's gravity well.",
    tip: "Small Wonder that unlocks Space Structural, Component, and Module construction.",
  },
  asmiths_trading_co: {
    tagline: "Free enterprise subsidizes the upkeep of civic commerce.",
    history:
      "Named for the Scottish pioneer of political economy, this great trading house streamlined logistics so efficiently that small civic institutions paid for themselves.",
    tip: "Great Wonder that waives gold upkeep on all buildings costing 1 gold per turn.",
  },
  colossus: {
    tagline: "A bronze titan straddling the harbor beckons the world's ships.",
    history:
      "Inspired by the famed statue of Helios at Rhodes, this towering monument symbolized maritime prosperity and drew merchants from every shore.",
    tip: "Great Wonder granting +1 Trade on every worked tile in its city that produces at least 1 trade.",
  },
  copernicus_observatory: {
    tagline: "Lenses aimed at the stars redefine the cosmos.",
    history:
      "Dedicated astronomical observatories overturned ancient dogma through patient measurement, becoming beacons of Renaissance scientific prestige.",
    tip: "Great Wonder granting +100% Science output in its city.",
  },
  cure_for_cancer: {
    tagline: "Conquering humanity's deadliest malady brings worldwide relief.",
    history:
      "Breakthrough genetic and clinical therapies eradicated a scourge feared across generations, uplifting morale in every city of the realm.",
    tip: "Great Wonder granting +1 content citizen in every city of your empire.",
  },
  darwins_voyage: {
    tagline: "A naturalist's expedition unlocks the engine of evolution.",
    history:
      "Charting flora and fauna across distant archipelagos yielded insights into natural selection that energized every branch of modern science.",
    tip: "Great Wonder that immediately grants 2 free technologies upon completion.",
  },
  eiffel_tower: {
    tagline: "An iron lattice soaring above the skyline proclaims industrial mastery.",
    history:
      "Built to showcase structural steel and engineering boldness, this iconic tower captivated foreign envoys and citizens alike.",
    tip: "Great Wonder generating strong Culture and diplomatic prestige.",
  },
  great_library: {
    tagline: "Every scroll in the known world gathered beneath one roof.",
    history:
      "Like ancient Alexandria's fabled archive, this institution collected treatises from every visiting ship and caravan, keeping its owners abreast of foreign breakthroughs.",
    tip: "Great Wonder granting automatic free techs already known by multiple rival civilizations.",
  },
  great_wall: {
    tagline: "Stone ramparts snaking across the frontier hold raiders at bay.",
    history:
      "Fortified border walls, beacon towers, and garrison gates protected settled river valleys from nomadic incursions for centuries.",
    tip: "Great Wonder granting City Walls defense to all your cities against land units and barbarians.",
  },
  hanging_gardens: {
    tagline: "Terraced greenery blooming in the desert delights the empire.",
    history:
      "Engineered pumps lifted water to lush rooftop gardens, turning an arid capital into a living jewel celebrated across the ancient world.",
    tip: "Great Wonder granting +1 happy citizen empire-wide (and extra happiness in its city).",
  },
  hoover_dam: {
    tagline: "Taming a mighty canyon powers an entire continent.",
    history:
      "A triumph of concrete engineering and hydroelectric generation, this colossal dam delivered clean electricity to factories across the nation.",
    tip: "Great Wonder acting as a clean Hydro Plant in every city on its continent.",
  },
  isaac_newtons_college: {
    tagline: "Principia's legacy turns a university town into a scientific capital.",
    history:
      "Centers of mathematical physics inspired by Newton's laws drew the sharpest minds of the Enlightenment to push human knowledge forward.",
    tip: "Great Wonder granting +100% Science output in its city.",
  },
  js_bachs_cathedral: {
    tagline: "Sublime counterpoint brings harmony to every city in the realm.",
    history:
      "Sacred music composed for grand pipe organs transcended regional divides, soothing unrest and enriching cultural life across the nation.",
    tip: "Great Wonder making 2 unhappy citizens content in every city.",
  },
  king_richards_crusade: {
    tagline: "Royal mobilization spurs workshops and mines to feverish output.",
    history:
      "Grand military and civic enterprises rallied artisans, smiths, and laborers around a shared cause, briefly multiplying local industrial productivity.",
    tip: "Great Wonder adding +1 Shield on every worked tile in its city until Industrialization.",
  },
  leonardos_workshop: {
    tagline: "A master polymath's studio keeps armies perpetually modernized.",
    history:
      "Blending engineering sketches, metallurgy, and optics, this legendary workshop continually retrofitted aging equipment to the latest standard.",
    tip: "Great Wonder that automatically upgrades one obsolete unit per turn for free.",
  },
  lighthouse: {
    tagline: "A burning beacon guides fragile hulls safely across the deep.",
    history:
      "Modeled on the Pharos of Alexandria, a towering coastal flame let ancient sailors navigate treacherous currents and venture beyond sight of land.",
    tip: "Great Wonder granting +1 sea movement and allowing Triremes to cross Deep Ocean safely.",
  },
  magellans_expedition: {
    tagline: "Circumnavigating the globe proves the oceans belong to the bold.",
    history:
      "Mapping the straits and trade winds around the entire planet gave maritime nations unmatched speed and confidence on every sea.",
    tip: "Great Wonder granting +2 movement points to all your naval units.",
  },
  manhattan_project: {
    tagline: "The secret of the atom forever alters the balance of power.",
    history:
      "A crash program uniting physicists and industrial plants produced the first atomic device, ushering all nations into the nuclear era.",
    tip: "Great Wonder that unlocks Nuclear weapon construction.",
  },
  marco_polos_embassy: {
    tagline: "Envoys and travelogues open diplomatic doors across the world.",
    history:
      "Intrepid merchants returning from distant courts brought back vital intelligence on foreign rulers, sciences, and trade opportunities.",
    tip: "Great Wonder establishing instant embassies with every civilization.",
  },
  michelangelos_chapel: {
    tagline: "Frescoed ceilings elevate faith into immortal art.",
    history:
      "Masterworks of Renaissance sculpture and painting inspired awe across Christendom, echoing the calming power of grand cathedrals everywhere.",
    tip: "Great Wonder providing the happiness effect of a Cathedral in every city.",
  },
  mausoleum_of_mausolos: {
    tagline: "A marble tomb so grand it gave its name to all monuments after.",
    history:
      "Built at Halicarnassus with towering colonnades and sculpted friezes, this tomb bolstered civic reverence and deterred enemy subversion.",
    tip: "Great Wonder boosting happiness with City Walls/Courthouses and protecting cities from revolt.",
  },
  statue_of_zeus: {
    tagline: "The king of the gods enthroned in ivory and gold steadies wartime resolve.",
    history:
      "Towering inside the sanctuary at Olympia, this colossal statue projected martial majesty and reminded citizens why their armies marched.",
    tip: "Great Wonder reducing war weariness across your empire.",
  },
  temple_of_artemis: {
    tagline: "A forest of marble columns amplifies devotion in every sanctuary.",
    history:
      "Rebuilt in gleaming stone at Ephesus, the great temple drew pilgrims from across the Mediterranean and strengthened religious civic life.",
    tip: "Great Wonder granting extra happiness from every Temple in your empire.",
  },
  pyramids: {
    tagline: "Eternal geometric tombs testify to organized agrarian abundance.",
    history:
      "Raising millions of limestone blocks required meticulous food logistics and central administration, perfecting granary management across the kingdom.",
    tip: "Great Wonder granting a free Granary effect in every city.",
  },
  internet: {
    tagline: "A planetary web of networks shares knowledge at the speed of light.",
    history:
      "Packet-switched fiber and satellite links bound universities, cities, and citizens into a single real-time archive of human civilization.",
    tip: "Great Wonder revealing global tech progress and supercharging late-game science/culture.",
  },
  shakespeares_theatre: {
    tagline: "Immortal drama turns a bustling city into a haven of joy.",
    history:
      "Playhouses open to nobles and groundlings alike celebrated wit, tragedy, and history, keeping even the largest metropolis content.",
    tip: "Great Wonder eliminating unhappiness in its host city.",
  },
  statue_of_liberty: {
    tagline: "A torch raised high proclaims freedom from old chains.",
    history:
      "Gifted as a monument to constitutional liberty, this colossus symbolized peaceful political transitions without the chaos of revolution.",
    tip: "Great Wonder allowing instant government switches with zero turns of Anarchy.",
  },
  sun_tzus_war_academy: {
    tagline: "The Art of War shapes every garrison into a disciplined force.",
    history:
      "Codifying strategy, logistics, and terrain mastery, this famed academy ensured every regiment entered battle thoroughly drilled.",
    tip: "Great Wonder providing veteran status to all newly trained land units.",
  },
  united_nations: {
    tagline: "An assembly of nations strives to bind war with diplomacy.",
    history:
      "Born from the ashes of global conflict, this international forum promoted mediation, peace treaties, and collective security.",
    tip: "Great Wonder aiding diplomatic relations and healing units across your realm.",
  },
  womens_suffrage: {
    tagline: "Full civic participation strengthens the home front.",
    history:
      "Extending the franchise to all citizens deepened democratic legitimacy and sustained civic morale even through demanding conflicts.",
    tip: "Great Wonder acting as a Police Station in every city to curb war weariness.",
  },
  capitalization: {
    tagline: "Direct industrial capacity straight into the national treasury.",
    history:
      "When a city has built all the infrastructure and armies it needs, its workshops can mint coin and fulfill commercial contracts directly.",
    tip: "Repeatable city project converting 100% of net shields into Gold each turn.",
  },
};
