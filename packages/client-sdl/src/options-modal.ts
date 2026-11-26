import type { ClientController } from "./client-state";
import type { DrawTextFn } from "./city-modal";
import type { Sdl3Context } from "./sdl3";

export type OptionsModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "toggle_tile_borders" };

export interface OptionsModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: OptionsModalHit;
}

export class OptionsModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: OptionsModalHitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): OptionsModalHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        return box.action;
      }
    }
    return null;
  }

  render(
    controller: ClientController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    sdl.setDrawColor(6, 10, 16, 175);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const modalW = 420;
    const modalH = 210;
    const mx = Math.floor((viewportW - modalW) / 2);
    const my = Math.floor((viewportH - modalH) / 2);

    sdl.setDrawColor(22, 28, 40, 252);
    sdl.fillRect(mx, my, modalW, modalH);
    sdl.setDrawColor(100, 130, 180, 255);
    sdl.drawRect(mx, my, modalW, modalH);

    drawText("Options", mx + 18, my + 16, 245, 245, 220);

    // Close button
    const closeW = 100;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 12;
    sdl.setDrawColor(110, 42, 46, 255);
    sdl.fillRect(closeX, closeY, closeW, 28);
    sdl.setDrawColor(220, 120, 125, 255);
    sdl.drawRect(closeX, closeY, closeW, 28);
    drawText("Close [Esc]", closeX + 8, closeY + 5, 255, 235, 235);
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, my + 52, mx + modalW - 14, my + 52);

    // Show Tile Borders toggle row
    const rowX = mx + 18;
    const rowY = my + 70;
    const rowW = modalW - 36;
    const rowH = 38;
    const enabled = controller.options.showTileBorders;

    sdl.setDrawColor(enabled ? 36 : 28, enabled ? 58 : 36, enabled ? 82 : 50, 255);
    sdl.fillRect(rowX, rowY, rowW, rowH);
    sdl.setDrawColor(enabled ? 120 : 75, enabled ? 185 : 95, enabled ? 240 : 125, 255);
    sdl.drawRect(rowX, rowY, rowW, rowH);

    // Checkbox
    sdl.setDrawColor(enabled ? 95 : 40, enabled ? 210 : 50, enabled ? 130 : 65, 255);
    sdl.fillRect(rowX + 12, rowY + 9, 20, 20);
    sdl.setDrawColor(220, 235, 250, 255);
    sdl.drawRect(rowX + 12, rowY + 9, 20, 20);
    if (enabled) {
      drawText("X", rowX + 17, rowY + 9, 15, 25, 20);
    }

    drawText("Show Tile Borders  [G]", rowX + 44, rowY + 9, 235, 242, 252);
    this.hitBoxes.push({
      x: rowX,
      y: rowY,
      w: rowW,
      h: rowH,
      action: { kind: "toggle_tile_borders" },
    });

    drawText("Press [O] or [Esc] to close Options", mx + 18, my + modalH - 30, 155, 175, 200);
  }
}
