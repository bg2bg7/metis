import type { PlayerView } from "@metis/engine";
import { type CivilopediaRef, GOVERNMENT_ORDER, GOVERNMENTS, type GovernmentId, TECHS } from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import { FocusNavState } from "./focus-nav";
import type { Sdl3Context } from "./sdl3";
import { drawModalFrame } from "./ui-theme";

export type GovModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "rate_delta"; readonly rate: "tax" | "luxury" | "science"; readonly delta: number }
  | { readonly kind: "revolution"; readonly government: Exclude<GovernmentId, "anarchy"> }
  | { readonly kind: "pedia"; readonly ref: CivilopediaRef };

export interface GovModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: GovModalHit;
}

export class GovModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: GovModalHitBox[] = [];
  readonly focus = new FocusNavState();
  private rowRects: Array<{ x: number; y: number; w: number; h: number; govId: GovernmentId }> = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTestRow(x: number, y: number): GovernmentId | null {
    for (const r of this.rowRects) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return r.govId;
      }
    }
    return null;
  }

  hitTest(x: number, y: number): GovModalHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        return box.action;
      }
    }
    return null;
  }

  render(view: PlayerView, viewportW: number, viewportH: number, drawText: DrawTextFn): void {
    this.hitBoxes = [];
    this.rowRects = [];
    const sdl = this.sdl;
    const self = view.self;
    const curGov = GOVERNMENTS[self.government];
    const known = new Set(self.knownTechs);

    const govTitle =
      self.government === "anarchy"
        ? `Government: Anarchy (${self.anarchyTurnsLeft}t -> ${self.targetGovernment ? GOVERNMENTS[self.targetGovernment].name : "Choose"})`
        : `Government: ${curGov.name}  (Max Rate: ${curGov.maxRatePct}%)`;
    const { mx, my, modalW, modalH } = drawModalFrame(sdl, viewportW, viewportH, 1160, 780, govTitle, drawText, 40);

    // Close button
    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 10;
    sdl.setDrawColor(110, 42, 46, 255);
    sdl.fillRect(closeX, closeY, closeW, 28);
    sdl.setDrawColor(220, 120, 125, 255);
    sdl.drawRect(closeX, closeY, closeW, 28);
    drawText("Close [Esc]", closeX + 6, closeY, 255, 235, 235, "small", {
      maxWidth: closeW - 12,
      align: "center",
      centerHeight: 28,
    });
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 28, action: { kind: "close" } });

    // Top-left: Tax / Luxury / Science rates
    const leftX = mx + 18;
    const leftW = Math.floor(modalW * 0.48) - 24;
    let y = my + 58;
    drawText("TAX / LUXURY / SCIENCE RATES", leftX, y, 255, 220, 120);
    y += 24;

    const rates: Array<{
      key: "tax" | "luxury" | "science";
      label: string;
      value: number;
      color: [number, number, number];
    }> = [
      { key: "tax", label: "Tax (Gold)", value: self.taxRate, color: [245, 210, 90] },
      { key: "luxury", label: "Luxury", value: self.luxuryRate, color: [235, 130, 200] },
      { key: "science", label: "Science", value: self.scienceRate, color: [110, 195, 255] },
    ];

    if (self.government === "anarchy") {
      drawText("Rates locked during Anarchy (100% Lux, 50% lost)", leftX, y + 6, 235, 160, 120);
      y += 96;
    } else {
      for (const r of rates) {
        drawText(`${r.label}: ${r.value}%`, leftX, y + 4, r.color[0], r.color[1], r.color[2]);

        // Bar
        const barX = leftX + 140;
        const barW = Math.max(80, leftW - 220);
        sdl.setDrawColor(14, 18, 28, 255);
        sdl.fillRect(barX, y + 6, barW, 14);
        sdl.setDrawColor(r.color[0], r.color[1], r.color[2], 220);
        sdl.fillRect(barX, y + 6, Math.floor((barW * r.value) / 100), 14);
        sdl.setDrawColor(80, 95, 125, 255);
        sdl.drawRect(barX, y + 6, barW, 14);

        // [-] button
        const minusX = leftX + leftW - 68;
        sdl.setDrawColor(50, 58, 76, 255);
        sdl.fillRect(minusX, y + 2, 28, 22);
        sdl.setDrawColor(130, 150, 185, 255);
        sdl.drawRect(minusX, y + 2, 28, 22);
        drawText("-", minusX + 10, y + 2, 240, 245, 255);
        this.hitBoxes.push({
          x: minusX,
          y: y + 2,
          w: 28,
          h: 22,
          action: { kind: "rate_delta", rate: r.key, delta: -10 },
        });

        // [+] button
        const plusX = leftX + leftW - 34;
        sdl.setDrawColor(50, 58, 76, 255);
        sdl.fillRect(plusX, y + 2, 28, 22);
        sdl.setDrawColor(130, 150, 185, 255);
        sdl.drawRect(plusX, y + 2, 28, 22);
        drawText("+", plusX + 9, y + 2, 240, 245, 255);
        this.hitBoxes.push({
          x: plusX,
          y: y + 2,
          w: 28,
          h: 22,
          action: { kind: "rate_delta", rate: r.key, delta: 10 },
        });

        y += 30;
      }
    }

    // Top-right: Empire Economy Summary
    const rightX = mx + Math.floor(modalW * 0.5);
    let ry = my + 58;
    drawText("EMPIRE ECONOMY SUMMARY", rightX, ry, 255, 220, 120);
    ry += 24;
    const netSign = self.netGoldPerTurn >= 0 ? "+" : "";
    drawText(
      `Treasury: ${self.gold}g   (${netSign}${self.netGoldPerTurn}g/turn)`,
      rightX,
      ry,
      self.netGoldPerTurn >= 0 ? 150 : 250,
      self.netGoldPerTurn >= 0 ? 235 : 115,
      130,
    );
    ry += 22;
    drawText(
      `Gross Gold: +${self.grossGoldPerTurn}g   Bldg Upkeep: -${self.totalBuildingUpkeep}g   Unit Gold: -${self.totalUnitGoldUpkeep}g`,
      rightX,
      ry,
      200,
      215,
      235,
    );
    ry += 22;
    drawText(
      `Science: +${self.sciencePerTurn} bulbs/turn   Empire Culture: ${self.culture}`,
      rightX,
      ry,
      175,
      215,
      250,
    );
    ry += 22;
    const ownCities = view.cities.filter((c) => c.ownerId === self.id);
    const disorderCount = ownCities.filter((c) => c.ownDetails?.inDisorder).length;
    const celebCount = ownCities.filter((c) => c.ownDetails?.celebrating).length;
    drawText(
      `Cities: ${ownCities.length}  (Celebrating: ${celebCount}, Disorder: ${disorderCount})`,
      rightX,
      ry,
      disorderCount > 0 ? 255 : 195,
      disorderCount > 0 ? 120 : 220,
      disorderCount > 0 ? 120 : 205,
    );

    // Bottom section: All 9 Governments table
    const hasStatueOfLiberty = view.builtWonders.some((w) => w.id === "statue_of_liberty" && w.ownerId === self.id);
    const revPreview = hasStatueOfLiberty
      ? "Statue of Liberty: 0 turns of Anarchy (instant switch!)"
      : "Revolution preview: 1-3 turns of Anarchy";
    const listY = my + 184;
    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, listY - 8, mx + modalW - 14, listY - 8);
    drawText(`GOVERNMENTS (${revPreview})`, mx + 18, listY, 255, 220, 120);

    let rowY = listY + 26;
    const rowH = 36;
    for (const govId of GOVERNMENT_ORDER) {
      if (govId === "anarchy") continue;
      if (rowY + rowH > my + modalH - 12) break;

      const g = GOVERNMENTS[govId];
      const isCurrent = self.government === govId;
      const isTarget = self.targetGovernment === govId;
      const unlocked = !g.techReq || known.has(g.techReq);

      sdl.setDrawColor(isCurrent ? 34 : 26, isCurrent ? 58 : 34, isCurrent ? 84 : 48, 255);
      sdl.fillRect(mx + 18, rowY, modalW - 36, rowH - 4);
      sdl.setDrawColor(isCurrent ? 130 : 60, isCurrent ? 200 : 75, isCurrent ? 255 : 105, 255);
      sdl.drawRect(mx + 18, rowY, modalW - 36, rowH - 4);
      this.rowRects.push({ x: mx + 18, y: rowY, w: modalW - 36, h: rowH - 4, govId });

      // Compact [?] Civilopedia button for this government
      const gpX = mx + 24;
      sdl.setDrawColor(40, 56, 84, 255);
      sdl.fillRect(gpX, rowY + 5, 22, 22);
      sdl.setDrawColor(110, 155, 220, 255);
      sdl.drawRect(gpX, rowY + 5, 22, 22);
      drawText("?", gpX, rowY + 5, 215, 238, 255, "small", { maxWidth: 22, align: "center", centerHeight: 22 });
      this.hitBoxes.push({
        x: gpX,
        y: rowY + 5,
        w: 22,
        h: 22,
        action: { kind: "pedia", ref: { category: "governments", id: govId } },
      });

      const btnW = 136;
      const btnX = mx + modalW - 18 - btnW - 6;
      const btnY = rowY + 4;

      const upkeepStr = `${g.unitUpkeepType === "gold" ? `${g.unitUpkeepFactor}g` : `${g.unitUpkeepFactor}s`} (free ${g.freeUnits})`;
      const cwStr = `C:${g.baseCorruptionPct}% W:${g.baseWastePct}%`;
      const empStr = `Emp:/${g.empireSizeBase}`;
      drawText(g.name, mx + 52, rowY, unlocked ? 245 : 145, unlocked ? 245 : 150, unlocked ? 250 : 165, "body", {
        maxWidth: 118,
        centerHeight: rowH - 4,
        shrinkToFit: true,
      });
      drawText(
        `Max ${g.maxRatePct}% | Upkeep ${upkeepStr} | ${cwStr} | ${empStr} | ML ${g.martialLawMax}x${g.martialLawEach}`,
        mx + 175,
        rowY,
        unlocked ? 190 : 125,
        unlocked ? 210 : 135,
        unlocked ? 235 : 150,
        "small",
        { maxWidth: Math.max(80, btnX - (mx + 182)), centerHeight: rowH - 4 },
      );

      if (isCurrent) {
        drawText("CURRENT", btnX, btnY, 120, 235, 160, "small", { maxWidth: btnW, align: "center", centerHeight: 24 });
      } else if (isTarget) {
        drawText("TRANSITIONING", btnX, btnY, 255, 220, 110, "small", {
          maxWidth: btnW,
          align: "center",
          centerHeight: 24,
        });
      } else if (unlocked) {
        sdl.setDrawColor(48, 72, 108, 255);
        sdl.fillRect(btnX, btnY, btnW, 24);
        sdl.setDrawColor(125, 175, 240, 255);
        sdl.drawRect(btnX, btnY, btnW, 24);
        drawText("Revolution", btnX + 4, btnY, 235, 245, 255, "small", {
          maxWidth: btnW - 8,
          align: "center",
          centerHeight: 24,
        });
        this.hitBoxes.push({ x: btnX, y: btnY, w: btnW, h: 24, action: { kind: "revolution", government: govId } });
      } else {
        const reqName = g.techReq ? TECHS[g.techReq].name : "";
        drawText(`Req: ${reqName}`, btnX, btnY, 165, 140, 140, "small", {
          maxWidth: btnW,
          align: "right",
          centerHeight: 24,
        });
      }

      rowY += rowH;
    }

    this.focus.clamp(this.hitBoxes.length);
    this.focus.drawFocusRing(sdl, this.hitBoxes);
  }
}
