import {
  BUILDINGS,
  CIVILOPEDIA_CATEGORIES,
  CLIMATE_TRANSFORMS,
  getBuildingProductionDiscountPct,
  getDirectTechPrereqs,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getLeadersForNation,
  getLoreEntry,
  getTechBulbCost,
  getTechDepth,
  getTechUnlocks,
  getUnitProductionDiscountPct,
  GOVERNMENTS,
  LEADERS,
  listCivilopediaItems,
  NATION_IDS,
  NATIONS,
  RESOURCES,
  searchCivilopedia,
  TECHS,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  TILE_EXTRAS,
  TRAIT_IDS,
  TRAITS,
  UNIT_TYPES,
  type BuildingId,
  type CivilopediaCategory,
  type CivilopediaListItem,
  type CivilopediaRef,
  type GovernmentId,
  type LeaderId,
  type NationId,
  type ResourceId,
  type TechId,
  type TerrainId,
  type TraitId,
  type UnitTypeId,
} from "@metis/shared";
import {
  HexemplioAtlas,
  RESOURCE_TAG,
  TERRAIN_LAYER0_TAG,
  TERRAIN_LAYER1_TAG,
  TERRAIN_LAYER2_ISOLATED_TAG,
  UNIT_TAG,
} from "./atlas";
import {
  SDLK_BACKSPACE,
  SDLK_ESCAPE,
  SDLK_F1,
  type SdlEvent,
  type Sdl3Context,
} from "./sdl3";
import { drawModalFrame, measureText, wrapTextToWidth, type DrawTextFn } from "./ui-theme";

export type CivilopediaHit =
  | { readonly kind: "close" }
  | { readonly kind: "back" }
  | { readonly kind: "forward" }
  | { readonly kind: "focus_search" }
  | { readonly kind: "clear_search" }
  | { readonly kind: "category"; readonly category: CivilopediaCategory }
  | { readonly kind: "select"; readonly ref: CivilopediaRef }
  | { readonly kind: "link"; readonly ref: CivilopediaRef };

export interface CivilopediaHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: CivilopediaHit;
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!w) continue;
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += " " + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function formatYield(f: number, s: number, t: number): string {
  return `${f}F / ${s}S / ${t}T`;
}

function formatSignedYield(f: number, s: number, t: number): string {
  const parts: string[] = [];
  if (f !== 0) parts.push(`${f > 0 ? "+" : ""}${f}F`);
  if (s !== 0) parts.push(`${s > 0 ? "+" : ""}${s}S`);
  if (t !== 0) parts.push(`${t > 0 ? "+" : ""}${t}T`);
  return parts.length > 0 ? parts.join(" ") : "None";
}

function firstIdForCategory(category: CivilopediaCategory): string {
  const items = listCivilopediaItems(category);
  return items[0]?.id ?? "";
}

/**
 * Pure headless state controller for the Civilopedia modal.
 * Shared between in-game overlay mode and Main Menu browsing mode.
 */
export class CivilopediaState {
  open = false;
  category: CivilopediaCategory = "techs";
  selectedId: string = firstIdForCategory("techs");
  searchQuery = "";
  searchFocused = false;
  listScroll = 0;
  detailScroll = 0;
  history: CivilopediaRef[] = [{ category: "techs", id: firstIdForCategory("techs") }];
  historyIndex = 0;

  openTo(ref?: CivilopediaRef): void {
    this.open = true;
    this.searchFocused = false;
    if (ref) {
      this.searchQuery = "";
      this.selectEntry(ref, true);
    } else if (!this.selectedId) {
      this.selectCategory("techs");
    }
  }

  close(): void {
    this.open = false;
    this.searchFocused = false;
  }

  selectCategory(category: CivilopediaCategory): void {
    this.category = category;
    this.searchQuery = "";
    this.listScroll = 0;
    const first = firstIdForCategory(category);
    if (first) {
      this.selectEntry({ category, id: first }, true);
    }
  }

  selectEntry(ref: CivilopediaRef, pushHistory = true): void {
    const changed = this.category !== ref.category || this.selectedId !== ref.id;
    this.category = ref.category;
    this.selectedId = ref.id;
    this.detailScroll = 0;
    if (pushHistory && changed) {
      const nextHistory = this.history.slice(0, this.historyIndex + 1);
      nextHistory.push({ category: ref.category, id: ref.id });
      if (nextHistory.length > 64) nextHistory.shift();
      this.history = nextHistory;
      this.historyIndex = nextHistory.length - 1;
    }
  }

  canGoBack(): boolean {
    return this.historyIndex > 0;
  }

  canGoForward(): boolean {
    return this.historyIndex < this.history.length - 1;
  }

  goBack(): boolean {
    if (!this.canGoBack()) return false;
    this.historyIndex -= 1;
    const target = this.history[this.historyIndex]!;
    this.selectEntry(target, false);
    return true;
  }

  goForward(): boolean {
    if (!this.canGoForward()) return false;
    this.historyIndex += 1;
    const target = this.history[this.historyIndex]!;
    this.selectEntry(target, false);
    return true;
  }

  getFilteredItems(): readonly CivilopediaListItem[] {
    if (this.searchQuery.trim().length > 0) {
      return searchCivilopedia(this.searchQuery, null);
    }
    return listCivilopediaItems(this.category);
  }

  setSearchQuery(query: string): void {
    this.searchQuery = query.slice(0, 48);
    this.listScroll = 0;
    const items = this.getFilteredItems();
    if (items.length > 0 && !items.some((it) => it.category === this.category && it.id === this.selectedId)) {
      this.selectEntry({ category: items[0]!.category, id: items[0]!.id }, false);
    }
  }

  appendSearchText(text: string): void {
    const clean = text.replace(/[\r\n\t]/g, "");
    if (!clean) return;
    this.setSearchQuery(this.searchQuery + clean);
  }

  backspaceSearch(): void {
    if (this.searchQuery.length > 0) {
      this.setSearchQuery(this.searchQuery.slice(0, -1));
    }
  }

  clearSearch(): void {
    this.setSearchQuery("");
  }

  scrollList(deltaPx: number, maxScroll = 100000): void {
    this.listScroll = Math.max(0, Math.min(maxScroll, this.listScroll + deltaPx));
  }

  scrollDetail(deltaPx: number, maxScroll = 100000): void {
    this.detailScroll = Math.max(0, Math.min(maxScroll, this.detailScroll + deltaPx));
  }

  handleHit(hit: CivilopediaHit): boolean {
    switch (hit.kind) {
      case "close":
        this.close();
        return true;
      case "back":
        this.goBack();
        return false;
      case "forward":
        this.goForward();
        return false;
      case "focus_search":
        this.searchFocused = true;
        return false;
      case "clear_search":
        this.clearSearch();
        this.searchFocused = true;
        return false;
      case "category":
        this.searchFocused = false;
        this.selectCategory(hit.category);
        return false;
      case "select":
        this.searchFocused = false;
        this.selectEntry(hit.ref, true);
        return false;
      case "link":
        this.searchFocused = false;
        this.searchQuery = "";
        this.selectEntry(hit.ref, true);
        return false;
    }
  }

  /**
   * Process SDL events exclusively while Civilopedia is open.
   * Returns `{ quit, closed }` so callers can sync text input state or exit cleanly.
   */
  processEvents(
    events: readonly SdlEvent[],
    renderer: CivilopediaModalRenderer,
  ): { quit: boolean; closed: boolean } {
    for (const ev of events) {
      if (ev.type === "quit") return { quit: true, closed: false };
      if (ev.type === "text_input") {
        if (this.searchFocused) {
          this.appendSearchText(ev.text);
        } else if (ev.text.trim().length > 0 && ev.text !== "?") {
          this.searchFocused = true;
          this.appendSearchText(ev.text);
        }
      } else if (ev.type === "key_down") {
        if (ev.key === SDLK_ESCAPE && !ev.repeat) {
          if (this.searchFocused && this.searchQuery.length > 0) {
            this.clearSearch();
          } else {
            this.close();
            return { quit: false, closed: true };
          }
        } else if (ev.key === SDLK_F1 && !ev.repeat) {
          this.close();
          return { quit: false, closed: true };
        } else if (ev.key === SDLK_BACKSPACE) {
          if (this.searchFocused || this.searchQuery.length > 0) {
            this.backspaceSearch();
          } else if (!ev.repeat) {
            this.goBack();
          }
        }
      } else if (ev.type === "mouse_wheel") {
        if (renderer.isInsideList(ev.mouseX, ev.mouseY)) {
          this.scrollList(-ev.y * 42, renderer.maxListScroll);
        } else {
          this.scrollDetail(-ev.y * 48, renderer.maxDetailScroll);
        }
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = renderer.hitTest(ev.x, ev.y);
        if (hit) {
          const didClose = this.handleHit(hit);
          if (didClose) return { quit: false, closed: true };
        } else {
          this.searchFocused = false;
        }
      }
    }
    return { quit: false, closed: false };
  }
}

export class CivilopediaModalRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas;
  hitBoxes: CivilopediaHitBox[] = [];
  private listRect = { x: 0, y: 0, w: 300, h: 500 };
  private detailRect = { x: 320, y: 0, w: 700, h: 500 };
  maxListScroll = 0;
  maxDetailScroll = 0;

  constructor(sdl: Sdl3Context, atlas: HexemplioAtlas) {
    this.sdl = sdl;
    this.atlas = atlas;
  }

  isInsideList(x: number, y: number): boolean {
    const r = this.listRect;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  hitTest(x: number, y: number): CivilopediaHit | null {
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
    action: CivilopediaHit | null,
    drawText: DrawTextFn,
    textColor: [number, number, number] = [240, 245, 255],
    _textOffsetX = 8,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 4, y, textColor[0], textColor[1], textColor[2], "small", {
      maxWidth: Math.max(8, w - 8),
      align: "center",
      centerHeight: h,
    });
    if (action) {
      this.hitBoxes.push({ x, y, w, h, action });
    }
  }

  render(
    state: CivilopediaState,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    activeNationId: NationId | null = null,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    const { mx, my, modalW, modalH } = drawModalFrame(sdl, viewportW, viewportH, 1520, 940, "CIVILOPEDIA", drawText);

    const canBack = state.canGoBack();
    const canFwd = state.canGoForward();
    this.drawBtn(
      mx + 148,
      my + 10,
      32,
      26,
      "<",
      canBack ? [42, 58, 86] : [26, 32, 46],
      canBack ? [125, 165, 225] : [60, 72, 95],
      canBack ? { kind: "back" } : null,
      drawText,
      canBack ? [240, 245, 255] : [115, 125, 145],
      11,
    );
    this.drawBtn(
      mx + 184,
      my + 10,
      32,
      26,
      ">",
      canFwd ? [42, 58, 86] : [26, 32, 46],
      canFwd ? [125, 165, 225] : [60, 72, 95],
      canFwd ? { kind: "forward" } : null,
      drawText,
      canFwd ? [240, 245, 255] : [115, 125, 145],
      11,
    );

    // Search box
    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const searchX = mx + 232;
    const searchW = Math.max(180, closeX - searchX - 18);
    const searchY = my + 10;
    const searchH = 26;
    sdl.setDrawColor(state.searchFocused ? 26 : 16, state.searchFocused ? 36 : 22, state.searchFocused ? 54 : 34, 255);
    sdl.fillRect(searchX, searchY, searchW, searchH);
    sdl.setDrawColor(state.searchFocused ? 135 : 75, state.searchFocused ? 195 : 98, state.searchFocused ? 255 : 135, 255);
    sdl.drawRect(searchX, searchY, searchW, searchH);
    const searchDisplay = state.searchQuery
      ? `Search: ${state.searchQuery}${state.searchFocused ? "_" : ""}`
      : state.searchFocused
        ? "Search: _"
        : "Search all entries (type to filter)...";
    drawText(
      searchDisplay,
      searchX + 8,
      searchY,
      state.searchQuery || state.searchFocused ? 240 : 135,
      state.searchQuery || state.searchFocused ? 245 : 152,
      state.searchQuery || state.searchFocused ? 255 : 178,
      "small",
      { maxWidth: Math.max(40, searchW - (state.searchQuery.length > 0 ? 34 : 16)), centerHeight: searchH },
    );
    this.hitBoxes.push({ x: searchX, y: searchY, w: searchW - 26, h: searchH, action: { kind: "focus_search" } });

    if (state.searchQuery.length > 0) {
      this.drawBtn(
        searchX + searchW - 24,
        searchY + 2,
        22,
        22,
        "x",
        [86, 42, 48],
        [195, 110, 120],
        { kind: "clear_search" },
        drawText,
        [255, 225, 225],
        7,
      );
    }

    // Close button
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

    // --- Category Tab Bar ---
    const tabY = my + 46;
    const tabGap = 6;
    const totalTabW = modalW - 28;
    const tabW = Math.floor((totalTabW - tabGap * (CIVILOPEDIA_CATEGORIES.length - 1)) / CIVILOPEDIA_CATEGORIES.length);
    const isGlobalSearch = state.searchQuery.trim().length > 0;

    for (let i = 0; i < CIVILOPEDIA_CATEGORIES.length; i++) {
      const cat = CIVILOPEDIA_CATEGORIES[i]!;
      const tx = mx + 14 + i * (tabW + tabGap);
      const isActive = !isGlobalSearch && state.category === cat.id;
      this.drawBtn(
        tx,
        tabY,
        tabW,
        26,
        cat.shortLabel,
        isActive ? [46, 74, 118] : [26, 34, 50],
        isActive ? [145, 200, 255] : [68, 86, 118],
        { kind: "category", category: cat.id },
        drawText,
        isActive ? [252, 240, 185] : [195, 212, 235],
        10,
      );
    }

    sdl.setDrawColor(60, 76, 106, 255);
    sdl.drawLine(mx + 14, tabY + 32, mx + modalW - 14, tabY + 32);

    // --- Split Panes ---
    const bodyY = tabY + 40;
    const bodyH = modalH - (bodyY - my) - 14;
    const listW = Math.min(312, Math.floor(modalW * 0.3));
    const listX = mx + 14;
    const detailX = listX + listW + 12;
    const detailW = modalW - listW - 40;

    this.listRect = { x: listX, y: bodyY, w: listW, h: bodyH };
    this.detailRect = { x: detailX, y: bodyY, w: detailW, h: bodyH };

    // Left list pane
    this.renderListPane(state, listX, bodyY, listW, bodyH, isGlobalSearch, drawText);

    // Right detail pane
    this.renderDetailPane(state, detailX, bodyY, detailW, bodyH, activeNationId, drawText);
  }

  private renderListPane(
    state: CivilopediaState,
    x: number,
    y: number,
    w: number,
    h: number,
    isGlobalSearch: boolean,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(14, 19, 30, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(62, 80, 112, 255);
    sdl.drawRect(x, y, w, h);

    const items = state.getFilteredItems();
    const rowH = 40;
    const contentH = items.length * rowH + 8;
    this.maxListScroll = Math.max(0, contentH - h);
    state.listScroll = Math.max(0, Math.min(this.maxListScroll, state.listScroll));

    sdl.setClipRect(x + 1, y + 1, w - 2, h - 2);

    if (items.length === 0) {
      drawText("No matching entries.", x + 12, y + 14, 155, 168, 190);
      sdl.clearClipRect();
      return;
    }

    let ry = y + 4 - state.listScroll;
    for (const item of items) {
      if (ry + rowH >= y && ry <= y + h) {
        const isSelected = item.category === state.category && item.id === state.selectedId;
        sdl.setDrawColor(isSelected ? 40 : 22, isSelected ? 60 : 29, isSelected ? 92 : 44, 255);
        sdl.fillRect(x + 4, ry, w - 8, rowH - 3);
        sdl.setDrawColor(isSelected ? 135 : 46, isSelected ? 190 : 58, isSelected ? 250 : 82, 255);
        sdl.drawRect(x + 4, ry, w - 8, rowH - 3);

        // Nation swatch accent for nations & leaders
        let nameOffset = 10;
        if (item.category === "nations") {
          const sw = NATIONS[item.id as NationId]?.color;
          if (sw) {
            sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
            sdl.fillRect(x + 8, ry + 6, 5, rowH - 15);
            nameOffset = 18;
          }
        } else if (item.category === "leaders") {
          const leader = LEADERS[item.id as LeaderId];
          const sw = leader ? NATIONS[leader.nationId]?.color : null;
          if (sw) {
            sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
            sdl.fillRect(x + 8, ry + 6, 5, rowH - 15);
            nameOffset = 18;
          }
        }

        const catBadge = isGlobalSearch
          ? `[${CIVILOPEDIA_CATEGORIES.find((c) => c.id === item.category)?.shortLabel ?? item.category}] `
          : "";
        const listTextMaxW = Math.max(40, w - nameOffset - 10);
        drawText(
          `${catBadge}${item.name}`,
          x + nameOffset,
          ry + 3,
          isSelected ? 255 : 230,
          isSelected ? 245 : 236,
          isSelected ? 200 : 246,
          "body",
          { maxWidth: listTextMaxW, shrinkToFit: true },
        );
        drawText(item.subtitle, x + nameOffset, ry + 20, 148, 170, 198, "small", {
          maxWidth: listTextMaxW,
        });

        // Clip hitbox strictly to visible pane
        const hitTop = Math.max(y, ry);
        const hitBot = Math.min(y + h, ry + rowH - 3);
        if (hitBot > hitTop) {
          this.hitBoxes.push({
            x: x + 4,
            y: hitTop,
            w: w - 8,
            h: hitBot - hitTop,
            action: { kind: "select", ref: { category: item.category, id: item.id } },
          });
        }
      }
      ry += rowH;
    }

    sdl.clearClipRect();
  }

  private renderDetailPane(
    state: CivilopediaState,
    x: number,
    y: number,
    w: number,
    h: number,
    activeNationId: NationId | null,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(22, 29, 43, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(72, 92, 128, 255);
    sdl.drawRect(x, y, w, h);

    sdl.setClipRect(x + 1, y + 1, w - 2, h - 2);

    const pad = 16;
    const innerX = x + pad;
    const innerW = w - pad * 2;
    const startY = y + 14 - state.detailScroll;
    const cursor = { y: startY };

    const addSectionHeader = (title: string) => {
      cursor.y += 6;
      sdl.setDrawColor(56, 72, 102, 255);
      sdl.drawLine(innerX, cursor.y, innerX + innerW, cursor.y);
      cursor.y += 8;
      drawText(title, innerX, cursor.y, 250, 222, 130);
      cursor.y += 22;
    };

    const addWrapped = (text: string, r: number, g: number, b: number, indent = 0) => {
      const wrapW = Math.max(120, innerW - indent);
      for (const line of wrapTextToWidth(drawText, text, wrapW, "small")) {
        drawText(line, innerX + indent, cursor.y, r, g, b, "small", { maxWidth: wrapW });
        cursor.y += 18;
      }
    };

    const addLinkRow = (
      label: string,
      links: readonly { readonly text: string; readonly ref: CivilopediaRef }[],
    ) => {
      if (links.length === 0) return;
      const labelW = Math.min(180, Math.max(96, Math.ceil(measureText(drawText, label, "small").w) + 10));
      drawText(label, innerX, cursor.y, 180, 200, 225, "small", { maxWidth: labelW, centerHeight: 22 });
      let lx = innerX + labelW;
      let ly = cursor.y;
      const chipH = 22;
      for (const link of links) {
        const chipW = Math.min(innerW - 20, Math.max(54, Math.ceil(measureText(drawText, link.text, "small").w) + 16));
        if (lx + chipW > innerX + innerW) {
          lx = innerX + 16;
          ly += chipH + 5;
        }
        sdl.setDrawColor(36, 54, 84, 255);
        sdl.fillRect(lx, ly, chipW, chipH);
        sdl.setDrawColor(110, 160, 230, 255);
        sdl.drawRect(lx, ly, chipW, chipH);
        drawText(link.text, lx + 4, ly, 215, 238, 255, "small", {
          maxWidth: chipW - 8,
          align: "center",
          centerHeight: chipH,
        });

        const hitTop = Math.max(y, ly);
        const hitBot = Math.min(y + h, ly + chipH);
        if (hitBot > hitTop) {
          this.hitBoxes.push({
            x: lx,
            y: hitTop,
            w: chipW,
            h: hitBot - hitTop,
            action: { kind: "link", ref: link.ref },
          });
        }
        lx += chipW + 6;
      }
      cursor.y = ly + chipH + 8;
    };

    // --- Header + Visual Preview ---
    const lore = getLoreEntry(state.category, state.selectedId);
    const headerInfo = this.getHeaderInfo(state.category, state.selectedId);
    let titleX = innerX;

    if (state.category === "units") {
      const sprite = this.atlas.getSprite(UNIT_TAG[state.selectedId as UnitTypeId]);
      if (sprite) {
        sdl.setDrawColor(14, 20, 32, 255);
        sdl.fillRect(innerX, cursor.y, 72, 54);
        sdl.setDrawColor(75, 98, 136, 255);
        sdl.drawRect(innerX, cursor.y, 72, 54);
        sdl.drawTexture(
          sprite.tex,
          sprite.rect.x,
          sprite.rect.y,
          sprite.rect.w,
          sprite.rect.h,
          innerX + 4,
          cursor.y + 3,
          64,
          48,
        );
        titleX = innerX + 84;
      }
    } else if (state.category === "terrains") {
      const tid = state.selectedId as TerrainId;
      const l0 = this.atlas.getSprite(TERRAIN_LAYER0_TAG[tid]);
      const l1Tag = TERRAIN_LAYER1_TAG[tid];
      const l1 = l1Tag ? this.atlas.getSprite(l1Tag) : null;
      const l2Tag = TERRAIN_LAYER2_ISOLATED_TAG[tid];
      const l2 = l2Tag ? this.atlas.getSprite(l2Tag) : null;
      if (l0) {
        sdl.setDrawColor(14, 20, 32, 255);
        sdl.fillRect(innerX, cursor.y, 96, 54);
        sdl.setDrawColor(75, 98, 136, 255);
        sdl.drawRect(innerX, cursor.y, 96, 54);
        sdl.drawTexture(l0.tex, l0.rect.x, l0.rect.y, l0.rect.w, l0.rect.h, innerX + 3, cursor.y + 4, 90, 46);
        if (l1) {
          sdl.drawTexture(l1.tex, l1.rect.x, l1.rect.y, l1.rect.w, l1.rect.h, innerX + 3, cursor.y + 4, 90, 46);
        }
        if (l2) {
          sdl.drawTexture(l2.tex, l2.rect.x, l2.rect.y, l2.rect.w, l2.rect.h, innerX + 3, cursor.y + 4, 90, 46);
        }
        titleX = innerX + 108;
      }
    } else if (state.category === "nations" || state.category === "leaders") {
      const nId =
        state.category === "nations"
          ? (state.selectedId as NationId)
          : LEADERS[state.selectedId as LeaderId]?.nationId;
      const sw = nId ? NATIONS[nId]?.color : null;
      if (sw) {
        sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
        sdl.fillRect(innerX, cursor.y + 2, 16, 44);
        sdl.setDrawColor(230, 235, 245, 255);
        sdl.drawRect(innerX, cursor.y + 2, 16, 44);
        titleX = innerX + 26;
      }
    }

    const headerTextMaxW = Math.max(80, innerX + innerW - titleX);
    drawText(headerInfo.title, titleX, cursor.y + 2, 252, 244, 200, "heading", { maxWidth: headerTextMaxW, shrinkToFit: true });
    drawText(headerInfo.subtitle, titleX, cursor.y + 25, 155, 195, 232, "small", { maxWidth: headerTextMaxW });
    cursor.y += titleX > innerX ? 62 : 48;

    // --- Lore Block ---
    if (lore) {
      sdl.setDrawColor(28, 37, 54, 255);
      const loreWrapW = Math.max(120, innerW - 20);
      const tagLines = wrapTextToWidth(drawText, `"${lore.tagline}"`, loreWrapW, "small");
      const histLines = wrapTextToWidth(drawText, lore.history, loreWrapW, "small");
      const tipLines = lore.tip ? wrapTextToWidth(drawText, `Strategy: ${lore.tip}`, loreWrapW, "small") : [];
      const boxH = 16 + tagLines.length * 18 + 6 + histLines.length * 18 + (tipLines.length > 0 ? 8 + tipLines.length * 18 : 0);
      sdl.fillRect(innerX, cursor.y, innerW, boxH);
      sdl.setDrawColor(82, 106, 146, 255);
      sdl.drawRect(innerX, cursor.y, innerW, boxH);

      let ly = cursor.y + 8;
      for (const line of tagLines) {
        drawText(line, innerX + 10, ly, 248, 224, 148, "small", { maxWidth: loreWrapW });
        ly += 18;
      }
      ly += 6;
      for (const line of histLines) {
        drawText(line, innerX + 10, ly, 220, 228, 242, "small", { maxWidth: loreWrapW });
        ly += 18;
      }
      if (tipLines.length > 0) {
        ly += 8;
        for (const line of tipLines) {
          drawText(line, innerX + 10, ly, 148, 224, 178, "small", { maxWidth: loreWrapW });
          ly += 18;
        }
      }
      cursor.y += boxH + 12;
    }

    // --- Category-Specific Live Stats & Cross-Links ---
    switch (state.category) {
      case "techs":
        this.renderTechDetails(state.selectedId as TechId, innerX, innerW, cursor, drawText, addSectionHeader, addLinkRow);
        break;
      case "buildings":
        this.renderBuildingDetails(state.selectedId as BuildingId, activeNationId, innerX, cursor, drawText, addSectionHeader, addLinkRow);
        break;
      case "units":
        this.renderUnitDetails(state.selectedId as UnitTypeId, activeNationId, innerX, cursor, drawText, addSectionHeader, addLinkRow);
        break;
      case "nations":
        this.renderNationDetails(state.selectedId as NationId, innerX, cursor, drawText, addSectionHeader, addWrapped, addLinkRow);
        break;
      case "leaders":
        this.renderLeaderDetails(state.selectedId as LeaderId, innerX, innerW, cursor, drawText, addSectionHeader, addLinkRow);
        break;
      case "traits":
        this.renderTraitDetails(state.selectedId as TraitId, innerX, cursor, drawText, addSectionHeader, addLinkRow);
        break;
      case "terrains":
        this.renderTerrainDetails(state.selectedId as TerrainId, innerX, cursor, drawText, addSectionHeader, addLinkRow);
        break;
      case "governments":
        this.renderGovernmentDetails(state.selectedId as GovernmentId, innerX, cursor, drawText, addSectionHeader, addLinkRow);
        break;
    }

    const totalContentH = cursor.y - startY + 24;
    this.maxDetailScroll = Math.max(0, totalContentH - h);
    state.detailScroll = Math.max(0, Math.min(this.maxDetailScroll, state.detailScroll));

    sdl.clearClipRect();
  }

  private getHeaderInfo(category: CivilopediaCategory, id: string): { title: string; subtitle: string } {
    switch (category) {
      case "techs": {
        const t = TECHS[id as TechId];
        return t
          ? { title: t.name, subtitle: `Technology  |  Tier ${getTechDepth(t.id) + 1}  |  Base Cost: ${getTechBulbCost(t.id, 0)} bulbs` }
          : { title: id, subtitle: "Technology" };
      }
      case "buildings": {
        const b = BUILDINGS[id as BuildingId];
        const kind = b?.isGreatWonder ? "Great Wonder" : b?.isSmallWonder ? "Small Wonder" : b?.isSpacePart ? "Space Race Part" : "City Improvement";
        return b ? { title: b.name, subtitle: `${kind}  |  Base Cost: ${b.buildCost} shields` } : { title: id, subtitle: "Building" };
      }
      case "units": {
        const u = UNIT_TYPES[id as UnitTypeId];
        return u ? { title: u.name, subtitle: `Class: ${u.unitClass}  |  ATK ${u.attack} / DEF ${u.defense} / HP ${u.hitpoints} / MOV ${u.moveRate}` } : { title: id, subtitle: "Unit" };
      }
      case "nations": {
        const n = NATIONS[id as NationId];
        return n ? { title: n.name, subtitle: `Nation  |  ${TRAITS[n.traits[0]].name} & ${TRAITS[n.traits[1]].name}` } : { title: id, subtitle: "Nation" };
      }
      case "leaders": {
        const l = LEADERS[id as LeaderId];
        return l ? { title: `${l.title} ${l.name}`, subtitle: `${NATIONS[l.nationId].name}  |  Archetype: ${l.personality.archetype}` } : { title: id, subtitle: "Leader" };
      }
      case "traits": {
        const t = TRAITS[id as TraitId];
        return t ? { title: t.name, subtitle: `Nation Production Trait  |  ${t.summary}` } : { title: id, subtitle: "Trait" };
      }
      case "terrains": {
        const t = TERRAINS[id as TerrainId];
        return t ? { title: t.name, subtitle: `Terrain  |  Base Yield: ${formatYield(t.baseYield.food, t.baseYield.shields, t.baseYield.trade)}` } : { title: id, subtitle: "Terrain" };
      }
      case "governments": {
        const g = GOVERNMENTS[id as GovernmentId];
        return g ? { title: g.name, subtitle: `Government  |  Max Rate: ${g.maxRatePct}%  |  Unit Upkeep: ${g.unitUpkeepType}` } : { title: id, subtitle: "Government" };
      }
    }
  }

  private renderTechDetails(
    techId: TechId,
    innerX: number,
    _innerW: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const t = TECHS[techId];
    if (!t) return;

    addSectionHeader("TECHNOLOGY TREE & UNLOCKS");
    const prereqs = getDirectTechPrereqs(techId);
    if (prereqs.length === 0) {
      drawText("Prerequisites: None (Root technology)", innerX, cursor.y, 165, 200, 175);
      cursor.y += 22;
    } else {
      addLinkRow(
        "Requires:",
        prereqs.map((p) => ({ text: TECHS[p].name, ref: { category: "techs", id: p } })),
      );
    }

    const leadsTo = (Object.keys(TECHS) as TechId[]).filter((id) => getDirectTechPrereqs(id).includes(techId));
    addLinkRow(
      "Leads To:",
      leadsTo.map((id) => ({ text: TECHS[id].name, ref: { category: "techs", id } })),
    );

    const unlocks = getTechUnlocks(techId);
    addLinkRow(
      "Units:",
      unlocks.units.map((u) => ({ text: UNIT_TYPES[u].name, ref: { category: "units", id: u } })),
    );
    addLinkRow(
      "Buildings:",
      unlocks.buildings.map((b) => ({ text: BUILDINGS[b].name, ref: { category: "buildings", id: b } })),
    );
    addLinkRow(
      "Governments:",
      unlocks.governments.map((g) => ({ text: GOVERNMENTS[g].name, ref: { category: "governments", id: g } })),
    );

    if (unlocks.extras.length > 0) {
      addSectionHeader("UNLOCKED TILE EXTRAS");
      for (const exId of unlocks.extras) {
        const ex = TILE_EXTRAS[exId];
        const parts = [`${ex.name}: ${ex.buildTurns} worker turns`];
        if (ex.defenseBonusPct > 0) parts.push(`+${ex.defenseBonusPct}% defense`);
        if (ex.requiresExtra) parts.push(`requires ${TILE_EXTRAS[ex.requiresExtra].name}`);
        drawText(`• ${parts.join("  |  ")}`, innerX + 6, cursor.y, 205, 225, 245);
        cursor.y += 20;
      }
    }
  }

  private renderBuildingDetails(
    buildingId: BuildingId,
    activeNationId: NationId | null,
    innerX: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const b = BUILDINGS[buildingId];
    if (!b) return;

    addSectionHeader("RULESET STATS");
    const effCost = getEffectiveBuildingBuildCost(buildingId, activeNationId);
    const discPct = getBuildingProductionDiscountPct(buildingId, activeNationId);
    const costLine =
      discPct > 0 && activeNationId
        ? `Build Cost: ${effCost} shields (base ${b.buildCost}, -${discPct}% ${NATIONS[activeNationId].name} trait)`
        : `Build Cost: ${b.buildCost} shields`;
    drawText(costLine, innerX, cursor.y, discPct > 0 ? 145 : 225, discPct > 0 ? 238 : 232, discPct > 0 ? 175 : 245);
    cursor.y += 21;
    drawText(`Upkeep: ${b.upkeep} gold/turn   |   Culture: +${b.culturePerTurn}/turn   |   Sabotage Vuln: ${b.sabotage}%`, innerX, cursor.y, 205, 220, 238);
    cursor.y += 21;

    const effects: string[] = [];
    if (b.growthFoodPct > 0) effects.push("Food Retention 50% (size 4), 34% (5-6), 25% (7+); cities size 1-3 keep 50% for free");
    if (b.foodWasteReductionPct > 0) effects.push(`Food Waste -${b.foodWasteReductionPct}%`);
    if (b.sizeCapUnlock) effects.push(`Unlocks City Size > ${b.sizeCapUnlock}`);
    if (b.landDefenseBonusPct > 0) effects.push(`Land Defense +${b.landDefenseBonusPct}%`);
    if (b.seaDefenseBonusPct) effects.push(`Sea Defense +${b.seaDefenseBonusPct}%`);
    if (b.airDefenseBonusPct) effects.push(`Air Defense +${b.airDefenseBonusPct}%`);
    if (b.sdiDefensePct) effects.push(`Nuclear Intercept ${b.sdiDefensePct}%`);
    if (b.shieldBonusPct) effects.push(`Shields +${b.shieldBonusPct}%`);
    if (b.powerPlantTier) effects.push(`Power Plant (${b.powerPlantTier})`);
    if (b.scienceBonusPct > 0) effects.push(`Science +${b.scienceBonusPct}%`);
    if (b.goldBonusPct > 0) effects.push(`Tax Gold +${b.goldBonusPct}%`);
    if (b.luxuryBonusPct > 0) effects.push(`Luxury +${b.luxuryBonusPct}%`);
    if (b.contentCitizens > 0) effects.push(`+${b.contentCitizens} Content Citizens`);
    if (b.warWearinessReduction) effects.push(`War Weariness -${b.warWearinessReduction}`);
    if (b.wasteReductionPct > 0) effects.push(`Waste -${b.wasteReductionPct}%`);
    if (b.corruptionReductionPct > 0) effects.push(`Corruption -${b.corruptionReductionPct}%`);
    if (b.producesVeteranLand) effects.push("Veteran Land Units");
    if (b.producesVeteranSea) effects.push("Veteran Naval Units");
    if (b.producesVeteranAir) effects.push("Veteran Air Units");
    if (b.oceanFoodBonus) effects.push(`Water Food +${b.oceanFoodBonus}`);
    if (b.oceanShieldBonus) effects.push(`Ocean Shields +${b.oceanShieldBonus}`);
    if (b.farmlandFoodPct) effects.push(`Farmland Food +${b.farmlandFoodPct}%`);
    if (b.roadTradeBonusPct) effects.push(`Road/Rail Trade +${b.roadTradeBonusPct}%`);
    if (b.isCapitalization) effects.push("Converts Shields to Gold");
    if (b.isSpacePart) effects.push(`Space Race: ${b.isSpacePart}`);
    if (effects.length > 0) {
      drawText(`Effects: ${effects.join("  |  ")}`, innerX, cursor.y, 175, 225, 245);
      cursor.y += 22;
    }

    addSectionHeader("REQUIREMENTS & DISCOUNTS");
    if (b.techReq) {
      addLinkRow("Requires Tech:", [{ text: TECHS[b.techReq].name, ref: { category: "techs", id: b.techReq } }]);
    }
    if (b.obsoleteBy) {
      addLinkRow("Obsolete By:", [{ text: TECHS[b.obsoleteBy].name, ref: { category: "techs", id: b.obsoleteBy } }]);
    }
    const reqBldgs: BuildingId[] = [
      ...(b.buildingReq ? [b.buildingReq] : []),
      ...(b.requiredBuildings ?? []),
    ];
    if (reqBldgs.length > 0) {
      addLinkRow(
        "Requires Bldg:",
        reqBldgs.map((id) => ({ text: BUILDINGS[id].name, ref: { category: "buildings", id } })),
      );
    }

    const matchingTraits = TRAIT_IDS.filter((tid) => {
      const sampleNation = NATION_IDS.find((nid) => NATIONS[nid].traits.includes(tid));
      return sampleNation ? getBuildingProductionDiscountPct(buildingId, sampleNation) > 0 : false;
    }).filter((tid) => {
      // Check if every nation with this trait gets a discount on this building
      const withTrait = NATION_IDS.filter((nid) => NATIONS[nid].traits.includes(tid));
      return withTrait.length > 0 && withTrait.every((nid) => getBuildingProductionDiscountPct(buildingId, nid) > 0);
    });
    addLinkRow(
      "Trait Discount:",
      matchingTraits.map((tid) => ({ text: TRAITS[tid].name, ref: { category: "traits", id: tid } })),
    );
  }

  private renderUnitDetails(
    unitId: UnitTypeId,
    activeNationId: NationId | null,
    innerX: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const u = UNIT_TYPES[unitId];
    if (!u) return;

    addSectionHeader("COMBAT & LOGISTICS");
    const effCost = getEffectiveUnitBuildCost(unitId, activeNationId);
    const discPct = getUnitProductionDiscountPct(unitId, activeNationId);
    const costLine =
      discPct > 0 && activeNationId
        ? `Build Cost: ${effCost} shields (base ${u.buildCost}, -${discPct}% ${NATIONS[activeNationId].name} trait)`
        : `Build Cost: ${u.buildCost} shields`;
    drawText(costLine, innerX, cursor.y, discPct > 0 ? 145 : 225, discPct > 0 ? 238 : 232, discPct > 0 ? 175 : 245);
    cursor.y += 21;
    drawText(
      `Attack: ${u.attack}   |   Defense: ${u.defense}   |   Hitpoints: ${u.hitpoints}   |   Firepower: ${u.firepower}`,
      innerX,
      cursor.y,
      215,
      228,
      245,
    );
    cursor.y += 21;
    drawText(
      `Move: ${u.moveRate}   |   Vision: ${u.visionRadius}   |   Upkeep: ${u.shieldUpkeep}s / ${u.foodUpkeep}f${u.popCost > 0 ? `   |   Pop Cost: ${u.popCost}` : ""}`,
      innerX,
      cursor.y,
      195,
      215,
      238,
    );
    cursor.y += 21;

    const caps: string[] = [];
    if (u.cargoCapacity > 0) caps.push(`Cargo: ${u.cargoCapacity}`);
    if (u.fuel > 0) caps.push(`Fuel: ${u.fuel}t`);
    if (u.bombardRate > 0) caps.push(`Bombard x${u.bombardRate}`);
    if (u.paratroopersRange) caps.push(`Paradrop Range ${u.paratroopersRange}`);
    if (u.canFoundCity) caps.push("Found City");
    if (u.canWorkTiles) caps.push(u.workSpeedMultiplier ? `Worker (${u.workSpeedMultiplier}x speed)` : "Worker");
    if (u.canTransformTerrain) caps.push("Transform Terrain");
    if (u.igTer) caps.push("Ignores Terrain Cost");
    if (u.igWall) caps.push("Ignores City Walls");
    if (u.marines) caps.push("Amphibious Assault");
    if (u.canEstablishTradeRoute) caps.push("Trade Routes");
    if (u.canEstablishEmbassy) caps.push("Establish Embassy");
    if (u.isSpy) caps.push("Spy Espionage");
    else if (u.isDiplomat) caps.push("Diplomat Espionage");
    if (u.noCityCapture) caps.push("Cannot Capture Cities");
    if (caps.length > 0) {
      drawText(`Capabilities: ${caps.join("  |  ")}`, innerX, cursor.y, 175, 225, 245);
      cursor.y += 22;
    }

    addSectionHeader("TECH, UPGRADES & TRAITS");
    if (u.techReq) {
      addLinkRow("Requires Tech:", [{ text: TECHS[u.techReq].name, ref: { category: "techs", id: u.techReq } }]);
    }
    if (u.govReq) {
      addLinkRow("Requires Gov:", [{ text: GOVERNMENTS[u.govReq].name, ref: { category: "governments", id: u.govReq } }]);
    }
    if (u.obsoleteBy) {
      addLinkRow("Upgrades To:", [{ text: UNIT_TYPES[u.obsoleteBy].name, ref: { category: "units", id: u.obsoleteBy } }]);
    }
    const upgradesFrom = (Object.keys(UNIT_TYPES) as UnitTypeId[]).filter((id) => UNIT_TYPES[id].obsoleteBy === unitId);
    addLinkRow(
      "Replaces:",
      upgradesFrom.map((id) => ({ text: UNIT_TYPES[id].name, ref: { category: "units", id } })),
    );

    const matchingTraits = TRAIT_IDS.filter((tid) => {
      const withTrait = NATION_IDS.filter((nid) => NATIONS[nid].traits.includes(tid));
      return withTrait.length > 0 && withTrait.every((nid) => getUnitProductionDiscountPct(unitId, nid) > 0);
    });
    addLinkRow(
      "Trait Discount:",
      matchingTraits.map((tid) => ({ text: TRAITS[tid].name, ref: { category: "traits", id: tid } })),
    );
  }

  private renderNationDetails(
    nationId: NationId,
    _innerX: number,
    _cursor: { y: number },
    _drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addWrapped: (text: string, r: number, g: number, b: number, indent?: number) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const n = NATIONS[nationId];
    if (!n) return;

    addSectionHeader("TRAITS & LEADERS");
    addLinkRow(
      "Traits:",
      n.traits.map((tid) => ({ text: TRAITS[tid].name, ref: { category: "traits", id: tid } })),
    );
    const leaders = getLeadersForNation(nationId);
    addLinkRow(
      "Leaders:",
      leaders.map((l) => ({ text: `${l.title} ${l.name}`, ref: { category: "leaders", id: l.id } })),
    );

    addSectionHeader("HISTORICAL CITY NAMES");
    addWrapped(n.cityNames.slice(0, 14).join(", "), 195, 212, 232);
  }

  private renderLeaderDetails(
    leaderId: LeaderId,
    innerX: number,
    innerW: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const l = LEADERS[leaderId];
    if (!l) return;
    const n = NATIONS[l.nationId];

    addSectionHeader("NATION & TRAITS");
    addLinkRow("Nation:", [{ text: n.name, ref: { category: "nations", id: n.id } }]);
    addLinkRow(
      "Traits:",
      n.traits.map((tid) => ({ text: TRAITS[tid].name, ref: { category: "traits", id: tid } })),
    );

    addSectionHeader("AI PERSONALITY PROFILE");
    const p = l.personality;
    const bars: Array<{ label: string; value: number; color: [number, number, number] }> = [
      { label: "Aggression", value: p.aggression, color: [235, 105, 105] },
      { label: "Expansion", value: p.expansion, color: [130, 215, 145] },
      { label: "Infrastructure", value: p.infrastructure, color: [235, 195, 110] },
      { label: "Science", value: p.science, color: [110, 195, 255] },
      { label: "Wonder Affinity", value: p.wonderAffinity, color: [215, 155, 245] },
      { label: "Naval Affinity", value: p.navalAffinity, color: [95, 180, 225] },
      { label: "Diplomacy Trust", value: p.diplomacyTrust, color: [145, 225, 195] },
    ];
    const barW = Math.min(260, Math.max(120, innerW - 220));
    for (const bar of bars) {
      drawText(`${bar.label}:`, innerX, cursor.y + 1, 200, 214, 234);
      const bx = innerX + 145;
      this.sdl.setDrawColor(14, 20, 32, 255);
      this.sdl.fillRect(bx, cursor.y + 4, barW, 12);
      this.sdl.setDrawColor(bar.color[0], bar.color[1], bar.color[2], 230);
      this.sdl.fillRect(bx, cursor.y + 4, Math.floor(barW * Math.max(0, Math.min(1, bar.value))), 12);
      this.sdl.setDrawColor(72, 92, 126, 255);
      this.sdl.drawRect(bx, cursor.y + 4, barW, 12);
      drawText(`${Math.round(bar.value * 100)}%`, bx + barW + 10, cursor.y + 1, 185, 205, 230);
      cursor.y += 22;
    }
    drawText(`Preferred Government Style: ${p.preferredGovStyle}`, innerX, cursor.y + 4, 225, 232, 245);
    cursor.y += 24;
  }

  private renderTraitDetails(
    traitId: TraitId,
    innerX: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const t = TRAITS[traitId];
    if (!t) return;

    addSectionHeader("PRODUCTION DISCOUNTS");
    drawText(`Effect: ${t.summary}`, innerX, cursor.y, 165, 235, 185);
    cursor.y += 24;

    const nationsWithTrait = NATION_IDS.filter((nid) => NATIONS[nid].traits.includes(traitId));
    addLinkRow(
      "Nations:",
      nationsWithTrait.map((nid) => ({ text: NATIONS[nid].name, ref: { category: "nations", id: nid } })),
    );

    const discUnits = (Object.keys(UNIT_TYPES) as UnitTypeId[])
      .filter((uid) => nationsWithTrait.length > 0 && nationsWithTrait.every((nid) => getUnitProductionDiscountPct(uid, nid) > 0))
      .slice(0, 12);
    addLinkRow(
      "Units (-25%):",
      discUnits.map((uid) => ({ text: UNIT_TYPES[uid].name, ref: { category: "units", id: uid } })),
    );

    const discBuildings = (Object.keys(BUILDINGS) as BuildingId[])
      .filter((bid) => nationsWithTrait.length > 0 && nationsWithTrait.every((nid) => getBuildingProductionDiscountPct(bid, nid) > 0))
      .slice(0, 12);
    addLinkRow(
      "Buildings:",
      discBuildings.map((bid) => ({ text: BUILDINGS[bid].name, ref: { category: "buildings", id: bid } })),
    );
  }

  private renderTerrainDetails(
    terrainId: TerrainId,
    innerX: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const t = TERRAINS[terrainId];
    if (!t) return;

    addSectionHeader("TERRAIN PROPERTIES");
    drawText(
      `Base Yield: ${formatYield(t.baseYield.food, t.baseYield.shields, t.baseYield.trade)}   |   Move Cost: ${t.moveCost}   |   Defense: +${t.defenseBonusPct}%`,
      innerX,
      cursor.y,
      215,
      228,
      245,
    );
    cursor.y += 21;
    drawText(
      `Found City: ${t.canFoundCity ? "Yes" : "No"}   |   Road Trade: +${t.roadTradeBonus}T   |   Irrigate: ${t.canIrrigate ? `+${t.irrigationFoodBonus}F (${t.irrigationTurns}t)` : "No"}   |   Mine: ${t.canMine ? `+${t.miningShieldBonus}S (${t.miningTurns}t)` : "No"}`,
      innerX,
      cursor.y,
      195,
      215,
      238,
    );
    cursor.y += 22;

    const tr = TERRAIN_TRANSFORMS[terrainId];
    const transformLinks: Array<{ text: string; ref: CivilopediaRef }> = [];
    if (tr.clearResult) transformLinks.push({ text: `Clear -> ${TERRAINS[tr.clearResult].name} (${tr.clearTurns}t)`, ref: { category: "terrains", id: tr.clearResult } });
    if (tr.plantResult) transformLinks.push({ text: `Plant -> ${TERRAINS[tr.plantResult].name} (${tr.plantTurns}t)`, ref: { category: "terrains", id: tr.plantResult } });
    if (tr.transformResult) transformLinks.push({ text: `Transform -> ${TERRAINS[tr.transformResult].name} (${tr.transformTurns}t)`, ref: { category: "terrains", id: tr.transformResult } });
    addLinkRow("Worker Ops:", transformLinks);

    const cl = CLIMATE_TRANSFORMS[terrainId];
    const climateLinks: Array<{ text: string; ref: CivilopediaRef }> = [];
    if (cl.warmerWetter) climateLinks.push({ text: `Warm/Wet -> ${TERRAINS[cl.warmerWetter].name}`, ref: { category: "terrains", id: cl.warmerWetter } });
    if (cl.warmerDrier) climateLinks.push({ text: `Warm/Dry -> ${TERRAINS[cl.warmerDrier].name}`, ref: { category: "terrains", id: cl.warmerDrier } });
    if (cl.coolerWetter) climateLinks.push({ text: `Cool/Wet -> ${TERRAINS[cl.coolerWetter].name}`, ref: { category: "terrains", id: cl.coolerWetter } });
    if (cl.coolerDrier) climateLinks.push({ text: `Cool/Dry -> ${TERRAINS[cl.coolerDrier].name}`, ref: { category: "terrains", id: cl.coolerDrier } });
    addLinkRow("Climate Shift:", climateLinks);

    // Inline Resources sub-section (20 resources surfaced under their native terrains)
    const nativeRes = (Object.keys(RESOURCES) as ResourceId[]).filter((rid) => RESOURCES[rid].terrains.includes(terrainId));
    if (nativeRes.length > 0) {
      addSectionHeader("NATIVE RESOURCES");
      for (const rid of nativeRes) {
        const res = RESOURCES[rid];
        const spr = this.atlas.getSprite(RESOURCE_TAG[rid]);
        let tx = innerX + 6;
        if (spr) {
          this.sdl.drawTexture(spr.tex, spr.rect.x, spr.rect.y, spr.rect.w, spr.rect.h, innerX + 4, cursor.y - 2, 34, 20);
          tx = innerX + 44;
        }
        drawText(
          `${res.name}: ${formatSignedYield(res.bonus.food, res.bonus.shields, res.bonus.trade)}`,
          tx,
          cursor.y,
          225,
          235,
          190,
        );
        cursor.y += 24;
      }
    }
  }

  private renderGovernmentDetails(
    govId: GovernmentId,
    innerX: number,
    cursor: { y: number },
    drawText: DrawTextFn,
    addSectionHeader: (t: string) => void,
    addLinkRow: (label: string, links: readonly { readonly text: string; readonly ref: CivilopediaRef }[]) => void,
  ): void {
    const g = GOVERNMENTS[govId];
    if (!g) return;

    addSectionHeader("ECONOMIC & CIVIC RULES");
    if (g.techReq) {
      addLinkRow("Requires Tech:", [{ text: TECHS[g.techReq].name, ref: { category: "techs", id: g.techReq } }]);
    }
    drawText(
      `Max Rate: ${g.maxRatePct}%   |   Tile Penalty: ${g.outputPenaltyThreshold !== null ? `> ${g.outputPenaltyThreshold} (-1)` : "None"}   |   Trade Bonus: +${g.tileTradeBonus}`,
      innerX,
      cursor.y,
      215,
      228,
      245,
    );
    cursor.y += 21;
    drawText(
      `Corruption: ${g.baseCorruptionPct}% (+${g.corruptionDistPctBeforeCorp}%/tile, ${g.corruptionDistPctAfterCorp}% post-Corp)   |   Waste: ${g.baseWastePct}% (+${g.wasteDistPctBeforeTrade}%/tile)`,
      innerX,
      cursor.y,
      195,
      215,
      238,
    );
    cursor.y += 21;
    drawText(
      `Unit Upkeep: ${g.unitUpkeepFactor}x ${g.unitUpkeepType} (${g.freeUnits} free/city)   |   Martial Law: ${g.martialLawMax} x ${g.martialLawEach}   |   War Unhappy: ${g.warUnhappyPerUnit}/unit`,
      innerX,
      cursor.y,
      195,
      215,
      238,
    );
    cursor.y += 21;
    drawText(
      `Empire Size Base/Step: ${g.empireSizeBase}/${g.empireSizeStep}   |   Senate: ${g.hasSenate ? "Yes" : "No"}   |   Disorder Revolt: ${g.revolutionUnhappyTurns > 0 ? `${g.revolutionUnhappyTurns}t` : "No"}`,
      innerX,
      cursor.y,
      195,
      215,
      238,
    );
    cursor.y += 22;

    const specials: string[] = [];
    if (g.celebrateTradeBonus) specials.push("Celebrate +1 Trade");
    if (g.palaceGoldBonusPct > 0) specials.push(`Palace Gold +${g.palaceGoldBonusPct}%`);
    if (g.scienceBonusPct !== 0) specials.push(`Science ${g.scienceBonusPct > 0 ? "+" : ""}${g.scienceBonusPct}%`);
    if (g.bonusContentCitizens > 0) specials.push(`+${g.bonusContentCitizens} Content/City`);
    if (g.bonusLuxuryPerCity > 0) specials.push(`+${g.bonusLuxuryPerCity} Luxury/City`);
    if (g.landVeteranBonusPct > 0) specials.push(`Land Vet +${g.landVeteranBonusPct}%`);
    if (g.buildingUpkeepFreeUpTo > 0) specials.push(`Free Bldg Upkeep <=${g.buildingUpkeepFreeUpTo}g`);
    if (g.happinessToGold) specials.push("Happiness Buildings -> Tithes Gold");
    if (g.cancelsMysticism) specials.push("Cancels Mysticism Temple Bonus");
    if (specials.length > 0) {
      drawText(`Specials: ${specials.join("  |  ")}`, innerX, cursor.y, 165, 232, 195);
      cursor.y += 22;
    }
  }
}
