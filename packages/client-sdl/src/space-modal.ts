import type { PlayerView } from "@metis/engine";
import { CULTURE_VICTORY_MIN_POINTS, SPACESHIP_LIMITS } from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import type { ClientController } from "./client-state";
import { FocusNavState } from "./focus-nav";
import type { Sdl3Context } from "./sdl3";

export type SpaceModalHit = { readonly kind: "close" } | { readonly kind: "launch_spaceship" };

export interface SpaceModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: SpaceModalHit;
}

/**
 * Pure SDL3 renderer + hit-tester for the Spaceship & Victory Status modal (`[F6]`).
 */
export class SpaceModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: SpaceModalHitBox[] = [];
  readonly focus = new FocusNavState();

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): SpaceModalHit | null {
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
    controller: ClientController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    sdl.setDrawColor(6, 10, 16, 178);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const modalW = Math.min(1040, Math.max(540, viewportW - 40));
    const modalH = Math.min(740, Math.max(420, viewportH - 40));
    const mx = Math.floor((viewportW - modalW) / 2);
    const my = Math.floor((viewportH - modalH) / 2);

    sdl.setDrawColor(20, 26, 38, 252);
    sdl.fillRect(mx, my, modalW, modalH);
    sdl.setDrawColor(105, 140, 195, 255);
    sdl.drawRect(mx, my, modalW, modalH);

    drawText("Victory Status & Space Race", mx + 18, my + 16, 245, 245, 215);

    const closeW = 100;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 12;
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

    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, my + 50, mx + modalW - 14, my + 50);

    // Left column: Victory Conditions & Standings
    const leftX = mx + 18;
    const colW = Math.floor((modalW - 52) / 2);
    const rightX = leftX + colW + 16;
    let y = my + 62;

    drawText("VICTORY PROGRESS", leftX, y, 165, 205, 255);
    y += 24;

    const alivePlayers = view.players.filter((p) => p.alive && !p.isBarbarian);
    const sortedByScore = [...alivePlayers].sort((a, b) => b.score - a.score || a.id - b.id);
    const sortedByCulture = [...alivePlayers].sort((a, b) => b.culture - a.culture || a.id - b.id);
    const topCul = sortedByCulture[0]?.culture ?? 0;
    const secondCul = sortedByCulture[1]?.culture ?? 0;

    drawText(`Conquest: ${alivePlayers.length} civilizations remaining`, leftX, y, 225, 232, 245);
    y += 20;
    drawText(`Turn Limit: Turn ${view.turn} / ${view.maxTurns}`, leftX, y, 225, 232, 245);
    y += 20;
    drawText(
      `Culture: ${view.self.culture} / ${CULTURE_VICTORY_MIN_POINTS} (Lead >= 2x #2: ${secondCul * 2})`,
      leftX,
      y,
      225,
      232,
      245,
      "small",
      { maxWidth: colW },
    );
    y += 20;
    drawText(
      `Climate: Warming ${view.globalWarmingRiskPct}% (${view.globalWarmingEvents}) | Winter ${view.nuclearWinterRiskPct}% (${view.nuclearWinterEvents})`,
      leftX,
      y,
      view.globalWarmingRiskPct >= 50 || view.nuclearWinterRiskPct >= 50 ? 255 : 195,
      view.globalWarmingRiskPct >= 50 || view.nuclearWinterRiskPct >= 50 ? 185 : 210,
      145,
      "small",
      { maxWidth: colW },
    );
    y += 28;

    drawText("SCORE & CULTURE STANDINGS", leftX, y, 165, 205, 255, "small", { maxWidth: colW });
    y += 22;
    for (const p of sortedByScore.slice(0, 8)) {
      const isSelf = p.id === view.self.id;
      const ssTag = p.spaceship.launched ? ` [ETA T${p.spaceship.arrivalTurn}]` : "";
      const line = `${isSelf ? ">" : " "} ${p.name}: ${p.score} pts | Cul ${p.culture}${ssTag}`;
      drawText(line, leftX, y, isSelf ? 255 : 215, isSelf ? 240 : 222, isSelf ? 150 : 235, "small", { maxWidth: colW });
      y += 20;
    }

    // Right column: Spaceship Assembly & Launch
    let ry = my + 62;
    const hasSpaceFlight = view.self.knownTechs.includes("space_flight");
    const ss = view.self.spaceship;
    const launchQueued = Boolean(controller.draft.toTurnOrders().empire?.launchSpaceship);

    drawText("SPACESHIP ASSEMBLY", rightX, ry, 165, 205, 255);
    ry += 24;
    drawText(
      `Space Flight: ${hasSpaceFlight ? "Discovered (Space Race Active)" : "Required to build parts"}`,
      rightX,
      ry,
      hasSpaceFlight ? 140 : 185,
      hasSpaceFlight ? 235 : 185,
      hasSpaceFlight ? 160 : 195,
    );
    ry += 24;

    const partRows = [
      `Structurals:   ${ss.structurals} / ${SPACESHIP_LIMITS.structurals}`,
      `Propulsion:    ${ss.propulsion} / ${SPACESHIP_LIMITS.propulsion}`,
      `Fuel:          ${ss.fuel} / ${SPACESHIP_LIMITS.fuel}`,
      `Habitation:    ${ss.habitation} / ${SPACESHIP_LIMITS.habitation}`,
      `Life Support:  ${ss.lifeSupport} / ${SPACESHIP_LIMITS.lifeSupport}`,
      `Solar Panels:  ${ss.solarPanel} / ${SPACESHIP_LIMITS.solarPanel}`,
    ];
    for (const row of partRows) {
      drawText(row, rightX, ry, 230, 236, 248);
      ry += 20;
    }

    ry += 10;
    drawText(`Mass: ${ss.mass} tons | Pop: ${ss.population.toLocaleString()}`, rightX, ry, 200, 215, 235);
    ry += 20;
    drawText(
      ss.launched
        ? `Status: IN FLIGHT (Launched T${ss.launchTurn}, ETA T${ss.arrivalTurn})`
        : ss.canLaunch
          ? `Flight Time: ${ss.travelTurns} turns | Success: ${ss.successPct}%`
          : "Need >=1 of each part & sufficient structurals",
      rightX,
      ry,
      ss.launched ? 120 : ss.canLaunch ? 150 : 210,
      ss.launched ? 235 : ss.canLaunch ? 240 : 170,
      ss.launched ? 255 : ss.canLaunch ? 160 : 120,
    );
    ry += 30;

    // Launch button
    const btnW = colW - 12;
    const btnH = 34;
    const canClickLaunch = ss.canLaunch && !ss.launched && controller.canEditOrders();
    sdl.setDrawColor(
      launchQueued ? 130 : canClickLaunch ? 42 : 45,
      launchQueued ? 102 : canClickLaunch ? 115 : 50,
      launchQueued ? 38 : canClickLaunch ? 68 : 60,
      255,
    );
    sdl.fillRect(rightX, ry, btnW, btnH);
    sdl.setDrawColor(
      launchQueued ? 245 : canClickLaunch ? 120 : 90,
      launchQueued ? 210 : canClickLaunch ? 225 : 95,
      launchQueued ? 95 : canClickLaunch ? 150 : 110,
      255,
    );
    sdl.drawRect(rightX, ry, btnW, btnH);
    const btnLabel = ss.launched
      ? `Launched (ETA Turn ${ss.arrivalTurn})`
      : launchQueued
        ? "Launch Queued (Click to Cancel)"
        : "Launch Spaceship";
    drawText(btnLabel, rightX + 6, ry, 245, 250, 255, "body", {
      maxWidth: btnW - 12,
      align: "center",
      centerHeight: btnH,
      shrinkToFit: true,
    });
    if (canClickLaunch) {
      this.hitBoxes.push({ x: rightX, y: ry, w: btnW, h: btnH, action: { kind: "launch_spaceship" } });
    }

    // Bottom hint
    const topCultureName = sortedByCulture[0]?.name ?? "None";
    drawText(
      `Culture Leader: ${topCultureName} (${topCul})  |  Press [H] or [Esc] to close`,
      mx + 18,
      my + modalH - 28,
      165,
      180,
      205,
      "small",
      { maxWidth: modalW - 36 },
    );

    this.focus.clamp(this.hitBoxes.length);
    this.focus.drawFocusRing(sdl, this.hitBoxes);
  }
}
