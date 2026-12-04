import type { CityView, OrderDraft, PlayerView, UnitView } from "@metis/engine";
import { GOVERNMENTS, hexDistance, type LeaderPersonality, UNIT_TYPES } from "@metis/shared";
import type { DiplomacyTraceEntry } from "./decision-trace";
import { personalityFactor, type VictoryGoal } from "./valuation";
import type { NeighborAssessment, WarPlan } from "./war-planner";

export type DiploProposalCategory = "embassy" | "peace" | "alliance" | "open_borders" | "shared_vision";

export interface DiploCooldownStore {
  readonly diploCooldowns: Map<string, number>;
}

export function isOnDiploCooldown(
  store: DiploCooldownStore | undefined,
  partnerId: number,
  category: DiploProposalCategory,
  turn: number,
): boolean {
  if (!store) return false;
  const until = store.diploCooldowns.get(`${partnerId}:${category}`);
  return until !== undefined && turn < until;
}

export function setDiploCooldown(
  store: DiploCooldownStore | undefined,
  partnerId: number,
  category: DiploProposalCategory,
  untilTurn: number,
): void {
  if (!store) return;
  store.diploCooldowns.set(`${partnerId}:${category}`, untilTurn);
}

/**
 * Fog-safe runaway / military snowball leader detection over `PlayerView.players`.
 * Identifies a living non-self rival as a runaway/snowballer when they have:
 * - launched a spaceship (any turn), OR
 * - exceeded 1.45× the median score of all living civilizations after Turn 35, OR
 * - snowballed militarily/territorially after Turn 15 (>= 2 recent visible conquests within 20 turns,
 *   OR visible city count >= max(median + 2, 1.6× median)) while ahead of us in score.
 */
export function detectRunawayLeader(
  view: PlayerView,
  recentConquestsByPlayer?: ReadonlyMap<number, readonly number[]>,
): number | null {
  const living = view.players.filter((p) => p.alive && !p.isBarbarian);
  if (living.length < 3) return null;

  // Immediate runaway if any rival has launched a spaceship
  const launchedRival = living
    .filter((p) => p.id !== view.self.id && p.spaceship.launched)
    .sort((a, b) => b.score - a.score || a.id - b.id)[0];
  if (launchedRival) return launchedRival.id;

  if (view.turn < 15) return null;

  const scores = living.map((p) => p.score).sort((a, b) => a - b);
  const mid = Math.floor(scores.length / 2);
  const median = scores.length % 2 === 1 ? scores[mid]! : (scores[mid - 1]! + scores[mid]!) / 2;

  // Score-based runaway (Turn 35+)
  if (view.turn >= 35 && median > 0) {
    const leader = [...living].sort((a, b) => b.score - a.score || a.id - b.id)[0];
    if (leader && leader.id !== view.self.id && leader.score >= median * 1.45 && leader.score > view.self.score * 1.2) {
      return leader.id;
    }
  }

  // Early/mid military & conquest snowball detection (Turn 15+)
  const cityCounts = living.map((p) => view.cities.filter((c) => c.ownerId === p.id).length);
  const sortedCities = [...cityCounts].sort((a, b) => a - b);
  const medianCities =
    sortedCities.length % 2 === 1 ? sortedCities[mid]! : (sortedCities[mid - 1]! + sortedCities[mid]!) / 2;

  let bestSnowball: { id: number; threat: number } | null = null;
  for (const p of living) {
    if (p.id === view.self.id) continue;
    const conquests = recentConquestsByPlayer?.get(p.id)?.length ?? 0;
    const visCities = view.cities.filter((c) => c.ownerId === p.id).length;
    const conquestSnowball = conquests >= 2 && p.score >= view.self.score * 1.05;
    const citySnowball =
      medianCities >= 2 &&
      visCities >= Math.max(medianCities + 2, Math.ceil(medianCities * 1.6)) &&
      p.score >= view.self.score * 1.15;
    if (conquestSnowball || citySnowball) {
      const threat = conquests * 25 + visCities * 8 + p.score * 0.1;
      if (!bestSnowball || threat > bestSnowball.threat || (threat === bestSnowball.threat && p.id < bestSnowball.id)) {
        bestSnowball = { id: p.id, threat };
      }
    }
  }

  return bestSnowball?.id ?? null;
}

/**
 * Proactive ROI-driven diplomacy using per-partner cooldowns in `StrategicMemory`,
 * anti-runaway coalitions, LeaderPersonality (`aggression` / `diplomacyTrust`),
 * war plan readiness, and Senate rules.
 */
export function planSmartDiplomacy(
  draft: OrderDraft,
  view: PlayerView,
  ownCities: readonly CityView[],
  ownUnits: readonly UnitView[],
  enemyCities: readonly CityView[],
  enemyUnits: readonly UnitView[],
  neighbors: readonly NeighborAssessment[],
  warPlan: WarPlan | null,
  readyFronts: ReadonlySet<number>,
  personality?: LeaderPersonality | null,
  victoryGoal?: VictoryGoal,
  memory?: DiploCooldownStore,
  runawayPlayerId?: number | null,
  traceOut?: DiplomacyTraceEntry[],
  knownActiveWars?: ReadonlySet<string>,
): void {
  const selfScore = Math.max(1, view.self.score);
  const runawayId = runawayPlayerId !== undefined ? runawayPlayerId : detectRunawayLeader(view);
  const activeTargetIds = new Set(
    (warPlan?.fronts ?? []).filter((f) => f.phase === "active").map((f) => f.targetPlayerId),
  );
  const mobilizingTargetIds = new Set(
    (warPlan?.fronts ?? [])
      .filter((f) => f.role === "offensive" && f.phase === "mobilize")
      .map((f) => f.targetPlayerId),
  );
  const activeWarPartners = neighbors.filter((n) => n.relation === "war");
  const currentAllies = neighbors.filter((n) => n.relation === "alliance");
  const neighborById = new Map(neighbors.map((n) => [n.playerId, n]));
  const gov = GOVERNMENTS[view.self.government];
  const agg = personality?.aggression ?? 50;
  const trust = personality?.diplomacyTrust ?? 50;
  const ownThreatenedGlobal = ownCities.some((c) =>
    enemyUnits.some((e) => e.ownerId !== 0 && hexDistance(c, e, view.topology) <= 4),
  );
  const ownSeriouslyThreatened = ownCities.some((c) => {
    let nearEnemies = 0;
    for (const e of enemyUnits) {
      if (e.ownerId === 0) continue;
      const eDef = UNIT_TYPES[e.type];
      if (eDef.attack <= 0 || eDef.canFoundCity || eDef.canWorkTiles) continue;
      if (hexDistance(c, e, view.topology) <= 3) nearEnemies++;
    }
    return nearEnemies >= 2;
  });
  const livingCivs = view.players
    .filter((p) => p.alive && !p.isBarbarian)
    .sort((a, b) => b.score - a.score || a.id - b.id);
  const topTwoIds = new Set(livingCivs.length >= 3 ? livingCivs.slice(0, 2).map((p) => p.id) : []);
  const spaceshipLaunchedRival = livingCivs.some((p) => p.id !== view.self.id && p.spaceship.launched);

  // 1. Evaluate incoming treaty proposals using ROI gold-equivalent accounting
  for (const treaty of view.treaties) {
    if (treaty.toPlayerId !== view.self.id) continue;
    const nb = neighborById.get(treaty.fromPlayerId);
    const senderStronger = nb ? nb.powerRatio < 0.85 : false;
    const multiFrontWar = activeWarPartners.length >= 2;
    const attTier = nb?.attitudeTier ?? "cautious";
    const senderIsRunaway = runawayId !== null && treaty.fromPlayerId === runawayId;

    let offeredValue = 0;
    let demandedValue = 0;
    let goldOffered = 0;
    let goldDemanded = 0;
    let cityDemanded = false;
    let proposesPeace = false;
    let proposesAlliance = false;
    let hasPositive = false;

    for (const c of treaty.clauses) {
      if (c.kind === "cease_fire" || c.kind === "peace") {
        proposesPeace = true;
        hasPositive = true;
        if (senderStronger || multiFrontWar || (runawayId !== null && !senderIsRunaway)) {
          offeredValue += 40;
        }
      } else if (c.kind === "alliance") {
        proposesAlliance = true;
        hasPositive = true;
        offeredValue += runawayId !== null && !senderIsRunaway ? 60 : 25;
      } else if (c.kind === "open_borders") {
        hasPositive = true;
        offeredValue += 15;
        demandedValue += senderIsRunaway ? 30 : 12;
      } else if (c.kind === "embassy") {
        hasPositive = true;
        if (c.toPlayerId === view.self.id) offeredValue += 15;
        else if (c.fromPlayerId === view.self.id) demandedValue += 12;
      } else if (c.kind === "map") {
        hasPositive = true;
        if (c.toPlayerId === view.self.id) offeredValue += 20;
        else if (c.fromPlayerId === view.self.id) demandedValue += 18;
      } else if (c.kind === "shared_vision") {
        hasPositive = true;
        if (c.toPlayerId === view.self.id) offeredValue += 25;
        else if (c.fromPlayerId === view.self.id) demandedValue += senderIsRunaway ? 80 : 22;
      } else if (c.kind === "gold") {
        if (c.fromPlayerId === view.self.id) {
          goldDemanded += c.amount;
          demandedValue += c.amount;
        } else if (c.toPlayerId === view.self.id) {
          goldOffered += c.amount;
          offeredValue += c.amount;
        }
      } else if (c.kind === "gold_per_turn") {
        const gptVal = c.amountPerTurn * 14;
        if (c.fromPlayerId === view.self.id) {
          goldDemanded += gptVal;
          demandedValue += gptVal;
        } else if (c.toPlayerId === view.self.id) {
          goldOffered += gptVal;
          offeredValue += gptVal;
        }
      } else if (c.kind === "city") {
        if (c.fromPlayerId === view.self.id) cityDemanded = true;
        else if (c.toPlayerId === view.self.id) {
          hasPositive = true;
          offeredValue += 200;
        }
      }
    }

    if (cityDemanded) {
      draft.addRespondTreaty(treaty.id, false);
      traceOut?.push({
        partnerId: treaty.fromPlayerId,
        kind: "incoming",
        summary: "reject_city_demand",
        accepted: false,
        netValue: offeredValue - demandedValue,
      });
      continue;
    }

    if (proposesAlliance) {
      const coalitionActive = runawayId !== null && !senderIsRunaway;
      const maxAllies = victoryGoal === "allied" ? 99 : coalitionActive ? 2 : 1;
      const allianceCapReached = currentAllies.length >= maxAllies;
      const topTwoRivalBlock =
        !spaceshipLaunchedRival &&
        !coalitionActive &&
        topTwoIds.has(view.self.id) &&
        topTwoIds.has(treaty.fromPlayerId);
      const conquestRivalBlock =
        !coalitionActive && victoryGoal === "conquest" && nb !== undefined && nb.theirScore >= selfScore * 0.9;
      const sharedActiveWar = activeWarPartners.length > 0 && (coalitionActive || nb?.attitudeTier === "pleased");
      const senderAtWarWithRunaway =
        runawayId !== null &&
        (knownActiveWars?.has(
          `${Math.min(treaty.fromPlayerId, runawayId)}:${Math.max(treaty.fromPlayerId, runawayId)}`,
        ) ??
          false);
      const canAlly =
        !senderIsRunaway &&
        !allianceCapReached &&
        !topTwoRivalBlock &&
        !conquestRivalBlock &&
        ((attTier === "friendly" && (trust >= 55 || activeWarPartners.length > 0 || coalitionActive)) ||
          (attTier === "pleased" && (coalitionActive || (sharedActiveWar && trust >= 65))) ||
          (coalitionActive && attTier === "cautious" && senderAtWarWithRunaway));
      if (!canAlly) {
        draft.addRespondTreaty(treaty.id, false);
        traceOut?.push({
          partnerId: treaty.fromPlayerId,
          kind: "incoming",
          summary: "reject_alliance_gate",
          accepted: false,
          netValue: offeredValue - demandedValue,
        });
        continue;
      }
    }

    if (!proposesPeace && attTier === "furious" && !senderStronger && trust < 75) {
      draft.addRespondTreaty(treaty.id, false);
      traceOut?.push({
        partnerId: treaty.fromPlayerId,
        kind: "incoming",
        summary: "reject_furious",
        accepted: false,
        netValue: offeredValue - demandedValue,
      });
      continue;
    }

    const besiegingSender =
      proposesPeace &&
      !senderStronger &&
      !multiFrontWar &&
      enemyCities.some(
        (ec) =>
          ec.ownerId === treaty.fromPlayerId &&
          ownUnits.some((u) => UNIT_TYPES[u.type].attack > 0 && hexDistance(u, ec, view.topology) <= 2),
      );

    const winningRefusal =
      proposesPeace &&
      nb !== undefined &&
      nb.powerRatio >= (agg >= 65 ? 1.12 : 1.2) &&
      !multiFrontWar &&
      !ownSeriouslyThreatened &&
      !(runawayId !== null && !senderIsRunaway) &&
      goldOffered === 0;

    const trustGoldFrac = (senderStronger || multiFrontWar ? 0.38 : 0.18) * personalityFactor(trust, 0.25);
    const maxGoldSpend = Math.floor(view.self.gold * trustGoldFrac);
    const affordableGold = goldDemanded <= maxGoldSpend + goldOffered;
    // Allow small concessions when outmatched or seeking peace, otherwise require fair ROI value
    const concessionAllowance =
      (senderStronger && proposesPeace ? 80 : 0) +
      (multiFrontWar && proposesPeace ? 60 : 0) +
      Math.round((trust - 50) * 0.4);
    const netValue = offeredValue - demandedValue;
    const fairDeal = netValue + concessionAllowance >= 0;

    const accept =
      !besiegingSender && !winningRefusal && affordableGold && fairDeal && (hasPositive || goldOffered > 0);
    draft.addRespondTreaty(treaty.id, accept);
    traceOut?.push({
      partnerId: treaty.fromPlayerId,
      kind: "incoming",
      summary: treaty.clauses.map((c) => c.kind).join("+"),
      accepted: accept,
      netValue: Math.round(netValue),
    });
  }

  // 2. Proactive proposals & war declarations (per-partner cooldowns instead of turn modulo)
  const pendingTo = new Set(view.treaties.filter((t) => t.fromPlayerId === view.self.id).map((t) => t.toPlayerId));
  const ownThreatened = ownThreatenedGlobal;
  const hasNonAlliedNeighbor = neighbors.some((n) => n.relation !== "alliance");

  for (const nb of neighbors) {
    if (pendingTo.has(nb.playerId)) continue;
    const rel = view.diplomacy.find((d) => d.playerId === nb.playerId);
    if (!rel) continue;
    const isRunaway = runawayId !== null && nb.playerId === runawayId;
    const coalitionPeer = runawayId !== null && !isRunaway;

    // 2a. Mutual embassy with non-hostile neighbors (skip targets we are actively mobilizing against)
    if (
      (rel.state === "peace" || rel.state === "alliance" || rel.state === "cease_fire") &&
      !rel.hasEmbassy &&
      !mobilizingTargetIds.has(nb.playerId) &&
      nb.attitudeTier !== "furious" &&
      !isOnDiploCooldown(memory, nb.playerId, "embassy", view.turn)
    ) {
      draft.addProposeTreaty(nb.playerId, [
        { kind: "embassy", fromPlayerId: view.self.id, toPlayerId: nb.playerId },
        { kind: "embassy", fromPlayerId: nb.playerId, toPlayerId: view.self.id },
      ]);
      setDiploCooldown(memory, nb.playerId, "embassy", view.turn + 5);
      traceOut?.push({ partnerId: nb.playerId, kind: "propose", summary: "mutual_embassy" });
      continue;
    }

    // 2b. Peaceful / trusting / coalition leaders seek Cease-Fire or Peace
    const isWarTarget = activeTargetIds.has(nb.playerId);
    const besiegingNb = enemyCities.some(
      (ec) =>
        ec.ownerId === nb.playerId &&
        ownUnits.some((u) => UNIT_TYPES[u.type].attack > 0 && hexDistance(u, ec, view.topology) <= 2),
    );
    const retreatRatio = 0.72 + ((50 - agg) / 50) * 0.1;
    if (
      rel.state === "war" &&
      !isOnDiploCooldown(memory, nb.playerId, "peace", view.turn) &&
      (nb.powerRatio < retreatRatio ||
        (activeWarPartners.length >= 2 && ownThreatened) ||
        (coalitionPeer && !besiegingNb && !isWarTarget && nb.powerRatio < 1.15) ||
        (!besiegingNb && trust >= 75 && agg <= 35 && nb.powerRatio < 1.05))
    ) {
      const kind = trust >= 75 || coalitionPeer ? "peace" : "cease_fire";
      draft.addProposeTreaty(nb.playerId, [{ kind }]);
      setDiploCooldown(memory, nb.playerId, "peace", view.turn + 5);
      traceOut?.push({ partnerId: nb.playerId, kind: "propose", summary: kind });
      continue;
    }

    // 2c. Upgrade Cease-Fire to full Peace
    if (
      rel.state === "cease_fire" &&
      !activeTargetIds.has(nb.playerId) &&
      !isOnDiploCooldown(memory, nb.playerId, "peace", view.turn) &&
      (trust >= 60 || coalitionPeer || nb.attitudeTier === "pleased" || nb.attitudeTier === "friendly")
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: "peace" }]);
      setDiploCooldown(memory, nb.playerId, "peace", view.turn + 5);
      traceOut?.push({ partnerId: nb.playerId, kind: "propose", summary: "upgrade_peace" });
      continue;
    }

    // 2d. Propose alliance (eased for anti-snowball coalitions so non-runaway civs unite to dogpile)
    const maxAllies = victoryGoal === "allied" ? 99 : coalitionPeer ? 2 : 1;
    const allianceSlotOpen = currentAllies.length < maxAllies;
    const topTwoRivalBlock =
      !spaceshipLaunchedRival && !coalitionPeer && topTwoIds.has(view.self.id) && topTwoIds.has(nb.playerId);
    const conquestRivalBlock = !coalitionPeer && victoryGoal === "conquest" && nb.theirScore >= selfScore * 0.85;
    const nbAtWarWithRunaway =
      runawayId !== null &&
      (knownActiveWars?.has(`${Math.min(nb.playerId, runawayId)}:${Math.max(nb.playerId, runawayId)}`) ?? false);
    if (
      !isRunaway &&
      allianceSlotOpen &&
      !topTwoRivalBlock &&
      !conquestRivalBlock &&
      rel.state === "peace" &&
      !isOnDiploCooldown(memory, nb.playerId, "alliance", view.turn) &&
      ((nb.attitudeTier === "friendly" &&
        (activeWarPartners.length >= 1 || coalitionPeer || trust >= 65) &&
        nb.theirScore >= selfScore * 0.75) ||
        (nb.attitudeTier === "pleased" &&
          (coalitionPeer || (activeWarPartners.length >= 1 && trust >= 68)) &&
          nb.theirScore >= selfScore * (coalitionPeer ? 0.5 : 0.8)) ||
        (coalitionPeer && nb.attitudeTier === "cautious" && nbAtWarWithRunaway))
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: "alliance" }]);
      setDiploCooldown(memory, nb.playerId, "alliance", view.turn + 7);
      traceOut?.push({
        partnerId: nb.playerId,
        kind: "propose",
        summary: coalitionPeer ? "coalition_alliance" : "alliance",
      });
      continue;
    }

    // 2e. Mutual Open Borders with peaceful/allied non-hostile partners
    if (
      (rel.state === "peace" || rel.state === "alliance") &&
      !rel.openBorders &&
      !isRunaway &&
      (nb.attitudeTier === "friendly" ||
        nb.attitudeTier === "pleased" ||
        (nb.attitudeTier === "cautious" && (trust >= 50 || coalitionPeer))) &&
      !isOnDiploCooldown(memory, nb.playerId, "open_borders", view.turn)
    ) {
      draft.addProposeTreaty(nb.playerId, [{ kind: "open_borders" }]);
      setDiploCooldown(memory, nb.playerId, "open_borders", view.turn + 8);
      traceOut?.push({ partnerId: nb.playerId, kind: "propose", summary: "open_borders" });
      continue;
    }

    // 2f. Mutual Shared Vision with allies or friendly coalition peers
    if (
      (rel.state === "alliance" || (rel.state === "peace" && nb.attitudeTier === "friendly" && coalitionPeer)) &&
      (!rel.weShareVision || !rel.theyShareVision) &&
      !isRunaway &&
      !isOnDiploCooldown(memory, nb.playerId, "shared_vision", view.turn)
    ) {
      draft.addProposeTreaty(nb.playerId, [
        { kind: "shared_vision", fromPlayerId: view.self.id, toPlayerId: nb.playerId },
        { kind: "shared_vision", fromPlayerId: nb.playerId, toPlayerId: view.self.id },
      ]);
      setDiploCooldown(memory, nb.playerId, "shared_vision", view.turn + 10);
      traceOut?.push({ partnerId: nb.playerId, kind: "propose", summary: "shared_vision" });
      continue;
    }

    // 2g. Declare war when our WarPlan is mobilized and the Assault Group is ready,
    //     or immediately dogpile an overextended snowballer already fighting another civ.
    const runawayAlreadyInWar =
      isRunaway &&
      neighbors.some(
        (other) =>
          other.playerId !== nb.playerId &&
          (knownActiveWars?.has(`${Math.min(other.playerId, nb.playerId)}:${Math.max(other.playerId, nb.playerId)}`) ??
            false),
      );
    const canBreakFinalAlliance =
      rel.state === "alliance" && victoryGoal === "conquest" && view.turn >= 80 && !hasNonAlliedNeighbor;
    const friendlyBlock = nb.attitudeTier === "friendly" && agg < 85 && !canBreakFinalAlliance && !isRunaway;
    const frontReadyOrDogpile = readyFronts.has(nb.playerId) || runawayAlreadyInWar;
    if (
      warPlan &&
      mobilizingTargetIds.has(nb.playerId) &&
      frontReadyOrDogpile &&
      !gov.hasSenate &&
      !friendlyBlock &&
      rel.state !== "war" &&
      (rel.state !== "alliance" || canBreakFinalAlliance) &&
      rel.turnsLeft === 0 &&
      !ownSeriouslyThreatened
    ) {
      draft.addDeclareWar(nb.playerId);
      traceOut?.push({
        partnerId: nb.playerId,
        kind: "war",
        summary: runawayAlreadyInWar
          ? "declare_war_coalition_dogpile"
          : isRunaway
            ? "declare_war_runaway"
            : "declare_war_ready",
      });
    }
  }
}
