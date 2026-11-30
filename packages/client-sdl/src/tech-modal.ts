import type { PlayerView } from "@metis/engine";
import {
  BUILDINGS,
  canResearchTech,
  getDirectTechPrereqs,
  getMissingPrereqChain,
  getTechBulbCost,
  getTechDepth,
  getTechUnlocks,
  GOVERNMENTS,
  TECHS,
  UNIT_TYPES,
  type CivilopediaRef,
  type TechId,
} from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import type { ClientController } from "./client-state";
import type { Sdl3Context } from "./sdl3";
import { buildTechTreeLayout, type TechTreeLayout } from "./tech-layout";
import { UI_THEME } from "./ui-theme";

export type TechModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "clear_goal" }
  | { readonly kind: "tech"; readonly techId: TechId }
  | { readonly kind: "pedia"; readonly ref: CivilopediaRef };

export interface TechModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: TechModalHit;
}

export class TechModalRenderer {
  private readonly sdl: Sdl3Context;
  readonly layout: TechTreeLayout;
  hitBoxes: TechModalHitBox[] = [];

  scrollX = 0;
  scrollY = 0;
  hoveredTechId: TechId | null = null;
  private dagRect = { x: 0, y: 0, w: 600, h: 500 };

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
    this.layout = buildTechTreeLayout();
  }

  isInsideDag(x: number, y: number): boolean {
    return (
      x >= this.dagRect.x &&
      x <= this.dagRect.x + this.dagRect.w &&
      y >= this.dagRect.y &&
      y <= this.dagRect.y + this.dagRect.h
    );
  }

  scrollBy(dx: number, dy: number): void {
    const maxScrollX = Math.max(0, this.layout.contentW - this.dagRect.w);
    const maxScrollY = Math.max(0, this.layout.contentH - this.dagRect.h);
    this.scrollX = Math.max(0, Math.min(maxScrollX, this.scrollX + dx));
    this.scrollY = Math.max(0, Math.min(maxScrollY, this.scrollY + dy));
  }

  updateHover(x: number, y: number): void {
    if (!this.isInsideDag(x, y)) {
      this.hoveredTechId = null;
      return;
    }
    const hit = this.hitTest(x, y);
    this.hoveredTechId = hit?.kind === "tech" ? hit.techId : null;
  }

  hitTest(x: number, y: number): TechModalHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        return box.action;
      }
    }
    return null;
  }

  render(
    view: PlayerView,
    _controller: ClientController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    // Header
    const known = new Set<TechId>(view.self.knownTechs);
    const curTech = view.self.currentResearch;
    const goalTech = view.self.researchGoal;
    const goalChain = goalTech ? new Set<TechId>(getMissingPrereqChain(goalTech, known)) : new Set<TechId>();

    // Full-screen frame: the tech screen owns the whole viewport, no subwindow chrome
    const modalW = viewportW;
    const modalH = viewportH;
    const headerH = 46;
    const [pr, pg, pb, pa] = UI_THEME.panelBg;
    sdl.setDrawColor(pr, pg, pb, pa);
    sdl.fillRect(0, 0, modalW, modalH);
    const [hr, hg, hb, ha] = UI_THEME.headerBg;
    sdl.setDrawColor(hr, hg, hb, ha);
    sdl.fillRect(0, 0, modalW, headerH);
    const [gr, gg, gb] = UI_THEME.borderGold;
    sdl.setDrawColor(gr, gg, gb, 235);
    sdl.fillRect(0, 0, modalW, 2);
    const [or, og, ob] = UI_THEME.borderOuter;
    sdl.setDrawColor(or, og, ob, 255);
    sdl.drawRect(0, 0, modalW, modalH);
    const [dr, dg, db] = UI_THEME.divider;
    sdl.setDrawColor(dr, dg, db, 255);
    sdl.drawLine(0, headerH, modalW, headerH);
    const [tr, tg, tb] = UI_THEME.titleGold;
    drawText(
      `Technology Tree  (${known.size}/${this.layout.nodes.length} known  |  Science: +${view.self.sciencePerTurn}/turn)`,
      18,
      2,
      tr,
      tg,
      tb,
      "heading",
      { maxWidth: Math.max(120, modalW - 160), centerHeight: headerH - 2, shrinkToFit: true },
    );

    // Close button
    const closeW = 104;
    const closeX = modalW - closeW - 14;
    const closeY = 10;
    sdl.setDrawColor(110, 42, 46, 255);
    sdl.fillRect(closeX, closeY, closeW, 28);
    sdl.setDrawColor(220, 120, 125, 255);
    sdl.drawRect(closeX, closeY, closeW, 28);
    drawText("Close [Esc]", closeX + 10, closeY + 5, 255, 235, 235);
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    const bodyY = headerH + 4;
    const bodyH = modalH - bodyY - 10;
    const inspectorW = Math.min(420, Math.max(300, Math.floor(modalW * 0.28)));
    const dagW = modalW - inspectorW - 32;
    const dagX = 12;
    const inspX = dagX + dagW + 10;

    this.dagRect = { x: dagX, y: bodyY, w: dagW, h: bodyH };
    // Clamp scroll to current viewport size
    this.scrollBy(0, 0);

    // Left pane: left-to-right scrollable DAG
    this.renderDagPane(view, known, curTech, goalTech, goalChain, drawText);

    // Right pane: Hovered tech inspector (falls back to currently researched tech)
    const inspectedId = this.hoveredTechId ?? curTech;
    this.renderInspectorPane(
      view,
      inspectedId,
      this.hoveredTechId !== null,
      known,
      goalTech,
      goalChain,
      inspX,
      bodyY,
      inspectorW,
      bodyH,
      drawText,
    );
  }

  private renderDagPane(
    view: PlayerView,
    known: ReadonlySet<TechId>,
    curTech: TechId | null,
    goalTech: TechId | null,
    goalChain: ReadonlySet<TechId>,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    const { x: dx, y: dy, w: dw, h: dh } = this.dagRect;

    sdl.setDrawColor(12, 16, 24, 255);
    sdl.fillRect(dx, dy, dw, dh);
    sdl.setDrawColor(55, 70, 95, 255);
    sdl.drawRect(dx, dy, dw, dh);

    sdl.setClipRect(dx + 1, dy + 1, dw - 2, dh - 2);

    // Draw dependency edges first (left-to-right: parent right-center -> child left-center)
    for (const edge of this.layout.edges) {
      const fromNode = this.layout.nodeMap.get(edge.from);
      const toNode = this.layout.nodeMap.get(edge.to);
      if (!fromNode || !toNode) continue;

      const x1 = dx + fromNode.x + fromNode.w - this.scrollX;
      const y1 = dy + fromNode.y + fromNode.h * 0.5 - this.scrollY;
      const x2 = dx + toNode.x - this.scrollX;
      const y2 = dy + toNode.y + toNode.h * 0.5 - this.scrollY;

      // Skip edges completely outside viewport horizontally
      if (Math.max(x1, x2) < dx - 20 || Math.min(x1, x2) > dx + dw + 20) continue;

      const isHoverEdge = this.hoveredTechId === edge.from || this.hoveredTechId === edge.to;
      const isGoalEdge = goalChain.has(edge.to) && (goalChain.has(edge.from) || known.has(edge.from));

      if (isHoverEdge) {
        sdl.setDrawColor(130, 225, 255, 235);
      } else if (isGoalEdge) {
        sdl.setDrawColor(245, 195, 75, 220);
      } else if (known.has(edge.from) && known.has(edge.to)) {
        sdl.setDrawColor(70, 140, 95, 175);
      } else {
        sdl.setDrawColor(62, 76, 102, 140);
      }
      sdl.drawLine(x1, y1, x2, y2);
    }

    // Draw tech nodes
    for (const node of this.layout.nodes) {
      const nx = Math.floor(dx + node.x - this.scrollX);
      const ny = Math.floor(dy + node.y - this.scrollY);
      if (ny + node.h < dy || ny > dy + dh || nx + node.w < dx || nx > dx + dw) continue;

      const isKnown = known.has(node.id);
      const isActive = curTech === node.id;
      const isAvailable = canResearchTech(node.id, known);
      const isGoal = goalTech === node.id;
      const isOnGoalPath = goalChain.has(node.id);
      const isHovered = this.hoveredTechId === node.id;

      // Fill color by state
      if (isKnown) {
        sdl.setDrawColor(32, 74, 52, 255);
      } else if (isActive) {
        sdl.setDrawColor(30, 82, 128, 255);
      } else if (isAvailable) {
        sdl.setDrawColor(36, 54, 82, 255);
      } else if (isOnGoalPath) {
        sdl.setDrawColor(76, 60, 26, 255);
      } else {
        sdl.setDrawColor(24, 30, 42, 255);
      }
      sdl.fillRect(nx, ny, node.w, node.h);

      // Active research progress bar along bottom edge
      if (isActive) {
        const cost = getTechBulbCost(node.id, known.size);
        const frac = Math.max(0, Math.min(1, view.self.researchBulbs / Math.max(1, cost)));
        sdl.setDrawColor(100, 215, 255, 255);
        sdl.fillRect(nx + 2, ny + node.h - 5, Math.floor((node.w - 4) * frac), 3);
      }

      // Border color
      if (isHovered) {
        sdl.setDrawColor(255, 255, 255, 255);
      } else if (isGoal) {
        sdl.setDrawColor(255, 215, 70, 255);
      } else if (isActive) {
        sdl.setDrawColor(120, 225, 255, 255);
      } else if (isOnGoalPath) {
        sdl.setDrawColor(235, 180, 65, 255);
      } else if (isAvailable) {
        sdl.setDrawColor(115, 165, 230, 255);
      } else if (isKnown) {
        sdl.setDrawColor(85, 175, 120, 255);
      } else {
        sdl.setDrawColor(62, 74, 96, 255);
      }
      sdl.drawRect(nx, ny, node.w, node.h);

      // Fit tech name cleanly inside card using exact pixel width
      const rawName = TECHS[node.id].name;
      drawText(
        rawName,
        nx + 6,
        ny + 5,
        isKnown ? 195 : isActive || isAvailable || isHovered ? 245 : isOnGoalPath ? 255 : 165,
        isKnown ? 240 : isActive || isAvailable || isHovered ? 248 : isOnGoalPath ? 225 : 175,
        isKnown ? 205 : isActive || isAvailable || isHovered ? 255 : isOnGoalPath ? 155 : 195,
        "small",
        { maxWidth: Math.max(24, node.w - 12) },
      );

      const sub = isKnown
        ? "Researched"
        : isActive
          ? "Researching"
          : isGoal
            ? "Goal"
            : isAvailable
              ? `${getTechBulbCost(node.id, known.size)}b`
              : `Tier ${node.depth + 1}`;
      drawText(sub, nx + 6, ny + 22, 160, 180, 205, "small", { maxWidth: Math.max(24, node.w - 12) });

      // Register clipped hitbox
      const hx = Math.max(dx, nx);
      const hy = Math.max(dy, ny);
      const hw = Math.min(dx + dw, nx + node.w) - hx;
      const hh = Math.min(dy + dh, ny + node.h) - hy;
      if (hw > 0 && hh > 0) {
        this.hitBoxes.push({ x: hx, y: hy, w: hw, h: hh, action: { kind: "tech", techId: node.id } });
      }
    }

    sdl.clearClipRect();

    // Horizontal scrollbar indicator along bottom edge of DAG pane
    if (this.layout.contentW > dw) {
      const trackW = dw - 12;
      const thumbW = Math.max(28, Math.floor((dw / this.layout.contentW) * trackW));
      const maxScrollX = this.layout.contentW - dw;
      const thumbX = dx + 6 + Math.floor((this.scrollX / Math.max(1, maxScrollX)) * (trackW - thumbW));
      sdl.setDrawColor(40, 50, 70, 180);
      sdl.fillRect(dx + 6, dy + dh - 10, trackW, 6);
      sdl.setDrawColor(125, 160, 215, 220);
      sdl.fillRect(thumbX, dy + dh - 10, thumbW, 6);
    }

    // Vertical scrollbar indicator on right edge of DAG pane
    if (this.layout.contentH > dh) {
      const trackH = dh - 12;
      const thumbH = Math.max(28, Math.floor((dh / this.layout.contentH) * trackH));
      const maxScrollY = this.layout.contentH - dh;
      const thumbY = dy + 6 + Math.floor((this.scrollY / Math.max(1, maxScrollY)) * (trackH - thumbH));
      sdl.setDrawColor(40, 50, 70, 180);
      sdl.fillRect(dx + dw - 10, dy + 6, 6, trackH);
      sdl.setDrawColor(125, 160, 215, 220);
      sdl.fillRect(dx + dw - 10, thumbY, 6, thumbH);
    }
  }

  private renderInspectorPane(
    view: PlayerView,
    techId: TechId | null,
    isHovered: boolean,
    known: ReadonlySet<TechId>,
    goalTech: TechId | null,
    goalChain: ReadonlySet<TechId>,
    px: number,
    py: number,
    pw: number,
    ph: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(16, 21, 32, 255);
    sdl.fillRect(px, py, pw, ph);
    sdl.setDrawColor(65, 85, 118, 255);
    sdl.drawRect(px, py, pw, ph);

    let y = py + 12;
    drawText(
      isHovered ? "INSPECTING TECHNOLOGY" : "CURRENT RESEARCH",
      px + 14,
      y,
      isHovered ? 130 : 255,
      isHovered ? 225 : 215,
      isHovered ? 255 : 120,
    );
    y += 24;

    if (!techId) {
      drawText("No active research selected.", px + 14, y, 185, 195, 215);
      y += 24;
      drawText("Click any available tech to research,", px + 14, y, 155, 175, 200);
      y += 20;
      drawText("or any future tech to set a goal.", px + 14, y, 155, 175, 200);
    } else {
      const def = TECHS[techId];
      const isKnown = known.has(techId);
      const isActive = view.self.currentResearch === techId;
      const isAvail = canResearchTech(techId, known);
      const cost = getTechBulbCost(techId, known.size);
      const depth = getTechDepth(techId);

      const innerW = pw - 28;
      drawText(def.name, px + 14, y, 250, 250, 255, "heading", { maxWidth: innerW, shrinkToFit: true });
      y += 24;

      const status = isKnown
        ? "Researched"
        : isActive
          ? "Currently Researching"
          : goalTech === techId
            ? "Active Research Goal"
            : isAvail
              ? "Available to Research"
              : goalChain.has(techId)
                ? "On Goal Path"
                : "Locked";
      // [?] Civilopedia button for inspected tech
      const tpW = 68;
      const tpX = px + pw - tpW - 12;
      drawText(`Status: ${status}  (Tier ${depth + 1})`, px + 14, y, 185, 215, 245, "small", {
        maxWidth: Math.max(60, tpX - (px + 18)),
        centerHeight: 18,
      });
      sdl.setDrawColor(40, 58, 88, 255);
      sdl.fillRect(tpX, y - 3, tpW, 22);
      sdl.setDrawColor(115, 165, 230, 255);
      sdl.drawRect(tpX, y - 3, tpW, 22);
      drawText("Info [?]", tpX + 4, y - 3, 215, 238, 255, "small", {
        maxWidth: tpW - 8,
        align: "center",
        centerHeight: 22,
      });
      this.hitBoxes.push({
        x: tpX,
        y: y - 3,
        w: tpW,
        h: 22,
        action: { kind: "pedia", ref: { category: "techs", id: techId } },
      });
      y += 24;

      if (!isKnown) {
        const bulbs = isActive ? view.self.researchBulbs : 0;
        const remaining = Math.max(0, cost - bulbs);
        const turns = view.self.sciencePerTurn > 0 ? `${Math.ceil(remaining / view.self.sciencePerTurn)} turns` : "-- turns";
        drawText(`Cost: ${bulbs}/${cost} bulbs  (${turns})`, px + 14, y, 220, 230, 245, "small", { maxWidth: innerW });
        y += 20;

        // Progress bar
        sdl.setDrawColor(30, 38, 55, 255);
        sdl.fillRect(px + 14, y, pw - 28, 10);
        if (isActive) {
          const frac = Math.max(0, Math.min(1, bulbs / Math.max(1, cost)));
          sdl.setDrawColor(95, 210, 255, 255);
          sdl.fillRect(px + 14, y, Math.floor((pw - 28) * frac), 10);
        }
        sdl.setDrawColor(85, 110, 150, 255);
        sdl.drawRect(px + 14, y, pw - 28, 10);
        y += 22;
      }

      // Prerequisites
      sdl.setDrawColor(50, 64, 90, 255);
      sdl.drawLine(px + 12, y, px + pw - 12, y);
      y += 10;
      drawText("Prerequisites:", px + 14, y, 235, 220, 165, "body", { maxWidth: innerW });
      y += 22;

      const prereqs = getDirectTechPrereqs(techId);
      if (prereqs.length === 0) {
        drawText("  None (Root technology)", px + 14, y, 160, 185, 170, "small", { maxWidth: innerW });
        y += 20;
      } else {
        for (const req of prereqs) {
          const has = known.has(req);
          drawText(
            `  [${has ? "OK" : ".."}] ${TECHS[req].name}`,
            px + 14,
            y,
            has ? 135 : 225,
            has ? 225 : 175,
            has ? 155 : 165,
            "small",
            { maxWidth: innerW },
          );
          y += 20;
        }
      }

      // Unlocks
      y += 8;
      sdl.setDrawColor(50, 64, 90, 255);
      sdl.drawLine(px + 12, y, px + pw - 12, y);
      y += 10;
      drawText("Unlocks:", px + 14, y, 235, 220, 165, "body", { maxWidth: innerW });
      y += 22;

      const unlocks = getTechUnlocks(techId);
      let shownUnlock = false;
      const maxUnlockY = py + ph - 126;
      for (const uId of unlocks.units) {
        if (y + 18 > maxUnlockY) break;
        const u = UNIT_TYPES[uId];
        drawText(`  Unit: ${u.name} (${u.attack}/${u.defense}/${u.moveRate})`, px + 14, y, 200, 225, 255, "small", {
          maxWidth: innerW,
        });
        y += 19;
        shownUnlock = true;
      }
      for (const bId of unlocks.buildings) {
        if (y + 18 > maxUnlockY) break;
        const b = BUILDINGS[bId];
        drawText(`  Building: ${b.name} (${b.buildCost}s)`, px + 14, y, 240, 225, 180, "small", { maxWidth: innerW });
        y += 19;
        shownUnlock = true;
      }
      for (const gId of unlocks.governments) {
        if (y + 18 > maxUnlockY) break;
        const g = GOVERNMENTS[gId];
        drawText(`  Government: ${g.name}`, px + 14, y, 205, 245, 200, "small", { maxWidth: innerW });
        y += 19;
        shownUnlock = true;
      }
      if (!shownUnlock) {
        drawText("  Advances prerequisite tree", px + 14, y, 150, 165, 185, "small", { maxWidth: innerW });
        y += 19;
      }

      // Interaction hint
      y += 8;
      if (!isKnown && y + 18 <= py + ph - 98) {
        const chainLen = getMissingPrereqChain(techId, known).length;
        const hint = isAvail
          ? "Click node to research immediately"
          : `Click node to set Goal (${chainLen} techs)`;
        drawText(hint, px + 14, y, 145, 210, 245, "small", { maxWidth: innerW });
      }
    }

    // Bottom section: Active Goal + Clear Goal button + Scroll hint
    const goalY = py + ph - 94;
    sdl.setDrawColor(50, 64, 90, 255);
    sdl.drawLine(px + 12, goalY, px + pw - 12, goalY);

    if (goalTech) {
      const stepsLeft = getMissingPrereqChain(goalTech, known).length;
      drawText(`Goal: ${TECHS[goalTech].name} (${stepsLeft} left)`, px + 14, goalY + 10, 255, 215, 95, "small", {
        maxWidth: pw - 28,
      });
      const clrX = px + 14;
      const clrY = goalY + 34;
      const clrW = 112;
      sdl.setDrawColor(85, 42, 48, 255);
      sdl.fillRect(clrX, clrY, clrW, 24);
      sdl.setDrawColor(210, 120, 125, 255);
      sdl.drawRect(clrX, clrY, clrW, 24);
      drawText("Clear Goal", clrX + 6, clrY, 255, 230, 230, "small", {
        maxWidth: clrW - 12,
        align: "center",
        centerHeight: 24,
      });
      this.hitBoxes.push({ x: clrX, y: clrY, w: clrW, h: 24, action: { kind: "clear_goal" } });
    } else {
      drawText("Goal: None", px + 14, goalY + 12, 155, 168, 190, "small", { maxWidth: pw - 28 });
    }

    drawText("Wheel/Drag: Pan  |  [T]/[Esc]: Close", px + 14, py + ph - 24, 145, 165, 190, "small", {
      maxWidth: pw - 28,
    });
  }
}
