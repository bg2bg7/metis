import type { GameEvent, PlayerView } from "@metis/engine";
import { BUILDINGS, GOVERNMENTS, type HexCoord, LEADERS, NATIONS, TECHS, UNIT_TYPES } from "@metis/shared";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, measureText } from "./ui-theme";

export type EventCategory = "combat" | "city" | "tech" | "diplo" | "world" | "info";

export type EventFilterKey =
  | "city_conquest"
  | "war_dec"
  | "diplomacy"
  | "tech"
  | "wonder"
  | "city"
  | "combat"
  | "world";

export type EventFilterState = Record<EventFilterKey, boolean>;

export interface EventFilterDef {
  readonly key: EventFilterKey;
  readonly label: string;
  readonly major: boolean;
  readonly color: readonly [number, number, number];
}

export const EVENT_FILTER_DEFS: readonly EventFilterDef[] = [
  { key: "city_conquest", label: "City Conquests", major: true, color: [250, 120, 110] },
  { key: "war_dec", label: "War Declarations", major: true, color: [245, 85, 85] },
  { key: "diplomacy", label: "Diplomacy & Treaties", major: false, color: [195, 145, 250] },
  { key: "tech", label: "Tech Discoveries", major: true, color: [110, 200, 255] },
  { key: "wonder", label: "Wonders", major: true, color: [250, 215, 115] },
  { key: "city", label: "Cities & Production", major: false, color: [230, 195, 110] },
  { key: "combat", label: "Combat & Battles", major: false, color: [235, 130, 105] },
  { key: "world", label: "World & Empire", major: true, color: [245, 165, 95] },
];

export function createDefaultEventFilters(): EventFilterState {
  return {
    city_conquest: true,
    war_dec: true,
    diplomacy: true,
    tech: true,
    wonder: true,
    city: true,
    combat: true,
    world: true,
  };
}

export function createMajorEventFilters(): EventFilterState {
  return {
    city_conquest: true,
    war_dec: true,
    diplomacy: false,
    tech: true,
    wonder: true,
    city: false,
    combat: false,
    world: true,
  };
}

export function createEmptyEventFilters(): EventFilterState {
  return {
    city_conquest: false,
    war_dec: false,
    diplomacy: false,
    tech: false,
    wonder: false,
    city: false,
    combat: false,
    world: false,
  };
}

export function resolveEventFilterKey(entry: EventLogEntry): EventFilterKey {
  if (entry.filterKey) return entry.filterKey;
  switch (entry.category) {
    case "combat":
      return "combat";
    case "city":
      return "city";
    case "tech":
      return "tech";
    case "diplo":
      return "diplomacy";
    case "world":
    case "info":
      return "world";
  }
}

export function filterEventEntries(
  entries: readonly EventLogEntry[],
  filters: Readonly<EventFilterState>,
): EventLogEntry[] {
  return entries.filter((e) => filters[resolveEventFilterKey(e)]);
}

export function countActiveEventFilters(filters: Readonly<EventFilterState>): number {
  let n = 0;
  for (const def of EVENT_FILTER_DEFS) {
    if (filters[def.key]) n++;
  }
  return n;
}

export interface EventLogEntry {
  readonly id: number;
  readonly turn: number;
  readonly category: EventCategory;
  readonly filterKey?: EventFilterKey;
  readonly text: string;
  readonly coord?: HexCoord;
}

export type EventFeedHit =
  | { readonly kind: "toggle" }
  | { readonly kind: "expand" }
  | { readonly kind: "center"; readonly coord: HexCoord }
  | { readonly kind: "panel" };

export type EventLogModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "toggle_filter"; readonly key: EventFilterKey }
  | { readonly kind: "preset"; readonly preset: "all" | "major" | "none" }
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
        filterKey: "city_conquest",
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
        filterKey: "wonder",
        text: `${playerName(view, ev.ownerId)} completed ${BUILDINGS[ev.buildingId].name}!`,
        ...(coord ? { coord } : {}),
      };
    }
    case "wonder_destroyed": {
      const city = view.cities.find((c) => c.id === ev.cityId);
      return {
        id,
        turn,
        category: "combat",
        filterKey: "wonder",
        text: `${BUILDINGS[ev.buildingId].name} was destroyed when ${city?.name ?? `City #${ev.cityId}`} fell!`,
        ...(city ? { coord: { col: city.col, row: city.row } } : {}),
      };
    }
    case "tech_researched":
      return {
        id,
        turn,
        category: "tech",
        filterKey: "tech",
        text: `Discovered ${TECHS[ev.techId].name}!`,
      };
    case "government_changed":
      return {
        id,
        turn,
        category: "info",
        filterKey: "world",
        text: `Government changed to ${GOVERNMENTS[ev.government].name}`,
      };
    case "first_contact": {
      const otherId = ev.playerA === view.self.id ? ev.playerB : ev.playerA;
      return {
        id,
        turn,
        category: "diplo",
        filterKey: "diplomacy",
        text: `First contact with ${playerName(view, otherId)}!`,
      };
    }
    case "diplomacy_changed": {
      const otherId = ev.playerA === view.self.id ? ev.playerB : ev.playerA;
      return {
        id,
        turn,
        category: "diplo",
        filterKey: ev.state === "war" ? "war_dec" : "diplomacy",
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
        filterKey: "world",
        text: "A new Barbarian Camp has been spotted!",
        coord: ev.coord,
      };
    case "barbarian_camp_cleared":
      return {
        id,
        turn,
        category: "world",
        filterKey: "world",
        text: `Barbarian Camp cleared: +${ev.gold}g bounty!`,
        coord: ev.coord,
      };
    case "tile_pillaged":
      return {
        id,
        turn,
        category: "combat",
        filterKey: "combat",
        text: `Tile improvement (${ev.extra}) pillaged!`,
        coord: ev.coord,
      };
    case "barbarian_uprising":
      return {
        id,
        turn,
        category: "combat",
        filterKey: "world",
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
    totalCount?: number,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const isFiltered = totalCount !== undefined && totalCount !== entries.length;
    const countText = isFiltered ? `${entries.length}/${totalCount}` : `${entries.length}`;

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

      const logLabel = `Log (${countText}) [Q]`;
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
        drawText(isFiltered ? "No matching events" : "No turn events yet", x + 10, y, 145, 160, 185, "small", {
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

    // Header: Title | Expand | Hide [Q]
    const hideW = Math.max(66, Math.ceil(measureText(drawText, "Hide [Q]", "small").w) + 12);
    const hideX = x + w - hideW - 6;
    const hideY = y + 4;
    const expandW = Math.max(58, Math.ceil(measureText(drawText, "Expand", "small").w) + 12);
    const expandX = hideX - expandW - 4;

    drawText(`${title} (${countText})`, x + 10, y, 250, 235, 175, "body", {
      maxWidth: Math.max(60, expandX - (x + 14)),
      centerHeight: 30,
      shrinkToFit: true,
    });

    sdl.setDrawColor(isFiltered ? 58 : 44, isFiltered ? 78 : 58, isFiltered ? 116 : 84, 255);
    sdl.fillRect(expandX, hideY, expandW, 22);
    sdl.setDrawColor(isFiltered ? 235 : 125, isFiltered ? 205 : 150, isFiltered ? 120 : 195, 255);
    sdl.drawRect(expandX, hideY, expandW, 22);
    drawText(
      "Expand",
      expandX + 4,
      hideY,
      isFiltered ? 252 : 230,
      isFiltered ? 236 : 240,
      isFiltered ? 168 : 255,
      "small",
      {
        maxWidth: expandW - 8,
        align: "center",
        centerHeight: 22,
      },
    );
    this.hitBoxes.push({ x: expandX, y: hideY, w: expandW, h: 22, hit: { kind: "expand" } });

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

interface ModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: EventLogModalHit;
}

const MODAL_ROW_H = 28;
const FILTER_SIDEBAR_W = 236;

/**
 * Larger centered Events Log & Filter Options modal opened via the "Expand" button
 * next to "Hide [Q]" on the compact event feed (shared by regular gameplay and AI Tournament).
 */
export class EventLogModalRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: ModalHitBox[] = [];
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

  hitTest(x: number, y: number): EventLogModalHit | null {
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
    allEntries: readonly EventLogEntry[],
    filters: Readonly<EventFilterState>,
    scrollOffset: number,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    title = "Events Log & Filters",
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    const filtered = filterEventEntries(allEntries, filters);
    const countsByKey = new Map<EventFilterKey, number>();
    for (const e of allEntries) {
      const k = resolveEventFilterKey(e);
      countsByKey.set(k, (countsByKey.get(k) ?? 0) + 1);
    }

    // Dimmed backdrop scrim
    sdl.setDrawColor(6, 10, 18, 175);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const w = Math.min(920, Math.max(520, viewportW - 48));
    const h = Math.min(620, Math.max(360, viewportH - 48));
    const x = Math.floor((viewportW - w) / 2);
    const y = Math.floor((viewportH - h) / 2);
    this.panelRect = { x, y, w, h };

    // Modal frame
    sdl.setDrawColor(16, 22, 34, 248);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(198, 168, 92, 235);
    sdl.drawRect(x, y, w, h);

    // Header bar
    const headerH = 38;
    sdl.setDrawColor(24, 34, 54, 255);
    sdl.fillRect(x + 1, y + 1, w - 2, headerH - 1);
    sdl.setDrawColor(198, 168, 92, 210);
    sdl.fillRect(x, y, w, 2);

    const closeW = Math.max(82, Math.ceil(measureText(drawText, "Close [Esc]", "small").w) + 16);
    const closeX = x + w - closeW - 10;
    const closeY = y + 7;
    drawText(title, x + 14, y + 1, 250, 232, 160, "title", {
      maxWidth: Math.max(120, closeX - (x + 20)),
      centerHeight: headerH - 1,
      shrinkToFit: true,
    });
    sdl.setDrawColor(56, 68, 92, 255);
    sdl.fillRect(closeX, closeY, closeW, 24);
    sdl.setDrawColor(140, 165, 210, 255);
    sdl.drawRect(closeX, closeY, closeW, 24);
    drawText("Close [Esc]", closeX + 4, closeY, 238, 244, 255, "small", {
      maxWidth: closeW - 8,
      align: "center",
      centerHeight: 24,
    });
    this.hitBoxes.push({ x: closeX, y: closeY, w: closeW, h: 24, hit: { kind: "close" } });

    const bodyY = y + headerH + 8;
    const bodyH = h - headerH - 16;

    // Left Sidebar: Filter Options
    const sideX = x + 10;
    const sideW = Math.min(FILTER_SIDEBAR_W, Math.floor(w * 0.34));
    sdl.setDrawColor(20, 28, 44, 255);
    sdl.fillRect(sideX, bodyY, sideW, bodyH);
    sdl.setDrawColor(64, 84, 120, 255);
    sdl.drawRect(sideX, bodyY, sideW, bodyH);

    const activeCount = countActiveEventFilters(filters);
    drawText(`FILTERS (${activeCount}/${EVENT_FILTER_DEFS.length})`, sideX + 10, bodyY + 8, 242, 224, 152, "small", {
      maxWidth: sideW - 20,
      shrinkToFit: true,
    });

    // Preset buttons: All | Major | None
    const presetY = bodyY + 30;
    const presetH = 24;
    const presets: readonly { readonly id: "all" | "major" | "none"; readonly label: string }[] = [
      { id: "all", label: "All" },
      { id: "major", label: "Major" },
      { id: "none", label: "None" },
    ];
    const presetGap = 4;
    const presetW = Math.floor((sideW - 20 - presetGap * 2) / 3);
    for (let i = 0; i < presets.length; i++) {
      const pr = presets[i]!;
      const bx = sideX + 10 + i * (presetW + presetGap);
      sdl.setDrawColor(38, 52, 78, 255);
      sdl.fillRect(bx, presetY, presetW, presetH);
      sdl.setDrawColor(102, 130, 178, 255);
      sdl.drawRect(bx, presetY, presetW, presetH);
      drawText(pr.label, bx + 2, presetY, 232, 240, 255, "small", {
        maxWidth: presetW - 4,
        align: "center",
        centerHeight: presetH,
        shrinkToFit: true,
      });
      this.hitBoxes.push({ x: bx, y: presetY, w: presetW, h: presetH, hit: { kind: "preset", preset: pr.id } });
    }

    // 8 Filter toggle rows
    const rowStartY = presetY + presetH + 10;
    const filterRowH = 30;
    for (let i = 0; i < EVENT_FILTER_DEFS.length; i++) {
      const def = EVENT_FILTER_DEFS[i]!;
      const ry = rowStartY + i * (filterRowH + 4);
      if (ry + filterRowH > bodyY + bodyH - 6) break;
      const on = filters[def.key];
      const count = countsByKey.get(def.key) ?? 0;

      sdl.setDrawColor(on ? 30 : 22, on ? 42 : 28, on ? 64 : 40, 255);
      sdl.fillRect(sideX + 8, ry, sideW - 16, filterRowH);
      sdl.setDrawColor(on ? 95 : 52, on ? 124 : 66, on ? 172 : 92, 255);
      sdl.drawRect(sideX + 8, ry, sideW - 16, filterRowH);

      // Color accent bar
      sdl.setDrawColor(def.color[0], def.color[1], def.color[2], on ? 255 : 90);
      sdl.fillRect(sideX + 8, ry, 4, filterRowH);

      // Checkbox indicator
      const cbX = sideX + 18;
      const cbY = ry + 8;
      sdl.setDrawColor(on ? 54 : 26, on ? 112 : 34, on ? 176 : 50, 255);
      sdl.fillRect(cbX, cbY, 14, 14);
      sdl.setDrawColor(on ? 170 : 95, on ? 215 : 115, on ? 255 : 145, 255);
      sdl.drawRect(cbX, cbY, 14, 14);
      if (on) {
        drawText("x", cbX, cbY - 1, 245, 252, 255, "small", { maxWidth: 14, align: "center", centerHeight: 15 });
      }

      const countStr = `${count}`;
      const countW = 32;
      const labelW = Math.max(60, sideW - 16 - 30 - countW - 8);
      drawText(def.label, cbX + 20, ry, on ? 236 : 138, on ? 242 : 150, on ? 252 : 168, "small", {
        maxWidth: labelW,
        centerHeight: filterRowH,
        shrinkToFit: true,
      });
      drawText(countStr, sideX + sideW - 12 - countW, ry, on ? 195 : 115, on ? 212 : 128, on ? 236 : 148, "small", {
        maxWidth: countW,
        align: "right",
        centerHeight: filterRowH,
      });

      this.hitBoxes.push({
        x: sideX + 8,
        y: ry,
        w: sideW - 16,
        h: filterRowH,
        hit: { kind: "toggle_filter", key: def.key },
      });
    }

    // Right Pane: Filtered Event Log
    const mainX = sideX + sideW + 10;
    const mainW = x + w - 10 - mainX;
    sdl.setDrawColor(18, 25, 39, 255);
    sdl.fillRect(mainX, bodyY, mainW, bodyH);
    sdl.setDrawColor(64, 84, 120, 255);
    sdl.drawRect(mainX, bodyY, mainW, bodyH);

    const subH = 26;
    drawText(
      `Showing ${filtered.length} of ${allEntries.length} events (click [@] to center map)`,
      mainX + 10,
      bodyY + 2,
      176,
      198,
      228,
      "small",
      { maxWidth: mainW - 20, centerHeight: subH, shrinkToFit: true },
    );
    sdl.setDrawColor(56, 74, 106, 255);
    sdl.drawLine(mainX + 4, bodyY + subH + 2, mainX + mainW - 4, bodyY + subH + 2);

    const listX = mainX + 6;
    const listY = bodyY + subH + 6;
    const listW = mainW - 12;
    const listH = Math.max(40, bodyH - subH - 12);
    const visibleRows = Math.max(1, Math.floor(listH / MODAL_ROW_H));
    this.maxScroll = Math.max(0, filtered.length - visibleRows);
    const clampedScroll = Math.max(0, Math.min(scrollOffset, this.maxScroll));

    sdl.setClipRect(listX, listY, listW, listH);
    if (filtered.length === 0) {
      drawText(
        allEntries.length === 0 ? "No events recorded yet." : "No events match the active filters.",
        listX + 10,
        listY + 12,
        155,
        172,
        198,
        "body",
        { maxWidth: listW - 20 },
      );
    } else {
      for (let i = 0; i < visibleRows && clampedScroll + i < filtered.length; i++) {
        const entry = filtered[clampedScroll + i]!;
        const ry = listY + i * MODAL_ROW_H;
        const col = CATEGORY_COLORS[entry.category];

        sdl.setDrawColor(i % 2 === 0 ? 24 : 29, i % 2 === 0 ? 32 : 38, i % 2 === 0 ? 48 : 56, 255);
        sdl.fillRect(listX, ry, listW, MODAL_ROW_H - 2);
        sdl.setDrawColor(col[0], col[1], col[2], 255);
        sdl.fillRect(listX, ry, 4, MODAL_ROW_H - 2);

        const prefix = entry.coord ? `T${entry.turn} [@] ` : `T${entry.turn} `;
        drawText(`${prefix}${entry.text}`, listX + 10, ry, 232, 238, 250, "small", {
          maxWidth: listW - 16,
          centerHeight: MODAL_ROW_H - 2,
          shrinkToFit: true,
        });

        if (entry.coord) {
          this.hitBoxes.push({
            x: listX,
            y: ry,
            w: listW,
            h: MODAL_ROW_H - 2,
            hit: { kind: "center", coord: entry.coord },
          });
        }
      }
    }
    sdl.clearClipRect();
  }
}
