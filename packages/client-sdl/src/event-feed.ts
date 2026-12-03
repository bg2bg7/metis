import type { GameEvent, PlayerView } from "@metis/engine";
import { BUILDINGS, GOVERNMENTS, type HexCoord, LEADERS, NATIONS, TECHS, UNIT_TYPES } from "@metis/shared";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, measureText } from "./ui-theme";

export type EventCategory = "combat" | "city" | "tech" | "diplo" | "world" | "info";

export interface EventLogEntry {
  readonly id: number;
  readonly turn: number;
  readonly category: EventCategory;
  readonly text: string;
  readonly coord?: HexCoord;
}

export type EventFeedHit =
  | { readonly kind: "toggle" }
  | { readonly kind: "center"; readonly coord: HexCoord }
  | { readonly kind: "panel" };

const CATEGORY_COLORS: Record<EventCategory, [number, number, number]> = {
  combat: [245, 105, 105],
  city: [245, 210, 100],
  tech: [110, 200, 255],
  diplo: [195, 145, 250],
  world: [245, 155, 85],
  info: [160, 185, 215],
};

function findCityCoord(view: PlayerView, cityId: number): HexCoord | undefined {
  const c = view.cities.find((city) => city.id === cityId);
  return c ? { col: c.col, row: c.row } : undefined;
}

function findUnitCoord(view: PlayerView, unitId: number): HexCoord | undefined {
  const u = view.units.find((unit) => unit.id === unitId);
  return u ? { col: u.col, row: u.row } : undefined;
}

function playerName(view: PlayerView, playerId: number): string {
  const p = view.players.find((pl) => pl.id === playerId);
  if (!p) return `Player ${playerId}`;
  if (p.nationId) {
    const nName = NATIONS[p.nationId].name;
    const lName = p.leaderId ? LEADERS[p.leaderId].name : null;
    return lName ? `${nName} (${lName})` : nName;
  }
  return p.name;
}

/**
 * Formats an authoritative `GameEvent` into a compact Event Feed entry with optional
 * click-to-center hex coordinate. Returns `null` for low-signal events (e.g. `unit_moved`).
 */
export function formatGameEvent(ev: GameEvent, view: PlayerView, id: number): EventLogEntry | null {
  const turn = view.turn;
  switch (ev.type) {
    case "combat_resolved":
      return {
        id,
        turn,
        category: "combat",
        text: ev.attackerWon
          ? `Combat victory (${ev.attackerHpLeft} HP left)`
          : `Combat defeat (defender ${ev.defenderHpLeft} HP)`,
        coord: ev.coord,
      };
    case "tile_bombarded":
      return {
        id,
        turn,
        category: "combat",
        text: `Bombardment hit ${ev.damagedUnitIds.length} unit(s)`,
        coord: ev.coord,
      };
    case "nuke_detonated":
      return {
        id,
        turn,
        category: "combat",
        text: ev.interceptedBySdi
          ? "Nuclear missile intercepted by SDI!"
          : `Nuclear strike! ${ev.destroyedUnitIds.length} units destroyed`,
        coord: ev.coord,
      };
    case "city_founded":
      return {
        id,
        turn,
        category: "city",
        text: `${playerName(view, ev.ownerId)} founded ${ev.name}`,
        coord: ev.coord,
      };
    case "city_captured": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "combat",
        text: `${playerName(view, ev.newOwnerId)} captured ${city?.name ?? `City #${ev.cityId}`}`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "city_grew": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "city",
        text: `${city?.name ?? `City #${ev.cityId}`} grew to size ${ev.newSize}`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "city_disorder": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "city",
        text: `Civil Disorder in ${city?.name ?? `City #${ev.cityId}`}!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "city_celebrating": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "city",
        text: `${city?.name ?? `City #${ev.cityId}`} is celebrating!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "production_completed": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      const itemName = ev.target.kind === "unit" ? UNIT_TYPES[ev.target.id].name : BUILDINGS[ev.target.id].name;
      return {
        id,
        turn,
        category: "city",
        text: `${city?.name ?? `City #${ev.cityId}`} built ${itemName}`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "wonder_built": {
      const coord = findCityCoord(view, ev.cityId);
      return {
        id,
        turn,
        category: "city",
        text: `${playerName(view, ev.ownerId)} completed ${BUILDINGS[ev.buildingId].name}!`,
        ...(coord ? { coord } : {}),
      };
    }
    case "wonder_race_lost": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      const nextName =
        ev.newProduction.kind === "building"
          ? BUILDINGS[ev.newProduction.id].name
          : UNIT_TYPES[ev.newProduction.id].name;
      return {
        id,
        turn,
        category: "city",
        text: `${city?.name ?? `City #${ev.cityId}`} lost ${BUILDINGS[ev.buildingId].name} — pivoted to ${nextName}`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "tech_researched":
      return {
        id,
        turn,
        category: "tech",
        text: `Discovered ${TECHS[ev.techId].name}!`,
      };
    case "government_changed":
      return {
        id,
        turn,
        category: "info",
        text: `Government changed to ${GOVERNMENTS[ev.government].name}`,
      };
    case "first_contact": {
      const otherId = ev.playerA === view.self.id ? ev.playerB : ev.playerA;
      return {
        id,
        turn,
        category: "diplo",
        text: `First contact with ${playerName(view, otherId)}!`,
      };
    }
    case "diplomacy_changed": {
      const otherId = ev.playerA === view.self.id ? ev.playerB : ev.playerA;
      return {
        id,
        turn,
        category: "diplo",
        text: `Diplomacy with ${playerName(view, otherId)}: ${ev.state.toUpperCase()}`,
      };
    }
    case "treaty_proposed":
      return {
        id,
        turn,
        category: "diplo",
        text: `Treaty proposal from ${playerName(view, ev.fromPlayerId)}`,
      };
    case "treaty_accepted":
      return {
        id,
        turn,
        category: "diplo",
        text: `Treaty accepted with ${playerName(view, ev.toPlayerId === view.self.id ? ev.fromPlayerId : ev.toPlayerId)}`,
      };
    case "treaty_expired":
      return {
        id,
        turn,
        category: "diplo",
        text: `Treaty proposal with ${playerName(view, ev.toPlayerId === view.self.id ? ev.fromPlayerId : ev.toPlayerId)} expired`,
      };
    case "open_borders_changed": {
      const otherId = ev.playerA === view.self.id ? ev.playerB : ev.playerA;
      return {
        id,
        turn,
        category: "diplo",
        text: `Open Borders with ${playerName(view, otherId)} ${ev.active ? "opened" : "closed"}`,
      };
    }
    case "gpt_deal_ended": {
      const otherId = ev.fromPlayerId === view.self.id ? ev.toPlayerId : ev.fromPlayerId;
      return {
        id,
        turn,
        category: "diplo",
        text: `Gold-per-turn deal with ${playerName(view, otherId)} ended (${ev.reason})`,
      };
    }
    case "city_traded": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "diplo",
        text: `${city?.name ?? `City #${ev.cityId}`} transferred from ${playerName(view, ev.fromPlayerId)} to ${playerName(view, ev.toPlayerId)}`,
        coord: ev.coord,
      };
    }
    case "trade_route_established": {
      const coord = findCityCoord(view, ev.cityAId) ?? findCityCoord(view, ev.cityBId);
      return {
        id,
        turn,
        category: "city",
        text: `Trade route: +${ev.oneTimeGold}g (+${ev.tradePerTurn} trade/t)`,
        ...(coord ? { coord } : {}),
      };
    }
    case "unit_upgraded": {
      const coord = findUnitCoord(view, ev.unitId);
      return {
        id,
        turn,
        category: "info",
        text: `Upgraded ${UNIT_TYPES[ev.fromType].name} -> ${UNIT_TYPES[ev.toType].name}`,
        ...(coord ? { coord } : {}),
      };
    }
    case "spy_action":
      return {
        id,
        turn,
        category: "diplo",
        text: ev.detail,
        coord: ev.coord,
      };
    case "barbarian_camp_spawned":
      return {
        id,
        turn,
        category: "combat",
        text: "A new Barbarian Camp has been spotted!",
        coord: ev.coord,
      };
    case "barbarian_camp_cleared":
      return {
        id,
        turn,
        category: "world",
        text: `Barbarian Camp cleared: +${ev.gold}g bounty!`,
        coord: ev.coord,
      };
    case "tile_pillaged":
      return {
        id,
        turn,
        category: "combat",
        text: `Tile improvement (${ev.extra}) pillaged!`,
        coord: ev.coord,
      };
    case "barbarian_uprising":
      return {
        id,
        turn,
        category: "combat",
        text: `Barbarian ${ev.isSea ? "sea " : ""}uprising (${ev.count} units)!`,
        coord: ev.coord,
      };
    case "barbarian_ransom":
      return {
        id,
        turn,
        category: "world",
        text: `Barbarian Leader ransom: +${ev.gold}g!`,
        coord: ev.coord,
      };
    case "global_warming":
      return {
        id,
        turn,
        category: "world",
        text: `Global Warming! ${ev.changedTiles} tiles degraded`,
      };
    case "nuclear_winter":
      return {
        id,
        turn,
        category: "world",
        text: `Nuclear Winter! ${ev.changedTiles} tiles cooled`,
      };
    case "spaceship_launched":
      return {
        id,
        turn,
        category: "world",
        text: `${playerName(view, ev.playerId)} launched spaceship (ETA T${ev.arrivalTurn})!`,
      };
    case "unit_crashed_fuel":
      return {
        id,
        turn,
        category: "combat",
        text: "Air unit crashed (out of fuel)!",
        coord: ev.coord,
      };
    case "player_eliminated":
      return {
        id,
        turn,
        category: "world",
        text: `${playerName(view, ev.playerId)} has been eliminated!`,
      };
    case "game_over":
      return {
        id,
        turn,
        category: "world",
        text: `Game Over (${ev.victoryType ?? "END"})!`,
      };
    default:
      return null;
  }
}

interface HitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: EventFeedHit;
}

const FEED_ROW_H = 26;
const FEED_EXPANDED_W = 368;
const FEED_EXPANDED_H = 256;
const FEED_COLLAPSED_W = 330;
const FEED_COLLAPSED_H = 30;

export class EventFeedRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: HitBox[] = [];
  private panelRect: { x: number; y: number; w: number; h: number } | null = null;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  isInside(x: number, y: number): boolean {
    const r = this.panelRect;
    if (!r) return false;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  hitTest(x: number, y: number): EventFeedHit | null {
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
    entries: readonly EventLogEntry[],
    expanded: boolean,
    scrollOffset: number,
    viewportW: number,
    topBarH: number,
    drawText: DrawTextFn,
    title = "Turn Events",
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    if (!expanded) {
      const w = Math.min(FEED_COLLAPSED_W, viewportW - 20);
      const h = FEED_COLLAPSED_H;
      const x = viewportW - w - 10;
      const y = topBarH + 8;
      this.panelRect = { x, y, w, h };

      sdl.setDrawColor(18, 24, 36, 232);
      sdl.fillRect(x, y, w, h);
      sdl.setDrawColor(78, 98, 134, 255);
      sdl.drawRect(x, y, w, h);

      const logLabel = `Log (${entries.length}) [Q]`;
      const btnW = Math.max(78, Math.ceil(measureText(drawText, logLabel, "small").w) + 14);
      const btnX = x + w - btnW - 3;
      const btnY = y + 3;

      const latest = entries[0];
      if (latest) {
        const col = CATEGORY_COLORS[latest.category];
        sdl.setDrawColor(col[0], col[1], col[2], 255);
        sdl.fillRect(x + 2, y + 3, 4, h - 6);
        drawText(`T${latest.turn}: ${latest.text}`, x + 10, y, 225, 232, 245, "small", {
          maxWidth: Math.max(40, btnX - (x + 14)),
          centerHeight: h,
        });
        if (latest.coord) {
          this.hitBoxes.push({ x, y, w: Math.max(40, btnX - x - 2), h, hit: { kind: "center", coord: latest.coord } });
        }
      } else {
        drawText("No turn events yet", x + 10, y, 145, 160, 185, "small", {
          maxWidth: Math.max(40, btnX - (x + 14)),
          centerHeight: h,
        });
      }

      sdl.setDrawColor(44, 58, 84, 255);
      sdl.fillRect(btnX, btnY, btnW, h - 6);
      sdl.setDrawColor(120, 150, 200, 255);
      sdl.drawRect(btnX, btnY, btnW, h - 6);
      drawText(logLabel, btnX + 4, btnY, 230, 240, 255, "small", {
        maxWidth: btnW - 8,
        align: "center",
        centerHeight: h - 6,
      });
      this.hitBoxes.push({ x: btnX, y: btnY, w: btnW, h: h - 6, hit: { kind: "toggle" } });
      return;
    }

    const w = Math.min(FEED_EXPANDED_W, viewportW - 20);
    const h = FEED_EXPANDED_H;
    const x = viewportW - w - 10;
    const y = topBarH + 8;
    this.panelRect = { x, y, w, h };

    sdl.setDrawColor(18, 24, 36, 242);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(92, 118, 162, 255);
    sdl.drawRect(x, y, w, h);

    // Header
    const hideW = Math.max(68, Math.ceil(measureText(drawText, "Hide [Q]", "small").w) + 14);
    const hideX = x + w - hideW - 6;
    const hideY = y + 4;
    drawText(`${title} (${entries.length})`, x + 10, y, 250, 235, 175, "body", {
      maxWidth: Math.max(60, hideX - (x + 14)),
      centerHeight: 30,
      shrinkToFit: true,
    });
    sdl.setDrawColor(46, 58, 80, 255);
    sdl.fillRect(hideX, hideY, hideW, 22);
    sdl.setDrawColor(125, 150, 195, 255);
    sdl.drawRect(hideX, hideY, hideW, 22);
    drawText("Hide [Q]", hideX + 4, hideY, 230, 240, 255, "small", {
      maxWidth: hideW - 8,
      align: "center",
      centerHeight: 22,
    });
    this.hitBoxes.push({ x: hideX, y: hideY, w: hideW, h: 22, hit: { kind: "toggle" } });

    sdl.setDrawColor(62, 78, 108, 255);
    sdl.drawLine(x + 4, y + 30, x + w - 4, y + 30);

    const listX = x + 4;
    const listY = y + 34;
    const listW = w - 8;
    const listH = h - 38;
    const visibleRows = Math.floor(listH / FEED_ROW_H);
    const maxScroll = Math.max(0, entries.length - visibleRows);
    const clampedScroll = Math.max(0, Math.min(scrollOffset, maxScroll));

    sdl.setClipRect(listX, listY, listW, listH);
    if (entries.length === 0) {
      drawText("No events recorded yet.", listX + 8, listY + 8, 150, 168, 192, "small", { maxWidth: listW - 16 });
    } else {
      for (let i = 0; i < visibleRows && clampedScroll + i < entries.length; i++) {
        const entry = entries[clampedScroll + i]!;
        const ry = listY + i * FEED_ROW_H;
        const col = CATEGORY_COLORS[entry.category];

        sdl.setDrawColor(i % 2 === 0 ? 24 : 28, i % 2 === 0 ? 31 : 36, i % 2 === 0 ? 46 : 52, 255);
        sdl.fillRect(listX, ry, listW, FEED_ROW_H - 2);
        sdl.setDrawColor(col[0], col[1], col[2], 255);
        sdl.fillRect(listX, ry, 4, FEED_ROW_H - 2);

        const prefix = entry.coord ? `T${entry.turn} [@] ` : `T${entry.turn} `;
        drawText(`${prefix}${entry.text}`, listX + 8, ry, 228, 235, 248, "small", {
          maxWidth: listW - 14,
          centerHeight: FEED_ROW_H - 2,
        });

        if (entry.coord) {
          this.hitBoxes.push({
            x: listX,
            y: ry,
            w: listW,
            h: FEED_ROW_H - 2,
            hit: { kind: "center", coord: entry.coord },
          });
        }
      }
    }
    sdl.clearClipRect();
  }
}
