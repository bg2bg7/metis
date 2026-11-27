import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface SpriteRect {
  readonly tag: string;
  /** Relative sheet path without extension, e.g. "hexemplio/terrain". */
  readonly gfx: string;
  /** Full path to the PNG file on disk. */
  readonly pngPath: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Pure TypeScript parser for Freeciv 3.2 `.spec` sprite sheet descriptors.
 * Supports multiple `[grid_*]` sections, multi-tag rows, and `;` comments.
 */
export function parseSpecContent(content: string, assetsRoot: string): Map<string, SpriteRect> {
  const sprites = new Map<string, SpriteRect>();
  let gfx = "";
  let inGrid = false;
  let inTiles = false;

  let xTopLeft = 0;
  let yTopLeft = 0;
  let dx = 0;
  let dy = 0;
  let pixelBorder = 0;

  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    // Strip `;` comments outside quoted strings
    let line = "";
    let inQuotes = false;
    for (let i = 0; i < rawLine.length; i++) {
      const ch = rawLine[i]!;
      if (ch === '"') inQuotes = !inQuotes;
      if (ch === ";" && !inQuotes) break;
      line += ch;
    }
    line = line.trim();
    if (!line) continue;

    if (line.startsWith("[") && line.endsWith("]")) {
      const section = line.slice(1, -1).trim();
      inGrid = section.startsWith("grid_");
      inTiles = false;
      if (inGrid) {
        xTopLeft = 0;
        yTopLeft = 0;
        dx = 0;
        dy = 0;
        pixelBorder = 0;
      }
      continue;
    }

    if (!inTiles) {
      const eqIdx = line.indexOf("=");
      if (eqIdx !== -1) {
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();
        if (key === "gfx") {
          const m = val.match(/"([^"]+)"/);
          if (m?.[1]) gfx = m[1];
        } else if (inGrid) {
          if (key === "x_top_left") xTopLeft = Number(val);
          else if (key === "y_top_left") yTopLeft = Number(val);
          else if (key === "dx") dx = Number(val);
          else if (key === "dy") dy = Number(val);
          else if (key === "pixel_border") pixelBorder = Number(val);
          else if (key === "tiles" && val.includes("{")) {
            inTiles = true;
          }
        }
      }
      continue;
    }

    // Inside tiles = { ... }
    if (line === "}" || line.startsWith("}")) {
      inTiles = false;
      continue;
    }

    // Parse row, col, "tag1", "tag2", ...
    const numMatch = line.match(/^(\d+)\s*,\s*(\d+)\s*,(.*)$/);
    if (!numMatch) continue;
    const row = Number(numMatch[1]);
    const col = Number(numMatch[2]);
    const rest = numMatch[3]!;

    const tags: string[] = [];
    const tagRe = /"([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(rest)) !== null) {
      if (m[1]) tags.push(m[1]);
    }

    if (tags.length === 0 || !gfx || dx <= 0 || dy <= 0) continue;

    const x = xTopLeft + col * (dx + pixelBorder);
    const y = yTopLeft + row * (dy + pixelBorder);
    const pngPath = join(assetsRoot, `${gfx}.png`);

    for (const tag of tags) {
      if (!sprites.has(tag)) {
        sprites.set(tag, { tag, gfx, pngPath, x, y, w: dx, h: dy });
      }
    }
  }

  return sprites;
}

export const HEXEMPLIO_SPEC_FILES: readonly string[] = [
  "hexemplio/terrain.spec",
  "hexemplio/water1.spec",
  "hexemplio/forests.spec",
  "hexemplio/hills.spec",
  "hexemplio/mountains.spec",
  "hexemplio/rivers.spec",
  "hexemplio/roads.spec",
  "hexemplio/roads-rails.spec",
  "hexemplio/roads-maglevs.spec",
  "hexemplio/bases.spec",
  "hexemplio/tiles.spec",
  "hexemplio/cities.spec",
  "hexemplio/select.spec",
  "hexemplio/grid.spec",
  "hexemplio/embellishments.spec",
  "amplio2/units.spec",
  "amplio2/animals.spec",
  "amplio2/extra_units.spec",
];

export function loadHexemplioSpecs(assetsRoot: string): Map<string, SpriteRect> {
  const all = new Map<string, SpriteRect>();
  for (const rel of HEXEMPLIO_SPEC_FILES) {
    const content = readFileSync(join(assetsRoot, rel), "utf8");
    const parsed = parseSpecContent(content, assetsRoot);
    for (const [tag, rect] of parsed) {
      if (!all.has(tag)) {
        all.set(tag, rect);
      }
    }
  }
  return all;
}
