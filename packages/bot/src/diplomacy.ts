import type { CityView, OrderDraft, PlayerView, TreatyClause, UnitView } from "@metis/engine";
import {
  GOVERNMENTS,
  getDirectTechPrereqs,
  getTechBulbCost,
  hexDistance,
  type LeaderPersonality,
  TECHS,
  type TechId,
  UNIT_TYPES,
} from "@metis/shared";
import type { DiplomacyTraceEntry } from "./decision-trace";
import { personalityFactor, type VictoryGoal } from "./valuation";
import type { NeighborAssessment, WarPlan } from "./war-planner";

export type DiploProposalCategory = "embassy" | "peace" | "alliance" | "tech_trade" | "open_borders" | "shared_vision";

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
 * Fog-safe runaway leader detection over `PlayerView.players`.
 * Identifies a living non-self rival as a runaway when they have launched a spaceship
 * OR exceed 1.35× the median score of all living civilizations after Turn 40 (with >= 3 civs).
 */
export function detectRunawayLeader(view: PlayerView): number | null {
  const living = view.players.filter((p) => p.alive && !p.isBarbarian);
  if (living.length < 3) return null;

  // Immediate runaway if any rival has launched a spaceship
  const launchedRival = living
    .filter((p) => p.id !== view.self.id && p.spaceship.launched)
    .sort((a, b) => b.score - a.score || a.id - b.id)[0];
  if (launchedRival) return launchedRival.id;

  if (view.turn < 40) return null;

  const scores = living.map((p) => p.score).sort((a, b) => a - b);
  const mid = Math.floor(scores.length / 2);
  const median = scores.length % 2 === 1 ? scores[mid]! : (scores[mid - 1]! + scores[mid]!) / 2;
  if (median <= 0) return null;

  const leader = [...living].sort((a, b) => b.score - a.score || a.id - b.id)[0];
  if (!leader || leader.id === view.self.id) return null;
  if (leader.score >= median * 1.35 && leader.score > view.self.score * 1.15) {
    return leader.id;
  }
  return null;
}

/**
 * Converts a tech's DAG ROI score + research bulb cost into a gold-equivalent valuation.
 * Scales dynamically with era/tech bulb cost and `computeDagTechValues()` instead of flat 45–50g.
 */
export function priceTechInGold(techId: TechId, view: PlayerView, dagValues?: ReadonlyMap<TechId, number>): number {
  const knownCount = view.self.knownTechs.length;
  const bulbCost = Math.max(10, getTechBulbCost(techId, knownCount));
  const dagScore = dagValues?.get(techId) ?? 25;
  // Normalize DAG score around a 0.65x–2.2x strategic multiplier over base bulb-to-gold rate
  const strategicMult = Math.max(0.65, Math.min(2.2, 0.75 + dagScore / 65));
  return Math.max(30, Math.round(bulbCost * 0.85 * strategicMult));
}

function canReceiveTechDirectly(known: ReadonlySet<TechId>, techId: TechId): boolean {
  if (known.has(techId)) return false;
  return getDirectTechPrereqs(techId).every((req) => known.has(req));
}

/**
 * Proactive ROI-driven diplomacy using `computeDagTechValues()` tech pricing,
 * per-partner cooldowns in `StrategicMemory`, anti-runaway coalitions,
 * LeaderPersonality (`aggression` / `diplomacyTrust`), war plan readiness, and Senate rules.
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
  dagTechValues?: ReadonlyMap<TechId, number>,
  runawayPlayerId?: number | null,
  traceOut?: DiplomacyTraceEntry[],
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
  const knownSet = new Set<TechId>(view.self.knownTechs);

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
    let techOfferedCount = 0;
    let techDemandedCount = 0;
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
      } else if (c.kind === "tech") {
        const techGold = priceTechInGold(c.techId, view, dagTechValues);
        if (c.fromPlayerId === view.self.id) {
          techDemandedCount++;
          // Refuse to subsidize a runaway leader cheaply
          demandedValue += senderIsRunaway ? techGold * 1.6 : techGold;
        } else if (c.toPlayerId === view.self.id) {
          techOfferedCount++;
          offeredValue += techGold;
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
      const conquestRivalBlock =
        !coalitionActive && victoryGoal === "conquest" && nb !== undefined && nb.theirScore >= selfScore * 0.9;
      const canAlly =
        !senderIsRunaway &&
        !allianceCapReached &&
        !conquestRivalBlock &&
        (attTier === "friendly" ||
          attTier === "pleased" ||
          (attTier === "cautious" && (coalitionActive || (trust >= 75 && activeWarPartners.length > 0))));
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
      nb.powerRatio >= (agg >= 70 ? 1.2 : 1.3) &&
      !multiFrontWar &&
      !ownThreatenedGlobal &&
      !(runawayId !== null && !senderIsRunaway) &&
      goldOffered === 0 &&
      techOfferedCount === 0;

    const trustGoldFrac = (senderStronger || multiFrontWar ? 0.38 : 0.18) * personalityFactor(trust, 0.25);
    const maxGoldSpend = Math.floor(view.self.gold * trustGoldFrac);
    const affordableGold =
      goldDemanded <= maxGoldSpend + goldOffered + (techOfferedCount > 0 ? view.self.gold * 0.25 : 0);
    // Allow small concessions when outmatched or seeking peace, otherwise require fair ROI value
    const concessionAllowance =
      (senderStronger && proposesPeace ? 80 : 0) +
      (multiFrontWar && proposesPeace ? 60 : 0) +
      Math.round((trust - 50) * 0.4);
    const netValue = offeredValue - demandedValue;
    const fairDeal = netValue + concessionAllowance >= 0;

    const accept =
      !besiegingSender &&
      !winningRefusal &&
      affordableGold &&
      fairDeal &&
      (hasPositive || goldOffered > 0 || techOfferedCount > 0 || techDemandedCount > 0);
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

    // 2a. Mutual embassy with non-hostile neighbors
    if (
      (rel.state === "peace" || rel.state === "alliance" || rel.state === "cease_fire") &&
      !rel.hasEmbassy &&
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
        (coalitionPeer && !besiegingNb && !isWarTarget) ||
        (!besiegingNb && (trust >= 60 || agg <= 45) && (!isWarTarget || nb.powerRatio < 1.1)))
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

    // 2d. Propose alliance (relaxed to 2 allies when forming an anti-runaway coalition)
    const maxAllies = victoryGoal === "allied" ? 99 : coalitionPeer ? 2 : 1;
    const allianceSlotOpen = currentAllies.length < maxAllies;
    const conquestRivalBlock = !coalitionPeer && victoryGoal === "conquest" && nb.theirScore >= selfScore * 0.85;
    if (
      !isRunaway &&
      allianceSlotOpen &&
      !conquestRivalBlock &&
      rel.state === "peace" &&
      !isOnDiploCooldown(memory, nb.playerId, "alliance", view.turn) &&
      ((coalitionPeer &&
        (nb.attitudeTier === "cautious" || nb.attitudeTier === "pleased" || nb.attitudeTier === "friendly")) ||
        ((nb.attitudeTier === "pleased" || nb.attitudeTier === "friendly") &&
          (activeWarPartners.length >= 1 || (nb.attitudeTier === "friendly" && trust >= 65)) &&
          nb.theirScore >= selfScore * 0.75))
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

    // 2g. Proactive ROI Tech & Gold/GPT trading with non-hostile, non-runaway partners
    if (
      (rel.state === "peace" || rel.state === "alliance") &&
      !isRunaway &&
      nb.attitudeTier !== "furious" &&
      !isOnDiploCooldown(memory, nb.playerId, "tech_trade", view.turn)
    ) {
      const fromOther = (rel.tradableTechsFromOther ?? []).filter((t) => canReceiveTechDirectly(knownSet, t));
      const fromSelf = rel.tradableTechsFromSelf ?? [];

      // Pick highest-value tech we want from them
      let bestWant: { techId: TechId; goldVal: number } | null = null;
      for (const t of fromOther) {
        const val = priceTechInGold(t, view, dagTechValues);
        if (!bestWant || val > bestWant.goldVal) bestWant = { techId: t, goldVal: val };
      }

      if (bestWant && fromSelf.length > 0) {
        // Tech-for-Tech (prefer giving a tech whose value is close to or slightly below what we receive)
        const offerCandidates = fromSelf
          .map((t) => ({ techId: t, goldVal: priceTechInGold(t, view, dagTechValues) }))
          .sort((a, b) => Math.abs(a.goldVal - bestWant!.goldVal) - Math.abs(b.goldVal - bestWant!.goldVal));
        const bestOffer = offerCandidates[0];
        if (bestOffer && bestWant.goldVal >= bestOffer.goldVal * 0.75) {
          const clauses: TreatyClause[] = [
            { kind: "tech", fromPlayerId: nb.playerId, toPlayerId: view.self.id, techId: bestWant.techId },
            { kind: "tech", fromPlayerId: view.self.id, toPlayerId: nb.playerId, techId: bestOffer.techId },
          ];
          const gap = bestWant.goldVal - bestOffer.goldVal;
          if (gap > 25 && view.self.gold >= gap + 80) {
            const sweetener = Math.min(Math.round(gap * 0.7), Math.floor(view.self.gold * 0.25));
            if (sweetener >= 15) {
              clauses.push({ kind: "gold", fromPlayerId: view.self.id, toPlayerId: nb.playerId, amount: sweetener });
            }
          }
          draft.addProposeTreaty(nb.playerId, clauses);
          setDiploCooldown(memory, nb.playerId, "tech_trade", view.turn + 6);
          traceOut?.push({
            partnerId: nb.playerId,
            kind: "propose",
            summary: `tech_swap:${TECHS[bestWant.techId].id}<->${TECHS[bestOffer.techId].id}`,
            netValue: Math.round(bestWant.goldVal - bestOffer.goldVal),
          });
          continue;
        }
      } else if (bestWant && (view.self.gold >= bestWant.goldVal + 100 || view.self.netGoldPerTurn >= 10)) {
        // Tech-for-Gold or Tech-for-GPT purchase when we have surplus treasury/income
        const clauses: TreatyClause[] = [
          { kind: "tech", fromPlayerId: nb.playerId, toPlayerId: view.self.id, techId: bestWant.techId },
        ];
        if (view.self.gold >= bestWant.goldVal + 100) {
          const offerGold = Math.min(bestWant.goldVal, Math.floor(view.self.gold * 0.45));
          if (offerGold >= 25) {
            clauses.push({ kind: "gold", fromPlayerId: view.self.id, toPlayerId: nb.playerId, amount: offerGold });
            draft.addProposeTreaty(nb.playerId, clauses);
            setDiploCooldown(memory, nb.playerId, "tech_trade", view.turn + 6);
            traceOut?.push({
              partnerId: nb.playerId,
              kind: "propose",
              summary: `buy_tech:${bestWant.techId}:${offerGold}g`,
              netValue: bestWant.goldVal - offerGold,
            });
            continue;
          }
        } else if (view.self.netGoldPerTurn >= 10) {
          const gpt = Math.max(
            2,
            Math.min(Math.floor(view.self.netGoldPerTurn * 0.4), Math.round(bestWant.goldVal / 14)),
          );
          clauses.push({
            kind: "gold_per_turn",
            fromPlayerId: view.self.id,
            toPlayerId: nb.playerId,
            amountPerTurn: gpt,
          });
          draft.addProposeTreaty(nb.playerId, clauses);
          setDiploCooldown(memory, nb.playerId, "tech_trade", view.turn + 6);
          traceOut?.push({
            partnerId: nb.playerId,
            kind: "propose",
            summary: `buy_tech_gpt:${bestWant.techId}:${gpt}gpt`,
            netValue: bestWant.goldVal - gpt * 14,
          });
          continue;
        }
      }
    }

    // 2h. Declare war ONLY when our WarPlan is mobilized and the Assault Group is rallied and ready
    const canBreakFinalAlliance =
      rel.state === "alliance" && victoryGoal === "conquest" && view.turn >= 80 && !hasNonAlliedNeighbor;
    const friendlyBlock = nb.attitudeTier === "friendly" && agg < 85 && !canBreakFinalAlliance && !isRunaway;
    if (
      warPlan &&
      mobilizingTargetIds.has(nb.playerId) &&
      readyFronts.has(nb.playerId) &&
      !gov.hasSenate &&
      !friendlyBlock &&
      rel.state !== "war" &&
      (rel.state !== "alliance" || canBreakFinalAlliance) &&
      rel.turnsLeft === 0 &&
      !ownThreatened
    ) {
      draft.addDeclareWar(nb.playerId);
      traceOut?.push({
        partnerId: nb.playerId,
        kind: "war",
        summary: isRunaway ? "declare_war_runaway" : "declare_war_ready",
      });
    }
  }
}
