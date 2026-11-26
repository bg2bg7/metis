import type { ClientController } from "./client-state";
import type { DrawTextFn } from "./city-modal";
import type { Sdl3Context } from "./sdl3";

export type OptionsModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "toggle_tile_borders" }
  | { readonly kind: "toggle_national_borders" }
  | { readonly kind: "toggle_minimap" }
  | { readonly kind: "toggle_sound" }
  | { readonly kind: "save_game" }
  | { readonly kind: "return_to_main_menu" };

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

  private drawCheckboxRow(
    x: number,
    y: number,
    w: number,
    h: number,
    enabled: boolean,
    label: string,
    action: OptionsModalHit,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(enabled ? 36 : 28, enabled ? 58 : 36, enabled ? 82 : 50, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(enabled ? 120 : 75, enabled ? 185 : 95, enabled ? 240 : 125, 255);
    sdl.drawRect(x, y, w, h);

    sdl.setDrawColor(enabled ? 95 : 40, enabled ? 210 : 50, enabled ? 130 : 65, 255);
    sdl.fillRect(x + 12, y + 9, 20, 20);
    sdl.setDrawColor(220, 235, 250, 255);
    sdl.drawRect(x + 12, y + 9, 20, 20);
    if (enabled) {
      drawText("X", x + 12, y + 9, 15, 25, 20, "small", { maxWidth: 20, align: "center", centerHeight: 20 });
    }

    drawText(label, x + 44, y, 235, 242, 252, "body", {
      maxWidth: Math.max(60, w - 54),
      centerHeight: h,
      shrinkToFit: true,
    });
    this.hitBoxes.push({ x, y, w, h, action });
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

    const canSave = Boolean(controller.onSaveGame);
    const canReturnMenu = Boolean(controller.onReturnToMainMenu);
    const modalW = 420;
    const modalH = 346 + (canSave ? 54 : 0) + (canReturnMenu ? 54 : 0);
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
    drawText("Close [Esc]", closeX + 6, closeY, 255, 235, 235, "small", {
      maxWidth: closeW - 12,
      align: "center",
      centerHeight: 28,
    });
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, my + 52, mx + modalW - 14, my + 52);

    this.drawCheckboxRow(
      mx + 18,
      my + 70,
      modalW - 36,
      38,
      controller.options.showTileBorders,
      "Show Tile Borders  [G]",
      { kind: "toggle_tile_borders" },
      drawText,
    );

    this.drawCheckboxRow(
      mx + 18,
      my + 118,
      modalW - 36,
      38,
      controller.options.showNationalBorders,
      "Show National Borders  [N]",
      { kind: "toggle_national_borders" },
      drawText,
    );

    this.drawCheckboxRow(
      mx + 18,
      my + 166,
      modalW - 36,
      38,
      controller.options.showMinimap,
      "Show Minimap",
      { kind: "toggle_minimap" },
      drawText,
    );

    this.drawCheckboxRow(
      mx + 18,
      my + 214,
      modalW - 36,
      38,
      controller.options.soundEnabled,
      "Sound Effects (SDL3_mixer)",
      { kind: "toggle_sound" },
      drawText,
    );

    let actionY = my + 272;
    if (canSave) {
      sdl.setDrawColor(38, 92, 62, 255);
      sdl.fillRect(mx + 18, actionY, modalW - 36, 40);
      sdl.setDrawColor(115, 225, 150, 255);
      sdl.drawRect(mx + 18, actionY, modalW - 36, 40);
      drawText("Save Game & Replay  [Ctrl+S]", mx + 24, actionY, 240, 255, 242, "body", {
        maxWidth: modalW - 48,
        align: "center",
        centerHeight: 40,
        shrinkToFit: true,
      });
      this.hitBoxes.push({ x: mx + 18, y: actionY, w: modalW - 36, h: 40, action: { kind: "save_game" } });
      actionY += 52;
    }

    if (canReturnMenu) {
      sdl.setDrawColor(96, 42, 48, 255);
      sdl.fillRect(mx + 18, actionY, modalW - 36, 40);
      sdl.setDrawColor(215, 118, 125, 255);
      sdl.drawRect(mx + 18, actionY, modalW - 36, 40);
      drawText("Return to Main Menu", mx + 24, actionY, 255, 236, 238, "body", {
        maxWidth: modalW - 48,
        align: "center",
        centerHeight: 40,
        shrinkToFit: true,
      });
      this.hitBoxes.push({
        x: mx + 18,
        y: actionY,
        w: modalW - 36,
        h: 40,
        action: { kind: "return_to_main_menu" },
      });
    }

    drawText("Press [O] or [Esc] to close Options", mx + 18, my + modalH - 30, 155, 175, 200);
  }
}
