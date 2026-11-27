import {
  buildObserverView,
  buildPlayerView,
  ReplaySession,
  type GameReplayLog,
  type PlayerView,
} from "@metis/engine";

export type ReplayPov = "observer" | number;

/**
 * Server-owned replay wrapper around `ReplaySession`.
 * Holds the authoritative `GameState` privately and exposes only fog-filtered `PlayerView`s,
 * so viewers (SDL3 client, future web spectators) never need engine state access.
 */
export class ReplaySpectator {
  private readonly session: ReplaySession;

  constructor(log: GameReplayLog) {
    this.session = new ReplaySession(log);
  }

  getView(pov: ReplayPov): PlayerView {
    const state = this.session.getState();
    if (pov === "observer") return buildObserverView(state);
    if (state.players.has(pov)) return buildPlayerView(state, pov);
    return buildObserverView(state);
  }

  getAvailablePovs(): readonly ReplayPov[] {
    return ["observer", ...this.session.getState().playerOrder];
  }

  getStepIndex(): number {
    return this.session.getStepIndex();
  }

  getTotalSteps(): number {
    return this.session.getTotalSteps();
  }

  stepForward(): boolean {
    return this.session.stepForward();
  }

  stepBackward(): boolean {
    return this.session.stepBackward();
  }

  jumpToStep(step: number): void {
    this.session.jumpToStep(step);
  }

  isHashValid(): boolean {
    return this.session.isHashValid();
  }

  getActualHash(): string {
    return this.session.getActualHash();
  }

  getTurn(): number {
    return this.session.getState().turn;
  }
}
