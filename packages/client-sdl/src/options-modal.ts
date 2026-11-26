import type { ClientController } from "./client-state";
import type { Sdl3Context } from "./sdl3";
import { drawStyledButton, UI_THEME, type ButtonStyle, type DrawTextFn } from "./ui-theme";

const GOLD_ACTION_STYLE: ButtonStyle = {
  bg: [86, 66, 28],
  border: [232, 194, 96],
  text: [255, 244, 206],
};

export type OptionsModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "toggle_tile_borders" }
  | { readonly kind: "toggle_national_borders" }
  | { readonly kind: "toggle_minimap" }
  | { readonly kind: "toggle_sound" }
  | { readonly kind: "adjust_sound_volume"; readonly delta: number }
  | { readonly kind: "set_sound_volume"; readonly volume: number }
  | { readonly kind: "test_sound" }
  | { readonly kind: "open_keybinds" }
  | { readonly kind: "regenerate_map" }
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
  private sliderRect: { x: number; y: number; w: number; h: number } | null = null;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): OptionsModalHit | null {
    if (
      this.sliderRect &&
      x >= this.sliderRect.x &&
      x <= this.sliderRect.x + this.sliderRect.w &&
      y >= this.sliderRect.y &&
      y <= this.sliderRect.y + this.sliderRect.h
    ) {
      const ratio = Math.max(0, Math.min(1, (x - this.sliderRect.x) / Math.max(1, this.sliderRect.w)));
      return { kind: "set_sound_volume", volume: Math.round(ratio * 20) / 20 };
    }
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
    sdl.fillRect(x + 12, y + 8, 20, 20);
    sdl.setDrawColor(220, 235, 250, 255);
    sdl.drawRect(x + 12, y + 8, 20, 20);
    if (enabled) {
      drawText("X", x + 12, y + 8, 15, 25, 20, "small", { maxWidth: 20, align: "center", centerHeight: 20 });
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
    this.sliderRect = null;
    const sdl = this.sdl;

    sdl.setDrawColor(6, 10, 16, 175);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const canRegenerate = controller.canRegenerateMap();
    const canSave = Boolean(controller.onSaveGame);
    const canReturnMenu = Boolean(controller.onReturnToMainMenu);
    const modalW = 460;
    const modalH =
      432 +
      (canRegenerate ? 50 : 0) +
      (canSave ? 50 : 0) +
      (canReturnMenu ? 50 : 0);
    const mx = Math.floor((viewportW - modalW) / 2);
    const my = Math.floor((viewportH - modalH) / 2);

    sdl.setDrawColor(UI_THEME.panelBg[0], UI_THEME.panelBg[1], UI_THEME.panelBg[2], 252);
    sdl.fillRect(mx, my, modalW, modalH);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
    sdl.drawRect(mx, my, modalW, modalH);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
    sdl.fillRect(mx, my, modalW, 3);

    drawText("Options", mx + 18, my + 16, 245, 245, 220, "heading");

    // Close button
    const closeW = 100;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 12;
    drawStyledButton(sdl, closeX, closeY, closeW, 28, "Close [Esc]", UI_THEME.btnDanger, drawText, undefined, "small");
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, my + 52, mx + modalW - 14, my + 52);

    const rowX = mx + 18;
    const rowW = modalW - 36;
    let y = my + 66;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      36,
      controller.options.showTileBorders,
      "Show Tile Borders  [G]",
      { kind: "toggle_tile_borders" },
      drawText,
    );
    y += 44;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      36,
      controller.options.showNationalBorders,
      "Show National Borders  [N]",
      { kind: "toggle_national_borders" },
      drawText,
    );
    y += 44;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      36,
      controller.options.showMinimap,
      "Show Minimap",
      { kind: "toggle_minimap" },
      drawText,
    );
    y += 44;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      36,
      controller.options.soundEnabled,
      "Sound Effects  [Ctrl+M]",
      { kind: "toggle_sound" },
      drawText,
    );
    y += 44;

    // Master Volume control row: [-] [===bar===] [+]  80%  [Test]
    const volRowH = 40;
    sdl.setDrawColor(26, 34, 48, 255);
    sdl.fillRect(rowX, y, rowW, volRowH);
    sdl.setDrawColor(78, 96, 128, 255);
    sdl.drawRect(rowX, y, rowW, volRowH);

    const volPct = Math.round(controller.options.soundVolume * 100);
    drawText("Volume", rowX + 10, y, 220, 232, 248, "small", {
      maxWidth: 56,
      centerHeight: volRowH,
      shrinkToFit: true,
    });

    const minusX = rowX + 68;
    const btnY = y + 7;
    const stepW = 26;
    const btnH = 26;
    drawStyledButton(sdl, minusX, btnY, stepW, btnH, "-", UI_THEME.btnSecondary, drawText, undefined, "small");
    this.hitBoxes.push({ x: minusX, y: btnY, w: stepW, h: btnH, action: { kind: "adjust_sound_volume", delta: -0.1 } });

    const testW = 54;
    const testX = rowX + rowW - testW - 8;
    const pctW = 42;
    const pctX = testX - pctW - 6;
    const plusX = pctX - stepW - 6;
    const sliderX = minusX + stepW + 8;
    const sliderW = Math.max(60, plusX - sliderX - 8);
    const sliderY = y + 12;
    const sliderH = 16;
    this.sliderRect = { x: sliderX, y: y + 6, w: sliderW, h: volRowH - 12 };

    sdl.setDrawColor(16, 22, 32, 255);
    sdl.fillRect(sliderX, sliderY, sliderW, sliderH);
    const fillW = Math.round(sliderW * (controller.options.soundEnabled ? controller.options.soundVolume : 0));
    if (fillW > 0) {
      sdl.setDrawColor(86, 178, 235, 255);
      sdl.fillRect(sliderX + 1, sliderY + 1, Math.max(1, fillW - 2), sliderH - 2);
    }
    sdl.setDrawColor(120, 150, 192, 255);
    sdl.drawRect(sliderX, sliderY, sliderW, sliderH);

    drawStyledButton(sdl, plusX, btnY, stepW, btnH, "+", UI_THEME.btnSecondary, drawText, undefined, "small");
    this.hitBoxes.push({ x: plusX, y: btnY, w: stepW, h: btnH, action: { kind: "adjust_sound_volume", delta: 0.1 } });

    drawText(
      controller.options.soundEnabled ? `${volPct}%` : "Mute",
      pctX,
      y,
      controller.options.soundEnabled ? 235 : 180,
      controller.options.soundEnabled ? 242 : 120,
      controller.options.soundEnabled ? 252 : 120,
      "small",
      { maxWidth: pctW, align: "center", centerHeight: volRowH, shrinkToFit: true },
    );

    drawStyledButton(sdl, testX, btnY, testW, btnH, "Test", UI_THEME.btnPrimary, drawText, undefined, "small");
    this.hitBoxes.push({ x: testX, y: btnY, w: testW, h: btnH, action: { kind: "test_sound" } });
    y += 52;

    // Keybinds Reference button
    drawStyledButton(sdl, rowX, y, rowW, 38, "Keybinds Reference  [?]", UI_THEME.btnSecondary, drawText);
    this.hitBoxes.push({ x: rowX, y, w: rowW, h: 38, action: { kind: "open_keybinds" } });
    y += 48;

    if (canRegenerate) {
      drawStyledButton(sdl, rowX, y, rowW, 40, "Regenerate Map (Turn 1)  [Ctrl+Shift+R]", GOLD_ACTION_STYLE, drawText);
      this.hitBoxes.push({ x: rowX, y, w: rowW, h: 40, action: { kind: "regenerate_map" } });
      y += 50;
    }

    if (canSave) {
      drawStyledButton(sdl, rowX, y, rowW, 40, "Save Game & Replay  [Ctrl+S]", UI_THEME.btnPrimary, drawText);
      this.hitBoxes.push({ x: rowX, y, w: rowW, h: 40, action: { kind: "save_game" } });
      y += 50;
    }

    if (canReturnMenu) {
      drawStyledButton(sdl, rowX, y, rowW, 40, "Return to Main Menu", UI_THEME.btnDanger, drawText);
      this.hitBoxes.push({
        x: rowX,
        y,
        w: rowW,
        h: 40,
        action: { kind: "return_to_main_menu" },
      });
    }

    drawText("Press [O], [F10], or [Esc] to close Options", mx + 18, my + modalH - 28, 155, 175, 200, "small", {
      maxWidth: modalW - 36,
      shrinkToFit: true,
    });
  }
}
