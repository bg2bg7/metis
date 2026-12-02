import { DEFAULT_KEYBINDS, getKeybindsByCategory, type KeybindCategory } from "./keybinds";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, drawModalFrame, drawStyledButton, UI_THEME } from "./ui-theme";

export type KeybindsModalHit = { readonly kind: "close" };

export interface KeybindsModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: KeybindsModalHit;
}

const LEFT_CATEGORIES: readonly KeybindCategory[] = ["Navigation & Units", "Unit Orders"];
const RIGHT_CATEGORIES: readonly KeybindCategory[] = ["Empire Screens", "Map & Turn Controls"];

/**
 * Categorized in-game Keybinds Reference modal backed directly by `DEFAULT_KEYBINDS`.
 */
export class KeybindsModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: KeybindsModalHitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): KeybindsModalHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        return box.action;
      }
    }
    return null;
  }

  render(viewportW: number, viewportH: number, drawText: DrawTextFn): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    const { mx, my, modalW, modalH, headerBottomY } = drawModalFrame(
      sdl,
      viewportW,
      viewportH,
      1120,
      780,
      "Keyboard Shortcuts & Controls",
      drawText,
      40,
    );

    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 10;
    drawStyledButton(sdl, closeX, closeY, closeW, 28, "Close [Esc]", UI_THEME.btnDanger, drawText, undefined, "small");
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    drawText(
      "Arrow Keys / Mouse Drag to Pan  |  Scroll Wheel to Zoom",
      mx + 20,
      headerBottomY + 8,
      UI_THEME.textSecondary[0],
      UI_THEME.textSecondary[1],
      UI_THEME.textSecondary[2],
      "small",
      { maxWidth: modalW - 40, shrinkToFit: true },
    );

    const padX = 20;
    const colGap = 24;
    const colW = Math.floor((modalW - padX * 2 - colGap) / 2);
    const contentTop = headerBottomY + 30;
    const contentBottom = my + modalH - 36;

    const drawColumn = (categories: readonly KeybindCategory[], colX: number) => {
      let y = contentTop;
      for (const cat of categories) {
        if (y + 26 > contentBottom) break;
        sdl.setDrawColor(UI_THEME.panelElevated[0], UI_THEME.panelElevated[1], UI_THEME.panelElevated[2], 255);
        sdl.fillRect(colX, y, colW, 22);
        sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 200);
        sdl.drawLine(colX, y + 22, colX + colW, y + 22);
        drawText(cat, colX + 8, y, UI_THEME.sectionGold[0], UI_THEME.sectionGold[1], UI_THEME.sectionGold[2], "small", {
          maxWidth: colW - 16,
          centerHeight: 22,
          shrinkToFit: true,
        });
        y += 26;

        const entries = getKeybindsByCategory(cat, DEFAULT_KEYBINDS);
        const keyBadgeW = 136;
        const labelW = Math.max(80, colW - keyBadgeW - 12);
        const rowH = modalH >= 700 ? 25 : 21;

        for (let i = 0; i < entries.length; i++) {
          if (y + rowH > contentBottom) break;
          const entry = entries[i]!;
          if (i % 2 === 0) {
            sdl.setDrawColor(24, 31, 45, 195);
            sdl.fillRect(colX, y, colW, rowH);
          }

          drawText(
            entry.label,
            colX + 8,
            y,
            UI_THEME.textPrimary[0],
            UI_THEME.textPrimary[1],
            UI_THEME.textPrimary[2],
            "small",
            {
              maxWidth: labelW,
              centerHeight: rowH,
              shrinkToFit: true,
            },
          );

          const badgeX = colX + colW - keyBadgeW - 4;
          const badgeH = rowH - 4;
          sdl.setDrawColor(36, 46, 66, 255);
          sdl.fillRect(badgeX, y + 2, keyBadgeW, badgeH);
          sdl.setDrawColor(92, 118, 160, 255);
          sdl.drawRect(badgeX, y + 2, keyBadgeW, badgeH);
          drawText(
            entry.displayKeys,
            badgeX + 4,
            y + 2,
            UI_THEME.titleGold[0],
            UI_THEME.titleGold[1],
            UI_THEME.titleGold[2],
            "small",
            { maxWidth: keyBadgeW - 8, align: "center", centerHeight: badgeH },
          );

          y += rowH + 1;
        }
        y += 10;
      }
    };

    drawColumn(LEFT_CATEGORIES, mx + padX);
    drawColumn(RIGHT_CATEGORIES, mx + padX + colW + colGap);

    drawText(
      "Press [?] or [Esc] to close Keybinds Reference",
      mx + 20,
      my + modalH - 28,
      UI_THEME.textMuted[0],
      UI_THEME.textMuted[1],
      UI_THEME.textMuted[2],
      "small",
      { maxWidth: modalW - 40, shrinkToFit: true },
    );
  }
}
