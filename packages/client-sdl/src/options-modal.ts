import type { ClientController } from "./client-state";
import { FocusNavState } from "./focus-nav";
import type { Sdl3Context } from "./sdl3";
import { type ButtonStyle, type DrawTextFn, drawStyledButton, UI_THEME } from "./ui-theme";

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
  | { readonly kind: "toggle_transparent_arrows" }
  | { readonly kind: "toggle_movement_trails" }
  | { readonly kind: "toggle_animate_turn_resolution" }
  | { readonly kind: "toggle_fullscreen" }
  | { readonly kind: "adjust_ui_scale"; readonly delta: number }
  | { readonly kind: "set_ui_scale"; readonly scale: number }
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
  readonly focus = new FocusNavState();
  scrollY = 0;
  maxScroll = 0;
  private bodyTop = 0;
  private bodyBottom = 0;
  private sliderRect: { x: number; y: number; w: number; h: number } | null = null;
  private uiScaleSliderRect: { x: number; y: number; w: number; h: number } | null = null;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  resetTransientState(): void {
    this.scrollY = 0;
    this.focus.reset();
  }

  handleWheel(wheelY: number): void {
    if (this.maxScroll <= 0) return;
    this.scrollY = Math.max(0, Math.min(this.maxScroll, this.scrollY + (wheelY > 0 ? -36 : 36)));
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
    if (
      this.uiScaleSliderRect &&
      x >= this.uiScaleSliderRect.x &&
      x <= this.uiScaleSliderRect.x + this.uiScaleSliderRect.w &&
      y >= this.uiScaleSliderRect.y &&
      y <= this.uiScaleSliderRect.y + this.uiScaleSliderRect.h
    ) {
      const ratio = Math.max(0, Math.min(1, (x - this.uiScaleSliderRect.x) / Math.max(1, this.uiScaleSliderRect.w)));
      const rawScale = 0.75 + ratio * 1.25;
      return { kind: "set_ui_scale", scale: Math.round(rawScale * 20) / 20 };
    }
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        return box.action;
      }
    }
    return null;
  }

  private pushBodyHit(x: number, y: number, w: number, h: number, action: OptionsModalHit): void {
    const top = Math.max(this.bodyTop, y);
    const bot = Math.min(this.bodyBottom, y + h);
    if (bot > top) {
      this.hitBoxes.push({ x, y: top, w, h: bot - top, action });
    }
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
    if (y + h < this.bodyTop || y > this.bodyBottom) return;
    const sdl = this.sdl;
    sdl.setDrawColor(enabled ? 36 : 28, enabled ? 58 : 36, enabled ? 82 : 50, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(enabled ? 120 : 75, enabled ? 185 : 95, enabled ? 240 : 125, 255);
    sdl.drawRect(x, y, w, h);

    const cbY = y + Math.floor((h - 20) / 2);
    sdl.setDrawColor(enabled ? 95 : 40, enabled ? 210 : 50, enabled ? 130 : 65, 255);
    sdl.fillRect(x + 12, cbY, 20, 20);
    sdl.setDrawColor(220, 235, 250, 255);
    sdl.drawRect(x + 12, cbY, 20, 20);
    if (enabled) {
      drawText("X", x + 12, cbY, 15, 25, 20, "small", { maxWidth: 20, align: "center", centerHeight: 20 });
    }

    drawText(label, x + 44, y, 235, 242, 252, "body", {
      maxWidth: Math.max(60, w - 54),
      centerHeight: h,
      shrinkToFit: true,
    });
    this.pushBodyHit(x, y, w, h, action);
  }

  render(controller: ClientController, viewportW: number, viewportH: number, drawText: DrawTextFn): void {
    this.hitBoxes = [];
    this.sliderRect = null;
    this.uiScaleSliderRect = null;
    const sdl = this.sdl;

    sdl.setDrawColor(6, 10, 16, 175);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const canRegenerate = controller.canRegenerateMap();
    const canSave = Boolean(controller.onSaveGame);
    const canReturnMenu = Boolean(controller.onReturnToMainMenu);
    const modalW = Math.min(560, Math.max(320, viewportW - 24));
    const compact = viewportH < 640;
    const rowH = compact ? 30 : 34;
    const rowGap = compact ? 5 : 7;
    const sliderRowH = compact ? 34 : 38;
    const actionH = compact ? 32 : 38;
    const actionGap = compact ? 5 : 8;

    const actionCount = (canRegenerate ? 1 : 0) + (canSave ? 1 : 0) + (canReturnMenu ? 1 : 0);
    const contentH =
      8 * (rowH + rowGap) + 2 * (sliderRowH + rowGap) + (actionH + actionGap) + actionCount * (actionH + actionGap) + 8;
    const headerH = 54;
    const footerH = 30;
    const modalH = Math.min(Math.max(180, viewportH - 20), headerH + contentH + footerH);
    const mx = Math.floor((viewportW - modalW) / 2);
    const my = Math.floor((viewportH - modalH) / 2);

    sdl.setDrawColor(UI_THEME.panelBg[0], UI_THEME.panelBg[1], UI_THEME.panelBg[2], 252);
    sdl.fillRect(mx, my, modalW, modalH);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
    sdl.drawRect(mx, my, modalW, modalH);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
    sdl.fillRect(mx, my, modalW, 3);

    drawText("Options", mx + 18, my + 14, 245, 245, 220, "heading");

    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 10;
    drawStyledButton(sdl, closeX, closeY, closeW, 28, "Close [Esc]", UI_THEME.btnDanger, drawText, undefined, "small");
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, my + 48, mx + modalW - 14, my + 48);

    this.bodyTop = my + headerH;
    const bodyH = Math.max(60, modalH - headerH - footerH);
    this.bodyBottom = this.bodyTop + bodyH;
    this.maxScroll = Math.max(0, contentH - bodyH);
    this.scrollY = Math.max(0, Math.min(this.maxScroll, this.scrollY));

    const scrollbarW = this.maxScroll > 0 ? 10 : 0;
    const rowX = mx + 16;
    const rowW = modalW - 32 - scrollbarW;
    let y = this.bodyTop + 2 - this.scrollY;

    sdl.setClipRect(mx + 4, this.bodyTop, modalW - 8, bodyH);

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.showTileBorders,
      "Show Tile Borders  [G]",
      { kind: "toggle_tile_borders" },
      drawText,
    );
    y += rowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.showNationalBorders,
      "Show National Borders  [N]",
      { kind: "toggle_national_borders" },
      drawText,
    );
    y += rowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.showMinimap,
      "Show Minimap",
      { kind: "toggle_minimap" },
      drawText,
    );
    y += rowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.transparentPlanningArrows,
      "Transparent Planning Arrows  [V]",
      { kind: "toggle_transparent_arrows" },
      drawText,
    );
    y += rowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.showMovementTrails,
      "Show Movement Trails",
      { kind: "toggle_movement_trails" },
      drawText,
    );
    y += rowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.animateTurnResolution,
      "Animate Turn Resolution",
      { kind: "toggle_animate_turn_resolution" },
      drawText,
    );
    y += rowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.fullscreen,
      "Fullscreen Display  [F11]",
      { kind: "toggle_fullscreen" },
      drawText,
    );
    y += rowH + rowGap;

    // UI Scale slider row
    if (y + sliderRowH >= this.bodyTop && y <= this.bodyBottom) {
      sdl.setDrawColor(26, 34, 48, 255);
      sdl.fillRect(rowX, y, rowW, sliderRowH);
      sdl.setDrawColor(78, 96, 128, 255);
      sdl.drawRect(rowX, y, rowW, sliderRowH);

      const scalePct = Math.round(controller.options.uiScale * 100);
      drawText("UI Scale", rowX + 10, y, 220, 232, 248, "small", {
        maxWidth: 64,
        centerHeight: sliderRowH,
        shrinkToFit: true,
      });

      const minusX = rowX + 74;
      const btnH = 24;
      const btnY = y + Math.floor((sliderRowH - btnH) / 2);
      const stepW = 24;
      drawStyledButton(sdl, minusX, btnY, stepW, btnH, "-", UI_THEME.btnSecondary, drawText, undefined, "small");
      this.pushBodyHit(minusX, btnY, stepW, btnH, { kind: "adjust_ui_scale", delta: -0.05 });

      const pctW = 48;
      const pctX = rowX + rowW - pctW - 6;
      const plusX = pctX - stepW - 6;
      const sliderX = minusX + stepW + 6;
      const sliderW = Math.max(40, plusX - sliderX - 6);
      const sliderH = 12;
      const sliderY = y + Math.floor((sliderRowH - sliderH) / 2);
      const sTop = Math.max(this.bodyTop, y + 4);
      const sBot = Math.min(this.bodyBottom, y + sliderRowH - 4);
      if (sBot > sTop) {
        this.uiScaleSliderRect = { x: sliderX, y: sTop, w: sliderW, h: sBot - sTop };
      }

      sdl.setDrawColor(16, 22, 32, 255);
      sdl.fillRect(sliderX, sliderY, sliderW, sliderH);
      const frac = Math.max(0, Math.min(1, (controller.options.uiScale - 0.75) / 1.25));
      const fillW = Math.round(sliderW * frac);
      if (fillW > 0) {
        sdl.setDrawColor(214, 178, 94, 255);
        sdl.fillRect(sliderX + 1, sliderY + 1, Math.max(1, fillW - 2), sliderH - 2);
      }
      sdl.setDrawColor(120, 150, 192, 255);
      sdl.drawRect(sliderX, sliderY, sliderW, sliderH);

      drawStyledButton(sdl, plusX, btnY, stepW, btnH, "+", UI_THEME.btnSecondary, drawText, undefined, "small");
      this.pushBodyHit(plusX, btnY, stepW, btnH, { kind: "adjust_ui_scale", delta: 0.05 });

      drawText(`${scalePct}%`, pctX, y, 248, 226, 152, "small", {
        maxWidth: pctW,
        align: "center",
        centerHeight: sliderRowH,
        shrinkToFit: true,
      });
    }
    y += sliderRowH + rowGap;

    this.drawCheckboxRow(
      rowX,
      y,
      rowW,
      rowH,
      controller.options.soundEnabled,
      "Sound Effects  [Ctrl+M]",
      { kind: "toggle_sound" },
      drawText,
    );
    y += rowH + rowGap;

    // Master Volume control row
    if (y + sliderRowH >= this.bodyTop && y <= this.bodyBottom) {
      sdl.setDrawColor(26, 34, 48, 255);
      sdl.fillRect(rowX, y, rowW, sliderRowH);
      sdl.setDrawColor(78, 96, 128, 255);
      sdl.drawRect(rowX, y, rowW, sliderRowH);

      const volPct = Math.round(controller.options.soundVolume * 100);
      drawText("Volume", rowX + 10, y, 220, 232, 248, "small", {
        maxWidth: 64,
        centerHeight: sliderRowH,
        shrinkToFit: true,
      });

      const minusX = rowX + 74;
      const btnH = 24;
      const btnY = y + Math.floor((sliderRowH - btnH) / 2);
      const stepW = 24;
      drawStyledButton(sdl, minusX, btnY, stepW, btnH, "-", UI_THEME.btnSecondary, drawText, undefined, "small");
      this.pushBodyHit(minusX, btnY, stepW, btnH, { kind: "adjust_sound_volume", delta: -0.1 });

      const testW = 48;
      const testX = rowX + rowW - testW - 6;
      const pctW = 42;
      const pctX = testX - pctW - 4;
      const plusX = pctX - stepW - 4;
      const sliderX = minusX + stepW + 6;
      const sliderW = Math.max(40, plusX - sliderX - 6);
      const sliderH = 12;
      const sliderY = y + Math.floor((sliderRowH - sliderH) / 2);
      const sTop = Math.max(this.bodyTop, y + 4);
      const sBot = Math.min(this.bodyBottom, y + sliderRowH - 4);
      if (sBot > sTop) {
        this.sliderRect = { x: sliderX, y: sTop, w: sliderW, h: sBot - sTop };
      }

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
      this.pushBodyHit(plusX, btnY, stepW, btnH, { kind: "adjust_sound_volume", delta: 0.1 });

      drawText(
        controller.options.soundEnabled ? `${volPct}%` : "Mute",
        pctX,
        y,
        controller.options.soundEnabled ? 235 : 180,
        controller.options.soundEnabled ? 242 : 120,
        controller.options.soundEnabled ? 252 : 120,
        "small",
        { maxWidth: pctW, align: "center", centerHeight: sliderRowH, shrinkToFit: true },
      );

      drawStyledButton(sdl, testX, btnY, testW, btnH, "Test", UI_THEME.btnPrimary, drawText, undefined, "small");
      this.pushBodyHit(testX, btnY, testW, btnH, { kind: "test_sound" });
    }
    y += sliderRowH + rowGap + 2;

    if (y + actionH >= this.bodyTop && y <= this.bodyBottom) {
      drawStyledButton(sdl, rowX, y, rowW, actionH, "Keybinds Reference  [?]", UI_THEME.btnSecondary, drawText);
      this.pushBodyHit(rowX, y, rowW, actionH, { kind: "open_keybinds" });
    }
    y += actionH + actionGap;

    if (canRegenerate) {
      if (y + actionH >= this.bodyTop && y <= this.bodyBottom) {
        drawStyledButton(
          sdl,
          rowX,
          y,
          rowW,
          actionH,
          "Regenerate Map (Turn 1)  [Ctrl+Shift+R]",
          GOLD_ACTION_STYLE,
          drawText,
        );
        this.pushBodyHit(rowX, y, rowW, actionH, { kind: "regenerate_map" });
      }
      y += actionH + actionGap;
    }

    if (canSave) {
      if (y + actionH >= this.bodyTop && y <= this.bodyBottom) {
        drawStyledButton(sdl, rowX, y, rowW, actionH, "Save Game & Replay  [Ctrl+S]", UI_THEME.btnPrimary, drawText);
        this.pushBodyHit(rowX, y, rowW, actionH, { kind: "save_game" });
      }
      y += actionH + actionGap;
    }

    if (canReturnMenu) {
      if (y + actionH >= this.bodyTop && y <= this.bodyBottom) {
        drawStyledButton(sdl, rowX, y, rowW, actionH, "Return to Main Menu", UI_THEME.btnDanger, drawText);
        this.pushBodyHit(rowX, y, rowW, actionH, { kind: "return_to_main_menu" });
      }
    }

    sdl.clearClipRect();

    // Scrollbar thumb when content exceeds modal body height (e.g. high uiScale)
    if (this.maxScroll > 0) {
      const trackX = mx + modalW - 12;
      sdl.setDrawColor(26, 34, 48, 220);
      sdl.fillRect(trackX, this.bodyTop, 5, bodyH);
      const thumbH = Math.max(24, Math.floor((bodyH / contentH) * bodyH));
      const thumbY = this.bodyTop + Math.floor((this.scrollY / this.maxScroll) * (bodyH - thumbH));
      sdl.setDrawColor(115, 145, 190, 240);
      sdl.fillRect(trackX, thumbY, 5, thumbH);
    }

    drawText(
      this.maxScroll > 0
        ? "Scroll for more • [O], [F10], or [Esc] to close"
        : "Press [O], [F10], or [Esc] to close Options",
      mx + 18,
      my + modalH - 22,
      155,
      175,
      200,
      "small",
      { maxWidth: modalW - 36, shrinkToFit: true },
    );

    this.focus.clamp(this.hitBoxes.length);
    this.focus.drawFocusRing(sdl, this.hitBoxes);
  }
}
