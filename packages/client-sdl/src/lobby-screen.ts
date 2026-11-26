import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { DrawTextFn } from "./city-modal";
import { SDLK_BACKSPACE, SDLK_ESCAPE, SDLK_RETURN, type SdlEvent, type Sdl3Context } from "./sdl3";

export type LobbyTab = "local" | "host" | "join" | "load";
export type LobbyMapSizeId = "small" | "medium" | "large";
export type LobbyFieldId = "playerName" | "seed" | "port" | "joinUrl" | "filePath";

export const LOBBY_MAP_SIZES: Record<LobbyMapSizeId, { label: string; width: number; height: number }> = {
  small: { label: "Small (24x16)", width: 24, height: 16 },
  medium: { label: "Medium (32x22)", width: 32, height: 22 },
  large: { label: "Large (48x32)", width: 48, height: 32 },
};

export interface DiscoveredSaveFile {
  readonly name: string;
  readonly path: string;
  readonly kind: "save" | "replay";
}

export type LobbyLaunchAction =
  | {
      readonly kind: "start_local";
      readonly playerName: string;
      readonly seed: number;
      readonly width: number;
      readonly height: number;
      readonly bots: number;
    }
  | {
      readonly kind: "host_server";
      readonly playerName: string;
      readonly port: number;
      readonly totalPlayers: number;
      readonly bots: number;
      readonly seed: number;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: "join_server";
      readonly playerName: string;
      readonly url: string;
    }
  | {
      readonly kind: "load_save";
      readonly playerName: string;
      readonly path: string;
    }
  | {
      readonly kind: "open_replay";
      readonly path: string;
    };

export type LobbyHit =
  | { readonly kind: "tab"; readonly tab: LobbyTab }
  | { readonly kind: "focus"; readonly field: LobbyFieldId }
  | { readonly kind: "randomize_seed" }
  | { readonly kind: "map_size"; readonly size: LobbyMapSizeId }
  | { readonly kind: "bots_delta"; readonly delta: number }
  | { readonly kind: "total_players_delta"; readonly delta: number }
  | { readonly kind: "select_file"; readonly path: string }
  | { readonly kind: "refresh_files" }
  | { readonly kind: "launch" };

interface HitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: LobbyHit;
}

export function scanSaveDirectory(dir = "saves"): DiscoveredSaveFile[] {
  if (!existsSync(dir)) return [];
  try {
    const entries = readdirSync(dir);
    const results: DiscoveredSaveFile[] = [];
    for (const name of entries) {
      if (name.endsWith(".arete-save.json")) {
        results.push({ name, path: join(dir, name), kind: "save" });
      } else if (name.endsWith(".arete-replay.json")) {
        results.push({ name, path: join(dir, name), kind: "replay" });
      }
    }
    return results.sort((a, b) => b.name.localeCompare(a.name));
  } catch {
    return [];
  }
}

/**
 * Pure, testable state controller for the Start / Lobby screen.
 */
export class LobbyController {
  tab: LobbyTab = "local";
  focusedField: LobbyFieldId | null = null;
  playerName = "Player";
  seedText = "42";
  mapSize: LobbyMapSizeId = "medium";
  bots = 3;
  hostPortText = "7777";
  hostTotalPlayers = 2;
  hostBots = 0;
  joinUrl = "ws://127.0.0.1:7777/ws";
  filePath = "";
  saveDir = "saves";
  discoveredFiles: DiscoveredSaveFile[] = [];
  statusMessage = "Choose a game mode to begin.";

  constructor(saveDir = "saves") {
    this.saveDir = saveDir;
    this.refreshFiles();
  }

  refreshFiles(): void {
    this.discoveredFiles = scanSaveDirectory(this.saveDir);
    if (!this.filePath && this.discoveredFiles.length > 0) {
      this.filePath = this.discoveredFiles[0]!.path;
    }
  }

  setTab(tab: LobbyTab): void {
    this.tab = tab;
    this.focusedField = null;
    if (tab === "load") {
      this.refreshFiles();
    }
  }

  randomizeSeed(): void {
    this.seedText = String(Math.floor(Math.random() * 999999) + 1);
  }

  adjustBots(delta: number): void {
    if (this.tab === "local") {
      this.bots = Math.max(1, Math.min(7, this.bots + delta));
    } else if (this.tab === "host") {
      this.hostBots = Math.max(0, Math.min(this.hostTotalPlayers - 1, this.hostBots + delta));
    }
  }

  adjustTotalPlayers(delta: number): void {
    this.hostTotalPlayers = Math.max(2, Math.min(8, this.hostTotalPlayers + delta));
    if (this.hostBots >= this.hostTotalPlayers) {
      this.hostBots = this.hostTotalPlayers - 1;
    }
  }

  appendText(text: string): void {
    if (!this.focusedField || !text) return;
    switch (this.focusedField) {
      case "playerName":
        if (this.playerName.length < 24) this.playerName += text;
        break;
      case "seed": {
        const digits = text.replace(/[^0-9]/g, "");
        if (digits && this.seedText.length < 9) this.seedText += digits;
        break;
      }
      case "port": {
        const digits = text.replace(/[^0-9]/g, "");
        if (digits && this.hostPortText.length < 5) this.hostPortText += digits;
        break;
      }
      case "joinUrl":
        if (this.joinUrl.length < 96) this.joinUrl += text;
        break;
      case "filePath":
        if (this.filePath.length < 160) this.filePath += text;
        break;
    }
  }

  backspace(): void {
    if (!this.focusedField) return;
    switch (this.focusedField) {
      case "playerName":
        this.playerName = this.playerName.slice(0, -1);
        break;
      case "seed":
        this.seedText = this.seedText.slice(0, -1);
        break;
      case "port":
        this.hostPortText = this.hostPortText.slice(0, -1);
        break;
      case "joinUrl":
        this.joinUrl = this.joinUrl.slice(0, -1);
        break;
      case "filePath":
        this.filePath = this.filePath.slice(0, -1);
        break;
    }
  }

  buildLaunchAction(): LobbyLaunchAction | null {
    const name = this.playerName.trim() || "Player";
    const dims = LOBBY_MAP_SIZES[this.mapSize];
    const seed = Math.max(1, Number.parseInt(this.seedText, 10) || 42);

    if (this.tab === "local") {
      return {
        kind: "start_local",
        playerName: name,
        seed,
        width: dims.width,
        height: dims.height,
        bots: this.bots,
      };
    }

    if (this.tab === "host") {
      const port = Number.parseInt(this.hostPortText, 10);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        this.statusMessage = "Port must be between 1024 and 65535.";
        return null;
      }
      return {
        kind: "host_server",
        playerName: name,
        port,
        totalPlayers: this.hostTotalPlayers,
        bots: this.hostBots,
        seed,
        width: dims.width,
        height: dims.height,
      };
    }

    if (this.tab === "load") {
      const path = this.filePath.trim();
      if (!path) {
        this.statusMessage = "Enter or select a .arete-save.json or .arete-replay.json file.";
        return null;
      }
      if (path.endsWith(".arete-replay.json")) {
        return { kind: "open_replay", path };
      }
      return { kind: "load_save", playerName: name, path };
    }

    const url = this.joinUrl.trim();
    if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
      this.statusMessage = "Server URL must start with ws:// or wss://";
      return null;
    }
    return {
      kind: "join_server",
      playerName: name,
      url,
    };
  }

  handleHit(hit: LobbyHit): LobbyLaunchAction | null {
    switch (hit.kind) {
      case "tab":
        this.setTab(hit.tab);
        return null;
      case "focus":
        this.focusedField = hit.field;
        return null;
      case "randomize_seed":
        this.randomizeSeed();
        return null;
      case "map_size":
        this.mapSize = hit.size;
        return null;
      case "bots_delta":
        this.adjustBots(hit.delta);
        return null;
      case "total_players_delta":
        this.adjustTotalPlayers(hit.delta);
        return null;
      case "select_file":
        this.filePath = hit.path;
        return null;
      case "refresh_files":
        this.refreshFiles();
        return null;
      case "launch":
        return this.buildLaunchAction();
    }
  }

  processEvents(
    events: readonly SdlEvent[],
    renderer: LobbyRenderer,
  ): { quit: boolean; launch: LobbyLaunchAction | null } {
    for (const ev of events) {
      if (ev.type === "quit") return { quit: true, launch: null };
      if (ev.type === "text_input") {
        this.appendText(ev.text);
      } else if (ev.type === "key_down") {
        if (ev.key === SDLK_BACKSPACE) {
          this.backspace();
        } else if (ev.key === SDLK_ESCAPE) {
          this.focusedField = null;
        } else if (ev.key === SDLK_RETURN && !ev.repeat) {
          const launch = this.buildLaunchAction();
          if (launch) return { quit: false, launch };
        }
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = renderer.hitTest(ev.x, ev.y);
        if (hit) {
          const launch = this.handleHit(hit);
          if (launch) return { quit: false, launch };
        } else {
          this.focusedField = null;
        }
      }
    }
    return { quit: false, launch: null };
  }
}

export class LobbyRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: HitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): LobbyHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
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
    hit: LobbyHit,
    drawText: DrawTextFn,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 10, y + Math.floor((h - 16) / 2), 240, 245, 255);
    this.hitBoxes.push({ x, y, w, h, hit });
  }

  private drawTextField(
    x: number,
    y: number,
    w: number,
    label: string,
    value: string,
    focused: boolean,
    field: LobbyFieldId,
    drawText: DrawTextFn,
  ): void {
    drawText(label, x, y + 6, 195, 210, 232);
    const fx = x + 140;
    const fw = w - 140;
    this.sdl.setDrawColor(focused ? 34 : 20, focused ? 46 : 26, focused ? 68 : 40, 255);
    this.sdl.fillRect(fx, y, fw, 30);
    this.sdl.setDrawColor(focused ? 125 : 70, focused ? 190 : 90, focused ? 255 : 124, 255);
    this.sdl.drawRect(fx, y, fw, 30);
    drawText(focused ? `${value}_` : value, fx + 8, y + 6, 245, 248, 255);
    this.hitBoxes.push({ x: fx, y, w: fw, h: 30, hit: { kind: "focus", field } });
  }

  render(
    lobby: LobbyController,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    sdl.setDrawColor(12, 16, 25, 255);
    sdl.clear();

    const cardW = Math.min(720, viewportW - 40);
    const cardH = Math.min(510, viewportH - 40);
    const cx = Math.floor((viewportW - cardW) / 2);
    const cy = Math.floor((viewportH - cardH) / 2);

    sdl.setDrawColor(22, 28, 42, 255);
    sdl.fillRect(cx, cy, cardW, cardH);
    sdl.setDrawColor(95, 128, 180, 255);
    sdl.drawRect(cx, cy, cardW, cardH);

    drawText("ARETE — Freeciv 3.2 civ2civ3 (WeGo Edition)", cx + 22, cy + 18, 250, 235, 165);
    drawText("Native SDL3 Desktop Client", cx + 22, cy + 40, 155, 178, 210);

    // 4 Tabs
    const tabY = cy + 72;
    const tabs: Array<{ id: LobbyTab; label: string }> = [
      { id: "local", label: "New Local" },
      { id: "host", label: "Host Server" },
      { id: "join", label: "Join Server" },
      { id: "load", label: "Load / Replay" },
    ];
    const tabW = Math.floor((cardW - 40 - 6 * (tabs.length - 1)) / tabs.length);
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i]!;
      const tx = cx + 20 + i * (tabW + 6);
      const active = lobby.tab === t.id;
      this.drawBtn(
        tx,
        tabY,
        tabW,
        34,
        t.label,
        active ? [46, 74, 114] : [28, 36, 54],
        active ? [135, 195, 255] : [72, 88, 118],
        { kind: "tab", tab: t.id },
        drawText,
      );
    }

    sdl.setDrawColor(65, 82, 112, 255);
    sdl.drawLine(cx + 18, tabY + 44, cx + cardW - 18, tabY + 44);

    const formX = cx + 24;
    const formW = cardW - 48;
    let y = tabY + 60;

    if (lobby.tab !== "load") {
      this.drawTextField(
        formX,
        y,
        formW,
        "Player Name:",
        lobby.playerName,
        lobby.focusedField === "playerName",
        "playerName",
        drawText,
      );
      y += 44;
    }

    if (lobby.tab === "local" || lobby.tab === "host") {
      this.drawTextField(
        formX,
        y,
        formW - 110,
        "Map Seed:",
        lobby.seedText,
        lobby.focusedField === "seed",
        "seed",
        drawText,
      );
      this.drawBtn(
        formX + formW - 102,
        y,
        102,
        30,
        "Random",
        [44, 58, 84],
        [120, 155, 210],
        { kind: "randomize_seed" },
        drawText,
      );
      y += 44;

      drawText("Map Size:", formX, y + 6, 195, 210, 232);
      const sizes: LobbyMapSizeId[] = ["small", "medium", "large"];
      const sBtnW = Math.floor((formW - 152) / 3);
      for (let i = 0; i < sizes.length; i++) {
        const sId = sizes[i]!;
        const active = lobby.mapSize === sId;
        this.drawBtn(
          formX + 140 + i * (sBtnW + 6),
          y,
          sBtnW,
          30,
          LOBBY_MAP_SIZES[sId].label,
          active ? [46, 82, 72] : [28, 36, 52],
          active ? [115, 220, 175] : [72, 88, 118],
          { kind: "map_size", size: sId },
          drawText,
        );
      }
      y += 44;
    }

    if (lobby.tab === "local") {
      drawText("AI Opponents:", formX, y + 6, 195, 210, 232);
      this.drawBtn(formX + 140, y, 34, 30, "-", [48, 58, 78], [130, 155, 195], { kind: "bots_delta", delta: -1 }, drawText);
      drawText(`${lobby.bots} Bots`, formX + 188, y + 6, 240, 245, 255);
      this.drawBtn(formX + 266, y, 34, 30, "+", [48, 58, 78], [130, 155, 195], { kind: "bots_delta", delta: 1 }, drawText);
    } else if (lobby.tab === "host") {
      this.drawTextField(
        formX,
        y,
        290,
        "Listen Port:",
        lobby.hostPortText,
        lobby.focusedField === "port",
        "port",
        drawText,
      );
      y += 44;

      drawText("Total Players:", formX, y + 6, 195, 210, 232);
      this.drawBtn(formX + 140, y, 34, 30, "-", [48, 58, 78], [130, 155, 195], { kind: "total_players_delta", delta: -1 }, drawText);
      drawText(`${lobby.hostTotalPlayers}`, formX + 186, y + 6, 240, 245, 255);
      this.drawBtn(formX + 218, y, 34, 30, "+", [48, 58, 78], [130, 155, 195], { kind: "total_players_delta", delta: 1 }, drawText);

      drawText("Bot Fill:", formX + 280, y + 6, 195, 210, 232);
      this.drawBtn(formX + 355, y, 34, 30, "-", [48, 58, 78], [130, 155, 195], { kind: "bots_delta", delta: -1 }, drawText);
      drawText(`${lobby.hostBots}`, formX + 400, y + 6, 240, 245, 255);
      this.drawBtn(formX + 430, y, 34, 30, "+", [48, 58, 78], [130, 155, 195], { kind: "bots_delta", delta: 1 }, drawText);
    } else if (lobby.tab === "join") {
      this.drawTextField(
        formX,
        y,
        formW,
        "Server URL:",
        lobby.joinUrl,
        lobby.focusedField === "joinUrl",
        "joinUrl",
        drawText,
      );
    } else {
      // Load / Replay tab
      this.drawTextField(
        formX,
        y,
        formW - 102,
        "File Path:",
        lobby.filePath,
        lobby.focusedField === "filePath",
        "filePath",
        drawText,
      );
      this.drawBtn(
        formX + formW - 94,
        y,
        94,
        30,
        "Refresh",
        [44, 58, 84],
        [120, 155, 210],
        { kind: "refresh_files" },
        drawText,
      );
      y += 42;
      drawText(`Discovered in ./${lobby.saveDir} (click to select):`, formX, y, 165, 190, 222);
      y += 24;
      const visibleFiles = lobby.discoveredFiles.slice(0, 6);
      if (visibleFiles.length === 0) {
        drawText("No .arete-save.json or .arete-replay.json files found yet.", formX, y + 6, 140, 155, 180);
      } else {
        for (const f of visibleFiles) {
          const selected = lobby.filePath === f.path;
          const tag = f.kind === "replay" ? "[REPLAY] " : "[SAVE]   ";
          this.drawBtn(
            formX,
            y,
            formW,
            28,
            `${tag}${f.name}`,
            selected ? [46, 82, 118] : [26, 34, 48],
            selected ? [135, 200, 255] : [64, 80, 108],
            { kind: "select_file", path: f.path },
            drawText,
          );
          y += 32;
        }
      }
    }

    // Launch button
    const launchLabel =
      lobby.tab === "local"
        ? "Start Local Game [Enter]"
        : lobby.tab === "host"
          ? "Host & Join Server [Enter]"
          : lobby.tab === "join"
            ? "Connect to Server [Enter]"
            : lobby.filePath.endsWith(".arete-replay.json")
              ? "Open Replay Viewer [Enter]"
              : "Load Saved Game [Enter]";
    this.drawBtn(
      cx + cardW - 262,
      cy + cardH - 58,
      240,
      38,
      launchLabel,
      [42, 108, 66],
      [125, 230, 155],
      { kind: "launch" },
      drawText,
    );

    drawText(lobby.statusMessage, cx + 24, cy + cardH - 48, 245, 215, 130);
    sdl.present();
  }
}
