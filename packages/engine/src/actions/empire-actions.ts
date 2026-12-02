import {
  canResearchTech,
  GOVERNMENTS,
  type GovernmentId,
  getMissingPrereqChain,
  getNextTechForGoal,
  TECHS,
  type TechId,
} from "@metis/shared";
import { clampRatesForGovernment } from "../city";
import type { GameEvent, GameState } from "../state";
import { hasActiveWonder } from "../wonders";
import type { ActionExecResult } from "./shared";

export function execSetResearch(state: GameState, playerId: number, techId: TechId): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if (!(techId in TECHS)) return { ok: false, reason: `Unknown technology ${String(techId)}` };
  if (!canResearchTech(techId, player.knownTechs)) return { ok: false, reason: `Cannot research ${techId}` };
  player.currentResearch = techId;
  if (player.researchGoal === techId) player.researchGoal = null;
  return { ok: true };
}

export function execSetResearchGoal(state: GameState, playerId: number, techId: TechId | null): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if (techId === null) {
    player.researchGoal = null;
    return { ok: true };
  }
  if (!(techId in TECHS)) return { ok: false, reason: `Unknown technology ${String(techId)}` };
  if (player.knownTechs.has(techId)) return { ok: false, reason: `${techId} is already researched` };
  player.researchGoal = techId;
  const chain = getMissingPrereqChain(techId, player.knownTechs);
  if (!player.currentResearch || !chain.includes(player.currentResearch)) {
    const next = getNextTechForGoal(techId, player.knownTechs);
    if (next) player.currentResearch = next;
  }
  return { ok: true };
}

export function execSetTaxRates(
  state: GameState,
  playerId: number,
  tax: number,
  luxury: number,
  science: number,
): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if (player.government === "anarchy") return { ok: false, reason: "Cannot change tax rates during Anarchy" };
  const gov = GOVERNMENTS[player.government];
  if (tax + luxury + science !== 100) return { ok: false, reason: "Rates must sum to 100" };
  if (
    tax < 0 ||
    luxury < 0 ||
    science < 0 ||
    tax > gov.maxRatePct ||
    luxury > gov.maxRatePct ||
    science > gov.maxRatePct
  ) {
    return { ok: false, reason: `Rates must be between 0 and ${gov.maxRatePct}` };
  }
  player.taxRate = tax;
  player.luxuryRate = luxury;
  player.scienceRate = science;
  return { ok: true };
}

export function execStartRevolution(
  state: GameState,
  playerId: number,
  targetGovernment: Exclude<GovernmentId, "anarchy">,
  events: GameEvent[],
): ActionExecResult {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found" };
  if ((targetGovernment as string) === "anarchy" || !(targetGovernment in GOVERNMENTS)) {
    return { ok: false, reason: `Invalid target government ${String(targetGovernment)}` };
  }
  const targetGov = GOVERNMENTS[targetGovernment];
  const hasLiberty = hasActiveWonder(state, playerId, "statue_of_liberty");
  if (!hasLiberty && targetGov.techReq && !player.knownTechs.has(targetGov.techReq)) {
    return { ok: false, reason: `Requires tech ${targetGov.techReq}` };
  }
  if (player.government === targetGovernment) return { ok: false, reason: "Already in this government" };
  if (hasLiberty) {
    player.government = targetGovernment;
    player.targetGovernment = null;
    player.anarchyTurnsLeft = 0;
    clampRatesForGovernment(player);
    events.push({ type: "government_changed", playerId, government: player.government });
    return { ok: true };
  }
  if (player.government === "anarchy") {
    player.targetGovernment = targetGovernment;
    return { ok: true };
  }
  player.government = "anarchy";
  player.targetGovernment = targetGovernment;
  player.anarchyTurnsLeft = 1;
  events.push({ type: "government_changed", playerId, government: "anarchy" });
  return { ok: true };
}
