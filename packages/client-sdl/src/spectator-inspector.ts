import type { TurnDecisionTrace } from "@metis/bot";
import type {
  DiplomaticState,
  ObserverCitySummary,
  ObserverDiploEdge,
  ObserverPlayerSummary,
  ObserverUnitCountEntry,
  PlayerView,
} from "@metis/engine";
import {
  type AttitudeTier,
  BARBARIAN_PLAYER_ID,
  BUILDINGS,
  GOVERNMENTS,
  type HexCoord,
  NATIONS,
  TECHS,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import { type HexemplioAtlas, UNIT_TAG } from "./atlas";
import { classifyUnitRole, UNIT_ROLE_ORDER, type UnitRoleGroup } from "./empire-modal";
import { playerColor } from "./player-color";
import type { Sdl3Context } from "./sdl3";
import type { SpectatorDeltaTracker } from "./spectator-deltas";
import { type DrawTextFn, drawModalFrame, type Rgb, UI_THEME } from "./ui-theme";

export type SpectatorTab = "overview" | "units" | "diplomacy" | "graphs" | "cities" | "ai";

export type OverviewSortCol =
  | "score"
  | "cities"
  | "population"
  | "food"
  | "shields"
  | "science"
  | "netGold"
  | "gold"
  | "culture"
  | "power"
  | "land"
  | "techs"
  | "wonders";

export type SpectatorGraphMetric =
  | "score"
  | "militaryPower"
  | "science"
  | "culture"
  | "population"
  | "cities"
  | "gold"
  | "landTiles";

export type SpectatorCitySortCol = "name" | "owner" | "size" | "food" | "shields" | "science" | "gold" | "culture";

export type UnitRoleFilter = "All" | UnitRoleGroup;

export const SPECTATOR_GRAPH_METRICS: readonly { readonly id: SpectatorGraphMetric; readonly label: string }[] = [
  { id: "score", label: "Score" },
  { id: "militaryPower", label: "Power" },
  { id: "science", label: "Science" },
  { id: "culture", label: "Culture" },
  { id: "population", label: "Pop" },
  { id: "cities", label: "Cities" },
  { id: "gold", label: "Gold" },
  { id: "landTiles", label: "Land" },
];

export const UNIT_ROLE_FILTERS: readonly UnitRoleFilter[] = ["All", ...UNIT_ROLE_ORDER];

export interface SpectatorPlaybackInfo {
  readonly playing: boolean;
  readonly speedLabel: string;
  readonly povLabel: string;
  readonly canStepBack?: boolean;
}

export type SpectatorInspectorHit =
  | { readonly kind: "close" }
  | { readonly kind: "tab"; readonly tab: SpectatorTab }
  | { readonly kind: "toggle_play" }
  | { readonly kind: "step_turn" }
  | { readonly kind: "step_back" }
  | { readonly kind: "cycle_speed" }
  | { readonly kind: "sort_overview"; readonly col: OverviewSortCol }
  | { readonly kind: "select_civ"; readonly playerId: number }
  | { readonly kind: "unit_role_filter"; readonly filter: UnitRoleFilter }
  | { readonly kind: "toggle_barbarians" }
  | { readonly kind: "locate_unit_cell"; readonly playerId: number; readonly unitType: UnitTypeId }
  | { readonly kind: "select_diplo_pair"; readonly fromPlayerId: number; readonly toPlayerId: number }
  | { readonly kind: "graph_metric"; readonly metric: SpectatorGraphMetric }
  | { readonly kind: "sort_city"; readonly col: SpectatorCitySortCol }
  | { readonly kind: "center_coord"; readonly coord: HexCoord }
  | { readonly kind: "ai_select_civ"; readonly playerId: number }
  | { readonly kind: "ai_step_turn"; readonly delta: -1 | 1 }
  | { readonly kind: "ai_latest_turn" };

interface InspectorHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: SpectatorInspectorHit;
}

function shortCivName(view: PlayerView, playerId: number): string {
  if (playerId === BARBARIAN_PLAYER_ID) return "Barb";
  const p = view.players.find((x) => x.id === playerId);
  if (!p) return `Civ ${playerId}`;
  return p.nationId ? NATIONS[p.nationId].name : p.name;
}

function civRgb(view: PlayerView, playerId: number): Rgb {
  if (playerId === BARBARIAN_PLAYER_ID) return [198, 56, 64];
  return playerColor(playerId, view);
}

function attitudeTierColor(tier: AttitudeTier): Rgb {
  switch (tier) {
    case "friendly":
      return [110, 230, 155];
    case "pleased":
      return [150, 220, 245];
    case "cautious":
      return [215, 210, 150];
    case "annoyed":
      return [245, 160, 85];
    case "furious":
      return [250, 95, 95];
  }
}

function diploStateStyle(state: DiplomaticState): { label: string; bg: Rgb; border: Rgb; text: Rgb } {
  switch (state) {
    case "war":
      return { label: "WAR", bg: [86, 26, 30], border: [210, 75, 82], text: [255, 165, 165] };
    case "alliance":
      return { label: "ALY", bg: [28, 56, 102], border: [105, 175, 250], text: [185, 225, 255] };
    case "peace":
      return { label: "PCE", bg: [26, 68, 48], border: [88, 185, 128], text: [165, 240, 190] };
    case "cease_fire":
      return { label: "CSF", bg: [76, 62, 28], border: [215, 178, 82], text: [248, 225, 150] };
    case "armistice":
      return { label: "ARM", bg: [70, 54, 32], border: [196, 156, 92], text: [240, 214, 158] };
    case "no_contact":
      return { label: "--", bg: [24, 30, 42], border: [52, 64, 86], text: [100, 114, 138] };
  }
}

function formatSigned(val: number): string {
  return val >= 0 ? `+${val}` : `${val}`;
}

export function sortObserverPlayers(
  players: readonly ObserverPlayerSummary[],
  col: OverviewSortCol,
  asc: boolean,
): ObserverPlayerSummary[] {
  const dir = asc ? 1 : -1;
  return [...players].sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    let cmp = 0;
    switch (col) {
      case "score":
        cmp = a.score - b.score;
        break;
      case "cities":
        cmp = a.cities - b.cities;
        break;
      case "population":
        cmp = a.population - b.population;
        break;
      case "food":
        cmp = a.foodPerTurn - b.foodPerTurn;
        break;
      case "shields":
        cmp = a.shieldsPerTurn - b.shieldsPerTurn;
        break;
      case "science":
        cmp = a.sciencePerTurn - b.sciencePerTurn;
        break;
      case "netGold":
        cmp = a.netGoldPerTurn - b.netGoldPerTurn;
        break;
      case "gold":
        cmp = a.gold - b.gold;
        break;
      case "culture":
        cmp = a.culture - b.culture;
        break;
      case "power":
        cmp = a.militaryPower - b.militaryPower;
        break;
      case "land":
        cmp = a.landTiles - b.landTiles;
        break;
      case "techs":
        cmp = a.techCount - b.techCount;
        break;
      case "wonders":
        cmp = a.wonderCount - b.wonderCount;
        break;
    }
    return cmp !== 0 ? cmp * dir : a.playerId - b.playerId;
  });
}

export function sortObserverCities(
  cities: readonly ObserverCitySummary[],
  col: SpectatorCitySortCol,
  asc: boolean,
): ObserverCitySummary[] {
  const dir = asc ? 1 : -1;
  return [...cities].sort((a, b) => {
    let cmp = 0;
    switch (col) {
      case "name":
        cmp = a.name.localeCompare(b.name);
        break;
      case "owner":
        cmp = a.ownerId - b.ownerId;
        break;
      case "size":
        cmp = a.size - b.size;
        break;
      case "food":
        cmp = a.foodSurplus - b.foodSurplus;
        break;
      case "shields":
        cmp = a.shieldSurplus - b.shieldSurplus;
        break;
      case "science":
        cmp = a.scienceOutput - b.scienceOutput;
        break;
      case "gold":
        cmp = a.goldOutput - b.goldOutput;
        break;
      case "culture":
        cmp = a.culture - b.culture;
        break;
    }
    return cmp !== 0 ? cmp * dir : a.id - b.id;
  });
}

/**
 * Derives a fog-safe unit count matrix strictly from `view.units` when in Civ Fog POV.
 */
export function buildFogSafeUnitCounts(view: PlayerView): readonly ObserverUnitCountEntry[] {
  const map = new Map<UnitTypeId, Map<number, number>>();
  for (const u of view.units) {
    let byP = map.get(u.type);
    if (!byP) {
      byP = new Map<number, number>();
      map.set(u.type, byP);
    }
    byP.set(u.ownerId, (byP.get(u.ownerId) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([type, byP]) => {
      const countsByPlayer: Record<number, number> = {};
      let total = 0;
      for (const [pid, cnt] of [...byP.entries()].sort((a, b) => a[0] - b[0])) {
        countsByPlayer[pid] = cnt;
        total += cnt;
      }
      return { type, countsByPlayer, total };
    })
    .sort((a, b) => (b.total !== a.total ? b.total - a.total : a.type.localeCompare(b.type)));
}

/**
 * Pure headless state manager for the unified 5-tab Spectator Inspector modal.
 */
export class SpectatorInspectorState {
  open = false;
  tab: SpectatorTab = "overview";
  overviewSortCol: OverviewSortCol = "score";
  overviewSortAsc = false;
  unitRoleFilter: UnitRoleFilter = "All";
  showBarbarians = true;
  selectedDiploPair: { readonly fromPlayerId: number; readonly toPlayerId: number } | null = null;
  graphMetric: SpectatorGraphMetric = "score";
  citySortCol: SpectatorCitySortCol = "size";
  citySortAsc = false;
  scrollOffset = 0;
  /** Selected civ playerId for the AI Brain tab (null = first available traced civ). */
  aiSelectedPlayerId: number | null = null;
  /** Selected turn number for the AI Brain tab (null = latest turn in buffer). */
  aiSelectedTurn: number | null = null;
  /** Tracks last located unit index per `(playerId:unitType)` so repeated clicks cycle units. */
  private readonly unitLocateCursor = new Map<string, number>();

  openTo(tab: SpectatorTab = "overview"): void {
    this.open = true;
    this.tab = tab;
    this.scrollOffset = 0;
  }

  close(): void {
    this.open = false;
  }

  setTab(tab: SpectatorTab): void {
    this.tab = tab;
    this.scrollOffset = 0;
  }

  toggleOverviewSort(col: OverviewSortCol): void {
    if (this.overviewSortCol === col) {
      this.overviewSortAsc = !this.overviewSortAsc;
    } else {
      this.overviewSortCol = col;
      this.overviewSortAsc = false;
    }
  }

  setUnitRoleFilter(filter: UnitRoleFilter): void {
    this.unitRoleFilter = filter;
    this.scrollOffset = 0;
  }

  toggleBarbarians(): void {
    this.showBarbarians = !this.showBarbarians;
  }

  selectDiploPair(fromPlayerId: number, toPlayerId: number): void {
    if (fromPlayerId === toPlayerId) return;
    this.selectedDiploPair = { fromPlayerId, toPlayerId };
  }

  setGraphMetric(metric: SpectatorGraphMetric): void {
    this.graphMetric = metric;
  }

  toggleCitySort(col: SpectatorCitySortCol): void {
    if (this.citySortCol === col) {
      this.citySortAsc = !this.citySortAsc;
    } else {
      this.citySortCol = col;
      this.citySortAsc = col === "name" || col === "owner";
    }
  }

  scrollBy(deltaPx: number, maxScroll = 100_000): void {
    this.scrollOffset = Math.max(0, Math.min(maxScroll, this.scrollOffset + deltaPx));
  }

  selectAiCiv(playerId: number): void {
    this.aiSelectedPlayerId = playerId;
    this.scrollOffset = 0;
  }

  stepAiTurn(delta: -1 | 1, availableTurns: readonly number[]): void {
    if (availableTurns.length === 0) return;
    const curTurn = this.aiSelectedTurn ?? availableTurns[availableTurns.length - 1]!;
    const idx = availableTurns.indexOf(curTurn);
    const curIdx = idx >= 0 ? idx : availableTurns.length - 1;
    const nextIdx = Math.max(0, Math.min(availableTurns.length - 1, curIdx + delta));
    this.aiSelectedTurn = availableTurns[nextIdx] ?? null;
    this.scrollOffset = 0;
  }

  resetAiTurnLatest(): void {
    this.aiSelectedTurn = null;
    this.scrollOffset = 0;
  }

  /** Picks the next visible unit on the map matching `(playerId, unitType)` to center the camera on. */
  pickNextUnitCoord(view: PlayerView, playerId: number, unitType: UnitTypeId): HexCoord | null {
    const matches = view.units.filter((u) => u.ownerId === playerId && u.type === unitType).sort((a, b) => a.id - b.id);
    if (matches.length === 0) return null;
    const key = `${playerId}:${unitType}`;
    const idx = (this.unitLocateCursor.get(key) ?? 0) % matches.length;
    this.unitLocateCursor.set(key, idx + 1);
    const u = matches[idx]!;
    return { col: u.col, row: u.row };
  }
}

/**
 * SDL3 renderer for the unified 5-tab Spectator Inspector modal (AI Tournament & Replay Viewer).
 */
export class SpectatorInspectorRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas | null;
  private hitBoxes: InspectorHitBox[] = [];
  maxScroll = 0;

  constructor(sdl: Sdl3Context, atlas: HexemplioAtlas | null = null) {
    this.sdl = sdl;
    this.atlas = atlas;
  }

  hitTest(x: number, y: number): SpectatorInspectorHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.action;
      }
    }
    return null;
  }

  private drawBtn(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    bg: Rgb,
    border: Rgb,
    action: SpectatorInspectorHit,
    drawText: DrawTextFn,
    textRgb: Rgb = [240, 246, 255],
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 4, y, textRgb[0], textRgb[1], textRgb[2], "small", {
      maxWidth: Math.max(8, w - 8),
      align: "center",
      centerHeight: h,
      shrinkToFit: true,
    });
    this.hitBoxes.push({ x, y, w, h, action });
  }

  render(
    view: PlayerView,
    state: SpectatorInspectorState,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    deltas?: SpectatorDeltaTracker,
    playback?: SpectatorPlaybackInfo,
    decisionTraces?: ReadonlyMap<number, readonly TurnDecisionTrace[]>,
  ): void {
    this.hitBoxes = [];
    this.maxScroll = 0;
    const sdl = this.sdl;
    const omniscient = view.observerTelemetry !== undefined;

    const title = omniscient
      ? `SPECTATOR INSPECTOR  —  Turn ${view.turn}/${view.maxTurns}  [OMNISCIENT]`
      : `SPECTATOR INSPECTOR  —  Turn ${view.turn}/${view.maxTurns}  [FOG POV: ${shortCivName(view, view.self.id)}]`;

    const frame = drawModalFrame(sdl, viewportW, viewportH, 1180, 760, title, drawText, 60);
    const { mx, my, modalW, modalH } = frame;

    // Close button
    const closeX = mx + modalW - 36;
    const closeY = my + 10;
    this.drawBtn(closeX, closeY, 26, 26, "X", [92, 40, 46], [205, 115, 122], { kind: "close" }, drawText);

    // Compact live playback controls in top-right of modal header
    if (playback) {
      let bx = closeX - 10;
      const by = my + 10;
      const spdW = 82;
      bx -= spdW;
      this.drawBtn(
        bx,
        by,
        spdW,
        26,
        `Spd: ${playback.speedLabel}`,
        [40, 52, 76],
        [120, 155, 210],
        { kind: "cycle_speed" },
        drawText,
      );
      bx -= 6;
      const stepW = 54;
      bx -= stepW;
      this.drawBtn(bx, by, stepW, 26, "+1 [N]", [38, 52, 76], [110, 145, 198], { kind: "step_turn" }, drawText);
      bx -= 6;
      if (playback.canStepBack) {
        const backW = 46;
        bx -= backW;
        this.drawBtn(bx, by, backW, 26, "-1", [38, 52, 76], [110, 145, 198], { kind: "step_back" }, drawText);
        bx -= 6;
      }
      const playW = 88;
      bx -= playW;
      this.drawBtn(
        bx,
        by,
        playW,
        26,
        playback.playing ? "Pause" : "Play",
        playback.playing ? [116, 78, 34] : [38, 96, 62],
        playback.playing ? [235, 190, 95] : [115, 220, 150],
        { kind: "toggle_play" },
        drawText,
      );
    }

    // Tab bar
    const tabY = my + 56;
    const tabs: readonly { readonly id: SpectatorTab; readonly label: string }[] = [
      { id: "overview", label: "Overview [F2]" },
      { id: "units", label: "Units [F3]" },
      { id: "diplomacy", label: "Diplomacy [F4]" },
      { id: "graphs", label: "Graphs [F9]" },
      { id: "cities", label: "Cities & Wonders" },
      { id: "ai", label: "AI Brain" },
    ];
    let tx = mx + 16;
    for (const t of tabs) {
      const tw = 148;
      const active = state.tab === t.id;
      this.drawBtn(
        tx,
        tabY,
        tw,
        28,
        t.label,
        active ? [54, 78, 122] : [26, 34, 52],
        active ? UI_THEME.borderGold : [68, 86, 118],
        { kind: "tab", tab: t.id },
        drawText,
        active ? [255, 240, 185] : [195, 210, 232],
      );
      tx += tw + 8;
    }

    const contentX = mx + 16;
    const contentY = tabY + 38;
    const contentW = modalW - 32;
    const contentH = my + modalH - contentY - 14;

    if (state.tab === "overview") {
      this.renderOverviewTab(view, state, contentX, contentY, contentW, contentH, drawText, deltas);
    } else if (state.tab === "units") {
      this.renderUnitsTab(view, state, contentX, contentY, contentW, contentH, drawText);
    } else if (state.tab === "diplomacy") {
      this.renderDiplomacyTab(view, state, contentX, contentY, contentW, contentH, drawText, deltas);
    } else if (state.tab === "graphs") {
      this.renderGraphsTab(view, state, contentX, contentY, contentW, contentH, drawText);
    } else if (state.tab === "ai") {
      this.renderAiBrainTab(view, state, contentX, contentY, contentW, contentH, drawText, decisionTraces);
    } else {
      this.renderCitiesTab(view, state, contentX, contentY, contentW, contentH, drawText);
    }
  }

  private renderOverviewTab(
    view: PlayerView,
    state: SpectatorInspectorState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
    deltas?: SpectatorDeltaTracker,
  ): void {
    const sdl = this.sdl;
    const tel = view.observerTelemetry;

    if (!tel) {
      // Strictly Fog-of-War POV fallback
      drawText(
        `Fog-of-War Demographics (${shortCivName(view, view.self.id)}) — switch to Omniscient [O] for full empire breakdown`,
        x,
        y,
        220,
        195,
        125,
        "small",
        { maxWidth: w, shrinkToFit: true },
      );
      const hy = y + 26;
      sdl.setDrawColor(26, 34, 50, 255);
      sdl.fillRect(x, hy, w, 26);
      drawText("Metric", x + 10, hy + 5, 195, 212, 238, "small");
      drawText("Value", x + Math.floor(w * 0.36), hy + 5, 195, 212, 238, "small");
      drawText("Rank", x + Math.floor(w * 0.5), hy + 5, 195, 212, 238, "small");
      drawText("Best", x + Math.floor(w * 0.64), hy + 5, 140, 225, 165, "small");
      drawText("Average", x + Math.floor(w * 0.76), hy + 5, 195, 212, 238, "small");
      drawText("Worst", x + Math.floor(w * 0.88), hy + 5, 235, 140, 140, "small");

      let ry = hy + 30;
      for (let i = 0; i < view.demographics.length; i++) {
        const row = view.demographics[i]!;
        sdl.setDrawColor(i % 2 === 0 ? 20 : 25, i % 2 === 0 ? 27 : 33, i % 2 === 0 ? 40 : 48, 255);
        sdl.fillRect(x, ry, w, 28);
        drawText(row.label, x + 10, ry + 6, 232, 238, 248, "small", {
          maxWidth: Math.floor(w * 0.34),
          shrinkToFit: true,
        });
        drawText(String(row.value), x + Math.floor(w * 0.36), ry + 6, 245, 225, 145, "small");
        drawText(`#${row.rank} / ${row.totalCivs}`, x + Math.floor(w * 0.5), ry + 6, 200, 220, 248, "small");
        drawText(String(row.best), x + Math.floor(w * 0.64), ry + 6, 130, 225, 155, "small");
        drawText(String(row.average), x + Math.floor(w * 0.76), ry + 6, 195, 210, 230, "small");
        drawText(String(row.worst), x + Math.floor(w * 0.88), ry + 6, 235, 130, 130, "small");
        ry += 30;
      }

      // Public scoreboard for contacted/known players
      ry += 14;
      drawText("Known Civilizations (Public Score & Embassy Intel)", x, ry, 210, 222, 242, "small");
      ry += 22;
      for (const p of view.players.filter((pl) => !pl.isBarbarian)) {
        const dip = view.diplomacy.find((d) => d.playerId === p.id);
        if (p.id !== view.self.id && dip?.state === "no_contact") continue;
        const rgb = civRgb(view, p.id);
        sdl.setDrawColor(22, 30, 44, 255);
        sdl.fillRect(x, ry, w, 26);
        sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 255);
        sdl.fillRect(x, ry, 5, 26);
        const intel =
          p.id === view.self.id
            ? `Gov: ${GOVERNMENTS[view.self.government].name} | Gold: ${view.self.gold} | Techs: ${view.self.knownTechs.length}`
            : dip?.embassyIntel
              ? `Embassy — Gov: ${GOVERNMENTS[dip.embassyIntel.government].name} | Cities: ${dip.embassyIntel.cityCount} | Gold: ${dip.embassyIntel.gold} | Techs: ${dip.embassyIntel.knownTechs.length}`
              : "No Embassy";
        drawText(
          `${shortCivName(view, p.id)}  |  Score ${p.score}  |  ${intel}`,
          x + 12,
          ry + 5,
          225,
          234,
          248,
          "small",
          {
            maxWidth: w - 20,
            shrinkToFit: true,
          },
        );
        ry += 28;
      }
      return;
    }

    // Omniscient Full Sortable Comparison Table
    const sorted = sortObserverPlayers(tel.players, state.overviewSortCol, state.overviewSortAsc);
    const alive = sorted.filter((p) => p.alive);

    interface ColSpec {
      readonly key: OverviewSortCol | "civ" | "gov";
      readonly label: string;
      readonly frac: number;
      readonly getNum?: (p: ObserverPlayerSummary) => number;
    }

    const cols: readonly ColSpec[] = [
      { key: "civ", label: "Civilization", frac: 0.145 },
      { key: "score", label: "Score", frac: 0.08, getNum: (p) => p.score },
      { key: "cities", label: "Cit", frac: 0.045, getNum: (p) => p.cities },
      { key: "population", label: "Pop", frac: 0.048, getNum: (p) => p.population },
      { key: "food", label: "Food", frac: 0.052, getNum: (p) => p.foodPerTurn },
      { key: "shields", label: "Prod", frac: 0.052, getNum: (p) => p.shieldsPerTurn },
      { key: "science", label: "Sci/t", frac: 0.056, getNum: (p) => p.sciencePerTurn },
      { key: "netGold", label: "Gold/t", frac: 0.062, getNum: (p) => p.netGoldPerTurn },
      { key: "gold", label: "Treas", frac: 0.062, getNum: (p) => p.gold },
      { key: "culture", label: "Cult", frac: 0.062, getNum: (p) => p.culture },
      { key: "power", label: "Power", frac: 0.075, getNum: (p) => p.militaryPower },
      { key: "land", label: "Land", frac: 0.05, getNum: (p) => p.landTiles },
      { key: "techs", label: "Techs / Research", frac: 0.115, getNum: (p) => p.techCount },
      { key: "gov", label: "Gov", frac: 0.062 },
      { key: "wonders", label: "Wnd", frac: 0.034, getNum: (p) => p.wonderCount },
    ];

    // Precompute max/min per numeric column across alive civs
    const colMax = new Map<string, number>();
    const colMin = new Map<string, number>();
    for (const c of cols) {
      if (!c.getNum || alive.length === 0) continue;
      let hi = -Infinity;
      let lo = Infinity;
      for (const p of alive) {
        const v = c.getNum(p);
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
      colMax.set(c.key, hi);
      colMin.set(c.key, lo);
    }

    // Header row
    const headerH = 28;
    sdl.setDrawColor(24, 34, 52, 255);
    sdl.fillRect(x, y, w, headerH);
    sdl.setDrawColor(72, 96, 138, 255);
    sdl.drawRect(x, y, w, headerH);

    let cx = x;
    for (const c of cols) {
      const cw = Math.floor(w * c.frac);
      const isSorted = c.key === state.overviewSortCol;
      const arrow = isSorted ? (state.overviewSortAsc ? " ^" : " v") : "";
      drawText(
        `${c.label}${arrow}`,
        cx + 4,
        y,
        isSorted ? 250 : 192,
        isSorted ? 226 : 210,
        isSorted ? 135 : 236,
        "small",
        {
          maxWidth: Math.max(8, cw - 8),
          centerHeight: headerH,
          shrinkToFit: true,
        },
      );
      if (c.key !== "civ" && c.key !== "gov") {
        this.hitBoxes.push({ x: cx, y, w: cw, h: headerH, action: { kind: "sort_overview", col: c.key } });
      }
      cx += cw;
    }

    const rowH = 38;
    const listY = y + headerH + 4;
    const listH = Math.max(40, h - headerH - 4);
    const totalH = sorted.length * (rowH + 3);
    this.maxScroll = Math.max(0, totalH - listH);
    const scroll = Math.min(state.scrollOffset, this.maxScroll);

    sdl.setClipRect(x, listY, w, listH);
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i]!;
      const ry = listY + i * (rowH + 3) - scroll;
      if (ry + rowH < listY || ry > listY + listH) continue;

      const rgb = civRgb(view, p.playerId);
      const d = deltas?.getPlayerDelta(p.playerId);

      sdl.setDrawColor(
        !p.alive ? 24 : i % 2 === 0 ? 19 : 24,
        !p.alive ? 22 : i % 2 === 0 ? 26 : 32,
        !p.alive ? 28 : i % 2 === 0 ? 39 : 46,
        255,
      );
      sdl.fillRect(x, ry, w, rowH);
      sdl.setDrawColor(rgb[0], rgb[1], rgb[2], p.alive ? 255 : 110);
      sdl.fillRect(x, ry, 5, rowH);

      let rx = x;
      for (const c of cols) {
        const cw = Math.floor(w * c.frac);

        // Proportional background bar for numeric columns
        if (p.alive && c.getNum) {
          const v = c.getNum(p);
          const hi = colMax.get(c.key) ?? 0;
          if (hi > 0 && v > 0) {
            const barW = Math.max(2, Math.floor((cw - 6) * Math.min(1, v / hi)));
            sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 34);
            sdl.fillRect(rx + 3, ry + rowH - 6, barW, 4);
          }
        }

        const pickColor = (val: number, key: string): Rgb => {
          if (!p.alive) return [125, 130, 145];
          const hi = colMax.get(key);
          const lo = colMin.get(key);
          if (alive.length > 1 && hi !== undefined && val === hi && hi > 0) return [252, 224, 128];
          if (alive.length > 1 && lo !== undefined && val === lo && hi !== lo) return [232, 132, 132];
          return [225, 234, 246];
        };

        if (c.key === "civ") {
          const name = p.alive
            ? `#${i + 1} ${shortCivName(view, p.playerId)}`
            : `${shortCivName(view, p.playerId)} (Elim)`;
          drawText(name, rx + 9, ry + 5, p.alive ? 242 : 145, p.alive ? 246 : 145, p.alive ? 255 : 158, "small", {
            maxWidth: cw - 12,
            shrinkToFit: true,
          });
          drawText(`${p.totalUnits}u (${p.combatUnits} mil)`, rx + 9, ry + 21, 152, 174, 206, "small", {
            maxWidth: cw - 12,
            shrinkToFit: true,
          });
        } else if (c.key === "score") {
          const colRgb = pickColor(p.score, "score");
          drawText(String(p.score), rx + 4, ry + 5, colRgb[0], colRgb[1], colRgb[2], "small", {
            maxWidth: cw - 8,
            shrinkToFit: true,
          });
          if (d && d.score !== 0) {
            const dc: Rgb = d.score > 0 ? [115, 225, 145] : [240, 115, 115];
            drawText(formatSigned(d.score), rx + 4, ry + 20, dc[0], dc[1], dc[2], "small", {
              maxWidth: cw - 8,
              shrinkToFit: true,
            });
          }
        } else if (c.key === "power") {
          const colRgb = pickColor(p.militaryPower, "power");
          drawText(String(p.militaryPower), rx + 4, ry + 5, colRgb[0], colRgb[1], colRgb[2], "small", {
            maxWidth: cw - 8,
            shrinkToFit: true,
          });
          if (d && d.militaryPower !== 0) {
            const dc: Rgb = d.militaryPower > 0 ? [115, 225, 145] : [240, 115, 115];
            drawText(formatSigned(d.militaryPower), rx + 4, ry + 20, dc[0], dc[1], dc[2], "small", {
              maxWidth: cw - 8,
              shrinkToFit: true,
            });
          }
        } else if (c.key === "netGold") {
          const colRgb = p.netGoldPerTurn < 0 ? ([245, 120, 120] as Rgb) : pickColor(p.netGoldPerTurn, "netGold");
          drawText(formatSigned(p.netGoldPerTurn), rx + 4, ry, colRgb[0], colRgb[1], colRgb[2], "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
            shrinkToFit: true,
          });
        } else if (c.key === "culture") {
          const colRgb = pickColor(p.culture, "culture");
          drawText(String(p.culture), rx + 4, ry + 5, colRgb[0], colRgb[1], colRgb[2], "small", {
            maxWidth: cw - 8,
            shrinkToFit: true,
          });
          drawText(`+${p.culturePerTurn}/t`, rx + 4, ry + 20, 185, 150, 235, "small", {
            maxWidth: cw - 8,
            shrinkToFit: true,
          });
        } else if (c.key === "techs") {
          const colRgb = pickColor(p.techCount, "techs");
          drawText(`${p.techCount} techs`, rx + 4, ry + 5, colRgb[0], colRgb[1], colRgb[2], "small", {
            maxWidth: cw - 8,
            shrinkToFit: true,
          });
          const curTech = p.currentResearch ? `${TECHS[p.currentResearch].name} (${p.researchProgressPct}%)` : "None";
          drawText(curTech, rx + 4, ry + 20, 130, 198, 245, "small", { maxWidth: cw - 8, shrinkToFit: true });
        } else if (c.key === "gov") {
          const govName = p.anarchyTurnsLeft > 0 ? `Anarchy (${p.anarchyTurnsLeft})` : GOVERNMENTS[p.government].name;
          drawText(
            govName,
            rx + 4,
            ry,
            p.anarchyTurnsLeft > 0 ? 245 : 205,
            p.anarchyTurnsLeft > 0 ? 130 : 218,
            p.anarchyTurnsLeft > 0 ? 110 : 238,
            "small",
            {
              maxWidth: cw - 8,
              centerHeight: rowH,
              shrinkToFit: true,
            },
          );
        } else if (c.getNum) {
          const val = c.getNum(p);
          const colRgb = pickColor(val, c.key);
          drawText(String(val), rx + 4, ry, colRgb[0], colRgb[1], colRgb[2], "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
            shrinkToFit: true,
          });
        }

        rx += cw;
      }

      this.hitBoxes.push({ x, y: ry, w, h: rowH, action: { kind: "select_civ", playerId: p.playerId } });
    }
    sdl.clearClipRect();
  }

  private renderUnitsTab(
    view: PlayerView,
    state: SpectatorInspectorState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    const rawCounts = view.observerTelemetry?.unitCounts ?? buildFogSafeUnitCounts(view);

    // Filter pills row
    let fx = x;
    const filterH = 26;
    for (const f of UNIT_ROLE_FILTERS) {
      const fw = f === "All" ? 54 : f.length > 12 ? 128 : 96;
      const active = state.unitRoleFilter === f;
      this.drawBtn(
        fx,
        y,
        fw,
        filterH,
        f,
        active ? [54, 82, 128] : [26, 35, 52],
        active ? UI_THEME.borderGold : [68, 86, 118],
        { kind: "unit_role_filter", filter: f },
        drawText,
      );
      fx += fw + 6;
    }

    const barbBtnW = 122;
    this.drawBtn(
      x + w - barbBtnW,
      y,
      barbBtnW,
      filterH,
      state.showBarbarians ? "Barbarians: ON" : "Barbarians: OFF",
      state.showBarbarians ? [76, 36, 42] : [28, 36, 52],
      state.showBarbarians ? [210, 95, 102] : [72, 92, 122],
      { kind: "toggle_barbarians" },
      drawText,
    );

    // Column players: all non-barbarian civs + optional Barbarians if any barbarian units exist
    const civIds = view.players.filter((p) => !p.isBarbarian).map((p) => p.id);
    const hasBarbs = rawCounts.some((entry) => (entry.countsByPlayer[BARBARIAN_PLAYER_ID] ?? 0) > 0);
    const colPlayerIds = state.showBarbarians && hasBarbs ? [...civIds, BARBARIAN_PLAYER_ID] : civIds;

    const filteredRows = rawCounts
      .filter((entry) => state.unitRoleFilter === "All" || classifyUnitRole(entry.type) === state.unitRoleFilter)
      .filter((entry) => colPlayerIds.some((pid) => (entry.countsByPlayer[pid] ?? 0) > 0));

    const tableY = y + filterH + 10;
    const typeColW = 210;
    const totalColW = 64;
    const perCivW = Math.max(58, Math.floor((w - typeColW - totalColW) / Math.max(1, colPlayerIds.length)));

    // Header row
    const headerH = 28;
    sdl.setDrawColor(24, 34, 52, 255);
    sdl.fillRect(x, tableY, w, headerH);
    sdl.setDrawColor(72, 96, 138, 255);
    sdl.drawRect(x, tableY, w, headerH);
    drawText(
      view.observerTelemetry ? "Unit Type (click cell to locate)" : "Visible Units [FOG POV]",
      x + 8,
      tableY,
      200,
      216,
      242,
      "small",
      { maxWidth: typeColW - 12, centerHeight: headerH, shrinkToFit: true },
    );

    let hx = x + typeColW;
    for (const pid of colPlayerIds) {
      const rgb = civRgb(view, pid);
      sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 220);
      sdl.fillRect(hx + 2, tableY + 2, perCivW - 4, 3);
      drawText(shortCivName(view, pid), hx + 4, tableY + 2, 232, 240, 252, "small", {
        maxWidth: perCivW - 8,
        align: "center",
        centerHeight: headerH - 2,
        shrinkToFit: true,
      });
      hx += perCivW;
    }
    drawText("Total", hx + 4, tableY, 250, 224, 138, "small", {
      maxWidth: totalColW - 8,
      align: "center",
      centerHeight: headerH,
      shrinkToFit: true,
    });

    // Footer totals bar
    const footerH = 30;
    const listY = tableY + headerH + 2;
    const listH = Math.max(40, y + h - listY - footerH - 4);
    const rowH = 34;
    const totalH = filteredRows.length * (rowH + 2);
    this.maxScroll = Math.max(0, totalH - listH);
    const scroll = Math.min(state.scrollOffset, this.maxScroll);

    sdl.setClipRect(x, listY, w, listH);
    if (filteredRows.length === 0) {
      drawText("No active units match this filter.", x + 14, listY + 14, 155, 172, 198, "body");
    } else {
      for (let i = 0; i < filteredRows.length; i++) {
        const entry = filteredRows[i]!;
        const ry = listY + i * (rowH + 2) - scroll;
        if (ry + rowH < listY || ry > listY + listH) continue;

        const def = UNIT_TYPES[entry.type];
        sdl.setDrawColor(i % 2 === 0 ? 19 : 24, i % 2 === 0 ? 26 : 32, i % 2 === 0 ? 39 : 46, 255);
        sdl.fillRect(x, ry, w, rowH);

        // Unit sprite (Hexemplio/Amplio2)
        if (this.atlas) {
          const tag = UNIT_TAG[entry.type];
          const sp = tag ? this.atlas.getSprite(tag) : null;
          if (sp) {
            sdl.drawTexture(sp.tex, sp.rect.x, sp.rect.y, sp.rect.w, sp.rect.h, x + 4, ry + 2, 36, 30);
          }
        }
        drawText(def.name, x + 44, ry + 3, 238, 244, 252, "small", { maxWidth: typeColW - 48, shrinkToFit: true });
        drawText(`A:${def.attack} D:${def.defense} M:${def.moveRate}`, x + 44, ry + 18, 148, 170, 202, "small", {
          maxWidth: typeColW - 48,
          shrinkToFit: true,
        });

        let rowTotal = 0;
        let maxCount = 0;
        for (const pid of colPlayerIds) {
          const cnt = entry.countsByPlayer[pid] ?? 0;
          rowTotal += cnt;
          if (cnt > maxCount) maxCount = cnt;
        }

        let cx = x + typeColW;
        for (const pid of colPlayerIds) {
          const cnt = entry.countsByPlayer[pid] ?? 0;
          if (cnt > 0) {
            const rgb = civRgb(view, pid);
            sdl.setDrawColor(rgb[0], rgb[1], rgb[2], cnt === maxCount ? 56 : 28);
            sdl.fillRect(cx + 3, ry + 3, perCivW - 6, rowH - 6);
            drawText(
              String(cnt),
              cx + 4,
              ry,
              cnt === maxCount ? 255 : 225,
              cnt === maxCount ? 235 : 235,
              cnt === maxCount ? 145 : 248,
              "body",
              { maxWidth: perCivW - 8, align: "center", centerHeight: rowH, shrinkToFit: true },
            );
            this.hitBoxes.push({
              x: cx + 2,
              y: ry + 2,
              w: perCivW - 4,
              h: rowH - 4,
              action: { kind: "locate_unit_cell", playerId: pid, unitType: entry.type },
            });
          } else {
            drawText("·", cx + 4, ry, 76, 88, 110, "small", {
              maxWidth: perCivW - 8,
              align: "center",
              centerHeight: rowH,
            });
          }
          cx += perCivW;
        }

        drawText(String(rowTotal), cx + 4, ry, 250, 224, 138, "body", {
          maxWidth: totalColW - 8,
          align: "center",
          centerHeight: rowH,
          shrinkToFit: true,
        });
      }
    }
    sdl.clearClipRect();

    // Footer totals row
    const fy = y + h - footerH;
    sdl.setDrawColor(24, 34, 52, 255);
    sdl.fillRect(x, fy, w, footerH);
    sdl.setDrawColor(72, 96, 138, 255);
    sdl.drawRect(x, fy, w, footerH);
    drawText("TOTAL (Filtered)", x + 10, fy, 245, 224, 138, "small", {
      maxWidth: typeColW - 14,
      centerHeight: footerH,
      shrinkToFit: true,
    });

    let grandTotal = 0;
    let fx2 = x + typeColW;
    for (const pid of colPlayerIds) {
      let sum = 0;
      for (const entry of filteredRows) {
        sum += entry.countsByPlayer[pid] ?? 0;
      }
      grandTotal += sum;
      drawText(String(sum), fx2 + 4, fy, 232, 240, 252, "body", {
        maxWidth: perCivW - 8,
        align: "center",
        centerHeight: footerH,
        shrinkToFit: true,
      });
      fx2 += perCivW;
    }
    drawText(String(grandTotal), fx2 + 4, fy, 252, 228, 135, "body", {
      maxWidth: totalColW - 8,
      align: "center",
      centerHeight: footerH,
      shrinkToFit: true,
    });
  }

  private renderDiplomacyTab(
    view: PlayerView,
    state: SpectatorInspectorState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
    deltas?: SpectatorDeltaTracker,
  ): void {
    const sdl = this.sdl;
    const tel = view.observerTelemetry;

    if (!tel) {
      // Strictly Fog-of-War POV fallback: show only view.self's relations & attitudes
      drawText(
        `Diplomacy & Attitudes for ${shortCivName(view, view.self.id)} [FOG POV]`,
        x,
        y,
        220,
        195,
        125,
        "small",
        { maxWidth: w, shrinkToFit: true },
      );
      let ry = y + 26;
      for (const d of view.diplomacy) {
        const st = diploStateStyle(d.state);
        const tc = attitudeTierColor(d.attitude.tier);
        sdl.setDrawColor(22, 30, 44, 255);
        sdl.fillRect(x, ry, w, 46);
        sdl.setDrawColor(st.border[0], st.border[1], st.border[2], 255);
        sdl.fillRect(x, ry, 5, 46);
        drawText(
          `${shortCivName(view, d.playerId)}  |  ${st.label}${d.turnsLeft > 0 ? ` (${d.turnsLeft}t)` : ""}  |  Attitude toward ${shortCivName(view, view.self.id)}: ${d.attitude.tier.toUpperCase()} (${formatSigned(d.attitude.score)})`,
          x + 12,
          ry + 5,
          tc[0],
          tc[1],
          tc[2],
          "small",
          { maxWidth: w - 20, shrinkToFit: true },
        );
        const modText =
          d.attitude.modifiers.length > 0
            ? d.attitude.modifiers.map((m) => `${formatSigned(m.delta)} ${m.label}`).join("  ·  ")
            : "No active attitude modifiers";
        drawText(modText, x + 12, ry + 24, 175, 192, 218, "small", { maxWidth: w - 20, shrinkToFit: true });
        ry += 50;
      }
      return;
    }

    const civIds = tel.players.map((p) => p.playerId);
    const edgeMap = new Map<string, ObserverDiploEdge>();
    for (const e of tel.diplomacyMatrix) {
      edgeMap.set(`${e.fromPlayerId}:${e.toPlayerId}`, e);
    }

    // Default selected pair to the first contacted pair (or first pair)
    let sel = state.selectedDiploPair;
    if (
      !sel ||
      !civIds.includes(sel.fromPlayerId) ||
      !civIds.includes(sel.toPlayerId) ||
      sel.fromPlayerId === sel.toPlayerId
    ) {
      const firstContacted = tel.diplomacyMatrix.find((e) => e.state !== "no_contact");
      if (firstContacted) {
        sel = { fromPlayerId: firstContacted.fromPlayerId, toPlayerId: firstContacted.toPlayerId };
      } else if (civIds.length >= 2) {
        sel = { fromPlayerId: civIds[0]!, toPlayerId: civIds[1]! };
      }
    }

    // Layout: Top = N×N Directed Matrix (~58% height), Bottom = Pair Detail Inspector (~42% height)
    const detailH = Math.min(240, Math.max(165, Math.floor(h * 0.4)));
    const matrixH = h - detailH - 10;

    const labelColW = 124;
    const headerH = 26;
    const n = Math.max(1, civIds.length);
    const cellW = Math.floor((w - labelColW) / n);
    const cellH = Math.min(44, Math.max(26, Math.floor((matrixH - headerH - 4) / n)));

    drawText("From \\ To", x + 6, y, 165, 185, 214, "small", {
      maxWidth: labelColW - 10,
      centerHeight: headerH,
      shrinkToFit: true,
    });
    for (let c = 0; c < civIds.length; c++) {
      const pid = civIds[c]!;
      const cx = x + labelColW + c * cellW;
      const rgb = civRgb(view, pid);
      sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 220);
      sdl.fillRect(cx + 2, y + 1, cellW - 4, 3);
      drawText(shortCivName(view, pid), cx + 3, y + 2, 232, 240, 252, "small", {
        maxWidth: Math.max(8, cellW - 6),
        align: "center",
        centerHeight: headerH - 2,
        shrinkToFit: true,
      });
    }

    for (let r = 0; r < civIds.length; r++) {
      const fromId = civIds[r]!;
      const ry = y + headerH + 2 + r * (cellH + 2);
      const fromRgb = civRgb(view, fromId);
      sdl.setDrawColor(22, 30, 44, 255);
      sdl.fillRect(x, ry, labelColW - 4, cellH);
      sdl.setDrawColor(fromRgb[0], fromRgb[1], fromRgb[2], 235);
      sdl.fillRect(x, ry, 4, cellH);
      drawText(shortCivName(view, fromId), x + 8, ry, 234, 242, 252, "small", {
        maxWidth: labelColW - 14,
        centerHeight: cellH,
        shrinkToFit: true,
      });

      for (let c = 0; c < civIds.length; c++) {
        const toId = civIds[c]!;
        const cx = x + labelColW + c * cellW;
        if (fromId === toId) {
          sdl.setDrawColor(16, 20, 30, 255);
          sdl.fillRect(cx + 2, ry, cellW - 4, cellH);
          drawText("—", cx + 2, ry, 72, 82, 102, "small", {
            maxWidth: cellW - 4,
            align: "center",
            centerHeight: cellH,
          });
          continue;
        }

        const edge = edgeMap.get(`${fromId}:${toId}`);
        const st = diploStateStyle(edge?.state ?? "no_contact");
        const isSelected =
          sel !== null &&
          ((sel.fromPlayerId === fromId && sel.toPlayerId === toId) ||
            (sel.fromPlayerId === toId && sel.toPlayerId === fromId));

        sdl.setDrawColor(st.bg[0], st.bg[1], st.bg[2], 255);
        sdl.fillRect(cx + 2, ry, cellW - 4, cellH);
        const bRgb = isSelected ? UI_THEME.borderGold : st.border;
        sdl.setDrawColor(bRgb[0], bRgb[1], bRgb[2], 255);
        sdl.drawRect(cx + 2, ry, cellW - 4, cellH);

        if (!edge || edge.state === "no_contact") {
          drawText("--", cx + 4, ry, st.text[0], st.text[1], st.text[2], "small", {
            maxWidth: cellW - 8,
            align: "center",
            centerHeight: cellH,
          });
        } else {
          const tc = attitudeTierColor(edge.attitude.tier);
          const attDelta = deltas?.getAttitudeDelta(fromId, toId);
          const deltaSuffix = attDelta && attDelta.scoreDelta !== 0 ? ` (${formatSigned(attDelta.scoreDelta)})` : "";
          const topLine = `${st.label} ${formatSigned(edge.attitude.score)}${deltaSuffix}`;
          drawText(topLine, cx + 4, ry + 3, tc[0], tc[1], tc[2], "small", {
            maxWidth: Math.max(8, cellW - 8),
            align: "center",
            shrinkToFit: true,
          });
          if (cellH >= 32) {
            const flags = `${edge.hasEmbassy ? "E" : ""}${edge.sharesVision ? "V" : ""}`;
            const sub = flags
              ? `${edge.attitude.tier.slice(0, 4).toUpperCase()} [${flags}]`
              : edge.attitude.tier.slice(0, 6).toUpperCase();
            drawText(sub, cx + 4, ry + Math.floor(cellH / 2) + 1, st.text[0], st.text[1], st.text[2], "small", {
              maxWidth: Math.max(8, cellW - 8),
              align: "center",
              shrinkToFit: true,
            });
          }
        }

        this.hitBoxes.push({
          x: cx + 2,
          y: ry,
          w: cellW - 4,
          h: cellH,
          action: { kind: "select_diplo_pair", fromPlayerId: fromId, toPlayerId: toId },
        });
      }
    }

    // Bottom Detail Inspector for selected pair (A -> B and B -> A)
    const dy = y + matrixH + 8;
    sdl.setDrawColor(16, 22, 34, 255);
    sdl.fillRect(x, dy, w, detailH);
    sdl.setDrawColor(72, 96, 138, 255);
    sdl.drawRect(x, dy, w, detailH);

    if (!sel) {
      drawText(
        "Click any cell in the matrix to inspect directed +/- attitude modifiers.",
        x + 14,
        dy + 14,
        170,
        188,
        214,
        "small",
      );
      return;
    }

    const eAB = edgeMap.get(`${sel.fromPlayerId}:${sel.toPlayerId}`);
    const eBA = edgeMap.get(`${sel.toPlayerId}:${sel.fromPlayerId}`);
    const nameA = shortCivName(view, sel.fromPlayerId);
    const nameB = shortCivName(view, sel.toPlayerId);
    const st = diploStateStyle(eAB?.state ?? "no_contact");

    drawText(
      `${nameA}  <->  ${nameB}   |   Treaty: ${st.label}${eAB && eAB.turnsLeft > 0 ? ` (${eAB.turnsLeft}t left)` : ""}`,
      x + 12,
      dy + 8,
      250,
      228,
      142,
      "body",
      { maxWidth: w - 24, shrinkToFit: true },
    );

    const halfW = Math.floor((w - 28) / 2);
    const renderSide = (sx: number, fromName: string, toName: string, edge: ObserverDiploEdge | undefined) => {
      const sy = dy + 34;
      sdl.setDrawColor(22, 30, 46, 255);
      sdl.fillRect(sx, sy, halfW, detailH - 42);
      if (!edge || edge.state === "no_contact") {
        drawText(`${fromName} -> ${toName}: No Contact`, sx + 10, sy + 10, 145, 160, 185, "small", {
          maxWidth: halfW - 20,
          shrinkToFit: true,
        });
        return;
      }
      const tc = attitudeTierColor(edge.attitude.tier);
      const flags = `${edge.hasEmbassy ? "  [Embassy]" : ""}${edge.sharesVision ? "  [Shared Vision]" : ""}`;
      drawText(
        `${fromName} -> ${toName}: ${edge.attitude.tier.toUpperCase()} (${formatSigned(edge.attitude.score)})${flags}`,
        sx + 10,
        sy + 6,
        tc[0],
        tc[1],
        tc[2],
        "small",
        { maxWidth: halfW - 20, shrinkToFit: true },
      );

      let my = sy + 28;
      const maxY = sy + detailH - 48;
      if (edge.attitude.modifiers.length === 0) {
        drawText("No active modifiers", sx + 10, my, 150, 166, 192, "small");
      } else {
        for (const mod of edge.attitude.modifiers) {
          if (my + 16 > maxY) break;
          const mc: Rgb = mod.delta > 0 ? [125, 228, 155] : [245, 125, 125];
          drawText(`${formatSigned(mod.delta)}  ${mod.label}`, sx + 12, my, mc[0], mc[1], mc[2], "small", {
            maxWidth: halfW - 24,
            shrinkToFit: true,
          });
          my += 18;
        }
      }
    };

    renderSide(x + 10, nameA, nameB, eAB);
    renderSide(x + 18 + halfW, nameB, nameA, eBA);
  }

  private renderGraphsTab(
    view: PlayerView,
    state: SpectatorInspectorState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;

    // Metric pills
    let px = x;
    for (const m of SPECTATOR_GRAPH_METRICS) {
      const pw = 92;
      const active = state.graphMetric === m.id;
      this.drawBtn(
        px,
        y,
        pw,
        26,
        m.label,
        active ? [54, 82, 128] : [26, 35, 52],
        active ? UI_THEME.borderGold : [68, 86, 118],
        { kind: "graph_metric", metric: m.id },
        drawText,
      );
      px += pw + 6;
    }

    const legendW = 190;
    const plotX = x + 48;
    const plotY = y + 40;
    const plotW = Math.max(120, w - legendW - 64);
    const plotH = Math.max(120, h - 72);

    sdl.setDrawColor(14, 19, 30, 255);
    sdl.fillRect(plotX, plotY, plotW, plotH);
    sdl.setDrawColor(72, 94, 132, 255);
    sdl.drawRect(plotX, plotY, plotW, plotH);

    const history = view.turnHistory;
    if (history.length === 0) {
      drawText("No turn history recorded yet.", plotX + 16, plotY + 16, 165, 182, 208, "body");
      return;
    }

    const civIds = view.players.filter((p) => !p.isBarbarian).map((p) => p.id);
    const series = new Map<number, { turn: number; value: number }[]>();
    let maxVal = 1;
    const minTurn = history[0]!.turn;
    const maxTurn = Math.max(minTurn + 1, history[history.length - 1]!.turn);

    for (const rec of history) {
      for (const pt of rec.players) {
        const val = pt[state.graphMetric];
        if (val === undefined) continue;
        if (val > maxVal) maxVal = val;
        let arr = series.get(pt.playerId);
        if (!arr) {
          arr = [];
          series.set(pt.playerId, arr);
        }
        arr.push({ turn: rec.turn, value: val });
      }
    }

    // Horizontal grid lines
    for (let g = 0; g <= 4; g++) {
      const gy = plotY + Math.floor((plotH * g) / 4);
      const labelVal = Math.round(maxVal * (1 - g / 4));
      sdl.setDrawColor(36, 48, 70, 255);
      sdl.drawLine(plotX, gy, plotX + plotW, gy);
      drawText(String(labelVal), x, gy - 7, 148, 168, 198, "small", {
        maxWidth: 44,
        align: "right",
        shrinkToFit: true,
      });
    }

    // Series lines
    for (const pid of civIds) {
      const pts = series.get(pid);
      if (!pts || pts.length === 0) continue;
      const rgb = civRgb(view, pid);
      sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 255);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!;
        const b = pts[i]!;
        const x1 = plotX + Math.floor(((a.turn - minTurn) / (maxTurn - minTurn)) * plotW);
        const y1 = plotY + plotH - Math.floor((a.value / maxVal) * plotH);
        const x2 = plotX + Math.floor(((b.turn - minTurn) / (maxTurn - minTurn)) * plotW);
        const y2 = plotY + plotH - Math.floor((b.value / maxVal) * plotH);
        sdl.drawLine(x1, y1, x2, y2);
        sdl.drawLine(x1, y1 + 1, x2, y2 + 1);
      }
    }

    // X-axis labels
    drawText(`T${minTurn}`, plotX, plotY + plotH + 6, 155, 175, 205, "small");
    drawText(`T${history[history.length - 1]!.turn}`, plotX + plotW - 44, plotY + plotH + 6, 155, 175, 205, "small", {
      maxWidth: 44,
      align: "right",
    });

    // Legend on right sorted by latest value
    const lx = plotX + plotW + 14;
    let ly = plotY;
    drawText("Latest Values", lx, ly, 245, 224, 138, "small");
    ly += 22;

    const legendRows = civIds
      .map((pid) => {
        const pts = series.get(pid);
        const latest = pts && pts.length > 0 ? pts[pts.length - 1]!.value : null;
        return { pid, latest };
      })
      .sort((a, b) => (b.latest ?? -1) - (a.latest ?? -1));

    for (const row of legendRows) {
      const rgb = civRgb(view, row.pid);
      sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 255);
      sdl.fillRect(lx, ly + 4, 10, 10);
      const valText = row.latest !== null ? String(row.latest) : "?";
      drawText(`${shortCivName(view, row.pid)}`, lx + 16, ly, 232, 240, 252, "small", {
        maxWidth: legendW - 76,
        shrinkToFit: true,
      });
      drawText(valText, lx + legendW - 56, ly, 245, 226, 145, "small", {
        maxWidth: 52,
        align: "right",
        shrinkToFit: true,
      });
      ly += 24;
    }
  }

  private renderCitiesTab(
    view: PlayerView,
    state: SpectatorInspectorState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    const tel = view.observerTelemetry;

    const wondersStripH = 74;
    const tableH = h - wondersStripH - 8;

    const headerH = 26;
    sdl.setDrawColor(24, 34, 52, 255);
    sdl.fillRect(x, y, w, headerH);
    sdl.setDrawColor(72, 96, 138, 255);
    sdl.drawRect(x, y, w, headerH);

    const cols: readonly {
      readonly key: SpectatorCitySortCol | "build";
      readonly label: string;
      readonly frac: number;
    }[] = [
      { key: "name", label: "City (click to center)", frac: 0.19 },
      { key: "owner", label: "Owner", frac: 0.14 },
      { key: "size", label: "Size", frac: 0.065 },
      { key: "food", label: "Food+", frac: 0.075 },
      { key: "shields", label: "Prod+", frac: 0.075 },
      { key: "science", label: "Sci", frac: 0.075 },
      { key: "gold", label: "Gold", frac: 0.075 },
      { key: "culture", label: "Culture", frac: 0.095 },
      { key: "build", label: "Producing", frac: 0.21 },
    ];

    let hx = x;
    for (const c of cols) {
      const cw = Math.floor(w * c.frac);
      const isSorted = c.key === state.citySortCol;
      const arrow = isSorted ? (state.citySortAsc ? " ^" : " v") : "";
      drawText(
        `${c.label}${arrow}`,
        hx + 4,
        y,
        isSorted ? 250 : 196,
        isSorted ? 226 : 212,
        isSorted ? 135 : 238,
        "small",
        {
          maxWidth: cw - 8,
          centerHeight: headerH,
          shrinkToFit: true,
        },
      );
      if (c.key !== "build") {
        this.hitBoxes.push({ x: hx, y, w: cw, h: headerH, action: { kind: "sort_city", col: c.key } });
      }
      hx += cw;
    }

    const listY = y + headerH + 2;
    const listH = Math.max(40, tableH - headerH - 2);
    const rowH = 28;

    const cities: readonly ObserverCitySummary[] = tel
      ? sortObserverCities(tel.cities, state.citySortCol, state.citySortAsc)
      : sortObserverCities(
          view.cities.map((c) => ({
            id: c.id,
            name: c.name,
            ownerId: c.ownerId,
            col: c.col,
            row: c.row,
            size: c.size,
            foodSurplus: c.ownDetails?.summary.foodSurplus ?? 0,
            shieldSurplus: c.ownDetails?.summary.shieldSurplus ?? 0,
            scienceOutput: c.ownDetails?.summary.scienceOutput ?? 0,
            goldOutput: c.ownDetails?.summary.goldOutput ?? 0,
            culture: c.ownDetails?.culture ?? 0,
            culturePerTurn: c.ownDetails?.summary.culturePerTurn ?? 0,
            production: c.ownDetails?.production ?? { kind: "unit", id: "warriors" },
            turnsToComplete: null,
            wonders: [],
            inDisorder: c.ownDetails?.inDisorder ?? false,
            celebrating: c.ownDetails?.celebrating ?? false,
          })),
          state.citySortCol,
          state.citySortAsc,
        );

    const totalH = cities.length * (rowH + 2);
    this.maxScroll = Math.max(0, totalH - listH);
    const scroll = Math.min(state.scrollOffset, this.maxScroll);

    sdl.setClipRect(x, listY, w, listH);
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i]!;
      const ry = listY + i * (rowH + 2) - scroll;
      if (ry + rowH < listY || ry > listY + listH) continue;

      const rgb = civRgb(view, c.ownerId);
      const hasDetails = tel !== undefined || view.cities.find((vc) => vc.id === c.id)?.ownDetails !== undefined;

      sdl.setDrawColor(i % 2 === 0 ? 19 : 24, i % 2 === 0 ? 26 : 32, i % 2 === 0 ? 39 : 46, 255);
      sdl.fillRect(x, ry, w, rowH);
      sdl.setDrawColor(rgb[0], rgb[1], rgb[2], 235);
      sdl.fillRect(x, ry, 4, rowH);

      let rx = x;
      for (const col of cols) {
        const cw = Math.floor(w * col.frac);
        if (col.key === "name") {
          const suffix = c.inDisorder ? " [!]" : c.celebrating ? " [*]" : "";
          drawText(
            `${c.name}${suffix}`,
            rx + 8,
            ry,
            c.inDisorder ? 245 : 236,
            c.inDisorder ? 120 : 242,
            c.inDisorder ? 120 : 252,
            "small",
            {
              maxWidth: cw - 12,
              centerHeight: rowH,
              shrinkToFit: true,
            },
          );
        } else if (col.key === "owner") {
          drawText(shortCivName(view, c.ownerId), rx + 4, ry, rgb[0], rgb[1], rgb[2], "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
            shrinkToFit: true,
          });
        } else if (col.key === "size") {
          drawText(String(c.size), rx + 4, ry, 248, 230, 150, "small", { maxWidth: cw - 8, centerHeight: rowH });
        } else if (col.key === "food") {
          drawText(hasDetails ? formatSigned(c.foodSurplus) : "?", rx + 4, ry, 145, 225, 155, "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
          });
        } else if (col.key === "shields") {
          drawText(hasDetails ? formatSigned(c.shieldSurplus) : "?", rx + 4, ry, 185, 208, 240, "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
          });
        } else if (col.key === "science") {
          drawText(hasDetails ? String(c.scienceOutput) : "?", rx + 4, ry, 120, 200, 248, "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
          });
        } else if (col.key === "gold") {
          drawText(hasDetails ? String(c.goldOutput) : "?", rx + 4, ry, 248, 215, 115, "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
          });
        } else if (col.key === "culture") {
          drawText(hasDetails ? `${c.culture} (+${c.culturePerTurn})` : "?", rx + 4, ry, 200, 160, 242, "small", {
            maxWidth: cw - 8,
            centerHeight: rowH,
            shrinkToFit: true,
          });
        } else {
          if (hasDetails) {
            const prodName =
              c.production.kind === "unit" ? UNIT_TYPES[c.production.id].name : BUILDINGS[c.production.id].name;
            const eta = c.turnsToComplete !== null ? ` (${c.turnsToComplete}t)` : "";
            drawText(`${prodName}${eta}`, rx + 4, ry, 215, 225, 242, "small", {
              maxWidth: cw - 8,
              centerHeight: rowH,
              shrinkToFit: true,
            });
          } else {
            drawText("?", rx + 4, ry, 120, 132, 152, "small", { maxWidth: cw - 8, centerHeight: rowH });
          }
        }
        rx += cw;
      }

      this.hitBoxes.push({
        x,
        y: ry,
        w,
        h: rowH,
        action: { kind: "center_coord", coord: { col: c.col, row: c.row } },
      });
    }
    sdl.clearClipRect();

    // Small Wonders strip at bottom
    const wy = y + tableH + 8;
    sdl.setDrawColor(16, 22, 34, 255);
    sdl.fillRect(x, wy, w, wondersStripH);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 180);
    sdl.drawRect(x, wy, w, wondersStripH);
    const builtList: Array<{ id: keyof typeof BUILDINGS; ownerId: number }> = [];
    for (const c of cities) {
      for (const wId of c.wonders) {
        builtList.push({ id: wId, ownerId: c.ownerId });
      }
    }
    drawText(`SMALL WONDERS (${builtList.length})`, x + 10, wy + 6, 250, 226, 135, "small");

    if (builtList.length === 0) {
      drawText("No Small Wonders have been constructed yet.", x + 10, wy + 30, 148, 166, 192, "small");
    } else {
      const summary = builtList
        .map((bw) => `${BUILDINGS[bw.id].name} (${shortCivName(view, bw.ownerId)})`)
        .join("   ·   ");
      drawText(summary, x + 10, wy + 30, 225, 234, 248, "small", {
        maxWidth: w - 20,
        shrinkToFit: true,
      });
    }
  }

  private renderAiBrainTab(
    view: PlayerView,
    state: SpectatorInspectorState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
    decisionTraces?: ReadonlyMap<number, readonly TurnDecisionTrace[]>,
  ): void {
    const sdl = this.sdl;
    if (!decisionTraces || decisionTraces.size === 0) {
      drawText(
        "AI Decision Traces are only available during live AI Tournament sessions (not static replays).",
        x + 12,
        y + 18,
        165,
        182,
        208,
        "small",
      );
      return;
    }

    const civIds = [...decisionTraces.keys()].sort((a, b) => a - b);
    const selectedPid =
      state.aiSelectedPlayerId !== null && decisionTraces.has(state.aiSelectedPlayerId)
        ? state.aiSelectedPlayerId
        : (civIds[0] ?? 1);
    const traces = decisionTraces.get(selectedPid) ?? [];

    // Top control strip: Civ selector pills + turn scrubber
    const barH = 34;
    sdl.setDrawColor(18, 24, 38, 255);
    sdl.fillRect(x, y, w, barH);
    sdl.setDrawColor(62, 78, 108, 255);
    sdl.drawRect(x, y, w, barH);

    let cx = x + 8;
    for (const pid of civIds) {
      const active = pid === selectedPid;
      const rgb = civRgb(view, pid);
      const pillW = Math.min(116, Math.max(76, Math.floor((w - 280) / Math.max(1, civIds.length)) - 6));
      this.drawBtn(
        cx,
        y + 4,
        pillW,
        26,
        shortCivName(view, pid),
        active ? [Math.round(rgb[0] * 0.4), Math.round(rgb[1] * 0.4), Math.round(rgb[2] * 0.4)] : [26, 34, 52],
        active ? UI_THEME.borderGold : rgb,
        { kind: "ai_select_civ", playerId: pid },
        drawText,
        active ? [255, 248, 220] : [205, 218, 238],
      );
      cx += pillW + 6;
    }

    // Turn scrubber on right side of bar
    const latestTrace = traces.length > 0 ? traces[traces.length - 1]! : null;
    const activeTrace =
      state.aiSelectedTurn !== null
        ? (traces.find((t) => t.turn === state.aiSelectedTurn) ?? latestTrace)
        : latestTrace;

    let rx = x + w - 8;
    const latestW = 58;
    rx -= latestW;
    this.drawBtn(rx, y + 4, latestW, 26, "Latest", [36, 52, 78], [115, 148, 200], { kind: "ai_latest_turn" }, drawText);
    rx -= 6;
    const nextW = 34;
    rx -= nextW;
    this.drawBtn(
      rx,
      y + 4,
      nextW,
      26,
      ">",
      [36, 52, 78],
      [115, 148, 200],
      { kind: "ai_step_turn", delta: 1 },
      drawText,
    );
    rx -= 6;
    const turnW = 74;
    rx -= turnW;
    const turnLabel = activeTrace ? `Turn ${activeTrace.turn}` : "No data";
    drawText(turnLabel, rx, y + 4, 250, 226, 135, "small", { maxWidth: turnW, align: "center", centerHeight: 26 });
    rx -= 6;
    const prevW = 34;
    rx -= prevW;
    this.drawBtn(
      rx,
      y + 4,
      prevW,
      26,
      "<",
      [36, 52, 78],
      [115, 148, 200],
      { kind: "ai_step_turn", delta: -1 },
      drawText,
    );

    if (!activeTrace) {
      drawText(
        "Step at least 1 turn to inspect StrategicAgent decisions.",
        x + 12,
        y + barH + 18,
        165,
        182,
        208,
        "small",
      );
      return;
    }

    // Scrollable 2-column trace body
    const bodyY = y + barH + 8;
    const bodyH = Math.max(80, h - barH - 8);
    const colGap = 12;
    const leftW = Math.floor((w - colGap) * 0.46);
    const rightW = w - colGap - leftW;
    const leftX = x;
    const rightX = x + leftW + colGap;

    sdl.setClipRect(x, bodyY, w, bodyH);

    let ly = bodyY - state.scrollOffset;
    const drawSectionHeader = (sx: number, sy: number, sw: number, title: string): number => {
      sdl.setDrawColor(28, 38, 58, 255);
      sdl.fillRect(sx, sy, sw, 22);
      sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 140);
      sdl.drawRect(sx, sy, sw, 22);
      drawText(title, sx + 8, sy + 3, 250, 226, 135, "small");
      return sy + 28;
    };

    // Left Col 1: Macro Posture & Victory Goal
    ly = drawSectionHeader(leftX, ly, leftW, `MACRO POSTURE & GOAL   (${activeTrace.computeMs.toFixed(1)} ms)`);
    drawText(
      `Posture: ${activeTrace.posture.toUpperCase()}   |   Victory Goal: ${activeTrace.victoryGoal.toUpperCase()}`,
      leftX + 8,
      ly,
      235,
      242,
      252,
      "small",
    );
    ly += 20;
    if (activeTrace.postureReasons.length > 0) {
      drawText(`Reasons: ${activeTrace.postureReasons.join(", ")}`, leftX + 8, ly, 168, 188, 214, "small", {
        maxWidth: leftW - 16,
        shrinkToFit: true,
      });
      ly += 20;
    }
    ly += 8;

    // Left Col 2: Tech Selection Top-N
    ly = drawSectionHeader(leftX, ly, leftW, "TECH SELECTION (TOP CANDIDATES)");
    if (!activeTrace.tech) {
      drawText("Research unchanged this turn.", leftX + 8, ly, 150, 168, 194, "small");
      ly += 22;
    } else {
      drawText(`Chosen: ${activeTrace.tech.chosen ?? "None"}`, leftX + 8, ly, 128, 232, 165, "small");
      ly += 20;
      const maxScore = Math.max(1, ...activeTrace.tech.topCandidates.map((c) => Math.abs(c.score)));
      for (const cand of activeTrace.tech.topCandidates) {
        const barW = Math.max(4, Math.round((Math.max(0, cand.score) / maxScore) * (leftW - 190)));
        sdl.setDrawColor(48, 108, 168, 180);
        sdl.fillRect(leftX + 178, ly + 3, barW, 11);
        drawText(cand.label, leftX + 10, ly, 222, 232, 245, "small", { maxWidth: 162, shrinkToFit: true });
        drawText(cand.score.toFixed(1), leftX + leftW - 44, ly, 200, 220, 242, "small");
        ly += 18;
      }
    }
    ly += 10;

    // Left Col 3: War Plan & Anti-Runaway
    ly = drawSectionHeader(leftX, ly, leftW, "WAR PLAN & TARGET SCORES");
    if (activeTrace.warPlan.runawayPlayerId !== null) {
      drawText(
        `Runaway Leader Detected: ${shortCivName(view, activeTrace.warPlan.runawayPlayerId)} (Coalition Active)`,
        leftX + 8,
        ly,
        248,
        155,
        105,
        "small",
      );
      ly += 20;
    }
    if (activeTrace.warPlan.activeFronts.length === 0) {
      drawText("Active Fronts: None (Peacetime)", leftX + 8, ly, 155, 175, 200, "small");
      ly += 20;
    } else {
      for (const f of activeTrace.warPlan.activeFronts) {
        drawText(
          `Front vs ${shortCivName(view, f.targetPlayerId)}: ${f.role.toUpperCase()} / ${f.phase} @ (${f.objective})`,
          leftX + 8,
          ly,
          240,
          192,
          135,
          "small",
          { maxWidth: leftW - 16, shrinkToFit: true },
        );
        ly += 18;
      }
    }
    for (const tc of activeTrace.warPlan.targetScores) {
      drawText(
        `  ${tc.label} — score ${tc.score.toFixed(1)}${tc.reason ? ` (${tc.reason})` : ""}`,
        leftX + 8,
        ly,
        195,
        212,
        235,
        "small",
        { maxWidth: leftW - 16, shrinkToFit: true },
      );
      ly += 18;
    }

    // Right Col 1: City Production Top-N
    let ry = bodyY - state.scrollOffset;
    ry = drawSectionHeader(rightX, ry, rightW, `CITY PRODUCTION DECISIONS (${activeTrace.production.length})`);
    if (activeTrace.production.length === 0) {
      drawText("No owned cities this turn.", rightX + 8, ry, 150, 168, 194, "small");
      ry += 22;
    } else {
      for (const cp of activeTrace.production) {
        drawText(`${cp.cityName} [${cp.role}/${cp.focus}] -> ${cp.chosen}`, rightX + 8, ry, 245, 235, 190, "small", {
          maxWidth: rightW - 16,
          shrinkToFit: true,
        });
        ry += 17;
        if (cp.topCandidates.length > 0) {
          const runnerStr = cp.topCandidates
            .slice(0, 3)
            .map((c) => `${c.label}:${c.score.toFixed(1)}${c.reason ? `(${c.reason})` : ""}`)
            .join(" | ");
          drawText(`   ${runnerStr}`, rightX + 8, ry, 165, 185, 212, "small", {
            maxWidth: rightW - 16,
            shrinkToFit: true,
          });
          ry += 17;
        }
      }
    }
    ry += 10;

    // Right Col 2: Diplomacy Actions & Incoming Evaluations
    ry = drawSectionHeader(rightX, ry, rightW, `DIPLOMACY DECISIONS (${activeTrace.diplomacy.length})`);
    if (activeTrace.diplomacy.length === 0) {
      drawText("No diplomatic proposals or treaty evaluations this turn.", rightX + 8, ry, 150, 168, 194, "small");
      ry += 20;
    } else {
      for (const d of activeTrace.diplomacy) {
        const badge = d.accepted === undefined ? d.kind.toUpperCase() : d.accepted ? "ACCEPT" : "REJECT";
        const color: Rgb =
          d.accepted === true
            ? [120, 232, 155]
            : d.accepted === false
              ? [235, 130, 130]
              : d.kind === "war"
                ? [248, 115, 105]
                : [165, 212, 248];
        const netStr = d.netValue !== undefined ? ` [net ${d.netValue >= 0 ? "+" : ""}${d.netValue}g]` : "";
        drawText(
          `[${badge}] ${shortCivName(view, d.partnerId)}: ${d.summary}${netStr}`,
          rightX + 8,
          ry,
          color[0],
          color[1],
          color[2],
          "small",
          { maxWidth: rightW - 16, shrinkToFit: true },
        );
        ry += 18;
      }
    }

    sdl.clearClipRect();
    const totalContentH = Math.max(ly - (bodyY - state.scrollOffset), ry - (bodyY - state.scrollOffset)) + 16;
    this.maxScroll = Math.max(0, totalContentH - bodyH);
  }
}
