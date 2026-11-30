import {
  ALL_TECH_IDS,
  getDirectTechPrereqs,
  getTechDepth,
  TECHS,
  type TechId,
} from "@metis/shared";

export const TECH_NODE_W = 148;
export const TECH_NODE_H = 42;
export const TECH_COL_GAP = 18;
export const TECH_ROW_GAP = 42;
export const TECH_PAD_X = 24;
export const TECH_PAD_Y = 20;

export interface TechLayoutNode {
  readonly id: TechId;
  readonly depth: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface TechLayoutEdge {
  readonly from: TechId;
  readonly to: TechId;
}

export interface TechTreeLayout {
  readonly nodes: readonly TechLayoutNode[];
  readonly nodeMap: ReadonlyMap<TechId, TechLayoutNode>;
  readonly edges: readonly TechLayoutEdge[];
  readonly maxDepth: number;
  readonly contentW: number;
  readonly contentH: number;
}

/**
 * Pure left-to-right layered DAG layout for all 87 civ2civ3 technologies.
 * Columns correspond to topological depth (root Ancient techs in column 0, Future techs at the right).
 * Nodes within each column are sorted by barycenter of their parent Y positions to reduce crossings.
 */
export function buildTechTreeLayout(): TechTreeLayout {
  const byDepth = new Map<number, TechId[]>();
  let maxDepth = 0;

  for (const id of ALL_TECH_IDS) {
    const d = getTechDepth(id);
    if (d > maxDepth) maxDepth = d;
    const list = byDepth.get(d);
    if (list) list.push(id);
    else byDepth.set(d, [id]);
  }

  // Determine tallest column so shorter columns can be vertically centered
  let maxColCount = 1;
  for (const list of byDepth.values()) {
    if (list.length > maxColCount) maxColCount = list.length;
  }
  const contentH = TECH_PAD_Y * 2 + maxColCount * TECH_NODE_H + (maxColCount - 1) * TECH_ROW_GAP;

  const nodes: TechLayoutNode[] = [];
  const nodeMap = new Map<TechId, TechLayoutNode>();

  for (let d = 0; d <= maxDepth; d++) {
    const col = byDepth.get(d) ?? [];
    if (d === 0) {
      col.sort((a, b) => TECHS[a].name.localeCompare(TECHS[b].name));
    } else {
      // Barycenter sort by average parent Y coordinate
      col.sort((a, b) => {
        const avgY = (id: TechId): number => {
          const prereqs = getDirectTechPrereqs(id);
          if (prereqs.length === 0) return contentH * 0.5;
          let sum = 0;
          for (const p of prereqs) {
            const pn = nodeMap.get(p);
            sum += pn ? pn.y + pn.h * 0.5 : contentH * 0.5;
          }
          return sum / prereqs.length;
        };
        return avgY(a) - avgY(b) || TECHS[a].name.localeCompare(TECHS[b].name);
      });
    }

    const colH = col.length * TECH_NODE_H + Math.max(0, col.length - 1) * TECH_ROW_GAP;
    const startY = Math.floor((contentH - colH) * 0.5);
    const x = TECH_PAD_X + d * (TECH_NODE_W + TECH_COL_GAP);

    for (let i = 0; i < col.length; i++) {
      const id = col[i]!;
      const node: TechLayoutNode = {
        id,
        depth: d,
        x,
        y: startY + i * (TECH_NODE_H + TECH_ROW_GAP),
        w: TECH_NODE_W,
        h: TECH_NODE_H,
      };
      nodes.push(node);
      nodeMap.set(id, node);
    }
  }

  const edges: TechLayoutEdge[] = [];
  for (const id of ALL_TECH_IDS) {
    for (const req of getDirectTechPrereqs(id)) {
      edges.push({ from: req, to: id });
    }
  }

  const contentW = TECH_PAD_X * 2 + (maxDepth + 1) * TECH_NODE_W + maxDepth * TECH_COL_GAP;
  return { nodes, nodeMap, edges, maxDepth, contentW, contentH };
}
