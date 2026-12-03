import type { DiplomatActionKind, InvestigatedCityReport, PlayerView } from "@metis/engine";
import { BUILDINGS, UNIT_TYPES } from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import type { SpyModalTarget } from "./client-state";
import { FocusNavState } from "./focus-nav";
import type { Sdl3Context } from "./sdl3";

export type SpyModalHit = { readonly kind: "close" } | { readonly kind: "action"; readonly action: DiplomatActionKind };

export interface SpyModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: SpyModalHit;
}

export class SpyModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: SpyModalHitBox[] = [];
  readonly focus = new FocusNavState();

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): SpyModalHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
      }
    }
    return null;
  }

  renderActionPicker(
    view: PlayerView,
    target: SpyModalTarget,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const unit = view.units.find((u) => u.id === target.unitId);
    if (!unit) return;
    const isSpy = Boolean(UNIT_TYPES[unit.type].isSpy);

    const w = Math.min(640, Math.max(420, viewportW - 40));
    const h = target.targetCityId !== undefined ? 400 : 230;
    const x = Math.floor((viewportW - w) / 2);
    const y = Math.floor((viewportH - h) / 2);

    sdl.setDrawColor(8, 12, 20, 210);
    sdl.fillRect(0, 0, viewportW, viewportH);
    sdl.setDrawColor(20, 26, 40, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(100, 130, 175, 255);
    sdl.drawRect(x, y, w, h);

    const title = isSpy ? "SPY OPERATIONS" : "DIPLOMAT ACTIONS";
    drawText(title, x + 16, y + 14, 255, 220, 120);

    // Close button
    sdl.setDrawColor(115, 42, 46, 255);
    sdl.fillRect(x + w - 34, y + 10, 24, 22);
    drawText("X", x + w - 27, y + 12, 255, 235, 235);
    this.hitBoxes.push({ x: x + w - 34, y: y + 10, w: 24, h: 22, hit: { kind: "close" } });

    const actions: Array<{ action: DiplomatActionKind; label: string }> =
      target.targetCityId !== undefined
        ? [
            { action: "establish_embassy", label: "Establish Embassy" },
            { action: "investigate_city", label: "Investigate City" },
            { action: "steal_tech", label: "Steal Technology" },
            { action: "sabotage_production", label: "Sabotage Production" },
            { action: "sabotage_building", label: "Sabotage Building" },
            { action: "incite_revolt", label: "Incite City Revolt" },
            ...(isSpy ? [{ action: "poison_water" as const, label: "Poison Water Supply (Spy)" }] : []),
          ]
        : [
            { action: "bribe_unit", label: "Bribe Enemy Unit" },
            ...(isSpy ? [{ action: "sabotage_unit" as const, label: "Sabotage Enemy Unit (Spy)" }] : []),
          ];

    let by = y + 52;
    for (const item of actions) {
      sdl.setDrawColor(36, 52, 78, 255);
      sdl.fillRect(x + 18, by, w - 36, 32);
      sdl.setDrawColor(95, 130, 175, 255);
      sdl.drawRect(x + 18, by, w - 36, 32);
      drawText(item.label, x + 30, by + 7, 235, 242, 255);
      this.hitBoxes.push({
        x: x + 18,
        y: by,
        w: w - 36,
        h: 32,
        hit: { kind: "action", action: item.action },
      });
      by += 40;
    }
  }

  renderInvestigationReport(
    report: InvestigatedCityReport,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const w = Math.min(640, Math.max(480, viewportW - 40));
    const h = Math.min(420, Math.max(300, viewportH - 80));
    const x = Math.floor((viewportW - w) / 2);
    const y = Math.floor((viewportH - h) / 2);

    sdl.setDrawColor(8, 12, 20, 210);
    sdl.fillRect(0, 0, viewportW, viewportH);
    sdl.setDrawColor(20, 26, 40, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(120, 180, 225, 255);
    sdl.drawRect(x, y, w, h);

    drawText(`INTEL REPORT: ${report.name} (Size ${report.size})`, x + 16, y + 12, 145, 225, 255, "body", {
      maxWidth: w - 60,
      shrinkToFit: true,
    });
    sdl.setDrawColor(115, 42, 46, 255);
    sdl.fillRect(x + w - 34, y + 10, 24, 22);
    drawText("X", x + w - 34, y + 10, 255, 235, 235, "small", { maxWidth: 24, align: "center", centerHeight: 22 });
    this.hitBoxes.push({ x: x + w - 34, y: y + 10, w: 24, h: 22, hit: { kind: "close" } });

    const prodName =
      report.production.kind === "unit" ? UNIT_TYPES[report.production.id].name : BUILDINGS[report.production.id].name;
    const s = report.summary;

    drawText(
      `Food: ${s.foodOutput} (${s.foodSurplus >= 0 ? "+" : ""}${s.foodSurplus})  Stock: ${report.foodStock}`,
      x + 18,
      y + 54,
      170,
      235,
      165,
      "small",
      { maxWidth: w - 36 },
    );
    drawText(
      `Shields: ${s.shieldOutput} (${s.shieldSurplus >= 0 ? "+" : ""}${s.shieldSurplus})  Stock: ${report.shieldStock}`,
      x + 18,
      y + 80,
      215,
      220,
      240,
      "small",
      { maxWidth: w - 36 },
    );
    drawText(
      `Trade: ${s.tradeOutput}  Gold: ${s.goldOutput}  Sci: ${s.scienceOutput}  Lux: ${s.luxuryOutput}`,
      x + 18,
      y + 106,
      245,
      220,
      130,
      "small",
      { maxWidth: w - 36 },
    );
    drawText(`Producing: ${prodName}`, x + 18, y + 136, 255, 235, 175, "small", { maxWidth: w - 36 });
    drawText(`Garrison: ${report.garrisonCount} unit(s)`, x + 18, y + 162, 230, 195, 195, "small", {
      maxWidth: w - 36,
    });
    const bldgs = report.buildings.map((b) => BUILDINGS[b].name).join(", ") || "None";
    drawText(`Buildings: ${bldgs}`, x + 18, y + 192, 185, 210, 230, "small", { maxWidth: w - 36 });
    drawText("Press [Esc] or click [X] to close.", x + 18, y + h - 32, 150, 165, 190, "small", { maxWidth: w - 36 });

    this.focus.clamp(this.hitBoxes.length);
    this.focus.drawFocusRing(
      sdl,
      this.hitBoxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, action: b.hit })),
    );
  }
}
