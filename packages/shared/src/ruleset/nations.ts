/**
 * Hardcoded Metis Nations, Production Traits & Leaders (Milestone 11).
 *
 * Design principles:
 * - Each Nation has exactly 2 Traits.
 * - Traits strictly reduce production (`buildCost`) for thematic sets of buildings and/or units
 *   (derived via ruleset predicates). Tile yields are NEVER modified.
 * - Each Nation has 2 Leaders carrying a forward-looking `LeaderPersonality` scalar profile
 *   (metadata-only for now; ready for future AI personality wiring).
 */

import { BUILDINGS, type BuildingDef, type BuildingId } from "./buildings";
import { isLandClass, isSeaClass, UNIT_TYPES, type UnitTypeDef, type UnitTypeId } from "./units";

export type TraitId =
  | "aggressive"
  | "protective"
  | "industrious"
  | "expansive"
  | "philosophical"
  | "financial"
  | "spiritual"
  | "seafaring";

export const TRAIT_IDS: readonly TraitId[] = [
  "aggressive",
  "protective",
  "industrious",
  "expansive",
  "philosophical",
  "financial",
  "spiritual",
  "seafaring",
];

export interface TraitDef {
  readonly id: TraitId;
  readonly name: string;
  readonly shortLabel: string;
  readonly summary: string;
  /** Standard production cost reduction percentage (e.g. 25 = -25% buildCost). */
  readonly standardDiscountPct: number;
  /** Optional Wonder production cost reduction percentage (Industrious = 15%). */
  readonly wonderDiscountPct?: number;
}

export const TRAITS: Record<TraitId, TraitDef> = {
  aggressive: {
    id: "aggressive",
    name: "Aggressive",
    shortLabel: "Agg",
    summary: "-25% cost on offensive land units & Barracks",
    standardDiscountPct: 25,
  },
  protective: {
    id: "protective",
    name: "Protective",
    shortLabel: "Pro",
    summary: "-25% cost on defensive land units & City Defense buildings",
    standardDiscountPct: 25,
  },
  industrious: {
    id: "industrious",
    name: "Industrious",
    shortLabel: "Ind",
    summary: "-25% cost on Factories/Power Plants & -15% on Wonders",
    standardDiscountPct: 25,
    wonderDiscountPct: 15,
  },
  expansive: {
    id: "expansive",
    name: "Expansive",
    shortLabel: "Exp",
    summary: "-25% cost on Settlers/Workers/Engineers & Growth buildings",
    standardDiscountPct: 25,
  },
  philosophical: {
    id: "philosophical",
    name: "Philosophical",
    shortLabel: "Phi",
    summary: "-25% cost on Science buildings (Library, University, Lab)",
    standardDiscountPct: 25,
  },
  financial: {
    id: "financial",
    name: "Financial",
    shortLabel: "Fin",
    summary: "-25% cost on Gold/Trade buildings & Caravans/Freight",
    standardDiscountPct: 25,
  },
  spiritual: {
    id: "spiritual",
    name: "Spiritual",
    shortLabel: "Spi",
    summary: "-25% cost on Happiness buildings & Courthouses",
    standardDiscountPct: 25,
  },
  seafaring: {
    id: "seafaring",
    name: "Seafaring",
    shortLabel: "Sea",
    summary: "-25% cost on Naval ships & Maritime buildings",
    standardDiscountPct: 25,
  },
};

export type NationId =
  | "rome"
  | "greece"
  | "egypt"
  | "china"
  | "england"
  | "germany"
  | "japan"
  | "persia"
  | "france"
  | "india"
  | "vikings"
  | "america"
  | "babylon"
  | "arabia"
  | "russia"
  | "mongols"
  | "spain"
  | "ottomans"
  | "aztecs"
  | "carthage";

export const NATION_IDS: readonly NationId[] = [
  "rome",
  "greece",
  "egypt",
  "china",
  "england",
  "germany",
  "japan",
  "persia",
  "france",
  "india",
  "vikings",
  "america",
  "babylon",
  "arabia",
  "russia",
  "mongols",
  "spain",
  "ottomans",
  "aztecs",
  "carthage",
];

export interface NationDef {
  readonly id: NationId;
  readonly name: string;
  readonly adjective: string;
  readonly traits: readonly [TraitId, TraitId];
  readonly color: readonly [number, number, number];
  readonly cityNames: readonly string[];
}

export const NATIONS: Record<NationId, NationDef> = {
  rome: {
    id: "rome",
    name: "Rome",
    adjective: "Roman",
    traits: ["aggressive", "industrious"],
    color: [215, 65, 65],
    cityNames: [
      "Rome",
      "Antium",
      "Cumae",
      "Neapolis",
      "Ravenna",
      "Arretium",
      "Mediolanum",
      "Arpinum",
      "Circei",
      "Setia",
      "Satricum",
      "Ostia",
      "Pisae",
      "Brundisium",
      "Syracusae",
      "Capua",
      "Pompeii",
      "Aquileia",
      "Verona",
      "Bononia",
      "Florentia",
      "Genua",
      "Tarentum",
      "Rhegium",
      "Beneventum",
      "Cremona",
      "Placentia",
      "Patavium",
      "Ancona",
      "Salernum",
    ],
  },
  greece: {
    id: "greece",
    name: "Greece",
    adjective: "Greek",
    traits: ["philosophical", "seafaring"],
    color: [75, 165, 245],
    cityNames: [
      "Athens",
      "Sparta",
      "Corinth",
      "Thebes",
      "Argos",
      "Knossos",
      "Mycenae",
      "Pharsalos",
      "Ephesus",
      "Halicarnassus",
      "Rhodes",
      "Eretria",
      "Troy",
      "Miletus",
      "Delphi",
      "Olympia",
      "Megara",
      "Thessaloniki",
      "Pella",
      "Chalcis",
      "Samos",
      "Chios",
      "Mytilene",
      "Smyrna",
      "Pergamon",
      "Larissa",
      "Patras",
      "Heraklion",
      "Pylos",
      "Epidauros",
    ],
  },
  egypt: {
    id: "egypt",
    name: "Egypt",
    adjective: "Egyptian",
    traits: ["industrious", "spiritual"],
    color: [235, 195, 60],
    cityNames: [
      "Thebes",
      "Memphis",
      "Heliopolis",
      "Elephantine",
      "Alexandria",
      "Pi-Ramesses",
      "Giza",
      "Byblos",
      "Akhetaten",
      "Hieraconpolis",
      "Abydos",
      "Asyut",
      "Avaris",
      "Lisht",
      "Buto",
      "Tanis",
      "Sais",
      "Bubastis",
      "Dendera",
      "Edfu",
      "Kom Ombo",
      "Philae",
      "Luxor",
      "Karnak",
      "Faiyum",
      "Hermopolis",
      "Oxyrhynchus",
      "Mendes",
      "Pelusium",
      "Siwa",
    ],
  },
  china: {
    id: "china",
    name: "China",
    adjective: "Chinese",
    traits: ["protective", "industrious"],
    color: [75, 195, 120],
    cityNames: [
      "Beijing",
      "Shanghai",
      "Guangzhou",
      "Nanjing",
      "Xian",
      "Chengdu",
      "Hangzhou",
      "Tianjin",
      "Macau",
      "Shandong",
      "Kaifeng",
      "Ningbo",
      "Baoding",
      "Yangzhou",
      "Harbin",
      "Luoyang",
      "Wuhan",
      "Chongqing",
      "Suzhou",
      "Changsha",
      "Fuzhou",
      "Xiamen",
      "Kunming",
      "Shenyang",
      "Jinan",
      "Zhengzhou",
      "Taiyuan",
      "Lanzhou",
      "Guilin",
      "Dunhuang",
    ],
  },
  england: {
    id: "england",
    name: "England",
    adjective: "English",
    traits: ["financial", "seafaring"],
    color: [235, 105, 145],
    cityNames: [
      "London",
      "York",
      "Nottingham",
      "Hastings",
      "Canterbury",
      "Coventry",
      "Warwick",
      "Newcastle",
      "Oxford",
      "Liverpool",
      "Dover",
      "Brighton",
      "Norwich",
      "Leeds",
      "Bristol",
      "Manchester",
      "Birmingham",
      "Sheffield",
      "Cambridge",
      "Plymouth",
      "Portsmouth",
      "Southampton",
      "Exeter",
      "Bath",
      "Chester",
      "Durham",
      "Winchester",
      "Leicester",
      "Gloucester",
      "Salisbury",
    ],
  },
  germany: {
    id: "germany",
    name: "Germany",
    adjective: "German",
    traits: ["aggressive", "philosophical"],
    color: [155, 175, 200],
    cityNames: [
      "Berlin",
      "Hamburg",
      "Munich",
      "Cologne",
      "Frankfurt",
      "Essen",
      "Dortmund",
      "Stuttgart",
      "Dusseldorf",
      "Bremen",
      "Hanover",
      "Duisburg",
      "Leipzig",
      "Dresden",
      "Nuremberg",
      "Aachen",
      "Augsburg",
      "Bonn",
      "Heidelberg",
      "Kiel",
      "Lubeck",
      "Magdeburg",
      "Mainz",
      "Mannheim",
      "Munster",
      "Potsdam",
      "Regensburg",
      "Rostock",
      "Trier",
      "Weimar",
    ],
  },
  japan: {
    id: "japan",
    name: "Japan",
    adjective: "Japanese",
    traits: ["aggressive", "protective"],
    color: [235, 120, 75],
    cityNames: [
      "Kyoto",
      "Osaka",
      "Tokyo",
      "Satsuma",
      "Kagoshima",
      "Nara",
      "Nagoya",
      "Izumo",
      "Nagasaki",
      "Yokohama",
      "Shimoda",
      "Matsuyama",
      "Sapporo",
      "Hakodate",
      "Ise",
      "Kamakura",
      "Sendai",
      "Hiroshima",
      "Fukuoka",
      "Kobe",
      "Kanazawa",
      "Kumamoto",
      "Okayama",
      "Shizuoka",
      "Niigata",
      "Aomori",
      "Takamatsu",
      "Kochi",
      "Himeji",
      "Nikko",
    ],
  },
  persia: {
    id: "persia",
    name: "Persia",
    adjective: "Persian",
    traits: ["expansive", "financial"],
    color: [70, 215, 215],
    cityNames: [
      "Persepolis",
      "Pasargadae",
      "Susa",
      "Ecbatana",
      "Tarsus",
      "Gordium",
      "Bactra",
      "Sardis",
      "Ergili",
      "Dariush Kabir",
      "Ghulaman",
      "Zohak",
      "Istakhr",
      "Jinjan",
      "Borazjan",
      "Ctesiphon",
      "Isfahan",
      "Shiraz",
      "Tabriz",
      "Ray",
      "Nishapur",
      "Merv",
      "Herat",
      "Kerman",
      "Yazd",
      "Qom",
      "Hamadan",
      "Kermanshah",
      "Bishapur",
      "Gundeshapur",
    ],
  },
  france: {
    id: "france",
    name: "France",
    adjective: "French",
    traits: ["philosophical", "spiritual"],
    color: [130, 130, 245],
    cityNames: [
      "Paris",
      "Orleans",
      "Lyons",
      "Rheims",
      "Tours",
      "Marseilles",
      "Chartres",
      "Avignon",
      "Rouen",
      "Grenoble",
      "Dijon",
      "Amiens",
      "Cherbourg",
      "Poitiers",
      "Toulouse",
      "Bordeaux",
      "Nantes",
      "Strasbourg",
      "Lille",
      "Nice",
      "Brest",
      "Caen",
      "Calais",
      "Metz",
      "Nancy",
      "Montpellier",
      "Rennes",
      "Limoges",
      "Versailles",
      "Carcassonne",
    ],
  },
  india: {
    id: "india",
    name: "India",
    adjective: "Indian",
    traits: ["expansive", "spiritual"],
    color: [240, 155, 65],
    cityNames: [
      "Delhi",
      "Bombay",
      "Vijayanagara",
      "Pataliputra",
      "Varanasi",
      "Agra",
      "Calcutta",
      "Lahore",
      "Bangalore",
      "Hyderabad",
      "Madurai",
      "Ahmedabad",
      "Kolhapur",
      "Jaipur",
      "Pune",
      "Madras",
      "Lucknow",
      "Patna",
      "Kanpur",
      "Indore",
      "Surat",
      "Nagpur",
      "Bhopal",
      "Ujjain",
      "Taxila",
      "Mathura",
      "Kanchipuram",
      "Thanjavur",
      "Cochin",
      "Amritsar",
    ],
  },
  vikings: {
    id: "vikings",
    name: "Vikings",
    adjective: "Viking",
    traits: ["aggressive", "seafaring"],
    color: [185, 105, 235],
    cityNames: [
      "Nidaros",
      "Uppsala",
      "Haithabu",
      "Birka",
      "Bjorgvin",
      "Jelling",
      "Roskilde",
      "Tonsberg",
      "Sigtuna",
      "Oslo",
      "Lodose",
      "Aarhus",
      "Odense",
      "Reykjavik",
      "Trondheim",
      "Stavanger",
      "Ribe",
      "Lund",
      "Visby",
      "Kaupang",
      "Skara",
      "Aalborg",
      "Viborg",
      "Kalmar",
      "Linkoping",
      "Tromso",
      "Hamar",
      "Torshavn",
      "Kirkwall",
      "Jorvik",
    ],
  },
  america: {
    id: "america",
    name: "America",
    adjective: "American",
    traits: ["expansive", "industrious"],
    color: [95, 205, 245],
    cityNames: [
      "Washington",
      "New York",
      "Boston",
      "Philadelphia",
      "Atlanta",
      "Chicago",
      "Seattle",
      "San Francisco",
      "Los Angeles",
      "Houston",
      "Portland",
      "St. Louis",
      "Miami",
      "Buffalo",
      "Detroit",
      "New Orleans",
      "Baltimore",
      "Denver",
      "Cincinnati",
      "Dallas",
      "Cleveland",
      "Kansas City",
      "San Diego",
      "Richmond",
      "Charleston",
      "Pittsburgh",
      "Minneapolis",
      "Phoenix",
      "Savannah",
      "Salt Lake City",
    ],
  },
  babylon: {
    id: "babylon",
    name: "Babylon",
    adjective: "Babylonian",
    traits: ["industrious", "philosophical"],
    color: [115, 150, 235],
    cityNames: [
      "Babylon",
      "Ur",
      "Nineveh",
      "Akkad",
      "Uruk",
      "Nippur",
      "Kish",
      "Lagash",
      "Eridu",
      "Sippar",
      "Borsippa",
      "Larsa",
      "Isin",
      "Mari",
      "Assur",
      "Nimrud",
      "Eshnunna",
      "Shuruppak",
      "Umma",
      "Adab",
      "Dilbat",
      "Cutha",
      "Marad",
      "Dur-Kurigalzu",
      "Opis",
      "Harran",
      "Arbela",
      "Calah",
      "Samarra",
      "Girsu",
    ],
  },
  arabia: {
    id: "arabia",
    name: "Arabia",
    adjective: "Arabian",
    traits: ["philosophical", "financial"],
    color: [115, 215, 110],
    cityNames: [
      "Mecca",
      "Medina",
      "Damascus",
      "Baghdad",
      "Najran",
      "Kufa",
      "Basra",
      "Khurasan",
      "Anjar",
      "Fustat",
      "Aden",
      "Yamama",
      "Muscat",
      "Mansura",
      "Bukhara",
      "Fez",
      "Shiraz",
      "Merw",
      "Balkh",
      "Mosul",
      "Aleppo",
      "Sanaa",
      "Taif",
      "Jeddah",
      "Riyadh",
      "Kairouan",
      "Cordoba",
      "Qayrawan",
      "Sohar",
      "Tabuk",
    ],
  },
  russia: {
    id: "russia",
    name: "Russia",
    adjective: "Russian",
    traits: ["protective", "expansive"],
    color: [195, 135, 75],
    cityNames: [
      "Moscow",
      "St. Petersburg",
      "Novgorod",
      "Rostov",
      "Yaroslavl",
      "Yekaterinburg",
      "Yakutsk",
      "Vladivostok",
      "Smolensk",
      "Orenburg",
      "Krasnoyarsk",
      "Khabarovsk",
      "Bryansk",
      "Tver",
      "Novosibirsk",
      "Magadan",
      "Murmansk",
      "Irkutsk",
      "Chita",
      "Samara",
      "Arkhangelsk",
      "Chelyabinsk",
      "Tobolsk",
      "Vologda",
      "Kazan",
      "Astrakhan",
      "Perm",
      "Omsk",
      "Tomsk",
      "Pskov",
    ],
  },
  mongols: {
    id: "mongols",
    name: "Mongols",
    adjective: "Mongol",
    traits: ["aggressive", "expansive"],
    color: [175, 125, 85],
    cityNames: [
      "Karakorum",
      "Beshbalik",
      "Turfan",
      "Hsia",
      "Old Sarai",
      "New Sarai",
      "Samarqand",
      "Tabriz",
      "Tiflis",
      "Otrar",
      "Sanchu",
      "Kazan",
      "Almarikh",
      "Ulaanbaatar",
      "Hovd",
      "Darhan",
      "Dalandzadgad",
      "Mandalgovi",
      "Choybalsan",
      "Erdenet",
      "Tsetserleg",
      "Baruun-Urt",
      "Ereen",
      "Batshireet",
      "Choyr",
      "Ulaangom",
      "Tosontsengel",
      "Atlay",
      "Uliastay",
      "Bayanhongor",
    ],
  },
  spain: {
    id: "spain",
    name: "Spain",
    adjective: "Spanish",
    traits: ["protective", "spiritual"],
    color: [245, 215, 75],
    cityNames: [
      "Madrid",
      "Barcelona",
      "Seville",
      "Cordoba",
      "Toledo",
      "Santiago",
      "Salamanca",
      "Murcia",
      "Valencia",
      "Zaragoza",
      "Pamplona",
      "Vitoria",
      "Santander",
      "Asturias",
      "Jaen",
      "Logrono",
      "Valladolid",
      "Palma",
      "Teruel",
      "Almeria",
      "Leon",
      "Zamora",
      "Mida",
      "Lugo",
      "Alicante",
      "Cadiz",
      "Elche",
      "Alcorcon",
      "Burgos",
      "Granada",
    ],
  },
  ottomans: {
    id: "ottomans",
    name: "Ottomans",
    adjective: "Ottoman",
    traits: ["aggressive", "financial"],
    color: [105, 195, 155],
    cityNames: [
      "Istanbul",
      "Edirne",
      "Ankara",
      "Bursa",
      "Konya",
      "Samsun",
      "Gaziantep",
      "Diyarbakir",
      "Izmir",
      "Kayseri",
      "Malatya",
      "Marsin",
      "Antalya",
      "Zonguldak",
      "Denizli",
      "Bolu",
      "Urfa",
      "Izmit",
      "Trabzon",
      "Erzurum",
      "Adana",
      "Sivas",
      "Amasya",
      "Sinop",
      "Kastamonu",
      "Manisa",
      "Gallipoli",
      "Iznik",
      "Aydin",
      "Van",
    ],
  },
  aztecs: {
    id: "aztecs",
    name: "Aztecs",
    adjective: "Aztec",
    traits: ["aggressive", "spiritual"],
    color: [70, 180, 145],
    cityNames: [
      "Tenochtitlan",
      "Teotihuacan",
      "Tlatelolco",
      "Texcoco",
      "Tlaxcala",
      "Calixtlahuaca",
      "Xochicalco",
      "Tlacopan",
      "Atzcapotzalco",
      "Tzintzuntzan",
      "Malinalco",
      "Tula",
      "Tamuin",
      "Teayo",
      "Cempoala",
      "Chalco",
      "Tlalmanalco",
      "Ixtapaluca",
      "Huexotla",
      "Tepexpan",
      "Tepetlaoxtoc",
      "Chiconautla",
      "Zitlaltepec",
      "Coyotepec",
      "Tequixquiac",
      "Jilotzingo",
      "Tlapanaloya",
      "Tultitan",
      "Ecatepec",
      "Coatepec",
    ],
  },
  carthage: {
    id: "carthage",
    name: "Carthage",
    adjective: "Carthaginian",
    traits: ["protective", "financial"],
    color: [220, 130, 105],
    cityNames: [
      "Carthage",
      "Utica",
      "Hadrumetum",
      "Hippo",
      "Kerkouane",
      "Leptis",
      "Thapsus",
      "Sabratha",
      "Oea",
      "Tacape",
      "Thaenae",
      "Carthago Nova",
      "Gades",
      "Malaca",
      "Abdera",
      "Sexi",
      "Ebusus",
      "Panormus",
      "Lilybaeum",
      "Motya",
      "Soluntum",
      "Caralis",
      "Sulci",
      "Tharros",
      "Nora",
      "Olbia",
      "Lixus",
      "Tingis",
      "Rusaddir",
      "Cirta",
    ],
  },
};

export interface LeaderPersonality {
  readonly archetype: string;
  readonly aggression: number; // 0..100
  readonly expansion: number; // 0..100
  readonly infrastructure: number; // 0..100
  readonly science: number; // 0..100
  readonly wonderAffinity: number; // 0..100
  readonly navalAffinity: number; // 0..100
  readonly diplomacyTrust: number; // 0..100
  readonly preferredGovStyle: "military" | "economic" | "balanced";
}

export type LeaderId =
  | "julius_caesar"
  | "augustus_caesar"
  | "alexander"
  | "pericles"
  | "hatshepsut"
  | "ramesses_ii"
  | "qin_shi_huang"
  | "mao_zedong"
  | "elizabeth"
  | "victoria"
  | "frederick"
  | "bismarck"
  | "tokugawa"
  | "oda_nobunaga"
  | "cyrus"
  | "darius_i"
  | "louis_xiv"
  | "napoleon"
  | "gandhi"
  | "asoka"
  | "ragnar"
  | "canute"
  | "washington"
  | "roosevelt"
  | "hammurabi"
  | "nebuchadnezzar_ii"
  | "saladin"
  | "harun_al_rashid"
  | "peter"
  | "catherine"
  | "genghis_khan"
  | "kublai_khan"
  | "isabella"
  | "philip_ii"
  | "suleiman"
  | "mehmed_ii"
  | "montezuma"
  | "itzcoatl"
  | "hannibal"
  | "dido";

export const LEADER_IDS: readonly LeaderId[] = [
  "julius_caesar",
  "augustus_caesar",
  "alexander",
  "pericles",
  "hatshepsut",
  "ramesses_ii",
  "qin_shi_huang",
  "mao_zedong",
  "elizabeth",
  "victoria",
  "frederick",
  "bismarck",
  "tokugawa",
  "oda_nobunaga",
  "cyrus",
  "darius_i",
  "louis_xiv",
  "napoleon",
  "gandhi",
  "asoka",
  "ragnar",
  "canute",
  "washington",
  "roosevelt",
  "hammurabi",
  "nebuchadnezzar_ii",
  "saladin",
  "harun_al_rashid",
  "peter",
  "catherine",
  "genghis_khan",
  "kublai_khan",
  "isabella",
  "philip_ii",
  "suleiman",
  "mehmed_ii",
  "montezuma",
  "itzcoatl",
  "hannibal",
  "dido",
];

export interface LeaderDef {
  readonly id: LeaderId;
  readonly name: string;
  readonly title: string;
  readonly nationId: NationId;
  /** Forward-looking AI personality weights (metadata-only in Milestone 11). */
  readonly personality: LeaderPersonality;
}

export const LEADERS: Record<LeaderId, LeaderDef> = {
  julius_caesar: {
    id: "julius_caesar",
    name: "Julius Caesar",
    title: "Dictator",
    nationId: "rome",
    personality: {
      archetype: "Conqueror",
      aggression: 80,
      expansion: 75,
      infrastructure: 55,
      science: 50,
      wonderAffinity: 50,
      navalAffinity: 45,
      diplomacyTrust: 40,
      preferredGovStyle: "military",
    },
  },
  augustus_caesar: {
    id: "augustus_caesar",
    name: "Augustus Caesar",
    title: "Emperor",
    nationId: "rome",
    personality: {
      archetype: "Imperial Builder",
      aggression: 60,
      expansion: 70,
      infrastructure: 80,
      science: 60,
      wonderAffinity: 75,
      navalAffinity: 50,
      diplomacyTrust: 60,
      preferredGovStyle: "balanced",
    },
  },
  alexander: {
    id: "alexander",
    name: "Alexander",
    title: "King",
    nationId: "greece",
    personality: {
      archetype: "Hellenic Conqueror",
      aggression: 90,
      expansion: 70,
      infrastructure: 45,
      science: 65,
      wonderAffinity: 55,
      navalAffinity: 60,
      diplomacyTrust: 35,
      preferredGovStyle: "military",
    },
  },
  pericles: {
    id: "pericles",
    name: "Pericles",
    title: "Strategos",
    nationId: "greece",
    personality: {
      archetype: "Scholar Statesman",
      aggression: 35,
      expansion: 55,
      infrastructure: 75,
      science: 90,
      wonderAffinity: 80,
      navalAffinity: 75,
      diplomacyTrust: 70,
      preferredGovStyle: "economic",
    },
  },
  hatshepsut: {
    id: "hatshepsut",
    name: "Hatshepsut",
    title: "Pharaoh",
    nationId: "egypt",
    personality: {
      archetype: "Wonder Architect",
      aggression: 30,
      expansion: 60,
      infrastructure: 85,
      science: 65,
      wonderAffinity: 90,
      navalAffinity: 45,
      diplomacyTrust: 75,
      preferredGovStyle: "economic",
    },
  },
  ramesses_ii: {
    id: "ramesses_ii",
    name: "Ramesses II",
    title: "Pharaoh",
    nationId: "egypt",
    personality: {
      archetype: "Monumental Monarch",
      aggression: 60,
      expansion: 65,
      infrastructure: 80,
      science: 55,
      wonderAffinity: 95,
      navalAffinity: 35,
      diplomacyTrust: 55,
      preferredGovStyle: "balanced",
    },
  },
  qin_shi_huang: {
    id: "qin_shi_huang",
    name: "Qin Shi Huang",
    title: "First Emperor",
    nationId: "china",
    personality: {
      archetype: "Fortress Builder",
      aggression: 65,
      expansion: 60,
      infrastructure: 85,
      science: 60,
      wonderAffinity: 85,
      navalAffinity: 35,
      diplomacyTrust: 35,
      preferredGovStyle: "military",
    },
  },
  mao_zedong: {
    id: "mao_zedong",
    name: "Mao Zedong",
    title: "Chairman",
    nationId: "china",
    personality: {
      archetype: "Collectivist",
      aggression: 70,
      expansion: 80,
      infrastructure: 75,
      science: 55,
      wonderAffinity: 45,
      navalAffinity: 40,
      diplomacyTrust: 30,
      preferredGovStyle: "military",
    },
  },
  elizabeth: {
    id: "elizabeth",
    name: "Elizabeth",
    title: "Queen",
    nationId: "england",
    personality: {
      archetype: "Maritime Merchant",
      aggression: 45,
      expansion: 60,
      infrastructure: 75,
      science: 80,
      wonderAffinity: 65,
      navalAffinity: 95,
      diplomacyTrust: 65,
      preferredGovStyle: "economic",
    },
  },
  victoria: {
    id: "victoria",
    name: "Victoria",
    title: "Queen",
    nationId: "england",
    personality: {
      archetype: "Colonial Mogul",
      aggression: 55,
      expansion: 80,
      infrastructure: 80,
      science: 70,
      wonderAffinity: 60,
      navalAffinity: 90,
      diplomacyTrust: 60,
      preferredGovStyle: "economic",
    },
  },
  frederick: {
    id: "frederick",
    name: "Frederick",
    title: "King",
    nationId: "germany",
    personality: {
      archetype: "Enlightened General",
      aggression: 65,
      expansion: 60,
      infrastructure: 75,
      science: 85,
      wonderAffinity: 60,
      navalAffinity: 40,
      diplomacyTrust: 65,
      preferredGovStyle: "balanced",
    },
  },
  bismarck: {
    id: "bismarck",
    name: "Bismarck",
    title: "Chancellor",
    nationId: "germany",
    personality: {
      archetype: "Realpolitik Strategist",
      aggression: 75,
      expansion: 70,
      infrastructure: 80,
      science: 75,
      wonderAffinity: 55,
      navalAffinity: 50,
      diplomacyTrust: 50,
      preferredGovStyle: "military",
    },
  },
  tokugawa: {
    id: "tokugawa",
    name: "Tokugawa",
    title: "Shogun",
    nationId: "japan",
    personality: {
      archetype: "Isolationist Defender",
      aggression: 65,
      expansion: 50,
      infrastructure: 65,
      science: 55,
      wonderAffinity: 40,
      navalAffinity: 55,
      diplomacyTrust: 20,
      preferredGovStyle: "military",
    },
  },
  oda_nobunaga: {
    id: "oda_nobunaga",
    name: "Oda Nobunaga",
    title: "Daimyo",
    nationId: "japan",
    personality: {
      archetype: "Unifier Warlord",
      aggression: 90,
      expansion: 75,
      infrastructure: 55,
      science: 65,
      wonderAffinity: 45,
      navalAffinity: 50,
      diplomacyTrust: 30,
      preferredGovStyle: "military",
    },
  },
  cyrus: {
    id: "cyrus",
    name: "Cyrus",
    title: "King of Kings",
    nationId: "persia",
    personality: {
      archetype: "Expansionist Sovereign",
      aggression: 70,
      expansion: 85,
      infrastructure: 70,
      science: 60,
      wonderAffinity: 60,
      navalAffinity: 40,
      diplomacyTrust: 70,
      preferredGovStyle: "balanced",
    },
  },
  darius_i: {
    id: "darius_i",
    name: "Darius I",
    title: "Shahanshah",
    nationId: "persia",
    personality: {
      archetype: "Grand Treasurer",
      aggression: 45,
      expansion: 75,
      infrastructure: 85,
      science: 75,
      wonderAffinity: 70,
      navalAffinity: 50,
      diplomacyTrust: 70,
      preferredGovStyle: "economic",
    },
  },
  louis_xiv: {
    id: "louis_xiv",
    name: "Louis XIV",
    title: "Sun King",
    nationId: "france",
    personality: {
      archetype: "Cultural Patron",
      aggression: 55,
      expansion: 60,
      infrastructure: 80,
      science: 70,
      wonderAffinity: 95,
      navalAffinity: 50,
      diplomacyTrust: 50,
      preferredGovStyle: "balanced",
    },
  },
  napoleon: {
    id: "napoleon",
    name: "Napoleon",
    title: "Emperor",
    nationId: "france",
    personality: {
      archetype: "Artillery Tactician",
      aggression: 92,
      expansion: 80,
      infrastructure: 60,
      science: 70,
      wonderAffinity: 50,
      navalAffinity: 45,
      diplomacyTrust: 30,
      preferredGovStyle: "military",
    },
  },
  gandhi: {
    id: "gandhi",
    name: "Gandhi",
    title: "Mahatma",
    nationId: "india",
    personality: {
      archetype: "Peaceful Sage",
      aggression: 15,
      expansion: 60,
      infrastructure: 80,
      science: 80,
      wonderAffinity: 75,
      navalAffinity: 40,
      diplomacyTrust: 90,
      preferredGovStyle: "economic",
    },
  },
  asoka: {
    id: "asoka",
    name: "Asoka",
    title: "Emperor",
    nationId: "india",
    personality: {
      archetype: "Enlightened Expander",
      aggression: 40,
      expansion: 80,
      infrastructure: 75,
      science: 75,
      wonderAffinity: 65,
      navalAffinity: 45,
      diplomacyTrust: 80,
      preferredGovStyle: "economic",
    },
  },
  ragnar: {
    id: "ragnar",
    name: "Ragnar",
    title: "Jarl",
    nationId: "vikings",
    personality: {
      archetype: "Sea Raider",
      aggression: 90,
      expansion: 70,
      infrastructure: 45,
      science: 50,
      wonderAffinity: 35,
      navalAffinity: 95,
      diplomacyTrust: 25,
      preferredGovStyle: "military",
    },
  },
  canute: {
    id: "canute",
    name: "Canute",
    title: "King",
    nationId: "vikings",
    personality: {
      archetype: "North Sea Sovereign",
      aggression: 65,
      expansion: 75,
      infrastructure: 70,
      science: 60,
      wonderAffinity: 55,
      navalAffinity: 90,
      diplomacyTrust: 60,
      preferredGovStyle: "balanced",
    },
  },
  washington: {
    id: "washington",
    name: "Washington",
    title: "President",
    nationId: "america",
    personality: {
      archetype: "Frontier Founder",
      aggression: 50,
      expansion: 85,
      infrastructure: 75,
      science: 70,
      wonderAffinity: 55,
      navalAffinity: 55,
      diplomacyTrust: 75,
      preferredGovStyle: "economic",
    },
  },
  roosevelt: {
    id: "roosevelt",
    name: "Roosevelt",
    title: "President",
    nationId: "america",
    personality: {
      archetype: "Industrial Visionary",
      aggression: 55,
      expansion: 75,
      infrastructure: 90,
      science: 80,
      wonderAffinity: 80,
      navalAffinity: 70,
      diplomacyTrust: 70,
      preferredGovStyle: "economic",
    },
  },
  hammurabi: {
    id: "hammurabi",
    name: "Hammurabi",
    title: "Lawgiver",
    nationId: "babylon",
    personality: {
      archetype: "Codifier Statesman",
      aggression: 50,
      expansion: 65,
      infrastructure: 85,
      science: 85,
      wonderAffinity: 75,
      navalAffinity: 35,
      diplomacyTrust: 65,
      preferredGovStyle: "balanced",
    },
  },
  nebuchadnezzar_ii: {
    id: "nebuchadnezzar_ii",
    name: "Nebuchadnezzar II",
    title: "King",
    nationId: "babylon",
    personality: {
      archetype: "Grand Architect",
      aggression: 70,
      expansion: 65,
      infrastructure: 85,
      science: 80,
      wonderAffinity: 95,
      navalAffinity: 30,
      diplomacyTrust: 45,
      preferredGovStyle: "balanced",
    },
  },
  saladin: {
    id: "saladin",
    name: "Saladin",
    title: "Sultan",
    nationId: "arabia",
    personality: {
      archetype: "Chivalrous Defender",
      aggression: 55,
      expansion: 65,
      infrastructure: 75,
      science: 80,
      wonderAffinity: 65,
      navalAffinity: 45,
      diplomacyTrust: 75,
      preferredGovStyle: "balanced",
    },
  },
  harun_al_rashid: {
    id: "harun_al_rashid",
    name: "Harun al-Rashid",
    title: "Caliph",
    nationId: "arabia",
    personality: {
      archetype: "Golden Age Patron",
      aggression: 35,
      expansion: 65,
      infrastructure: 85,
      science: 92,
      wonderAffinity: 80,
      navalAffinity: 55,
      diplomacyTrust: 75,
      preferredGovStyle: "economic",
    },
  },
  peter: {
    id: "peter",
    name: "Peter",
    title: "Tsar",
    nationId: "russia",
    personality: {
      archetype: "Modernizer",
      aggression: 70,
      expansion: 85,
      infrastructure: 80,
      science: 80,
      wonderAffinity: 55,
      navalAffinity: 70,
      diplomacyTrust: 50,
      preferredGovStyle: "balanced",
    },
  },
  catherine: {
    id: "catherine",
    name: "Catherine",
    title: "Empress",
    nationId: "russia",
    personality: {
      archetype: "Imperial Strategist",
      aggression: 75,
      expansion: 85,
      infrastructure: 75,
      science: 70,
      wonderAffinity: 70,
      navalAffinity: 50,
      diplomacyTrust: 40,
      preferredGovStyle: "military",
    },
  },
  genghis_khan: {
    id: "genghis_khan",
    name: "Genghis Khan",
    title: "Khagan",
    nationId: "mongols",
    personality: {
      archetype: "Steppe Conqueror",
      aggression: 96,
      expansion: 90,
      infrastructure: 40,
      science: 45,
      wonderAffinity: 25,
      navalAffinity: 25,
      diplomacyTrust: 20,
      preferredGovStyle: "military",
    },
  },
  kublai_khan: {
    id: "kublai_khan",
    name: "Kublai Khan",
    title: "Great Khan",
    nationId: "mongols",
    personality: {
      archetype: "Imperial Administrator",
      aggression: 75,
      expansion: 85,
      infrastructure: 75,
      science: 65,
      wonderAffinity: 60,
      navalAffinity: 55,
      diplomacyTrust: 50,
      preferredGovStyle: "balanced",
    },
  },
  isabella: {
    id: "isabella",
    name: "Isabella",
    title: "Queen",
    nationId: "spain",
    personality: {
      archetype: "Zealous Sovereign",
      aggression: 70,
      expansion: 75,
      infrastructure: 70,
      science: 60,
      wonderAffinity: 70,
      navalAffinity: 80,
      diplomacyTrust: 45,
      preferredGovStyle: "military",
    },
  },
  philip_ii: {
    id: "philip_ii",
    name: "Philip II",
    title: "King",
    nationId: "spain",
    personality: {
      archetype: "Armada Monarch",
      aggression: 65,
      expansion: 70,
      infrastructure: 80,
      science: 60,
      wonderAffinity: 65,
      navalAffinity: 85,
      diplomacyTrust: 40,
      preferredGovStyle: "balanced",
    },
  },
  suleiman: {
    id: "suleiman",
    name: "Suleiman",
    title: "Sultan",
    nationId: "ottomans",
    personality: {
      archetype: "Magnificent Lawgiver",
      aggression: 75,
      expansion: 75,
      infrastructure: 80,
      science: 70,
      wonderAffinity: 75,
      navalAffinity: 65,
      diplomacyTrust: 55,
      preferredGovStyle: "balanced",
    },
  },
  mehmed_ii: {
    id: "mehmed_ii",
    name: "Mehmed II",
    title: "Conqueror",
    nationId: "ottomans",
    personality: {
      archetype: "Siege Conqueror",
      aggression: 90,
      expansion: 80,
      infrastructure: 65,
      science: 70,
      wonderAffinity: 50,
      navalAffinity: 65,
      diplomacyTrust: 35,
      preferredGovStyle: "military",
    },
  },
  montezuma: {
    id: "montezuma",
    name: "Montezuma",
    title: "Tlatoani",
    nationId: "aztecs",
    personality: {
      archetype: "Jaguar Warlord",
      aggression: 95,
      expansion: 75,
      infrastructure: 50,
      science: 45,
      wonderAffinity: 45,
      navalAffinity: 30,
      diplomacyTrust: 20,
      preferredGovStyle: "military",
    },
  },
  itzcoatl: {
    id: "itzcoatl",
    name: "Itzcoatl",
    title: "Tlatoani",
    nationId: "aztecs",
    personality: {
      archetype: "Triple Alliance Architect",
      aggression: 78,
      expansion: 75,
      infrastructure: 70,
      science: 55,
      wonderAffinity: 60,
      navalAffinity: 35,
      diplomacyTrust: 55,
      preferredGovStyle: "military",
    },
  },
  hannibal: {
    id: "hannibal",
    name: "Hannibal",
    title: "General",
    nationId: "carthage",
    personality: {
      archetype: "Master Tactician",
      aggression: 85,
      expansion: 70,
      infrastructure: 65,
      science: 65,
      wonderAffinity: 45,
      navalAffinity: 75,
      diplomacyTrust: 40,
      preferredGovStyle: "military",
    },
  },
  dido: {
    id: "dido",
    name: "Dido",
    title: "Queen",
    nationId: "carthage",
    personality: {
      archetype: "Phoenician Founder",
      aggression: 45,
      expansion: 80,
      infrastructure: 80,
      science: 70,
      wonderAffinity: 65,
      navalAffinity: 90,
      diplomacyTrust: 65,
      preferredGovStyle: "economic",
    },
  },
};

export function getLeadersForNation(nationId: NationId): LeaderDef[] {
  return LEADER_IDS.map((id) => LEADERS[id]).filter((l) => l.nationId === nationId);
}

export function isNationId(v: unknown): v is NationId {
  return typeof v === "string" && (NATION_IDS as readonly string[]).includes(v);
}

export function isLeaderId(v: unknown): v is LeaderId {
  return typeof v === "string" && (LEADER_IDS as readonly string[]).includes(v);
}

/**
 * Checks whether a single trait discounts a unit definition (strictly from `UnitTypeDef` stats).
 */
function traitUnitDiscountPct(traitId: TraitId, def: UnitTypeDef): number {
  const pct = TRAITS[traitId].standardDiscountPct;
  switch (traitId) {
    case "aggressive":
      return isLandClass(def.unitClass) &&
        !def.canFoundCity &&
        !def.canWorkTiles &&
        def.bombardRate === 0 &&
        def.attack >= 2 &&
        def.attack >= def.defense
        ? pct
        : 0;
    case "protective":
      return isLandClass(def.unitClass) &&
        !def.canFoundCity &&
        !def.canWorkTiles &&
        def.bombardRate === 0 &&
        def.defense >= 2 &&
        def.defense > def.attack
        ? pct
        : 0;
    case "expansive":
      return def.canFoundCity || def.canWorkTiles ? pct : 0;
    case "financial":
      return def.canEstablishTradeRoute ? pct : 0;
    case "seafaring":
      return isSeaClass(def.unitClass) ? pct : 0;
    case "industrious":
    case "philosophical":
    case "spiritual":
      return 0;
  }
}

/**
 * Checks whether a single trait discounts a building/wonder definition (strictly from `BuildingDef` stats).
 */
function traitBuildingDiscountPct(traitId: TraitId, def: BuildingDef): number {
  if (def.isCapitalization || def.isSpacePart) return 0;
  const trait = TRAITS[traitId];
  const pct = trait.standardDiscountPct;

  if (def.isSmallWonder) {
    return traitId === "industrious" ? (trait.wonderDiscountPct ?? 15) : 0;
  }

  switch (traitId) {
    case "aggressive":
      return def.producesVeteranLand ? pct : 0;
    case "protective":
      return def.landDefenseBonusPct > 0 ||
        (def.seaDefenseBonusPct ?? 0) > 0 ||
        (def.airDefenseBonusPct ?? 0) > 0 ||
        (def.sdiDefensePct ?? 0) > 0
        ? pct
        : 0;
    case "industrious":
      return (def.shieldBonusPct ?? 0) > 0 || def.powerPlantTier !== undefined ? pct : 0;
    case "expansive":
      return def.growthFoodPct > 0 || def.sizeCapUnlock !== undefined ? pct : 0;
    case "philosophical":
      return def.scienceBonusPct > 0 ? pct : 0;
    case "financial":
      return def.goldBonusPct > 0 || (def.roadTradeBonusPct ?? 0) > 0 ? pct : 0;
    case "spiritual":
      return def.contentCitizens > 0 || def.corruptionReductionPct > 0 ? pct : 0;
    case "seafaring":
      return (def.oceanFoodBonus ?? 0) > 0 || (def.oceanShieldBonus ?? 0) > 0 || def.producesVeteranSea ? pct : 0;
  }
}

/**
 * Returns the maximum production cost discount percentage (0..25) granted by a nation's 2 traits for a unit.
 */
export function getUnitProductionDiscountPct(unitId: UnitTypeId, nationId?: NationId | null): number {
  if (!nationId) return 0;
  const nation = NATIONS[nationId];
  const def = UNIT_TYPES[unitId];
  return Math.max(traitUnitDiscountPct(nation.traits[0], def), traitUnitDiscountPct(nation.traits[1], def));
}

/**
 * Returns the maximum production cost discount percentage (0..25) granted by a nation's 2 traits for a building/wonder.
 */
export function getBuildingProductionDiscountPct(buildingId: BuildingId, nationId?: NationId | null): number {
  if (!nationId) return 0;
  const nation = NATIONS[nationId];
  const def = BUILDINGS[buildingId];
  return Math.max(traitBuildingDiscountPct(nation.traits[0], def), traitBuildingDiscountPct(nation.traits[1], def));
}

/**
 * Effective shield build cost for a unit after applying the nation's production trait discount.
 */
export function getEffectiveUnitBuildCost(unitId: UnitTypeId, nationId?: NationId | null): number {
  const base = UNIT_TYPES[unitId].buildCost;
  const disc = getUnitProductionDiscountPct(unitId, nationId);
  if (disc <= 0) return base;
  return Math.max(5, Math.round((base * (100 - disc)) / 100));
}

/**
 * Effective shield build cost for a building or wonder after applying the nation's production trait discount.
 */
export function getEffectiveBuildingBuildCost(buildingId: BuildingId, nationId?: NationId | null): number {
  const base = BUILDINGS[buildingId].buildCost;
  const disc = getBuildingProductionDiscountPct(buildingId, nationId);
  if (disc <= 0) return base;
  return Math.max(5, Math.round((base * (100 - disc)) / 100));
}
