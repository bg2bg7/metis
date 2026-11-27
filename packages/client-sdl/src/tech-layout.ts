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
 * Pure top-to-bottom layered DAG layout for all 87 civ2civ3 technologies.
 * Rows correspond to topological depth (root Ancient techs at row 0, Future techs at bottom).
 * Nodes within each row are sorted by barycenter of their parent X positions to reduce crossings.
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

  // Determine widest row so shorter rows can be horizontally centered
  let maxRowCount = 1;
  for (const list of byDepth.values()) {
    if (list.length > maxRowCount) maxRowCount = list.length;
  }
  const contentW = TECH_PAD_X * 2 + maxRowCount * TECH_NODE_W + (maxRowCount - 1) * TECH_COL_GAP;

  const nodes: TechLayoutNode[] = [];
  const nodeMap = new Map<TechId, TechLayoutNode>();

  for (let d = 0; d <= maxDepth; d++) {
    const row = byDepth.get(d) ?? [];
    if (d === 0) {
      row.sort((a, b) => TECHS[a].name.localeCompare(TECHS[b].name));
    } else {
      // Barycenter sort by average parent X coordinate
      row.sort((a, b) => {
        const avgX = (id: TechId): number => {
          const prereqs = getDirectTechPrereqs(id);
          if (prereqs.length === 0) return contentW * 0.5;
          let sum = 0;
          for (const p of prereqs) {
            const pn = nodeMap.get(p);
            sum += pn ? pn.x + pn.w * 0.5 : contentW * 0.5;
          }
          return sum / prereqs.length;
        };
        return avgX(a) - avgX(b) || TECHS[a].name.localeCompare(TECHS[b].name);
      });
    }

    const rowW = row.length * TECH_NODE_W + Math.max(0, row.length - 1) * TECH_COL_GAP;
    const startX = Math.floor((contentW - rowW) * 0.5);
    const y = TECH_PAD_Y + d * (TECH_NODE_H + TECH_ROW_GAP);

    for (let i = 0; i < row.length; i++) {
      const id = row[i]!;
      const node: TechLayoutNode = {
        id,
        depth: d,
        x: startX + i * (TECH_NODE_W + TECH_COL_GAP),
        y,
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

  const contentH = TECH_PAD_Y * 2 + (maxDepth + 1) * TECH_NODE_H + maxDepth * TECH_ROW_GAP;
  return { nodes, nodeMap, edges, maxDepth, contentW, contentH };
}
