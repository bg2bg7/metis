import type { FontVariant, Sdl3Context } from "./sdl3";

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];

export interface DrawTextOptions {
  /** Maximum pixel width. Text exceeding this is shrunk (if `shrinkToFit`) and/or ellipsized (`…`). */
  readonly maxWidth?: number;
  /** Horizontal alignment inside `[x, x + maxWidth]`. Defaults to `"left"`. */
  readonly align?: "left" | "center" | "right";
  /** Container height for exact vertical centering (`y + Math.floor((centerHeight - textH) / 2)`). */
  readonly centerHeight?: number;
  /** When true and text exceeds `maxWidth`, step down font tier (`heading -> body -> small`) before ellipsizing. */
  readonly shrinkToFit?: boolean;
}

export type DrawTextFn = {
  (
    text: string,
    x: number,
    y: number,
    r?: number,
    g?: number,
    b?: number,
    variant?: FontVariant,
    opts?: DrawTextOptions,
  ): void;
  measure?: (text: string, variant?: FontVariant) => { readonly w: number; readonly h: number };
};

const FALLBACK_CHAR_W: Record<FontVariant, number> = {
  small: 7.4,
  body: 8.6,
  heading: 10.4,
  title: 13.5,
};

const FALLBACK_LINE_H: Record<FontVariant, number> = {
  small: 15,
  body: 17,
  heading: 21,
  title: 27,
};

/**
 * Returns exact pixel `{ w, h }` for `text` using `drawText.measure` (SDL3_ttf `TTF_GetStringSize`),
 * with a conservative fallback when a headless test passes a plain mock `DrawTextFn`.
 */
export function measureText(
  drawText: DrawTextFn,
  text: string,
  variant: FontVariant = "body",
): { readonly w: number; readonly h: number } {
  if (drawText.measure) {
    return drawText.measure(text, variant);
  }
  return {
    w: text ? Math.ceil(text.length * FALLBACK_CHAR_W[variant]) : 0,
    h: FALLBACK_LINE_H[variant],
  };
}

const MAX_FIT_CACHE = 2048;
const fitTextCaches = new WeakMap<DrawTextFn, Map<string, string>>();

/** Clears the memoized `fitTextToWidth` cache for a `DrawTextFn` (e.g. on UI scale or DPI change). */
export function clearFitTextCache(drawText: DrawTextFn): void {
  fitTextCaches.get(drawText)?.clear();
}

/**
 * Truncates `text` with `"…"` so its measured pixel width is `<= maxWidth`.
 * Memoized per `DrawTextFn` with a bounded LRU cache to avoid repeated binary-search FFI calls.
 */
export function fitTextToWidth(
  drawText: DrawTextFn,
  text: string,
  maxWidth: number,
  variant: FontVariant = "body",
): string {
  if (!text || maxWidth <= 0) return "";
  const wBucket = Math.floor(maxWidth);
  let cache = fitTextCaches.get(drawText);
  const key = `${variant}\0${wBucket}\0${text}`;
  if (cache) {
    const hit = cache.get(key);
    if (hit !== undefined) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
  } else {
    cache = new Map();
    fitTextCaches.set(drawText, cache);
  }

  let result: string;
  if (measureText(drawText, text, variant).w <= maxWidth) {
    result = text;
  } else {
    const ellipsis = "…";
    if (measureText(drawText, ellipsis, variant).w > maxWidth) {
      result = "";
    } else {
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        const cand = `${text.slice(0, mid).trimEnd()}${ellipsis}`;
        if (measureText(drawText, cand, variant).w <= maxWidth) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      result = lo > 0 ? `${text.slice(0, lo).trimEnd()}${ellipsis}` : ellipsis;
    }
  }

  if (cache.size >= MAX_FIT_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, result);
  return result;
}

/**
 * Word-wraps `text` into lines whose measured pixel width is `<= maxWidth`.
 */
export function wrapTextToWidth(
  drawText: DrawTextFn,
  text: string,
  maxWidth: number,
  variant: FontVariant = "body",
): string[] {
  if (!text.trim() || maxWidth <= 0) return [];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";

  for (const w of words) {
    if (!cur) {
      if (measureText(drawText, w, variant).w <= maxWidth) {
        cur = w;
      } else {
        lines.push(fitTextToWidth(drawText, w, maxWidth, variant));
      }
    } else {
      const next = `${cur} ${w}`;
      if (measureText(drawText, next, variant).w <= maxWidth) {
        cur = next;
      } else {
        lines.push(cur);
        if (measureText(drawText, w, variant).w <= maxWidth) {
          cur = w;
        } else {
          lines.push(fitTextToWidth(drawText, w, maxWidth, variant));
          cur = "";
        }
      }
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export interface ButtonStyle {
  readonly bg: Rgb;
  readonly border: Rgb;
  readonly text: Rgb;
}

/**
 * Unified "Imperial Slate & Gold" visual theme for Metis's native SDL3 client (Milestone 16).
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
  if (margin > 0) {
    const [br, bg, bb, ba] = UI_THEME.backdrop;
    sdl.setDrawColor(br, bg, bb, ba);
    sdl.fillRect(0, 0, viewportW, viewportH);
  }

  const modalW = Math.min(maxW, viewportW - margin);
  const modalH = Math.min(maxH, viewportH - margin);
  const mx = Math.floor((viewportW - modalW) / 2);
  const my = Math.floor((viewportH - modalH) / 2);

  // Subtle drop shadow (skipped for full-screen modals)
  if (margin > 0) {
    sdl.setDrawColor(2, 4, 8, 160);
    sdl.fillRect(mx + 4, my + 5, modalW, modalH);
  }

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
  drawText(title, mx + 18, my + 2, tr, tg, tb, "heading", {
    maxWidth: Math.max(120, modalW - 160),
    centerHeight: headerH - 2,
    shrinkToFit: true,
  });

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
  textOffsetX?: number,
  variant: FontVariant = "body",
): void {
  sdl.setDrawColor(style.bg[0], style.bg[1], style.bg[2], 255);
  sdl.fillRect(x, y, w, h);
  sdl.setDrawColor(style.border[0], style.border[1], style.border[2], 255);
  sdl.drawRect(x, y, w, h);

  const effectiveVariant: FontVariant = h <= 22 && variant === "body" ? "small" : variant;
  if (textOffsetX !== undefined) {
    const padX = Math.max(4, Math.min(textOffsetX, Math.floor(w / 4)));
    drawText(label, x + padX, y, style.text[0], style.text[1], style.text[2], effectiveVariant, {
      maxWidth: Math.max(8, w - padX - 4),
      centerHeight: h,
      shrinkToFit: true,
    });
  } else {
    drawText(label, x + 6, y, style.text[0], style.text[1], style.text[2], effectiveVariant, {
      maxWidth: Math.max(8, w - 12),
      align: "center",
      centerHeight: h,
      shrinkToFit: true,
    });
  }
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
  let maxTextW = 0;
  let lineH = 16;
  for (const l of lines) {
    const m = measureText(drawText, l.text, "small");
    if (m.w > maxTextW) maxTextW = m.w;
    if (m.h > lineH) lineH = m.h;
  }
  const rowStep = lineH + 3;
  const maxBoxW = Math.max(160, viewportW - 24);
  const w = Math.min(maxBoxW, Math.max(120, Math.ceil(maxTextW) + 20));
  const h = lines.length * rowStep + 12;
  const clampedX = Math.max(8, Math.min(viewportW - w - 8, Math.floor(x)));
  const clampedY = Math.max(44, Math.min(viewportH - h - 8, Math.floor(y)));

  sdl.setDrawColor(12, 16, 26, 238);
  sdl.fillRect(clampedX, clampedY, w, h);
  sdl.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2], 255);
  sdl.drawRect(clampedX, clampedY, w, h);

  let ly = clampedY + 6;
  for (const line of lines) {
    const c = line.color ?? UI_THEME.textPrimary;
    drawText(line.text, clampedX + 10, ly, c[0], c[1], c[2], "small", {
      maxWidth: w - 20,
    });
    ly += rowStep;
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
  const m = measureText(drawText, label, "small");
  const w = Math.max(24, Math.ceil(m.w) + 12);
  const h = Math.max(18, Math.ceil(m.h) + 3);
  sdl.setDrawColor(bg[0], bg[1], bg[2], 235);
  sdl.fillRect(x, y, w, h);
  sdl.setDrawColor(border[0], border[1], border[2], 255);
  sdl.drawRect(x, y, w, h);
  drawText(label, x + 4, y, textRgb[0], textRgb[1], textRgb[2], "small", {
    maxWidth: w - 8,
    align: "center",
    centerHeight: h,
  });
  return w;
}

export interface VeteranChevronStyle {
  readonly label: string;
  readonly count: 1 | 2 | 3;
  readonly fill: Rgb;
  readonly border: Rgb;
}

/**
 * Returns the rank label and metallic palette for a unit's `veteranLevel` (1..3), or null for level 0.
 */
export function getVeteranChevronStyle(veteranLevel: number): VeteranChevronStyle | null {
  const lvl = Math.floor(veteranLevel);
  if (lvl <= 0) return null;
  if (lvl === 1) {
    return { label: "Veteran", count: 1, fill: [222, 168, 86], border: [168, 122, 54] };
  }
  if (lvl === 2) {
    return { label: "Hardened", count: 2, fill: [220, 230, 245], border: [148, 166, 192] };
  }
  return { label: "Elite", count: 3, fill: [255, 222, 92], border: [214, 174, 62] };
}

/**
 * Draws crisp upward military veterancy chevrons (`^`, 1..3 stacked) inside a dark backing badge.
 * `x` is the left edge of the badge; `y` is the top edge. Returns `{ w, h }` of the drawn badge
 * (or `{ w: 0, h: 0 }` when `veteranLevel <= 0`).
 */
export function drawVeteranChevrons(
  sdl: Sdl3Context,
  x: number,
  y: number,
  veteranLevel: number,
  compact = false,
): { readonly w: number; readonly h: number } {
  const style = getVeteranChevronStyle(veteranLevel);
  if (!style) return { w: 0, h: 0 };

  const halfW = compact ? 3 : 4;
  const pitch = compact ? 3 : 4;
  const stroke = 2;
  const padX = 2;
  const padY = 2;
  const chevronH = halfW + stroke;
  const innerW = halfW * 2 + 1;
  const innerH = chevronH + (style.count - 1) * pitch;
  const w = innerW + padX * 2;
  const h = innerH + padY * 2;
  const bx = Math.floor(x);
  const by = Math.floor(y);

  // Dark backing shield + metallic rank border
  sdl.setDrawColor(12, 16, 24, 235);
  sdl.fillRect(bx, by, w, h);
  sdl.setDrawColor(style.border[0], style.border[1], style.border[2], 235);
  sdl.drawRect(bx, by, w, h);

  // Crisp upward chevrons stacked from top to bottom
  const cx = bx + padX + halfW;
  sdl.setDrawColor(style.fill[0], style.fill[1], style.fill[2], 255);
  for (let c = 0; c < style.count; c++) {
    const apexY = by + padY + c * pitch;
    sdl.fillRect(cx, apexY, 1, stroke);
    for (let dx = 1; dx <= halfW; dx++) {
      sdl.fillRect(cx - dx, apexY + dx, 1, stroke);
      sdl.fillRect(cx + dx, apexY + dx, 1, stroke);
    }
  }

  return { w, h };
}
