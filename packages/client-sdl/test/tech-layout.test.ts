import { describe, expect, it } from "bun:test";
import { buildTechTreeLayout } from "@metis/client-sdl";
import { ALL_TECH_IDS } from "@metis/shared";

describe("left-to-right Tech Tree DAG layout", () => {
  it("places all 87 techs with parents strictly left of children and zero overlapping cards", () => {
    const layout = buildTechTreeLayout();
    expect(layout.nodes).toHaveLength(ALL_TECH_IDS.length);

    // Every edge flows strictly left-to-right
    for (const edge of layout.edges) {
      const from = layout.nodeMap.get(edge.from)!;
      const to = layout.nodeMap.get(edge.to)!;
      expect(from.x + from.w).toBeLessThan(to.x);
    }

    // No two nodes overlap
    for (let i = 0; i < layout.nodes.length; i++) {
      const a = layout.nodes[i]!;
      for (let j = i + 1; j < layout.nodes.length; j++) {
        const b = layout.nodes[j]!;
        const overlapX = a.x < b.x + b.w && a.x + a.w > b.x;
        const overlapY = a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlapX && overlapY).toBe(false);
      }
    }
  });
});
