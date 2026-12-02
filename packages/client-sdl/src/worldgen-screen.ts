import {
  type GameConfig,
  generateWorldPreview,
  WORLDGEN_TERRAIN_ORDER,
  type WorldGenStageSnapshot,
  type WorldPreview,
} from "@metis/engine";
import {
  DEFAULT_MAPGEN_PARAMS,
  getHexWrapShifts,
  getMapDimensionsForShape,
  hexSpiral,
  isInsideHexWorld,
  MAP_SCRIPT_IDS,
  MAP_SIZE_IDS,
  MAP_SIZE_PRESETS,
  type MapGenParams,
  type MapScriptId,
  type MapSizeId,
  type MapTopology,
  RAINFALL_IDS,
  type RainfallId,
  RESOURCE_DENSITY_IDS,
  type ResourceDensityId,
  SEA_LEVEL_IDS,
  type SeaLevelId,
  START_BALANCE_IDS,
  type StartBalanceId,
  TEMPERATURE_IDS,
  type TemperatureId,
  type TerrainId,
  WORLD_AGE_IDS,
  WORLD_SHAPE_IDS,
  WORLD_SHAPE_META,
  type WorldAgeId,
  type WorldShapeId,
  wrapCoord,
} from "@metis/shared";
import { type HexemplioAtlas, TERRAIN_LAYER0_TAG, TERRAIN_LAYER1_TAG, TERRAIN_LAYER2_ISOLATED_TAG } from "./atlas";
import type { DrawTextFn } from "./city-modal";
import { DEFAULT_WORLDGEN_PREFS, loadSetupPrefs, saveSetupPrefs } from "./client-config";
import type { LobbyLaunchAction } from "./lobby-screen";
import {
  SDLK_BACKSPACE,
  SDLK_E,
  SDLK_END,
  SDLK_ESCAPE,
  SDLK_G,
  SDLK_HOME,
  SDLK_LEFT,
  SDLK_O,
  SDLK_P,
  SDLK_R,
  SDLK_RETURN,
  SDLK_RIGHT,
  SDLK_S,
  SDLK_SPACE,
  SDLK_V,
  type Sdl3Context,
  type SdlEvent,
} from "./sdl3";
import { UI_THEME } from "./ui-theme";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type WorldGenField =
  | "script"
  | "size"
  | "worldShape"
  | "worldAge"
  | "temperature"
  | "rainfall"
  | "seaLevel"
  | "resources"
  | "startBalance";

export type WorldGenHit =
  | { readonly kind: "cycle"; readonly field: WorldGenField; readonly delta: 1 | -1 }
  | { readonly kind: "players_delta"; readonly delta: 1 | -1 }
  | { readonly kind: "focus_seed" }
  | { readonly kind: "regenerate" }
  | { readonly kind: "rerun" }
  | { readonly kind: "play" }
  | { readonly kind: "back" }
  | { readonly kind: "stage"; readonly index: number }
  | { readonly kind: "prev" }
  | { readonly kind: "next" }
  | { readonly kind: "toggle_play" }
  | { readonly kind: "cycle_speed" }
  | { readonly kind: "toggle_radius" }
  | { readonly kind: "toggle_starts" }
  | { readonly kind: "reset_view" }
  | { readonly kind: "reset_defaults" };

export interface WorldGenResult {
  readonly back: boolean;
  readonly quit: boolean;
  readonly launch: LobbyLaunchAction | null;
}

export interface WorldGenView {
  zoom: number;
  panX: number;
  panY: number;
}

export interface WorldGenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WorldGenLayout {
  readonly cw: number;
  readonly ch: number;
  readonly ox: number;
  readonly oy: number;
}

export interface WorldGenRendererLike {
  hitTest(x: number, y: number): WorldGenHit | null;
}

// ---------------------------------------------------------------------------
// Layout helpers (pure)
// ---------------------------------------------------------------------------

/** Exact flat-top odd-q Hexemplio lattice ratio (HEX_COL_STEP / HEX_ROW_STEP = 63 / 64). */
const CELL_W_RATIO = 63 / 64;
export const WORLDGEN_MIN_ZOOM = 0.5;
export const WORLDGEN_MAX_ZOOM = 16;

export function computeWorldGenLayout(
  mapW: number,
  mapH: number,
  rect: WorldGenRect,
  view: WorldGenView,
): WorldGenLayout {
  const unitW = (mapW + 1) * CELL_W_RATIO;
  const unitH = mapH + 0.5;
  const fit = Math.max(1, Math.min(rect.w / unitW, rect.h / unitH));
  const ch = fit * view.zoom;
  const cw = ch * CELL_W_RATIO;
  const totalW = (mapW + 1) * cw;
  const totalH = unitH * ch;
  return {
    cw,
    ch,
    ox: rect.x + (rect.w - totalW) / 2 + cw * 0.5 + view.panX,
    oy: rect.y + (rect.h - totalH) / 2 + view.panY,
  };
}

export function pickWorldGenTile(
  layout: WorldGenLayout,
  mapW: number,
  mapH: number,
  x: number,
  y: number,
  wrapX = false,
  hexRadius?: number,
  hexWrap?: boolean,
): { col: number; row: number } | null {
  const rawCol = Math.floor((x - layout.ox) / layout.cw);
  if (hexRadius && hexRadius > 0) {
    const colParity = ((rawCol % 2) + 2) % 2;
    const localY = y - layout.oy - (colParity === 1 ? layout.ch / 2 : 0);
    const rawRow = Math.floor(localY / layout.ch);
    const topology: MapTopology = { width: mapW, height: mapH, wrapX: false, wrapY: false, hexRadius, hexWrap };
    const wrapped = wrapCoord({ col: rawCol, row: rawRow }, topology);
    return wrapped && isInsideHexWorld(wrapped, topology) ? wrapped : null;
  }

  let col = rawCol;
  if (wrapX) {
    col = ((rawCol % mapW) + mapW) % mapW;
  } else if (col < 0 || col >= mapW) {
    return null;
  }
  const localY = y - layout.oy - (col % 2 === 1 ? layout.ch / 2 : 0);
  const row = Math.floor(localY / layout.ch);
  if (row < 0 || row >= mapH) return null;
  return { col, row };
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

const STAGE_MS = 650;
export const WORLDGEN_SPEEDS: readonly number[] = [0.5, 1, 2, 4];

function cycleIn<T>(list: readonly T[], current: T, delta: number): T {
  const idx = Math.max(0, list.indexOf(current));
  return list[(idx + delta + list.length) % list.length]!;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 999999) + 1;
}

export interface WorldGenInit {
  readonly seed?: number;
  readonly mapGen?: Partial<MapGenParams>;
  readonly mapSize?: MapSizeId;
  readonly worldShape?: WorldShapeId;
  readonly players?: number;
  readonly playerName?: string;
  readonly prefsPath?: string;
}

export class WorldGenController {
  mapScript: MapScriptId = DEFAULT_MAPGEN_PARAMS.script;
  mapSize: MapSizeId = "medium";
  worldShape: WorldShapeId = DEFAULT_MAPGEN_PARAMS.worldShape;
  worldAge: WorldAgeId = DEFAULT_MAPGEN_PARAMS.worldAge;
  temperature: TemperatureId = DEFAULT_MAPGEN_PARAMS.temperature;
  rainfall: RainfallId = DEFAULT_MAPGEN_PARAMS.rainfall;
  seaLevel: SeaLevelId = DEFAULT_MAPGEN_PARAMS.seaLevel;
  resources: ResourceDensityId = DEFAULT_MAPGEN_PARAMS.resources;
  startBalance: StartBalanceId = DEFAULT_MAPGEN_PARAMS.startBalance;
  players: number;
  playerName: string;

  seed: number;
  seedText: string;
  seedFocused = false;

  preview!: WorldPreview;
  generationMs = 0;
  stageIndex = 0;
  playing = true;
  speedIdx = 1;
  showRadius = false;
  alwaysShowStarts = false;
  view: WorldGenView = { zoom: 1, panX: 0, panY: 0 };
  mapRect: WorldGenRect = { x: 0, y: 0, w: 1, h: 1 };
  hover: { col: number; row: number } | null = null;
  statusMessage = "";

  private elapsedMs = 0;
  private lastUpdateMs: number | null = null;
  private dragging = false;
  private readonly prefsPath?: string;

  constructor(init: WorldGenInit = {}) {
    this.prefsPath = init.prefsPath;
    const saved = loadSetupPrefs(init.prefsPath).worldGen;
    this.mapScript = saved.mapScript;
    this.mapSize = saved.mapSize;
    this.worldShape = saved.worldShape;
    this.worldAge = saved.worldAge;
    this.temperature = saved.temperature;
    this.rainfall = saved.rainfall;
    this.seaLevel = saved.seaLevel;
    this.resources = saved.resources;
    this.startBalance = saved.startBalance;
    this.showRadius = saved.showRadius;
    this.alwaysShowStarts = saved.alwaysShowStarts;

    if (init.mapGen) {
      this.mapScript = init.mapGen.script ?? this.mapScript;
      this.worldShape = init.mapGen.worldShape ?? this.worldShape;
      this.worldAge = init.mapGen.worldAge ?? this.worldAge;
      this.temperature = init.mapGen.temperature ?? this.temperature;
      this.rainfall = init.mapGen.rainfall ?? this.rainfall;
      this.seaLevel = init.mapGen.seaLevel ?? this.seaLevel;
      this.resources = init.mapGen.resources ?? this.resources;
      this.startBalance = init.mapGen.startBalance ?? this.startBalance;
    }
    this.mapSize = init.mapSize ?? this.mapSize;
    this.worldShape = init.worldShape ?? this.worldShape;
    this.players = init.players ?? (init.mapSize ? MAP_SIZE_PRESETS[this.mapSize].recommendedPlayers : saved.players);
    this.playerName = init.playerName ?? "Player";
    this.seed = init.seed ?? randomSeed();
    this.seedText = String(this.seed);
    this.generate();
  }

  private persistPrefs(): void {
    saveSetupPrefs(
      {
        worldGen: {
          mapScript: this.mapScript,
          mapSize: this.mapSize,
          worldShape: this.worldShape,
          worldAge: this.worldAge,
          temperature: this.temperature,
          rainfall: this.rainfall,
          seaLevel: this.seaLevel,
          resources: this.resources,
          startBalance: this.startBalance,
          players: this.players,
          showRadius: this.showRadius,
          alwaysShowStarts: this.alwaysShowStarts,
        },
      },
      this.prefsPath,
    );
  }

  resetToDefaults(): void {
    this.mapScript = DEFAULT_WORLDGEN_PREFS.mapScript;
    this.mapSize = DEFAULT_WORLDGEN_PREFS.mapSize;
    this.worldShape = DEFAULT_WORLDGEN_PREFS.worldShape;
    this.worldAge = DEFAULT_WORLDGEN_PREFS.worldAge;
    this.temperature = DEFAULT_WORLDGEN_PREFS.temperature;
    this.rainfall = DEFAULT_WORLDGEN_PREFS.rainfall;
    this.seaLevel = DEFAULT_WORLDGEN_PREFS.seaLevel;
    this.resources = DEFAULT_WORLDGEN_PREFS.resources;
    this.startBalance = DEFAULT_WORLDGEN_PREFS.startBalance;
    this.players = DEFAULT_WORLDGEN_PREFS.players;
    this.showRadius = DEFAULT_WORLDGEN_PREFS.showRadius;
    this.alwaysShowStarts = DEFAULT_WORLDGEN_PREFS.alwaysShowStarts;
    this.seedFocused = false;
    this.persistPrefs();
    this.generate();
    this.statusMessage = "World Generator settings reset to defaults.";
  }

  getMapGenParams(): MapGenParams {
    return {
      script: this.mapScript,
      worldShape: this.worldShape,
      worldAge: this.worldAge,
      temperature: this.temperature,
      rainfall: this.rainfall,
      seaLevel: this.seaLevel,
      resources: this.resources,
      startBalance: this.startBalance,
    };
  }

  /** Mirrors the config the local "New Game" launch builds, so Play This World reproduces this map. */
  buildConfig(): GameConfig {
    const dims = getMapDimensionsForShape(this.mapSize, this.worldShape);
    return {
      seed: this.seed,
      width: dims.width,
      height: dims.height,
      wrapX: dims.wrapX,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 250,
      barbarians: true,
      mapGen: this.getMapGenParams(),
    } as GameConfig;
  }

  generate(): void {
    const t0 = performance.now();
    this.preview = generateWorldPreview(this.buildConfig(), this.players);
    this.generationMs = Math.round(performance.now() - t0);
    this.stageIndex = 0;
    this.elapsedMs = 0;
    this.playing = true;
    this.hover = null;
    this.statusMessage = `Seed ${this.seed} generated in ${this.generationMs} ms (${this.preview.attempts} attempt${this.preview.attempts === 1 ? "" : "s"}).`;
  }

  regenerate(): void {
    this.seed = randomSeed();
    this.seedText = String(this.seed);
    this.generate();
  }

  rerun(): void {
    const parsed = Number.parseInt(this.seedText.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 1) {
      this.seed = parsed;
    }
    this.seedText = String(this.seed);
    this.generate();
  }

  get stageCount(): number {
    return this.preview.stages.length;
  }

  get currentStage(): WorldGenStageSnapshot | undefined {
    return this.preview.stages[this.stageIndex];
  }

  get speed(): number {
    return WORLDGEN_SPEEDS[this.speedIdx] ?? 1;
  }

  setStage(index: number): void {
    this.stageIndex = Math.max(0, Math.min(this.stageCount - 1, index));
    this.elapsedMs = 0;
  }

  /** Advances staged playback. Call once per frame with a monotonic millisecond clock. */
  update(nowMs: number): void {
    const dt = this.lastUpdateMs === null ? 0 : Math.max(0, Math.min(250, nowMs - this.lastUpdateMs));
    this.lastUpdateMs = nowMs;
    if (!this.playing) return;
    this.elapsedMs += dt * this.speed;
    while (this.elapsedMs >= STAGE_MS) {
      this.elapsedMs -= STAGE_MS;
      if (this.stageIndex >= this.stageCount - 1) {
        this.playing = false;
        this.elapsedMs = 0;
        break;
      }
      this.stageIndex++;
    }
  }

  buildLaunchAction(): LobbyLaunchAction {
    const dims = getMapDimensionsForShape(this.mapSize, this.worldShape);
    return {
      kind: "start_local",
      playerName: this.playerName.trim() || "Player",
      seed: this.seed,
      width: dims.width,
      height: dims.height,
      bots: Math.max(1, this.players - 1),
      mapGen: this.getMapGenParams(),
      maxTurns: 250,
      barbarians: true,
      wrapX: dims.wrapX,
    };
  }

  private applyCycle(field: WorldGenField, delta: 1 | -1): void {
    switch (field) {
      case "script":
        this.mapScript = cycleIn(MAP_SCRIPT_IDS, this.mapScript, delta);
        break;
      case "size":
        this.mapSize = cycleIn(MAP_SIZE_IDS, this.mapSize, delta);
        this.players = Math.min(this.players, 8);
        break;
      case "worldShape":
        this.worldShape = cycleIn(WORLD_SHAPE_IDS, this.worldShape, delta);
        break;
      case "worldAge":
        this.worldAge = cycleIn(WORLD_AGE_IDS, this.worldAge, delta);
        break;
      case "temperature":
        this.temperature = cycleIn(TEMPERATURE_IDS, this.temperature, delta);
        break;
      case "rainfall":
        this.rainfall = cycleIn(RAINFALL_IDS, this.rainfall, delta);
        break;
      case "seaLevel":
        this.seaLevel = cycleIn(SEA_LEVEL_IDS, this.seaLevel, delta);
        break;
      case "resources":
        this.resources = cycleIn(RESOURCE_DENSITY_IDS, this.resources, delta);
        break;
      case "startBalance":
        this.startBalance = cycleIn(START_BALANCE_IDS, this.startBalance, delta);
        break;
    }
  }

  handleHit(hit: WorldGenHit): WorldGenResult {
    const none: WorldGenResult = { back: false, quit: false, launch: null };
    switch (hit.kind) {
      case "cycle":
        this.applyCycle(hit.field, hit.delta);
        this.seedFocused = false;
        this.persistPrefs();
        this.generate(); // same seed, new settings
        return none;
      case "players_delta":
        this.players = Math.max(2, Math.min(8, this.players + hit.delta));
        this.persistPrefs();
        this.generate();
        return none;
      case "focus_seed":
        this.seedFocused = true;
        return none;
      case "regenerate":
        this.seedFocused = false;
        this.regenerate();
        return none;
      case "rerun":
        this.seedFocused = false;
        this.rerun();
        return none;
      case "play":
        return { back: false, quit: false, launch: this.buildLaunchAction() };
      case "back":
        return { back: true, quit: false, launch: null };
      case "stage":
        this.playing = false;
        this.setStage(hit.index);
        return none;
      case "prev":
        this.playing = false;
        this.setStage(this.stageIndex - 1);
        return none;
      case "next":
        this.playing = false;
        this.setStage(this.stageIndex + 1);
        return none;
      case "toggle_play":
        if (!this.playing && this.stageIndex >= this.stageCount - 1) this.setStage(0);
        this.playing = !this.playing;
        return none;
      case "cycle_speed":
        this.speedIdx = (this.speedIdx + 1) % WORLDGEN_SPEEDS.length;
        return none;
      case "toggle_radius":
        this.showRadius = !this.showRadius;
        this.persistPrefs();
        return none;
      case "toggle_starts":
        this.alwaysShowStarts = !this.alwaysShowStarts;
        this.persistPrefs();
        return none;
      case "reset_view":
        this.view = { zoom: 1, panX: 0, panY: 0 };
        return none;
      case "reset_defaults":
        this.resetToDefaults();
        return none;
    }
  }

  private inMap(x: number, y: number): boolean {
    const r = this.mapRect;
    return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  }

  processEvents(events: readonly SdlEvent[], renderer: WorldGenRendererLike): WorldGenResult {
    let result: WorldGenResult = { back: false, quit: false, launch: null };
    for (const ev of events) {
      if (ev.type === "quit") return { back: false, quit: true, launch: null };
      let res: WorldGenResult | null = null;

      if (ev.type === "text_input") {
        if (this.seedFocused) {
          const digits = ev.text.replace(/[^0-9]/g, "");
          if (digits && this.seedText.length + digits.length <= 9) this.seedText += digits;
        }
      } else if (ev.type === "key_down") {
        res = this.handleKey(ev.key, ev.repeat);
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = renderer.hitTest(ev.x, ev.y);
        if (hit) {
          res = this.handleHit(hit);
        } else {
          this.seedFocused = false;
          if (this.inMap(ev.x, ev.y)) this.dragging = true;
        }
      } else if (ev.type === "mouse_up" && ev.button === 1) {
        this.dragging = false;
      } else if (ev.type === "mouse_motion") {
        if (this.dragging && (ev.buttons & 1) !== 0) {
          this.view.panX += ev.dx;
          this.view.panY += ev.dy;
          if (this.preview.hexRadius && this.preview.hexWrap) {
            const layout = computeWorldGenLayout(this.preview.width, this.preview.height, this.mapRect, this.view);
            const shifts = getHexWrapShifts(this.preview.hexRadius).map((s) => ({
              dx: s.q * layout.cw,
              dy: (s.r + s.q * 0.5) * layout.ch,
            }));
            for (let iter = 0; iter < 4; iter++) {
              let bestD2 = this.view.panX * this.view.panX + this.view.panY * this.view.panY;
              let bestShift: { dx: number; dy: number } | null = null;
              for (const s of shifts) {
                const nx = this.view.panX - s.dx;
                const ny = this.view.panY - s.dy;
                const d2 = nx * nx + ny * ny;
                if (d2 < bestD2) {
                  bestD2 = d2;
                  bestShift = s;
                }
              }
              if (!bestShift) break;
              this.view.panX -= bestShift.dx;
              this.view.panY -= bestShift.dy;
            }
          } else if (this.preview.wrapX) {
            const layout = computeWorldGenLayout(this.preview.width, this.preview.height, this.mapRect, this.view);
            const wrapW = this.preview.width * layout.cw;
            if (wrapW > 0) {
              while (this.view.panX > wrapW / 2) this.view.panX -= wrapW;
              while (this.view.panX < -wrapW / 2) this.view.panX += wrapW;
            }
          }
        } else if (this.dragging) {
          this.dragging = false;
        }
        this.updateHover(ev.x, ev.y);
      } else if (ev.type === "mouse_wheel") {
        if (this.inMap(ev.mouseX, ev.mouseY)) this.zoomAt(ev.mouseX, ev.mouseY, ev.y > 0 ? 1.15 : 1 / 1.15);
      }

      if (res && (res.back || res.quit || res.launch)) {
        result = res;
        break;
      }
    }
    return result;
  }

  private handleKey(key: number, repeat: boolean): WorldGenResult | null {
    if (key === SDLK_BACKSPACE) {
      if (this.seedFocused) this.seedText = this.seedText.slice(0, -1);
      return null;
    }
    if (key === SDLK_ESCAPE && !repeat) {
      if (this.seedFocused) {
        this.seedFocused = false;
        this.seedText = String(this.seed);
        return null;
      }
      return this.handleHit({ kind: "back" });
    }
    if (key === SDLK_RETURN && !repeat) {
      return this.seedFocused ? this.handleHit({ kind: "rerun" }) : this.handleHit({ kind: "play" });
    }
    if (this.seedFocused) return null;
    if (key === SDLK_LEFT) return this.handleHit({ kind: "prev" });
    if (key === SDLK_RIGHT) return this.handleHit({ kind: "next" });
    if (repeat) return null;
    if (key === SDLK_SPACE || key === SDLK_R) return this.handleHit({ kind: "regenerate" });
    if (key === SDLK_E) return this.handleHit({ kind: "rerun" });
    if (key === SDLK_P) return this.handleHit({ kind: "toggle_play" });
    if (key === SDLK_G) return this.handleHit({ kind: "play" });
    if (key === SDLK_O) return this.handleHit({ kind: "toggle_radius" });
    if (key === SDLK_S) return this.handleHit({ kind: "toggle_starts" });
    if (key === SDLK_V) return this.handleHit({ kind: "reset_view" });
    if (key === SDLK_HOME) return this.handleHit({ kind: "stage", index: 0 });
    if (key === SDLK_END) return this.handleHit({ kind: "stage", index: this.stageCount - 1 });
    return null;
  }

  private zoomAt(mx: number, my: number, factor: number): void {
    const z1 = this.view.zoom;
    const z2 = Math.max(WORLDGEN_MIN_ZOOM, Math.min(WORLDGEN_MAX_ZOOM, z1 * factor));
    if (z2 === z1) return;
    const cx = this.mapRect.x + this.mapRect.w / 2;
    const cy = this.mapRect.y + this.mapRect.h / 2;
    this.view.panX = mx - cx - ((mx - cx - this.view.panX) * z2) / z1;
    this.view.panY = my - cy - ((my - cy - this.view.panY) * z2) / z1;
    this.view.zoom = z2;
  }

  private updateHover(x: number, y: number): void {
    if (!this.inMap(x, y)) {
      this.hover = null;
      return;
    }
    const layout = computeWorldGenLayout(this.preview.width, this.preview.height, this.mapRect, this.view);
    this.hover = pickWorldGenTile(
      layout,
      this.preview.width,
      this.preview.height,
      x,
      y,
      this.preview.wrapX,
      this.preview.hexRadius,
      this.preview.hexWrap,
    );
  }
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

const TERRAIN_RGB: Record<TerrainId, Rgb> = {
  inaccessible: [30, 30, 35],
  deep_ocean: [18, 48, 108],
  ocean: [36, 92, 168],
  lake: [68, 168, 214],
  grassland: [108, 180, 74],
  plains: [176, 174, 86],
  desert: [224, 200, 120],
  hills: [152, 126, 78],
  mountains: [148, 146, 152],
  forest: [44, 114, 52],
  jungle: [26, 98, 62],
  swamp: [78, 116, 98],
  tundra: [152, 166, 164],
  glacier: [228, 238, 248],
};

const TERRAIN_COLOR_BY_INDEX: readonly Rgb[] = WORLDGEN_TERRAIN_ORDER.map((t) => TERRAIN_RGB[t]);

const RAMPS: Record<string, readonly (readonly [number, Rgb])[]> = {
  elevation: [
    [0, [12, 28, 90]],
    [0.4, [40, 110, 170]],
    [0.5, [90, 170, 90]],
    [0.75, [170, 140, 80]],
    [1, [250, 250, 250]],
  ],
  temperature: [
    [0, [40, 60, 200]],
    [0.4, [60, 200, 220]],
    [0.65, [240, 230, 80]],
    [1, [220, 50, 40]],
  ],
  moisture: [
    [0, [214, 190, 130]],
    [0.5, [110, 180, 90]],
    [1, [30, 90, 200]],
  ],
};

export function rampColor(rampId: string, t: number): Rgb {
  const stops = RAMPS[rampId] ?? RAMPS.elevation!;
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i]!;
    const [t0, c0] = stops[i - 1]!;
    if (x <= t1) {
      const f = t1 === t0 ? 0 : (x - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1]![1];
}

export function stageTileColor(stage: WorldGenStageSnapshot, idx: number): Rgb {
  if (stage.terrain) return TERRAIN_COLOR_BY_INDEX[stage.terrain[idx]!] ?? [0, 0, 0];
  if (stage.heat) return rampColor(stage.id, stage.heat[idx]! / 255);
  return [0, 0, 0];
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

const LEFT_W = 290;
const RIGHT_W = 250;
const BOTTOM_H = 96;
const TOP_H = 40;

interface WorldGenHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: WorldGenHit;
}

function pretty(id: string): string {
  return id.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export class WorldGenRenderer {
  private readonly sdl: Sdl3Context;
  private readonly atlas: HexemplioAtlas | null;
  private hitBoxes: WorldGenHitBox[] = [];

  constructor(sdl: Sdl3Context, atlas?: HexemplioAtlas) {
    this.sdl = sdl;
    this.atlas = atlas ?? null;
  }

  private drawSpriteAt(tag: string, x: number, y: number, w: number, h: number): void {
    const sp = this.atlas?.getSprite(tag);
    if (!sp) return;
    this.sdl.setTextureColorMod(sp.tex, 255, 255, 255);
    this.sdl.drawTexture(sp.tex, sp.rect.x, sp.rect.y, sp.rect.w, sp.rect.h, x, y, w, h);
  }

  hitTest(x: number, y: number): WorldGenHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.hit;
    }
    return null;
  }

  private btn(
    drawText: DrawTextFn,
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    hit: WorldGenHit,
    bg: Rgb = [38, 52, 74],
    border: Rgb = [96, 124, 164],
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(border[0], border[1], border[2], 255);
    sdl.drawRect(x, y, w, h);
    drawText(label, x + 4, y, 240, 245, 255, "small", {
      maxWidth: Math.max(8, w - 8),
      align: "center",
      centerHeight: h,
      shrinkToFit: true,
    });
    this.hitBoxes.push({ x, y, w, h, hit });
  }

  render(ctrl: WorldGenController, uiW: number, uiH: number, drawText: DrawTextFn, present = true): void {
    const sdl = this.sdl;
    this.hitBoxes = [];
    sdl.setDrawColor(12, 16, 24, 255);
    sdl.clear();

    const mapRect: WorldGenRect = {
      x: LEFT_W + 8,
      y: TOP_H + 4,
      w: Math.max(40, uiW - LEFT_W - RIGHT_W - 16),
      h: Math.max(40, uiH - TOP_H - BOTTOM_H - 12),
    };
    ctrl.mapRect = mapRect;

    this.drawMap(ctrl, mapRect, drawText);
    this.drawTopBar(ctrl, uiW, drawText);
    this.drawLeftPanel(ctrl, uiH, drawText);
    this.drawRightPanel(ctrl, uiW, uiH, drawText);
    this.drawBottomBar(ctrl, mapRect, uiH, drawText);

    if (present) sdl.present();
  }

  private drawMap(ctrl: WorldGenController, rect: WorldGenRect, drawText: DrawTextFn): void {
    const sdl = this.sdl;
    const preview = ctrl.preview;
    const stage = ctrl.currentStage;
    sdl.setDrawColor(6, 8, 14, 255);
    sdl.fillRect(rect.x, rect.y, rect.w, rect.h);
    sdl.setDrawColor(UI_THEME.borderOuter[0], UI_THEME.borderOuter[1], UI_THEME.borderOuter[2], 255);
    sdl.drawRect(rect.x, rect.y, rect.w, rect.h);
    if (!stage) return;

    const { width, height } = preview;
    const topology: MapTopology = {
      width,
      height,
      wrapX: preview.wrapX,
      wrapY: false,
      ...(preview.hexRadius ? { hexRadius: preview.hexRadius } : {}),
      ...(preview.hexWrap !== undefined ? { hexWrap: preview.hexWrap } : {}),
    };
    const layout = computeWorldGenLayout(width, height, rect, ctrl.view);
    const { cw, ch, ox, oy } = layout;
    const wrapW = width * cw;
    const clipL = rect.x + 1;
    const clipT = rect.y + 1;
    const clipR = rect.x + rect.w - 1;
    const clipB = rect.y + rect.h - 1;

    const copyOffsets: Array<{ dx: number; dy: number }> = [];
    if (preview.hexRadius && preview.hexWrap) {
      copyOffsets.push({ dx: 0, dy: 0 });
      for (const s of getHexWrapShifts(preview.hexRadius)) {
        copyOffsets.push({ dx: s.q * cw, dy: (s.r + s.q * 0.5) * ch });
      }
    } else if (preview.wrapX && wrapW > 0) {
      const minCopy = Math.floor((clipL - ox - cw) / wrapW);
      const maxCopy = Math.ceil((clipR - ox + cw) / wrapW);
      for (let copy = minCopy; copy <= maxCopy; copy++) {
        copyOffsets.push({ dx: copy * wrapW, dy: 0 });
      }
    } else {
      copyOffsets.push({ dx: 0, dy: 0 });
    }

    const cellRect = (
      col: number,
      row: number,
      offsetX = 0,
      offsetY = 0,
    ): { x: number; y: number; w: number; h: number } | null => {
      const x0 = Math.floor(ox + offsetX + col * cw);
      const x1 = Math.floor(ox + offsetX + (col + 1) * cw);
      const yBase = oy + offsetY + row * ch + (col % 2 === 1 ? ch / 2 : 0);
      const y0 = Math.floor(yBase);
      const y1 = Math.floor(yBase + ch);
      const cx0 = Math.max(x0, clipL);
      const cy0 = Math.max(y0, clipT);
      const cx1 = Math.min(x1, clipR);
      const cy1 = Math.min(y1, clipB);
      if (cx1 <= cx0 || cy1 <= cy0) return null;
      return { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 };
    };

    const showRivers = Boolean(stage.riverMask);
    const showResources = Boolean(stage.resourceMask);
    const useSprites = Boolean(this.atlas && stage.terrain && ch >= 14);
    const isHexIceWall = Boolean(preview.hexRadius && !preview.hexWrap);
    const snapSw = Math.ceil(cw * 2);
    const snapCh = Math.ceil(ch);
    if (useSprites) {
      sdl.setClipRect(clipL, clipT, clipR - clipL, clipB - clipT);
    }
    for (const off of copyOffsets) {
      for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
          if (preview.hexRadius && !isInsideHexWorld({ col, row }, topology)) continue;
          const r = cellRect(col, row, off.dx, off.dy);
          if (!r) continue;
          const idx = row * width + col;
          if (useSprites && this.atlas && stage.terrain) {
            const rawTerrain = WORLDGEN_TERRAIN_ORDER[stage.terrain[idx]!] ?? "ocean";
            const isRimIce = isHexIceWall && rawTerrain === "inaccessible";
            const terrain = isRimIce ? "glacier" : rawTerrain;
            const sx = Math.floor(ox + off.dx + col * cw - cw * 0.5);
            const sy = Math.floor(oy + off.dy + row * ch + (col % 2 === 1 ? ch / 2 : 0));
            const base = this.atlas.getSprite(TERRAIN_LAYER0_TAG[terrain]);
            if (base) {
              if (terrain === "deep_ocean") {
                sdl.setTextureColorMod(base.tex, 140, 173, 235);
              } else if (terrain === "lake") {
                sdl.setTextureColorMod(base.tex, 204, 245, 255);
              } else if (isRimIce) {
                sdl.setTextureColorMod(base.tex, 205, 232, 255);
              } else {
                sdl.setTextureColorMod(base.tex, 255, 255, 255);
              }
              sdl.drawTexture(
                base.tex,
                base.rect.x,
                base.rect.y,
                base.rect.w,
                base.rect.h,
                sx - 1,
                sy,
                snapSw + 2,
                snapCh + 1,
              );
            }
            const l1 = TERRAIN_LAYER1_TAG[terrain];
            if (l1) this.drawSpriteAt(l1, sx, sy, snapSw, snapCh);
            const l2 = TERRAIN_LAYER2_ISOLATED_TAG[terrain];
            if (l2) this.drawSpriteAt(l2, sx, sy, snapSw, snapCh);
          } else {
            const rawTerrain = stage.terrain ? (WORLDGEN_TERRAIN_ORDER[stage.terrain[idx]!] ?? "ocean") : null;
            const c =
              isHexIceWall && rawTerrain === "inaccessible" ? ([205, 230, 248] as const) : stageTileColor(stage, idx);
            sdl.setDrawColor(c[0], c[1], c[2], 255);
            sdl.fillRect(r.x, r.y, r.w, r.h);
          }
          if (showRivers && stage.riverMask![idx] === 1 && r.w >= 3 && r.h >= 3) {
            const ix = Math.floor(r.w * 0.3);
            const iy = Math.floor(r.h * 0.3);
            sdl.setDrawColor(70, 190, 255, 255);
            sdl.fillRect(r.x + ix, r.y + iy, Math.max(1, r.w - ix * 2), Math.max(1, r.h - iy * 2));
          }
          if (showResources && stage.resourceMask![idx] === 1 && r.w >= 6 && r.h >= 6) {
            const ix = Math.floor(r.w * 0.38);
            const iy = Math.floor(r.h * 0.38);
            sdl.setDrawColor(255, 220, 60, 255);
            sdl.fillRect(r.x + ix, r.y + iy, Math.max(1, r.w - ix * 2), Math.max(1, r.h - iy * 2));
          }
        }
      }
    }
    if (useSprites) {
      sdl.clearClipRect();
    }

    const showStarts = Boolean(stage.starts) || ctrl.alwaysShowStarts;
    if (showStarts) {
      for (const off of copyOffsets) {
        if (ctrl.showRadius) {
          sdl.setDrawColor(255, 240, 120, 255);
          for (const s of preview.starts) {
            for (const h of hexSpiral(s, 2, topology)) {
              const r = cellRect(h.col, h.row, off.dx, off.dy);
              if (r) sdl.drawRect(r.x, r.y, r.w, r.h);
            }
          }
        }
        preview.starts.forEach((s, i) => {
          const xCenter = ox + off.dx + s.col * cw + cw / 2;
          const yCenter = oy + off.dy + s.row * ch + (s.col % 2 === 1 ? ch / 2 : 0) + ch / 2;
          const size = Math.max(10, Math.min(28, Math.round(ch * 1.1)));
          const x = Math.round(xCenter - size / 2);
          const y = Math.round(yCenter - size / 2);
          if (x < clipL || y < clipT || x + size > clipR || y + size > clipB) return;
          sdl.setDrawColor(224, 52, 52, 255);
          sdl.fillRect(x, y, size, size);
          sdl.setDrawColor(255, 255, 255, 255);
          sdl.drawRect(x, y, size, size);
          drawText(String(i + 1), x, y, 255, 255, 255, "small", {
            align: "center",
            maxWidth: size,
            centerHeight: size,
          });
        });
      }
    }
  }

  private drawTopBar(ctrl: WorldGenController, uiW: number, drawText: DrawTextFn): void {
    const stage = ctrl.currentStage;
    drawText(
      "WORLD GENERATOR",
      LEFT_W + 12,
      6,
      UI_THEME.titleGold[0],
      UI_THEME.titleGold[1],
      UI_THEME.titleGold[2],
      "heading",
    );
    drawText(
      `Seed ${ctrl.seed}  |  Stage ${ctrl.stageIndex + 1}/${ctrl.stageCount}: ${stage?.label ?? "-"}`,
      LEFT_W + 230,
      12,
      200,
      215,
      235,
      "body",
      { maxWidth: Math.max(60, uiW - LEFT_W - RIGHT_W - 240) },
    );
  }

  private drawPanel(x: number, y: number, w: number, h: number): void {
    const sdl = this.sdl;
    sdl.setDrawColor(20, 26, 38, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(UI_THEME.borderOuter[0], UI_THEME.borderOuter[1], UI_THEME.borderOuter[2], 255);
    sdl.drawRect(x, y, w, h);
  }

  private drawLeftPanel(ctrl: WorldGenController, uiH: number, drawText: DrawTextFn): void {
    const sdl = this.sdl;
    this.drawPanel(0, 0, LEFT_W, uiH);
    const x = 12;
    let y = 8;
    drawText("Map Settings", x, y, 240, 232, 170, "heading");
    y += 28;

    const rows: Array<{ label: string; value: string; field: WorldGenField }> = [
      { label: "Script", value: pretty(ctrl.mapScript), field: "script" },
      { label: "Size", value: MAP_SIZE_PRESETS[ctrl.mapSize].shortLabel, field: "size" },
      { label: "World Shape", value: WORLD_SHAPE_META[ctrl.worldShape].shortLabel, field: "worldShape" },
      { label: "World Age", value: pretty(ctrl.worldAge), field: "worldAge" },
      { label: "Temperature", value: pretty(ctrl.temperature), field: "temperature" },
      { label: "Rainfall", value: pretty(ctrl.rainfall), field: "rainfall" },
      { label: "Sea Level", value: pretty(ctrl.seaLevel), field: "seaLevel" },
      { label: "Resources", value: pretty(ctrl.resources), field: "resources" },
      { label: "Start Balance", value: pretty(ctrl.startBalance), field: "startBalance" },
    ];
    for (const row of rows) {
      drawText(row.label, x, y, 190, 200, 220, "small", { centerHeight: 22, maxWidth: 100 });
      this.btn(drawText, x + 104, y, 24, 22, "<", { kind: "cycle", field: row.field, delta: -1 });
      sdl.setDrawColor(14, 18, 28, 255);
      sdl.fillRect(x + 130, y, 108, 22);
      drawText(row.value, x + 134, y, 235, 240, 250, "small", {
        maxWidth: 100,
        align: "center",
        centerHeight: 22,
        shrinkToFit: true,
      });
      this.btn(drawText, x + 240, y, 24, 22, ">", { kind: "cycle", field: row.field, delta: 1 });
      y += 26;
    }

    drawText("Players", x, y, 190, 200, 220, "small", { centerHeight: 22, maxWidth: 100 });
    this.btn(drawText, x + 104, y, 24, 22, "-", { kind: "players_delta", delta: -1 });
    sdl.setDrawColor(14, 18, 28, 255);
    sdl.fillRect(x + 130, y, 108, 22);
    drawText(String(ctrl.players), x + 134, y, 235, 240, 250, "small", {
      maxWidth: 100,
      align: "center",
      centerHeight: 22,
    });
    this.btn(drawText, x + 240, y, 24, 22, "+", { kind: "players_delta", delta: 1 });
    y += 26;

    drawText("Seed", x, y, 190, 200, 220, "small", { centerHeight: 22, maxWidth: 100 });
    const fx = x + 104;
    sdl.setDrawColor(ctrl.seedFocused ? 30 : 14, ctrl.seedFocused ? 44 : 18, ctrl.seedFocused ? 66 : 28, 255);
    sdl.fillRect(fx, y, 160, 22);
    sdl.setDrawColor(ctrl.seedFocused ? 240 : 96, ctrl.seedFocused ? 200 : 124, ctrl.seedFocused ? 80 : 164, 255);
    sdl.drawRect(fx, y, 160, 22);
    drawText(ctrl.seedText + (ctrl.seedFocused ? "_" : ""), fx + 6, y, 240, 245, 255, "small", {
      maxWidth: 148,
      centerHeight: 22,
    });
    this.hitBoxes.push({ x: fx, y, w: 160, h: 22, hit: { kind: "focus_seed" } });
    y += 30;

    const bw = LEFT_W - 24;
    this.btn(
      drawText,
      x,
      y,
      bw,
      28,
      "Regenerate (new seed) [R / Space]",
      { kind: "regenerate" },
      [42, 104, 68],
      [110, 190, 140],
    );
    y += 32;
    this.btn(drawText, x, y, bw, 24, "Re-run Seed [E]", { kind: "rerun" });
    y += 28;
    this.btn(drawText, x, y, bw, 28, "Play This World [Enter / G]", { kind: "play" }, [46, 84, 150], [120, 160, 230]);
    y += 34;
    this.btn(drawText, x, y, bw, 22, `Start Radius [O]: ${ctrl.showRadius ? "On" : "Off"}`, { kind: "toggle_radius" });
    y += 26;
    this.btn(drawText, x, y, bw, 22, `Always Show Starts [S]: ${ctrl.alwaysShowStarts ? "On" : "Off"}`, {
      kind: "toggle_starts",
    });
    y += 26;
    const halfW = Math.floor((bw - 6) / 2);
    this.btn(drawText, x, y, halfW, 22, "Reset View [V]", { kind: "reset_view" });
    this.btn(
      drawText,
      x + halfW + 6,
      y,
      bw - halfW - 6,
      22,
      "Reset Defaults",
      { kind: "reset_defaults" },
      [56, 48, 66],
      [155, 138, 185],
    );
    y += 28;
    this.btn(drawText, x, uiH - 36, bw, 26, "Back to Menu [Esc]", { kind: "back" }, [82, 48, 52], [190, 130, 135]);
    drawText("Wheel: zoom   Drag: pan   </>: stage", x, uiH - 56, 150, 160, 180, "small", { maxWidth: bw });
    if (y + 18 < uiH - 60) {
      drawText(ctrl.statusMessage, x, y, 170, 190, 210, "small", { maxWidth: bw });
    }
  }

  private drawRightPanel(ctrl: WorldGenController, uiW: number, uiH: number, drawText: DrawTextFn): void {
    const px = uiW - RIGHT_W;
    this.drawPanel(px, 0, RIGHT_W, uiH);
    const r = ctrl.preview.report;
    const x = px + 12;
    let y = 10;
    drawText("World Stats", x, y, 240, 232, 170, "heading");
    y += 34;
    const lines: string[] = [
      `Size: ${r.width} x ${r.height}  (${WORLD_SHAPE_META[ctrl.worldShape].shortLabel})`,
      `Attempts: ${ctrl.preview.attempts}   Gen: ${ctrl.generationMs} ms`,
      `Land ${r.landPct}%  Ocean ${r.oceanPct}%`,
      `Deep ${r.deepOceanPct}%  Lakes ${r.lakePct}%`,
      `River tiles: ${r.riverTiles}`,
      `Resources: ${r.resourceCount}`,
      `Continents: ${r.continentCount}  (largest ${r.largestContinentSharePct}%)`,
    ];
    for (const line of lines) {
      drawText(line, x, y, 205, 215, 232, "small", { maxWidth: RIGHT_W - 24 });
      y += 20;
    }
    y += 8;
    drawText(
      `Starts (min ${r.startScoreMin}, max ${r.startScoreMax}, spread ${r.startScoreSpread})`,
      x,
      y,
      240,
      232,
      170,
      "small",
      { maxWidth: RIGHT_W - 24 },
    );
    y += 22;
    ctrl.preview.starts.forEach((s, i) => {
      drawText(`#${i + 1}  (${s.col},${s.row})  score ${s.score}`, x, y, 255, 170, 170, "small", {
        maxWidth: RIGHT_W - 24,
      });
      y += 18;
    });
    y += 10;
    drawText("Terrain", x, y, 240, 232, 170, "small");
    y += 20;
    const entries = (Object.entries(r.terrainCounts) as Array<[TerrainId, number]>)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    for (const [terrain, n] of entries) {
      if (y > uiH - 90) break;
      const c = TERRAIN_RGB[terrain];
      this.sdl.setDrawColor(c[0], c[1], c[2], 255);
      this.sdl.fillRect(x, y + 3, 10, 10);
      drawText(`${pretty(terrain)}: ${n}`, x + 16, y, 205, 215, 232, "small", { maxWidth: RIGHT_W - 44 });
      y += 17;
    }

    // Hover info
    const hov = ctrl.hover;
    if (hov) {
      const idx = hov.row * ctrl.preview.width + hov.col;
      const stage = ctrl.currentStage;
      const terrainName = pretty(WORLDGEN_TERRAIN_ORDER[ctrl.preview.terrain[idx] ?? 0] ?? "?");
      const parts = [
        `(${hov.col}, ${hov.row}) ${terrainName}`,
        `${ctrl.preview.riverMask[idx] ? "River " : ""}${ctrl.preview.resourceMask[idx] ? "Resource " : ""}`.trim(),
        stage?.heat ? `${stage.label}: ${(stage.heat[idx]! / 255).toFixed(2)}` : "",
      ].filter(Boolean);
      let hy = uiH - 70;
      for (const p of parts) {
        drawText(p, x, hy, 250, 250, 200, "small", { maxWidth: RIGHT_W - 24 });
        hy += 18;
      }
    }
  }

  private drawBottomBar(ctrl: WorldGenController, mapRect: WorldGenRect, uiH: number, drawText: DrawTextFn): void {
    const sdl = this.sdl;
    const y = uiH - BOTTOM_H;
    const x = mapRect.x;
    const w = mapRect.w;
    const n = ctrl.stageCount;
    const chipW = Math.floor(w / Math.max(1, n));
    for (let i = 0; i < n; i++) {
      const st = ctrl.preview.stages[i]!;
      const active = i === ctrl.stageIndex;
      const done = i < ctrl.stageIndex;
      const bg: Rgb = active ? [200, 150, 50] : done ? [44, 84, 70] : [34, 42, 58];
      this.btn(
        drawText,
        x + i * chipW,
        y + 4,
        chipW - 2,
        34,
        `${i + 1} ${st.label}`,
        { kind: "stage", index: i },
        bg,
        active ? [255, 230, 140] : [90, 110, 140],
      );
    }
    // progress sliver
    sdl.setDrawColor(90, 200, 140, 255);
    sdl.fillRect(x, y + 40, Math.floor((w * (ctrl.stageIndex + 1)) / Math.max(1, n)), 3);

    const by = y + 52;
    this.btn(drawText, x, by, 70, 28, "|< Prev", { kind: "prev" });
    this.btn(
      drawText,
      x + 76,
      by,
      90,
      28,
      ctrl.playing ? "Pause [P]" : "Play [P]",
      { kind: "toggle_play" },
      [42, 104, 68],
      [110, 190, 140],
    );
    this.btn(drawText, x + 172, by, 70, 28, "Next >|", { kind: "next" });
    this.btn(drawText, x + 248, by, 90, 28, `Speed ${ctrl.speed}x`, { kind: "cycle_speed" });
    drawText("Home/End: first/last stage", x + 350, by, 150, 160, 180, "small", {
      centerHeight: 28,
      maxWidth: Math.max(60, w - 350),
    });
  }
}
