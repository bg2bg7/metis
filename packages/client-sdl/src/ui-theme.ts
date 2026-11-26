import type { DrawTextFn } from "./city-modal";
import type { Sdl3Context } from "./sdl3";

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];

export interface ButtonStyle {
  readonly bg: Rgb;
  readonly border: Rgb;
  readonly text: Rgb;
}

/**
 * Unified "Imperial Slate & Gold" visual theme for Arete's native SDL3 client (Milestone 16).
 */
export const UI_THEME = {
  backdrop: [6, 9, 15, 206] as Rgba,
  panelBg: [18, 24, 36, 252] as Rgba,
  panelElevated: [24, 32, 48, 255] as Rgba,
  panelInset: [13, 18, 28, 255] as Rgba,
  headerBg: [15, 20, 32, 255] as Rgba,
  hudBarBg: [15, 20, 31, 244] as Rgba,

  borderOuter: [108, 138, 186] as Rgb,
  borderGold: [204, 172, 96] as Rgb,
  borderSubtle: [56, 72, 102] as Rgb,
  divider: [62, 78, 108] as Rgb,

  titleGold: [250, 228, 152] as Rgb,
  sectionGold: [238, 208, 128] as Rgb,
  textPrimary: [238, 242, 250] as Rgb,
  textSecondary: [188, 204, 228] as Rgb,
  textMuted: [138, 154, 180] as Rgb,
  accentCyan: [122, 206, 252] as Rgb,
  positiveGreen: [128, 232, 158] as Rgb,
  warningAmber: [248, 206, 104] as Rgb,
  dangerRed: [245, 112, 116] as Rgb,

  btnPrimary: { bg: [38, 96, 66], border: [126, 224, 158], text: [242, 255, 246] } as ButtonStyle,
  btnSecondary: { bg: [30, 42, 64], border: [102, 134, 184], text: [235, 242, 252] } as ButtonStyle,
  btnActive: { bg: [44, 74, 118], border: [148, 202, 255], text: [252, 238, 178] } as ButtonStyle,
  btnDanger: { bg: [104, 38, 44], border: [218, 116, 122], text: [255, 236, 236] } as ButtonStyle,
  btnInfo: { bg: [36, 54, 84], border: [120, 168, 232], text: [220, 240, 255] } as ButtonStyle,
  btnMuted: { bg: [24, 30, 44], border: [58, 70, 94], text: [125, 138, 160] } as ButtonStyle,
} as const;

export interface ModalFrameMetrics {
  readonly mx: number;
  readonly my: number;
  readonly modalW: number;
  readonly modalH: number;
  readonly headerBottomY: number;
}

/**
 * Draws a unified Imperial Slate & Gold modal backdrop, double-trimmed frame,
 * subtle antique-gold top accent strip, header bar, and title.
 */
export function drawModalFrame(
  sdl: Sdl3Context,
  viewportW: number,
  viewportH: number,
  maxW: number,
  maxH: number,
  title: string,
  drawText: DrawTextFn,
  margin = 36,
): ModalFrameMetrics {
  const [br, bg, bb, ba] = UI_THEME.backdrop;
  sdl.setDrawColor(br, bg, bb, ba);
  sdl.fillRect(0, 0, viewportW, viewportH);

  const modalW = Math.min(maxW, viewportW - margin);
  const modalH = Math.min(maxH, viewportH - margin);
  const mx = Math.floor((viewportW - modalW) / 2);
  const my = Math.floor((viewportH - modalH) / 2);

  // Subtle drop shadow
  sdl.setDrawColor(2, 4, 8, 160);
  sdl.fillRect(mx + 4, my + 5, modalW, modalH);

  // Main slate panel
  const [pr, pg, pb, pa] = UI_THEME.panelBg;
  sdl.setDrawColor(pr, pg, pb, pa);
  sdl.fillRect(mx, my, modalW, modalH);

  // Header band
  const headerH = 46;
  const [hr, hg, hb, ha] = UI_THEME.headerBg;
  sdl.setDrawColor(hr, hg, hb, ha);
  sdl.fillRect(mx + 1, my + 1, modalW - 2, headerH);

  // Antique-gold 2px top accent bar
  const [gr, gg, gb] = UI_THEME.borderGold;
  sdl.setDrawColor(gr, gg, gb, 235);
  sdl.fillRect(mx + 1, my + 1, modalW - 2, 2);

  // Outer frame border
  const [or, og, ob] = UI_THEME.borderOuter;
  sdl.setDrawColor(or, og, ob, 255);
  sdl.drawRect(mx, my, modalW, modalH);

  // Header divider
  const [dr, dg, db] = UI_THEME.divider;
  sdl.setDrawColor(dr, dg, db, 255);
  sdl.drawLine(mx + 1, my + headerH, mx + modalW - 1, my + headerH);

  const [tr, tg, tb] = UI_THEME.titleGold;
  drawText(title, mx + 18, my + 13, tr, tg, tb, "heading");

  return { mx, my, modalW, modalH, headerBottomY: my + headerH };
}

export function drawStyledButton(
  sdl: Sdl3Context,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  style: ButtonStyle,
  drawText: DrawTextFn,
  textOffsetX = 10,
): void {
  sdl.setDrawColor(style.bg[0], style.bg[1], style.bg[2], 255);
  sdl.fillRect(x, y, w, h);
  sdl.setDrawColor(style.border[0], style.border[1], style.border[2], 255);
  sdl.drawRect(x, y, w, h);
  drawText(label, x + textOffsetX, y + Math.floor((h - 16) / 2), style.text[0], style.text[1], style.text[2]);
}

export function drawTooltipBox(
  sdl: Sdl3Context,
  x: number,
  y: number,
  lines: readonly { readonly text: string; readonly color?: Rgb }[],
  drawText: DrawTextFn,
  borderRgb: Rgb = UI_THEME.borderGold,
  viewportW = 1280,
  viewportH = 800,
): void {
  if (lines.length === 0) return;
  const maxLen = Math.max(...lines.map((l) => l.text.length));
  const w = Math.max(120, Math.round(maxLen * 7.8) + 20);
  const h = lines.length * 18 + 14;
  const clampedX = Math.max(8, Math.min(viewportW - w - 8, Math.floor(x)));
  const clampedY = Math.max(44, Math.min(viewportH - h - 8, Math.floor(y)));

  sdl.setDrawColor(12, 16, 26, 238);
  sdl.fillRect(clampedX, clampedY, w, h);
  sdl.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2], 255);
  sdl.drawRect(clampedX, clampedY, w, h);

  let ly = clampedY + 7;
  for (const line of lines) {
    const c = line.color ?? UI_THEME.textPrimary;
    drawText(line.text, clampedX + 10, ly, c[0], c[1], c[2], "small");
    ly += 18;
  }
}

export function drawPillBadge(
  sdl: Sdl3Context,
  x: number,
  y: number,
  label: string,
  bg: Rgb,
  border: Rgb,
  textRgb: Rgb,
  drawText: DrawTextFn,
): number {
  const w = Math.max(22, Math.round(label.length * 7.2) + 10);
  const h = 16;
  sdl.setDrawColor(bg[0], bg[1], bg[2], 235);
  sdl.fillRect(x, y, w, h);
  sdl.setDrawColor(border[0], border[1], border[2], 255);
  sdl.drawRect(x, y, w, h);
  drawText(label, x + 5, y + 1, textRgb[0], textRgb[1], textRgb[2], "small");
  return w;
}
