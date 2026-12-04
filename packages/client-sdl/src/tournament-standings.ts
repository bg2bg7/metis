import type { PlayerView } from "@metis/engine";
import { GOVERNMENTS, NATIONS, TECHS } from "@metis/shared";
import { playerColor } from "./player-color";
import type { Sdl3Context } from "./sdl3";
import type { SpectatorDeltaTracker } from "./spectator-deltas";
import type { SpectatorTab } from "./spectator-inspector";
import { type DrawTextFn, type Rgb, UI_THEME } from "./ui-theme";

export type TournamentStandingsHit =
  | { readonly kind: "toggle" }
  | { readonly kind: "select_pov"; readonly playerId: number }
  | { readonly kind: "open_inspector"; readonly tab: SpectatorTab }
  | { readonly kind: "panel" };

interface StandingsHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: TournamentStandingsHit;
}

const PANEL_X = 12;
const PANEL_W = 296;
const HEADER_H = 28;
const FOOTER_H = 30;
const CARD_H = 54;
const CARD_GAP = 4;
const PILL_W = 34;
const PILL_GAP = 4;

function shortCivName(view: PlayerView, playerId: number): string {
  const p = view.players.find((x) => x.id === playerId);
  if (!p) return `Civ ${playerId}`;
  return p.nationId ? NATIONS[p.nationId].name : p.name;
}

/**
 * Collapsible top-left Live Standings HUD overlay for AI Tournament mode.
 * Displays real-time ranked civ cards with Score, Cities/Pop, Power, Tech/Gov, and War/Alliance badges
 * in Omniscient POV, and strictly fog-filtered public/diplomatic info when in a specific civ's Fog POV.
 */
export class TournamentStandingsRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: StandingsHitBox[] = [];
  private panelRect: { x: number; y: number; w: number; h: number } | null = null;
  maxScroll = 0;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  isInside(x: number, y: number): boolean {
    const r = this.panelRect;
    if (!r) return false;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  hitTest(x: number, y: number): TournamentStandingsHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
      }
    }
    if (this.isInside(x, y)) return { kind: "panel" };
    return null;
  }

  render(
    view: PlayerView,
    expanded: boolean,
    scrollOffset: number,
    activePov: "observer" | number,
    topBarH: number,
    bottomBarH: number,
    viewportH: number,
    drawText: DrawTextFn,
    deltas?: SpectatorDeltaTracker,
  ): void {
    this.hitBoxes = [];
    this.maxScroll = 0;
    const sdl = this.sdl;
    const px = PANEL_X;
    const py = topBarH + 10;

    if (!expanded) {
      const collapsedH = HEADER_H;
      this.panelRect = { x: px, y: py, w: 176, h: collapsedH };
      sdl.setDrawColor(16, 22, 34, 232);
      sdl.fillRect(px, py, 176, collapsedH);
      sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 200);
      sdl.drawRect(px, py, 176, collapsedH);
      drawText("Standings [L]  v", px + 10, py, 246, 226, 145, "small", {
        maxWidth: 156,
        centerHeight: collapsedH,
        shrinkToFit: true,
      });
      this.hitBoxes.push({ x: px, y: py, w: 176, h: collapsedH, hit: { kind: "toggle" } });
      return;
    }

    const tel = view.observerTelemetry;
    const maxPanelH = Math.max(160, viewportH - topBarH - bottomBarH - 20);

    // Build rows (Omniscient vs Fog POV)
    const civCount = tel
      ? tel.players.length
      : view.players.filter((p) => {
          if (p.isBarbarian) return false;
          if (p.id === view.self.id) return true;
          const dip = view.diplomacy.find((d) => d.playerId === p.id);
          return dip !== undefined && dip.state !== "no_contact";
        }).length;

    const desiredBodyH = Math.max(56, civCount * (CARD_H + CARD_GAP) + 8);
    const panelH = Math.min(maxPanelH, HEADER_H + desiredBodyH + FOOTER_H);
    this.panelRect = { x: px, y: py, w: PANEL_W, h: panelH };

    // Panel backdrop
    sdl.setDrawColor(14, 20, 32, 232);
    sdl.fillRect(px, py, PANEL_W, panelH);
    sdl.setDrawColor(72, 96, 138, 255);
    sdl.drawRect(px, py, PANEL_W, panelH);

    // Header
    sdl.setDrawColor(22, 32, 50, 255);
    sdl.fillRect(px + 1, py + 1, PANEL_W - 2, HEADER_H - 1);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 190);
    sdl.fillRect(px, py, PANEL_W, 2);
    const headerTitle = tel ? "LIVE STANDINGS [L]" : `STANDINGS [FOG POV]`;
    drawText(headerTitle, px + 10, py + 1, 248, 226, 142, "small", {
      maxWidth: PANEL_W - 36,
      centerHeight: HEADER_H - 1,
      shrinkToFit: true,
    });
    drawText("^", px + PANEL_W - 22, py + 1, 185, 202, 228, "small", {
      maxWidth: 16,
      align: "center",
      centerHeight: HEADER_H - 1,
    });
    this.hitBoxes.push({ x: px, y: py, w: PANEL_W, h: HEADER_H, hit: { kind: "toggle" } });

    const bodyY = py + HEADER_H + 4;
    const bodyH = Math.max(40, panelH - HEADER_H - FOOTER_H - 6);
    const contentH = civCount * (CARD_H + CARD_GAP);
    this.maxScroll = Math.max(0, contentH - bodyH);
    const scroll = Math.min(scrollOffset, this.maxScroll);

    sdl.setClipRect(px + 1, bodyY, PANEL_W - 2, bodyH);

    if (tel) {
      // Precompute war & alliance counts per civ
      const warsByCiv = new Map<number, number>();
      const alliesByCiv = new Map<number, number>();
      for (const e of tel.diplomacyMatrix) {
        if (e.state === "war") warsByCiv.set(e.fromPlayerId, (warsByCiv.get(e.fromPlayerId) ?? 0) + 1);
        else if (e.state === "alliance") alliesByCiv.set(e.fromPlayerId, (alliesByCiv.get(e.fromPlayerId) ?? 0) + 1);
      }

      const ranked = [...tel.players].sort((a, b) => {
        if (a.alive !== b.alive) return a.alive ? -1 : 1;
        if (b.score !== a.score) return b.score - a.score;
        return a.playerId - b.playerId;
      });

      for (let i = 0; i < ranked.length; i++) {
        const p = ranked[i]!;
        const cy = bodyY + i * (CARD_H + CARD_GAP) - scroll;
        if (cy + CARD_H < bodyY || cy > bodyY + bodyH) continue;

        const rgb = playerColor(p.playerId, view);
        const isActive = activePov === p.playerId;
        const d = deltas?.getPlayerDelta(p.playerId);
        const wars = warsByCiv.get(p.playerId) ?? 0;
        const allies = alliesByCiv.get(p.playerId) ?? 0;

        sdl.setDrawColor(
          isActive ? 34 : p.alive ? 21 : 24,
          isActive ? 46 : p.alive ? 29 : 22,
          isActive ? 70 : p.alive ? 44 : 28,
          255,
        );
        sdl.fillRect(px + 6, cy, PANEL_W - 12, CARD_H);
        sdl.setDrawColor(isActive ? 250 : rgb[0], isActive ? 226 : rgb[1], isActive ? 130 : rgb[2], p.alive ? 230 : 95);
        sdl.fillRect(px + 6, cy, 4, CARD_H);
        if (isActive) {
          sdl.drawRect(px + 6, cy, PANEL_W - 12, CARD_H);
        }

        // Line 1: Rank + Name | Score (+delta) | War & Alliance pills (both shown simultaneously when present)
        let pillRight = px + PANEL_W - 10;
        if (allies > 0) {
          const ax = pillRight - PILL_W;
          sdl.setDrawColor(32, 66, 118, 255);
          sdl.fillRect(ax, cy + 4, PILL_W, 16);
          drawText(`A:${allies}`, ax + 1, cy + 4, 195, 228, 255, "small", {
            maxWidth: PILL_W - 2,
            align: "center",
            centerHeight: 16,
            shrinkToFit: true,
          });
          pillRight = ax - PILL_GAP;
        }
        if (wars > 0) {
          const wx = pillRight - PILL_W;
          sdl.setDrawColor(126, 34, 38, 255);
          sdl.fillRect(wx, cy + 4, PILL_W, 16);
          drawText(`W:${wars}`, wx + 1, cy + 4, 255, 195, 195, "small", {
            maxWidth: PILL_W - 2,
            align: "center",
            centerHeight: 16,
            shrinkToFit: true,
          });
          pillRight = wx - PILL_GAP;
        }

        const scoreW = 64;
        const scoreX = pillRight - scoreW - 2;
        const nameW = Math.max(80, scoreX - (px + 14) - 4);
        const nameLabel = p.alive
          ? `#${i + 1} ${shortCivName(view, p.playerId)}`
          : `${shortCivName(view, p.playerId)} (X)`;
        drawText(nameLabel, px + 14, cy + 4, p.alive ? 240 : 140, p.alive ? 245 : 145, p.alive ? 255 : 155, "small", {
          maxWidth: nameW,
          shrinkToFit: true,
        });

        const scoreStr = d && d.score !== 0 ? `${p.score} (${d.score > 0 ? "+" : ""}${d.score})` : `${p.score}`;
        drawText(scoreStr, scoreX, cy + 4, 248, 224, 138, "small", {
          maxWidth: scoreW,
          align: "right",
          shrinkToFit: true,
        });

        // Line 2: Cities, Pop, Power, Sci/t
        const line2 = p.alive
          ? `C:${p.cities}  Pop:${p.population}  Pwr:${p.militaryPower}  Sci:+${p.sciencePerTurn}`
          : "Eliminated";
        drawText(line2, px + 14, cy + 21, 182, 202, 232, "small", {
          maxWidth: PANEL_W - 26,
          shrinkToFit: true,
        });

        // Line 3: Gov + Research + Units
        if (p.alive) {
          const govShort = p.anarchyTurnsLeft > 0 ? "Anarchy" : GOVERNMENTS[p.government].name;
          const techShort = p.currentResearch
            ? `${TECHS[p.currentResearch].name} ${p.researchProgressPct}%`
            : "No tech";
          drawText(`${govShort} · ${techShort} · ${p.totalUnits}u`, px + 14, cy + 37, 136, 178, 222, "small", {
            maxWidth: PANEL_W - 26,
            shrinkToFit: true,
          });
        }

        this.hitBoxes.push({
          x: px + 6,
          y: cy,
          w: PANEL_W - 12,
          h: CARD_H,
          hit: { kind: "select_pov", playerId: p.playerId },
        });
      }
    } else {
      // Strictly Fog-of-War POV Standings
      const known = view.players
        .filter((p) => {
          if (p.isBarbarian) return false;
          if (p.id === view.self.id) return true;
          const dip = view.diplomacy.find((d) => d.playerId === p.id);
          return dip !== undefined && dip.state !== "no_contact";
        })
        .sort((a, b) => {
          if (a.alive !== b.alive) return a.alive ? -1 : 1;
          return b.score - a.score;
        });

      for (let i = 0; i < known.length; i++) {
        const p = known[i]!;
        const cy = bodyY + i * (CARD_H + CARD_GAP) - scroll;
        if (cy + CARD_H < bodyY || cy > bodyY + bodyH) continue;

        const rgb = playerColor(p.id, view);
        const dip = view.diplomacy.find((d) => d.playerId === p.id);
        const isSelf = p.id === view.self.id;

        sdl.setDrawColor(isSelf ? 32 : 21, isSelf ? 44 : 29, isSelf ? 66 : 44, 255);
        sdl.fillRect(px + 6, cy, PANEL_W - 12, CARD_H);
        sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 230);
        sdl.fillRect(px + 6, cy, 4, CARD_H);

        drawText(`#${i + 1} ${shortCivName(view, p.id)}`, px + 14, cy + 5, 240, 245, 255, "small", {
          maxWidth: PANEL_W - 98,
          shrinkToFit: true,
        });
        drawText(`Scr ${p.score}`, px + PANEL_W - 80, cy + 5, 248, 224, 138, "small", {
          maxWidth: 66,
          align: "right",
          shrinkToFit: true,
        });

        const sub = isSelf
          ? `Gov: ${GOVERNMENTS[view.self.government].name} · Sci:+${view.self.sciencePerTurn} · Gold:${view.self.gold}`
          : dip
            ? `${dip.state.replace(/_/g, " ").toUpperCase()} · ${dip.attitude.tier.toUpperCase()} (${dip.attitude.score >= 0 ? "+" : ""}${dip.attitude.score})`
            : "Known";
        drawText(sub, px + 14, cy + 26, 175, 198, 228, "small", {
          maxWidth: PANEL_W - 26,
          shrinkToFit: true,
        });

        this.hitBoxes.push({
          x: px + 6,
          y: cy,
          w: PANEL_W - 12,
          h: CARD_H,
          hit: { kind: "select_pov", playerId: p.id },
        });
      }
    }

    sdl.clearClipRect();

    // Footer quick-launch buttons
    const fy = py + panelH - FOOTER_H;
    sdl.setDrawColor(20, 28, 44, 255);
    sdl.fillRect(px + 1, fy, PANEL_W - 2, FOOTER_H - 1);
    const btns: readonly { readonly label: string; readonly tab: SpectatorTab; readonly bg: Rgb }[] = [
      { label: "Stats [I]", tab: "overview", bg: [38, 56, 86] },
      { label: "Units [F3]", tab: "units", bg: [46, 62, 86] },
      { label: "Diplo [F4]", tab: "diplomacy", bg: [62, 48, 86] },
    ];
    const bw = Math.floor((PANEL_W - 16) / 3);
    let bx = px + 5;
    for (const b of btns) {
      sdl.setDrawColor(b.bg[0], b.bg[1], b.bg[2], 255);
      sdl.fillRect(bx, fy + 4, bw - 2, 22);
      sdl.setDrawColor(102, 132, 182, 255);
      sdl.drawRect(bx, fy + 4, bw - 2, 22);
      drawText(b.label, bx + 2, fy + 4, 232, 240, 252, "small", {
        maxWidth: bw - 6,
        align: "center",
        centerHeight: 22,
        shrinkToFit: true,
      });
      this.hitBoxes.push({ x: bx, y: fy + 4, w: bw - 2, h: 22, hit: { kind: "open_inspector", tab: b.tab } });
      bx += bw + 1;
    }
  }
}
