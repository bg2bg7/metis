import type { PlayerView } from "@metis/engine";
import { NATIONS } from "@metis/shared";

const PLAYER_COLORS: readonly [number, number, number][] = [
  [80, 170, 255],  // P1 Blue
  [240, 85, 85],   // P2 Red
  [90, 215, 110],  // P3 Green
  [245, 200, 70],  // P4 Gold
  [200, 110, 240], // P5 Purple
  [90, 225, 225],  // P6 Cyan
];

/** Nation color for `ownerId` (barbarians are dark red), falling back to the player palette. */
export function playerColor(ownerId: number, view?: PlayerView): [number, number, number] {
  if (ownerId === 0) return [180, 48, 48];
  if (view) {
    const p = view.players.find((pl) => pl.id === ownerId);
    if (p?.nationId) {
      const c = NATIONS[p.nationId].color;
      return [c[0], c[1], c[2]];
    }
  }
  return PLAYER_COLORS[Math.max(0, ownerId - 1) % PLAYER_COLORS.length]!;
}
