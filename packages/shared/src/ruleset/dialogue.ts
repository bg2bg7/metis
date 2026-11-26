/**
 * Civ 4-Style Diplomatic Attitude Types & Customizable Per-Leader Dialogue (Milestone 12).
 *
 * - Defines the 5-tier attitude scale (`furious` .. `friendly`), modifier breakdown types,
 *   and consistent UI labels/colors.
 * - Defines historically flavored dialogue lines for all 24 Leaders across 12 diplomatic
 *   triggers, with archetype-based fallbacks so every leader/nation always has cohesive speech.
 */

import { LEADERS, type LeaderId, type LeaderPersonality } from "./nations";

export type AttitudeTier = "furious" | "annoyed" | "cautious" | "pleased" | "friendly";

export const ATTITUDE_TIERS: readonly AttitudeTier[] = [
  "furious",
  "annoyed",
  "cautious",
  "pleased",
  "friendly",
];

export interface AttitudeModifier {
  readonly code: string;
  readonly delta: number;
  readonly label: string;
}

export interface AttitudeBreakdown {
  readonly score: number;
  readonly tier: AttitudeTier;
  readonly modifiers: readonly AttitudeModifier[];
}

export const ATTITUDE_TIER_LABELS: Record<AttitudeTier, string> = {
  furious: "Furious",
  annoyed: "Annoyed",
  cautious: "Cautious",
  pleased: "Pleased",
  friendly: "Friendly",
};

export const ATTITUDE_TIER_COLORS: Record<AttitudeTier, readonly [number, number, number]> = {
  furious: [245, 85, 85],
  annoyed: [245, 155, 85],
  cautious: [220, 210, 145],
  pleased: [125, 225, 145],
  friendly: [105, 215, 255],
};

/**
 * Maps a numeric Civ 4-style attitude score to one of the 5 attitude tiers.
 */
export function attitudeScoreToTier(score: number): AttitudeTier {
  if (score >= 8) return "friendly";
  if (score >= 3) return "pleased";
  if (score >= -2) return "cautious";
  if (score >= -7) return "annoyed";
  return "furious";
}

export type DialogueTrigger =
  | "first_contact"
  | "greeting_friendly"
  | "greeting_pleased"
  | "greeting_cautious"
  | "greeting_annoyed"
  | "greeting_furious"
  | "war_declared"
  | "peace_agreed"
  | "cease_fire_agreed"
  | "alliance_agreed"
  | "treaty_accepted"
  | "treaty_rejected";

export const DIALOGUE_TRIGGERS: readonly DialogueTrigger[] = [
  "first_contact",
  "greeting_friendly",
  "greeting_pleased",
  "greeting_cautious",
  "greeting_annoyed",
  "greeting_furious",
  "war_declared",
  "peace_agreed",
  "cease_fire_agreed",
  "alliance_agreed",
  "treaty_accepted",
  "treaty_rejected",
];

export type LeaderDialogueSet = Partial<Record<DialogueTrigger, string>>;

export function attitudeTierToGreetingTrigger(tier: AttitudeTier): DialogueTrigger {
  switch (tier) {
    case "friendly":
      return "greeting_friendly";
    case "pleased":
      return "greeting_pleased";
    case "cautious":
      return "greeting_cautious";
    case "annoyed":
      return "greeting_annoyed";
    case "furious":
      return "greeting_furious";
  }
}

export const LEADER_DIALOGUE: Record<LeaderId, LeaderDialogueSet> = {
  julius_caesar: {
    first_contact: "Hail! I am Julius Caesar of Rome. Stand beside the eagles, or be swept aside by them.",
    greeting_friendly: "Salve, honored friend! Rome remembers those who march in step with her glory.",
    greeting_pleased: "Greetings. Our legions respect your realm, and our Senate welcomes your envoys.",
    greeting_cautious: "Speak plainly. Rome judges nations by deeds and steel, not empty courtesies.",
    greeting_annoyed: "Your ambitions crowd Roman borders. Tread lightly before the Rubicon is crossed.",
    greeting_furious: "You dare send envoys to Caesar? My legions sharpen their gladii for your walls.",
    war_declared: "Alea iacta est — the die is cast! Rome marches to war!",
    peace_agreed: "The swords are sheathed for now. Let Pax Romana endure while you keep your word.",
    cease_fire_agreed: "A truce, then. Do not mistake Roman restraint for weakness.",
    alliance_agreed: "Our banners shall fly together! No empire on earth can withstand our combined might.",
    treaty_accepted: "A sound bargain. Rome honors a fair compact.",
    treaty_rejected: "Unacceptable. Bring terms worthy of the Roman Republic next time.",
  },
  augustus_caesar: {
    first_contact: "Welcome to Rome. I am Augustus; I intend to leave this world built of marble, not brick.",
    greeting_friendly: "My esteemed friend! Together our realms bring order and prosperity to the ages.",
    greeting_pleased: "Peace and commerce flourish between us. What business brings your envoy?",
    greeting_cautious: "State your proposal clearly. Stability demands careful stewardship.",
    greeting_annoyed: "Your recent conduct disrupts the order of nations. Reconsider your course.",
    greeting_furious: "You have chosen chaos over civilization. Rome will restore order by force.",
    war_declared: "You have forced Rome's hand. Our legions will secure a lasting peace by conquest.",
    peace_agreed: "Let peace return so our roads, forums, and cities may prosper once more.",
    cease_fire_agreed: "We accept a pause in hostilities. Use these years wisely.",
    alliance_agreed: "An imperial pact! Together we shall anchor the peace of the entire world.",
    treaty_accepted: "Well negotiated. The Senate ratifies your proposal.",
    treaty_rejected: "This arrangement does not serve the stability of Rome.",
  },
  alexander: {
    first_contact: "I am Alexander of Greece! Show me if your armies have the courage to match my phalanx.",
    greeting_friendly: "Hail, worthy comrade! Few rulers earn the respect of Macedon's king.",
    greeting_pleased: "Well met! There is room yet for both our names in the annals of glory.",
    greeting_cautious: "What do you want? I have worlds left to conquer and little patience for trifles.",
    greeting_annoyed: "You test my patience. My Companions grow restless waiting for a worthy foe.",
    greeting_furious: "Coward and oathbreaker! We shall meet on the field where steel settles all.",
    war_declared: "Sound the horns! Let us see if your cities can stand before the might of Greece!",
    peace_agreed: "A brief respite from the campaign. Enjoy it while my armies look elsewhere.",
    cease_fire_agreed: "Very well — a truce, though glory rarely waits long.",
    alliance_agreed: "Fight beside me, and we shall carve our names to the ends of the earth!",
    treaty_accepted: "Agreed! Swift terms suit a soldier.",
    treaty_rejected: "Ha! Take your timid parchment back to your scribes.",
  },
  pericles: {
    first_contact: "Greetings from Athens. I am Pericles; may reason, art, and wisdom guide our meeting.",
    greeting_friendly: "Welcome, noble friend! Our scholars and citizens speak of your people with admiration.",
    greeting_pleased: "It is a pleasure to receive your envoys. Let our trade and learning enrich us both.",
    greeting_cautious: "Athens listens with an open mind, yet never without vigilance. What do you propose?",
    greeting_annoyed: "Your actions offend both justice and prudence. We watch your borders closely.",
    greeting_furious: "Tyranny and aggression find no shelter before Athens. Our hoplites stand ready.",
    war_declared: "If you force conflict upon us, you will discover the resolve of free citizens!",
    peace_agreed: "Wisdom prevails at last. Let our people return to philosophy, trade, and building.",
    cease_fire_agreed: "Let arms fall silent so cooler heads may negotiate a true peace.",
    alliance_agreed: "A league of enlightened states! Together we shall illuminate the world.",
    treaty_accepted: "A balanced and thoughtful accord. Athens accepts.",
    treaty_rejected: "The Assembly finds these terms unequal. We must decline.",
  },
  hatshepsut: {
    first_contact: "May the sun bless our meeting. I am Pharaoh Hatshepsut of Egypt, builder of monuments and trade.",
    greeting_friendly: "Beloved friend of the Nile! Egypt's harbors and temples are ever open to you.",
    greeting_pleased: "Welcome! Peaceful commerce brings greater wealth than any blade.",
    greeting_cautious: "Egypt seeks harmony, yet guards her treasures carefully. Speak your mind.",
    greeting_annoyed: "Dark clouds gather between our peoples. Mend your ways before trust is lost.",
    greeting_furious: "You have spurned peace and insulted the Two Lands. Expect no mercy from Egypt.",
    war_declared: "Even the Nile floods when provoked! Egypt defends her destiny!",
    peace_agreed: "At last, tranquility returns to the valley. May our caravans travel safely again.",
    cease_fire_agreed: "Let us lay down our arms and give diplomacy a chance to bloom.",
    alliance_agreed: "Our nations are bound in golden friendship! Together we shall build wonders for eternity.",
    treaty_accepted: "This pleases the throne. Egypt gladly agrees.",
    treaty_rejected: "No, this bargain diminishes Egypt. We must decline.",
  },
  ramesses_ii: {
    first_contact: "Behold Ramesses, Pharaoh of Egypt! Gaze upon our monuments and know true greatness.",
    greeting_friendly: "Hail, esteemed sovereign! Your friendship is worthy of being carved in stone.",
    greeting_pleased: "You show proper respect to Egypt. Speak, and Pharaoh shall listen.",
    greeting_cautious: "Many rulers rise and fade like desert wind. Prove your worth in our dealings.",
    greeting_annoyed: "You try Pharaoh's patience. Remember how swiftly Egypt's chariots ride.",
    greeting_furious: "Insolent upstart! Your cities will crumble while Egypt's temples endure forever!",
    war_declared: "Ready the war chariots! Ramesses rides forth to eternal victory!",
    peace_agreed: "Pharaoh grants you peace. Let this treaty be inscribed in silver and honored.",
    cease_fire_agreed: "A temporary halt to battle. Use it to reconsider your folly.",
    alliance_agreed: "Together our empires shall raise monuments that outlive the stars!",
    treaty_accepted: "Pharaoh approves. So it is written, so it shall be done.",
    treaty_rejected: "Do you jest before the throne of Egypt? Offer better terms.",
  },
  qin_shi_huang: {
    first_contact: "I am Qin Shi Huang, First Emperor of China. Order is forged by law, walls, and iron will.",
    greeting_friendly: "You have proven yourself a reliable sovereign. China respects strength paired with discipline.",
    greeting_pleased: "Our relations remain orderly. Present your proposal.",
    greeting_cautious: "Trust is a luxury few emperors survive. State your business concisely.",
    greeting_annoyed: "Your disorder spills toward China's frontier. Do not provoke the Middle Kingdom.",
    greeting_furious: "You are a threat to all under Heaven. My armies will erase your name from history.",
    war_declared: "Chaos ends today! China's banners advance upon your territory!",
    peace_agreed: "Peace is restored by imperial decree. Violate it at your peril.",
    cease_fire_agreed: "We grant a cease-fire. Our walls will remain manned.",
    alliance_agreed: "An iron compact! Together we shall impose order upon a fractured world.",
    treaty_accepted: "Acceptable. Let the imperial seal be affixed.",
    treaty_rejected: "Insufficient. China does not sign flawed decrees.",
  },
  mao_zedong: {
    first_contact: "Greetings from China. I am Mao Zedong; power flows from the determination of the people.",
    greeting_friendly: "Comrade! Together our peoples stand firm against every reactionary force.",
    greeting_pleased: "Good to see you. Practical cooperation serves both our nations.",
    greeting_cautious: "Every nation acts in its own interest. Tell me what you truly seek.",
    greeting_annoyed: "Your policies smell of arrogance. China will not be pushed around.",
    greeting_furious: "Paper tigers make loud noises before they fall! Prepare to face China's wrath!",
    war_declared: "The struggle is joined! Our people's armies march forward!",
    peace_agreed: "The fighting ends for now. We shall rebuild and stay vigilant.",
    cease_fire_agreed: "A tactical pause suits us. Keep your troops off our borders.",
    alliance_agreed: "Solidarity in action! Together we are unbreakable.",
    treaty_accepted: "We agree. Let action match words.",
    treaty_rejected: "No. That deal only serves your side.",
  },
  elizabeth: {
    first_contact: "Welcome! I am Queen Elizabeth of England. May our ships meet in trade, not broadsides.",
    greeting_friendly: "Dearest friend! England's fleets and merchants salute your prosperity.",
    greeting_pleased: "A pleasant day to negotiate, is it not? England values profitable friendships.",
    greeting_cautious: "Speak, envoy. England keeps a sharp eye on both her ledger and her coastlines.",
    greeting_annoyed: "Your recent behavior is most vexing. Do not test the Royal Navy's patience.",
    greeting_furious: "You have pushed England far beyond courtesy! Expect our cannons on your horizon!",
    war_declared: "Let the drums beat to quarters! England declares war!",
    peace_agreed: "Peace is good for the treasury and the realm. May our ships sail freely again.",
    cease_fire_agreed: "A sensible truce. Let us talk trade rather than powder.",
    alliance_agreed: "An alliance of crowns and seas! Together we shall rule the waves and the markets.",
    treaty_accepted: "Splendid! A most advantageous agreement for both crowns.",
    treaty_rejected: "We are not amused by such lopsided terms. Declined.",
  },
  victoria: {
    first_contact: "Greetings. I am Queen Victoria of England, sovereign of an empire of industry and sea.",
    greeting_friendly: "A warm welcome, trusted friend! Our empires set the standard for the modern world.",
    greeting_pleased: "England is pleased with our cordial ties. How may we further our mutual interests?",
    greeting_cautious: "Let us conduct our affairs with proper decorum and clear terms.",
    greeting_annoyed: "Your conduct is most improper. England expects far better from its neighbors.",
    greeting_furious: "We are not amused — and we will tolerate your aggression no longer!",
    war_declared: "The Empire is roused! Our fleets and regiments march to war!",
    peace_agreed: "Order and commerce are restored. See that you uphold this treaty.",
    cease_fire_agreed: "We shall suspend hostilities while diplomats work out proper terms.",
    alliance_agreed: "A grand alliance! Together our industry and fleets will shape the century.",
    treaty_accepted: "Quite satisfactory. England accepts your terms.",
    treaty_rejected: "Unthinkable. England cannot consent to such an arrangement.",
  },
  frederick: {
    first_contact: "Good day! I am Frederick of Germany — a servant of my state, in both arts and arms.",
    greeting_friendly: "Ah, my respected friend! Nothing pleases me more than wise counsel and loyal allies.",
    greeting_pleased: "Welcome to court. Let reason and mutual benefit guide our discussion.",
    greeting_cautious: "Diplomacy without arms is like music without instruments. What do you propose?",
    greeting_annoyed: "Your maneuvers are transparent and unwise. Germany is always prepared.",
    greeting_furious: "You have chosen enmity with Prussia's discipline. You will regret this folly!",
    war_declared: "To the field! Let swiftness and discipline decide the day!",
    peace_agreed: "War is a costly instrument; peace is the wiser state when honor is satisfied.",
    cease_fire_agreed: "Let the cannons cool while we weigh a lasting settlement.",
    alliance_agreed: "A strategic partnership of equals! Our enemies will think twice before moving.",
    treaty_accepted: "Well reasoned. Germany accepts.",
    treaty_rejected: "A poor calculation on your part. We must decline.",
  },
  bismarck: {
    first_contact: "I am Chancellor Bismarck of Germany. Great questions are decided by iron and blood — and sharp diplomacy.",
    greeting_friendly: "A rare thing in politics: a partner whose word actually holds weight. Welcome.",
    greeting_pleased: "Our interests align nicely. Let us make pragmatic use of this moment.",
    greeting_cautious: "Every treaty lasts only as long as mutual interest endures. State your offer.",
    greeting_annoyed: "You are playing a dangerous game near German borders. Rethink your leverage.",
    greeting_furious: "You have left no room for diplomacy. Iron and blood will answer you now!",
    war_declared: "The diplomatic chessboard is cleared. Germany declares war!",
    peace_agreed: "A pragmatic peace. We have achieved what we needed for now.",
    cease_fire_agreed: "A cease-fire serves our current timetable. Agreed.",
    alliance_agreed: "A masterful alliance! Together we hold the balance of power.",
    treaty_accepted: "Sensible realpolitik. Signed.",
    treaty_rejected: "Your offer lacks leverage. Come back with serious terms.",
  },
  tokugawa: {
    first_contact: "I am Shogun Tokugawa of Japan. Keep your distance, respect our shores, and we may coexist.",
    greeting_friendly: "Few outsiders earn Japan's trust. You have proven yourself an exception.",
    greeting_pleased: "Your conduct has been disciplined. Speak briefly.",
    greeting_cautious: "Foreigners bring disorder. State what you want and leave swiftly.",
    greeting_annoyed: "Your presence near our borders is unwelcome. Withdraw before steel is drawn.",
    greeting_furious: "Barbarian meddler! Japan's blades will drive you from our sight!",
    war_declared: "Enough talk! The Shogunate marches to war!",
    peace_agreed: "Peace is signed. Now stay behind your own borders.",
    cease_fire_agreed: "A truce, nothing more. Do not expect open doors.",
    alliance_agreed: "An oath of honor binds us. Japan does not break its sworn word lightly.",
    treaty_accepted: "So be it. The Shogunate agrees.",
    treaty_rejected: "No. Japan needs nothing you are offering.",
  },
  oda_nobunaga: {
    first_contact: "I am Oda Nobunaga! The old order burns away so the strong may forge a new world.",
    greeting_friendly: "Ha! A ruler with fire and steel to match my own! What shall we conquer next?",
    greeting_pleased: "You have spine. That makes you worth speaking to.",
    greeting_cautious: "Hesitation is death. Make your offer quickly or get out of my way.",
    greeting_annoyed: "Weakness and insolence irritate me. Watch your neck.",
    greeting_furious: "I will burn your castles to ash and scatter your banners to the wind!",
    war_declared: "Tenka Fubu! Draw your blades — Japan rides to war!",
    peace_agreed: "Peace for now. Sharpen your weapons; the world never stays quiet for long.",
    cease_fire_agreed: "A brief pause while I reload. Do not waste it.",
    alliance_agreed: "Ride with me, and every rival between here and the sea will kneel!",
    treaty_accepted: "Good. Decisive terms.",
    treaty_rejected: "Pathetic! Take this insult out of my camp!",
  },
  cyrus: {
    first_contact: "Greetings, traveler! I am Cyrus, King of Kings of Persia. Treat others justly and our roads are yours.",
    greeting_friendly: "Welcome, honored ally! Persia celebrates our enduring brotherhood.",
    greeting_pleased: "May peace and abundance bless your realm. How may Persia assist you?",
    greeting_cautious: "I listen to all envoys fairly. Speak your intentions openly.",
    greeting_annoyed: "Unjust deeds strain our goodwill. Turn back toward fairness.",
    greeting_furious: "You have betrayed decency and provoked Persia's wrath! Prepare for battle!",
    war_declared: "The Immortals march! Persia answers injustice with force!",
    peace_agreed: "Mercy and peace rebuild what war tears down. Let us live as neighbors.",
    cease_fire_agreed: "Let the bloodshed stop while we seek a noble peace.",
    alliance_agreed: "Our peoples unite under a banner of honor! No foe shall divide us.",
    treaty_accepted: "A fair and honorable compact. Persia agrees.",
    treaty_rejected: "I cannot accept terms that burden my people unfairly.",
  },
  darius_i: {
    first_contact: "Welcome! I am Darius, Shahanshah of Persia. Royal roads, coin, and order bind great empires.",
    greeting_friendly: "My most prosperous friend! Our treasuries and trade routes flourish together.",
    greeting_pleased: "Good commerce makes good neighbors. What proposal do you bring?",
    greeting_cautious: "Let us examine the numbers carefully before making any promises.",
    greeting_annoyed: "Your recklessness disrupts trade and stability. Persia does not appreciate waste.",
    greeting_furious: "You threaten the prosperity of the Persian Empire! You will pay dearly!",
    war_declared: "If coin and counsel fail, Persia's armies will settle the account!",
    peace_agreed: "A wise settlement. Trade resumes, and the Royal Road opens once more.",
    cease_fire_agreed: "Let us pause hostilities and tally the cost of this war.",
    alliance_agreed: "A golden alliance! Together our wealth and reach will be unmatched.",
    treaty_accepted: "The numbers are sound. Persia accepts.",
    treaty_rejected: "A losing ledger for Persia. We must decline.",
  },
  louis_xiv: {
    first_contact: "Bienvenue! I am Louis XIV of France, the Sun King. Behold the pinnacle of culture and grandeur!",
    greeting_friendly: "Ah, my most refined friend! Your court almost rivals the splendor of Versailles!",
    greeting_pleased: "France receives you warmly. Good taste and courtesy always open doors here.",
    greeting_cautious: "Speak, envoy — and do try to make your offer worthy of the Sun King's time.",
    greeting_annoyed: "How provincial and tiresome your behavior has become. France is displeased.",
    greeting_furious: "Such grotesque insolence! France will teach you humility on the battlefield!",
    war_declared: "L'Etat, c'est moi — and France marches to war for glory!",
    peace_agreed: "Magnificent! Now let us return to architecture, music, and civilized diplomacy.",
    cease_fire_agreed: "A brief intermission in this dreary conflict. Very well.",
    alliance_agreed: "A dazzling alliance! Together we shall outshine every court in the world!",
    treaty_accepted: "Tres bien! An arrangement worthy of Versailles.",
    treaty_rejected: "Non! Do not insult France with such shabby terms.",
  },
  napoleon: {
    first_contact: "I am Emperor Napoleon of France. Show me audacity and skill, and you will have my attention.",
    greeting_friendly: "Salut, mon ami! With allies like you, all of Europe — nay, the world — is within reach!",
    greeting_pleased: "Good! You understand power and timing. What is your proposition?",
    greeting_cautious: "Speak quickly. Campaigns are won by minutes, not endless chatter.",
    greeting_annoyed: "Your armies look fragile, and your diplomacy looks worse. Be careful.",
    greeting_furious: "You dare challenge the Grande Armee? My artillery will shatter your lines!",
    war_declared: "Vive l'Empereur! Forward the artillery — France declares war!",
    peace_agreed: "Peace signed on my terms. Do not mistake a treaty for surrender of ambition.",
    cease_fire_agreed: "A truce to regroup the corps. Agreed.",
    alliance_agreed: "An unstoppable coalition! Together we shall redraw every map!",
    treaty_accepted: "Decisive and favorable. France accepts.",
    treaty_rejected: "Absurd! You negotiate as if you had won the battle.",
  },
  gandhi: {
    first_contact: "Namaste! I am Gandhi of India. May truth and non-violence guide our two nations in peace.",
    greeting_friendly: "My dear friend! Our harmony is a beacon of hope for the entire world.",
    greeting_pleased: "Peace be with you. India always welcomes dialogue and cooperation.",
    greeting_cautious: "Let us speak with honesty and patience; understanding dissolves fear.",
    greeting_annoyed: "Your aggressive path brings suffering to many. I urge you to choose peace.",
    greeting_furious: "Even patience has limits when aggression threatens our people's survival.",
    war_declared: "With heavy heart, India must defend her people against your tyranny.",
    peace_agreed: "At last! Peace is the only true victory for humanity.",
    cease_fire_agreed: "Let the weapons fall silent today so healing may begin.",
    alliance_agreed: "A fellowship of peace and mutual protection! India gladly joins hands with you.",
    treaty_accepted: "A fair and peaceful agreement. India accepts with gratitude.",
    treaty_rejected: "I must gently decline; this proposal is not just for our people.",
  },
  asoka: {
    first_contact: "Greetings! I am Emperor Asoka of India. Once I knew conquest; now I seek enlightened rule.",
    greeting_friendly: "Welcome, cherished friend! Our partnership spreads prosperity and wisdom.",
    greeting_pleased: "India values our peaceful relations. What matter shall we discuss?",
    greeting_cautious: "Speak candidly. Wisdom weighs both compassion and vigilance.",
    greeting_annoyed: "Your actions sow needless strife. India hopes you will reconsider.",
    greeting_furious: "Do not mistake India's love of peace for helplessness! We remember how to fight!",
    war_declared: "You have left dharma no choice — India takes up arms to end your aggression!",
    peace_agreed: "Blessed be peace! Let our cities grow in tranquility once more.",
    cease_fire_agreed: "We welcome this cease-fire as the first step toward lasting harmony.",
    alliance_agreed: "An enlightened alliance! Together we shall protect and uplift our peoples.",
    treaty_accepted: "A wise and equitable pact. India agrees.",
    treaty_rejected: "This offer lacks balance. India must decline.",
  },
  ragnar: {
    first_contact: "Ho! I am Jarl Ragnar of the Vikings! Keep your coasts guarded if your silver shines too bright!",
    greeting_friendly: "Skal, shield-brother! Mead flows freely for a friend who fights with honor!",
    greeting_pleased: "A hearty welcome! Good trade is almost as sweet as a good raid.",
    greeting_cautious: "Speak up, landlubber! What brings you to the longhall?",
    greeting_annoyed: "Your soft talk grates on my ears. My longships itch for open water.",
    greeting_furious: "Odin calls for blood! Our axes will split your shields before dawn!",
    war_declared: "Launch the longships! Sound the war-horn — the Vikings come for plunder!",
    peace_agreed: "Ha! We sheathe the axes for now — there is gold to count and ships to build.",
    cease_fire_agreed: "A truce until the winter storms pass. Fair enough.",
    alliance_agreed: "Shield to shield! Together we will raid every shore on the map!",
    treaty_accepted: "A good haul! We have a deal!",
    treaty_rejected: "Bah! Keep your stingy offer before I take it by force!",
  },
  canute: {
    first_contact: "Hail! I am King Canute of the Vikings, ruler of sea lanes, trade, and iron-clad fleets.",
    greeting_friendly: "Welcome, esteemed ally! Our ships command the waves in brotherhood.",
    greeting_pleased: "Fair winds to your realm. Let us talk trade and mutual strength.",
    greeting_cautious: "The sea respects only preparation. State your terms clearly.",
    greeting_annoyed: "You crowd our sea lanes and test our goodwill. Steer a wiser course.",
    greeting_furious: "You have made an enemy of the North Sea! Our fleets will darken your shores!",
    war_declared: "Hoist the war banners! The Viking fleet sails against you!",
    peace_agreed: "Peace is signed. May our harbors prosper and our ships sail unmolested.",
    cease_fire_agreed: "We agree to a cease-fire. Honor it on land and sea alike.",
    alliance_agreed: "A mighty maritime alliance! Together no coast can defy us.",
    treaty_accepted: "A fair compact between strong realms. Agreed.",
    treaty_rejected: "Not good enough. Return when you value our strength properly.",
  },
  washington: {
    first_contact: "Good day. I am President Washington of America. We seek fair trade, liberty, and honest dealings.",
    greeting_friendly: "Welcome, steadfast friend! America prizes allies who stand by their principles.",
    greeting_pleased: "It is good to meet in peace. How can our two republics work together?",
    greeting_cautious: "America seeks no entanglements without clear merit. What do you propose?",
    greeting_annoyed: "Your recent actions strain the goodwill of our citizens. Let us speak plainly.",
    greeting_furious: "We have endured enough provocation! America will defend her liberty by arms!",
    war_declared: "Liberty demands courage! America declares war!",
    peace_agreed: "Peace with honor is achieved. Let our people return to building the frontier.",
    cease_fire_agreed: "A sensible halt to hostilities. Let diplomacy do its work.",
    alliance_agreed: "A union of free and determined nations! Together we shall prevail.",
    treaty_accepted: "Fair and honorable. America accepts your proposal.",
    treaty_rejected: "We must decline; these terms do not serve our people's interest.",
  },
  roosevelt: {
    first_contact: "Delighted to meet you! I am President Roosevelt of America — let us build a prosperous future.",
    greeting_friendly: "My good friend! Together our industry and resolve can overcome any challenge!",
    greeting_pleased: "Great to see your envoys. Cooperation pays dividends for everyone.",
    greeting_cautious: "Let's put our cards on the table and see if we have a square deal.",
    greeting_annoyed: "You're making it awfully hard to keep things neighborly. Reconsider your stance.",
    greeting_furious: "You have chosen aggression over reason — now you will face America's full industrial might!",
    war_declared: "The arsenal is mobilized! America enters this war to win it!",
    peace_agreed: "Peace at last! Now let's put our factories and people back to work building!",
    cease_fire_agreed: "Let's pause the fighting and negotiate a durable peace.",
    alliance_agreed: "A grand alliance for a brighter future! Together nothing can stop us!",
    treaty_accepted: "Now that's a square deal! America accepts.",
    treaty_rejected: "I'm afraid that's not a fair deal for America. We'll have to pass.",
  },
};

/**
 * Archetype-based fallback dialogue used if a leader lacks a specific trigger line
 * or if a player has no assigned leader.
 */
export function getArchetypeFallbackDialogue(
  personality: LeaderPersonality | null | undefined,
  trigger: DialogueTrigger,
): string {
  const agg = personality?.aggression ?? 50;
  const trust = personality?.diplomacyTrust ?? 50;
  const isWarmonger = agg >= 75;
  const isPeaceful = trust >= 70 && agg <= 45;

  switch (trigger) {
    case "first_contact":
      if (isWarmonger) return "So, a new rival appears! Show us your strength, or kneel before ours.";
      if (isPeaceful) return "Greetings, traveler! May our nations meet in peace and mutual prosperity.";
      return "Greetings from our nation. Let us see whether we are to be partners or rivals.";
    case "greeting_friendly":
      return "Welcome, trusted friend! Our peoples stand together in harmony.";
    case "greeting_pleased":
      return "Good to see your envoys. Our relations remain warm and constructive.";
    case "greeting_cautious":
      return "State your business clearly. We weigh every offer with care.";
    case "greeting_annoyed":
      return "Your recent actions have tested our patience. Choose your next words carefully.";
    case "greeting_furious":
      return "You have earned our deepest enmity. Speak quickly before we dismiss your envoy.";
    case "war_declared":
      return isWarmonger
        ? "Sound the war drums! Our armies march to crush your empire!"
        : "You have left us no choice. Our nations are now at war!";
    case "peace_agreed":
      return "Let peace return between our peoples and our borders grow quiet once more.";
    case "cease_fire_agreed":
      return "We agree to a cease-fire. Let us see if a lasting peace can follow.";
    case "alliance_agreed":
      return "An alliance is forged! Together our empires shall endure.";
    case "treaty_accepted":
      return "Your terms are acceptable. We have an agreement.";
    case "treaty_rejected":
      return "We cannot accept these terms. Bring a fairer proposal next time.";
  }
}

/**
 * Returns the deterministic diplomatic dialogue line for `leaderId` and `trigger`,
 * falling back to archetype-appropriate phrasing if omitted.
 */
export function getLeaderDialogue(
  leaderId: LeaderId | undefined,
  trigger: DialogueTrigger,
): string {
  if (leaderId) {
    const custom = LEADER_DIALOGUE[leaderId]?.[trigger];
    if (custom) return custom;
    return getArchetypeFallbackDialogue(LEADERS[leaderId]?.personality, trigger);
  }
  return getArchetypeFallbackDialogue(null, trigger);
}
