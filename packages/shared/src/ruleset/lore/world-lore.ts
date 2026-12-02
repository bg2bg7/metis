import type { GovernmentId } from "../governments";
import type { LeaderId, NationId, TraitId } from "../nations";
import type { TerrainId } from "../terrains";
import type { LoreEntry } from "./types";

export const NATION_LORE: Record<NationId, LoreEntry> = {
  rome: {
    tagline: "Roads, legions, and enduring stone from the Tiber to the horizon.",
    history:
      "Rising from a modest Latin city-state, Rome forged an unmatched Mediterranean empire through disciplined legions, codified law, and monumental engineering. Its aqueducts, roads, and civic institutions shaped Europe for two millennia.",
    tip: "Aggressive + Industrious: excels at early Legion pushes backed by fast Factories and Wonders.",
  },
  greece: {
    tagline: "Acropolis, academy, and phalanx—cradle of inquiry and civic pride.",
    history:
      "A constellation of fiercely independent poleis, ancient Greece birthed philosophy, drama, democracy, and mathematical science while repelling vast empires with disciplined hoplites and triremes.",
    tip: "Philosophical + Seafaring: thrives on coastal research hubs and early naval reach.",
  },
  egypt: {
    tagline: "Eternal monuments rising beside the life-giving flood.",
    history:
      "United along the fertile Nile for three thousand years, pharaonic Egypt mastered irrigation, stone architecture, and sacred kingship, leaving pyramids and temples that outlasted every contemporary kingdom.",
    tip: "Industrious + Spiritual: strong Wonder builder with affordable happiness and anti-corruption infrastructure.",
  },
  china: {
    tagline: "Five millennia of statecraft, invention, and imperial resilience.",
    history:
      "Anchored by the Yellow and Yangtze river valleys, Chinese dynasties pioneered papermaking, printing, gunpowder, the compass, and meritocratic administration across a vast, populous realm.",
    tip: "Industrious + Protective: formidable defensive heartland paired with rapid industrial and Wonder output.",
  },
  england: {
    tagline: "Wooden walls, global trade, and the engine of industry.",
    history:
      "From island kingdom to global maritime power, England combined parliamentary finance, Royal Navy mastery, and the Industrial Revolution to connect every ocean in a web of commerce.",
    tip: "Financial + Seafaring: dominates naval maps and commercial gold/trade economies.",
  },
  germany: {
    tagline: "Precision industry, steel discipline, and scientific rigor.",
    history:
      "Evolving from a patchwork of princely states and Hanseatic ports into an industrial powerhouse, Germany led breakthroughs in chemistry, physics, heavy engineering, and modern military doctrine.",
    tip: "Aggressive + Philosophical: pairs cheap offensive armies with fast-scaling science buildings.",
  },
  japan: {
    tagline: "Island fortress forged in martial honor and rapid modernization.",
    history:
      "Protected by stormy seas and mountain passes, Japan cultivated a fiercely disciplined warrior ethos before executing one of history's fastest industrial and technological transformations.",
    tip: "Aggressive + Protective: unmatched discount breadth across both offensive and defensive land forces.",
  },
  persia: {
    tagline: "The Royal Road uniting satrapies from the Aegean to the Indus.",
    history:
      "Achaemenid and Sassanid Persia pioneered tolerant multi-ethnic governance, postal highways, standardized coinage, and vast standing armies across the crossroads of Asia.",
    tip: "Expansive + Financial: expands rapidly across wide territory while funding strong commercial cities.",
  },
  france: {
    tagline: "Grandeur, enlightenment, and revolutionary elan.",
    history:
      "A cultural and military titan of continental Europe, France shaped diplomacy, architecture, philosophy, and modern warfare from the Sun King's court to the Napoleonic era.",
    tip: "Industrious + Philosophical: ideal for Wonder-and-Science cultural or Space Race victories.",
  },
  india: {
    tagline: "Ancient river cities, timeless philosophy, and vibrant abundance.",
    history:
      "Home to the Indus Valley civilization, great Mauryan and Gupta empires, and enduring spiritual traditions, India contributed zero, chess, textiles, and profound philosophical schools to the world.",
    tip: "Expansive + Spiritual: grows huge, happy cities quickly with discounted growth and temple buildings.",
  },
  vikings: {
    tagline: "Dragon-prowed longships riding storm and tide to distant shores.",
    history:
      "Norse navigators, traders, and raiders sailed from the Baltic to North America and Byzantium, blending fearless coastal raids with bold exploration and maritime settlement.",
    tip: "Aggressive + Seafaring: tailor-made for coastal raids, naval control, and amphibious invasions.",
  },
  america: {
    tagline: "Continental frontier, constitutional experiment, and industrial titan.",
    history:
      "Born in revolution and expanded across a vast continent, the United States combined federal democracy, entrepreneurial finance, and massive manufacturing to lead the modern technological age.",
    tip: "Expansive + Industrious: rapid settler/worker expansion transitioning smoothly into late-game industrial dominance.",
  },
};

export const LEADER_LORE: Record<LeaderId, LoreEntry> = {
  julius_caesar: {
    tagline: "Veni, vidi, vici—audacity sharpened by legionary discipline.",
    history:
      "Conqueror of Gaul and brilliant orator, Gaius Julius Caesar transformed the Roman Republic through lightning campaigns, civic reforms, and personal ambition that reshaped Mediterranean history.",
    tip: "Bold, expansionist conqueror who respects strength and favors decisive offensives.",
  },
  augustus_caesar: {
    tagline: "He found Rome a city of brick and left it a city of marble.",
    history:
      "Rome's first emperor ended decades of civil war, establishing the Pax Romana through shrewd diplomacy, administrative reform, and enduring public works.",
    tip: "Balanced builder-statesman prioritizing infrastructure, Wonders, and stable governance.",
  },
  alexander: {
    tagline: "Unbeaten from Macedonia to the Indus before his thirty-third year.",
    history:
      "Tutored by Aristotle and leading the Macedonian phalanx and Companion cavalry, Alexander toppled the Persian Empire and spread Hellenistic culture across three continents.",
    tip: "Relentless military opportunist who pushes early aggression and rapid territorial conquest.",
  },
  pericles: {
    tagline: "Athens as the school of Hellas—democracy, art, and naval poise.",
    history:
      "Guiding Athens through its Golden Age, Pericles commissioned the Parthenon, championed civic assemblies, and relied on the Athenian fleet to project influence across the Aegean.",
    tip: "Science- and Wonder-focused statesman favoring republican governance and maritime security.",
  },
  hatshepsut: {
    tagline: "Trade fleets, obelisks, and decades of prosperous peace.",
    history:
      "One of Egypt's most successful pharaohs, Hatshepsut re-established far-reaching trade expeditions to Punt and oversaw an extraordinary flowering of temple architecture.",
    tip: "Peaceful Wonder and infrastructure builder inclined toward trade and diplomacy.",
  },
  ramesses_ii: {
    tagline: "Builder of Abu Simbel and hero of Kadesh.",
    history:
      "Ruling for sixty-six years, Ramesses the Great combined colossal architectural ambition with vigorous border campaigns and the earliest surviving international peace treaty.",
    tip: "Monumental Wonder-seeker who backs his prestige with a strong standing army.",
  },
  qin_shi_huang: {
    tagline: "One script, one axle, one wall—the First Emperor of a unified China.",
    history:
      "Ending the Warring States period, Qin Shi Huang standardized weights, coinage, and writing while linking northern fortifications into the earliest Great Wall.",
    tip: "Order-driven builder and defender who fortifies borders and pursues grand projects.",
  },
  mao_zedong: {
    tagline: "Revolutionary mobilization and endurance across a vast landmass.",
    history:
      "Architect of the People's Republic of China, Mao combined protracted guerilla doctrine with sweeping state-directed industrialization and mass political organization.",
    tip: "Resilient, expansion-minded leader favoring centralized control and large land forces.",
  },
  elizabeth: {
    tagline: "Gloriana—steering an island realm into an oceanic golden age.",
    history:
      "Queen Elizabeth I navigated religious strife and Spanish armadas with deft diplomacy, sponsoring explorers, chartered trading companies, and the English Renaissance.",
    tip: "Naval and commercial strategist who leverages fleets, trade, and shrewd treaties.",
  },
  victoria: {
    tagline: "Steam, rails, and commerce spanning an empire where the sun never set.",
    history:
      "Reigning over the height of Britain's industrial and maritime preeminence, Victoria presided over global trade networks, railway booms, and worldwide colonial expansion.",
    tip: "Expansive, trade-and-navy builder thriving in mid-to-late-game commercial economies.",
  },
  frederick: {
    tagline: "Philosopher-king and master of maneuver on the European chessboard.",
    history:
      "Frederick the Great transformed Prussia into a major power through disciplined oblique-order tactics, enlightened legal reforms, and patronage of science and music.",
    tip: "Disciplined blend of scientific ambition and sharp tactical warfare.",
  },
  bismarck: {
    tagline: "Blood, iron, and realpolitik—forging unity by calculated timing.",
    history:
      "The Iron Chancellor unified Germany through three swift, diplomatically isolated wars, then maintained European balance through intricate alliances and domestic industrialization.",
    tip: "Pragmatic industrialist and realist diplomat who strikes only when the odds are decisive.",
  },
  tokugawa: {
    tagline: "Patience, vigilance, and two and a half centuries of ordered peace.",
    history:
      "Founder of the Edo shogunate, Tokugawa Ieyasu outlasted his rivals at Sekigahara and secured Japan behind strict borders, disciplined governance, and internal stability.",
    tip: "Cautious, isolationist defender slow to trust outsiders but hard to dislodge.",
  },
  oda_nobunaga: {
    tagline: "Shattering tradition with matchlocks, speed, and ruthless clarity.",
    history:
      "The great unifier of Sengoku Japan embraced firearms, promoted talent over pedigree, and broke entrenched clans through daring tactical innovation.",
    tip: "Aggressive, fast-moving conqueror eager to seize military tech advantages.",
  },
  cyrus: {
    tagline: "King of Kings who conquered swiftly and governed with clemency.",
    history:
      "Founder of the Achaemenid Empire, Cyrus the Great united Media, Lydia, and Babylon while respecting local customs and faiths—earning admiration even from his rivals.",
    tip: "Charismatic expansionist who balances early conquest with fair diplomacy.",
  },
  darius_i: {
    tagline: "Satrapies, darics, and the Royal Road holding an empire together.",
    history:
      "Darius the Great reorganized Persia's finances, built Persepolis, linked provinces with imperial highways, and standardized currency across the ancient Near East.",
    tip: "Economic organizer prioritizing expansion, trade routes, and efficient administration.",
  },
  louis_xiv: {
    tagline: "L'Etat, c'est moi—splendor, Versailles, and continental prestige.",
    history:
      "The Sun King centralized French power, patronized arts and academies, and projected cultural and military supremacy across seventeenth-century Europe.",
    tip: "Wonder- and culture-loving monarch who invests heavily in prestige and grand cities.",
  },
  napoleon: {
    tagline: "Speed, artillery, and corps d'armee remaking the map of Europe.",
    history:
      "Rising from artillery officer to Emperor of the French, Napoleon revolutionized operational warfare and legal administration while waging sweeping continental campaigns.",
    tip: "Highly aggressive military genius who builds combined-arms armies and presses every edge.",
  },
  gandhi: {
    tagline: "Steadfast conscience and peaceful strength enduring all storms.",
    history:
      "Mahatma Gandhi led India's independence movement through nonviolent civil resistance, inspiring global movements for liberty and moral diplomacy.",
    tip: "Peaceful, high-trust diplomat focused on growth, science, and cultural development.",
  },
  asoka: {
    tagline: "From the conquest of Kalinga to edicts of compassion carved in stone.",
    history:
      "Ruling the vast Mauryan Empire, Emperor Asoka renounced bloody expansion after Kalinga, spreading hospitals, roads, religious tolerance, and diplomacy across Asia.",
    tip: "Balanced, thoughtful ruler combining rapid expansion with peaceful infrastructure and trust.",
  },
  ragnar: {
    tagline: "Fearless sails seeking glory and plunder beyond every horizon.",
    history:
      "The legendary Norse sea-king of sagas embodied the daring spirit of Viking expeditions along the coasts and rivers of Europe.",
    tip: "Fierce maritime raider with high aggression and strong naval priorities.",
  },
  canute: {
    tagline: "Ruler of the North Sea Empire—sword in one hand, law in the other.",
    history:
      "King of Denmark, England, and Norway, Canute united a maritime realm through naval dominance, fair governance, and shrewd diplomacy with European courts.",
    tip: "Seafaring strategist who pairs strong fleets with pragmatic expansion and treaties.",
  },
  washington: {
    tagline: "Steadfast resolve in war, constitutional restraint in peace.",
    history:
      "Commander of the Continental Army and first President of the United States, George Washington anchored a fledgling republic through endurance, integrity, and peaceful transfer of power.",
    tip: "Steady, honorable leader balancing defensive reliability, growth, and fair diplomacy.",
  },
  roosevelt: {
    tagline: "Arsenal of democracy—mobilizing industry and resolve on a global scale.",
    history:
      "Guiding the United States through depression and global war, Franklin D. Roosevelt harnessed massive industrial production, naval reach, and international alliances.",
    tip: "Industrial powerhouse and Wonder builder favoring democracy and global naval projection.",
  },
};

export const TRAIT_LORE: Record<TraitId, LoreEntry> = {
  aggressive: {
    tagline: "Forged for the offensive—swifter recruitment, sharper steel.",
    history:
      "Martial traditions and streamlined military supply chains let aggressive empires field assault armies faster and keep barracks humming.",
    tip: "-25% build cost on offensive land units and Barracks.",
  },
  protective: {
    tagline: "Every hilltop fortified, every garrison ready to hold the line.",
    history:
      "Civilizations shaped by rugged frontiers and relentless rivals mastered defensive drill, stone ramparts, and resilient coastal batteries.",
    tip: "-25% build cost on defensive land units and City Defense buildings.",
  },
  industrious: {
    tagline: "Master builders turning raw stone and steel into lasting marvels.",
    history:
      "Organized craft guilds, engineering colleges, and heavy foundries allowed industrious peoples to raise factories and Great Wonders ahead of the world.",
    tip: "-25% build cost on Factories/Power Plants and -15% on Wonders.",
  },
  expansive: {
    tagline: "Restless pioneers claiming fertile valleys before rivals arrive.",
    history:
      "Agrarian resilience and bold frontier logistics fueled rapid population growth, swift colonization, and sweeping rural infrastructure.",
    tip: "-25% build cost on Settlers, Workers, Engineers, and Growth buildings.",
  },
  philosophical: {
    tagline: "Academies and archives lighting the path of discovery.",
    history:
      "Societies that prized debate, literacy, and patronage of scholars erected libraries, universities, and research labs across their realm.",
    tip: "-25% build cost on Science buildings (Library, University, Research Lab).",
  },
  financial: {
    tagline: "Keen merchants turning every crossroads into a thriving exchange.",
    history:
      "Banking houses, chartered guilds, and organized markets lowered the cost of commercial infrastructure and long-distance caravans.",
    tip: "-25% build cost on Gold/Trade buildings and Caravans/Freight.",
  },
  spiritual: {
    tagline: "Shared devotion and civic harmony steadying growing empires.",
    history:
      "Deep-rooted cultural and sacred institutions eased social unrest, making sanctuaries, cathedrals, and courts natural pillars of every town.",
    tip: "-25% build cost on Happiness buildings and Courthouses.",
  },
  seafaring: {
    tagline: "Born to the tide—master shipwrights and fearless navigators.",
    history:
      "Timber yards, seasoned captains, and deep natural harbors allowed maritime nations to launch fleets and port works at remarkable speed.",
    tip: "-25% build cost on Naval units and Maritime buildings.",
  },
};

export const TERRAIN_LORE: Record<TerrainId, LoreEntry> = {
  inaccessible: {
    tagline: "Sheer peaks and frozen abysses beyond mortal passage.",
    history:
      "Uncharted, impassable barriers mark the absolute edges of habitable geography, shaping strategic corridors around them.",
    tip: "Cannot be entered or worked by standard units or cities.",
  },
  ocean: {
    tagline: "Coastal shallows teeming with fish and carrying early sails.",
    history:
      "Continental shelves supported ancient fisheries, sheltered trade lanes, and the first coastal voyages between neighboring lands.",
    tip: "Yields food and trade; Harbors add +1 Food and Offshore Platforms add +1 Shield.",
  },
  deep_ocean: {
    tagline: "The vast blue expanse separating continents.",
    history:
      "For millennia, open ocean currents and storms barred early ships until celestial navigation and ocean-going hulls bridged the world.",
    tip: "Triremes cannot safely enter without the Lighthouse; requires ocean-going ships.",
  },
  lake: {
    tagline: "Freshwater basins nurturing fertile shores and early cities.",
    history:
      "Inland lakes provided drinking water, fish, and gentle local trade routes without exposing settlements to open-sea raiders.",
    tip: "Counts as freshwater for irrigation and unlocks the cheaper Lake Aqueduct.",
  },
  grassland: {
    tagline: "Rich loam and rolling meadows—the cradle of dense cities.",
    history:
      "Temperate grasslands offered deep soils and abundant rainfall, supporting bumper grain harvests and rapid population growth.",
    tip: "Best base food terrain (2 Food); irrigate for growth or mine/forest-plant as needed.",
  },
  plains: {
    tagline: "Broad savannas and steppes balancing harvest and labor.",
    history:
      "Open plains supported both cereal farming and pastoral herding, yielding steady food alongside timber, stone, and swift cavalry routes.",
    tip: "Balanced 1 Food / 1 Shield base; irrigation turns Plains into strong 2F/1S tiles.",
  },
  desert: {
    tagline: "Sun-scorched dunes hiding oases and buried wealth.",
    history:
      "Arid expanses challenged travelers and farmers alike, yet desert oases, trade caravans, and buried oil made them strategically vital.",
    tip: "Low base yield unless irrigated (especially along rivers) or blessed with Oasis/Oil.",
  },
  hills: {
    tagline: "Rugged uplands rich in ore and commanding high ground.",
    history:
      "Rolling highlands yielded iron, coal, and wine while giving defending soldiers a formidable vantage over approaching armies.",
    tip: "+50% defense bonus; Mining turns Hills into premier production tiles.",
  },
  mountains: {
    tagline: "Towering stone spines—natural fortresses of mineral wealth.",
    history:
      "Alpine ridges divided empires into distinct cultural spheres, harboring precious gold and iron veins while funneling armies through narrow passes.",
    tip: "+100% defense bonus and high movement cost; great for mined shields and choke points.",
  },
  forest: {
    tagline: "Dense timberlands sheltering game, lumber, and ambushers.",
    history:
      "Ancient woodlands supplied fuel, ship timber, and furs, while slowing heavy formations and providing natural cover in battle.",
    tip: "Strong early production (1F/2S) and +25% defense; can be cleared to Plains by Workers.",
  },
  jungle: {
    tagline: "Lush tropical canopies teeming with exotic riches and hazards.",
    history:
      "Dense rainforests yielded rare gems, fruit, and spices, though thick undergrowth and disease made settlement and campaigning arduous.",
    tip: "High movement cost and +25% defense; Workers can clear Jungle into fertile Grassland.",
  },
  swamp: {
    tagline: "Misty wetlands that bog down armies and guard hidden peat.",
    history:
      "Marshes and fens resisted early agriculture and cavalry alike, though drainage projects eventually reclaimed them into rich farmland.",
    tip: "Slows movement; Workers can drain Swamp into Grassland for strong late-game growth.",
  },
  tundra: {
    tagline: "Subarctic plains of permafrost, furs, and resilient herds.",
    history:
      "Fringing the northern forests, tundra regions sustained hardy hunters and fur trappers despite short growing seasons.",
    tip: "Modest yields; look for Game or Furs resources to make polar outposts worthwhile.",
  },
  glacier: {
    tagline: "Eternal ice sheets at the frozen roof and floor of the world.",
    history:
      "Polar ice caps defied permanent agriculture, though modern explorers and energy prospectors occasionally braved their bitter winds.",
    tip: "Barren terrain except where Oil or Ivory resources appear.",
  },
};

export const GOVERNMENT_LORE: Record<GovernmentId, LoreEntry> = {
  anarchy: {
    tagline: "Old authority has fallen; the new order has yet to take hold.",
    history:
      "Periods of revolution and interregnum disrupt tax collection, civic planning, and trade until a stable regime consolidates power.",
    tip: "Temporary 1-3 turn transition during revolutions (bypassed by the Statue of Liberty).",
  },
  tribal: {
    tagline: "Kinship, councils of elders, and fierce warrior traditions.",
    history:
      "Early clan confederations relied on shared custom and personal valor rather than formal bureaucracies, producing seasoned fighters in rugged homelands.",
    tip: "Grants +1 content citizen per city and +50% land veteran promotion chance.",
  },
  despotism: {
    tagline: "Rule by iron decree in the dawn of civilization.",
    history:
      "Strongmen and early warlords imposed order through direct force and martial law, keeping small realms united though stifling maximum economic output.",
    tip: "Starting government; tile outputs above 2 suffer a -1 penalty—transition out once ready.",
  },
  monarchy: {
    tagline: "Crowned authority balancing martial order with steady growth.",
    history:
      "Hereditary kingdoms stabilized succession, raised royal taxes, and fielded dependable armies without the severe economic bottlenecks of raw despotism.",
    tip: "Removes tile output penalties, supports Martial Law, and grants a +50% Palace gold bonus.",
  },
  communism: {
    tagline: "Centralized state planning across a sprawling industrial realm.",
    history:
      "Party-directed command economies eliminated regional administrative distance through uniform planning, heavy security, and subsidized civic infrastructure.",
    tip: "Zero distance corruption/waste, strong Martial Law (2 per unit), and free low-upkeep buildings.",
  },
  fundamentalism: {
    tagline: "Unshakeable orthodoxy funding vast armies at the cost of inquiry.",
    history:
      "Theocratic states channeled tithes and fervor into massive military mobilization and domestic obedience while curbing independent scientific debate.",
    tip: "Turns happiness buildings into Tithes gold and eliminates war weariness, but -50% Science.",
  },
  federation: {
    tagline: "Autonomous provinces united in prosperity and shared luxury.",
    history:
      "Federated unions balanced local self-rule with central coordination, eliminating distant corruption while fostering wealthy, contented citizens.",
    tip: "Zero distance corruption/waste, +2 luxury per city, gold unit upkeep, and Senate oversight.",
  },
  republic: {
    tagline: "Free markets and civic assemblies fueling an economic boom.",
    history:
      "Classical and mercantile republics unleashed commercial vitality through citizen participation and trade, though prolonged foreign wars strained public patience.",
    tip: "+1 Trade on every worked tile with >=1 trade; watch war weariness and 2-turn disorder revolts.",
  },
  democracy: {
    tagline: "Constitutional liberty driving peak science, wealth, and commerce.",
    history:
      "Modern representative democracies unlocked unmatched economic and scientific productivity while requiring leaders to heed public sentiment in wartime.",
    tip: "+1 Trade bonus, minimal corruption, 100% max rates, but high war weariness and Senate limits.",
  },
};
