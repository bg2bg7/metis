import type {
  CityView,
  EffectiveUnitPlan,
  PlayerView,
  TileView,
  UnitOrderAction,
  UnitView,
  WorkerTaskKind,
} from "@metis/engine";
import {
  BUILDINGS,
  GOVERNMENTS,
  hexToIndex,
  isInsideHexWorld,
  NATIONS,
  SINGLE_MOVE,
  TECHS,
  TERRAINS,
  UNIT_TYPES,
  wrapCoord,
} from "@metis/shared";
import type { Pointer } from "bun:ffi";
import {
  HexemplioAtlas,
  RESOURCE_TAG,
  TERRAIN_LAYER0_TAG,
  TERRAIN_LAYER1_TAG,
  TERRAIN_LAYER2_PREFIX,
  UNIT_TAG,
} from "./atlas";
import { CityModalRenderer } from "./city-modal";
import { CivilopediaModalRenderer, type CivilopediaState } from "./civilopedia-modal";
import { projectPathMovement, type ClientController } from "./client-state";
import { DiploModalRenderer } from "./diplo-modal";
import { EmpireModalRenderer } from "./empire-modal";
import { EventFeedRenderer } from "./event-feed";
import { GovModalRenderer } from "./gov-modal";
import {
  Camera,
  getHexWrapPixelShifts,
  HEX_COL_STEP,
  HEX_TILE_H,
  HEX_TILE_W,
  hexToWorldCenter,
  hexToWorldTopLeft,
  unwrapSegmentEnd,
} from "./hex-projection";
import { KeybindsModalRenderer } from "./keybinds-modal";
import { LobbyRenderer, type LobbyController } from "./lobby-screen";
import { WorldGenRenderer, type WorldGenController } from "./worldgen-screen";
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
import {
  TOURNAMENT_BOTTOM_BAR_H,
  TOURNAMENT_TOP_BAR_H,
  TournamentHudRenderer,
  type TournamentController,
} from "./tournament-mode";
import {
  drawPillBadge,
  drawTooltipBox,
  fitTextToWidth,
  measureText,
  UI_THEME,
  type DrawTextFn,
  type DrawTextOptions,
} from "./ui-theme";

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
    | "toggle_sound"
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
  if (ownerId === 0) return [180, 48, 48];
  if (view) {
    const p = view.players.find((pl) => pl.id === ownerId);
    if (p?.nationId) {
      const c = NATIONS[p.nationId].color;
      return [c[0], c[1], c[2]];
    }
  }
  return PLAYER_COLORS[Math.max(0, ownerId - 1) % PLAYER_COLORS.length]!;
}

/**
 * Returns a short 2-letter nation monogram for a unit's ownership flag
 * (e.g. "RO" for Rome, "EG" for Egypt, "BB" for Barbarians).
 */
export function getUnitFlagCode(ownerId: number, view: PlayerView): string {
  if (ownerId === 0) return "BB";
  const p = view.players.find((pl) => pl.id === ownerId);
  if (p?.nationId) {
    return NATIONS[p.nationId].name.slice(0, 2).toUpperCase();
  }
  return `P${ownerId}`;
}

export function formatWorkerTaskShort(task: WorkerTaskKind): string {
  switch (task) {
    case "irrigation":
      return "IRRIG";
    case "farmland":
      return "FARM";
    case "mine":
      return "MINE";
    case "road":
      return "ROAD";
    case "railroad":
      return "RAIL";
    case "maglev":
      return "MAG";
    case "fortress":
      return "FORT";
    case "airbase":
      return "AIRB";
    case "buoy":
      return "BUOY";
    case "clear_terrain":
      return "CLR";
    case "plant_forest":
      return "PLNT";
    case "transform_terrain":
      return "XFRM";
    case "clean_pollution":
    case "clean_fallout":
      return "CLN";
  }
}

export function formatOrderActionShort(action: UnitOrderAction): string {
  switch (action.kind) {
    case "attack":
      return "ATK";
    case "bombard":
      return "BMD";
    case "found_city":
      return "CITY";
    case "fortify":
      return "FRT";
    case "work_tile":
      return formatWorkerTaskShort(action.task);
    case "upgrade":
      return "UPG";
    case "load":
      return "LOAD";
    case "unload":
      return "UNLD";
    case "paradrop":
      return "DROP";
    case "detonate_nuke":
      return "NUKE";
    case "diplomat_action":
      return "SPY";
    case "establish_trade_route":
      return "TRD";
    case "establish_embassy":
      return "EMB";
    case "auto_explore":
      return "A-E";
    case "auto_worker":
      return "A-W";
    case "auto_connect":
      return "A-C";
    case "disband":
      return "DIS";
    case "set_home_city":
      return "HOME";
    case "skip":
      return "SKIP";
  }
}

export interface UnitStatusTag {
  readonly label: string;
  readonly bg: readonly [number, number, number];
  readonly border: readonly [number, number, number];
  readonly text: readonly [number, number, number];
}

/**
 * Computes a clear, ongoing status badge for a unit on the map or in the stack panel:
 * active worker tasks (with turns left), auto-explore/worker, active/queued goto
 * (including chained Move+Act), pending next-turn actions, or fortified state.
 */
export function getUnitStatusTag(unit: UnitView, plan?: EffectiveUnitPlan): UnitStatusTag | null {
  // 1. Active multi-turn worker task in progress
  if (unit.workerTask) {
    if (plan?.cancelQueued) {
      return {
        label: "CANCEL",
        bg: [72, 28, 32],
        border: [232, 118, 124],
        text: [255, 220, 224],
      };
    }
    const short = formatWorkerTaskShort(unit.workerTask.kind);
    return {
      label: `${short} ${unit.workerTask.turnsRemaining}t`,
      bg: [56, 44, 18],
      border: [240, 196, 86],
      text: [255, 238, 172],
    };
  }

  // 2. Automation mode (standing or queued)
  const autoMode = plan?.autoMode ?? unit.standingOrder?.autoMode;
  if (autoMode === "explore" || autoMode === "worker" || autoMode === "connect") {
    return {
      label: autoMode === "explore" ? "A-E" : autoMode === "connect" ? "A-C" : "A-W",
      bg: [22, 48, 34],
      border: [124, 224, 152],
      text: [205, 250, 218],
    };
  }

  // 3. Ongoing standing Goto or newly planned Goto (with optional chained action)
  const activePath =
    plan && plan.path.length > 0
      ? plan.path
      : unit.standingOrder && unit.standingOrder.path.length > 0
        ? unit.standingOrder.path
        : null;
  const activeAction = plan?.action ?? unit.standingOrder?.action;
  if (activePath) {
    const label = activeAction ? `GOTO>${formatOrderActionShort(activeAction)}` : "GOTO";
    return {
      label,
      bg: [22, 36, 58],
      border: [120, 200, 248],
      text: [200, 236, 255],
    };
  }

  // 4. Pending next-turn carried-over or queued in-place action (e.g. work_tile, found_city)
  if (activeAction && activeAction.kind !== "skip") {
    const isWork = activeAction.kind === "work_tile";
    return {
      label: formatOrderActionShort(activeAction),
      bg: isWork ? [56, 44, 18] : [26, 42, 66],
      border: isWork ? [240, 196, 86] : [140, 205, 248],
      text: isWork ? [255, 238, 172] : [215, 240, 255],
    };
  }

  // 5. Fortified
  if (unit.fortified) {
    return {
      label: "FRT",
      bg: [30, 38, 52],
      border: [150, 175, 210],
      text: [218, 228, 244],
    };
  }

  return null;
}

interface CachedText {
  tex: Pointer;
  w: number;
  h: number;
}

export interface HexConnectionMask {
  readonly n: 0 | 1;
  readonly e: 0 | 1;
  readonly se: 0 | 1;
  readonly s: 0 | 1;
  readonly w: 0 | 1;
  readonly nw: 0 | 1;
}

const HEXEMPLIO_DIR_ORDER = ["nw", "n", "e", "se", "s", "w"] as const;
export type HexemplioDir = (typeof HEXEMPLIO_DIR_ORDER)[number];

/**
 * Computes the 6-direction Freeciv Hexemplio iso-hex connection bitmask for a flat-top `odd-q` tile.
 * Verified pixel-centroid mapping from `assets/hexemplio/hexemplio/rivers.png`:
 *   Metis N  (0) -> Hexemplio `nw`
 *   Metis NE (1) -> Hexemplio `n`
 *   Metis SE (2) -> Hexemplio `e`
 *   Metis S  (3) -> Hexemplio `se`
 *   Metis SW (4) -> Hexemplio `s`
 *   Metis NW (5) -> Hexemplio `w`
 */
export function computeHexConnectionMask(
  view: PlayerView,
  tile: TileView,
  matches: (neighbor: TileView) => boolean,
): HexConnectionMask {
  const { col, row } = tile;
  const odd = col & 1;
  const neighborCoords: readonly [number, number][] = [
    [col, row - 1],           // 0: N  -> nw
    [col + 1, row - 1 + odd], // 1: NE -> n
    [col + 1, row + odd],     // 2: SE -> e
    [col, row + 1],           // 3: S  -> se
    [col - 1, row + odd],     // 4: SW -> s
    [col - 1, row - 1 + odd], // 5: NW -> w
  ];

  const bits: (0 | 1)[] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i++) {
    const [nc, nr] = neighborCoords[i]!;
    const wrapped = wrapCoord({ col: nc, row: nr }, view.topology);
    if (!wrapped) continue;
    const nt = view.tiles[hexToIndex(wrapped, view.topology)];
    if (!nt || nt.visibility === "unknown") continue;
    if (matches(nt)) bits[i] = 1;
  }

  return {
    nw: bits[0]!,
    n: bits[1]!,
    e: bits[2]!,
    se: bits[3]!,
    s: bits[4]!,
    w: bits[5]!,
  };
}

function formatHexemplioMask(m: HexConnectionMask): string {
  return `n${m.n}e${m.e}se${m.se}s${m.s}w${m.w}nw${m.nw}`;
}

export interface RenderedTextSpan {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly variant: FontVariant;
}

export class ClientRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas;
  private readonly textCache = new Map<string, CachedText>();
  /** Optional diagnostic hook used by headless UI bounds tests. */
  onTextDraw: ((span: RenderedTextSpan) => void) | null = null;
  readonly cityModal: CityModalRenderer;
  readonly techModal: TechModalRenderer;
  readonly optionsModal: OptionsModalRenderer;
  readonly keybindsModal: KeybindsModalRenderer;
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
  readonly worldGenRenderer: WorldGenRenderer;
  readonly replayHud: ReplayHudRenderer;
  readonly tournamentHud: TournamentHudRenderer;
  hudButtons: HudButtonRect[] = [];

  constructor(sdl: Sdl3Context, atlas: HexemplioAtlas) {
    this.sdl = sdl;
    this.atlas = atlas;
    this.cityModal = new CityModalRenderer(sdl, atlas);
    this.techModal = new TechModalRenderer(sdl);
    this.optionsModal = new OptionsModalRenderer(sdl);
    this.keybindsModal = new KeybindsModalRenderer(sdl);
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
    this.worldGenRenderer = new WorldGenRenderer(sdl, atlas);
    this.replayHud = new ReplayHudRenderer(sdl);
    this.tournamentHud = new TournamentHudRenderer(sdl);
  }

  clearTextCache(): void {
    for (const old of this.textCache.values()) {
      this.sdl.destroyTexture(old.tex);
    }
    this.textCache.clear();
  }

  renderLobby(
    lobby: LobbyController,
    viewportW: number,
    viewportH: number,
    civilopedia?: CivilopediaState,
    uiScale = 1.0,
  ): void {
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const uiW = Math.floor(viewportW / scale);
    const uiH = Math.floor(viewportH / scale);
    this.sdl.setRenderScale(scale);
    const showPedia = Boolean(civilopedia?.open);
    this.lobbyRenderer.render(lobby, uiW, uiH, this.drawText, !showPedia);
    if (showPedia && civilopedia) {
      this.civilopediaModal.render(civilopedia, uiW, uiH, this.drawText, null);
      this.sdl.setRenderScale(1.0);
      this.sdl.present();
    } else {
      this.sdl.setRenderScale(1.0);
    }
  }

  renderWorldGen(worldgen: WorldGenController, viewportW: number, viewportH: number, uiScale = 1.0): void {
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const uiW = Math.floor(viewportW / scale);
    const uiH = Math.floor(viewportH / scale);
    this.sdl.setRenderScale(scale);
    this.worldGenRenderer.render(worldgen, uiW, uiH, this.drawText);
    this.sdl.setRenderScale(1.0);
  }

  renderReplay(replay: ReplayViewerController, camera: Camera, uiScale = 1.0): void {
    const sdl = this.sdl;
    sdl.setRenderScale(1.0);
    sdl.setDrawColor(14, 18, 26, 255);
    sdl.clear();

    const view = replay.getCurrentView();
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const readOnlyController = {
      options: {
        showTileBorders: false,
        showNationalBorders: true,
        showMinimap: true,
        transparentPlanningArrows: false,
        showMovementTrails: true,
        soundEnabled: false,
        soundVolume: 0.8,
        uiScale: scale,
        fullscreen: false,
      },
      selectedUnitId: null,
      selectedCityId: null,
      openCityModalId: null,
      techModalOpen: false,
      optionsModalOpen: false,
      keybindsModalOpen: false,
      govModalOpen: false,
      diploModalOpen: false,
      spaceModalOpen: false,
      spyModal: null,
      investigatedCity: null,
      recentMapMarkers: [],
      recentMovementTrails: [],
      hoveredHex: null,
      hoverPath: [],
      hoverOdds: null,
      getUnitPlans: () => new Map(),
      getSelectedUnit: () => null,
    } as unknown as ClientController;

    this.renderMap(view, readOnlyController, camera);

    const uiW = Math.floor(camera.viewportW / scale);
    const uiH = Math.floor(camera.viewportH / scale);
    sdl.setRenderScale(scale);
    this.minimap.render(view, camera, REPLAY_BOTTOM_BAR_H, this.drawText, uiW, uiH);
    this.replayHud.render(replay, uiW, uiH, this.drawText);
    if (replay.empireModal.open) {
      this.empireModal.render(
        view,
        replay.empireModal,
        uiW,
        uiH,
        this.drawText,
        replay.pov === "observer",
      );
    }
    sdl.setRenderScale(1.0);
    sdl.present();
  }

  renderTournament(tournament: TournamentController, camera: Camera, uiScale = 1.0): void {
    const sdl = this.sdl;
    sdl.setRenderScale(1.0);
    sdl.setDrawColor(14, 18, 26, 255);
    sdl.clear();

    const view = tournament.getCurrentView();
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const readOnlyController = {
      options: {
        showTileBorders: false,
        showNationalBorders: true,
        showMinimap: true,
        transparentPlanningArrows: false,
        showMovementTrails: true,
        soundEnabled: false,
        soundVolume: 0.8,
        uiScale: scale,
        fullscreen: false,
      },
      selectedUnitId: null,
      selectedCityId: null,
      openCityModalId: null,
      techModalOpen: false,
      optionsModalOpen: false,
      keybindsModalOpen: false,
      govModalOpen: false,
      diploModalOpen: false,
      spaceModalOpen: false,
      spyModal: null,
      investigatedCity: null,
      recentMapMarkers: [],
      recentMovementTrails: tournament.getRecentMovementTrails(view),
      hoveredHex: null,
      hoverPath: [],
      hoverOdds: null,
      getUnitPlans: () => new Map(),
      getSelectedUnit: () => null,
    } as unknown as ClientController;

    this.renderMap(view, readOnlyController, camera);

    const uiW = Math.floor(camera.viewportW / scale);
    const uiH = Math.floor(camera.viewportH / scale);
    sdl.setRenderScale(scale);
    this.minimap.render(view, camera, TOURNAMENT_BOTTOM_BAR_H, this.drawText, uiW, uiH);
    this.tournamentHud.render(tournament, uiW, uiH, this.drawText);
    this.eventFeed.render(
      tournament.eventLog,
      tournament.eventFeedExpanded,
      tournament.eventFeedScroll,
      uiW,
      TOURNAMENT_TOP_BAR_H,
      this.drawText,
      "Important Events",
    );
    if (tournament.empireModal.open) {
      this.empireModal.render(
        view,
        tournament.empireModal,
        uiW,
        uiH,
        this.drawText,
        tournament.pov === "observer",
      );
    }
    sdl.setRenderScale(1.0);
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

  private readonly drawText: DrawTextFn = Object.assign(
    (
      text: string,
      x: number,
      y: number,
      r = 240,
      g = 240,
      b = 245,
      variant: FontVariant = "body",
      opts?: DrawTextOptions,
    ): void => {
      if (!text) return;
      let activeVariant: FontVariant = variant;
      let finalText = text;
      const maxWidth = opts?.maxWidth;

      if (maxWidth !== undefined) {
        if (maxWidth <= 0) return;
        let measured = this.sdl.measureText(finalText, activeVariant);
        if (measured.w > maxWidth && opts?.shrinkToFit) {
          if (activeVariant === "title") {
            activeVariant = "heading";
            measured = this.sdl.measureText(finalText, activeVariant);
          }
          if (measured.w > maxWidth && activeVariant === "heading") {
            activeVariant = "body";
            measured = this.sdl.measureText(finalText, activeVariant);
          }
          if (measured.w > maxWidth && activeVariant === "body") {
            activeVariant = "small";
            measured = this.sdl.measureText(finalText, activeVariant);
          }
        }
        if (measured.w > maxWidth) {
          finalText = fitTextToWidth(this.drawText, finalText, maxWidth, activeVariant);
          if (!finalText) return;
        }
      }

      const entry = this.getTextEntry(finalText, r, g, b, activeVariant);
      if (!entry) return;

      let drawX = x;
      if (maxWidth !== undefined) {
        if (opts?.align === "center") {
          drawX = Math.floor(x + Math.max(0, (maxWidth - entry.w) / 2));
        } else if (opts?.align === "right") {
          drawX = Math.floor(x + Math.max(0, maxWidth - entry.w));
        }
      }

      const drawY =
        opts?.centerHeight !== undefined
          ? Math.floor(y + (opts.centerHeight - entry.h) / 2)
          : y;

      this.sdl.drawFullTexture(entry.tex, drawX, drawY, entry.w, entry.h);
      if (this.onTextDraw) {
        this.onTextDraw({
          text: finalText,
          x: drawX,
          y: drawY,
          w: entry.w,
          h: entry.h,
          variant: activeVariant,
        });
      }
    },
    {
      measure: (text: string, variant: FontVariant = "body") => this.sdl.measureText(text, variant),
    },
  );

  render(controller: ClientController, camera: Camera): void {
    const sdl = this.sdl;
    sdl.setRenderScale(1.0);
    sdl.setDrawColor(14, 18, 26, 255);
    sdl.clear();

    const uiScale = Math.max(0.75, Math.min(2.0, controller.options.uiScale ?? 1.0));
    const uiW = Math.floor(camera.viewportW / uiScale);
    const uiH = Math.floor(camera.viewportH / uiScale);

    const view = controller.getPreviewView();
    if (!view) {
      sdl.setRenderScale(uiScale);
      this.drawText(controller.statusMessage, 24, 24);
      sdl.setRenderScale(1.0);
      sdl.present();
      return;
    }

    // Passes 1-4: Map rendering at native 1.0 physical scale (independent scroll zoom)
    this.renderMap(view, controller, camera);

    // UI Pass: HUD, overlays, and modals scaled cleanly by uiScale
    sdl.setRenderScale(uiScale);
    this.renderHud(view, controller, uiW, uiH);

    if (controller.options.showMinimap) {
      this.minimap.render(view, camera, BOTTOM_BAR_H, this.drawText, uiW, uiH);
    } else {
      this.minimap.lastRect = null;
    }
    this.eventFeed.render(
      controller.eventLog,
      controller.eventFeedExpanded,
      controller.eventFeedScroll,
      uiW,
      TOP_BAR_H,
      this.drawText,
    );
    this.stackPanel.render(
      controller.getUnitsAtSelectedHex(),
      controller.selectedUnitId,
      view.self.id,
      controller.getUnitPlans(),
      uiH,
      BOTTOM_BAR_H,
      this.drawText,
    );

    const modalCity = controller.getOpenModalCity();
    if (modalCity) {
      this.cityModal.render(view, modalCity, controller, uiW, uiH, this.drawText);
    } else if (controller.techModalOpen) {
      this.techModal.render(view, controller, uiW, uiH, this.drawText);
    } else if (controller.govModalOpen) {
      this.govModal.render(view, uiW, uiH, this.drawText);
    } else if (controller.diploModalOpen) {
      this.diploModal.render(
        view,
        uiW,
        uiH,
        this.drawText,
        controller.selectedDiploPlayerId,
        controller.lastDiploEventByPlayer,
      );
    } else if (controller.spaceModalOpen) {
      this.spaceModal.render(view, controller, uiW, uiH, this.drawText);
    } else if (controller.empireModal.open) {
      this.empireModal.render(view, controller.empireModal, uiW, uiH, this.drawText, false);
    } else if (controller.optionsModalOpen) {
      this.optionsModal.render(controller, uiW, uiH, this.drawText);
    } else if (controller.keybindsModalOpen) {
      this.keybindsModal.render(uiW, uiH, this.drawText);
    } else if (controller.spyModal) {
      this.spyModal.renderActionPicker(view, controller.spyModal, uiW, uiH, this.drawText);
    } else if (controller.investigatedCity) {
      this.spyModal.renderInvestigationReport(controller.investigatedCity, uiW, uiH, this.drawText);
    } else if (view.gameOver) {
      this.renderGameOverBanner(view, uiW, uiH);
    }

    // Civilopedia stacks cleanly on top of any active modal
    if (controller.civilopedia.open) {
      const selfNationId = view.players.find((p) => p.id === view.self.id)?.nationId ?? null;
      this.civilopediaModal.render(
        controller.civilopedia,
        uiW,
        uiH,
        this.drawText,
        selfNationId,
      );
    }

    sdl.setRenderScale(1.0);
    sdl.present();
  }

  private drawThickArrowSegment(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    thickness: number,
    color: readonly [number, number, number, number],
    outline: readonly [number, number, number, number],
    withArrowhead: boolean,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;

    // Pull shaft tip slightly back if drawing an arrowhead so the tip stays sharp
    const headLen = withArrowhead ? Math.min(14, len * 0.45) : 0;
    const sx2 = x2 - ux * (headLen * 0.55);
    const sy2 = y2 - uy * (headLen * 0.55);

    // 1. Dark outer casing
    const halfOuter = (thickness + 2) * 0.5;
    this.sdl.setDrawColor(outline[0], outline[1], outline[2], outline[3]);
    for (let o = -halfOuter; o <= halfOuter; o += 0.9) {
      this.sdl.drawLine(x1 + px * o, y1 + py * o, sx2 + px * o, sy2 + py * o);
    }

    // 2. Bright inner shaft
    const halfInner = thickness * 0.5;
    this.sdl.setDrawColor(color[0], color[1], color[2], color[3]);
    for (let o = -halfInner; o <= halfInner; o += 0.9) {
      this.sdl.drawLine(x1 + px * o, y1 + py * o, sx2 + px * o, sy2 + py * o);
    }

    // 3. Crisp layered triangle arrowhead at endpoint
    if (withArrowhead && headLen >= 4) {
      const headHalfW = headLen * 0.62;
      const baseX = x2 - ux * headLen;
      const baseY = y2 - uy * headLen;
      // Dark outline for arrowhead
      this.sdl.setDrawColor(outline[0], outline[1], outline[2], outline[3]);
      for (let t = 0; t <= 1.01; t += 0.12) {
        const w = (headHalfW + 1.5) * t;
        const cx = x2 - ux * ((headLen + 1.5) * t);
        const cy = y2 - uy * ((headLen + 1.5) * t);
        this.sdl.drawLine(cx - px * w, cy - py * w, cx + px * w, cy + py * w);
      }
      // Bright arrowhead fill
      this.sdl.setDrawColor(color[0], color[1], color[2], color[3]);
      for (let t = 0; t <= 1.01; t += 0.14) {
        const w = headHalfW * t;
        const cx = x2 + (baseX - x2) * t;
        const cy = y2 + (baseY - y2) * t;
        this.sdl.drawLine(cx - px * w, cy - py * w, cx + px * w, cy + py * w);
      }
    }
  }

  private drawMovementTrailSegment(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: readonly [number, number, number, number],
    outline: readonly [number, number, number, number],
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 4) return;
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;

    // 1. Dashed trail shaft along the segment
    const dashLen = 6;
    const gapLen = 5;
    const step = dashLen + gapLen;
    for (let d = 2; d < len - 4; d += step) {
      const dEnd = Math.min(len - 3, d + dashLen);
      const ax = x1 + ux * d;
      const ay = y1 + uy * d;
      const bx = x1 + ux * dEnd;
      const by = y1 + uy * dEnd;

      this.sdl.setDrawColor(outline[0], outline[1], outline[2], outline[3]);
      for (let o = -1.6; o <= 1.6; o += 0.8) {
        this.sdl.drawLine(ax + px * o, ay + py * o, bx + px * o, by + py * o);
      }
      this.sdl.setDrawColor(color[0], color[1], color[2], color[3]);
      for (let o = -0.8; o <= 0.8; o += 0.8) {
        this.sdl.drawLine(ax + px * o, ay + py * o, bx + px * o, by + py * o);
      }
    }

    // 2. Directional chevron pointing toward (x2, y2) at 60% along the segment
    const tipDist = len * 0.62;
    const tipX = x1 + ux * tipDist;
    const tipY = y1 + uy * tipDist;
    const armBack = Math.min(7.5, len * 0.22);
    const armSpread = armBack * 0.78;
    const leftX = tipX - ux * armBack + px * armSpread;
    const leftY = tipY - uy * armBack + py * armSpread;
    const rightX = tipX - ux * armBack - px * armSpread;
    const rightY = tipY - uy * armBack - py * armSpread;

    this.sdl.setDrawColor(outline[0], outline[1], outline[2], outline[3]);
    for (let o = -1.5; o <= 1.5; o += 0.75) {
      this.sdl.drawLine(leftX + ux * o, leftY + uy * o, tipX + ux * o, tipY + uy * o);
      this.sdl.drawLine(rightX + ux * o, rightY + uy * o, tipX + ux * o, tipY + uy * o);
    }
    this.sdl.setDrawColor(color[0], color[1], color[2], color[3]);
    for (let o = -0.7; o <= 0.7; o += 0.7) {
      this.sdl.drawLine(leftX + ux * o, leftY + uy * o, tipX + ux * o, tipY + uy * o);
      this.sdl.drawLine(rightX + ux * o, rightY + uy * o, tipX + ux * o, tipY + uy * o);
    }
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
    const tileWrapOffsets: readonly { readonly x: number; readonly y: number }[] =
      topology.hexRadius && topology.hexRadius > 0 && topology.hexWrap
        ? [{ x: 0, y: 0 }, ...getHexWrapPixelShifts(topology.hexRadius)]
        : wrapShifts.map((x) => ({ x, y: 0 }));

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
          if (topology.hexRadius && !isInsideHexWorld({ col, row }, topology)) continue;
          const idx = row * topology.width + col;
          const tile = view.tiles[idx]!;
          if (tile.visibility === "unknown") continue;

          const tl = hexToWorldTopLeft({ col, row });
          const city = cityByIdx.get(idx);
          const unitsHere = unitsByIdx.get(idx);

          for (const shift of tileWrapOffsets) {
            const sx = Math.floor((tl.x + shift.x - camera.x) * z);
            const sy = Math.floor((tl.y + shift.y - camera.y) * z);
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
      this.drawTile(view, d.tile, d.sx, d.sy, tileW, tileH);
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

    // Pass 3: Previous-turn trailing movement icons + queued WeGo planning paths/actions + hover path
    if (controller.options.showMovementTrails && controller.recentMovementTrails?.length > 0) {
      for (const trail of controller.recentMovementTrails) {
        if (trail.steps.length < 2) continue;
        const [nr, ng, nb] = playerColor(trail.ownerId, view);
        const tr = Math.min(255, Math.round(nr * 0.78 + 48));
        const tg = Math.min(255, Math.round(ng * 0.78 + 48));
        const tb = Math.min(255, Math.round(nb * 0.78 + 48));
        const trailColor: readonly [number, number, number, number] = [tr, tg, tb, 145];
        const trailOutline: readonly [number, number, number, number] = [12, 16, 24, 115];

        for (let i = 0; i < trail.steps.length - 1; i++) {
          const from = trail.steps[i]!;
          const to = trail.steps[i + 1]!;
          const c1 = hexToWorldCenter(from);
          const c2 = hexToWorldCenter(to);
          const c2u = unwrapSegmentEnd(c1, c2, topology);
          for (const shift of tileWrapOffsets) {
            const x1 = (c1.x + shift.x - camera.x) * z;
            const y1 = (c1.y + shift.y - camera.y) * z;
            const x2 = (c2u.x + shift.x - camera.x) * z;
            const y2 = (c2u.y + shift.y - camera.y) * z;
            if (
              Math.max(x1, x2) < -24 ||
              Math.min(x1, x2) > camera.viewportW + 24 ||
              Math.max(y1, y2) < -24 ||
              Math.min(y1, y2) > camera.viewportH + 24
            ) {
              continue;
            }
            this.drawMovementTrailSegment(x1, y1, x2, y2, trailColor, trailOutline);
            if (i === 0) {
              this.sdl.setDrawColor(trailOutline[0], trailOutline[1], trailOutline[2], trailOutline[3]);
              this.sdl.fillRect(x1 - 3, y1 - 3, 6, 6);
              this.sdl.setDrawColor(trailColor[0], trailColor[1], trailColor[2], trailColor[3]);
              this.sdl.fillRect(x1 - 2, y1 - 2, 4, 4);
            }
          }
        }
      }
    }

    const unitPlans = controller.getUnitPlans();
    const unitById = new Map<number, UnitView>();
    for (const u of view.units) {
      if (u.ownerId === view.self.id) unitById.set(u.id, u);
    }
    const transparentArrows = Boolean(controller.options.transparentPlanningArrows);

    for (const [unitId, plan] of unitPlans.entries()) {
      const unit = unitById.get(unitId);
      if (!unit) continue;
      const isSelected = unitId === controller.selectedUnitId;
      const isCombatAction =
        plan.action?.kind === "attack" ||
        plan.action?.kind === "bombard" ||
        plan.action?.kind === "detonate_nuke";

      const [pr, pg, pb]: readonly [number, number, number] = isCombatAction
        ? [248, 92, 96]
        : isSelected
          ? [92, 240, 255]
          : plan.isStanding
            ? [152, 218, 138]
            : [122, 206, 242];

      const arrowAlpha = transparentArrows
        ? isSelected
          ? 140
          : 76
        : isSelected
          ? 240
          : plan.isStanding
            ? 198
            : 218;
      const outlineAlpha = Math.round(arrowAlpha * 0.85);
      const shaftThickness = isSelected ? 5 : 4;

      // Draw thick dark-outlined directional arrow segments along planned path
      let prevCoord = { col: unit.col, row: unit.row };
      for (let stepIdx = 0; stepIdx < plan.path.length; stepIdx++) {
        const step = plan.path[stepIdx]!;
        const isLastStep = stepIdx === plan.path.length - 1;
        const c1 = hexToWorldCenter(prevCoord);
        const c2 = hexToWorldCenter(step);
        const c2u = unwrapSegmentEnd(c1, c2, topology);
        for (const shift of tileWrapOffsets) {
          const x1 = (c1.x + shift.x - camera.x) * z;
          const y1 = (c1.y + shift.y - camera.y) * z;
          const x2 = (c2u.x + shift.x - camera.x) * z;
          const y2 = (c2u.y + shift.y - camera.y) * z;
          if (
            Math.max(x1, x2) < -24 ||
            Math.min(x1, x2) > camera.viewportW + 24 ||
            Math.max(y1, y2) < -24 ||
            Math.min(y1, y2) > camera.viewportH + 24
          ) {
            continue;
          }
          this.drawThickArrowSegment(
            x1,
            y1,
            x2,
            y2,
            shaftThickness,
            [pr, pg, pb, arrowAlpha],
            [10, 14, 22, outlineAlpha],
            isLastStep,
          );
          if (!isLastStep) {
            this.sdl.setDrawColor(10, 14, 22, outlineAlpha);
            this.sdl.fillRect(x2 - 5, y2 - 5, 10, 10);
            this.sdl.setDrawColor(pr, pg, pb, arrowAlpha);
            this.sdl.fillRect(x2 - 3, y2 - 3, 6, 6);
          }
        }
        prevCoord = step;
      }

      // Draw translucent ghost unit sprite at planned destination hex
      if (plan.path.length > 0) {
        const ghostAlpha = transparentArrows ? (isSelected ? 95 : 64) : isSelected ? 160 : 125;
        const destTl = hexToWorldTopLeft(prevCoord);
        const uSp = this.atlas.getSprite(UNIT_TAG[unit.type]);
        if (uSp) {
          const uW = tileW * 0.62;
          const uH = tileH * 0.85;
          for (const shift of tileWrapOffsets) {
            const dsx = Math.floor((destTl.x + shift.x - camera.x) * z);
            const dsy = Math.floor((destTl.y + shift.y - camera.y) * z);
            if (dsx + tileW < 0 || dsx > camera.viewportW || dsy + tileH < 0 || dsy > camera.viewportH) continue;
            const ux = dsx + (tileW - uW) * 0.5;
            const uy = dsy - tileH * 0.12;
            this.sdl.setTextureColorMod(uSp.tex, 210, 240, 255);
            this.sdl.setTextureAlphaMod(uSp.tex, ghostAlpha);
            this.sdl.drawTexture(uSp.tex, uSp.rect.x, uSp.rect.y, uSp.rect.w, uSp.rect.h, ux, uy, uW, uH);
            this.sdl.setTextureColorMod(uSp.tex, 255, 255, 255);
            this.sdl.setTextureAlphaMod(uSp.tex, 255);
          }
        }
      }

      // Draw action & projected-movement pill badge at planned destination
      const badgeCoord =
        plan.action &&
        (plan.action.kind === "attack" || plan.action.kind === "bombard" || plan.action.kind === "detonate_nuke")
          ? plan.action.target
          : plan.action && (plan.action.kind === "unload" || plan.action.kind === "paradrop")
            ? plan.action.to
            : prevCoord;

      let actionTag = "";
      if (plan.action) {
        switch (plan.action.kind) {
          case "attack":
            actionTag = "ATK";
            break;
          case "bombard":
            actionTag = "BMD";
            break;
          case "found_city":
            actionTag = "CITY";
            break;
          case "fortify":
            actionTag = "FRT";
            break;
          case "work_tile":
            actionTag =
              plan.action.task === "irrigation"
                ? "IRRIG"
                : plan.action.task === "farmland"
                  ? "FARM"
                  : plan.action.task === "mine"
                    ? "MINE"
                    : plan.action.task === "road"
                      ? "ROAD"
                      : plan.action.task === "railroad"
                        ? "RAIL"
                        : plan.action.task === "maglev"
                          ? "MAG"
                          : plan.action.task === "fortress"
                            ? "FORT"
                            : plan.action.task === "airbase"
                              ? "AIRB"
                              : "WORK";
            break;
          case "upgrade":
            actionTag = "UPG";
            break;
          case "load":
            actionTag = "LOAD";
            break;
          case "unload":
            actionTag = "UNLD";
            break;
          case "paradrop":
            actionTag = "DROP";
            break;
          case "detonate_nuke":
            actionTag = "NUKE";
            break;
          case "diplomat_action":
            actionTag = "SPY";
            break;
          case "establish_trade_route":
            actionTag = "TRD";
            break;
          case "establish_embassy":
            actionTag = "EMB";
            break;
          case "auto_explore":
            actionTag = "A-E";
            break;
          case "auto_worker":
            actionTag = "A-W";
            break;
          case "auto_connect":
            actionTag = "A-C";
            break;
          case "disband":
            actionTag = "DIS";
            break;
          case "set_home_city":
            actionTag = "HOME";
            break;
          default:
            actionTag = "SKIP";
            break;
        }
      }

      let moveTag = "";
      if (plan.path.length > 0) {
        const proj = projectPathMovement(view, unit, plan.path);
        if (proj.arrivalTurns > 0) {
          moveTag = `T+${proj.arrivalTurns}`;
        } else if (proj.movesLeftOnArrival > 0) {
          moveTag = `${(proj.movesLeftOnArrival / SINGLE_MOVE).toFixed(1)}mv`;
        } else {
          moveTag = "0mv";
        }
      }

      const fullLabel =
        moveTag && actionTag ? `${moveTag} [${actionTag}]` : actionTag ? `[${actionTag}]` : moveTag;

      if (fullLabel) {
        const pillW = Math.max(36, Math.ceil(measureText(this.drawText, fullLabel, "small").w) + 12);
        const pillH = 18;
        const bc = hexToWorldCenter(badgeCoord);
        for (const shift of tileWrapOffsets) {
          const bx = Math.floor((bc.x + shift.x - camera.x) * z - pillW / 2);
          const by = Math.floor((bc.y + shift.y - camera.y) * z) - 24;
          if (bx < -pillW || bx > camera.viewportW + pillW || by < -pillH || by > camera.viewportH + pillH) continue;
          const bgAlpha = transparentArrows ? (isSelected ? 175 : 105) : 230;
          this.sdl.setDrawColor(14, 20, 30, bgAlpha);
          this.sdl.fillRect(bx, by, pillW, pillH);
          this.sdl.setDrawColor(pr, pg, pb, arrowAlpha);
          this.sdl.drawRect(bx, by, pillW, pillH);
          this.drawText(fullLabel, bx + 2, by, pr, pg, pb, "small", {
            maxWidth: pillW - 4,
            align: "center",
            centerHeight: pillH,
          });
        }
      }
    }

    const anyModalOpen =
      controller.openCityModalId !== null ||
      controller.techModalOpen ||
      controller.optionsModalOpen ||
      controller.keybindsModalOpen ||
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
        for (const shift of tileWrapOffsets) {
          const sx = Math.floor((tl.x + shift.x - camera.x) * z);
          const sy = Math.floor((tl.y + shift.y - camera.y) * z);
          if (sx + tileW < 0 || sx > camera.viewportW || sy + tileH < 0 || sy > camera.viewportH) continue;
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
        for (const shift of tileWrapOffsets) {
          const sx = Math.floor((tl.x + shift.x - camera.x) * z);
          const sy = Math.floor((tl.y + shift.y - camera.y) * z);
          if (sx + tileW < 0 || sx > camera.viewportW || sy + tileH < 0 || sy > camera.viewportH) continue;
          this.drawHexOutline(sx, sy, z, 255, 245, 140, 200);
        }
      }

      if (controller.selectedUnitId !== null && controller.hoverPath.length > 0) {
        const stepSprite = this.atlas.getSprite("path.step");
        for (const step of controller.hoverPath) {
          const tl = hexToWorldTopLeft(step);
          const center = hexToWorldCenter(step);
          for (const shift of tileWrapOffsets) {
            const cx = (center.x + shift.x - camera.x) * z;
            const cy = (center.y + shift.y - camera.y) * z;
            if (cx < 0 || cx > camera.viewportW || cy < 0 || cy > camera.viewportH) continue;
            if (stepSprite) {
              const sx = Math.floor((tl.x + shift.x - camera.x) * z);
              const sy = Math.floor((tl.y + shift.y - camera.y) * z);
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
        this.drawUnitBadge(view, topUnit, d.unitsHere.length, d.sx, d.sy, tileW, tileH, unitPlans.get(topUnit.id));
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
        for (const shift of tileWrapOffsets) {
          const mx = Math.floor((mc.x + shift.x - camera.x) * z) - 28;
          const my = Math.floor((mc.y + shift.y - camera.y) * z) - 34;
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
      const lm = measureText(this.drawText, label, "small");
      const boxW = Math.ceil(lm.w) + 20;
      const boxH = Math.max(22, Math.ceil(lm.h) + 8);
      const bx = Math.max(8, Math.min(camera.viewportW - boxW - 8, Math.floor(sx - 10)));
      const by = Math.max(TOP_BAR_H + 4, Math.min(camera.viewportH - BOTTOM_BAR_H - boxH - 4, Math.floor(sy - 4)));
      this.sdl.setDrawColor(20, 20, 28, 228);
      this.sdl.fillRect(bx, by, boxW, boxH);
      this.sdl.setDrawColor(255, 190, 80, 255);
      this.sdl.drawRect(bx, by, boxW, boxH);
      this.drawText(label, bx + 10, by, 255, 220, 120, "small", {
        maxWidth: boxW - 20,
        centerHeight: boxH,
      });
    }
  }

  private drawSpriteAt(tag: string, x: number, y: number, w: number, h: number, tint = 255): void {
    const sp = this.atlas.getSprite(tag);
    if (!sp) return;
    this.sdl.setTextureColorMod(sp.tex, tint, tint, tint);
    this.sdl.drawTexture(sp.tex, sp.rect.x, sp.rect.y, sp.rect.w, sp.rect.h, x, y, w, h);
  }

  private drawTile(view: PlayerView, tile: TileView, sx: number, sy: number, w: number, h: number): void {
    if (!tile.terrain) return;
    const tint = tile.visibility === "fogged" ? 135 : 255;

    const isIceWallRim =
      tile.terrain === "inaccessible" &&
      Boolean(view.topology.hexRadius && !view.topology.hexWrap && isInsideHexWorld(tile, view.topology));
    const renderTerrain = isIceWallRim ? "glacier" : tile.terrain;
    const baseSprite = this.atlas.getSprite(TERRAIN_LAYER0_TAG[renderTerrain]);
    if (baseSprite) {
      if (renderTerrain === "deep_ocean") {
        this.sdl.setTextureColorMod(
          baseSprite.tex,
          Math.floor(tint * 0.55),
          Math.floor(tint * 0.68),
          Math.floor(tint * 0.92),
        );
      } else if (renderTerrain === "lake") {
        this.sdl.setTextureColorMod(
          baseSprite.tex,
          Math.floor(tint * 0.8),
          Math.floor(tint * 0.96),
          tint,
        );
      } else if (isIceWallRim) {
        this.sdl.setTextureColorMod(
          baseSprite.tex,
          Math.floor(tint * 0.82),
          Math.floor(tint * 0.92),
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

    const l1 = TERRAIN_LAYER1_TAG[renderTerrain];
    if (l1) {
      this.drawSpriteAt(l1, sx, sy, w, h, tint);
    }

    const l2Prefix = TERRAIN_LAYER2_PREFIX[tile.terrain];
    if (l2Prefix) {
      const tMask = computeHexConnectionMask(view, tile, (nt) => nt.terrain === tile.terrain);
      this.drawSpriteAt(`${l2Prefix}_${formatHexemplioMask(tMask)}`, sx, sy, w, h, tint);
    }

    const extras = tile.extras ?? [];
    const isWaterTile = TERRAINS[tile.terrain].isWater;

    // Connected rivers on land tiles (linking to adjacent rivers and water bodies)
    if (extras.includes("river")) {
      const rMask = computeHexConnectionMask(view, tile, (nt) =>
        Boolean(nt.extras?.includes("river") || (nt.terrain && TERRAINS[nt.terrain].isWater)),
      );
      this.drawSpriteAt(`road.river_s_${formatHexemplioMask(rMask)}`, sx, sy, w, h, tint);
    } else if (isWaterTile) {
      // River mouths / outlets flowing into adjacent water tiles
      const outMask = computeHexConnectionMask(view, tile, (nt) => Boolean(nt.extras?.includes("river")));
      for (const dir of HEXEMPLIO_DIR_ORDER) {
        if (outMask[dir]) {
          this.drawSpriteAt(`road.river_outlet_${dir}`, sx, sy, w, h, tint);
        }
      }
    }

    if (extras.includes("farmland")) {
      this.drawSpriteAt("tx.farmland", sx, sy, w, h, tint);
    } else if (extras.includes("irrigation")) {
      this.drawSpriteAt("tx.irrigation", sx, sy, w, h, tint);
    }
    if (extras.includes("mine")) {
      this.drawSpriteAt("tx.mine", sx, sy, w, h, tint);
    }

    // Connected Maglev / Railroad / Road networks
    if (extras.includes("maglev")) {
      const mMask = computeHexConnectionMask(view, tile, (nt) => Boolean(nt.extras?.includes("maglev")));
      this.drawSpriteAt(`road.maglev_${formatHexemplioMask(mMask)}`, sx, sy, w, h, tint);
    } else if (extras.includes("railroad")) {
      const rrMask = computeHexConnectionMask(view, tile, (nt) =>
        Boolean(nt.extras?.includes("railroad") || nt.extras?.includes("maglev")),
      );
      this.drawSpriteAt(`road.rail_${formatHexemplioMask(rrMask)}`, sx, sy, w, h, tint);
    } else if (extras.includes("road")) {
      const rdMask = computeHexConnectionMask(view, tile, (nt) =>
        Boolean(nt.extras?.includes("road") || nt.extras?.includes("railroad") || nt.extras?.includes("maglev")),
      );
      let anyConn = false;
      for (const dir of HEXEMPLIO_DIR_ORDER) {
        if (rdMask[dir]) {
          this.drawSpriteAt(`road.road_${dir}`, sx, sy, w, h, tint);
          anyConn = true;
        }
      }
      if (!anyConn) {
        this.drawSpriteAt("road.road_isolated", sx, sy, w, h, tint);
      }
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
    if (extras.includes("barb_camp")) {
      this.drawSpriteAt("tx.village", sx, sy, w, h, tint);
      // Crimson camp indicator bar so Barbarian Camps are unmistakably distinct from cities
      const cx = Math.floor(sx + w * 0.36);
      const cy = Math.floor(sy + h * 0.14);
      const cw = Math.max(10, Math.floor(w * 0.28));
      const ch = Math.max(4, Math.floor(h * 0.08));
      this.sdl.setDrawColor(168, 28, 36, tint);
      this.sdl.fillRect(cx, cy, cw, ch);
      this.sdl.setDrawColor(245, 190, 95, tint);
      this.sdl.drawRect(cx, cy, cw, ch);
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
    plan?: EffectiveUnitPlan,
  ): void {
    const uy = sy - h * 0.12;
    const [r, g, b] = playerColor(unit.ownerId, view);
    const isOwn = unit.ownerId === view.self.id;
    const isBarb = unit.ownerId === 0;
    const barW = Math.max(24, w * 0.36);
    const barX = Math.floor(sx + (w - barW) * 0.5);
    const barY = Math.floor(uy + 2);
    const maxHp = UNIT_TYPES[unit.type].hitpoints;
    const hpFrac = Math.max(0, Math.min(1, unit.hp / maxHp));

    // Nation ownership flag on flagpole (upper-left of unit sprite, always visible in Pass 4)
    const flagW = Math.max(20, Math.min(30, Math.round(w * 0.24)));
    const flagH = Math.max(13, Math.min(18, Math.round(h * 0.25)));
    const poleX = Math.floor(barX - flagW - 4);
    const flagY = Math.floor(barY - 1);
    const poleH = flagH + Math.max(12, Math.round(h * 0.28));

    // Pole shadow + metallic shaft + finial dot
    this.sdl.setDrawColor(12, 14, 18, 235);
    this.sdl.fillRect(poleX - 1, flagY - 2, 4, poleH + 3);
    this.sdl.setDrawColor(isOwn ? 235 : 195, isOwn ? 205 : 202, isOwn ? 118 : 215, 255);
    this.sdl.fillRect(poleX, flagY - 1, 2, poleH);
    this.sdl.setDrawColor(250, 235, 165, 255);
    this.sdl.fillRect(poleX, flagY - 2, 2, 2);

    // Flag dark backdrop + nation color fill + subtle top highlight + border
    const fx = poleX + 2;
    this.sdl.setDrawColor(10, 12, 16, 235);
    this.sdl.fillRect(fx - 1, flagY - 1, flagW + 2, flagH + 2);
    this.sdl.setDrawColor(r, g, b, 255);
    this.sdl.fillRect(fx, flagY, flagW, flagH);
    this.sdl.setDrawColor(
      Math.min(255, r + 35),
      Math.min(255, g + 35),
      Math.min(255, b + 35),
      190,
    );
    this.sdl.fillRect(fx, flagY, flagW, 2);
    if (isOwn) {
      this.sdl.setDrawColor(246, 214, 118, 255);
    } else if (isBarb) {
      this.sdl.setDrawColor(255, 95, 95, 255);
    } else {
      this.sdl.setDrawColor(232, 238, 248, 235);
    }
    this.sdl.drawRect(fx, flagY, flagW, flagH);

    // High-contrast 2-letter nation monogram inside the flag
    const flagCode = getUnitFlagCode(unit.ownerId, view);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const [tr, tg, tb] = luma > 145 ? [14, 18, 26] : [250, 252, 255];
    this.drawText(flagCode, fx + 1, flagY, tr, tg, tb, "small", {
      maxWidth: flagW - 2,
      align: "center",
      centerHeight: flagH,
    });

    // Owner bar + HP bar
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
    const statusTag = getUnitStatusTag(unit, plan);
    if (statusTag) {
      const tagW = Math.max(26, Math.ceil(measureText(this.drawText, statusTag.label, "small").w) + 12);
      drawPillBadge(
        this.sdl,
        barX + Math.floor((barW - tagW) / 2),
        barY - 20,
        statusTag.label,
        statusTag.bg,
        statusTag.border,
        statusTag.text,
        this.drawText,
      );
    }
  }

  private renderHud(view: PlayerView, controller: ClientController, W: number, H: number): void {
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
    const incomingTreaties = view.treaties.filter((t) => t.toPlayerId === view.self.id).length;
    const spaceLabel = view.self.spaceship.launched ? `Space [F6] (T${view.self.spaceship.arrivalTurn})` : "Victory [F6]";
    const diploLabel = incomingTreaties > 0 ? `Diplo [F4] (${incomingTreaties}!)` : "Diplo [F4]";
    const govLabel = `Gov [F5]: ${GOVERNMENTS[view.self.government].name}`;
    const resLabel = `Tech [F3]: ${researchName}`;
    const soundLabel = controller.options.soundEnabled ? "SFX" : "MUTE";
    const endLabel = controller.committed ? "Uncommit [Enter]" : "Commit [Enter]";

    const hudBtnWidth = (lbl: string, minW: number, maxW = 220): number =>
      Math.max(minW, Math.min(maxW, Math.ceil(measureText(this.drawText, lbl, "small").w) + 16));

    const endW = hudBtnWidth(endLabel, 118, 160);
    const resetW = hudBtnWidth("Reset Turn", 76, 108);
    const optW = hudBtnWidth("Options [O]", 76, 108);
    const soundW = hudBtnWidth(soundLabel, 44, 58);
    const resW = hudBtnWidth(resLabel, 112, W >= 1280 ? 172 : 124);
    const govW = hudBtnWidth(govLabel, 102, W >= 1280 ? 148 : 112);
    const diploW = hudBtnWidth(diploLabel, 72, 128);
    const spaceW = hudBtnWidth(spaceLabel, 76, 134);
    const pediaW = 30;
    const empW = hudBtnWidth("Empire [F2]", 80, 110);

    const gap = 5;
    const endX = W - endW - 8;
    const resetX = endX - resetW - gap;
    const optX = resetX - optW - gap;
    const soundX = optX - soundW - gap;
    const resX = soundX - resW - gap;
    const govX = resX - govW - gap;
    const diploX = govX - diploW - gap;
    const spaceX = diploX - spaceW - gap;
    const pediaX = spaceX - pediaW - gap;
    const empX = pediaX - empW - gap;

    const drawTopBtn = (
      id: (typeof this.hudButtons)[number]["id"],
      x: number,
      w: number,
      label: string,
      bg: readonly [number, number, number],
      border: readonly [number, number, number],
      txt: readonly [number, number, number],
    ) => {
      this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
      this.sdl.fillRect(x, 5, w, 28);
      this.sdl.setDrawColor(border[0], border[1], border[2], 255);
      this.sdl.drawRect(x, 5, w, 28);
      this.drawText(label, x + 5, 5, txt[0], txt[1], txt[2], "small", {
        maxWidth: Math.max(8, w - 10),
        align: "center",
        centerHeight: 28,
      });
      this.hudButtons.push({ id, x, y: 5, w, h: 28 });
    };

    const topLeftMaxW = Math.max(80, empX - 20);
    this.drawText(topLeftText, 10, 0, 235, 240, 250, "body", {
      maxWidth: topLeftMaxW,
      centerHeight: TOP_BAR_H,
      shrinkToFit: true,
    });

    drawTopBtn("open_empire", empX, empW, "Empire [F2]", [46, 54, 78], [145, 175, 228], [232, 238, 252]);
    drawTopBtn("open_civilopedia", pediaX, pediaW, "?", [42, 56, 86], [125, 175, 235], [235, 245, 255]);
    drawTopBtn("open_space", spaceX, spaceW, spaceLabel, [36, 62, 68], [115, 200, 215], [220, 245, 255]);
    drawTopBtn(
      "open_diplo",
      diploX,
      diploW,
      diploLabel,
      incomingTreaties > 0 ? [96, 74, 32] : [44, 58, 76],
      incomingTreaties > 0 ? [245, 210, 90] : [130, 175, 215],
      [240, 240, 250],
    );
    drawTopBtn("open_gov", govX, govW, govLabel, [54, 46, 78], [160, 130, 220], [235, 215, 255]);
    drawTopBtn("open_tech", resX, resW, resLabel, [38, 52, 78], [100, 140, 210], [180, 220, 255]);
    drawTopBtn(
      "toggle_sound",
      soundX,
      soundW,
      soundLabel,
      controller.options.soundEnabled ? [34, 58, 70] : [78, 36, 40],
      controller.options.soundEnabled ? [115, 195, 225] : [205, 110, 118],
      controller.options.soundEnabled ? [210, 245, 255] : [255, 215, 218],
    );
    drawTopBtn("options", optX, optW, "Options [O]", [46, 52, 68], [135, 150, 185], [225, 232, 245]);
    drawTopBtn("reset_turn", resetX, resetW, "Reset Turn", [78, 42, 42], [210, 120, 120], [250, 220, 220]);
    drawTopBtn(
      "end_turn",
      endX,
      endW,
      endLabel,
      controller.committed ? [130, 98, 35] : [45, 120, 65],
      controller.committed ? [245, 205, 90] : [120, 220, 150],
      [245, 255, 245],
    );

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
      const selPlan = controller.getUnitPlans().get(selUnit.id);
      const isWorkerUnit = selUnit.type === "settlers" || selUnit.type === "workers" || selUnit.type === "engineers";
      const autoLabel = selPlan?.autoMode
        ? `Stop Auto (${selPlan.autoMode === "worker" ? "AW" : "AE"}) [A]`
        : isWorkerUnit
          ? "Auto-Worker [A]"
          : "Auto-Explore [A]";
      const autoBtnW = Math.max(136, Math.ceil(measureText(this.drawText, autoLabel, "small").w) + 20);
      const autoBtnX = W - autoBtnW - 14;
      const autoBtnY = by + 8;

      this.drawText(
        `${def.name} (#${selUnit.id}) | HP ${selUnit.hp}/${def.hitpoints} | A:${def.attack} D:${def.defense} | Moves: ${movesStr}${selUnit.fortified ? " | Fortified" : ""}${selUnit.workerTask ? ` | Task: ${selUnit.workerTask.kind} (${selUnit.workerTask.turnsRemaining}t)` : ""}`,
        14,
        by + 10,
        245,
        245,
        250,
        "body",
        { maxWidth: Math.max(120, autoBtnX - 24), shrinkToFit: true },
      );
      this.drawText(
        "Orders: [R-Click] Move/Attack  [Tab/W] Next  [B] Found  [F] Fortify  [I] Irrig  [M] Mine  [R] Road  [A] Auto  [Bksp] Cancel order  [Space] Skip  [?] Keys",
        14,
        by + 38,
        175,
        195,
        220,
        "body",
        { maxWidth: Math.max(120, W - 28), shrinkToFit: true },
      );
      this.sdl.setDrawColor(selPlan?.autoMode ? 96 : 38, selPlan?.autoMode ? 62 : 66, selPlan?.autoMode ? 32 : 84, 255);
      this.sdl.fillRect(autoBtnX, autoBtnY, autoBtnW, 26);
      this.sdl.setDrawColor(selPlan?.autoMode ? 245 : 120, selPlan?.autoMode ? 195 : 185, selPlan?.autoMode ? 95 : 225, 255);
      this.sdl.drawRect(autoBtnX, autoBtnY, autoBtnW, 26);
      this.drawText(autoLabel, autoBtnX + 6, autoBtnY, 238, 245, 255, "small", {
        maxWidth: autoBtnW - 12,
        align: "center",
        centerHeight: 26,
      });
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
        "body",
        { maxWidth: Math.max(120, W - 28), shrinkToFit: true },
      );
      const btnX = 14;
      const btnY = by + 36;
      const btnLabel = "Open City UI [C]";
      const btnW = Math.max(150, Math.ceil(measureText(this.drawText, btnLabel, "body").w) + 28);
      this.sdl.setDrawColor(48, 66, 98, 255);
      this.sdl.fillRect(btnX, btnY, btnW, 28);
      this.sdl.setDrawColor(130, 170, 230, 255);
      this.sdl.drawRect(btnX, btnY, btnW, 28);
      this.drawText(btnLabel, btnX + 6, btnY, 235, 245, 255, "body", {
        maxWidth: btnW - 12,
        align: "center",
        centerHeight: 28,
        shrinkToFit: true,
      });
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
        "body",
        { maxWidth: Math.max(120, W - 28), shrinkToFit: true },
      );
      this.drawText(
        "Controls: Left-Click Select Unit/City | WASD/Arrows/Drag Pan | Wheel Zoom | [Tab] Next Unit | [Enter] End Turn",
        14,
        by + 40,
        165,
        180,
        200,
        "body",
        { maxWidth: Math.max(120, W - 28), shrinkToFit: true },
      );
    }

    this.drawText(controller.statusMessage, 14, by + 70, 255, 215, 130, "body", {
      maxWidth: Math.max(120, W - 28),
      shrinkToFit: true,
    });
  }

  private renderGameOverBanner(view: PlayerView, viewportW: number, viewportH: number): void {
    const sdl = this.sdl;
    const w = Math.min(480, viewportW - 32);
    const h = 230;
    const x = Math.floor((viewportW - w) / 2);
    const y = Math.floor((viewportH - h) / 2);

    sdl.setDrawColor(14, 18, 30, 236);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(235, 200, 105, 255);
    sdl.drawRect(x, y, w, h);

    const vTitle = view.victoryType ? `${view.victoryType.replace("_", " ").toUpperCase()} VICTORY` : "GAME OVER";
    this.drawText(vTitle, x + 20, y + 18, 255, 225, 120, "heading", { maxWidth: w - 40, shrinkToFit: true });

    const winnerNames = view.winnerIds
      .map((id) => view.players.find((p) => p.id === id)?.name ?? `Player ${id}`)
      .join(" & ");
    this.drawText(`Winner: ${winnerNames || "None"}`, x + 20, y + 50, 240, 245, 255, "body", {
      maxWidth: w - 40,
      shrinkToFit: true,
    });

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
        "body",
        { maxWidth: w - 48, shrinkToFit: true },
      );
      sy += 22;
    }

    this.drawText("Press [H] for full Victory & Space Race summary", x + 20, y + h - 28, 165, 185, 215, "small", {
      maxWidth: w - 40,
    });
  }

  destroy(): void {
    for (const entry of this.textCache.values()) {
      this.sdl.destroyTexture(entry.tex);
    }
    this.textCache.clear();
  }
}
