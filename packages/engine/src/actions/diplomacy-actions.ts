import { GOVERNMENTS } from "@metis/shared";
import {
  cancelGptDealsBetween,
  cancelTradeRoutesBetween,
  diploKey,
  ejectUnitsFromClosedBorders,
  executeTreaty,
  getDiplomaticRelation,
  mutateDirectedDiploMemory,
  setDiplomaticRelation,
  validateTreatyClauses,
} from "../diplomacy";
import type { GameEvent, GameState, TreatyClause } from "../state";
import { recomputePlayerVision } from "../visibility";
import type { ActionExecResult } from "./shared";

export function execProposeTreaty(
  state: GameState,
  playerId: number,
  toPlayerId: number,
  clauses: readonly TreatyClause[],
  events: GameEvent[],
): ActionExecResult {
  const target = state.players.get(toPlayerId);
  if (!target?.alive || target.id === playerId) return { ok: false, reason: "Invalid treaty recipient" };
  if (getDiplomaticRelation(state, playerId, target.id).state === "no_contact") {
    return { ok: false, reason: "Have not yet made contact with this nation" };
  }
  const clauseCheck = validateTreatyClauses(playerId, target.id, clauses);
  if (!clauseCheck.ok) return clauseCheck;
  const proposal = {
    id: state.nextTreatyId++,
    fromPlayerId: playerId,
    toPlayerId: target.id,
    clauses: [...clauses],
    createdTurn: state.turn,
  };
  state.treaties.set(proposal.id, proposal);
  events.push({ type: "treaty_proposed", treatyId: proposal.id, fromPlayerId: playerId, toPlayerId: target.id });
  return { ok: true };
}

export function execRespondTreaty(
  state: GameState,
  playerId: number,
  treatyId: number,
  accept: boolean,
  events: GameEvent[],
): ActionExecResult {
  const proposal = state.treaties.get(treatyId);
  if (!proposal) return { ok: false, reason: "Treaty proposal not found" };

  if (!accept) {
    if (proposal.fromPlayerId !== playerId && proposal.toPlayerId !== playerId) {
      return { ok: false, reason: "Not a party to this treaty" };
    }
    state.treaties.delete(proposal.id);
    if (playerId === proposal.toPlayerId) {
      mutateDirectedDiploMemory(state, proposal.fromPlayerId, proposal.toPlayerId, (m) => {
        m.treatiesRejected += 1;
      });
    }
    events.push({
      type: "treaty_rejected",
      treatyId: proposal.id,
      fromPlayerId: proposal.fromPlayerId,
      toPlayerId: proposal.toPlayerId,
    });
    return { ok: true };
  }

  if (proposal.toPlayerId !== playerId) {
    return { ok: false, reason: "Only the recipient can accept a treaty proposal" };
  }
  const execRes = executeTreaty(state, proposal, events);
  if (!execRes.ok) return execRes;

  state.treaties.delete(proposal.id);
  mutateDirectedDiploMemory(state, proposal.fromPlayerId, proposal.toPlayerId, (m) => {
    m.treatiesAccepted += 1;
  });
  mutateDirectedDiploMemory(state, proposal.toPlayerId, proposal.fromPlayerId, (m) => {
    m.treatiesAccepted += 1;
  });
  events.push({
    type: "treaty_accepted",
    treatyId: proposal.id,
    fromPlayerId: proposal.fromPlayerId,
    toPlayerId: proposal.toPlayerId,
  });
  recomputePlayerVision(state, proposal.fromPlayerId);
  recomputePlayerVision(state, proposal.toPlayerId);
  return { ok: true };
}

export function execDeclareWar(
  state: GameState,
  playerId: number,
  targetPlayerId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const target = state.players.get(targetPlayerId);
  if (!player || !target?.alive || target.id === playerId) {
    return { ok: false, reason: "Invalid target nation" };
  }
  const rel = getDiplomaticRelation(state, playerId, target.id).state;
  if (rel === "no_contact") return { ok: false, reason: "Have not yet made contact with this nation" };
  if (rel === "war") return { ok: false, reason: "Already at war with this nation" };
  const gov = GOVERNMENTS[player.government];
  if (gov.hasSenate && (rel === "cease_fire" || rel === "armistice" || rel === "peace")) {
    return { ok: false, reason: `The Senate blocks declaring war under ${gov.name}` };
  }

  const a = Math.min(playerId, target.id);
  const b = Math.max(playerId, target.id);
  const brokeTruce = rel === "cease_fire" || rel === "armistice";
  const hadOpenBorders = Boolean(state.diplomacy.get(diploKey(a, b))?.openBorders);
  setDiplomaticRelation(state, a, b, "war", 0);
  if (hadOpenBorders) {
    events.push({ type: "open_borders_changed", playerA: a, playerB: b, active: false });
  }
  mutateDirectedDiploMemory(state, target.id, playerId, (m) => {
    m.warDeclarations += 1;
    if (brokeTruce) m.brokenCeaseFires += 1;
    m.peaceTurns = 0;
    m.nonWarTurns = 0;
  });
  mutateDirectedDiploMemory(state, playerId, target.id, (m) => {
    m.peaceTurns = 0;
    m.nonWarTurns = 0;
  });
  player.sharedVisionTo.delete(target.id);
  target.sharedVisionTo.delete(playerId);
  cancelTradeRoutesBetween(state, a, b, events);
  cancelGptDealsBetween(state, a, b, "war", events);
  events.push({ type: "diplomacy_changed", playerA: a, playerB: b, state: "war" });
  return { ok: true };
}

export function execCancelOpenBorders(
  state: GameState,
  playerId: number,
  targetPlayerId: number,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  const target = state.players.get(targetPlayerId);
  if (!player || !target?.alive || target.id === playerId) {
    return { ok: false, reason: "Invalid target nation" };
  }
  const a = Math.min(playerId, target.id);
  const b = Math.max(playerId, target.id);
  const rel = state.diplomacy.get(diploKey(a, b));
  if (!rel?.openBorders) {
    return { ok: false, reason: "No active Open Borders agreement with this nation" };
  }
  rel.openBorders = false;
  events.push({ type: "open_borders_changed", playerA: a, playerB: b, active: false });
  ejectUnitsFromClosedBorders(state, a, b, events);
  return { ok: true };
}
