import {
  CITY_RADIUS,
  type CityGovernorFocus,
  type CityView,
  computeTileYield,
  getFoodBoxSize,
  type PlayerView,
  type ProductionTarget,
} from "@metis/engine";
import {
  BUILDINGS,
  type CivilopediaRef,
  getBuildingProductionDiscountPct,
  getEffectiveBuildingBuildCost,
  getEffectiveUnitBuildCost,
  getRushBuyCost,
  getUnitProductionDiscountPct,
  type HexCoord,
  hexSpiral,
  hexToIndex,
  type NationId,
  type SpecialistId,
  TECHS,
  UNIT_TYPES,
} from "@metis/shared";
import {
  type HexemplioAtlas,
  RESOURCE_TAG,
  TERRAIN_LAYER0_TAG,
  TERRAIN_LAYER1_TAG,
  TERRAIN_LAYER2_ISOLATED_TAG,
} from "./atlas";
import type { ClientController } from "./client-state";
import { getTileBorderEdges } from "./hex-ownership";
import { drawHexOutline, fillHexPolygon, strokeHexEdge } from "./hex-polygon";
import {
  HEX_COL_STEP,
  HEX_ROW_STEP,
  HEX_TILE_H,
  HEX_TILE_W,
  hexToWorldTopLeft,
  unwrapSegmentEnd,
} from "./hex-projection";
import { playerColor } from "./player-color";
import {
  buildingEffectStrings,
  buildingGenusLabel,
  sameProductionTarget,
  unitCapabilityStrings,
  unitClassLabel,
} from "./production-info";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, measureText, wrapTextToWidth } from "./ui-theme";

export type CityModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "auto_governor" }
  | { readonly kind: "governor_focus"; readonly focus: CityGovernorFocus }
  | { readonly kind: "buy_production" }
  | { readonly kind: "catalog_scroll"; readonly delta: number }
  | { readonly kind: "tile"; readonly tileIdx: number }
  | { readonly kind: "culture_target"; readonly tileIdx: number }
  | { readonly kind: "specialist"; readonly specialist: SpecialistId; readonly delta: number }
  | { readonly kind: "queue_up"; readonly queueIndex: number }
  | { readonly kind: "queue_remove"; readonly queueIndex: number }
  | { readonly kind: "catalog_item"; readonly target: ProductionTarget }
  | { readonly kind: "pedia"; readonly ref: CivilopediaRef };

export interface CityModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: CityModalHit;
}

function productionLabel(
  target: ProductionTarget,
  nationId?: NationId | null,
): { name: string; cost: number; discountPct: number } {
  if (target.kind === "unit") {
    const def = UNIT_TYPES[target.id];
    return {
      name: def.name,
      cost: getEffectiveUnitBuildCost(target.id, nationId),
      discountPct: getUnitProductionDiscountPct(target.id, nationId),
    };
  }
  const def = BUILDINGS[target.id];
  return {
    name: def.name,
    cost: getEffectiveBuildingBuildCost(target.id, nationId),
    discountPct: getBuildingProductionDiscountPct(target.id, nationId),
  };
}

function turnsText(remaining: number, rate: number): string {
  if (remaining <= 0) return "1t";
  if (rate <= 0) return "--";
  return `${Math.ceil(remaining / rate)}t`;
}

/** Raw detail lines for the bottom-right production panel (units and buildings). */
function productionDetailLines(target: ProductionTarget): string[] {
  const lines: string[] = [];
  if (target.kind === "unit") {
    const u = UNIT_TYPES[target.id];
    lines.push(`Class: ${unitClassLabel(u)}   Tech: ${u.techReq ? TECHS[u.techReq].name : "None"}`);
    lines.push(
      `Attack ${u.attack} · Defense ${u.defense} · HP ${u.hitpoints} · Firepower ${u.firepower} · Moves ${u.moveRate} · Vision ${u.visionRadius}`,
    );
    lines.push(
      `Upkeep ${u.shieldUpkeep}s / ${u.foodUpkeep}f` +
        (u.popCost > 0 ? ` · Pop -${u.popCost}` : "") +
        (u.cargoCapacity > 0 ? ` · Cargo ${u.cargoCapacity}` : ""),
    );
    const caps = unitCapabilityStrings(u);
    if (caps.length > 0) lines.push(`Capabilities: ${caps.join(" · ")}`);
    if (u.obsoleteBy) lines.push(`Upgrades to: ${UNIT_TYPES[u.obsoleteBy].name}`);
    return lines;
  }
  const b = BUILDINGS[target.id];
  lines.push(
    `${buildingGenusLabel(b)}   Tech: ${b.techReq ? TECHS[b.techReq].name : "None"}` +
      (b.obsoleteBy ? `   Obsolete: ${TECHS[b.obsoleteBy].name}` : ""),
  );
  lines.push(`Upkeep ${b.upkeep}g/t · Culture +${b.culturePerTurn}/t · Sabotage ${b.sabotage}%`);
  const effects = buildingEffectStrings(b);
  if (effects.length > 0) lines.push(`Effects: ${effects.join(" · ")}`);
  const reqNames = [
    ...(b.buildingReq ? [BUILDINGS[b.buildingReq].name] : []),
    ...(b.requiredBuildings ?? []).map((id) => BUILDINGS[id].name),
  ];
  if (reqNames.length > 0) lines.push(`Requires: ${reqNames.join(" · ")}`);
  return lines;
}

interface HoverBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly target: ProductionTarget;
}

export type { DrawTextFn, DrawTextOptions } from "./ui-theme";

export class CityModalRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas;
  hitBoxes: CityModalHitBox[] = [];
  private hoverBoxes: HoverBox[] = [];
  /** Production target currently under the mouse (drives the detail panel). */
  hoveredProduction: ProductionTarget | null = null;

  constructor(sdl: Sdl3Context, atlas: HexemplioAtlas) {
    this.sdl = sdl;
    this.atlas = atlas;
  }

  /** Updates the hovered production target from cursor position (logical UI coords). */
  updateHover(x: number, y: number): void {
    for (let i = this.hoverBoxes.length - 1; i >= 0; i--) {
      const box = this.hoverBoxes[i]!;
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
        this.hoveredProduction = box.target;
        return;
      }
    }
    this.hoveredProduction = null;
  }

  /** Clears the hovered production target (modal close). */
  clearHover(): void {
    this.hoveredProduction = null;
    this.hoverBoxes = [];
  }

  private isHovering(target: ProductionTarget): boolean {
    return this.hoveredProduction !== null && sameProductionTarget(this.hoveredProduction, target);
  }

  hitTest(x: number, y: number): CityModalHit | null {
    // Check in reverse order so top-most controls (buttons inside hexes/rows) match first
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
    city: CityView,
    controller: ClientController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    this.hoverBoxes = [];
    const details = city.ownDetails;
    if (!details) return;

    const sdl = this.sdl;
    // Dim backdrop
    sdl.setDrawColor(6, 10, 16, 185);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const modalW = Math.min(1520, viewportW - 40);
    const modalH = Math.min(920, viewportH - 40);
    const mx = Math.floor((viewportW - modalW) / 2);
    const my = Math.floor((viewportH - modalH) / 2);

    // Modal frame
    sdl.setDrawColor(22, 28, 40, 250);
    sdl.fillRect(mx, my, modalW, modalH);
    sdl.setDrawColor(100, 130, 180, 255);
    sdl.drawRect(mx, my, modalW, modalH);

    // Header
    const sum = details.summary;
    const foodBox = getFoodBoxSize(city.size);
    const activeProd = productionLabel(details.production, view.self.nationId);
    const growthTurns = turnsText(foodBox - details.foodStock, sum.foodSurplus);
    const prodTurns = turnsText(activeProd.cost - details.shieldStock, sum.shieldSurplus);

    // Close button
    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 12;
    const headerMaxW = Math.max(180, closeX - mx - 26);

    const cultureStatus =
      details.cultureExpandableTileIndices.length > 0
        ? `(${details.nextCultureTileProgress}/${details.nextCultureTileCost})`
        : "(Borders complete)";
    const cityTitle = `${city.name}  (Size ${city.size})   Culture: ${details.culture} (+${sum.culturePerTurn}/t) ${cultureStatus}`;
    const statusTag = sum.inDisorder ? "CIVIL DISORDER!" : sum.celebrating ? "CELEBRATING" : null;
    const statusW = statusTag ? Math.ceil(measureText(drawText, statusTag, "small").w) + 12 : 0;
    const titleMaxW = Math.max(120, headerMaxW - statusW);
    drawText(cityTitle, mx + 18, my + 12, 250, 245, 210, "body", { maxWidth: titleMaxW, shrinkToFit: true });
    if (statusTag) {
      const titleDrawnW = Math.min(titleMaxW, Math.ceil(measureText(drawText, cityTitle, "body").w));
      const sx = mx + 18 + titleDrawnW + 10;
      drawText(statusTag, sx, my + 13, 255, sum.inDisorder ? 95 : 225, 95, "small", {
        maxWidth: Math.max(40, closeX - sx - 8),
      });
    }
    drawText(
      `Food: ${details.foodStock}/${foodBox} (${sum.foodSurplus >= 0 ? "+" : ""}${sum.foodSurplus}/t${sum.wasteFood > 0 ? `, W:-${sum.wasteFood}` : ""}, ${growthTurns})   ` +
        `Shields: ${details.shieldStock}/${activeProd.cost} (${sum.shieldSurplus >= 0 ? "+" : ""}${sum.shieldSurplus}/t, W:-${sum.wasteShields}, ${prodTurns})   ` +
        `Trade: ${sum.netTrade} (C:-${sum.corruptionTrade})  G:${sum.goldOutput} L:${sum.luxuryOutput} S:${sum.scienceOutput}`,
      mx + 18,
      my + 34,
      195,
      215,
      240,
      "small",
      { maxWidth: Math.max(180, closeX - mx - 26) },
    );
    drawText(
      `Citizens: Happy ${sum.happyCitizens} | Content ${sum.contentCitizens} | Unhappy ${sum.unhappyCitizens}` +
        `${sum.warWearinessUnhappy > 0 ? ` (War -${sum.warWearinessUnhappy})` : ""}` +
        `${sum.empireSizeUnhappy > 0 ? ` (Emp -${sum.empireSizeUnhappy})` : ""}` +
        `   Upkeep: Bldg ${sum.buildingUpkeep}g | Unit ${sum.unitGoldUpkeep}g/${sum.unitShieldUpkeep}s`,
      mx + 18,
      my + 52,
      175,
      205,
      225,
      "small",
      { maxWidth: modalW - 36 },
    );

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

    const contentY = my + 78;
    const contentH = modalH - 92;
    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 12, contentY - 6, mx + modalW - 12, contentY - 6);

    // Left pane: 19-tile interactive Hexemplio map
    const leftW = Math.floor(modalW * 0.52);
    this.renderCitizenMap(view, city, mx + 14, contentY, leftW - 20, contentH, drawText);

    // Right pane: Build Queue + Available Catalog
    const rightX = mx + leftW + 6;
    const rightW = modalW - leftW - 20;
    this.renderBuildPanel(city, controller, rightX, contentY, rightW, contentH, drawText);
  }

  private renderCitizenMap(
    view: PlayerView,
    city: CityView,
    px: number,
    py: number,
    pw: number,
    ph: number,
    drawText: DrawTextFn,
  ): void {
    const details = city.ownDetails!;
    const sdl = this.sdl;

    sdl.setDrawColor(14, 18, 26, 255);
    sdl.fillRect(px, py, pw, ph);
    sdl.setDrawColor(55, 70, 95, 255);
    sdl.drawRect(px, py, pw, ph);

    // Auto-Governor button
    const autoW = Math.max(116, Math.ceil(measureText(drawText, "Auto Governor", "small").w) + 18);
    const autoX = px + pw - autoW - 8;
    const autoY = py + 5;

    const specTotal = details.specialists.entertainer + details.specialists.taxman + details.specialists.scientist;
    const unassigned = Math.max(0, city.size - details.workedTileIndices.length - specTotal);
    const hasManualUnassigned = details.manualWorkers && unassigned > 0;
    drawText(
      `Citizens: ${details.workedTileIndices.length}/${city.size} working${unassigned > 0 ? ` (${unassigned} unassigned)` : ""}  [${details.manualWorkers ? "Manual" : "Auto"}]`,
      px + 10,
      py + 5,
      hasManualUnassigned ? 255 : 230,
      hasManualUnassigned ? 210 : 235,
      hasManualUnassigned ? 110 : 245,
      "body",
      { maxWidth: Math.max(80, autoX - px - 16), centerHeight: 24, shrinkToFit: true },
    );

    sdl.setDrawColor(40, 72, 95, 255);
    sdl.fillRect(autoX, autoY, autoW, 24);
    sdl.setDrawColor(110, 175, 220, 255);
    sdl.drawRect(autoX, autoY, autoW, 24);
    drawText("Auto Governor", autoX + 4, autoY, 225, 245, 255, "small", {
      maxWidth: autoW - 8,
      align: "center",
      centerHeight: 24,
    });
    this.hitBoxes.push({ x: autoX, y: autoY, w: autoW, h: 24, action: { kind: "auto_governor" } });

    // Governor Focus preset selector row
    const focusPresets: ReadonlyArray<{ readonly id: CityGovernorFocus; readonly label: string }> = [
      { id: "balanced", label: "Bal" },
      { id: "growth", label: "Food" },
      { id: "production", label: "Prod" },
      { id: "trade", label: "Trd" },
      { id: "science", label: "Sci" },
      { id: "gold", label: "Gold" },
      { id: "celebrate", label: "Cel" },
    ];
    const activeFocus = details.governorFocus ?? "balanced";
    const fBtnY = py + 32;
    const fBtnH = 22;
    const fBtnGap = 4;
    const fBtnW = Math.max(38, Math.floor((pw - 20 - fBtnGap * (focusPresets.length - 1)) / focusPresets.length));
    for (let i = 0; i < focusPresets.length; i++) {
      const preset = focusPresets[i]!;
      const bx = px + 10 + i * (fBtnW + fBtnGap);
      const isSelected = !details.manualWorkers && activeFocus === preset.id;
      if (isSelected) {
        sdl.setDrawColor(55, 110, 155, 255);
      } else {
        sdl.setDrawColor(26, 36, 52, 255);
      }
      sdl.fillRect(bx, fBtnY, fBtnW, fBtnH);
      sdl.setDrawColor(isSelected ? 150 : 75, isSelected ? 215 : 95, isSelected ? 255 : 125, 255);
      sdl.drawRect(bx, fBtnY, fBtnW, fBtnH);
      drawText(
        preset.label,
        bx + 2,
        fBtnY,
        isSelected ? 245 : 190,
        isSelected ? 250 : 205,
        isSelected ? 255 : 225,
        "small",
        {
          maxWidth: fBtnW - 4,
          align: "center",
          centerHeight: fBtnH,
        },
      );
      this.hitBoxes.push({
        x: bx,
        y: fBtnY,
        w: fBtnW,
        h: fBtnH,
        action: { kind: "governor_focus", focus: preset.id },
      });
    }

    const centerCoord: HexCoord = { col: city.col, row: city.row };
    const centerIdx = hexToIndex(centerCoord, view.topology);
    const workedSet = new Set(details.workedTileIndices);
    const workableSet = new Set(details.workableTileIndices);
    const cultureExpandableSet = new Set(details.cultureExpandableTileIndices);

    const mapCenterX = px + pw * 0.5;
    const mapCenterY = py + ph * 0.54;
    const scale = Math.min((pw - 40) / (HEX_COL_STEP * 5.2), (ph - 80) / (HEX_ROW_STEP * 5.4));
    const tileW = HEX_TILE_W * scale;
    const tileH = HEX_TILE_H * scale;
    const cityWorld = hexToWorldTopLeft(centerCoord);
    const ringTiles = hexSpiral(centerCoord, CITY_RADIUS, view.topology);

    // Compute relative world coords (handling 6-way hexWrap cleanly) & sort north-to-south
    const positioned = ringTiles.map((h) => {
      const wtl = unwrapSegmentEnd(cityWorld, hexToWorldTopLeft(h), view.topology);
      const dx = wtl.x - cityWorld.x;
      const dy = wtl.y - cityWorld.y;
      return {
        hex: h,
        idx: hexToIndex(h, view.topology),
        sx: Math.floor(mapCenterX + dx * scale - tileW * 0.5),
        sy: Math.floor(mapCenterY + dy * scale - tileH * 0.5),
      };
    });
    positioned.sort((a, b) => a.sy - b.sy || a.sx - b.sx);
    const drawW = Math.ceil(tileW);
    const drawH = Math.ceil(tileH);

    // Pass 1: terrain sprites only (worked/center tiles bright, workable dim, rest darkest)
    for (const item of positioned) {
      const tile = view.tiles[item.idx]!;
      const isCenter = item.idx === centerIdx;
      const isWorked = workedSet.has(item.idx);
      const isWorkable = workableSet.has(item.idx);
      if (!tile.terrain) continue;

      const tint = isCenter || isWorked ? 255 : isWorkable ? 195 : 115;
      const baseSp = this.atlas.getSprite(TERRAIN_LAYER0_TAG[tile.terrain]);
      if (baseSp) {
        sdl.setTextureColorMod(baseSp.tex, tint, tint, tint);
        sdl.drawTexture(
          baseSp.tex,
          baseSp.rect.x,
          baseSp.rect.y,
          baseSp.rect.w,
          baseSp.rect.h,
          item.sx - 1,
          item.sy,
          drawW + 2,
          drawH + 1,
        );
      }
      const l1Tag = TERRAIN_LAYER1_TAG[tile.terrain];
      if (l1Tag) {
        const l1Sp = this.atlas.getSprite(l1Tag);
        if (l1Sp) {
          sdl.setTextureColorMod(l1Sp.tex, tint, tint, tint);
          sdl.drawTexture(l1Sp.tex, l1Sp.rect.x, l1Sp.rect.y, l1Sp.rect.w, l1Sp.rect.h, item.sx, item.sy, drawW, drawH);
        }
      }
      const l2Tag = TERRAIN_LAYER2_ISOLATED_TAG[tile.terrain];
      if (l2Tag) {
        const l2Sp = this.atlas.getSprite(l2Tag);
        if (l2Sp) {
          sdl.setTextureColorMod(l2Sp.tex, tint, tint, tint);
          sdl.drawTexture(l2Sp.tex, l2Sp.rect.x, l2Sp.rect.y, l2Sp.rect.w, l2Sp.rect.h, item.sx, item.sy, drawW, drawH);
        }
      }
      if (tile.resource) {
        const rSp = this.atlas.getSprite(RESOURCE_TAG[tile.resource]);
        if (rSp) {
          sdl.setTextureColorMod(rSp.tex, tint, tint, tint);
          sdl.drawTexture(rSp.tex, rSp.rect.x, rSp.rect.y, rSp.rect.w, rSp.rect.h, item.sx, item.sy, drawW, drawH);
        }
      }
    }

    // Pass 2a: national borders (after all terrain so neighbours cannot clip them)
    for (const item of positioned) {
      const tile = view.tiles[item.idx]!;
      if (!tile.terrain || tile.ownerId == null) continue;
      const [r, g, b] = playerColor(tile.ownerId, view);
      const alpha = tile.visibility === "fogged" ? 150 : 235;
      sdl.setDrawColor(r, g, b, alpha);
      for (const e of getTileBorderEdges(tile, view)) {
        strokeHexEdge(sdl, item.sx, item.sy, scale, e);
        strokeHexEdge(sdl, item.sx, item.sy, scale, e, 0.045);
      }
    }

    // Pass 2b: worked / center / culture highlights
    for (const item of positioned) {
      const tile = view.tiles[item.idx]!;
      if (!tile.terrain) continue;
      const isCenter = item.idx === centerIdx;
      const isWorked = workedSet.has(item.idx);
      if (isCenter) {
        fillHexPolygon(sdl, item.sx, item.sy, scale, 100, 210, 255, 45);
        drawHexOutline(sdl, item.sx, item.sy, scale, 100, 210, 255, 245);
        drawHexOutline(sdl, item.sx, item.sy, scale, 100, 210, 255, 170, 0.045);
      } else if (isWorked) {
        fillHexPolygon(sdl, item.sx, item.sy, scale, 255, 226, 120, 60);
        drawHexOutline(sdl, item.sx, item.sy, scale, 255, 226, 120, 245);
        drawHexOutline(sdl, item.sx, item.sy, scale, 255, 226, 120, 170, 0.045);
      } else if (details.cultureTargetTileIdx === item.idx) {
        drawHexOutline(sdl, item.sx, item.sy, scale, 215, 120, 255, 255);
        drawHexOutline(sdl, item.sx, item.sy, scale, 215, 120, 255, 200, 0.045);
      } else if (cultureExpandableSet.has(item.idx)) {
        drawHexOutline(sdl, item.sx, item.sy, scale, 115, 78, 145, 200);
      }
    }

    // Pass 3: yield badges and hitboxes (above borders and glows)
    for (const item of positioned) {
      const tile = view.tiles[item.idx]!;
      if (!tile.terrain) continue;
      const isCenter = item.idx === centerIdx;
      const isWorked = workedSet.has(item.idx);
      const isWorkable = workableSet.has(item.idx);

      // Compute exact tile yield for badge
      const y = computeTileYield(
        {
          col: tile.col,
          row: tile.row,
          terrain: tile.terrain,
          resource: tile.resource ?? null,
          extras: new Set(tile.extras ?? []),
          ownerId: tile.ownerId ?? null,
          fortressOwnerId: null,
          continentId: 0,
        },
        view.self.government,
        isCenter,
        {
          celebrating: details.celebrating,
          hasRailroad: view.self.knownTechs.includes("railroad"),
          hasSupermarket: details.buildings.includes("supermarket"),
          hasHarbor: details.buildings.includes("harbor"),
          hasOffshorePlatform: details.buildings.includes("offshore_platform"),
          hasSuperHighways: details.buildings.includes("super_highways"),
          hasColossus: details.buildings.includes("colossus"),
          hasAppianWayHome: details.buildings.includes("appian_way"),
        },
      );

      const cx = item.sx + tileW * 0.5;
      const cy = item.sy + tileH * 0.5;

      const isCultureTarget = details.cultureTargetTileIdx === item.idx;
      const isCultureExpandable = cultureExpandableSet.has(item.idx);

      sdl.setDrawColor(14, 18, 26, 200);
      sdl.fillRect(cx - 22, cy - 9, 44, 18);
      drawText(
        `${y.food}/${y.shields}/${y.trade}`,
        cx - 18,
        cy - 9,
        isWorked || isCenter ? 255 : isCultureTarget ? 235 : isWorkable ? 195 : 145,
        isWorked || isCenter ? 245 : isCultureTarget ? 165 : isWorkable ? 205 : 145,
        isCultureTarget ? 255 : 175,
      );
      if (isCultureTarget) {
        drawText("CULT", cx - 15, cy + 11, 225, 150, 255);
      }

      if (!isCenter && (isWorked || isWorkable)) {
        this.hitBoxes.push({
          x: cx - tileW * 0.34,
          y: cy - tileH * 0.42,
          w: tileW * 0.68,
          h: tileH * 0.84,
          action: { kind: "tile", tileIdx: item.idx },
        });
      } else if (!isCenter && isCultureExpandable) {
        this.hitBoxes.push({
          x: cx - tileW * 0.34,
          y: cy - tileH * 0.42,
          w: tileW * 0.68,
          h: tileH * 0.84,
          action: { kind: "culture_target", tileIdx: item.idx },
        });
      }
    }

    // Interactive Specialists bar at bottom of left pane
    const specBarY = py + ph - 52;
    sdl.setDrawColor(22, 28, 42, 255);
    sdl.fillRect(px + 6, specBarY, pw - 12, 28);
    sdl.setDrawColor(65, 82, 112, 255);
    sdl.drawRect(px + 6, specBarY, pw - 12, 28);

    const specDefs: Array<{ id: SpecialistId; label: string; count: number; color: [number, number, number] }> = [
      { id: "entertainer", label: "Ent", count: details.specialists.entertainer, color: [235, 145, 205] },
      { id: "taxman", label: "Tax", count: details.specialists.taxman, color: [245, 210, 95] },
      { id: "scientist", label: "Sci", count: details.specialists.scientist, color: [120, 200, 255] },
    ];
    const slotW = Math.floor((pw - 20) / 3);
    for (let i = 0; i < specDefs.length; i++) {
      const s = specDefs[i]!;
      const sx = px + 10 + i * slotW;
      const mX = sx + slotW - 50;
      drawText(`${s.label}:${s.count}`, sx + 4, specBarY, s.color[0], s.color[1], s.color[2], "small", {
        maxWidth: Math.max(30, mX - sx - 8),
        centerHeight: 28,
      });

      sdl.setDrawColor(46, 54, 72, 255);
      sdl.fillRect(mX, specBarY + 4, 20, 20);
      sdl.setDrawColor(120, 140, 175, 255);
      sdl.drawRect(mX, specBarY + 4, 20, 20);
      drawText("-", mX, specBarY + 4, 240, 245, 255, "small", { maxWidth: 20, align: "center", centerHeight: 20 });
      this.hitBoxes.push({
        x: mX,
        y: specBarY + 4,
        w: 20,
        h: 20,
        action: { kind: "specialist", specialist: s.id, delta: -1 },
      });

      const pX = sx + slotW - 26;
      sdl.setDrawColor(46, 54, 72, 255);
      sdl.fillRect(pX, specBarY + 4, 20, 20);
      sdl.setDrawColor(120, 140, 175, 255);
      sdl.drawRect(pX, specBarY + 4, 20, 20);
      drawText("+", pX, specBarY + 4, 240, 245, 255, "small", { maxWidth: 20, align: "center", centerHeight: 20 });
      this.hitBoxes.push({
        x: pX,
        y: specBarY + 4,
        w: 20,
        h: 20,
        action: { kind: "specialist", specialist: s.id, delta: 1 },
      });
    }

    drawText(
      "Click owned hexes: workers | unowned: next culture tile | +/- Spec",
      px + 10,
      py + ph - 20,
      155,
      175,
      200,
      "small",
      {
        maxWidth: pw - 20,
      },
    );
  }

  private renderBuildPanel(
    city: CityView,
    controller: ClientController,
    px: number,
    py: number,
    pw: number,
    ph: number,
    drawText: DrawTextFn,
  ): void {
    const details = city.ownDetails!;
    const sdl = this.sdl;

    sdl.setDrawColor(16, 21, 32, 255);
    sdl.fillRect(px, py, pw, ph);
    sdl.setDrawColor(55, 70, 95, 255);
    sdl.drawRect(px, py, pw, ph);

    let y = py + 8;
    drawText("BUILD QUEUE", px + 10, y, 255, 220, 120);
    y += 22;

    // Active production row + Rush-Buy button
    const nationId = controller.view?.self.nationId;
    const active = productionLabel(details.production, nationId);
    const activeTurns = turnsText(active.cost - details.shieldStock, details.summary.shieldSurplus);
    const isCap = details.production.kind === "building" && Boolean(BUILDINGS[details.production.id].isCapitalization);
    const remShields = Math.max(0, active.cost - details.shieldStock);
    const buyKind: "unit" | "improvement" | "wonder" =
      details.production.kind === "unit"
        ? "unit"
        : BUILDINGS[details.production.id].isSmallWonder
          ? "wonder"
          : "improvement";
    const buyCost = isCap
      ? 0
      : getRushBuyCost(remShields, details.shieldStock, buyKind, Boolean(details.firstProductionTurn));
    const canBuy =
      !isCap &&
      !details.boughtThisTurn &&
      remShields > 0 &&
      !details.inDisorder &&
      (controller.view?.self.gold ?? 0) >= buyCost;

    const buyBtnW = 94;
    const pediaW = 24;
    const activeRowW = pw - 26 - buyBtnW - pediaW;
    const activeHovered = this.isHovering(details.production);
    sdl.setDrawColor(activeHovered ? 48 : 38, activeHovered ? 68 : 60, activeHovered ? 98 : 88, 255);
    sdl.fillRect(px + 8, y, activeRowW, 24);
    sdl.setDrawColor(activeHovered ? 245 : 120, activeHovered ? 210 : 175, activeHovered ? 110 : 235, 255);
    sdl.drawRect(px + 8, y, activeRowW, 24);
    this.hoverBoxes.push({ x: px + 8, y, w: activeRowW, h: 24, target: details.production });
    drawText(
      isCap
        ? `1. ${active.name} (Shields -> Gold)`
        : `1. ${active.name} (${details.shieldStock}/${active.cost}s, ${activeTurns})`,
      px + 14,
      y,
      245,
      250,
      255,
      "body",
      { maxWidth: Math.max(40, activeRowW - 12), centerHeight: 24, shrinkToFit: true },
    );

    const activePediaX = px + pw - 8 - buyBtnW - 4 - pediaW;
    sdl.setDrawColor(40, 56, 84, 255);
    sdl.fillRect(activePediaX, y, pediaW, 24);
    sdl.setDrawColor(115, 160, 225, 255);
    sdl.drawRect(activePediaX, y, pediaW, 24);
    drawText("?", activePediaX, y, 215, 238, 255, "small", { maxWidth: pediaW, align: "center", centerHeight: 24 });
    this.hitBoxes.push({
      x: activePediaX,
      y,
      w: pediaW,
      h: 24,
      action: {
        kind: "pedia",
        ref: { category: details.production.kind === "unit" ? "units" : "buildings", id: details.production.id },
      },
    });

    const buyX = px + pw - 8 - buyBtnW;
    sdl.setDrawColor(canBuy ? 42 : 34, canBuy ? 88 : 38, canBuy ? 56 : 46, 255);
    sdl.fillRect(buyX, y, buyBtnW, 24);
    sdl.setDrawColor(canBuy ? 120 : 75, canBuy ? 215 : 85, canBuy ? 145 : 95, 255);
    sdl.drawRect(buyX, y, buyBtnW, 24);
    drawText(
      isCap ? "N/A" : details.boughtThisTurn ? "Bought" : `Buy ${buyCost}g`,
      buyX + 4,
      y,
      canBuy ? 235 : 135,
      canBuy ? 255 : 145,
      canBuy ? 225 : 155,
      "small",
      { maxWidth: buyBtnW - 8, align: "center", centerHeight: 24 },
    );
    if (canBuy) {
      this.hitBoxes.push({ x: buyX, y, w: buyBtnW, h: 24, action: { kind: "buy_production" } });
    }
    y += 28;

    // Queued items (show up to 5)
    const maxQueueShown = 5;
    for (let i = 0; i < Math.min(maxQueueShown, details.buildQueue.length); i++) {
      const q = details.buildQueue[i]!;
      const info = productionLabel(q, nationId);
      const t = turnsText(info.cost, details.summary.shieldSurplus);
      const qHovered = this.isHovering(q);
      sdl.setDrawColor(qHovered ? 48 : 28, qHovered ? 68 : 36, qHovered ? 98 : 52, 255);
      sdl.fillRect(px + 8, y, pw - 16, 24);
      if (qHovered) {
        sdl.setDrawColor(245, 210, 110, 255);
        sdl.drawRect(px + 8, y, pw - 16, 24);
      }
      this.hoverBoxes.push({ x: px + 8, y, w: pw - 16, h: 24, target: q });
      const qPediaX = px + pw - 102;
      drawText(`${i + 2}. ${info.name} (${info.cost}s, ${t})`, px + 14, y, 215, 225, 240, "body", {
        maxWidth: Math.max(40, qPediaX - (px + 18)),
        centerHeight: 24,
        shrinkToFit: true,
      });

      // [?] info button
      sdl.setDrawColor(40, 56, 84, 255);
      sdl.fillRect(qPediaX, y + 2, 22, 20);
      drawText("?", qPediaX, y + 2, 215, 238, 255, "small", { maxWidth: 22, align: "center", centerHeight: 20 });
      this.hitBoxes.push({
        x: qPediaX,
        y: y + 2,
        w: 22,
        h: 20,
        action: { kind: "pedia", ref: { category: q.kind === "unit" ? "units" : "buildings", id: q.id } },
      });

      // [Up] button
      const upX = px + pw - 74;
      sdl.setDrawColor(46, 66, 95, 255);
      sdl.fillRect(upX, y + 2, 30, 20);
      drawText("Up", upX, y + 2, 220, 235, 255, "small", { maxWidth: 30, align: "center", centerHeight: 20 });
      this.hitBoxes.push({ x: upX, y: y + 2, w: 30, h: 20, action: { kind: "queue_up", queueIndex: i } });

      // [X] button
      const rmX = px + pw - 38;
      sdl.setDrawColor(105, 42, 46, 255);
      sdl.fillRect(rmX, y + 2, 26, 20);
      drawText("X", rmX, y + 2, 255, 220, 220, "small", { maxWidth: 26, align: "center", centerHeight: 20 });
      this.hitBoxes.push({ x: rmX, y: y + 2, w: 26, h: 20, action: { kind: "queue_remove", queueIndex: i } });

      y += 26;
    }

    y += 8;
    sdl.setDrawColor(55, 70, 95, 255);
    sdl.drawLine(px + 8, y, px + pw - 8, y);
    y += 8;

    const scUpX = px + pw - 64;
    const scDnX = px + pw - 34;
    drawText("ADD TO QUEUE (L-Click: Queue | R-Click: Now | Wheel: Scroll)", px + 10, y, 185, 215, 245, "small", {
      maxWidth: Math.max(80, scUpX - (px + 14)),
      centerHeight: 18,
    });
    // Scroll Up / Down buttons for large M4 catalog
    sdl.setDrawColor(40, 52, 74, 255);
    sdl.fillRect(scUpX, y - 1, 24, 18);
    sdl.fillRect(scDnX, y - 1, 24, 18);
    drawText("^", scUpX, y - 1, 220, 235, 255, "small", { maxWidth: 24, align: "center", centerHeight: 18 });
    drawText("v", scDnX, y - 1, 220, 235, 255, "small", { maxWidth: 24, align: "center", centerHeight: 18 });
    this.hitBoxes.push({ x: scUpX, y: y - 1, w: 24, h: 18, action: { kind: "catalog_scroll", delta: -2 } });
    this.hitBoxes.push({ x: scDnX, y: y - 1, w: 24, h: 18, action: { kind: "catalog_scroll", delta: 2 } });
    y += 22;

    const options = controller.getAvailableProductionOptions(city);
    const colW = Math.floor((pw - 24) / 2);
    const footerH = 46;
    const detailH = Math.max(120, Math.min(176, Math.floor(ph * 0.24)));
    const detailY = py + ph - footerH - detailH;
    const maxY = detailY - 6;
    const maxVisibleRows = Math.max(1, Math.floor((maxY - y) / 26));
    const totalRows = Math.ceil(options.length / 2);
    const maxScroll = Math.max(0, totalRows - maxVisibleRows);
    const scrollRow = Math.max(0, Math.min(maxScroll, controller.cityCatalogScroll));
    controller.cityCatalogScroll = scrollRow;

    const startIdx = scrollRow * 2;
    for (let i = startIdx; i < options.length; i++) {
      const opt = options[i]!;
      const rel = i - startIdx;
      const col = rel % 2;
      const row = Math.floor(rel / 2);
      const bx = px + 8 + col * (colW + 8);
      const by = y + row * 26;
      if (by + 24 > maxY) break;

      const info = productionLabel(opt, nationId);
      const isUnit = opt.kind === "unit";
      const tag =
        !isUnit && BUILDINGS[opt.id].isSmallWonder
          ? "[SW] "
          : !isUnit && BUILDINGS[opt.id].isCapitalization
            ? "[G] "
            : "";
      const discTag = info.discountPct > 0 ? ` -${info.discountPct}%` : "";
      const cHovered = this.isHovering(opt);
      if (cHovered) {
        sdl.setDrawColor(48, 68, 98, 255);
      } else {
        sdl.setDrawColor(isUnit ? 32 : 42, isUnit ? 44 : 40, isUnit ? 62 : 56, 255);
      }
      sdl.fillRect(bx, by, colW, 22);
      sdl.setDrawColor(
        cHovered ? 245 : info.discountPct > 0 ? 110 : 75,
        cHovered ? 210 : info.discountPct > 0 ? 185 : 95,
        cHovered ? 110 : info.discountPct > 0 ? 140 : 130,
        255,
      );
      sdl.drawRect(bx, by, colW, 22);
      this.hoverBoxes.push({ x: bx, y: by, w: colW, h: 22, target: opt });
      const cpX = bx + colW - 21;
      drawText(
        `${tag}${info.name} (${info.cost}s${discTag})`,
        bx + 6,
        by,
        isUnit ? 220 : 245,
        isUnit ? 235 : 225,
        isUnit ? 255 : 185,
        "small",
        { maxWidth: Math.max(24, cpX - (bx + 9)), centerHeight: 22 },
      );
      this.hitBoxes.push({ x: bx, y: by, w: colW - 22, h: 22, action: { kind: "catalog_item", target: opt } });
      // Compact [?] info button on right edge of catalog item (preserves R-click for immediate production)
      sdl.setDrawColor(38, 54, 80, 255);
      sdl.fillRect(cpX, by + 1, 20, 20);
      sdl.setDrawColor(105, 148, 212, 255);
      sdl.drawRect(cpX, by + 1, 20, 20);
      drawText("?", cpX, by + 1, 215, 238, 255, "small", { maxWidth: 20, align: "center", centerHeight: 20 });
      this.hitBoxes.push({
        x: cpX,
        y: by + 1,
        w: 20,
        h: 20,
        action: { kind: "pedia", ref: { category: isUnit ? "units" : "buildings", id: opt.id } },
      });
    }

    // Production detail panel (active queue item, or whatever the mouse hovers)
    if (
      this.hoveredProduction !== null &&
      !this.hoverBoxes.some((b) => sameProductionTarget(b.target, this.hoveredProduction!))
    ) {
      this.hoveredProduction = null;
    }
    const isHovered = this.hoveredProduction !== null;
    const detailTarget = this.hoveredProduction ?? details.production;
    const detailInfo = productionLabel(detailTarget, nationId);
    const detailCost = detailInfo.cost - (isHovered ? 0 : details.shieldStock);
    const detailTurns = turnsText(detailCost, details.summary.shieldSurplus);
    const detailInnerW = pw - 28;
    sdl.setDrawColor(20, 27, 41, 255);
    sdl.fillRect(px + 8, detailY, pw - 16, detailH);
    sdl.setDrawColor(120, 160, 220, 255);
    sdl.drawRect(px + 8, detailY, pw - 16, detailH);
    drawText(
      isHovered ? "PRODUCTION DETAIL · HOVER" : "PRODUCTION DETAIL · ACTIVE",
      px + 14,
      detailY + 4,
      238,
      208,
      128,
      "small",
      { maxWidth: detailInnerW },
    );
    drawText(
      `${detailInfo.name}   ${detailInfo.cost}s${detailInfo.discountPct > 0 ? ` (-${detailInfo.discountPct}%)` : ""}   ${detailTurns}`,
      px + 14,
      detailY + 20,
      255,
      245,
      215,
      "body",
      { maxWidth: detailInnerW, shrinkToFit: true },
    );
    const bodyLines = productionDetailLines(detailTarget).flatMap((line) =>
      wrapTextToWidth(drawText, line, detailInnerW, "small"),
    );
    const bodyLimit = detailY + detailH - 22;
    let bodyY = detailY + 40;
    for (const line of bodyLines) {
      if (bodyY + 14 > bodyLimit) break;
      drawText(line, px + 14, bodyY, 190, 205, 230, "small", { maxWidth: detailInnerW });
      bodyY += 15;
    }
    const totalQueueCost = details.buildQueue.reduce((s, q) => s + productionLabel(q, nationId).cost, 0);
    drawText(
      `Queue: ${details.buildQueue.length} item(s) · ${totalQueueCost}s total`,
      px + 14,
      detailY + detailH - 16,
      150,
      170,
      200,
      "small",
      { maxWidth: detailInnerW },
    );

    // Buildings already built & active trade routes
    const builtNames = details.buildings.map((b) => BUILDINGS[b].name).join(", ") || "None";
    const routeText =
      details.tradeRoutes.length > 0
        ? details.tradeRoutes
            .map((r) => `${r.partnerCityName}(+${r.tradePerTurn}t${r.intercontinental ? ",IC" : ""})`)
            .join(", ")
        : "None";
    drawText(`Routes: ${routeText}`, px + 10, py + ph - 44, 150, 215, 240, "small", { maxWidth: pw - 20 });
    drawText(`Built: ${builtNames}`, px + 10, py + ph - 24, 175, 195, 175, "small", { maxWidth: pw - 20 });
  }
}
