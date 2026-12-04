import type { Pointer } from "bun:ffi";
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
  type HexCoord,
  hexToIndex,
  isInsideHexWorld,
  isLandClass,
  NATIONS,
  SINGLE_MOVE,
  TECHS,
  TERRAINS,
  UNIT_TYPES,
  wrapCoord,
} from "@metis/shared";
import {
  type HexemplioAtlas,
  RESOURCE_TAG,
  TERRAIN_LAYER0_TAG,
  TERRAIN_LAYER1_TAG,
  TERRAIN_LAYER2_PREFIX,
  UNIT_TAG,
} from "./atlas";
import { CityModalRenderer } from "./city-modal";
import { CivilopediaModalRenderer, type CivilopediaState } from "./civilopedia-modal";
import {
  type ActiveModal,
  type ClientController,
  type ClientOptions,
  type HoverOddsPreview,
  type MapEventMarker,
  type ProjectedPathMovement,
  projectPathMovement,
} from "./client-state";
import { DiploModalRenderer } from "./diplo-modal";
import { EmpireModalRenderer } from "./empire-modal";
import { EventFeedRenderer, EventLogModalRenderer } from "./event-feed";
import { GovModalRenderer } from "./gov-modal";
import { getTileBorderEdges } from "./hex-ownership";
import { drawHexOutline, strokeHexEdge } from "./hex-polygon";
import {
  type Camera,
  getHexWrapPixelShifts,
  HEX_COL_STEP,
  HEX_ROW_STEP,
  HEX_TILE_H,
  HEX_TILE_W,
  hexToWorldCenter,
  hexToWorldTopLeft,
  unwrapSegmentEnd,
} from "./hex-projection";
import { KeybindsModalRenderer } from "./keybinds-modal";
import { type LobbyController, LobbyRenderer } from "./lobby-screen";
import { MinimapRenderer } from "./minimap";
import { createModalHosts, type InputUiContext, type ModalHost } from "./modal-host";
import type { UnitMovementTrail } from "./movement-trails";
import { OptionsModalRenderer } from "./options-modal";
import { playerColor } from "./player-color";
import { REPLAY_BOTTOM_BAR_H, ReplayHudRenderer, type ReplayViewerController } from "./replay-viewer";
import type { FontVariant, Sdl3Context } from "./sdl3";
import { computeSettlerSitePreview, type SettlerSitePreview } from "./settler-preview";
import { SpaceModalRenderer } from "./space-modal";
import { SpectatorInspectorRenderer } from "./spectator-inspector";
import { SpyModalRenderer } from "./spy-modal";
import { StackPanelRenderer } from "./stack-panel";
import { TechModalRenderer } from "./tech-modal";
import {
  TOURNAMENT_BOTTOM_BAR_H,
  TOURNAMENT_TOP_BAR_H,
  type TournamentController,
  TournamentHudRenderer,
} from "./tournament-mode";
import { TournamentStandingsRenderer } from "./tournament-standings";
import type { TurnResolutionAnimator } from "./turn-animation";
import {
  clearFitTextCache,
  type DrawTextFn,
  type DrawTextOptions,
  drawPillBadge,
  drawTooltipBox,
  drawVeteranChevrons,
  fitTextToWidth,
  getVeteranChevronStyle,
  measureText,
  UI_THEME,
} from "./ui-theme";
import { WaitingRoomRenderer } from "./waiting-room";
import { type WorldGenController, WorldGenRenderer } from "./worldgen-screen";

export const TOP_BAR_H = 38;
export const BOTTOM_BAR_H = 96;

export interface HudButtonRect {
  readonly id:
    | "end_turn"
    | "reset_turn"
    | "undo_order"
    | "redo_order"
    | "cycle_idle_unit"
    | "open_unassigned_city"
    | "open_tech"
    | "open_gov"
    | "open_diplo"
    | "open_space"
    | "open_empire"
    | "open_civilopedia"
    | "open_city"
    | "toggle_auto"
    | "toggle_sound"
    | "options"
    | "reconnect_now"
    | "return_main_menu"
    | "spectator_next_pov"
    | "spectator_toggle_fog";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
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
    case "pillage":
      return "PLG";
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

const MAX_TEXT_CACHE = 1024;
const FLOATS_PER_VERTEX = 8; // SDL_Vertex: x, y, r, g, b, a, u, v

/**
 * Narrow read-only context required by `ClientRenderer.renderMap()`.
 * Allows Replay and Tournament modes to render maps without mocking `ClientController`.
 */
export interface MapRenderContext {
  readonly options: Pick<
    ClientOptions,
    "showTileBorders" | "showNationalBorders" | "transparentPlanningArrows" | "showMovementTrails"
  >;
  readonly selectedUnitId: number | null;
  readonly selectedCityId: number | null;
  readonly hasOpenModal: boolean;
  readonly recentMapMarkers: readonly MapEventMarker[];
  readonly recentMovementTrails: readonly UnitMovementTrail[];
  readonly hoveredHex: HexCoord | null;
  readonly hoverPath: readonly HexCoord[];
  readonly hoverOdds: HoverOddsPreview | null;
  readonly draftRevision?: number;
  readonly turnAnimator?: TurnResolutionAnimator;
  getUnitPlans(): ReadonlyMap<number, EffectiveUnitPlan>;
  getSelectedUnit(): UnitView | null;
}

interface ViewRenderCache {
  readonly cityByIdx: Map<number, CityView>;
  readonly unitsByIdx: Map<number, UnitView[]>;
  readonly connectionMasks: Map<string, HexConnectionMask>;
  readonly borderEdges: Map<number, readonly number[]>;
}

/**
 * Growable vertex batch for solid-color 2D geometry rendered in a single `SDL_RenderGeometry` call.
 */
class GeometryBatch {
  private buf = new Float32Array(2048 * FLOATS_PER_VERTEX);
  private vertexCount = 0;

  clear(): void {
    this.vertexCount = 0;
  }

  private ensureCapacity(extraVertices: number): void {
    const needed = (this.vertexCount + extraVertices) * FLOATS_PER_VERTEX;
    if (needed <= this.buf.length) return;
    let nextLen = this.buf.length;
    while (nextLen < needed) nextLen *= 2;
    const grown = new Float32Array(nextLen);
    grown.set(this.buf);
    this.buf = grown;
  }

  private pushVertex(x: number, y: number, r: number, g: number, b: number, a: number): void {
    const o = this.vertexCount * FLOATS_PER_VERTEX;
    this.buf[o] = x;
    this.buf[o + 1] = y;
    this.buf[o + 2] = r;
    this.buf[o + 3] = g;
    this.buf[o + 4] = b;
    this.buf[o + 5] = a;
    this.buf[o + 6] = 0;
    this.buf[o + 7] = 0;
    this.vertexCount++;
  }

  pushTriangle(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    rgba: readonly [number, number, number, number],
  ): void {
    this.ensureCapacity(3);
    const r = rgba[0] / 255;
    const g = rgba[1] / 255;
    const b = rgba[2] / 255;
    const a = rgba[3] / 255;
    this.pushVertex(x1, y1, r, g, b, a);
    this.pushVertex(x2, y2, r, g, b, a);
    this.pushVertex(x3, y3, r, g, b, a);
  }

  pushQuad(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    x4: number,
    y4: number,
    rgba: readonly [number, number, number, number],
  ): void {
    this.ensureCapacity(6);
    const r = rgba[0] / 255;
    const g = rgba[1] / 255;
    const b = rgba[2] / 255;
    const a = rgba[3] / 255;
    this.pushVertex(x1, y1, r, g, b, a);
    this.pushVertex(x2, y2, r, g, b, a);
    this.pushVertex(x3, y3, r, g, b, a);
    this.pushVertex(x1, y1, r, g, b, a);
    this.pushVertex(x3, y3, r, g, b, a);
    this.pushVertex(x4, y4, r, g, b, a);
  }

  pushRect(x: number, y: number, w: number, h: number, rgba: readonly [number, number, number, number]): void {
    this.pushQuad(x, y, x + w, y, x + w, y + h, x, y + h, rgba);
  }

  flush(sdl: Sdl3Context): void {
    if (this.vertexCount === 0) return;
    sdl.renderGeometry(this.buf, this.vertexCount);
    this.vertexCount = 0;
  }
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
    [col, row - 1], // 0: N  -> nw
    [col + 1, row - 1 + odd], // 1: NE -> n
    [col + 1, row + odd], // 2: SE -> e
    [col, row + 1], // 3: S  -> se
    [col - 1, row + odd], // 4: SW -> s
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
  private readonly viewCaches = new WeakMap<PlayerView, ViewRenderCache>();
  private readonly geoBatch = new GeometryBatch();
  private pathProjView: PlayerView | null = null;
  private pathProjDraftRev = -1;
  private readonly pathProjCache = new Map<string, ProjectedPathMovement>();
  private settlerCache: {
    readonly view: PlayerView;
    readonly col: number;
    readonly row: number;
    readonly preview: SettlerSitePreview;
  } | null = null;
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
  readonly eventLogModal: EventLogModalRenderer;
  readonly stackPanel: StackPanelRenderer;
  readonly lobbyRenderer: LobbyRenderer;
  readonly waitingRoomRenderer: WaitingRoomRenderer;
  readonly worldGenRenderer: WorldGenRenderer;
  readonly replayHud: ReplayHudRenderer;
  readonly tournamentHud: TournamentHudRenderer;
  readonly spectatorInspector: SpectatorInspectorRenderer;
  readonly tournamentStandings: TournamentStandingsRenderer;
  readonly modalHosts: ReadonlyMap<ActiveModal["kind"], ModalHost>;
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
    this.eventLogModal = new EventLogModalRenderer(sdl);
    this.stackPanel = new StackPanelRenderer(sdl);
    this.lobbyRenderer = new LobbyRenderer(sdl);
    this.waitingRoomRenderer = new WaitingRoomRenderer(sdl);
    this.worldGenRenderer = new WorldGenRenderer(sdl, atlas);
    this.replayHud = new ReplayHudRenderer(sdl);
    this.tournamentHud = new TournamentHudRenderer(sdl);
    this.spectatorInspector = new SpectatorInspectorRenderer(sdl, atlas);
    this.tournamentStandings = new TournamentStandingsRenderer(sdl);
    this.modalHosts = createModalHosts({
      cityModal: this.cityModal,
      techModal: this.techModal,
      optionsModal: this.optionsModal,
      govModal: this.govModal,
      diploModal: this.diploModal,
      spyModal: this.spyModal,
      spaceModal: this.spaceModal,
      empireModal: this.empireModal,
      keybindsModal: this.keybindsModal,
      eventLogModal: this.eventLogModal,
    });
  }

  getInputUiContext(): InputUiContext {
    return {
      hudButtons: this.hudButtons,
      minimap: this.minimap,
      eventFeed: this.eventFeed,
      stackPanel: this.stackPanel,
      civilopediaModal: this.civilopediaModal,
      modalHosts: this.modalHosts,
      pixelDensity: this.sdl.getPixelDensity(),
      getClipboardText: () => this.sdl.getClipboardText(),
    };
  }

  getTextCacheSize(): number {
    return this.textCache.size;
  }

  clearTextCache(): void {
    for (const old of this.textCache.values()) {
      this.sdl.destroyTexture(old.tex);
    }
    this.textCache.clear();
    clearFitTextCache(this.drawText);
  }

  private getViewCache(view: PlayerView): ViewRenderCache {
    let cache = this.viewCaches.get(view);
    if (!cache) {
      const cityByIdx = new Map<number, CityView>();
      for (const c of view.cities) {
        cityByIdx.set(hexToIndex(c, view.topology), c);
      }
      const unitsByIdx = new Map<number, UnitView[]>();
      for (const u of view.units) {
        const idx = hexToIndex(u, view.topology);
        const arr = unitsByIdx.get(idx);
        if (arr) arr.push(u);
        else unitsByIdx.set(idx, [u]);
      }
      cache = {
        cityByIdx,
        unitsByIdx,
        connectionMasks: new Map(),
        borderEdges: new Map(),
      };
      this.viewCaches.set(view, cache);
    }
    return cache;
  }

  private getCachedConnectionMask(
    view: PlayerView,
    cache: ViewRenderCache,
    tile: TileView,
    kind: string,
    matches: (neighbor: TileView) => boolean,
  ): HexConnectionMask {
    const key = `${kind}:${tile.row * view.topology.width + tile.col}`;
    let mask = cache.connectionMasks.get(key);
    if (!mask) {
      mask = computeHexConnectionMask(view, tile, matches);
      cache.connectionMasks.set(key, mask);
    }
    return mask;
  }

  private getCachedBorderEdges(view: PlayerView, cache: ViewRenderCache, tile: TileView): readonly number[] {
    const idx = tile.row * view.topology.width + tile.col;
    let edges = cache.borderEdges.get(idx);
    if (!edges) {
      edges = getTileBorderEdges(tile, view);
      cache.borderEdges.set(idx, edges);
    }
    return edges;
  }

  private getCachedPathProjection(
    view: PlayerView,
    draftRevision: number,
    unit: UnitView,
    path: readonly HexCoord[],
  ): ProjectedPathMovement {
    if (this.pathProjView !== view || this.pathProjDraftRev !== draftRevision) {
      this.pathProjView = view;
      this.pathProjDraftRev = draftRevision;
      this.pathProjCache.clear();
    }
    const key = `${unit.id}:${unit.col},${unit.row}:${unit.movesLeft}:${path.length}:${path[path.length - 1]?.col},${path[path.length - 1]?.row}`;
    let proj = this.pathProjCache.get(key);
    if (!proj) {
      proj = projectPathMovement(view, unit, path);
      this.pathProjCache.set(key, proj);
    }
    return proj;
  }

  private getCachedSettlerPreview(view: PlayerView, center: HexCoord): SettlerSitePreview {
    if (
      this.settlerCache &&
      this.settlerCache.view === view &&
      this.settlerCache.col === center.col &&
      this.settlerCache.row === center.row
    ) {
      return this.settlerCache.preview;
    }
    const preview = computeSettlerSitePreview(view, center);
    this.settlerCache = { view, col: center.col, row: center.row, preview };
    return preview;
  }

  renderLobby(
    lobby: LobbyController,
    viewportW: number,
    viewportH: number,
    civilopedia?: CivilopediaState,
    uiScale = 1.0,
  ): void {
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const effectiveScale = scale * this.sdl.getPixelDensity();
    const uiW = Math.floor(viewportW / effectiveScale);
    const uiH = Math.floor(viewportH / effectiveScale);
    this.sdl.setRenderScale(effectiveScale);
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

  renderWaitingRoom(
    controller: ClientController,
    serverUrl: string,
    viewportW: number,
    viewportH: number,
    uiScale = 1.0,
  ): void {
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const effectiveScale = scale * this.sdl.getPixelDensity();
    const uiW = Math.floor(viewportW / effectiveScale);
    const uiH = Math.floor(viewportH / effectiveScale);
    this.sdl.setRenderScale(effectiveScale);
    this.waitingRoomRenderer.render(controller, serverUrl, uiW, uiH, this.drawText, true);
    this.sdl.setRenderScale(1.0);
  }

  renderWorldGen(worldgen: WorldGenController, viewportW: number, viewportH: number, uiScale = 1.0): void {
    const scale = Math.max(0.75, Math.min(2.0, uiScale));
    const effectiveScale = scale * this.sdl.getPixelDensity();
    const uiW = Math.floor(viewportW / effectiveScale);
    const uiH = Math.floor(viewportH / effectiveScale);
    this.sdl.setRenderScale(effectiveScale);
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
    const effectiveScale = scale * sdl.getPixelDensity();
    const mapCtx: MapRenderContext = {
      options: {
        showTileBorders: false,
        showNationalBorders: true,
        transparentPlanningArrows: false,
        showMovementTrails: true,
      },
      selectedUnitId: null,
      selectedCityId: null,
      hasOpenModal: false,
      recentMapMarkers: [],
      recentMovementTrails: [],
      hoveredHex: null,
      hoverPath: [],
      hoverOdds: null,
      getUnitPlans: () => new Map(),
      getSelectedUnit: () => null,
    };

    this.renderMap(view, mapCtx, camera);

    const uiW = Math.floor(camera.viewportW / effectiveScale);
    const uiH = Math.floor(camera.viewportH / effectiveScale);
    sdl.setRenderScale(effectiveScale);
    this.minimap.render(view, camera, REPLAY_BOTTOM_BAR_H, this.drawText, uiW, uiH);
    this.replayHud.render(replay, uiW, uiH, this.drawText);
    if (replay.inspector.open) {
      this.spectatorInspector.render(view, replay.inspector, uiW, uiH, this.drawText, undefined, {
        playing: replay.playing,
        speedLabel: `${replay.speedMultiplier}x`,
        povLabel: replay.pov === "observer" ? "Omniscient" : `P${replay.pov}`,
        canStepBack: true,
      });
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
    const effectiveScale = scale * sdl.getPixelDensity();
    const mapCtx: MapRenderContext = {
      options: {
        showTileBorders: false,
        showNationalBorders: true,
        transparentPlanningArrows: false,
        showMovementTrails: true,
      },
      selectedUnitId: null,
      selectedCityId: null,
      hasOpenModal: false,
      recentMapMarkers: [],
      recentMovementTrails: tournament.getRecentMovementTrails(view),
      hoveredHex: null,
      hoverPath: [],
      hoverOdds: null,
      getUnitPlans: () => new Map(),
      getSelectedUnit: () => null,
    };

    this.renderMap(view, mapCtx, camera);

    const uiW = Math.floor(camera.viewportW / effectiveScale);
    const uiH = Math.floor(camera.viewportH / effectiveScale);
    sdl.setRenderScale(effectiveScale);
    this.minimap.render(view, camera, TOURNAMENT_BOTTOM_BAR_H, this.drawText, uiW, uiH);
    this.tournamentHud.render(tournament, uiW, uiH, this.drawText);
    this.tournamentStandings.render(
      view,
      tournament.standingsExpanded,
      tournament.standingsScroll,
      tournament.pov,
      TOURNAMENT_TOP_BAR_H,
      TOURNAMENT_BOTTOM_BAR_H,
      uiH,
      this.drawText,
      tournament.deltaTracker,
    );
    this.eventFeed.render(
      tournament.getFilteredEventLog(),
      tournament.eventFeedExpanded,
      tournament.eventFeedScroll,
      uiW,
      TOURNAMENT_TOP_BAR_H,
      this.drawText,
      "Important Events",
      tournament.eventLog.length,
    );
    if (tournament.inspector.open) {
      this.spectatorInspector.render(
        view,
        tournament.inspector,
        uiW,
        uiH,
        this.drawText,
        tournament.deltaTracker,
        {
          playing: tournament.playing,
          speedLabel: tournament.getSpeedLabel(),
          povLabel: tournament.pov === "observer" ? "Omniscient" : `Civ ${tournament.pov}`,
        },
        tournament.getAllDecisionTraces(),
      );
    }
    if (tournament.eventLogModalOpen) {
      this.eventLogModal.render(
        tournament.eventLog,
        tournament.eventFilters,
        tournament.eventLogModalScroll,
        uiW,
        uiH,
        this.drawText,
        "Tournament Events & Filters",
      );
    }
    sdl.setRenderScale(1.0);
    sdl.present();
  }

  /**
   * True LRU white-glyph text texture cache.
   * Glyphs are rasterized once in white `(255,255,255)` and tinted via `SDL_SetTextureColorMod`,
   * eliminating color-duplicate textures and full-clear cache cliffs.
   */
  private getTextEntry(text: string, variant: FontVariant = "body"): CachedText | null {
    if (!text) return null;
    const key = `${variant}\0${text}`;
    let entry = this.textCache.get(key);
    if (entry) {
      // Promote to MRU
      this.textCache.delete(key);
      this.textCache.set(key, entry);
      return entry;
    }
    if (this.textCache.size >= MAX_TEXT_CACHE) {
      const oldestKey = this.textCache.keys().next().value;
      if (oldestKey !== undefined) {
        const oldest = this.textCache.get(oldestKey);
        if (oldest) this.sdl.destroyTexture(oldest.tex);
        this.textCache.delete(oldestKey);
      }
    }
    const created = this.sdl.createTextTexture(text, 255, 255, 255, 255, variant);
    if (!created) return null;
    entry = created;
    this.textCache.set(key, entry);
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

      const entry = this.getTextEntry(finalText, activeVariant);
      if (!entry) return;

      let drawX = x;
      if (maxWidth !== undefined) {
        if (opts?.align === "center") {
          drawX = Math.floor(x + Math.max(0, (maxWidth - entry.w) / 2));
        } else if (opts?.align === "right") {
          drawX = Math.floor(x + Math.max(0, maxWidth - entry.w));
        }
      }

      const drawY = opts?.centerHeight !== undefined ? Math.floor(y + (opts.centerHeight - entry.h) / 2) : y;

      this.sdl.setTextureColorMod(entry.tex, r, g, b);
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
    const effectiveScale = uiScale * sdl.getPixelDensity();
    const uiW = Math.floor(camera.viewportW / effectiveScale);
    const uiH = Math.floor(camera.viewportH / effectiveScale);

    const view = controller.getPreviewView();
    if (!view) {
      sdl.setRenderScale(effectiveScale);
      this.drawText(controller.statusMessage, 24, 24);
      sdl.setRenderScale(1.0);
      sdl.present();
      return;
    }

    const mapCtx: MapRenderContext = {
      options: controller.options,
      selectedUnitId: controller.selectedUnitId,
      selectedCityId: controller.selectedCityId,
      hasOpenModal: controller.hasBlockingModal(),
      recentMapMarkers: controller.recentMapMarkers,
      recentMovementTrails: controller.recentMovementTrails,
      hoveredHex: controller.hoveredHex,
      hoverPath: controller.hoverPath,
      hoverOdds: controller.hoverOdds,
      draftRevision: controller.draftRevision,
      turnAnimator: controller.turnAnimator,
      getUnitPlans: () => controller.getUnitPlans(),
      getSelectedUnit: () => controller.getSelectedUnit(),
    };

    // Passes 1-4: Map rendering at native 1.0 physical scale (independent scroll zoom)
    this.renderMap(view, mapCtx, camera);

    // UI Pass: HUD, overlays, and modals scaled cleanly by uiScale * pixelDensity
    sdl.setRenderScale(effectiveScale);
    this.renderHud(view, controller, uiW, uiH);

    if (controller.options.showMinimap) {
      this.minimap.render(view, camera, BOTTOM_BAR_H, this.drawText, uiW, uiH);
    } else {
      this.minimap.lastRect = null;
    }
    this.eventFeed.render(
      controller.getFilteredEventLog(),
      controller.eventFeedExpanded,
      controller.eventFeedScroll,
      uiW,
      TOP_BAR_H,
      this.drawText,
      "Turn Events",
      controller.eventLog.length,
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
    this.renderBottomLeftPills(controller, uiH - BOTTOM_BAR_H);

    if (controller.activeModal) {
      const host = this.modalHosts.get(controller.activeModal.kind);
      host?.render(controller.activeModal, view, controller, uiW, uiH, this.drawText);
    } else if (view.gameOver) {
      this.renderGameOverBanner(view, uiW, uiH);
    }

    // Civilopedia stacks cleanly on top of any active modal
    if (controller.civilopedia.open) {
      const selfNationId = view.players.find((p) => p.id === view.self.id)?.nationId ?? null;
      this.civilopediaModal.render(controller.civilopedia, uiW, uiH, this.drawText, selfNationId);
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

    // 1. Dark outer casing quad
    const halfOuter = (thickness + 2) * 0.5;
    this.geoBatch.pushQuad(
      x1 - px * halfOuter,
      y1 - py * halfOuter,
      sx2 - px * halfOuter,
      sy2 - py * halfOuter,
      sx2 + px * halfOuter,
      sy2 + py * halfOuter,
      x1 + px * halfOuter,
      y1 + py * halfOuter,
      outline,
    );

    // 2. Bright inner shaft quad
    const halfInner = thickness * 0.5;
    this.geoBatch.pushQuad(
      x1 - px * halfInner,
      y1 - py * halfInner,
      sx2 - px * halfInner,
      sy2 - py * halfInner,
      sx2 + px * halfInner,
      sy2 + py * halfInner,
      x1 + px * halfInner,
      y1 + py * halfInner,
      color,
    );

    // 3. Crisp layered triangle arrowhead at endpoint
    if (withArrowhead && headLen >= 4) {
      const headHalfW = headLen * 0.62;
      const outBaseX = x2 - ux * (headLen + 1.5);
      const outBaseY = y2 - uy * (headLen + 1.5);
      const outW = headHalfW + 1.5;
      this.geoBatch.pushTriangle(
        x2 + ux * 1.2,
        y2 + uy * 1.2,
        outBaseX - px * outW,
        outBaseY - py * outW,
        outBaseX + px * outW,
        outBaseY + py * outW,
        outline,
      );

      const baseX = x2 - ux * headLen;
      const baseY = y2 - uy * headLen;
      this.geoBatch.pushTriangle(
        x2,
        y2,
        baseX - px * headHalfW,
        baseY - py * headHalfW,
        baseX + px * headHalfW,
        baseY + py * headHalfW,
        color,
      );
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

    // 1. Dashed trail shaft along the segment (batched quads)
    const dashLen = 6;
    const gapLen = 5;
    const step = dashLen + gapLen;
    for (let d = 2; d < len - 4; d += step) {
      const dEnd = Math.min(len - 3, d + dashLen);
      const ax = x1 + ux * d;
      const ay = y1 + uy * d;
      const bx = x1 + ux * dEnd;
      const by = y1 + uy * dEnd;

      this.geoBatch.pushQuad(
        ax - px * 1.6,
        ay - py * 1.6,
        bx - px * 1.6,
        by - py * 1.6,
        bx + px * 1.6,
        by + py * 1.6,
        ax + px * 1.6,
        ay + py * 1.6,
        outline,
      );
      this.geoBatch.pushQuad(
        ax - px * 0.8,
        ay - py * 0.8,
        bx - px * 0.8,
        by - py * 0.8,
        bx + px * 0.8,
        by + py * 0.8,
        ax + px * 0.8,
        ay + py * 0.8,
        color,
      );
    }

    // 2. Directional chevron pointing toward (x2, y2) at 62% along the segment
    const tipDist = len * 0.62;
    const tipX = x1 + ux * tipDist;
    const tipY = y1 + uy * tipDist;
    const armBack = Math.min(7.5, len * 0.22);
    const armSpread = armBack * 0.78;
    const leftX = tipX - ux * armBack + px * armSpread;
    const leftY = tipY - uy * armBack + py * armSpread;
    const rightX = tipX - ux * armBack - px * armSpread;
    const rightY = tipY - uy * armBack - py * armSpread;

    const pushStroke = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      halfW: number,
      rgba: readonly [number, number, number, number],
    ) => {
      const sdx = bx - ax;
      const sdy = by - ay;
      const slen = Math.hypot(sdx, sdy);
      if (slen < 0.5) return;
      const nx = (-sdy / slen) * halfW;
      const ny = (sdx / slen) * halfW;
      this.geoBatch.pushQuad(ax - nx, ay - ny, bx - nx, by - ny, bx + nx, by + ny, ax + nx, ay + ny, rgba);
    };

    pushStroke(leftX, leftY, tipX, tipY, 1.5, outline);
    pushStroke(rightX, rightY, tipX, tipY, 1.5, outline);
    pushStroke(leftX, leftY, tipX, tipY, 0.75, color);
    pushStroke(rightX, rightY, tipX, tipY, 0.75, color);
  }

  renderMap(view: PlayerView, controller: MapRenderContext, camera: Camera): void {
    const { topology } = view;
    const z = camera.zoom;
    const tileW = Math.ceil(HEX_TILE_W * z);
    const tileH = Math.ceil(HEX_TILE_H * z);
    const viewCache = this.getViewCache(view);
    const { cityByIdx, unitsByIdx } = viewCache;

    const tileWrapOffsets: readonly { readonly x: number; readonly y: number }[] = topology.hexWrap
      ? [{ x: 0, y: 0 }, ...getHexWrapPixelShifts(topology.hexRadius)]
      : [{ x: 0, y: 0 }];

    // Cull directly to camera bounds per wrap shift in north-to-south painter's order
    const visibleDraws: Array<{
      readonly tile: TileView;
      readonly idx: number;
      readonly sx: number;
      readonly sy: number;
      readonly city: CityView | undefined;
      readonly unitsHere: UnitView[] | undefined;
    }> = [];

    const viewWorldW = camera.viewportW / z;
    const viewWorldTop = camera.y + TOP_BAR_H / z;
    const viewWorldBottom = camera.y + (camera.viewportH - BOTTOM_BAR_H) / z;

    for (const shift of tileWrapOffsets) {
      const localLeft = camera.x - shift.x;
      const localRight = localLeft + viewWorldW;
      const localTop = viewWorldTop - shift.y;
      const localBottom = viewWorldBottom - shift.y;

      const minRow = Math.max(0, Math.floor((localTop - HEX_TILE_H) / HEX_ROW_STEP));
      const maxRow = Math.min(topology.height - 1, Math.ceil((localBottom + HEX_TILE_H) / HEX_ROW_STEP));
      const minCol = Math.max(0, Math.floor((localLeft - HEX_TILE_W) / HEX_COL_STEP));
      const maxCol = Math.min(topology.width - 1, Math.ceil((localRight + HEX_TILE_W) / HEX_COL_STEP));
      if (minRow > maxRow || minCol > maxCol) continue;

      for (let row = minRow; row <= maxRow; row++) {
        for (let parity = 0; parity <= 1; parity++) {
          const startCol = (minCol & 1) === parity ? minCol : minCol + 1;
          for (let col = startCol; col <= maxCol; col += 2) {
            if (topology.hexRadius && !isInsideHexWorld({ col, row }, topology)) continue;
            const idx = row * topology.width + col;
            const tile = view.tiles[idx]!;
            if (tile.visibility === "unknown") continue;

            const tl = hexToWorldTopLeft({ col, row });
            const sx = Math.floor((tl.x + shift.x - camera.x) * z);
            const sy = Math.floor((tl.y + shift.y - camera.y) * z);
            if (
              sx + tileW < 0 ||
              sx > camera.viewportW ||
              sy + tileH < TOP_BAR_H ||
              sy > camera.viewportH - BOTTOM_BAR_H
            ) {
              continue;
            }
            visibleDraws.push({
              tile,
              idx,
              sx,
              sy,
              city: cityByIdx.get(idx),
              unitsHere: unitsByIdx.get(idx),
            });
          }
        }
      }
    }

    // Pass 1: Terrain tiles & optional hex tile borders
    for (const d of visibleDraws) {
      this.drawTile(view, viewCache, d.tile, d.sx, d.sy, tileW, tileH);
      if (controller.options.showTileBorders) {
        drawHexOutline(this.sdl, d.sx, d.sy, z, 220, 230, 245, 70);
      }
    }

    // Pass 1b: Crisp nation-colored national borders along outer polygon edges
    if (controller.options.showNationalBorders) {
      for (const d of visibleDraws) {
        const ownerId = d.tile.ownerId;
        if (ownerId == null) continue;
        const [r, g, b] = playerColor(ownerId, view);
        const alpha = d.tile.visibility === "fogged" ? 150 : 235;
        this.sdl.setDrawColor(r, g, b, alpha);
        for (const e of this.getCachedBorderEdges(view, viewCache, d.tile)) {
          // Draw 2px crisp border line (slightly inset toward tile center on second pass)
          strokeHexEdge(this.sdl, d.sx, d.sy, z, e);
          strokeHexEdge(this.sdl, d.sx, d.sy, z, e, 0.05);
        }
      }
    }

    const getAnimScreenDelta = (unit: UnitView): { readonly dx: number; readonly dy: number } => {
      const animPos = controller.turnAnimator?.getAnimatedUnitWorldPos(unit.id);
      if (!animPos) return { dx: 0, dy: 0 };
      const finalW = hexToWorldTopLeft(unit);
      const unwrapped = unwrapSegmentEnd(finalW, { x: animPos.wx, y: animPos.wy }, topology);
      return {
        dx: Math.round((unwrapped.x - finalW.x) * z),
        dy: Math.round((unwrapped.y - finalW.y) * z),
      };
    };

    // Pass 2: City & Unit sprites (above all terrain and borders)
    for (const d of visibleDraws) {
      if (d.city) {
        this.drawCitySprite(d.city, d.sx, d.sy, tileW, tileH);
      }
      if (d.unitsHere && d.unitsHere.length > 0) {
        const topUnit = d.unitsHere.find((u) => u.id === controller.selectedUnitId) ?? d.unitsHere[0]!;
        const delta = getAnimScreenDelta(topUnit);
        this.drawUnitSprite(
          view,
          topUnit,
          d.sx + delta.dx,
          d.sy + delta.dy,
          tileW,
          tileH,
          topUnit.id === controller.selectedUnitId,
        );
      }
    }

    // Pass 3: Previous-turn trailing movement icons + queued WeGo planning paths/actions + hover path
    this.geoBatch.clear();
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
              this.geoBatch.pushRect(x1 - 3, y1 - 3, 6, 6, trailOutline);
              this.geoBatch.pushRect(x1 - 2, y1 - 2, 4, 4, trailColor);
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

    // Collect arrow geometry first so all trails + arrows flush in a single SDL_RenderGeometry call
    const plannedDecorations: Array<{
      readonly unit: UnitView;
      readonly plan: EffectiveUnitPlan;
      readonly destCoord: HexCoord;
      readonly isSelected: boolean;
      readonly rgb: readonly [number, number, number];
      readonly arrowAlpha: number;
    }> = [];

    for (const [unitId, plan] of unitPlans.entries()) {
      const unit = unitById.get(unitId);
      if (!unit) continue;
      const isSelected = unitId === controller.selectedUnitId;
      const isCombatAction =
        plan.action?.kind === "attack" || plan.action?.kind === "bombard" || plan.action?.kind === "detonate_nuke";

      const rgb: readonly [number, number, number] = isCombatAction
        ? [248, 92, 96]
        : isSelected
          ? [92, 240, 255]
          : plan.isStanding
            ? [152, 218, 138]
            : [122, 206, 242];
      const [pr, pg, pb] = rgb;

      const arrowAlpha = transparentArrows ? (isSelected ? 140 : 76) : isSelected ? 240 : plan.isStanding ? 198 : 218;
      const outlineAlpha = Math.round(arrowAlpha * 0.85);
      const shaftThickness = isSelected ? 5 : 4;
      const fillRgba: readonly [number, number, number, number] = [pr, pg, pb, arrowAlpha];
      const outlineRgba: readonly [number, number, number, number] = [10, 14, 22, outlineAlpha];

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
          this.drawThickArrowSegment(x1, y1, x2, y2, shaftThickness, fillRgba, outlineRgba, isLastStep);
          if (!isLastStep) {
            this.geoBatch.pushRect(x2 - 5, y2 - 5, 10, 10, outlineRgba);
            this.geoBatch.pushRect(x2 - 3, y2 - 3, 6, 6, fillRgba);
          }
        }
        prevCoord = step;
      }

      plannedDecorations.push({ unit, plan, destCoord: prevCoord, isSelected, rgb, arrowAlpha });
    }

    // Flush all batched movement trails and planning arrows in one GPU call
    this.geoBatch.flush(this.sdl);

    const draftRev = controller.draftRevision ?? 0;
    for (const dec of plannedDecorations) {
      const { unit, plan, destCoord, isSelected, rgb, arrowAlpha } = dec;
      const [pr, pg, pb] = rgb;

      // Draw translucent ghost unit sprite at planned destination hex
      if (plan.path.length > 0) {
        const ghostAlpha = transparentArrows ? (isSelected ? 95 : 64) : isSelected ? 160 : 125;
        const destTl = hexToWorldTopLeft(destCoord);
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
            : destCoord;

      const actionTag = plan.action ? formatOrderActionShort(plan.action) : "";

      let moveTag = "";
      if (plan.path.length > 0) {
        const proj = this.getCachedPathProjection(view, draftRev, unit, plan.path);
        if (proj.arrivalTurns > 0) {
          moveTag = `T+${proj.arrivalTurns}`;
        } else if (proj.movesLeftOnArrival > 0) {
          moveTag = `${(proj.movesLeftOnArrival / SINGLE_MOVE).toFixed(1)}mv`;
        } else {
          moveTag = "0mv";
        }
      }

      const fullLabel = moveTag && actionTag ? `${moveTag} [${actionTag}]` : actionTag ? `[${actionTag}]` : moveTag;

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

    const anyModalOpen = controller.hasOpenModal;

    // Settler 19-tile city-radius yield preview (Pass 3)
    const selectedUnit = controller.getSelectedUnit();
    const settlerPreview =
      !anyModalOpen && selectedUnit && UNIT_TYPES[selectedUnit.type].canFoundCity
        ? this.getCachedSettlerPreview(view, controller.hoveredHex ?? { col: selectedUnit.col, row: selectedUnit.row })
        : null;

    if (settlerPreview) {
      const [or, og, ob] = settlerPreview.valid ? [118, 232, 165] : [245, 110, 118];
      for (const pt of settlerPreview.tiles) {
        const tl = hexToWorldTopLeft(pt.coord);
        for (const shift of tileWrapOffsets) {
          const sx = Math.floor((tl.x + shift.x - camera.x) * z);
          const sy = Math.floor((tl.y + shift.y - camera.y) * z);
          if (sx + tileW < 0 || sx > camera.viewportW || sy + tileH < 0 || sy > camera.viewportH) continue;
          drawHexOutline(this.sdl, sx, sy, z, or, og, ob, pt.isCenter ? 235 : 145);
          if (pt.known && z >= 0.65) {
            const yStr = `${pt.food}/${pt.shields}/${pt.trade}`;
            this.drawText(yStr, Math.floor(sx + tileW * 0.34), Math.floor(sy + tileH * 0.42), 250, 242, 185, "small");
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
          drawHexOutline(this.sdl, sx, sy, z, 255, 245, 140, 200);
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
        const delta = getAnimScreenDelta(topUnit);
        this.drawUnitBadge(
          view,
          topUnit,
          d.unitsHere.length,
          d.sx + delta.dx,
          d.sy + delta.dy,
          tileW,
          tileH,
          unitPlans.get(topUnit.id),
        );
      }
      if (d.city) {
        this.drawCityLabel(view, d.city, d.sx, d.sy, tileW, tileH, controller.selectedCityId === d.city.id);
      }
    }

    // Pass 4a: Active WeGo combat animation flashes & floating impact badges
    const combatOverlays = controller.turnAnimator?.getActiveCombatOverlays();
    if (combatOverlays) {
      const p = combatOverlays.progress;
      const alpha = Math.max(40, Math.round((1 - p * 0.7) * 255));
      const riseY = Math.round(p * 26);
      for (const ce of combatOverlays.events) {
        const mc = hexToWorldCenter(ce.coord);
        const [r, g, b]: readonly [number, number, number] =
          ce.kind === "combat_win"
            ? [120, 240, 155]
            : ce.kind === "bombard"
              ? [250, 195, 85]
              : ce.kind === "nuke"
                ? [255, 235, 110]
                : [255, 105, 105];
        const radius = Math.round((14 + p * 26) * z);
        for (const shift of tileWrapOffsets) {
          const cx = Math.floor((mc.x + shift.x - camera.x) * z);
          const cy = Math.floor((mc.y + shift.y - camera.y) * z);
          if (cx < -60 || cx > camera.viewportW + 60 || cy < -60 || cy > camera.viewportH + 60) continue;
          this.sdl.setDrawColor(r, g, b, alpha);
          this.sdl.drawRect(cx - radius, cy - Math.round(radius * 0.6), radius * 2, Math.round(radius * 1.2));
          drawPillBadge(
            this.sdl,
            cx - 32,
            cy - 28 - riseY,
            ce.label,
            [24, 18, 22],
            [r, g, b],
            [255, 245, 235],
            this.drawText,
          );
        }
      }
    }

    // Pass 4b: Last-turn combat / bombard / capture / founding / wonder map markers
    if (controller.recentMapMarkers && controller.recentMapMarkers.length > 0) {
      for (const marker of controller.recentMapMarkers) {
        const mc = hexToWorldCenter(marker.coord);
        const [bg, border, txt]: [
          readonly [number, number, number],
          readonly [number, number, number],
          readonly [number, number, number],
        ] =
          marker.kind === "combat_win"
            ? [
                [32, 76, 48],
                [125, 232, 155],
                [225, 255, 235],
              ]
            : marker.kind === "combat_loss" || marker.kind === "capture" || marker.kind === "nuke"
              ? [
                  [98, 28, 34],
                  [245, 115, 120],
                  [255, 230, 230],
                ]
              : marker.kind === "bombard"
                ? [
                    [92, 58, 24],
                    [245, 195, 95],
                    [255, 240, 195],
                  ]
                : [
                    [38, 60, 96],
                    [235, 205, 120],
                    [255, 242, 185],
                  ];
        for (const shift of tileWrapOffsets) {
          const mx = Math.floor((mc.x + shift.x - camera.x) * z) - 28;
          const my = Math.floor((mc.y + shift.y - camera.y) * z) - 34;
          if (mx < -60 || mx > camera.viewportW + 60 || my < TOP_BAR_H || my > camera.viewportH - BOTTOM_BAR_H)
            continue;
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
          text: settlerPreview.valid
            ? "Valid City Site (19-Tile Radius)"
            : `Blocked: ${settlerPreview.invalidReason ?? "Invalid"}`,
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

    if (!anyModalOpen && controller.selectedUnitId !== null && controller.hoverOdds && controller.hoveredHex) {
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

  private drawTile(
    view: PlayerView,
    viewCache: ViewRenderCache,
    tile: TileView,
    sx: number,
    sy: number,
    w: number,
    h: number,
  ): void {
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
        this.sdl.setTextureColorMod(baseSprite.tex, Math.floor(tint * 0.8), Math.floor(tint * 0.96), tint);
      } else if (isIceWallRim) {
        this.sdl.setTextureColorMod(baseSprite.tex, Math.floor(tint * 0.82), Math.floor(tint * 0.92), tint);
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
      const tMask = this.getCachedConnectionMask(
        view,
        viewCache,
        tile,
        `l2:${tile.terrain}`,
        (nt) => nt.terrain === tile.terrain,
      );
      this.drawSpriteAt(`${l2Prefix}_${formatHexemplioMask(tMask)}`, sx, sy, w, h, tint);
    }

    const extras = tile.extras ?? [];
    const isWaterTile = TERRAINS[tile.terrain].isWater;

    // Connected rivers on land tiles (linking to adjacent rivers and water bodies)
    if (extras.includes("river")) {
      const rMask = this.getCachedConnectionMask(view, viewCache, tile, "river", (nt) =>
        Boolean(nt.extras?.includes("river") || (nt.terrain && TERRAINS[nt.terrain].isWater)),
      );
      this.drawSpriteAt(`road.river_s_${formatHexemplioMask(rMask)}`, sx, sy, w, h, tint);
    } else if (isWaterTile) {
      // River mouths / outlets flowing into adjacent water tiles
      const outMask = this.getCachedConnectionMask(view, viewCache, tile, "river_out", (nt) =>
        Boolean(nt.extras?.includes("river")),
      );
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
      const mMask = this.getCachedConnectionMask(view, viewCache, tile, "maglev", (nt) =>
        Boolean(nt.extras?.includes("maglev")),
      );
      this.drawSpriteAt(`road.maglev_${formatHexemplioMask(mMask)}`, sx, sy, w, h, tint);
    } else if (extras.includes("railroad")) {
      const rrMask = this.getCachedConnectionMask(view, viewCache, tile, "railroad", (nt) =>
        Boolean(nt.extras?.includes("railroad") || nt.extras?.includes("maglev")),
      );
      this.drawSpriteAt(`road.rail_${formatHexemplioMask(rrMask)}`, sx, sy, w, h, tint);
    } else if (extras.includes("road")) {
      const rdMask = this.getCachedConnectionMask(view, viewCache, tile, "road", (nt) =>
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
        const fy = Math.floor(sy + h * 0.3);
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
    const entry = this.getTextEntry(label);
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
      this.sdl.setTextureColorMod(entry.tex, 245, 245, 250);
      this.sdl.drawFullTexture(entry.tex, bx + 9, by + Math.floor((bh - entry.h) * 0.5), entry.w, entry.h);
    }
  }

  private drawUnitSprite(
    view: PlayerView,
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

    const tile = view.tiles[hexToIndex(unit, view.topology)];
    const uDef = UNIT_TYPES[unit.type];
    const embarkedOnWater =
      isLandClass(uDef.unitClass) && tile?.terrain !== undefined && TERRAINS[tile.terrain].isWater;

    if (embarkedOnWater) {
      const hullTag =
        view.self.knownTechs.includes("steam_engine") || view.self.knownTechs.includes("combustion")
          ? "u.transport_Idle"
          : view.self.knownTechs.includes("navigation") || view.self.knownTechs.includes("magnetism")
            ? "u.galleon_Idle"
            : "u.trireme_Idle";
      const hullSp = this.atlas.getSprite(hullTag);
      if (hullSp) {
        const hW = w * 0.68;
        const hH = h * 0.85;
        const hx = sx + (w - hW) * 0.5;
        const hy = sy - h * 0.04;
        this.sdl.setTextureColorMod(hullSp.tex, 255, 255, 255);
        this.sdl.drawTexture(hullSp.tex, hullSp.rect.x, hullSp.rect.y, hullSp.rect.w, hullSp.rect.h, hx, hy, hW, hH);
      }
    }

    const uTag = UNIT_TAG[unit.type];
    const sp = this.atlas.getSprite(uTag);
    const uW = w * (embarkedOnWater ? 0.46 : 0.62);
    const uH = h * (embarkedOnWater ? 0.64 : 0.85);
    const ux = sx + (w - uW) * 0.5;
    const uy = sy - h * (embarkedOnWater ? 0.22 : 0.12);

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
    const unitTile = view.tiles[hexToIndex(unit, view.topology)];
    const embarkedOnWater =
      isLandClass(UNIT_TYPES[unit.type].unitClass) &&
      unitTile?.terrain !== undefined &&
      TERRAINS[unitTile.terrain].isWater;
    if (embarkedOnWater) {
      const embX = Math.floor(barX + barW + 3);
      const embY = Math.floor(barY - 2);
      this.sdl.setDrawColor(18, 52, 72, 230);
      this.sdl.fillRect(embX, embY, 26, 12);
      this.sdl.setDrawColor(95, 215, 255, 255);
      this.sdl.drawRect(embX, embY, 26, 12);
      this.drawText("EMB", embX + 2, embY, 180, 240, 255, "small", { maxWidth: 22, centerHeight: 12 });
    }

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
    this.sdl.setDrawColor(Math.min(255, r + 35), Math.min(255, g + 35), Math.min(255, b + 35), 190);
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
      // Crisp veterancy chevrons directly beneath the unit's nation flag (never overlaps HP/status/stack pills)
      const chevX = fx + Math.max(0, Math.floor((flagW - 13) / 2));
      drawVeteranChevrons(this.sdl, chevX, flagY + flagH + 2, unit.veteranLevel, false);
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

    const aliveCount = view.players.filter((p) => p.alive).length;
    const readyCount = controller.readyPlayerIds.length;
    const turnTag = controller.committed
      ? `COMMITTED (${readyCount}/${aliveCount})`
      : `PLANNING (${readyCount}/${aliveCount})`;
    const researchName = view.self.currentResearch ? TECHS[view.self.currentResearch].name : "None";
    const netSign = view.self.netGoldPerTurn >= 0 ? "+" : "";
    const climateTag =
      view.globalWarmingRiskPct > 0 || view.nuclearWinterRiskPct > 0 ? ` | GW:${view.globalWarmingRiskPct}%` : "";
    const dcTag = controller.disconnectedPlayerIds.length > 0 ? ` | DC:${controller.disconnectedPlayerIds.length}` : "";
    const topLeftText = controller.isSpectator
      ? `Turn ${view.turn} | SPECTATING (${readyCount}/${aliveCount} ready)${dcTag}`
      : `Turn ${view.turn} | ${turnTag} | Gold: ${view.self.gold} (${netSign}${view.self.netGoldPerTurn}/t) | Cul: ${view.self.culture}${climateTag}${dcTag}`;
    const incomingTreaties = view.treaties.filter((t) => t.toPlayerId === view.self.id).length;

    const compact = W < 1260;
    const spaceLabel = view.self.spaceship.launched
      ? compact
        ? `Spc(T${view.self.spaceship.arrivalTurn})`
        : `Space [F6] (T${view.self.spaceship.arrivalTurn})`
      : compact
        ? "Vic"
        : "Victory [F6]";
    const diploLabel =
      incomingTreaties > 0
        ? compact
          ? `Dip(${incomingTreaties}!)`
          : `Diplo [F4] (${incomingTreaties}!)`
        : compact
          ? "Dip"
          : "Diplo [F4]";
    const govLabel = compact ? "Gov" : `Gov [F5]: ${GOVERNMENTS[view.self.government].name}`;
    const resLabel = compact ? `Tech: ${researchName}` : `Tech [F3]: ${researchName}`;
    const empLabel = compact ? "Emp" : "Empire [F2]";
    const optLabel = compact ? "Opt" : "Options [O]";
    const soundLabel = controller.options.soundEnabled ? "SFX" : "MUTE";
    const undoLabel = "Undo";
    const redoLabel = "Redo";
    const resetLabel = compact ? "Rst" : "Reset Turn";
    const endLabel = controller.committed
      ? compact
        ? "Uncommit"
        : "Uncommit [Enter]"
      : compact
        ? "Commit"
        : "Commit [Enter]";

    const hudBtnWidth = (lbl: string, minW: number, maxW = 200): number =>
      Math.max(minW, Math.min(maxW, Math.ceil(measureText(this.drawText, lbl, "small").w) + 14));

    interface TopBtnSpec {
      readonly id: HudButtonRect["id"];
      readonly w: number;
      readonly label: string;
      readonly bg: readonly [number, number, number];
      readonly border: readonly [number, number, number];
      readonly txt: readonly [number, number, number];
    }

    const canUndo = controller.canUndo();
    const canRedo = controller.canRedo();

    const navBtns: TopBtnSpec[] = [
      { id: "open_civilopedia", w: 28, label: "?", bg: [42, 56, 86], border: [125, 175, 235], txt: [235, 245, 255] },
      {
        id: "open_empire",
        w: hudBtnWidth(empLabel, 64, 108),
        label: empLabel,
        bg: [46, 54, 78],
        border: [145, 175, 228],
        txt: [232, 238, 252],
      },
      {
        id: "open_tech",
        w: hudBtnWidth(resLabel, 84, compact ? 118 : 168),
        label: resLabel,
        bg: [38, 52, 78],
        border: [100, 140, 210],
        txt: [180, 220, 255],
      },
      {
        id: "open_diplo",
        w: hudBtnWidth(diploLabel, 62, 124),
        label: diploLabel,
        bg: incomingTreaties > 0 ? [96, 74, 32] : [44, 58, 76],
        border: incomingTreaties > 0 ? [245, 210, 90] : [130, 175, 215],
        txt: [240, 240, 250],
      },
      {
        id: "open_gov",
        w: hudBtnWidth(govLabel, 66, compact ? 96 : 144),
        label: govLabel,
        bg: [54, 46, 78],
        border: [160, 130, 220],
        txt: [235, 215, 255],
      },
      {
        id: "open_space",
        w: hudBtnWidth(spaceLabel, 62, 130),
        label: spaceLabel,
        bg: [36, 62, 68],
        border: [115, 200, 215],
        txt: [220, 245, 255],
      },
      {
        id: "options",
        w: hudBtnWidth(optLabel, 58, 104),
        label: optLabel,
        bg: [46, 52, 68],
        border: [135, 150, 185],
        txt: [225, 232, 245],
      },
      {
        id: "toggle_sound",
        w: hudBtnWidth(soundLabel, 40, 54),
        label: soundLabel,
        bg: controller.options.soundEnabled ? [34, 58, 70] : [78, 36, 40],
        border: controller.options.soundEnabled ? [115, 195, 225] : [205, 110, 118],
        txt: controller.options.soundEnabled ? [210, 245, 255] : [255, 215, 218],
      },
    ];

    const turnBtns: TopBtnSpec[] = [
      {
        id: "undo_order",
        w: hudBtnWidth(undoLabel, 44, 58),
        label: undoLabel,
        bg: canUndo ? [48, 56, 74] : [30, 34, 44],
        border: canUndo ? [145, 170, 210] : [68, 76, 94],
        txt: canUndo ? [232, 240, 252] : [120, 130, 148],
      },
      {
        id: "redo_order",
        w: hudBtnWidth(redoLabel, 44, 58),
        label: redoLabel,
        bg: canRedo ? [48, 56, 74] : [30, 34, 44],
        border: canRedo ? [145, 170, 210] : [68, 76, 94],
        txt: canRedo ? [232, 240, 252] : [120, 130, 148],
      },
      {
        id: "reset_turn",
        w: hudBtnWidth(resetLabel, 54, 104),
        label: resetLabel,
        bg: [78, 42, 42],
        border: [210, 120, 120],
        txt: [250, 220, 220],
      },
      {
        id: "end_turn",
        w: hudBtnWidth(endLabel, 74, 156),
        label: endLabel,
        bg: controller.committed ? [130, 98, 35] : [45, 120, 65],
        border: controller.committed ? [245, 205, 90] : [120, 220, 150],
        txt: [245, 255, 245],
      },
    ];

    const gap = 4;
    const allBtns = [...navBtns, ...turnBtns];
    const totalBtnsW = allBtns.reduce((acc, b) => acc + b.w, 0) + Math.max(0, allBtns.length - 1) * gap;
    const minTopLeftW = 140;
    const twoRowBar = totalBtnsW + minTopLeftW + 20 > W;
    const barH = twoRowBar ? TOP_BAR_H * 2 - 4 : TOP_BAR_H;

    this.sdl.setDrawColor(UI_THEME.hudBarBg[0], UI_THEME.hudBarBg[1], UI_THEME.hudBarBg[2], UI_THEME.hudBarBg[3]);
    this.sdl.fillRect(0, 0, W, barH);
    this.sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 185);
    this.sdl.drawLine(0, barH - 1, W, barH - 1);

    const drawTopBtn = (spec: TopBtnSpec, x: number, y: number) => {
      this.sdl.setDrawColor(spec.bg[0], spec.bg[1], spec.bg[2], 255);
      this.sdl.fillRect(x, y, spec.w, 26);
      this.sdl.setDrawColor(spec.border[0], spec.border[1], spec.border[2], 255);
      this.sdl.drawRect(x, y, spec.w, 26);
      this.drawText(spec.label, x + 4, y, spec.txt[0], spec.txt[1], spec.txt[2], "small", {
        maxWidth: Math.max(8, spec.w - 8),
        align: "center",
        centerHeight: 26,
      });
      this.hudButtons.push({ id: spec.id, x, y, w: spec.w, h: 26 });
    };

    if (!twoRowBar) {
      let rx = W - 8;
      for (let i = allBtns.length - 1; i >= 0; i--) {
        const b = allBtns[i]!;
        rx -= b.w;
        drawTopBtn(b, rx, 6);
        rx -= gap;
      }
      const topLeftMaxW = Math.max(80, rx - 16);
      this.drawText(topLeftText, 10, 0, 235, 240, 250, "body", {
        maxWidth: topLeftMaxW,
        centerHeight: TOP_BAR_H,
        shrinkToFit: true,
      });
    } else {
      // Row 1: status text on left + turn action buttons on right
      let rx1 = W - 8;
      for (let i = turnBtns.length - 1; i >= 0; i--) {
        const b = turnBtns[i]!;
        rx1 -= b.w;
        drawTopBtn(b, rx1, 5);
        rx1 -= gap;
      }
      this.drawText(topLeftText, 10, 0, 235, 240, 250, "body", {
        maxWidth: Math.max(80, rx1 - 16),
        centerHeight: TOP_BAR_H - 2,
        shrinkToFit: true,
      });
      // Row 2: navigation buttons left-to-right (clamped cleanly within W)
      let lx2 = 8;
      for (const b of navBtns) {
        if (lx2 + b.w > W - 8) break;
        drawTopBtn(b, lx2, TOP_BAR_H + 1);
        lx2 += b.w + gap;
      }
    }

    if (controller.turnAnimator.isActive()) {
      const animLabel = "Animating turn... (Space / Click to skip)";
      const pillW = Math.ceil(measureText(this.drawText, animLabel, "small").w) + 20;
      drawPillBadge(
        this.sdl,
        Math.floor((W - pillW) / 2),
        barH + 8,
        animLabel,
        [24, 34, 52],
        UI_THEME.borderGold,
        [250, 240, 195],
        this.drawText,
      );
    }

    // Turn timer countdown pill (top-right below top bar)
    const remainingSec = controller.getRemainingTurnTimerSec();
    if (remainingSec !== null) {
      const mins = Math.floor(remainingSec / 60);
      const secs = remainingSec % 60;
      const timerLabel = `TIMER ${mins}:${secs < 10 ? "0" : ""}${secs}`;
      const isUrgent = remainingSec <= 10;
      const isWarn = remainingSec <= 30;
      const timerBg: readonly [number, number, number] = isUrgent
        ? [110, 28, 32]
        : isWarn
          ? [96, 68, 24]
          : [28, 42, 66];
      const timerBorder: readonly [number, number, number] = isUrgent
        ? [240, 95, 95]
        : isWarn
          ? [245, 195, 85]
          : [115, 165, 225];
      const pillW = Math.ceil(measureText(this.drawText, timerLabel, "small").w) + 22;
      drawPillBadge(
        this.sdl,
        W - pillW - 12,
        barH + 8,
        timerLabel,
        timerBg,
        timerBorder,
        [250, 245, 235],
        this.drawText,
      );
    }

    // Remote Spectator POV switcher strip (top-left below top bar)
    if (controller.isSpectator) {
      const povName =
        controller.spectatorPov === "observer"
          ? "Observer"
          : (view.players.find((p) => p.id === controller.spectatorPov)?.name ?? `P${controller.spectatorPov}`);
      const povLabel = `POV: ${povName} [Click to cycle]`;
      const povW = hudBtnWidth(povLabel, 130, 240);
      const sx = 12;
      const sy = barH + 8;
      this.sdl.setDrawColor(46, 42, 82, 235);
      this.sdl.fillRect(sx, sy, povW, 24);
      this.sdl.setDrawColor(156, 146, 235, 255);
      this.sdl.drawRect(sx, sy, povW, 24);
      this.drawText(povLabel, sx + 6, sy, 235, 235, 255, "small", {
        maxWidth: povW - 12,
        centerHeight: 24,
        shrinkToFit: true,
      });
      this.hudButtons.push({ id: "spectator_next_pov", x: sx, y: sy, w: povW, h: 24 });

      if (controller.spectatorPov === "observer") {
        const fogLabel = controller.spectatorCombinedFog ? "Fog: Combined" : "Fog: Omniscient";
        const fogW = hudBtnWidth(fogLabel, 108, 160);
        const fx = sx + povW + 8;
        this.sdl.setDrawColor(36, 48, 72, 235);
        this.sdl.fillRect(fx, sy, fogW, 24);
        this.sdl.setDrawColor(115, 155, 210, 255);
        this.sdl.drawRect(fx, sy, fogW, 24);
        this.drawText(fogLabel, fx + 6, sy, 225, 238, 255, "small", {
          maxWidth: fogW - 12,
          centerHeight: 24,
          shrinkToFit: true,
        });
        this.hudButtons.push({ id: "spectator_toggle_fog", x: fx, y: sy, w: fogW, h: 24 });
      }
    }

    // Mid-game connection lost / reconnecting banner
    if (controller.connectionState === "disconnected" || controller.connectionState === "reconnecting") {
      const bannerW = Math.min(540, W - 40);
      const bannerH = 38;
      const bx = Math.floor((W - bannerW) / 2);
      const byBanner = barH + 10;
      this.sdl.setDrawColor(78, 26, 30, 245);
      this.sdl.fillRect(bx, byBanner, bannerW, bannerH);
      this.sdl.setDrawColor(235, 110, 110, 255);
      this.sdl.drawRect(bx, byBanner, bannerW, bannerH);
      const msgText =
        controller.connectionState === "reconnecting"
          ? "Reconnecting to server..."
          : "Connection lost — click Reconnect or return to Main Menu";
      this.drawText(msgText, bx + 12, byBanner, 255, 235, 235, "small", {
        maxWidth: Math.max(80, bannerW - 236),
        centerHeight: bannerH,
        shrinkToFit: true,
      });

      const recX = bx + bannerW - 214;
      this.sdl.setDrawColor(42, 92, 58, 255);
      this.sdl.fillRect(recX, byBanner + 6, 104, 26);
      this.sdl.setDrawColor(125, 225, 150, 255);
      this.sdl.drawRect(recX, byBanner + 6, 104, 26);
      this.drawText("Reconnect", recX + 4, byBanner + 6, 240, 255, 245, "small", {
        maxWidth: 96,
        align: "center",
        centerHeight: 26,
      });
      this.hudButtons.push({ id: "reconnect_now", x: recX, y: byBanner + 6, w: 104, h: 26 });

      const menuX = bx + bannerW - 104;
      this.sdl.setDrawColor(54, 44, 58, 255);
      this.sdl.fillRect(menuX, byBanner + 6, 94, 26);
      this.sdl.setDrawColor(175, 150, 195, 255);
      this.sdl.drawRect(menuX, byBanner + 6, 94, 26);
      this.drawText("Main Menu", menuX + 4, byBanner + 6, 240, 235, 250, "small", {
        maxWidth: 86,
        align: "center",
        centerHeight: 26,
      });
      this.hudButtons.push({ id: "return_main_menu", x: menuX, y: byBanner + 6, w: 94, h: 26 });
    }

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

      const vetStyle = getVeteranChevronStyle(selUnit.veteranLevel);
      let infoX = 14;
      if (vetStyle) {
        const badge = drawVeteranChevrons(this.sdl, infoX, by + 11, selUnit.veteranLevel, true);
        infoX += badge.w + 6;
      }
      const vetTag = vetStyle ? ` | ${vetStyle.label}` : "";
      this.drawText(
        `${def.name} (#${selUnit.id})${vetTag} | HP ${selUnit.hp}/${def.hitpoints} | A:${def.attack} D:${def.defense} | Moves: ${movesStr}${selUnit.fortified ? " | Fortified" : ""}${selUnit.workerTask ? ` | Task: ${selUnit.workerTask.kind} (${selUnit.workerTask.turnsRemaining}t)` : ""}`,
        infoX,
        by + 10,
        245,
        245,
        250,
        "body",
        { maxWidth: Math.max(120, autoBtnX - infoX - 10), shrinkToFit: true },
      );
      this.drawText(
        "Orders: [R-Click] Move/Attack  [Tab/W] Next Idle  [.] Next  [,] Prev  [B] Found  [F] Fortify  [I] Irrig  [M] Mine  [R] Road  [A] Auto  [Bksp] Cancel order  [Space] Skip  [?] Keys",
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
      this.sdl.setDrawColor(
        selPlan?.autoMode ? 245 : 120,
        selPlan?.autoMode ? 195 : 185,
        selPlan?.autoMode ? 95 : 225,
        255,
      );
      this.sdl.drawRect(autoBtnX, autoBtnY, autoBtnW, 26);
      this.drawText(autoLabel, autoBtnX + 6, autoBtnY, 238, 245, 255, "small", {
        maxWidth: autoBtnW - 12,
        align: "center",
        centerHeight: 26,
      });
      this.hudButtons.push({ id: "toggle_auto", x: autoBtnX, y: autoBtnY, w: autoBtnW, h: 26 });
    } else if (selCity?.ownDetails) {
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
        "Controls: Left-Click Select Unit/City | Arrows/Drag Pan | Wheel Zoom | [Tab] Next Idle | [.]/[,] Next/Prev Unit | [Enter] End Turn",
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
    const sorted = [...view.players].filter((p) => !p.isBarbarian).sort((a, b) => b.score - a.score || a.id - b.id);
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

  private renderBottomLeftPills(controller: ClientController, by: number): void {
    const stackRect = this.stackPanel.getRect();
    let pillY = stackRect ? stackRect.y - 26 : by - 30;

    const idleCount = controller.getIdleUnitCount();
    if (idleCount > 0) {
      const label = `Idle Units: ${idleCount}`;
      const pillW = Math.ceil(measureText(this.drawText, label, "small").w) + 16;
      drawPillBadge(this.sdl, 12, pillY, label, [30, 46, 66], [110, 150, 210], [220, 235, 255], this.drawText);
      this.hudButtons.push({ id: "cycle_idle_unit", x: 12, y: pillY, w: pillW, h: 20 });
      pillY -= 26;
    }

    if (controller.needsResearchSelection()) {
      const label = "Research required — select a technology [F3]";
      const pillW = Math.ceil(measureText(this.drawText, label, "small").w) + 16;
      drawPillBadge(this.sdl, 12, pillY, label, [92, 64, 18], UI_THEME.warningAmber, [255, 244, 214], this.drawText);
      this.hudButtons.push({ id: "open_tech", x: 12, y: pillY, w: pillW, h: 20 });
      pillY -= 26;
    }

    const unassignedCities = controller.getManualCitiesWithUnassignedCitizens();
    if (unassignedCities.length > 0) {
      const first = unassignedCities[0]!;
      const d = first.ownDetails!;
      const free =
        first.size -
        d.workedTileIndices.length -
        d.specialists.entertainer -
        d.specialists.taxman -
        d.specialists.scientist;
      const label =
        unassignedCities.length === 1
          ? `Assign ${free} citizen${free === 1 ? "" : "s"} in ${first.name}`
          : `Assign citizens in ${first.name} (+${unassignedCities.length - 1} more)`;
      const pillW = Math.ceil(measureText(this.drawText, label, "small").w) + 16;
      drawPillBadge(this.sdl, 12, pillY, label, [92, 64, 18], UI_THEME.warningAmber, [255, 244, 214], this.drawText);
      this.hudButtons.push({ id: "open_unassigned_city", x: 12, y: pillY, w: pillW, h: 20 });
    }
  }

  destroy(): void {
    for (const entry of this.textCache.values()) {
      this.sdl.destroyTexture(entry.tex);
    }
    this.textCache.clear();
  }
}
