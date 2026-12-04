import type { EffectiveUnitPlan, UnitView } from "@metis/engine";
import { SINGLE_MOVE, UNIT_TYPES } from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import { getUnitStatusTag } from "./renderer";
import type { Sdl3Context } from "./sdl3";
import { drawVeteranChevrons } from "./ui-theme";

export interface StackPanelHit {
  readonly kind: "select_unit";
  readonly unitId: number;
}

interface HitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: StackPanelHit;
}

const PLAYER_COLORS: readonly [number, number, number][] = [
  [170, 50, 50],
  [65, 165, 255],
  [235, 85, 85],
  [85, 215, 110],
  [245, 200, 65],
  [195, 115, 245],
  [245, 135, 65],
  [90, 220, 210],
  [245, 120, 185],
];

const PANEL_W = 286;
const ROW_H = 26;
const HEADER_H = 22;
const MAX_VISIBLE_UNITS = 7;

export class StackPanelRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: HitBox[] = [];
  private panelRect: { x: number; y: number; w: number; h: number } | null = null;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  getRect(): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null {
    return this.panelRect;
  }

  isInside(x: number, y: number): boolean {
    const r = this.panelRect;
    if (!r) return false;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  hitTest(x: number, y: number): StackPanelHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
      }
    }
    return null;
  }

  render(
    stackUnits: readonly UnitView[],
    selectedUnitId: number | null,
    selfId: number,
    unitPlans: ReadonlyMap<number, EffectiveUnitPlan>,
    viewportH: number,
    bottomBarH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    this.panelRect = null;
    if (stackUnits.length < 2) return;

    const sdl = this.sdl;
    const shown = stackUnits.slice(0, MAX_VISIBLE_UNITS);
    const h = HEADER_H + shown.length * ROW_H + 6;
    const w = PANEL_W;
    const x = 10;
    const y = viewportH - bottomBarH - h - 10;
    this.panelRect = { x, y, w, h };

    sdl.setDrawColor(18, 24, 36, 240);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(92, 118, 162, 255);
    sdl.drawRect(x, y, w, h);

    const extra = stackUnits.length > MAX_VISIBLE_UNITS ? ` (+${stackUnits.length - MAX_VISIBLE_UNITS})` : "";
    drawText(`Units on Hex (${stackUnits.length})${extra}`, x + 8, y, 250, 230, 155, "small", {
      maxWidth: w - 16,
      centerHeight: HEADER_H,
    });

    for (let i = 0; i < shown.length; i++) {
      const u = shown[i]!;
      const ry = y + HEADER_H + i * ROW_H;
      const isSelected = u.id === selectedUnitId;
      const isOwned = u.ownerId === selfId;
      const def = UNIT_TYPES[u.type];
      const pc = PLAYER_COLORS[u.ownerId % PLAYER_COLORS.length] ?? [200, 200, 200];

      sdl.setDrawColor(isSelected ? 46 : 26, isSelected ? 74 : 34, isSelected ? 112 : 50, 255);
      sdl.fillRect(x + 4, ry, w - 8, ROW_H - 2);
      sdl.setDrawColor(isSelected ? 245 : 64, isSelected ? 215 : 80, isSelected ? 95 : 112, 255);
      sdl.drawRect(x + 4, ry, w - 8, ROW_H - 2);

      // Owner color swatch
      sdl.setDrawColor(pc[0], pc[1], pc[2], 255);
      sdl.fillRect(x + 6, ry + 3, 4, ROW_H - 8);

      let textX = x + 14;
      if (u.veteranLevel > 0) {
        const badgeH = 9 + (Math.min(3, u.veteranLevel) - 1) * 3;
        const chevY = ry + Math.max(1, Math.floor((ROW_H - 2 - badgeH) / 2));
        const badge = drawVeteranChevrons(sdl, textX, chevY, u.veteranLevel, true);
        textX += badge.w + 4;
      }

      const plan = unitPlans.get(u.id);
      const badges: string[] = [];
      const statusTag = getUnitStatusTag(u, plan);
      if (statusTag) badges.push(statusTag.label);
      if (u.cargoIds.length > 0) badges.push(`C:${u.cargoIds.length}`);

      const moves = (u.movesLeft / SINGLE_MOVE).toFixed(1);
      const badgeStr = badges.length > 0 ? ` [${badges.join(",")}]` : "";
      const label = `${def.name} ${u.hp}/${def.hitpoints} M:${moves}${badgeStr}`;
      drawText(label, textX, ry, isOwned ? 238 : 210, isOwned ? 242 : 175, isOwned ? 252 : 175, "small", {
        maxWidth: Math.max(40, x + w - textX - 8),
        centerHeight: ROW_H - 2,
      });

      if (isOwned) {
        this.hitBoxes.push({
          x: x + 4,
          y: ry,
          w: w - 8,
          h: ROW_H - 2,
          hit: { kind: "select_unit", unitId: u.id },
        });
      }
    }
  }
}
