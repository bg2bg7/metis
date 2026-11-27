import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ClientOptions } from "./client-state";

export const DEFAULT_CLIENT_OPTIONS: Readonly<ClientOptions> = {
  showTileBorders: false,
  showNationalBorders: true,
  showMinimap: true,
  transparentPlanningArrows: false,
  showMovementTrails: true,
  soundEnabled: true,
  soundVolume: 0.8,
  uiScale: 1.0,
  fullscreen: true,
};

export function clampSoundVolume(vol: number): number {
  if (!Number.isFinite(vol)) return DEFAULT_CLIENT_OPTIONS.soundVolume;
  return Math.max(0, Math.min(1, Math.round(vol * 100) / 100));
}

export function clampUiScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_CLIENT_OPTIONS.uiScale;
  const snapped = Math.round(scale * 20) / 20;
  return Math.max(0.75, Math.min(2.0, snapped));
}

export function resolveClientConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg && xdg.length > 0 ? xdg : join(homedir(), ".config");
  return join(base, "arete", "client.json");
}

function isHeadlessDummy(): boolean {
  return process.env.SDL_VIDEO_DRIVER === "dummy" || process.env.SDL_AUDIODRIVER === "dummy";
}

export function loadClientConfig(explicitPath?: string): ClientOptions {
  const defaults: ClientOptions = { ...DEFAULT_CLIENT_OPTIONS };
  if (!explicitPath && isHeadlessDummy()) {
    return defaults;
  }
  const filePath = explicitPath ?? resolveClientConfigPath();
  if (!existsSync(filePath)) {
    return defaults;
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
    return {
      showTileBorders:
        typeof raw.showTileBorders === "boolean" ? raw.showTileBorders : defaults.showTileBorders,
      showNationalBorders:
        typeof raw.showNationalBorders === "boolean" ? raw.showNationalBorders : defaults.showNationalBorders,
      showMinimap:
        typeof raw.showMinimap === "boolean" ? raw.showMinimap : defaults.showMinimap,
      transparentPlanningArrows:
        typeof raw.transparentPlanningArrows === "boolean"
          ? raw.transparentPlanningArrows
          : defaults.transparentPlanningArrows,
      showMovementTrails:
        typeof raw.showMovementTrails === "boolean"
          ? raw.showMovementTrails
          : defaults.showMovementTrails,
      soundEnabled:
        typeof raw.soundEnabled === "boolean" ? raw.soundEnabled : defaults.soundEnabled,
      soundVolume:
        typeof raw.soundVolume === "number" ? clampSoundVolume(raw.soundVolume) : defaults.soundVolume,
      uiScale:
        typeof raw.uiScale === "number" ? clampUiScale(raw.uiScale) : defaults.uiScale,
      fullscreen:
        typeof raw.fullscreen === "boolean" ? raw.fullscreen : defaults.fullscreen,
    };
  } catch {
    return defaults;
  }
}

export function saveClientConfig(options: Readonly<ClientOptions>, explicitPath?: string): boolean {
  if (!explicitPath && isHeadlessDummy()) {
    return false;
  }
  const filePath = explicitPath ?? resolveClientConfigPath();
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const payload: ClientOptions = {
      showTileBorders: Boolean(options.showTileBorders),
      showNationalBorders: Boolean(options.showNationalBorders),
      showMinimap: Boolean(options.showMinimap),
      transparentPlanningArrows: Boolean(options.transparentPlanningArrows),
      showMovementTrails: Boolean(options.showMovementTrails),
      soundEnabled: Boolean(options.soundEnabled),
      soundVolume: clampSoundVolume(options.soundVolume),
      uiScale: clampUiScale(options.uiScale),
      fullscreen: Boolean(options.fullscreen),
    };
    writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}
