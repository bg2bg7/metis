import type { CityView, EffectiveUnitPlan, PlayerView, ProductionTarget, UnitView } from "@metis/engine";
import {
  BUILDINGS,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  isAirClass,
  isSeaClass,
  NATIONS,
  type NationId,
  SINGLE_MOVE,
  UNIT_TYPES,
  type UnitTypeId,
} from "@metis/shared";
import { type HexemplioAtlas, UNIT_TAG } from "./atlas";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, drawModalFrame, measureText } from "./ui-theme";

export type EmpireModalTab = "cities" | "military" | "demographics" | "graphs";
export type CitySortCol = "name" | "size" | "food" | "shields" | "trade" | "science" | "gold" | "culture" | "turns";
export type GraphMetricId = "score" | "militaryPower" | "science" | "culture" | "population";

export type UnitRoleGroup = "Infantry" | "Mounted / Armor" | "Siege" | "Naval" | "Air / Missile" | "Civilian / Support";

export const UNIT_ROLE_ORDER: readonly UnitRoleGroup[] = [
  "Infantry",
  "Mounted / Armor",
  "Siege",
  "Naval",
  "Air / Missile",
  "Civilian / Support",
];

export const GRAPH_METRICS: readonly { readonly id: GraphMetricId; readonly label: string }[] = [
  { id: "score", label: "Score" },
  { id: "militaryPower", label: "Power" },
  { id: "science", label: "Science" },
  { id: "culture", label: "Culture" },
  { id: "population", label: "Population" },
];

export type EmpireModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "tab"; readonly tab: EmpireModalTab }
  | { readonly kind: "sort_city"; readonly col: CitySortCol }
  | { readonly kind: "open_city"; readonly cityId: number }
  | { readonly kind: "cycle_focus"; readonly cityId: number }
  | { readonly kind: "toggle_unit_type"; readonly unitType: UnitTypeId }
  | { readonly kind: "center_unit_id"; readonly unitId: number }
  | { readonly kind: "graph_metric"; readonly metric: GraphMetricId };

export interface EmpireModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: EmpireModalHit;
}

const FALLBACK_COLORS: readonly [number, number, number][] = [
  [85, 165, 255],
  [245, 95, 95],
  [90, 215, 130],
  [245, 200, 75],
  [200, 125, 245],
  [95, 225, 225],
];

function getPlayerRgb(playerId: number, view: PlayerView): [number, number, number] {
  const info = view.players.find((p) => p.id === playerId);
  if (info?.nationId) {
    const n = NATIONS[info.nationId];
    if (n) return [n.color[0], n.color[1], n.color[2]];
  }
  return FALLBACK_COLORS[Math.max(0, playerId - 1) % FALLBACK_COLORS.length]!;
}

/**
 * Classifies any unit into a Military Advisor role group strictly from `@metis/shared` stats.
 */
export function classifyUnitRole(unitTypeId: UnitTypeId): UnitRoleGroup {
  const def = UNIT_TYPES[unitTypeId];
  if (isAirClass(def.unitClass)) return "Air / Missile";
  if (isSeaClass(def.unitClass)) return "Naval";
  if (def.bombardRate > 0) return "Siege";
  if (def.attack === 0 && def.defense <= 1) return "Civilian / Support";
  if (def.moveRate >= 4 && def.attack >= 2) return "Mounted / Armor";
  return "Infantry";
}

function productionInfo(target: ProductionTarget, nationId: NationId | null): { name: string; cost: number } {
  if (target.kind === "unit") {
    return { name: UNIT_TYPES[target.id].name, cost: getEffectiveUnitBuildCost(target.id, nationId) };
  }
  return { name: BUILDINGS[target.id].name, cost: getEffectiveBuildingBuildCost(target.id, nationId) };
}

function cityTurnsLeft(city: CityView, nationId: NationId | null): number {
  const d = city.ownDetails;
  if (!d) return 9999;
  if (d.production.kind === "building" && BUILDINGS[d.production.id].isCapitalization) return 9998;
  const cost = productionInfo(d.production, nationId).cost;
  const rem = Math.max(0, cost - d.shieldStock);
  if (rem <= 0) return 1;
  if (d.summary.shieldSurplus <= 0) return 9999;
  return Math.ceil(rem / d.summary.shieldSurplus);
}

export function sortOwnCities(
  cities: readonly CityView[],
  col: CitySortCol,
  asc: boolean,
  nationId: NationId | null,
): CityView[] {
  const copy = [...cities];
  const dir = asc ? 1 : -1;
  copy.sort((a, b) => {
    const da = a.ownDetails;
    const db = b.ownDetails;
    let cmp = 0;
    switch (col) {
      case "name":
        cmp = a.name.localeCompare(b.name);
        break;
      case "size":
        cmp = a.size - b.size;
        break;
      case "food":
        cmp = (da?.summary.foodSurplus ?? 0) - (db?.summary.foodSurplus ?? 0);
        break;
      case "shields":
        cmp = (da?.summary.shieldSurplus ?? 0) - (db?.summary.shieldSurplus ?? 0);
        break;
      case "trade":
        cmp = (da?.summary.tradeOutput ?? 0) - (db?.summary.tradeOutput ?? 0);
        break;
      case "science":
        cmp = (da?.summary.scienceOutput ?? 0) - (db?.summary.scienceOutput ?? 0);
        break;
      case "gold":
        cmp = (da?.summary.goldOutput ?? 0) - (db?.summary.goldOutput ?? 0);
        break;
      case "culture":
        cmp = (da?.culture ?? 0) - (db?.culture ?? 0);
        break;
      case "turns":
        cmp = cityTurnsLeft(a, nationId) - cityTurnsLeft(b, nationId);
        break;
    }
    return cmp !== 0 ? cmp * dir : a.id - b.id;
  });
  return copy;
}

/**
 * Human-readable status for a unit in the Military tab.
 * Returns `"Idle"` if and only if the unit satisfies the same idle predicate as
 * `ClientController.getIdleUnits()` (moves left, not cargo, no worker task,
 * not fortified, no standing order, and no drafted order).
 */
export function getUnitStatusLabel(u: UnitView, unitPlans?: ReadonlyMap<number, EffectiveUnitPlan>): string {
  if (u.transportId != null) return "Cargo";
  if (u.workerTask) return `${u.workerTask.kind} (${u.workerTask.turnsRemaining}t)`;
  if (u.fortified) return "Fortified";
  if (u.standingOrder?.autoMode) return `Auto: ${u.standingOrder.autoMode}`;
  if (u.standingOrder) return "Orders";
  const plan = unitPlans?.get(u.id);
  if (plan) {
    if (plan.autoMode) return `Planned: Auto ${plan.autoMode}`;
    if (plan.action) return `Planned: ${plan.action.kind}`;
    if (plan.path.length > 0) return "Planned: Move";
    return "Planned";
  }
  if (u.movesLeft <= 0) return "No moves";
  return "Idle";
}

/**
 * Pure headless state manager for the unified Empire Advisor, Demographics & Graphs modal.
 */
export class EmpireModalState {
  open = false;
  tab: EmpireModalTab = "cities";
  citySortCol: CitySortCol = "size";
  citySortAsc = false;
  graphMetric: GraphMetricId = "score";
  scrollOffset = 0;
  readonly expandedUnitTypes = new Set<UnitTypeId>();

  isUnitTypeExpanded(typeId: UnitTypeId): boolean {
    return this.expandedUnitTypes.has(typeId);
  }

  toggleUnitTypeExpanded(typeId: UnitTypeId): void {
    if (!this.expandedUnitTypes.delete(typeId)) this.expandedUnitTypes.add(typeId);
  }

  openTo(tab: EmpireModalTab = "cities"): void {
    this.open = true;
    this.tab = tab;
    this.scrollOffset = 0;
    this.expandedUnitTypes.clear();
  }

  close(): void {
    this.open = false;
    this.expandedUnitTypes.clear();
  }

  setTab(tab: EmpireModalTab): void {
    this.tab = tab;
    this.scrollOffset = 0;
  }

  toggleCitySort(col: CitySortCol): void {
    if (this.citySortCol === col) {
      this.citySortAsc = !this.citySortAsc;
    } else {
      this.citySortCol = col;
      this.citySortAsc = col === "name" || col === "turns";
    }
  }

  setGraphMetric(metric: GraphMetricId): void {
    this.graphMetric = metric;
  }

  scrollBy(deltaPx: number, maxScroll = 100000): void {
    this.scrollOffset = Math.max(0, Math.min(maxScroll, this.scrollOffset + deltaPx));
  }
}

export class EmpireModalRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas;
  hitBoxes: EmpireModalHitBox[] = [];
  maxScroll = 0;

  constructor(sdl: Sdl3Context, atlas: HexemplioAtlas) {
    this.sdl = sdl;
    this.atlas = atlas;
  }

  hitTest(x: number, y: number): EmpireModalHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        return box.action;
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
    bg: [number, number, number],
    border: [number, number, number],
    action: EmpireModalHit,
    drawText: DrawTextFn,
    textColor: [number, number, number] = [240, 245, 255],
    _textOffsetX = 8,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 5, y, textColor[0], textColor[1], textColor[2], "small", {
      maxWidth: Math.max(8, w - 10),
      align: "center",
      centerHeight: h,
    });
    this.hitBoxes.push({ x, y, w, h, action });
  }

  render(
    view: PlayerView,
    state: EmpireModalState,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    observerMode = false,
    unitPlans?: ReadonlyMap<number, EffectiveUnitPlan>,
  ): void {
    this.hitBoxes = [];
    this.maxScroll = 0;
    const sdl = this.sdl;

    // In Replay Observer POV, clamp tab to Demographics or Graphs
    if (observerMode && (state.tab === "cities" || state.tab === "military")) {
      state.tab = "graphs";
    }

    const title = observerMode
      ? `World Analytics & History  (Turn ${view.turn} — Observer)`
      : `Empire Advisors & Analytics  (Turn ${view.turn})`;
    const { mx, my, modalW, modalH } = drawModalFrame(sdl, viewportW, viewportH, 1520, 940, title, drawText);

    // Close button
    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    this.drawBtn(
      closeX,
      my + 10,
      closeW,
      26,
      "Close [Esc]",
      [110, 42, 46],
      [220, 120, 125],
      { kind: "close" },
      drawText,
      [255, 235, 235],
      10,
    );

    // Tab bar
    const allTabs: readonly { readonly id: EmpireModalTab; readonly label: string }[] = observerMode
      ? [
          { id: "graphs", label: "Graphs [F9]" },
          { id: "demographics", label: "Demographics" },
        ]
      : [
          { id: "cities", label: "Cities [F2]" },
          { id: "military", label: "Military" },
          { id: "demographics", label: "Demographics [F9]" },
          { id: "graphs", label: "Graphs" },
        ];

    const tabY = my + 46;
    let tx = mx + 16;
    for (const t of allTabs) {
      const tw = Math.max(108, Math.ceil(measureText(drawText, t.label, "small").w) + 24);
      const active = state.tab === t.id;
      this.drawBtn(
        tx,
        tabY,
        tw,
        28,
        t.label,
        active ? [46, 76, 122] : [26, 34, 50],
        active ? [145, 200, 255] : [68, 86, 118],
        { kind: "tab", tab: t.id },
        drawText,
        active ? [252, 240, 185] : [195, 212, 235],
        12,
      );
      tx += tw + 8;
    }

    sdl.setDrawColor(62, 80, 110, 255);
    sdl.drawLine(mx + 14, tabY + 34, mx + modalW - 14, tabY + 34);

    const bodyX = mx + 16;
    const bodyY = tabY + 42;
    const bodyW = modalW - 32;
    const bodyH = modalH - (bodyY - my) - 16;

    switch (state.tab) {
      case "cities":
        this.renderCitiesTab(view, state, bodyX, bodyY, bodyW, bodyH, drawText);
        break;
      case "military":
        this.renderMilitaryTab(view, state, bodyX, bodyY, bodyW, bodyH, drawText, unitPlans);
        break;
      case "demographics":
        this.renderDemographicsTab(view, bodyX, bodyY, bodyW, bodyH, drawText);
        break;
      case "graphs":
        this.renderGraphsTab(view, state, bodyX, bodyY, bodyW, bodyH, observerMode, drawText);
        break;
    }
  }

  private renderCitiesTab(
    view: PlayerView,
    state: EmpireModalState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    const selfNationId = view.players.find((p) => p.id === view.self.id)?.nationId ?? null;
    const ownCities = view.cities.filter((c) => c.ownerId === view.self.id && c.ownDetails);
    const sorted = sortOwnCities(ownCities, state.citySortCol, state.citySortAsc, selfNationId);

    // Totals strip
    let totalPop = 0;
    let totalFood = 0;
    let totalProd = 0;
    let totalSci = 0;
    let totalGold = 0;
    let disorderCount = 0;
    for (const c of ownCities) {
      totalPop += c.size;
      totalFood += c.ownDetails!.summary.foodSurplus;
      totalProd += c.ownDetails!.summary.shieldSurplus;
      totalSci += c.ownDetails!.summary.scienceOutput;
      totalGold += c.ownDetails!.summary.goldOutput;
      if (c.ownDetails!.inDisorder) disorderCount += 1;
    }
    const hintText = "Click header to sort | Click city to open | Click Focus to cycle";
    const hintW = Math.min(Math.floor(w * 0.42), Math.ceil(measureText(drawText, hintText, "small").w) + 4);
    drawText(
      `Cities: ${ownCities.length}  |  Pop: ${totalPop}  |  Food Surp: ${totalFood >= 0 ? "+" : ""}${totalFood}  |  Prod: +${totalProd}  |  Sci: +${totalSci}  |  Gold: +${totalGold}${disorderCount > 0 ? `  |  Disorder: ${disorderCount}!` : ""}`,
      x,
      y,
      205,
      222,
      244,
      "small",
      { maxWidth: Math.max(120, w - hintW - 16) },
    );
    drawText(hintText, x + w - hintW, y, 145, 170, 200, "small", { maxWidth: hintW, align: "right" });

    const headerY = y + 24;
    const cols: Array<{ col: CitySortCol; label: string; ox: number; cw: number }> = [
      { col: "name", label: "City", ox: 0, cw: 170 },
      { col: "size", label: "Pop", ox: 172, cw: 48 },
      { col: "food", label: "Food", ox: 222, cw: 56 },
      { col: "shields", label: "Prod", ox: 280, cw: 56 },
      { col: "trade", label: "Trd", ox: 338, cw: 52 },
      { col: "science", label: "Sci", ox: 392, cw: 54 },
      { col: "gold", label: "Gold", ox: 448, cw: 56 },
      { col: "culture", label: "Cul", ox: 506, cw: 56 },
      { col: "turns", label: "Build (Turns)", ox: 676, cw: Math.max(180, w - 676) },
    ];

    sdl.setDrawColor(28, 38, 58, 255);
    sdl.fillRect(x, headerY, w, 24);
    for (const c of cols) {
      const arrow = state.citySortCol === c.col ? (state.citySortAsc ? " ^" : " v") : "";
      drawText(`${c.label}${arrow}`, x + c.ox + 6, headerY + 4, 245, 224, 145);
      this.hitBoxes.push({ x: x + c.ox, y: headerY, w: c.cw, h: 24, action: { kind: "sort_city", col: c.col } });
    }
    drawText("Focus", x + 568, headerY + 4, 245, 224, 145);

    const listY = headerY + 28;
    const listH = h - (listY - y);
    const rowH = 30;
    this.maxScroll = Math.max(0, sorted.length * rowH - listH);
    state.scrollOffset = Math.max(0, Math.min(this.maxScroll, state.scrollOffset));

    sdl.setClipRect(x, listY, w, listH);
    if (sorted.length === 0) {
      drawText("No cities founded yet.", x + 10, listY + 12, 160, 175, 198);
      sdl.clearClipRect();
      return;
    }

    let ry = listY - state.scrollOffset;
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i]!;
      const d = c.ownDetails!;
      if (ry + rowH >= listY && ry <= listY + listH) {
        const bg = d.inDisorder ? [58, 28, 34] : i % 2 === 0 ? [24, 32, 48] : [20, 27, 41];
        sdl.setDrawColor(bg[0]!, bg[1]!, bg[2]!, 255);
        sdl.fillRect(x, ry, w, rowH - 2);
        sdl.setDrawColor(50, 66, 94, 255);
        sdl.drawRect(x, ry, w, rowH - 2);

        const statusBadge = d.inDisorder ? " [!]" : d.celebrating ? " [*]" : "";
        drawText(
          `${c.name}${statusBadge}`,
          x + 6,
          ry,
          d.inDisorder ? 255 : 240,
          d.inDisorder ? 140 : 244,
          d.inDisorder ? 140 : 252,
          "small",
          {
            maxWidth: 162,
            centerHeight: rowH - 2,
          },
        );
        drawText(`${c.size}`, x + 178, ry, 230, 238, 250, "small", { maxWidth: 42, centerHeight: rowH - 2 });
        const fs = d.summary.foodSurplus;
        drawText(
          `${fs >= 0 ? "+" : ""}${fs}`,
          x + 228,
          ry,
          fs < 0 ? 245 : 140,
          fs < 0 ? 110 : 230,
          fs < 0 ? 110 : 155,
          "small",
          { maxWidth: 50, centerHeight: rowH - 2 },
        );
        drawText(`+${d.summary.shieldSurplus}`, x + 286, ry, 235, 195, 125, "small", {
          maxWidth: 50,
          centerHeight: rowH - 2,
        });
        drawText(`${d.summary.tradeOutput}`, x + 344, ry, 245, 225, 130, "small", {
          maxWidth: 46,
          centerHeight: rowH - 2,
        });
        drawText(`+${d.summary.scienceOutput}`, x + 398, ry, 125, 205, 255, "small", {
          maxWidth: 48,
          centerHeight: rowH - 2,
        });
        drawText(`+${d.summary.goldOutput}`, x + 454, ry, 245, 215, 100, "small", {
          maxWidth: 50,
          centerHeight: rowH - 2,
        });
        drawText(`${d.culture}`, x + 512, ry, 215, 165, 245, "small", { maxWidth: 50, centerHeight: rowH - 2 });

        // Clickable Focus pill
        const focusX = x + 564;
        const focusW = 102;
        const hitTop = Math.max(listY, ry);
        const hitBot = Math.min(listY + listH, ry + rowH - 2);
        if (hitBot > hitTop) {
          this.hitBoxes.push({ x, y: hitTop, w: w, h: hitBot - hitTop, action: { kind: "open_city", cityId: c.id } });
        }
        sdl.setDrawColor(38, 56, 84, 255);
        sdl.fillRect(focusX, ry + 3, focusW, 22);
        sdl.setDrawColor(110, 155, 220, 255);
        sdl.drawRect(focusX, ry + 3, focusW, 22);
        const fLabel = d.governorFocus.charAt(0).toUpperCase() + d.governorFocus.slice(1);
        drawText(fLabel, focusX + 4, ry + 3, 220, 238, 255, "small", {
          maxWidth: focusW - 8,
          align: "center",
          centerHeight: 22,
        });
        if (hitBot > hitTop) {
          this.hitBoxes.push({
            x: focusX,
            y: hitTop,
            w: focusW,
            h: hitBot - hitTop,
            action: { kind: "cycle_focus", cityId: c.id },
          });
        }

        const pInfo = productionInfo(d.production, selfNationId);
        const turns = cityTurnsLeft(c, selfNationId);
        const turnsStr = turns >= 9998 ? "--" : `${turns}t`;
        drawText(`${pInfo.name} (${d.shieldStock}/${pInfo.cost}s, ${turnsStr})`, x + 682, ry, 215, 228, 245, "small", {
          maxWidth: Math.max(80, x + w - (x + 688)),
          centerHeight: rowH - 2,
        });
      }
      ry += rowH;
    }
    sdl.clearClipRect();
  }

  private renderMilitaryTab(
    view: PlayerView,
    state: EmpireModalState,
    x: number,
    y: number,
    w: number,
    h: number,
    drawText: DrawTextFn,
    unitPlans?: ReadonlyMap<number, EffectiveUnitPlan>,
  ): void {
    const sdl = this.sdl;
    const ownUnits = view.units.filter((u) => u.ownerId === view.self.id);

    const roleCounts = new Map<UnitRoleGroup, number>();
    for (const r of UNIT_ROLE_ORDER) roleCounts.set(r, 0);

    const byType = new Map<UnitTypeId, { count: number; veterans: number; shieldUpkeep: number; foodUpkeep: number }>();
    const unitsByType = new Map<UnitTypeId, UnitView[]>();
    let totalShieldUpkeep = 0;
    let totalFoodUpkeep = 0;

    for (const u of ownUnits) {
      const role = classifyUnitRole(u.type);
      roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1);
      const def = UNIT_TYPES[u.type];
      totalShieldUpkeep += def.shieldUpkeep;
      totalFoodUpkeep += def.foodUpkeep;
      const cur = byType.get(u.type) ?? { count: 0, veterans: 0, shieldUpkeep: 0, foodUpkeep: 0 };
      cur.count += 1;
      if (u.veteranLevel > 0) cur.veterans += 1;
      cur.shieldUpkeep += def.shieldUpkeep;
      cur.foodUpkeep += def.foodUpkeep;
      byType.set(u.type, cur);
      const list = unitsByType.get(u.type);
      if (list) list.push(u);
      else unitsByType.set(u.type, [u]);
    }
    for (const list of unitsByType.values()) list.sort((a, b) => a.id - b.id);

    // Role summary cards
    const cardGap = 8;
    const cardW = Math.floor((w - cardGap * (UNIT_ROLE_ORDER.length - 1)) / UNIT_ROLE_ORDER.length);
    for (let i = 0; i < UNIT_ROLE_ORDER.length; i++) {
      const role = UNIT_ROLE_ORDER[i]!;
      const cx = x + i * (cardW + cardGap);
      sdl.setDrawColor(26, 35, 52, 255);
      sdl.fillRect(cx, y, cardW, 56);
      sdl.setDrawColor(72, 96, 134, 255);
      sdl.drawRect(cx, y, cardW, 56);
      drawText(role, cx + 8, y + 6, 175, 205, 238);
      drawText(`${roleCounts.get(role) ?? 0}`, cx + 8, y + 28, 252, 235, 165);
    }

    const summaryY = y + 68;
    drawText(
      `Total Units: ${ownUnits.length}   |   Base Unit Upkeep: ${totalShieldUpkeep} shields, ${totalFoodUpkeep} food   |   Click a type to expand/collapse; click a unit to center`,
      x,
      summaryY,
      195,
      215,
      240,
    );

    const listY = summaryY + 26;
    const listH = h - (listY - y);
    const rows = [...byType.entries()].sort(
      (a, b) => b[1].count - a[1].count || UNIT_TYPES[a[0]].name.localeCompare(UNIT_TYPES[b[0]].name),
    );
    const TYPE_ROW_H = 38;
    const UNIT_ROW_H = 30;
    let contentH = 0;
    for (const [typeId, units] of unitsByType) {
      contentH += TYPE_ROW_H + (state.isUnitTypeExpanded(typeId) ? units.length * UNIT_ROW_H : 0);
    }
    this.maxScroll = Math.max(0, contentH - listH);
    state.scrollOffset = Math.max(0, Math.min(this.maxScroll, state.scrollOffset));

    sdl.setClipRect(x, listY, w, listH);
    if (rows.length === 0) {
      drawText("No active units.", x + 10, listY + 12, 160, 175, 198);
      sdl.clearClipRect();
      return;
    }

    let ry = listY - state.scrollOffset;
    for (let i = 0; i < rows.length; i++) {
      const [typeId, stats] = rows[i]!;
      const units = unitsByType.get(typeId) ?? [];
      const expanded = state.isUnitTypeExpanded(typeId);
      if (ry + TYPE_ROW_H >= listY && ry <= listY + listH) {
        const def = UNIT_TYPES[typeId];
        sdl.setDrawColor(i % 2 === 0 ? 24 : 20, i % 2 === 0 ? 32 : 27, i % 2 === 0 ? 48 : 41, 255);
        sdl.fillRect(x, ry, w, TYPE_ROW_H - 3);
        sdl.setDrawColor(56, 74, 106, 255);
        sdl.drawRect(x, ry, w, TYPE_ROW_H - 3);

        drawText(expanded ? "-" : "+", x + 10, ry, 200, 220, 250, "small", {
          maxWidth: 20,
          align: "center",
          centerHeight: TYPE_ROW_H - 3,
        });
        const spr = this.atlas.getSprite(UNIT_TAG[typeId]);
        if (spr) {
          sdl.drawTexture(spr.tex, spr.rect.x, spr.rect.y, spr.rect.w, spr.rect.h, x + 24, ry + 3, 40, 30);
        }
        drawText(def.name, x + 72, ry + 9, 245, 245, 252);
        drawText(classifyUnitRole(typeId), x + 250, ry + 9, 165, 198, 232);
        drawText(`Count: ${stats.count} (${stats.veterans} vet)`, x + 410, ry + 9, 248, 228, 155);
        drawText(`ATK ${def.attack} / DEF ${def.defense} / MOV ${def.moveRate}`, x + 610, ry + 9, 195, 215, 238);

        const hitTop = Math.max(listY, ry);
        const hitBot = Math.min(listY + listH, ry + TYPE_ROW_H - 3);
        if (hitBot > hitTop) {
          this.hitBoxes.push({
            x,
            y: hitTop,
            w,
            h: hitBot - hitTop,
            action: { kind: "toggle_unit_type", unitType: typeId },
          });
        }
      }
      ry += TYPE_ROW_H;

      if (!expanded) continue;
      for (let j = 0; j < units.length; j++) {
        const u = units[j]!;
        if (ry + UNIT_ROW_H >= listY && ry <= listY + listH) {
          const def = UNIT_TYPES[u.type];
          sdl.setDrawColor(j % 2 === 0 ? 18 : 22, j % 2 === 0 ? 26 : 30, j % 2 === 0 ? 40 : 44, 255);
          sdl.fillRect(x, ry, w, UNIT_ROW_H - 2);
          sdl.setDrawColor(46, 62, 90, 255);
          sdl.drawRect(x, ry, w, UNIT_ROW_H - 2);
          drawText(`#${u.id}`, x + 30, ry, 235, 240, 250, "small", { centerHeight: UNIT_ROW_H - 2 });
          drawText(`(${u.col},${u.row})`, x + 110, ry, 195, 210, 230, "small", { centerHeight: UNIT_ROW_H - 2 });
          drawText(`HP ${u.hp}/${def.hitpoints}`, x + 210, ry, 235, 200, 200, "small", {
            centerHeight: UNIT_ROW_H - 2,
          });
          drawText(
            `Moves ${(u.movesLeft / SINGLE_MOVE).toFixed(1)}/${def.moveRate}`,
            x + 330,
            ry,
            200,
            225,
            195,
            "small",
            { centerHeight: UNIT_ROW_H - 2 },
          );
          drawText(getUnitStatusLabel(u, unitPlans), x + 480, ry, 220, 228, 245, "small", {
            maxWidth: Math.max(80, w - 580),
            shrinkToFit: true,
            centerHeight: UNIT_ROW_H - 2,
          });
          drawText("[Center]", x + w - 82, ry, 130, 210, 250, "small", { centerHeight: UNIT_ROW_H - 2 });

          const hitTop = Math.max(listY, ry);
          const hitBot = Math.min(listY + listH, ry + UNIT_ROW_H - 2);
          if (hitBot > hitTop) {
            this.hitBoxes.push({
              x,
              y: hitTop,
              w,
              h: hitBot - hitTop,
              action: { kind: "center_unit_id", unitId: u.id },
            });
          }
        }
        ry += UNIT_ROW_H;
      }
    }
    sdl.clearClipRect();
  }

  private renderDemographicsTab(
    view: PlayerView,
    x: number,
    y: number,
    w: number,
    _h: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    drawText(
      "Civ 4-Style Demographics — Your standing among all living civilizations (rivals remain anonymous).",
      x,
      y,
      180,
      205,
      235,
    );

    const headerY = y + 28;
    sdl.setDrawColor(28, 38, 58, 255);
    sdl.fillRect(x, headerY, w, 28);
    drawText("Demographic", x + 12, headerY + 6, 250, 224, 140);
    drawText("Your Value", x + 280, headerY + 6, 250, 224, 140);
    drawText("Rank", x + 430, headerY + 6, 250, 224, 140);
    drawText("Best", x + 560, headerY + 6, 145, 235, 175);
    drawText("Average", x + 700, headerY + 6, 200, 218, 240);
    drawText("Worst", x + 840, headerY + 6, 240, 145, 145);

    let ry = headerY + 34;
    const rowH = 44;
    for (let i = 0; i < view.demographics.length; i++) {
      const row = view.demographics[i]!;
      sdl.setDrawColor(i % 2 === 0 ? 24 : 20, i % 2 === 0 ? 32 : 27, i % 2 === 0 ? 48 : 41, 255);
      sdl.fillRect(x, ry, w, rowH - 4);
      sdl.setDrawColor(56, 72, 102, 255);
      sdl.drawRect(x, ry, w, rowH - 4);

      const rankColor: [number, number, number] =
        row.rank === 1
          ? [135, 240, 165]
          : row.rank === row.totalCivs && row.totalCivs > 1
            ? [245, 125, 125]
            : [235, 240, 250];

      drawText(row.label, x + 12, ry + 11, 235, 242, 252);
      drawText(`${row.value}`, x + 280, ry + 11, 252, 238, 170);
      drawText(`#${row.rank} / ${row.totalCivs}`, x + 430, ry + 11, rankColor[0], rankColor[1], rankColor[2]);
      drawText(`${row.best}`, x + 560, ry + 11, 145, 235, 175);
      drawText(`${row.average}`, x + 700, ry + 11, 200, 218, 240);
      drawText(`${row.worst}`, x + 840, ry + 11, 240, 145, 145);
      ry += rowH;
    }
  }

  private renderGraphsTab(
    view: PlayerView,
    state: EmpireModalState,
    x: number,
    y: number,
    w: number,
    h: number,
    observerMode: boolean,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;

    // Metric selector pills
    let mx = x;
    for (const m of GRAPH_METRICS) {
      const mw = Math.max(82, Math.ceil(measureText(drawText, m.label, "small").w) + 22);
      const active = state.graphMetric === m.id;
      this.drawBtn(
        mx,
        y,
        mw,
        26,
        m.label,
        active ? [46, 82, 128] : [26, 34, 50],
        active ? [145, 205, 255] : [68, 86, 118],
        { kind: "graph_metric", metric: m.id },
        drawText,
        active ? [252, 240, 185] : [195, 212, 235],
        12,
      );
      mx += mw + 8;
    }

    const fogNote =
      observerMode || view.gameOver
        ? "All civilizations visible"
        : state.graphMetric === "score"
          ? "Showing self + contacted nations"
          : "Showing self + Embassy / Alliance / Shared Vision nations";
    const fogAvailW = x + w - (mx + 12);
    if (fogAvailW > 60) {
      drawText(fogNote, mx + 12, y, 150, 178, 210, "small", { maxWidth: fogAvailW, centerHeight: 26 });
    }

    const chartTop = y + 38;
    const legendW = 230;
    const chartX = x + 56;
    const chartW = Math.max(260, w - legendW - 72);
    const chartH = Math.max(180, h - 72);
    const chartBot = chartTop + chartH;

    // Chart background
    sdl.setDrawColor(14, 19, 30, 255);
    sdl.fillRect(chartX, chartTop, chartW, chartH);
    sdl.setDrawColor(72, 92, 128, 255);
    sdl.drawRect(chartX, chartTop, chartW, chartH);

    // Build per-player series from turnHistory
    const history = view.turnHistory;
    const seriesByPlayer = new Map<number, Array<{ turn: number; value: number }>>();
    let maxVal = 1;
    let minTurn = history[0]?.turn ?? view.turn;
    let maxTurn = history[history.length - 1]?.turn ?? view.turn;

    for (const rec of history) {
      if (rec.turn < minTurn) minTurn = rec.turn;
      if (rec.turn > maxTurn) maxTurn = rec.turn;
      for (const p of rec.players) {
        const val = p[state.graphMetric];
        if (val === undefined) continue;
        if (val > maxVal) maxVal = val;
        const arr = seriesByPlayer.get(p.playerId) ?? [];
        arr.push({ turn: rec.turn, value: val });
        seriesByPlayer.set(p.playerId, arr);
      }
    }

    // Horizontal gridlines & Y-axis labels
    const gridSteps = 4;
    for (let i = 0; i <= gridSteps; i++) {
      const frac = i / gridSteps;
      const gy = Math.round(chartBot - frac * chartH);
      sdl.setDrawColor(36, 46, 68, 255);
      sdl.drawLine(chartX, gy, chartX + chartW, gy);
      const labelVal = Math.round(maxVal * frac);
      drawText(`${labelVal}`, x + 4, gy - 8, 155, 175, 202);
    }

    // X-axis turn ticks
    const turnSpan = Math.max(1, maxTurn - minTurn);
    drawText(`T${minTurn}`, chartX, chartBot + 8, 155, 175, 202);
    if (maxTurn > minTurn) {
      const midTurn = Math.round((minTurn + maxTurn) / 2);
      drawText(`T${midTurn}`, chartX + Math.floor(chartW / 2) - 12, chartBot + 8, 155, 175, 202);
      drawText(`T${maxTurn}`, chartX + chartW - 28, chartBot + 8, 155, 175, 202);
    }

    // Plot polylines
    const sortedPlayerIds = [...seriesByPlayer.keys()].sort((a, b) => a - b);
    for (const pid of sortedPlayerIds) {
      const pts = seriesByPlayer.get(pid)!;
      if (pts.length === 0) continue;
      const [r, g, b] = getPlayerRgb(pid, view);
      const isSelf = !observerMode && pid === view.self.id;
      sdl.setDrawColor(r, g, b, 255);

      for (let i = 0; i < pts.length; i++) {
        const cur = pts[i]!;
        const px = chartX + Math.round(((cur.turn - minTurn) / turnSpan) * (chartW - 4)) + 2;
        const py = chartBot - Math.round((cur.value / maxVal) * (chartH - 8)) - 4;
        if (i > 0) {
          const prev = pts[i - 1]!;
          const prevX = chartX + Math.round(((prev.turn - minTurn) / turnSpan) * (chartW - 4)) + 2;
          const prevY = chartBot - Math.round((prev.value / maxVal) * (chartH - 8)) - 4;
          sdl.drawLine(prevX, prevY, px, py);
          if (isSelf) {
            sdl.drawLine(prevX, prevY + 1, px, py + 1);
          }
        }
        if (pts.length === 1 || i === pts.length - 1) {
          sdl.fillRect(px - 2, py - 2, 5, 5);
        }
      }
    }

    // Right-hand legend
    const legX = chartX + chartW + 16;
    drawText("LEGEND (LATEST)", legX, chartTop, 248, 224, 145);
    let ly = chartTop + 26;
    for (const pid of sortedPlayerIds) {
      const pts = seriesByPlayer.get(pid)!;
      const latest = pts[pts.length - 1]?.value ?? 0;
      const info = view.players.find((p) => p.id === pid);
      const nationName = info?.nationId ? NATIONS[info.nationId].name : (info?.name ?? `P${pid}`);
      const [r, g, b] = getPlayerRgb(pid, view);
      sdl.setDrawColor(r, g, b, 255);
      sdl.fillRect(legX, ly + 4, 12, 12);
      const selfTag = !observerMode && pid === view.self.id ? " *" : "";
      drawText(`${nationName}${selfTag}: ${latest}`, legX + 18, ly + 1, 232, 238, 248, "small", {
        maxWidth: Math.max(80, x + w - (legX + 20)),
      });
      ly += 24;
    }
  }
}
