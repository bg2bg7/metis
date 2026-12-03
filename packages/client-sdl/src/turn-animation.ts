import type { GameEvent, PlayerView } from "@metis/engine";
import type { HexCoord, MapTopology } from "@metis/shared";
import { hexToWorldTopLeft } from "./hex-projection";
import { buildMovementTrails, type UnitMovementTrail } from "./movement-trails";

export const TURN_ANIM_MOVE_MS = 450;
export const TURN_ANIM_COMBAT_MS = 300;
export const TURN_ANIM_TOTAL_MS = TURN_ANIM_MOVE_MS + TURN_ANIM_COMBAT_MS;

export interface TurnCombatAnimEvent {
  readonly kind: "combat_win" | "combat_loss" | "bombard" | "capture" | "nuke";
  readonly coord: HexCoord;
  readonly label: string;
}

/**
 * Fog-safe WeGo turn-resolution animator.
 * Phase 1 (0..450ms): smooth simultaneous glide for visible moving units along their event steps.
 * Phase 2 (450..750ms): combat/bombard/capture/nuke flash rings & floating result labels.
 */
export class TurnResolutionAnimator {
  private active = false;
  private startMs = 0;
  private elapsedMs = 0;
  private topology: MapTopology | null = null;
  private trailsByUnit = new Map<number, UnitMovementTrail>();
  private combatEvents: TurnCombatAnimEvent[] = [];

  start(events: readonly GameEvent[], view: PlayerView, nowMs: number): boolean {
    this.trailsByUnit.clear();
    this.combatEvents = [];
    this.topology = view.topology;

    const trails = buildMovementTrails(events, view);
    for (const tr of trails) {
      this.trailsByUnit.set(tr.unitId, tr);
    }

    const isVisible = (coord: HexCoord): boolean => {
      if (coord.col < 0 || coord.row < 0 || coord.col >= view.topology.width || coord.row >= view.topology.height) {
        return false;
      }
      const tile = view.tiles[coord.row * view.topology.width + coord.col];
      return tile?.visibility === "visible";
    };

    for (const ev of events) {
      if (ev.type === "combat_resolved" && isVisible(ev.coord)) {
        const attackerOwned = view.units.some((u) => u.id === ev.attackerId && u.ownerId === view.self.id);
        const label = ev.attackerWon ? `WIN (${ev.attackerHpLeft} HP)` : `DEF (${ev.defenderHpLeft} HP)`;
        this.combatEvents.push({
          kind: attackerOwned === ev.attackerWon ? "combat_win" : "combat_loss",
          coord: ev.coord,
          label,
        });
      } else if (ev.type === "tile_bombarded" && isVisible(ev.coord)) {
        this.combatEvents.push({
          kind: "bombard",
          coord: ev.coord,
          label: `BOMBARD (${ev.damagedUnitIds.length})`,
        });
      } else if (ev.type === "city_captured" && ev.coord && isVisible(ev.coord)) {
        this.combatEvents.push({
          kind: "capture",
          coord: ev.coord,
          label: ev.newOwnerId === view.self.id ? "CAPTURED!" : "CITY LOST",
        });
      } else if (ev.type === "nuke_detonated" && isVisible(ev.coord)) {
        this.combatEvents.push({
          kind: "nuke",
          coord: ev.coord,
          label: ev.interceptedBySdi ? "SDI INTERCEPT" : "NUCLEAR STRIKE",
        });
      }
    }

    if (this.trailsByUnit.size === 0 && this.combatEvents.length === 0) {
      this.active = false;
      return false;
    }

    this.active = true;
    this.startMs = nowMs;
    this.elapsedMs = 0;
    return true;
  }

  isActive(): boolean {
    return this.active;
  }

  getElapsedMs(): number {
    return this.elapsedMs;
  }

  update(nowMs: number): boolean {
    if (!this.active) return false;
    this.elapsedMs = Math.max(0, nowMs - this.startMs);
    const totalMs = this.combatEvents.length > 0 ? TURN_ANIM_TOTAL_MS : TURN_ANIM_MOVE_MS;
    if (this.elapsedMs >= totalMs) {
      this.skip();
      return false;
    }
    return true;
  }

  skip(): void {
    this.active = false;
    this.elapsedMs = 0;
    this.trailsByUnit.clear();
    this.combatEvents = [];
  }

  /**
   * Returns interpolated world-space top-left `(wx, wy)` for a moving unit during Phase 1,
   * or `null` if the unit is not currently gliding.
   */
  getAnimatedUnitWorldPos(unitId: number): { readonly wx: number; readonly wy: number } | null {
    if (!this.active || !this.topology) return null;
    const trail = this.trailsByUnit.get(unitId);
    if (!trail || trail.steps.length < 2) return null;

    const rawT = Math.max(0, Math.min(1, this.elapsedMs / TURN_ANIM_MOVE_MS));
    // Smooth ease-out cubic
    const t = 1 - (1 - rawT) * (1 - rawT) * (1 - rawT);
    const segCount = trail.steps.length - 1;
    const scaled = t * segCount;
    const segIdx = Math.min(segCount - 1, Math.floor(scaled));
    const localT = scaled - segIdx;

    const fromStep = trail.steps[segIdx]!;
    const toStep = trail.steps[segIdx + 1]!;
    const fromW = hexToWorldTopLeft(fromStep);
    const toW = hexToWorldTopLeft(toStep);

    let dx = toW.x - fromW.x;
    const dy = toW.y - fromW.y;
    if (this.topology.wrapX) {
      const worldW = this.topology.width * 63;
      if (dx > worldW / 2) dx -= worldW;
      else if (dx < -worldW / 2) dx += worldW;
    }

    return {
      wx: fromW.x + dx * localT,
      wy: fromW.y + dy * localT,
    };
  }

  /**
   * Returns active combat flash overlays and normalized progress (0..1) during Phase 2.
   */
  getActiveCombatOverlays(): { readonly progress: number; readonly events: readonly TurnCombatAnimEvent[] } | null {
    if (!this.active || this.combatEvents.length === 0) return null;
    if (this.elapsedMs < TURN_ANIM_MOVE_MS) return null;
    const progress = Math.max(0, Math.min(1, (this.elapsedMs - TURN_ANIM_MOVE_MS) / TURN_ANIM_COMBAT_MS));
    return { progress, events: this.combatEvents };
  }
}
