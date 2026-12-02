import type { UnitTypeId } from "../units";
import type { LoreEntry } from "./types";

export const UNIT_LORE: Record<UnitTypeId, LoreEntry> = {
  settlers: {
    tagline: "Pioneers carrying the seeds of a new city into the wilderness.",
    history:
      "Equipped with tools, livestock, and seed grain, frontier colonists cleared forests and raised stockades to claim fertile valleys for their homeland.",
    tip: "Founds a new city (costs 2 population when built); protect them from barbarians and rivals.",
  },
  migrants: {
    tagline: "Displaced families seeking a fresh start in another town.",
    history:
      "Internal migration shifted laborers from crowded heartlands to developing frontier settlements, balancing regional growth.",
    tip: "Can join an existing city to add population without founding a new settlement.",
  },
  workers: {
    tagline: "The tireless hands that turn raw wilderness into thriving countryside.",
    history:
      "Road builders, ditch diggers, and miners carved the infrastructure that fed growing cities and kept armies supplied.",
    tip: "Builds Roads, Irrigation, Mines, Railroads, and Fortresses; can be automated with [Z].",
  },
  engineers: {
    tagline: "Modern heavy equipment reshapes mountains and swamps alike.",
    history:
      "Armed with bulldozers, explosives, and surveying instruments, engineering corps built railroads, maglevs, and terraforming projects at double speed.",
    tip: "Works at 2x Worker speed and can transform terrain types (e.g., Swamp to Grassland).",
  },
  warriors: {
    tagline: "Club, spear, and courage—the earliest defenders of the hearth.",
    history:
      "Before bronze and iron, tribal bands armed with stone axes and wooden shields guarded villages and scouted neighboring valleys.",
    tip: "Cheap early garrison and explorer available from turn 1.",
  },
  phalanx: {
    tagline: "A wall of bronze shields and leveled spears.",
    history:
      "Tightly packed infantry formations anchored ancient battlefields, presenting an impenetrable hedge of spearpoints to frontal assaults.",
    tip: "Premier early city defender unlocked by Bronze Working.",
  },
  archers: {
    tagline: "Volleys of fletched shafts break charges before they close.",
    history: "Composite and recurve bows gave ancient armies ranged punch in both open skirmishes and rampart defense.",
    tip: "Strong early offense and solid hill/city defense.",
  },
  legion: {
    tagline: "Disciplined iron infantry that built and held an empire.",
    history:
      "Armed with heavy javelins, short swords, and tower shields, iron-clad heavy infantry crushed lighter formations in close quarters.",
    tip: "Dominant ancient-era assault infantry unlocked by Iron Working.",
  },
  pikemen: {
    tagline: "Long ash shafts stop thundering cavalry cold.",
    history:
      "Dense squares of pikemen ended the unchallenged supremacy of medieval knights, turning armored charges into bloody stalemates.",
    tip: "Gains a defensive bonus against mounted units.",
  },
  musketeers: {
    tagline: "Disciplined volleys of lead and smoke rule the Renaissance field.",
    history:
      "Matchlock and flintlock formations paired firepower with steady drill, anchoring both fortress garrisons and expeditionary armies.",
    tip: "Reliable gunpowder-era defender bridging medieval and industrial warfare.",
  },
  riflemen: {
    tagline: "Rifled barrels bring lethal accuracy at long range.",
    history:
      "Minie balls and breech-loading rifles multiplied infantry stopping power, making frontal assaults across open ground perilous.",
    tip: "Sturdy industrial-era garrison unit unlocked by Conscription.",
  },
  alpine_troops: {
    tagline: "Mountaineers who treat cliffs and forests as open highways.",
    history:
      "Specialized light infantry trained in winter and highland warfare outflanked entrenched foes across terrain others deemed impassable.",
    tip: "Ignores terrain movement penalties (all land tiles cost 1/3 move).",
  },
  partisan: {
    tagline: "Irregular fighters striking from the shadows of occupied lands.",
    history: "Local resistance bands used hidden trails, ambushes, and sabotage to bleed occupying armies dry.",
    tip: "Ignores terrain movement costs and spawns around captured cities once Guerilla Warfare is known.",
  },
  fanatics: {
    tagline: "Zealous levies who fight without fear and ask no pay.",
    history:
      "Driven by absolute ideological or religious fervor, irregular zealots bolstered fundamentalist realms at minimal economic cost.",
    tip: "Only buildable under Fundamentalism; requires zero upkeep.",
  },
  marines: {
    tagline: "First on the beach under fire, trained for amphibious assault.",
    history:
      "Naval infantry specialized in storming defended ports and island strongholds straight from landing craft.",
    tip: "Can attack coastal cities and units directly from naval transports.",
  },
  paratroopers: {
    tagline: "Dropping from the sky behind enemy lines to seize key ground.",
    history:
      "Airborne divisions bypassed fortified fronts, capturing bridges, airfields, and mountain passes before defenders could react.",
    tip: "Can paradrop from friendly cities or airbases onto distant tiles.",
  },
  mech_inf: {
    tagline: "Armored carriers and heavy weapons forge an immovable line.",
    history:
      "Infantry fighting vehicles combined troop protection, anti-tank missiles, and highway speed to hold ground alongside tank divisions.",
    tip: "Top-tier late-game defensive unit with high movement and hitpoints.",
  },
  horsemen: {
    tagline: "Swift riders raiding supply lines and scouting distant horizons.",
    history:
      "Light ancient cavalry excelled at reconnaissance, pursuing broken foes, and striking undefended border towns.",
    tip: "Fast 2-move ancient unit great for scouting and flanking.",
  },
  chariot: {
    tagline: "Bronze-wheeled thunder charging across open plains.",
    history:
      "Two-wheeled war carts pulled by teams of horses delivered shock firepower across Bronze Age battlefields.",
    tip: "High early attack strength with 2 movement; vulnerable on defense.",
  },
  elephants: {
    tagline: "Living war towers that shatter enemy morale on impact.",
    history: "Armored war elephants terrified infantry and horses alike across India, Persia, and the Mediterranean.",
    tip: "Hard-hitting classical shock unit unlocked by Polytheism.",
  },
  crusaders: {
    tagline: "Armored zealots riding under sacred banners.",
    history: "Military orders combined heavy cavalry shock with fervent discipline on far-flung campaigns.",
    tip: "Powerful medieval attacker unlocked by Monotheism.",
  },
  knights: {
    tagline: "Plate-armored lancers—the apex of medieval shock warfare.",
    history:
      "Mounted on bred warhorses and clad in articulated steel, knights dominated open-field battles until gunpowder and pikes arrived.",
    tip: "Fast, durable medieval offensive backbone.",
  },
  dragoons: {
    tagline: "Mounted firearms bring speed and volley fire together.",
    history:
      "Early modern dragoons rode rapidly to key positions and fought with carbines and sabers, bridging knights and modern cavalry.",
    tip: "Fast Renaissance attacker unlocked by Leadership.",
  },
  cavalry: {
    tagline: "Sabers and repeating carbines exploit every gap in the line.",
    history:
      "Nineteenth-century cavalry raided deep behind enemy fronts and shattered weakened artillery and rifle formations.",
    tip: "High-speed industrial offensive unit unlocked by Tactics.",
  },
  armor: {
    tagline: "Heavy steel, tracks, and cannon—the spearhead of modern war.",
    history:
      "Main battle tanks combined thick sloped armor, high-velocity guns, and cross-country speed to punch through fortified fronts.",
    tip: "Premier late-game land attacker with 3 movement points.",
  },
  catapult: {
    tagline: "Torsion-flung boulders batter walls and soften stubborn garrisons.",
    history:
      "Ancient siege engines hurled stones and incendiaries over ramparts, forcing defenders from cover before the assault.",
    tip: "Bombards enemy stacks from range without risking counter-fire, weakening defenders before melee.",
  },
  cannon: {
    tagline: "Cast-iron thunder reduces medieval fortresses to rubble.",
    history: "Gunpowder field and siege pieces ended the era of high stone walls, blasting breaches from afar.",
    tip: "Strong Renaissance bombardment unit unlocked by Metallurgy.",
  },
  artillery: {
    tagline: "Long-range rifled guns dominate the industrial battlefield.",
    history:
      "Indirect-fire howitzers and steel field guns rained high-explosive shells on trenches and cities miles away.",
    tip: "Heavy industrial bombardment unit; pair with Riflemen or Cavalry.",
  },
  howitzer: {
    tagline: "Self-propelled heavy ordnance obliterates fortified positions.",
    history:
      "Modern mobile artillery combined massive caliber shells with rapid redeployment, crushing even entrenched armor and bunkers.",
    tip: "Devastating late-game siege unit that ignores City Walls.",
  },
  fighter: {
    tagline: "Agile interceptors contesting command of the skies.",
    history:
      "High-speed fighters patrolled airspace, escorted bombers, and shot down hostile aircraft before they could strike cities.",
    tip: "Intercepts enemy air attacks; must return to a city, airbase, or carrier before fuel runs out.",
  },
  bomber: {
    tagline: "Heavy wings delivering strategic payloads deep behind the front.",
    history:
      "Long-range bombers struck troop concentrations, rail hubs, and naval task forces far beyond artillery range.",
    tip: "Powerful air-to-ground/sea attacker with 2-turn fuel endurance.",
  },
  helicopter: {
    tagline: "Rotary wings hover low to hunt ground forces over any terrain.",
    history:
      "Attack helicopters popped above ridgelines to strike armored columns and carry light troops into rugged zones.",
    tip: "Can capture/attack ground targets without fuel crashes, though it loses HP away from bases.",
  },
  stealth_fighter: {
    tagline: "Unseen on radar until the missiles leave the rails.",
    history:
      "Low-observable air-superiority jets penetrated dense air defenses to clear the sky for strategic strikes.",
    tip: "Elite late-game air superiority and strike fighter.",
  },
  stealth_bomber: {
    tagline: "A silent shadow delivering precision ruin across continents.",
    history:
      "Flying-wing stealth bombers slipped past radar grids to strike hardened strategic targets with pinpoint accuracy.",
    tip: "Ultimate conventional air striker with high attack and evasion.",
  },
  trireme: {
    tagline: "Three banks of oars hugging the sunlit ancient coast.",
    history:
      "Sleek Mediterranean galleys carried settlers, diplomats, and bronze-tipped rams along coastal trade lanes.",
    tip: "Early coastal transport; cannot enter Deep Ocean safely without the Lighthouse.",
  },
  caravel: {
    tagline: "Lateen sails and sturdy hulls brave the open ocean.",
    history: "Nimble Renaissance exploration vessels crossed uncharted seas, linking continents for the first time.",
    tip: "Ocean-capable explorer and light transport unlocked by Navigation.",
  },
  galleon: {
    tagline: "Deep holds carry whole expeditionary armies across the globe.",
    history: "Multi-decked ocean transports moved troops, colonists, and treasure fleets across vast maritime empires.",
    tip: "Mid-game ocean troop transport carrying up to 4 land units.",
  },
  frigate: {
    tagline: "Fast broadside warships policing the high seas.",
    history:
      "Sleek wooden-hulled frigates hunted privateers, escorted convoys, and duelled rival squadrons across the oceans.",
    tip: "Agile age-of-sail warship unlocked by Magnetism.",
  },
  ironclad: {
    tagline: "Steam and riveted iron armor end the age of wooden ships.",
    history: "Clad in thick iron plates, early steam warships shrugged off round shot and dominated coastal blockades.",
    tip: "Durable early industrial warship unlocked by Steam Engine.",
  },
  destroyer: {
    tagline: "Swift escorts hunting submarines and screening battle fleets.",
    history: "High-speed destroyers guarded transports and capital ships with torpedoes, sonar, and rapid-fire guns.",
    tip: "Fast modern scout and anti-submarine screen.",
  },
  cruiser: {
    tagline: "Balanced steel warships projecting power across every ocean.",
    history: "Armored cruisers combined long range, heavy guns, and speed for independent patrols and fleet actions.",
    tip: "Versatile industrial/modern surface combatant.",
  },
  aegis_cruiser: {
    tagline: "Phased-array radar turns a warship into a floating air-defense shield.",
    history:
      "Guided-missile cruisers tracked dozens of aerial threats simultaneously, protecting carrier groups from jets and missiles.",
    tip: "Massive defensive bonus against attacking air and missile units.",
  },
  battleship: {
    tagline: "Floating fortresses of thickest steel and thunderous main batteries.",
    history:
      "Dreadnought battleships were the ultimate symbols of industrial naval might, pounding fleets and coastal forts alike.",
    tip: "Heaviest surface warship in the game with immense attack and HP.",
  },
  submarine: {
    tagline: "Silent hunters stalking beneath the waves.",
    history:
      "Submersibles slipped unseen past surface screens to torpedo transports and capital ships with devastating surprise.",
    tip: "Invisible to most units until adjacent; devastating attacker but fragile if caught.",
  },
  carrier: {
    tagline: "Mobile airfields projecting airpower across every sea.",
    history:
      "Aircraft carriers replaced battleships as the decisive capital ships of modern navies, launching wings hundreds of miles from shore.",
    tip: "Transports and refuels air units and missiles at sea.",
  },
  transport: {
    tagline: "Modern troopships built to land entire invasion armies.",
    history:
      "Diesel-powered amphibious transports carried tanks, artillery, and divisions safely across contested oceans.",
    tip: "High-capacity (8 cargo) modern naval transport; can also clean ocean pollution.",
  },
  cruise_missile: {
    tagline: "Terrain-hugging precision ordnance launched from land or sea.",
    history:
      "Autonomous jet-powered missiles flew low under radar to deliver heavy conventional warheads against key targets.",
    tip: "One-shot expendable precision striker that can launch from ships or bases.",
  },
  nuclear: {
    tagline: "Unleashed atomic fire that scars both armies and the earth itself.",
    history:
      "Thermonuclear warheads held entire nations in dread, capable of erasing armies, halving cities, and blanketing land in fallout.",
    tip: "Requires Manhattan Project; devastates a 3x3 area unless intercepted by SDI Defense.",
  },
  diplomat: {
    tagline: "Envoys who win with ink, coin, and whispered intrigue.",
    history:
      "Trained emissaries established formal embassies, surveyed foreign capitals, and subverted rival garrisons without firing a shot.",
    tip: "Establishes Embassies, Investigates Cities, Steals Techs, Sabotages, and Bribes.",
  },
  spy: {
    tagline: "Master operatives of covert intelligence and precision sabotage.",
    history:
      "Professional intelligence agents infiltrated hardened targets, poisoned supplies, targeted specific buildings, and slipped away into the night.",
    tip: "Upgraded Diplomat with escape chances, veteran promotion, and targeted sabotage/poisoning.",
  },
  caravan: {
    tagline: "Pack trains weaving wealth between distant markets.",
    history:
      "Merchant caravans braved deserts and mountain passes to link foreign capitals, generating lasting trade and helping fund grand wonders.",
    tip: "Establishes ongoing foreign inter-city Trade Routes (2x bonus across continents).",
  },
  freight: {
    tagline: "Industrial bulk shipping multiplies inter-city commerce.",
    history:
      "Rail cars and cargo haulers moved manufactured goods at scale, doubling the commercial windfall of international trade routes.",
    tip: "Upgraded Caravan with faster movement and 2x trade route bonus.",
  },
  explorer: {
    tagline: "Pathfinders charting unknown continents ahead of the flag.",
    history:
      "Fearless surveyors and cartographers crossed jungles, mountains, and rivers to reveal the world's hidden corners.",
    tip: "Ignores terrain movement costs and can establish embassies at foreign cities.",
  },
  leader: {
    tagline: "A realm's supreme commander inspecting the front.",
    history:
      "Sovereigns and commanders-in-chief historically accompanied key campaigns to rally troops and direct grand strategy.",
    tip: "Special scenario/command unit (unbuildable in standard play).",
  },
  barbarian_leader: {
    tagline: "A warlord whose capture fills the royal treasury.",
    history:
      "Tribal chieftains led coastal and frontier raids; capturing one broke the warband and yielded a hefty ransom.",
    tip: "Capturing a Barbarian Leader awards a 150-gold ransom.",
  },
  awacs: {
    tagline: "Flying radar domes watching over an entire theater.",
    history:
      "Airborne early-warning aircraft scanned hundreds of miles of sky and sea, exposing stealthy movements and guiding friendly interceptors.",
    tip: "Unarmed long-range reconnaissance aircraft with huge vision radius.",
  },
  storm: {
    tagline: "Nature's untamed fury sweeping across the world.",
    history: "Violent tempests and environmental hazards reminded even advanced empires of nature's power.",
    tip: "Special environmental/scenario unit (unbuildable in standard play).",
  },
  wolf: {
    tagline: "Swift wilderness packs stalking unguarded travelers.",
    history:
      "Before roads and palisades tamed the frontier, roaming wolf packs preyed on isolated scouts and wandering colonists across northern forests and plains.",
    tip: "Fast early-game wild animal (2 moves); cannot enter cultural borders.",
  },
  lion: {
    tagline: "Apex savanna hunters prowling the open plains.",
    history:
      "Fierce prides dominated the ancient grasslands and scrublands, forcing early expeditions to travel armed and in formation.",
    tip: "Strong early-game wild animal (2 attack); defend on forests or hills and never leave Settlers unescorted.",
  },
  panther: {
    tagline: "Silent ambush predators of dense jungle canopies.",
    history:
      "Elusive big cats haunted tropical forests and jungles, striking swiftly before vanishing back into the undergrowth.",
    tip: "Fast and deadly (2 moves, 2 attack) in forests and jungles; strictly stays outside cultural borders.",
  },
  bear: {
    tagline: "Massive frontier beasts that shrug off primitive spears.",
    history:
      "Towering bears ruled the deep woods, hills, and tundra of the ancient world, turning careless scouting parties back in disarray.",
    tip: "Toughest wild animal (2 attack, 2 defense, 15 HP); avoid open-ground fights with green Warriors.",
  },
};
