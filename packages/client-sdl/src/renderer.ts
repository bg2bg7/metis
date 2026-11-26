import type { CityView, PlayerView, TileView, UnitView } from "@arete/engine";
import { BUILDINGS, GOVERNMENTS, hexToIndex, NATIONS, SINGLE_MOVE, TECHS, TERRAINS, UNIT_TYPES, wrapCoord } from "@arete/shared";
import type { Pointer } from "bun:ffi";
import {
  HexemplioAtlas,
  RESOURCE_TAG,
  TERRAIN_LAYER0_TAG,
  TERRAIN_LAYER1_TAG,
  UNIT_TAG,
} from "./atlas";
import { CityModalRenderer } from "./city-modal";
import { CivilopediaModalRenderer, type CivilopediaState } from "./civilopedia-modal";
import type { ClientController } from "./client-state";
import { DiploModalRenderer } from "./diplo-modal";
import { EmpireModalRenderer } from "./empire-modal";
import { EventFeedRenderer } from "./event-feed";
import { GovModalRenderer } from "./gov-modal";
import {
  Camera,
  HEX_COL_STEP,
  HEX_TILE_H,
  HEX_TILE_W,
  hexToWorldCenter,
  hexToWorldTopLeft,
  unwrapSegmentEndX,
} from "./hex-projection";
import { LobbyRenderer, type LobbyController } from "./lobby-screen";
import { MinimapRenderer } from "./minimap";
import { OptionsModalRenderer } from "./options-modal";
import {
  REPLAY_BOTTOM_BAR_H,
  ReplayHudRenderer,
  type ReplayViewerController,
} from "./replay-viewer";
import type { FontVariant, Sdl3Context } from "./sdl3";
import { computeSettlerSitePreview } from "./settler-preview";
import { SpaceModalRenderer } from "./space-modal";
import { SpyModalRenderer } from "./spy-modal";
import { StackPanelRenderer } from "./stack-panel";
import { TechModalRenderer } from "./tech-modal";
import { drawPillBadge, drawTooltipBox, UI_THEME } from "./ui-theme";

export const TOP_BAR_H = 38;
export const BOTTOM_BAR_H = 96;

export interface HudButtonRect {
  readonly id:
    | "end_turn"
    | "reset_turn"
    | "undo_order"
    | "open_tech"
    | "open_gov"
    | "open_diplo"
    | "open_space"
    | "open_empire"
    | "open_civilopedia"
    | "open_city"
    | "toggle_auto"
    | "options";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

// Exact Hexemplio flat-top hex polygon vertices within a 126x64 sprite
const HEX_VERTS: readonly [number, number][] = [
  [46, 0],
  [79, 0],
  [108, 32],
  [79, 63],
  [46, 63],
  [17, 32],
];

const PLAYER_COLORS: readonly [number, number, number][] = [
  [80, 170, 255],  // P1 Blue
  [240, 85, 85],   // P2 Red
  [90, 215, 110],  // P3 Green
  [245, 200, 70],  // P4 Gold
  [200, 110, 240], // P5 Purple
  [90, 225, 225],  // P6 Cyan
];

function playerColor(ownerId: number, view?: PlayerView): [number, number, number] {
  if (view) {
    const p = view.players.find((pl) => pl.id === ownerId);
    if (p?.nationId) {
      const c = NATIONS[p.nationId].color;
      return [c[0], c[1], c[2]];
    }
  }
  return PLAYER_COLORS[Math.max(0, ownerId - 1) % PLAYER_COLORS.length]!;
}

interface CachedText {
  tex: Pointer;
  w: number;
  h: number;
}

export class ClientRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas;
  private readonly textCache = new Map<string, CachedText>();
  readonly cityModal: CityModalRenderer;
  readonly techModal: TechModalRenderer;
  readonly optionsModal: OptionsModalRenderer;
  readonly govModal: GovModalRenderer;
  readonly diploModal: DiploModalRenderer;
  readonly spaceModal: SpaceModalRenderer;
  readonly spyModal: SpyModalRenderer;
  readonly empireModal: EmpireModalRenderer;
  readonly civilopediaModal: CivilopediaModalRenderer;
  readonly minimap: MinimapRenderer;
  readonly eventFeed: EventFeedRenderer;
  readonly stackPanel: StackPanelRenderer;
  readonly lobbyRenderer: LobbyRenderer;
  readonly replayHud: ReplayHudRenderer;
  hudButtons: HudButtonRect[] = [];

  constructor(sdl: Sdl3Context, atlas: HexemplioAtlas) {
    this.sdl = sdl;
    this.atlas = atlas;
    this.cityModal = new CityModalRenderer(sdl, atlas);
    this.techModal = new TechModalRenderer(sdl);
    this.optionsModal = new OptionsModalRenderer(sdl);
    this.govModal = new GovModalRenderer(sdl);
    this.diploModal = new DiploModalRenderer(sdl);
    this.spaceModal = new SpaceModalRenderer(sdl);
    this.spyModal = new SpyModalRenderer(sdl);
    this.empireModal = new EmpireModalRenderer(sdl, atlas);
    this.civilopediaModal = new CivilopediaModalRenderer(sdl, atlas);
    this.minimap = new MinimapRenderer(sdl);
    this.eventFeed = new EventFeedRenderer(sdl);
    this.stackPanel = new StackPanelRenderer(sdl);
    this.lobbyRenderer = new LobbyRenderer(sdl);
    this.replayHud = new ReplayHudRenderer(sdl);
  }

  renderLobby(
    lobby: LobbyController,
    viewportW: number,
    viewportH: number,
    civilopedia?: CivilopediaState,
  ): void {
    const showPedia = Boolean(civilopedia?.open);
    this.lobbyRenderer.render(lobby, viewportW, viewportH, this.drawText, !showPedia);
    if (showPedia && civilopedia) {
      this.civilopediaModal.render(civilopedia, viewportW, viewportH, this.drawText, null);
      this.sdl.present();
    }
  }

  renderReplay(replay: ReplayViewerController, camera: Camera): void {
    const sdl = this.sdl;
    sdl.setDrawColor(14, 18, 26, 255);
    sdl.clear();

    const view = replay.getCurrentView();
    const readOnlyController = {
      options: {
        showTileBorders: false,
        showNationalBorders: true,
        showMinimap: true,
        soundEnabled: false,
      },
      selectedUnitId: null,
      selectedCityId: null,
      openCityModalId: null,
      techModalOpen: false,
      optionsModalOpen: false,
      govModalOpen: false,
      diploModalOpen: false,
      spaceModalOpen: false,
      spyModal: null,
      investigatedCity: null,
      recentMapMarkers: [],
      hoveredHex: null,
      hoverPath: [],
      hoverOdds: null,
      getUnitPlans: () => new Map(),
      getSelectedUnit: () => null,
    } as unknown as ClientController;

    this.renderMap(view, readOnlyController, camera);
    this.minimap.render(view, camera, REPLAY_BOTTOM_BAR_H, this.drawText);
    this.replayHud.render(replay, camera.viewportW, camera.viewportH, this.drawText);
    if (replay.empireModal.open) {
      this.empireModal.render(
        view,
        replay.empireModal,
        camera.viewportW,
        camera.viewportH,
        this.drawText,
        replay.pov === "observer",
      );
    }
    sdl.present();
  }

  private getTextEntry(
    text: string,
    r = 240,
    g = 240,
    b = 245,
    variant: FontVariant = "body",
  ): CachedText | null {
    if (!text) return null;
    const key = `${variant}:${r},${g},${b}:${text}`;
    let entry = this.textCache.get(key);
    if (!entry) {
      if (this.textCache.size > 700) {
        for (const old of this.textCache.values()) {
          this.sdl.destroyTexture(old.tex);
        }
        this.textCache.clear();
      }
      const created = this.sdl.createTextTexture(text, r, g, b, 255, variant);
      if (!created) return null;
      entry = created;
      this.textCache.set(key, entry);
    }
    return entry;
  }

  private drawText = (
    text: string,
    x: number,
    y: number,
    r = 240,
    g = 240,
    b = 245,
    variant: FontVariant = "body",
  ): void => {
    const entry = this.getTextEntry(text, r, g, b, variant);
    if (!entry) return;
    this.sdl.drawFullTexture(entry.tex, x, y, entry.w, entry.h);
  };

  render(controller: ClientController, camera: Camera): void {
    const sdl = this.sdl;
    sdl.setDrawColor(14, 18, 26, 255);
    sdl.clear();

    const view = controller.getPreviewView();
    if (!view) {
      this.drawText(controller.statusMessage, 24, 24);
      sdl.present();
      return;
    }

    this.renderMap(view, controller, camera);
    this.renderHud(view, controller, camera);

    if (controller.options.showMinimap) {
      this.minimap.render(view, camera, BOTTOM_BAR_H, this.drawText);
    } else {
      this.minimap.lastRect = null;
    }
    this.eventFeed.render(
      controller.eventLog,
      controller.eventFeedExpanded,
      controller.eventFeedScroll,
      camera.viewportW,
      TOP_BAR_H,
      this.drawText,
    );
    this.stackPanel.render(
      controller.getUnitsAtSelectedHex(),
      controller.selectedUnitId,
      view.self.id,
      controller.getUnitPlans(),
      camera.viewportH,
      BOTTOM_BAR_H,
      this.drawText,
    );

    const modalCity = controller.getOpenModalCity();
    if (modalCity) {
      this.cityModal.render(view, modalCity, controller, camera.viewportW, camera.viewportH, this.drawText);
    } else if (controller.techModalOpen) {
      this.techModal.render(view, controller, camera.viewportW, camera.viewportH, this.drawText);
    } else if (controller.govModalOpen) {
      this.govModal.render(view, camera.viewportW, camera.viewportH, this.drawText);
    } else if (controller.diploModalOpen) {
      this.diploModal.render(
        view,
        camera.viewportW,
        camera.viewportH,
        this.drawText,
        controller.selectedDiploPlayerId,
        controller.lastDiploEventByPlayer,
      );
    } else if (controller.spaceModalOpen) {
      this.spaceModal.render(view, controller, camera.viewportW, camera.viewportH, this.drawText);
    } else if (controller.empireModal.open) {
      this.empireModal.render(view, controller.empireModal, camera.viewportW, camera.viewportH, this.drawText, false);
    } else if (controller.optionsModalOpen) {
      this.optionsModal.render(controller, camera.viewportW, camera.viewportH, this.drawText);
    } else if (controller.spyModal) {
      this.spyModal.renderActionPicker(view, controller.spyModal, camera.viewportW, camera.viewportH, this.drawText);
    } else if (controller.investigatedCity) {
      this.spyModal.renderInvestigationReport(controller.investigatedCity, camera.viewportW, camera.viewportH, this.drawText);
    } else if (view.gameOver) {
      this.renderGameOverBanner(view, camera.viewportW, camera.viewportH);
    }

    // Civilopedia stacks cleanly on top of any active modal
    if (controller.civilopedia.open) {
      const selfNationId = view.players.find((p) => p.id === view.self.id)?.nationId ?? null;
      this.civilopediaModal.render(
        controller.civilopedia,
        camera.viewportW,
        camera.viewportH,
        this.drawText,
        selfNationId,
      );
    }

    sdl.present();
  }

  private drawHexOutline(
    sx: number,
    sy: number,
    z: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    this.sdl.setDrawColor(r, g, b, a);
    for (let i = 0; i < HEX_VERTS.length; i++) {
      const [x1, y1] = HEX_VERTS[i]!;
      const [x2, y2] = HEX_VERTS[(i + 1) % HEX_VERTS.length]!;
      this.sdl.drawLine(sx + x1 * z, sy + y1 * z, sx + x2 * z, sy + y2 * z);
    }
  }

  private renderMap(view: PlayerView, controller: ClientController, camera: Camera): void {
    const { topology } = view;
    const mapPixelW = topology.width * HEX_COL_STEP;
    const z = camera.zoom;
    const tileW = Math.ceil(HEX_TILE_W * z);
    const tileH = Math.ceil(HEX_TILE_H * z);

    const cityByIdx = new Map<number, CityView>();
    for (const c of view.cities) {
      cityByIdx.set(hexToIndex(c, topology), c);
    }
    const unitsByIdx = new Map<number, UnitView[]>();
    for (const u of view.units) {
      const idx = hexToIndex(u, topology);
      const arr = unitsByIdx.get(idx);
      if (arr) arr.push(u);
      else unitsByIdx.set(idx, [u]);
    }

    const wrapShifts = topology.wrapX ? [-mapPixelW, 0, mapPixelW] : [0];

    // Collect culled visible tiles once in north-to-south painter's order
    const visibleDraws: Array<{
      readonly tile: TileView;
      readonly idx: number;
      readonly sx: number;
      readonly sy: number;
      readonly city: CityView | undefined;
      readonly unitsHere: UnitView[] | undefined;
    }> = [];

    for (let row = 0; row < topology.height; row++) {
      for (let parity = 0; parity <= 1; parity++) {
        for (let col = parity; col < topology.width; col += 2) {
          const idx = row * topology.width + col;
          const tile = view.tiles[idx]!;
          if (tile.visibility === "unknown") continue;

          const tl = hexToWorldTopLeft({ col, row });
          const city = cityByIdx.get(idx);
          const unitsHere = unitsByIdx.get(idx);

          for (const shift of wrapShifts) {
            const sx = Math.floor((tl.x + shift - camera.x) * z);
            const sy = Math.floor((tl.y - camera.y) * z);
            if (sx + tileW < 0 || sx > camera.viewportW || sy + tileH < TOP_BAR_H || sy > camera.viewportH - BOTTOM_BAR_H) {
              continue;
            }
            visibleDraws.push({ tile, idx, sx, sy, city, unitsHere });
          }
        }
      }
    }

    // Pass 1: Terrain tiles & optional hex tile borders
    for (const d of visibleDraws) {
      this.drawTile(d.tile, d.sx, d.sy, tileW, tileH);
      if (controller.options.showTileBorders) {
        this.drawHexOutline(d.sx, d.sy, z, 220, 230, 245, 70);
      }
    }

    // Pass 1b: Crisp nation-colored national borders along outer polygon edges
    if (controller.options.showNationalBorders) {
      for (const d of visibleDraws) {
        const ownerId = d.tile.ownerId;
        if (ownerId == null) continue;
        const [r, g, b] = playerColor(ownerId, view);
        const alpha = d.tile.visibility === "fogged" ? 150 : 235;
        const col = d.tile.col;
        const row = d.tile.row;
        const odd = col & 1;
        // Exact odd-q flat-top neighbor coords matching HEX_VERTS edges 0..5 (N, NE, SE, S, SW, NW)
        const neighborOffsets: readonly [number, number][] = [
          [col, row - 1],           // 0: N
          [col + 1, row - 1 + odd], // 1: NE
          [col + 1, row + odd],     // 2: SE
          [col, row + 1],           // 3: S
          [col - 1, row + odd],     // 4: SW
          [col - 1, row - 1 + odd], // 5: NW
        ];
        this.sdl.setDrawColor(r, g, b, alpha);
        for (let e = 0; e < 6; e++) {
          const [nc, nr] = neighborOffsets[e]!;
          const wrapped = wrapCoord({ col: nc, row: nr }, topology);
          const nOwner = wrapped ? (view.tiles[hexToIndex(wrapped, topology)]?.ownerId ?? null) : null;
          if (nOwner === ownerId) continue;

          const [x1, y1] = HEX_VERTS[e]!;
          const [x2, y2] = HEX_VERTS[(e + 1) % 6]!;
          const px1 = d.sx + x1 * z;
          const py1 = d.sy + y1 * z;
          const px2 = d.sx + x2 * z;
          const py2 = d.sy + y2 * z;
          // Draw 2px crisp border line (slightly inset toward tile center on second pass)
          this.sdl.drawLine(px1, py1, px2, py2);
          const cx = d.sx + HEX_TILE_W * 0.5 * z;
          const cy = d.sy + HEX_TILE_H * 0.5 * z;
          const ix1 = px1 + (cx - px1) * 0.05;
          const iy1 = py1 + (cy - py1) * 0.05;
          const ix2 = px2 + (cx - px2) * 0.05;
          const iy2 = py2 + (cy - py2) * 0.05;
          this.sdl.drawLine(ix1, iy1, ix2, iy2);
        }
      }
    }

    // Pass 2: City & Unit sprites (above all terrain and borders)
    for (const d of visibleDraws) {
      if (d.city) {
        this.drawCitySprite(d.city, d.sx, d.sy, tileW, tileH);
      }
      if (d.unitsHere && d.unitsHere.length > 0) {
        const topUnit = d.unitsHere.find((u) => u.id === controller.selectedUnitId) ?? d.unitsHere[0]!;
        this.drawUnitSprite(topUnit, d.sx, d.sy, tileW, tileH, topUnit.id === controller.selectedUnitId);
      }
    }

    // Pass 3: Queued WeGo planning paths/actions + hover hex outline & A* path preview
    const unitPlans = controller.getUnitPlans();
    const unitById = new Map<number, UnitView>();
    for (const u of view.units) {
      if (u.ownerId === view.self.id) unitById.set(u.id, u);
    }

    for (const [unitId, plan] of unitPlans.entries()) {
      const unit = unitById.get(unitId);
      if (!unit) continue;
      const isSelected = unitId === controller.selectedUnitId;
      const [pr, pg, pb, pa] = isSelected
        ? ([90, 235, 255, 245] as const)
        : plan.isStanding
          ? ([160, 200, 140, 190] as const)
          : ([120, 200, 230, 205] as const);

      // Draw planned path segments & waypoint dots (shortest wrapped segment across X seam)
      let prevCoord = { col: unit.col, row: unit.row };
      for (const step of plan.path) {
        const c1 = hexToWorldCenter(prevCoord);
        const c2 = hexToWorldCenter(step);
        const c2x = unwrapSegmentEndX(c1.x, c2.x, mapPixelW, topology.wrapX);
        for (const shift of wrapShifts) {
          const x1 = (c1.x + shift - camera.x) * z;
          const y1 = (c1.y - camera.y) * z;
          const x2 = (c2x + shift - camera.x) * z;
          const y2 = (c2.y - camera.y) * z;
          if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > camera.viewportW) continue;
          this.sdl.setDrawColor(pr, pg, pb, pa);
          this.sdl.drawLine(x1, y1, x2, y2);
          this.sdl.fillRect(x2 - 3, y2 - 3, 6, 6);
        }
        prevCoord = step;
      }

      // Draw action badge at planned destination
      if (plan.action) {
        const badgeCoord =
          plan.action.kind === "attack" || plan.action.kind === "bombard" || plan.action.kind === "detonate_nuke"
            ? plan.action.target
            : plan.action.kind === "unload" || plan.action.kind === "paradrop"
              ? plan.action.to
              : prevCoord;
        const badgeLabel =
          plan.action.kind === "attack"
            ? "[ATK]"
            : plan.action.kind === "bombard"
              ? "[BMD]"
              : plan.action.kind === "found_city"
                ? "[CITY]"
                : plan.action.kind === "fortify"
                  ? "[FRT]"
                  : plan.action.kind === "work_tile"
                    ? "[WRK]"
                    : plan.action.kind === "upgrade"
                      ? "[UPG]"
                      : plan.action.kind === "load"
                        ? "[LD]"
                        : plan.action.kind === "unload"
                          ? "[UNL]"
                          : plan.action.kind === "paradrop"
                            ? "[DRP]"
                            : plan.action.kind === "detonate_nuke"
                              ? "[NUK]"
                              : plan.action.kind === "diplomat_action"
                                ? "[SPY]"
                                : plan.action.kind === "establish_trade_route"
                                  ? "[TRD]"
                                  : plan.action.kind === "establish_embassy"
                                    ? "[EMB]"
                                    : plan.action.kind === "auto_explore"
                                      ? "[A-E]"
                                      : plan.action.kind === "auto_worker"
                                        ? "[A-W]"
                                        : "[SKP]";
        const bc = hexToWorldCenter(badgeCoord);
        for (const shift of wrapShifts) {
          const bx = Math.floor((bc.x + shift - camera.x) * z) - 18;
          const by = Math.floor((bc.y - camera.y) * z) - 22;
          if (bx < -40 || bx > camera.viewportW + 40) continue;
          this.sdl.setDrawColor(16, 22, 32, 220);
          this.sdl.fillRect(bx - 2, by - 2, 42, 18);
          this.sdl.setDrawColor(pr, pg, pb, 240);
          this.sdl.drawRect(bx - 2, by - 2, 42, 18);
          this.drawText(badgeLabel, bx, by, pr, pg, pb);
        }
      }
    }

    const anyModalOpen =
      controller.openCityModalId !== null ||
      controller.techModalOpen ||
      controller.optionsModalOpen ||
      controller.govModalOpen ||
      controller.diploModalOpen ||
      controller.spaceModalOpen ||
      Boolean(controller.empireModal?.open) ||
      Boolean(controller.civilopedia?.open);

    // Settler 19-tile city-radius yield preview (Pass 3)
    const selectedUnit = controller.getSelectedUnit();
    const settlerPreview =
      !anyModalOpen && selectedUnit && UNIT_TYPES[selectedUnit.type].canFoundCity
        ? computeSettlerSitePreview(view, controller.hoveredHex ?? { col: selectedUnit.col, row: selectedUnit.row })
        : null;

    if (settlerPreview) {
      const [or, og, ob] = settlerPreview.valid ? [118, 232, 165] : [245, 110, 118];
      for (const pt of settlerPreview.tiles) {
        const tl = hexToWorldTopLeft(pt.coord);
        for (const shift of wrapShifts) {
          const sx = Math.floor((tl.x + shift - camera.x) * z);
          const sy = Math.floor((tl.y - camera.y) * z);
          if (sx + tileW < 0 || sx > camera.viewportW) continue;
          this.drawHexOutline(sx, sy, z, or, og, ob, pt.isCenter ? 235 : 145);
          if (pt.known && z >= 0.65) {
            const yStr = `${pt.food}/${pt.shields}/${pt.trade}`;
            this.drawText(
              yStr,
              Math.floor(sx + tileW * 0.34),
              Math.floor(sy + tileH * 0.42),
              250,
              242,
              185,
              "small",
            );
          }
        }
      }
    }

    if (!anyModalOpen) {
      if (controller.hoveredHex) {
        const tl = hexToWorldTopLeft(controller.hoveredHex);
        for (const shift of wrapShifts) {
          const sx = Math.floor((tl.x + shift - camera.x) * z);
          const sy = Math.floor((tl.y - camera.y) * z);
          if (sx + tileW < 0 || sx > camera.viewportW) continue;
          this.drawHexOutline(sx, sy, z, 255, 245, 140, 200);
        }
      }

      if (controller.selectedUnitId !== null && controller.hoverPath.length > 0) {
        const stepSprite = this.atlas.getSprite("path.step");
        for (const step of controller.hoverPath) {
          const tl = hexToWorldTopLeft(step);
          const center = hexToWorldCenter(step);
          for (const shift of wrapShifts) {
            const cx = (center.x + shift - camera.x) * z;
            const cy = (center.y - camera.y) * z;
            if (cx < 0 || cx > camera.viewportW) continue;
            if (stepSprite) {
              const sx = Math.floor((tl.x + shift - camera.x) * z);
              const sy = Math.floor((tl.y - camera.y) * z);
              this.sdl.setTextureColorMod(stepSprite.tex, 255, 255, 255);
              this.sdl.drawTexture(
                stepSprite.tex,
                stepSprite.rect.x,
                stepSprite.rect.y,
                stepSprite.rect.w,
                stepSprite.rect.h,
                sx,
                sy,
                tileW,
                tileH,
              );
            } else {
              this.sdl.setDrawColor(255, 230, 80, 220);
              this.sdl.fillRect(cx - 4, cy - 4, 8, 8);
            }
          }
        }
      }
    }

    // Pass 4: World-space UI labels (city banners, unit HP/stack badges, combat odds)
    // Rendered strictly above all terrain, tile borders, and sprites so nothing gets clipped.
    for (const d of visibleDraws) {
      if (d.unitsHere && d.unitsHere.length > 0) {
        const topUnit = d.unitsHere.find((u) => u.id === controller.selectedUnitId) ?? d.unitsHere[0]!;
        this.drawUnitBadge(view, topUnit, d.unitsHere.length, d.sx, d.sy, tileW, tileH);
      }
      if (d.city) {
        this.drawCityLabel(view, d.city, d.sx, d.sy, tileW, tileH, controller.selectedCityId === d.city.id);
      }
    }

    // Pass 4b: Last-turn combat / bombard / capture / founding / wonder map markers
    if (controller.recentMapMarkers && controller.recentMapMarkers.length > 0) {
      for (const marker of controller.recentMapMarkers) {
        const mc = hexToWorldCenter(marker.coord);
        const [bg, border, txt]: [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]] =
          marker.kind === "combat_win"
            ? [[32, 76, 48], [125, 232, 155], [225, 255, 235]]
            : marker.kind === "combat_loss" || marker.kind === "capture" || marker.kind === "nuke"
              ? [[98, 28, 34], [245, 115, 120], [255, 230, 230]]
              : marker.kind === "bombard"
                ? [[92, 58, 24], [245, 195, 95], [255, 240, 195]]
                : [[38, 60, 96], [235, 205, 120], [255, 242, 185]];
        for (const shift of wrapShifts) {
          const mx = Math.floor((mc.x + shift - camera.x) * z) - 28;
          const my = Math.floor((mc.y - camera.y) * z) - 34;
          if (mx < -60 || mx > camera.viewportW + 60 || my < TOP_BAR_H || my > camera.viewportH - BOTTOM_BAR_H) continue;
          drawPillBadge(this.sdl, mx, my, marker.label, bg, border, txt, this.drawText);
        }
      }
    }

    // Pass 4c: Settler 19-tile site summary tooltip
    if (settlerPreview) {
      const sc = hexToWorldCenter(settlerPreview.center);
      const tx = (sc.x - camera.x) * z + 34;
      const ty = (sc.y - camera.y) * z - 44;
      const tags: string[] = [];
      if (settlerPreview.hasFreshwater) tags.push("Freshwater");
      if (settlerPreview.isCoastal) tags.push("Coastal");
      const lines = [
        {
          text: settlerPreview.valid ? "Valid City Site (19-Tile Radius)" : `Blocked: ${settlerPreview.invalidReason ?? "Invalid"}`,
          color: settlerPreview.valid ? UI_THEME.positiveGreen : UI_THEME.dangerRed,
        },
        {
          text: `Total (${settlerPreview.knownTileCount}/19): ${settlerPreview.totalFood}F / ${settlerPreview.totalShields}S / ${settlerPreview.totalTrade}T`,
          color: UI_THEME.titleGold,
        },
        ...(tags.length > 0 ? [{ text: `Site Traits: ${tags.join(" | ")}`, color: UI_THEME.accentCyan }] : []),
      ];
      drawTooltipBox(
        this.sdl,
        tx,
        ty,
        lines,
        this.drawText,
        settlerPreview.valid ? UI_THEME.positiveGreen : UI_THEME.dangerRed,
        camera.viewportW,
        camera.viewportH,
      );
    }

    if (
      !anyModalOpen &&
      controller.selectedUnitId !== null &&
      controller.hoverOdds &&
      controller.hoveredHex
    ) {
      const center = hexToWorldCenter(controller.hoveredHex);
      const sx = (center.x - camera.x) * z;
      const sy = (center.y - camera.y) * z - 36;
      const label = controller.hoverOdds.isBombard
        ? `Bombard ${controller.hoverOdds.defenderName}`
        : `Win ${controller.hoverOdds.winPct}% (${controller.hoverOdds.attackerName} vs ${controller.hoverOdds.defenderName})`;
      this.sdl.setDrawColor(20, 20, 28, 220);
      this.sdl.fillRect(sx - 10, sy - 4, label.length * 8.5 + 20, 24);
      this.sdl.setDrawColor(255, 190, 80, 255);
      this.sdl.drawRect(sx - 10, sy - 4, label.length * 8.5 + 20, 24);
      this.drawText(label, sx, sy, 255, 220, 120);
    }
  }

  private drawSpriteAt(tag: string, x: number, y: number, w: number, h: number, tint = 255): void {
    const sp = this.atlas.getSprite(tag);
    if (!sp) return;
    this.sdl.setTextureColorMod(sp.tex, tint, tint, tint);
    this.sdl.drawTexture(sp.tex, sp.rect.x, sp.rect.y, sp.rect.w, sp.rect.h, x, y, w, h);
  }

  private drawTile(tile: TileView, sx: number, sy: number, w: number, h: number): void {
    if (!tile.terrain) return;
    const tint = tile.visibility === "fogged" ? 135 : 255;

    const baseSprite = this.atlas.getSprite(TERRAIN_LAYER0_TAG[tile.terrain]);
    if (baseSprite) {
      if (tile.terrain === "deep_ocean") {
        this.sdl.setTextureColorMod(
          baseSprite.tex,
          Math.floor(tint * 0.55),
          Math.floor(tint * 0.68),
          Math.floor(tint * 0.92),
        );
      } else if (tile.terrain === "lake") {
        this.sdl.setTextureColorMod(
          baseSprite.tex,
          Math.floor(tint * 0.8),
          Math.floor(tint * 0.96),
          tint,
        );
      } else {
        this.sdl.setTextureColorMod(baseSprite.tex, tint, tint, tint);
      }
      // Expand Layer 0 base terrain by 1px horizontally & vertically so subpixel
      // GPU rounding never leaves a 1px crack on the left/right hex edges at any zoom.
      this.sdl.drawTexture(
        baseSprite.tex,
        baseSprite.rect.x,
        baseSprite.rect.y,
        baseSprite.rect.w,
        baseSprite.rect.h,
        sx - 1,
        sy,
        w + 2,
        h + 1,
      );
    }

    const l1 = TERRAIN_LAYER1_TAG[tile.terrain];
    if (l1) {
      this.drawSpriteAt(l1, sx, sy, w, h, tint);
    }

    const extras = tile.extras ?? [];
    if (extras.includes("river")) {
      this.drawSpriteAt("road.river_s_n0e0se0s0w0nw0", sx, sy, w, h, tint);
    }
    if (extras.includes("farmland")) {
      this.drawSpriteAt("tx.farmland", sx, sy, w, h, tint);
    } else if (extras.includes("irrigation")) {
      this.drawSpriteAt("tx.irrigation", sx, sy, w, h, tint);
    }
    if (extras.includes("mine")) {
      this.drawSpriteAt("tx.mine", sx, sy, w, h, tint);
    }
    if (extras.includes("maglev")) {
      this.drawSpriteAt("road.maglev_n0e0se0s0w0nw0", sx, sy, w, h, tint);
    } else if (extras.includes("railroad")) {
      this.drawSpriteAt("road.rail_n0e0se0s0w0nw0", sx, sy, w, h, tint);
    } else if (extras.includes("road")) {
      this.drawSpriteAt("road.road_isolated", sx, sy, w, h, tint);
    }
    if (extras.includes("fortress")) {
      const fSprite = this.atlas.getSprite("base.fortress_bg");
      if (fSprite) {
        this.drawSpriteAt("base.fortress_bg", sx, sy - h * 0.25, w, h * 1.25, tint);
        this.drawSpriteAt("base.fortress_fg", sx, sy - h * 0.25, w, h * 1.25, tint);
      } else {
        const fx = Math.floor(sx + w * 0.36);
        const fy = Math.floor(sy + h * 0.30);
        const fw = Math.max(12, Math.floor(w * 0.28));
        const fh = Math.max(10, Math.floor(h * 0.36));
        this.sdl.setDrawColor(90, 96, 108, 220);
        this.sdl.fillRect(fx, fy, fw, fh);
        this.sdl.setDrawColor(215, 220, 232, 240);
        this.sdl.drawRect(fx, fy, fw, fh);
      }
    }
    if (extras.includes("airbase")) {
      this.drawSpriteAt("base.airbase_mg", sx, sy - h * 0.25, w, h * 1.25, tint);
    }
    if (extras.includes("buoy")) {
      this.drawSpriteAt("base.buoy_mg", sx, sy - h * 0.25, w, h * 1.25, tint);
    }
    if (extras.includes("pollution")) {
      this.drawSpriteAt("tx.pollution", sx, sy, w, h, tint);
    }
    if (extras.includes("fallout")) {
      this.drawSpriteAt("tx.fallout", sx, sy, w, h, tint);
    }
    if (extras.includes("hut")) {
      this.drawSpriteAt("tx.village", sx, sy, w, h, tint);
    }

    if (tile.resource) {
      this.drawSpriteAt(RESOURCE_TAG[tile.resource], sx, sy, w, h, tint);
    }
  }

  private drawCitySprite(city: CityView, sx: number, sy: number, w: number, h: number): void {
    const sizeIdx = Math.min(4, Math.floor((city.size - 1) / 2));
    this.drawSpriteAt(`city.celtic_city_${sizeIdx}`, sx, sy - h * 0.15, w, h * 1.15, 255);
  }

  private drawCityLabel(
    view: PlayerView,
    city: CityView,
    sx: number,
    sy: number,
    w: number,
    h: number,
    selected: boolean,
  ): void {
    const [r, g, b] = playerColor(city.ownerId, view);
    const label = `${city.name} [${city.size}]`;
    const entry = this.getTextEntry(label, 245, 245, 250);
    const textW = entry ? entry.w : label.length * 8;
    const bw = Math.max(76, textW + 16);
    const bh = 22;
    const bx = Math.floor(sx + (w - bw) * 0.5);
    const by = Math.floor(sy + h * 0.72);

    this.sdl.setDrawColor(16, 20, 28, 232);
    this.sdl.fillRect(bx, by, bw, bh);
    this.sdl.setDrawColor(r, g, b, 255);
    this.sdl.fillRect(bx, by, 5, bh);
    this.sdl.setDrawColor(selected ? 255 : 95, selected ? 240 : 115, selected ? 120 : 145, 255);
    this.sdl.drawRect(bx, by, bw, bh);
    if (entry) {
      this.sdl.drawFullTexture(entry.tex, bx + 9, by + Math.floor((bh - entry.h) * 0.5), entry.w, entry.h);
    }
  }

  private drawUnitSprite(
    unit: UnitView,
    sx: number,
    sy: number,
    w: number,
    h: number,
    selected: boolean,
  ): void {
    if (selected) {
      this.drawSpriteAt("unit.select0", sx, sy + h * 0.15, w, h * 0.65, 255);
    }

    const uTag = UNIT_TAG[unit.type];
    const sp = this.atlas.getSprite(uTag);
    const uW = w * 0.62;
    const uH = h * 0.85;
    const ux = sx + (w - uW) * 0.5;
    const uy = sy - h * 0.12;

    if (sp) {
      this.sdl.setTextureColorMod(sp.tex, 255, 255, 255);
      this.sdl.drawTexture(sp.tex, sp.rect.x, sp.rect.y, sp.rect.w, sp.rect.h, ux, uy, uW, uH);
    }
  }

  private drawUnitBadge(
    view: PlayerView,
    unit: UnitView,
    stackCount: number,
    sx: number,
    sy: number,
    w: number,
    h: number,
  ): void {
    const uy = sy - h * 0.12;
    const [r, g, b] = playerColor(unit.ownerId, view);
    const barW = Math.max(24, w * 0.36);
    const barX = Math.floor(sx + (w - barW) * 0.5);
    const barY = Math.floor(uy + 2);
    const maxHp = UNIT_TYPES[unit.type].hitpoints;
    const hpFrac = Math.max(0, Math.min(1, unit.hp / maxHp));

    this.sdl.setDrawColor(20, 20, 20, 225);
    this.sdl.fillRect(barX - 1, barY - 1, barW + 2, 10);
    this.sdl.setDrawColor(r, g, b, 255);
    this.sdl.fillRect(barX, barY, barW, 4);
    this.sdl.setDrawColor(hpFrac > 0.5 ? 80 : 230, hpFrac > 0.25 ? 210 : 70, 70, 255);
    this.sdl.fillRect(barX, barY + 5, barW * hpFrac, 3);

    const uDef = UNIT_TYPES[unit.type];
    const tags: string[] = [];
    if (uDef.cargoCapacity > 0 && unit.cargoIds.length > 0) {
      tags.push(`C:${unit.cargoIds.length}/${uDef.cargoCapacity}`);
    }
    if (uDef.fuel > 0 && unit.fuelLeft > 0) {
      tags.push(`F:${unit.fuelLeft}`);
    }
    if (tags.length > 0) {
      this.drawText(tags.join(" "), barX, barY - 14, 240, 230, 145);
    }

    if (stackCount > 1) {
      drawPillBadge(
        this.sdl,
        barX + barW + 3,
        barY - 3,
        `x${stackCount}`,
        [24, 34, 52],
        [240, 210, 120],
        [255, 240, 165],
        this.drawText,
      );
    }
    if (unit.veteranLevel > 0) {
      const stars = "*".repeat(Math.min(3, unit.veteranLevel));
      this.drawText(stars, barX + 2, barY - 14, 255, 224, 110, "small");
    }
    const orderTag =
      unit.standingOrder?.autoMode === "explore"
        ? "A-E"
        : unit.standingOrder?.autoMode === "worker"
          ? "A-W"
          : unit.standingOrder && unit.standingOrder.path.length > 0
            ? "GOTO"
            : unit.fortified
              ? "FRT"
              : null;
    if (orderTag) {
      drawPillBadge(
        this.sdl,
        barX - (orderTag.length * 7 + 12),
        barY - 3,
        orderTag,
        [22, 34, 54],
        [135, 195, 248],
        [195, 232, 255],
        this.drawText,
      );
    }
  }

  private renderHud(view: PlayerView, controller: ClientController, camera: Camera): void {
    const W = camera.viewportW;
    const H = camera.viewportH;
    this.hudButtons = [];

    this.sdl.setDrawColor(UI_THEME.hudBarBg[0], UI_THEME.hudBarBg[1], UI_THEME.hudBarBg[2], UI_THEME.hudBarBg[3]);
    this.sdl.fillRect(0, 0, W, TOP_BAR_H);
    this.sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 185);
    this.sdl.drawLine(0, TOP_BAR_H - 1, W, TOP_BAR_H - 1);

    const aliveCount = view.players.filter((p) => p.alive).length;
    const readyCount = controller.readyPlayerIds.length;
    const turnTag = controller.committed
      ? `COMMITTED (${readyCount}/${aliveCount})`
      : `PLANNING (${readyCount}/${aliveCount})`;
    const researchName = view.self.currentResearch ? TECHS[view.self.currentResearch].name : "None";
    const netSign = view.self.netGoldPerTurn >= 0 ? "+" : "";
    const climateTag =
      view.globalWarmingRiskPct > 0 || view.nuclearWinterRiskPct > 0
        ? ` | GW:${view.globalWarmingRiskPct}%`
        : "";
    const topLeftText = `Turn ${view.turn} | ${turnTag} | Gold: ${view.self.gold} (${netSign}${view.self.netGoldPerTurn}/t) | Cul: ${view.self.culture}${climateTag}`;
    this.drawText(topLeftText, 12, 10, 235, 240, 250);

    const incomingTreaties = view.treaties.filter((t) => t.toPlayerId === view.self.id).length;
    const spaceLabel = view.self.spaceship.launched ? `Space [H] (T${view.self.spaceship.arrivalTurn})` : "Victory [H]";
    const spaceW = view.self.spaceship.launched ? 124 : 88;
    const diploLabel = incomingTreaties > 0 ? `Diplo [P] (${incomingTreaties}!)` : "Diplo [P]";
    const diploW = incomingTreaties > 0 ? 116 : 84;
    const govLabel = `Gov [V]: ${GOVERNMENTS[view.self.government].name}`;
    const govW = Math.max(132, govLabel.length * 7.6 + 14);
    const resLabel = `Tech [T]: ${researchName}`;
    const resW = Math.max(150, resLabel.length * 7.6 + 14);
    const optW = 82;
    const resetW = 88;
    const endW = 136;
    const endX = W - endW - 10;
    const resetX = endX - resetW - 6;
    const optX = resetX - optW - 6;
    const resX = optX - resW - 6;
    const govX = resX - govW - 6;
    const diploX = govX - diploW - 6;
    const spaceX = diploX - spaceW - 6;
    const pediaW = 34;
    const pediaX = spaceX - pediaW - 6;
    const empW = 90;
    const empX = pediaX - empW - 6;

    this.sdl.setDrawColor(46, 54, 78, 255);
    this.sdl.fillRect(empX, 5, empW, 28);
    this.sdl.setDrawColor(145, 175, 228, 255);
    this.sdl.drawRect(empX, 5, empW, 28);
    this.drawText("Empire [F2]", empX + 6, 10, 232, 238, 252);
    this.hudButtons.push({ id: "open_empire", x: empX, y: 5, w: empW, h: 28 });

    this.sdl.setDrawColor(42, 56, 86, 255);
    this.sdl.fillRect(pediaX, 5, pediaW, 28);
    this.sdl.setDrawColor(125, 175, 235, 255);
    this.sdl.drawRect(pediaX, 5, pediaW, 28);
    this.drawText("?", pediaX + 12, 10, 235, 245, 255);
    this.hudButtons.push({ id: "open_civilopedia", x: pediaX, y: 5, w: pediaW, h: 28 });

    this.sdl.setDrawColor(36, 62, 68, 255);
    this.sdl.fillRect(spaceX, 5, spaceW, 28);
    this.sdl.setDrawColor(115, 200, 215, 255);
    this.sdl.drawRect(spaceX, 5, spaceW, 28);
    this.drawText(spaceLabel, spaceX + 8, 10, 220, 245, 255);
    this.hudButtons.push({ id: "open_space", x: spaceX, y: 5, w: spaceW, h: 28 });

    this.sdl.setDrawColor(incomingTreaties > 0 ? 96 : 44, incomingTreaties > 0 ? 74 : 58, incomingTreaties > 0 ? 32 : 76, 255);
    this.sdl.fillRect(diploX, 5, diploW, 28);
    this.sdl.setDrawColor(incomingTreaties > 0 ? 245 : 130, incomingTreaties > 0 ? 210 : 175, incomingTreaties > 0 ? 90 : 215, 255);
    this.sdl.drawRect(diploX, 5, diploW, 28);
    this.drawText(diploLabel, diploX + 8, 10, 240, 240, 250);
    this.hudButtons.push({ id: "open_diplo", x: diploX, y: 5, w: diploW, h: 28 });

    this.sdl.setDrawColor(54, 46, 78, 255);
    this.sdl.fillRect(govX, 5, govW, 28);
    this.sdl.setDrawColor(160, 130, 220, 255);
    this.sdl.drawRect(govX, 5, govW, 28);
    this.drawText(govLabel, govX + 8, 10, 235, 215, 255);
    this.hudButtons.push({ id: "open_gov", x: govX, y: 5, w: govW, h: 28 });

    this.sdl.setDrawColor(38, 52, 78, 255);
    this.sdl.fillRect(resX, 5, resW, 28);
    this.sdl.setDrawColor(100, 140, 210, 255);
    this.sdl.drawRect(resX, 5, resW, 28);
    this.drawText(resLabel, resX + 8, 10, 180, 220, 255);
    this.hudButtons.push({ id: "open_tech", x: resX, y: 5, w: resW, h: 28 });

    this.sdl.setDrawColor(46, 52, 68, 255);
    this.sdl.fillRect(optX, 5, optW, 28);
    this.sdl.setDrawColor(135, 150, 185, 255);
    this.sdl.drawRect(optX, 5, optW, 28);
    this.drawText("Options [O]", optX + 6, 10, 225, 232, 245);
    this.hudButtons.push({ id: "options", x: optX, y: 5, w: optW, h: 28 });

    this.sdl.setDrawColor(78, 42, 42, 255);
    this.sdl.fillRect(resetX, 5, resetW, 28);
    this.sdl.setDrawColor(210, 120, 120, 255);
    this.sdl.drawRect(resetX, 5, resetW, 28);
    this.drawText("Reset Turn", resetX + 8, 10, 250, 220, 220);
    this.hudButtons.push({ id: "reset_turn", x: resetX, y: 5, w: resetW, h: 28 });

    this.sdl.setDrawColor(controller.committed ? 130 : 45, controller.committed ? 98 : 120, controller.committed ? 35 : 65, 255);
    this.sdl.fillRect(endX, 5, endW, 28);
    this.sdl.setDrawColor(controller.committed ? 245 : 120, controller.committed ? 205 : 220, controller.committed ? 90 : 150, 255);
    this.sdl.drawRect(endX, 5, endW, 28);
    this.drawText(controller.committed ? "Uncommit [Enter]" : "Commit [Enter]", endX + 8, 10, 245, 255, 245);
    this.hudButtons.push({ id: "end_turn", x: endX, y: 5, w: endW, h: 28 });

    const by = H - BOTTOM_BAR_H;
    this.sdl.setDrawColor(20, 25, 36, 238);
    this.sdl.fillRect(0, by, W, BOTTOM_BAR_H);
    this.sdl.setDrawColor(60, 72, 95, 255);
    this.sdl.drawLine(0, by, W, by);

    const selUnit = controller.getSelectedUnit();
    const selCity = controller.getSelectedCity();

    if (selUnit) {
      const def = UNIT_TYPES[selUnit.type];
      const movesStr = `${(selUnit.movesLeft / SINGLE_MOVE).toFixed(1)}/${def.moveRate}`;
      this.drawText(
        `${def.name} (#${selUnit.id}) | HP ${selUnit.hp}/${def.hitpoints} | A:${def.attack} D:${def.defense} | Moves: ${movesStr}${selUnit.fortified ? " | Fortified" : ""}${selUnit.workerTask ? ` | Task: ${selUnit.workerTask.kind} (${selUnit.workerTask.turnsRemaining}t)` : ""}`,
        14,
        by + 10,
        245,
        245,
        250,
      );
      this.drawText(
        "Orders: [R-Click] Move/Attack  [B] Found  [F] Fortify  [I] Irrig  [M] Mine  [R] Road  [K] Fort  [Z] Auto  [Space] Skip",
        14,
        by + 38,
        175,
        195,
        220,
      );
      const selPlan = controller.getUnitPlans().get(selUnit.id);
      const isWorkerUnit = selUnit.type === "settlers" || selUnit.type === "workers" || selUnit.type === "engineers";
      const autoLabel = selPlan?.autoMode
        ? `Stop Auto (${selPlan.autoMode === "worker" ? "AW" : "AE"}) [Z]`
        : isWorkerUnit
          ? "Auto-Worker [Z]"
          : "Auto-Explore [Z]";
      const autoBtnW = 160;
      const autoBtnX = W - autoBtnW - 14;
      const autoBtnY = by + 8;
      this.sdl.setDrawColor(selPlan?.autoMode ? 96 : 38, selPlan?.autoMode ? 62 : 66, selPlan?.autoMode ? 32 : 84, 255);
      this.sdl.fillRect(autoBtnX, autoBtnY, autoBtnW, 26);
      this.sdl.setDrawColor(selPlan?.autoMode ? 245 : 120, selPlan?.autoMode ? 195 : 185, selPlan?.autoMode ? 95 : 225, 255);
      this.sdl.drawRect(autoBtnX, autoBtnY, autoBtnW, 26);
      this.drawText(autoLabel, autoBtnX + 8, autoBtnY + 4, 238, 245, 255);
      this.hudButtons.push({ id: "toggle_auto", x: autoBtnX, y: autoBtnY, w: autoBtnW, h: 26 });
    } else if (selCity && selCity.ownDetails) {
      const prod = selCity.ownDetails.production;
      const prodName = prod.kind === "unit" ? UNIT_TYPES[prod.id].name : BUILDINGS[prod.id].name;
      const prodCost = prod.kind === "unit" ? UNIT_TYPES[prod.id].buildCost : BUILDINGS[prod.id].buildCost;
      this.drawText(
        `City: ${selCity.name} (Size ${selCity.size}) | Food: ${selCity.ownDetails.foodStock} | Shields: ${selCity.ownDetails.shieldStock}/${prodCost} | Building: ${prodName} (+${selCity.ownDetails.buildQueue.length} queued)`,
        14,
        by + 10,
        245,
        245,
        250,
      );
      const btnX = 14;
      const btnY = by + 36;
      const btnW = 190;
      this.sdl.setDrawColor(48, 66, 98, 255);
      this.sdl.fillRect(btnX, btnY, btnW, 28);
      this.sdl.setDrawColor(130, 170, 230, 255);
      this.sdl.drawRect(btnX, btnY, btnW, 28);
      this.drawText("Open City UI [C]", btnX + 18, btnY + 5, 235, 245, 255);
      this.hudButtons.push({ id: "open_city", x: btnX, y: btnY, w: btnW, h: 28 });
    } else if (controller.hoveredHex) {
      const t = view.tiles[hexToIndex(controller.hoveredHex, view.topology)]!;
      const tName = t.terrain ? TERRAINS[t.terrain].name : "Unexplored";
      this.drawText(
        `Hex (${controller.hoveredHex.col}, ${controller.hoveredHex.row}) — ${tName}${t.resource ? ` [${t.resource}]` : ""}`,
        14,
        by + 12,
        215,
        225,
        235,
      );
      this.drawText(
        "Controls: Left-Click Select Unit/City | WASD/Arrows/Drag Pan | Wheel Zoom | [Tab] Next Unit | [Enter] End Turn",
        14,
        by + 40,
        165,
        180,
        200,
      );
    }

    this.drawText(controller.statusMessage, 14, by + 70, 255, 215, 130);
  }

  private renderGameOverBanner(view: PlayerView, viewportW: number, viewportH: number): void {
    const sdl = this.sdl;
    const w = 480;
    const h = 230;
    const x = Math.floor((viewportW - w) / 2);
    const y = Math.floor((viewportH - h) / 2);

    sdl.setDrawColor(14, 18, 30, 236);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(235, 200, 105, 255);
    sdl.drawRect(x, y, w, h);

    const vTitle = view.victoryType ? `${view.victoryType.replace("_", " ").toUpperCase()} VICTORY` : "GAME OVER";
    this.drawText(vTitle, x + 20, y + 18, 255, 225, 120);

    const winnerNames = view.winnerIds
      .map((id) => view.players.find((p) => p.id === id)?.name ?? `Player ${id}`)
      .join(" & ");
    this.drawText(`Winner: ${winnerNames || "None"}`, x + 20, y + 50, 240, 245, 255);

    let sy = y + 84;
    const sorted = [...view.players]
      .filter((p) => !p.isBarbarian)
      .sort((a, b) => b.score - a.score || a.id - b.id);
    for (const p of sorted.slice(0, 5)) {
      this.drawText(
        `${p.name}: ${p.score} pts | Culture ${p.culture}`,
        x + 24,
        sy,
        view.winnerIds.includes(p.id) ? 255 : 205,
        view.winnerIds.includes(p.id) ? 235 : 215,
        view.winnerIds.includes(p.id) ? 140 : 230,
      );
      sy += 22;
    }

    this.drawText("Press [H] for full Victory & Space Race summary", x + 20, y + h - 28, 165, 185, 215);
  }

  destroy(): void {
    for (const entry of this.textCache.values()) {
      this.sdl.destroyTexture(entry.tex);
    }
    this.textCache.clear();
  }
}
