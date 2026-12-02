import type {
  DiplomaticState,
  ObserverDiploEdge,
  ObserverPlayerSummary,
  PlayerView,
} from "@metis/engine";
import { NATIONS, type AttitudeTier } from "@metis/shared";
import type { EventLogEntry } from "./event-feed";

export interface PlayerMetricDeltas {
  readonly score: number;
  readonly cities: number;
  readonly population: number;
  readonly militaryPower: number;
  readonly sciencePerTurn: number;
  readonly gold: number;
  readonly culture: number;
  readonly totalUnits: number;
}

export interface AttitudeDelta {
  readonly scoreDelta: number;
  readonly prevTier: AttitudeTier;
  readonly nextTier: AttitudeTier;
}

function edgeKey(fromPlayerId: number, toPlayerId: number): string {
  return `${fromPlayerId}:${toPlayerId}`;
}

function civShortName(view: PlayerView, playerId: number): string {
  const p = view.players.find((x) => x.id === playerId);
  if (!p) return `Civ ${playerId}`;
  return p.nationId ? NATIONS[p.nationId].name : p.name;
}

function formatTier(tier: AttitudeTier): string {
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

/**
 * Pure client-side turn-over-turn tracker for AI Tournament / Replay spectators.
 * Tracks per-civ metric deltas and directed diplomatic attitude deltas strictly from `PlayerView`.
 */
export class SpectatorDeltaTracker {
  private lastTurn = -1;
  private prevPlayers = new Map<number, ObserverPlayerSummary>();
  private prevEdges = new Map<string, { score: number; tier: AttitudeTier; state: DiplomaticState }>();
  private currentPlayerDeltas = new Map<number, PlayerMetricDeltas>();
  private currentAttitudeDeltas = new Map<string, AttitudeDelta>();

  reset(): void {
    this.lastTurn = -1;
    this.prevPlayers.clear();
    this.prevEdges.clear();
    this.currentPlayerDeltas.clear();
    this.currentAttitudeDeltas.clear();
  }

  /**
   * Ingests a new `PlayerView`. If `view.observerTelemetry` is absent (Fog POV) or the turn
   * hasn't advanced, returns an empty event list without discarding existing deltas.
   * When the turn advances in Omniscient POV, computes deltas and returns any diplomatic
   * attitude tier-shift events for the Event Feed.
   */
  ingest(view: PlayerView, allocateEventId: () => number): readonly EventLogEntry[] {
    const tel = view.observerTelemetry;
    if (!tel) return [];
    if (view.turn === this.lastTurn) return [];

    // If jumping backward (e.g. Replay Viewer rewind), reset baseline cleanly
    if (this.lastTurn !== -1 && view.turn < this.lastTurn) {
      this.reset();
    }

    const shiftEvents: EventLogEntry[] = [];
    const nextPlayerDeltas = new Map<number, PlayerMetricDeltas>();
    const nextAttitudeDeltas = new Map<string, AttitudeDelta>();

    if (this.lastTurn !== -1) {
      for (const cur of tel.players) {
        const prev = this.prevPlayers.get(cur.playerId);
        if (!prev) continue;
        nextPlayerDeltas.set(cur.playerId, {
          score: cur.score - prev.score,
          cities: cur.cities - prev.cities,
          population: cur.population - prev.population,
          militaryPower: cur.militaryPower - prev.militaryPower,
          sciencePerTurn: cur.sciencePerTurn - prev.sciencePerTurn,
          gold: cur.gold - prev.gold,
          culture: cur.culture - prev.culture,
          totalUnits: cur.totalUnits - prev.totalUnits,
        });
      }

      const eventTurn = Math.max(1, view.turn - 1);
      for (const edge of tel.diplomacyMatrix) {
        if (edge.state === "no_contact") continue;
        const key = edgeKey(edge.fromPlayerId, edge.toPlayerId);
        const prev = this.prevEdges.get(key);
        if (!prev || prev.state === "no_contact") continue;
        const scoreDelta = edge.attitude.score - prev.score;
        if (scoreDelta !== 0 || edge.attitude.tier !== prev.tier) {
          nextAttitudeDeltas.set(key, {
            scoreDelta,
            prevTier: prev.tier,
            nextTier: edge.attitude.tier,
          });
        }
        if (edge.attitude.tier !== prev.tier) {
          const fromName = civShortName(view, edge.fromPlayerId);
          const toName = civShortName(view, edge.toPlayerId);
          const sign = edge.attitude.score >= 0 ? "+" : "";
          shiftEvents.push({
            id: allocateEventId(),
            turn: eventTurn,
            category: "diplo",
            text: `${fromName} -> ${toName}: ${formatTier(prev.tier)} -> ${formatTier(edge.attitude.tier)} (${sign}${edge.attitude.score})`,
          });
        }
      }
    }

    this.currentPlayerDeltas = nextPlayerDeltas;
    this.currentAttitudeDeltas = nextAttitudeDeltas;
    this.prevPlayers = new Map(tel.players.map((p) => [p.playerId, p]));
    this.prevEdges = new Map(
      tel.diplomacyMatrix.map((e: ObserverDiploEdge) => [
        edgeKey(e.fromPlayerId, e.toPlayerId),
        { score: e.attitude.score, tier: e.attitude.tier, state: e.state },
      ]),
    );
    this.lastTurn = view.turn;
    return shiftEvents;
  }

  getPlayerDelta(playerId: number): PlayerMetricDeltas | undefined {
    return this.currentPlayerDeltas.get(playerId);
  }

  getAttitudeDelta(fromPlayerId: number, toPlayerId: number): AttitudeDelta | undefined {
    return this.currentAttitudeDeltas.get(edgeKey(fromPlayerId, toPlayerId));
  }
}
