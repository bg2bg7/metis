import { getLeadersForNation, LEADERS, type LeaderId, NATION_IDS, NATIONS, type NationId, TRAITS } from "@metis/shared";
import type { DrawTextFn } from "./city-modal";
import type { ClientController } from "./client-state";
import { SDLK_ESCAPE, SDLK_RETURN, type Sdl3Context, type SdlEvent } from "./sdl3";
import { UI_THEME } from "./ui-theme";

export type WaitingRoomHit =
  | { readonly kind: "copy_url" }
  | { readonly kind: "cycle_nation"; readonly delta: number }
  | { readonly kind: "cycle_leader"; readonly delta: number }
  | { readonly kind: "toggle_ready" }
  | { readonly kind: "start_game" }
  | { readonly kind: "cancel_lobby" }
  | { readonly kind: "leave_lobby" };

interface HitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly hit: WaitingRoomHit;
}

export type WaitingRoomAction = "none" | "leave" | "copied";

/**
 * Pre-game multiplayer waiting-room UI.
 * Displays live player roster, nation/leader pickers (`lobby_update`), Ready toggle,
 * server URL + Copy-URL button, and Host Start/Cancel or Guest Leave controls.
 */
export class WaitingRoomRenderer {
  private readonly sdl: Sdl3Context;
  private hitBoxes: HitBox[] = [];
  private copiedUntilMs = 0;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  getHitBoxes(): readonly HitBox[] {
    return this.hitBoxes;
  }

  hitTest(x: number, y: number): WaitingRoomHit | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const b = this.hitBoxes[i]!;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return b.hit;
      }
    }
    return null;
  }

  handleEvents(events: readonly SdlEvent[], controller: ClientController, serverUrl: string): WaitingRoomAction {
    let result: WaitingRoomAction = "none";
    for (const ev of events) {
      if (ev.type === "key_down") {
        if (ev.key === SDLK_ESCAPE) {
          if (controller.isHost) {
            controller.requestCancelLobby();
          }
          return "leave";
        }
        if (ev.key === SDLK_RETURN && controller.isHost && this.canHostStart(controller)) {
          controller.requestStartGame();
        }
      } else if (ev.type === "mouse_down" && ev.button === 1) {
        const hit = this.hitTest(ev.x, ev.y);
        if (!hit) continue;
        const action = this.applyHit(hit, controller, serverUrl);
        if (action !== "none") result = action;
      }
    }
    return result;
  }

  applyHit(hit: WaitingRoomHit, controller: ClientController, serverUrl: string): WaitingRoomAction {
    const selfSlot = controller.lobbyPlayers.find((p) => p.id === controller.playerId);
    switch (hit.kind) {
      case "copy_url":
        if (serverUrl && this.sdl.setClipboardText(serverUrl)) {
          this.copiedUntilMs = Date.now() + 2000;
          controller.statusMessage = `Copied server URL: ${serverUrl}`;
          controller.notifyStateChange();
          return "copied";
        }
        return "none";
      case "cycle_nation": {
        const curNation: NationId | null = selfSlot?.nationId ?? null;
        const options: (NationId | null)[] = [null, ...NATION_IDS];
        const idx = options.indexOf(curNation);
        const nextNation = options[(idx + hit.delta + options.length) % options.length] ?? null;
        const nextLeaders = nextNation ? getLeadersForNation(nextNation) : [];
        const nextLeader: LeaderId | null = nextLeaders[0]?.id ?? null;
        controller.setLobbyNationLeader(nextNation, nextLeader);
        return "none";
      }
      case "cycle_leader": {
        const curNation: NationId | null = selfSlot?.nationId ?? null;
        if (!curNation) {
          const firstNation = NATION_IDS[0]!;
          const firstLeader = getLeadersForNation(firstNation)[0]?.id ?? null;
          controller.setLobbyNationLeader(firstNation, firstLeader);
          return "none";
        }
        const leaders = getLeadersForNation(curNation);
        const options: (LeaderId | null)[] = [null, ...leaders.map((l) => l.id)];
        const idx = options.indexOf(selfSlot?.leaderId ?? null);
        const nextLeader = options[(idx + hit.delta + options.length) % options.length] ?? null;
        controller.setLobbyNationLeader(curNation, nextLeader);
        return "none";
      }
      case "toggle_ready":
        controller.setLobbyReady(!(selfSlot?.ready ?? false));
        return "none";
      case "start_game":
        if (controller.isHost && this.canHostStart(controller)) {
          controller.requestStartGame();
        }
        return "none";
      case "cancel_lobby":
        if (controller.isHost) {
          controller.requestCancelLobby();
        }
        return "leave";
      case "leave_lobby":
        return "leave";
    }
  }

  canHostStart(controller: ClientController): boolean {
    if (!controller.isHost) return false;
    const minPlayers = controller.lobbyConfig?.minPlayers ?? 2;
    if (controller.lobbyPlayers.length < minPlayers) return false;
    return controller.lobbyPlayers.every((p) => p.ready);
  }

  private drawBtn(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    bg: readonly [number, number, number],
    border: readonly [number, number, number],
    hit: WaitingRoomHit | null,
    drawText: DrawTextFn,
    padX = 12,
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(border[0], border[1], border[2], 255);
    sdl.drawRect(x, y, w, h);
    drawText(label, x + padX, y, 240, 245, 255, "small", {
      maxWidth: Math.max(20, w - padX * 2),
      centerHeight: h,
      shrinkToFit: true,
    });
    if (hit) {
      this.hitBoxes.push({ x, y, w, h, hit });
    }
  }

  render(
    controller: ClientController,
    serverUrl: string,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    present = true,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;

    sdl.setDrawColor(12, 16, 25, 255);
    sdl.clear();

    const cardW = Math.min(860, viewportW - 36);
    const cardH = Math.min(560, viewportH - 36);
    const cx = Math.floor((viewportW - cardW) / 2);
    const cy = Math.floor((viewportH - cardH) / 2);

    sdl.setDrawColor(22, 28, 42, 255);
    sdl.fillRect(cx, cy, cardW, cardH);
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
    sdl.drawRect(cx, cy, cardW, cardH);

    const roleTitle = controller.isHost ? "Multiplayer Waiting Room (Host)" : "Multiplayer Waiting Room";
    drawText(`METIS — ${roleTitle}`, cx + 22, cy + 16, 250, 235, 165);

    this.drawBtn(
      cx + cardW - 156,
      cy + 12,
      134,
      28,
      controller.isHost ? "Cancel Lobby" : "Leave Lobby",
      [78, 36, 40],
      [188, 95, 102],
      controller.isHost ? { kind: "cancel_lobby" } : { kind: "leave_lobby" },
      drawText,
      10,
    );

    sdl.setDrawColor(65, 82, 112, 255);
    sdl.drawLine(cx + 18, cy + 50, cx + cardW - 18, cy + 50);

    // Server URL + Copy URL bar
    let y = cy + 64;
    drawText("Server URL:", cx + 22, y + 4, 185, 205, 230, "small");
    sdl.setDrawColor(14, 18, 28, 255);
    sdl.fillRect(cx + 114, y, cardW - 266, 26);
    sdl.setDrawColor(72, 92, 126, 255);
    sdl.drawRect(cx + 114, y, cardW - 266, 26);
    drawText(serverUrl || "(local)", cx + 122, y, 220, 235, 255, "small", {
      maxWidth: Math.max(80, cardW - 282),
      centerHeight: 26,
    });
    const copied = Date.now() < this.copiedUntilMs;
    this.drawBtn(
      cx + cardW - 142,
      y,
      120,
      26,
      copied ? "Copied!" : "Copy URL",
      copied ? [38, 84, 52] : [46, 60, 86],
      copied ? [110, 210, 140] : [130, 165, 215],
      { kind: "copy_url" },
      drawText,
      12,
    );
    y += 38;

    // Match settings summary strip
    const cfg = controller.lobbyConfig;
    if (cfg) {
      const timerStr = cfg.turnTimerSec > 0 ? `${cfg.turnTimerSec}s` : "Off";
      const summary = `Map: ${cfg.mapScript} (${cfg.width}x${cfg.height})  |  Min Players: ${cfg.minPlayers}${cfg.maxPlayers ? `/${cfg.maxPlayers}` : ""}  |  Turns: ${cfg.maxTurns}  |  Timer: ${timerStr}  |  Spectators: ${cfg.allowSpectators ? "On" : "Off"}  |  AI Takeover: ${cfg.botTakeover ? "On" : "Off"}`;
      drawText(summary, cx + 22, y, 175, 198, 224, "small", { maxWidth: cardW - 44, shrinkToFit: true });
      y += 26;
    }

    // Player Roster header
    drawText("PLAYER ROSTER", cx + 22, y, 250, 225, 150, "small");
    y += 22;

    const rosterH = Math.max(150, cardH - (y - cy) - 150);
    sdl.setDrawColor(16, 21, 32, 255);
    sdl.fillRect(cx + 22, y, cardW - 44, rosterH);
    sdl.setDrawColor(62, 78, 108, 255);
    sdl.drawRect(cx + 22, y, cardW - 44, rosterH);

    let rowY = y + 8;
    for (const p of controller.lobbyPlayers) {
      if (rowY + 26 > y + rosterH) break;
      const isSelf = p.id === controller.playerId;
      const isHost = p.id === controller.lobbyHostPlayerId;
      if (isSelf) {
        sdl.setDrawColor(32, 46, 70, 255);
        sdl.fillRect(cx + 26, rowY, cardW - 52, 24);
      }
      const roleTag = isHost ? "[HOST]" : p.isBot ? "[BOT]" : "[HUMAN]";
      const nationName = p.nationId ? NATIONS[p.nationId].name : "Random Nation";
      const leaderName = p.leaderId ? LEADERS[p.leaderId].name : "Random Leader";
      drawText(`${roleTag} ${p.name}${isSelf ? " (You)" : ""}`, cx + 34, rowY, 240, 245, 255, "small", {
        maxWidth: 260,
        centerHeight: 24,
      });
      drawText(`${nationName} — ${leaderName}`, cx + 304, rowY, 210, 225, 245, "small", {
        maxWidth: Math.max(120, cardW - 445),
        centerHeight: 24,
      });
      const readyColor: readonly [number, number, number] = p.ready ? [118, 224, 142] : [225, 175, 95];
      drawText(
        p.ready ? "READY" : "WAITING",
        cx + cardW - 118,
        rowY,
        readyColor[0],
        readyColor[1],
        readyColor[2],
        "small",
        {
          maxWidth: 88,
          centerHeight: 24,
        },
      );
      rowY += 28;
    }

    if (controller.lobbyPlayers.length === 0) {
      drawText("Connecting to server lobby...", cx + 36, y + 14, 160, 178, 205, "small");
    }

    // Own Nation/Leader picker
    const selfSlot = controller.lobbyPlayers.find((p) => p.id === controller.playerId);
    let ctrlY = y + rosterH + 14;
    if (!controller.isSpectator) {
      const selNation = selfSlot?.nationId ? NATIONS[selfSlot.nationId] : null;
      const nationLabel = selNation
        ? `${selNation.name} (${TRAITS[selNation.traits[0]].shortLabel}/${TRAITS[selNation.traits[1]].shortLabel})`
        : "Random Nation";
      drawText("Your Nation:", cx + 22, ctrlY, 190, 208, 232, "small", { maxWidth: 96, centerHeight: 26 });
      this.drawBtn(
        cx + 122,
        ctrlY,
        28,
        26,
        "<",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_nation", delta: -1 },
        drawText,
        9,
      );
      drawText(nationLabel, cx + 156, ctrlY, 245, 235, 175, "small", { maxWidth: 220, centerHeight: 26 });
      this.drawBtn(
        cx + 382,
        ctrlY,
        28,
        26,
        ">",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_nation", delta: 1 },
        drawText,
        9,
      );

      const selLeader = selfSlot?.leaderId ? LEADERS[selfSlot.leaderId] : null;
      const leaderLabel = selLeader ? selLeader.name : "Random Leader";
      drawText("Leader:", cx + 432, ctrlY, 190, 208, 232, "small", { maxWidth: 64, centerHeight: 26 });
      this.drawBtn(
        cx + 500,
        ctrlY,
        28,
        26,
        "<",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_leader", delta: -1 },
        drawText,
        9,
      );
      drawText(leaderLabel, cx + 534, ctrlY, 210, 228, 248, "small", {
        maxWidth: Math.max(100, cardW - 596),
        centerHeight: 26,
      });
      this.drawBtn(
        cx + cardW - 50,
        ctrlY,
        28,
        26,
        ">",
        [48, 58, 78],
        [130, 155, 195],
        { kind: "cycle_leader", delta: 1 },
        drawText,
        9,
      );
      ctrlY += 38;
    }

    // Action bar: Ready toggle + Host Start button
    const isReady = selfSlot?.ready ?? false;
    if (!controller.isSpectator) {
      this.drawBtn(
        cx + 22,
        ctrlY,
        180,
        34,
        isReady ? "Ready (Click to Unready)" : "Mark Ready",
        isReady ? [40, 96, 56] : [48, 66, 98],
        isReady ? [120, 224, 145] : [135, 170, 225],
        { kind: "toggle_ready" },
        drawText,
        12,
      );
    }

    if (controller.isHost) {
      const canStart = this.canHostStart(controller);
      this.drawBtn(
        cx + cardW - 202,
        ctrlY,
        180,
        34,
        canStart ? "Start Game [Enter]" : "Waiting for Ready...",
        canStart ? [46, 112, 62] : [44, 48, 58],
        canStart ? [130, 235, 150] : [90, 98, 116],
        canStart ? { kind: "start_game" } : null,
        drawText,
        14,
      );
    }

    // Status message footer
    drawText(controller.statusMessage, cx + 22, cy + cardH - 28, 175, 196, 222, "small", {
      maxWidth: cardW - 44,
      shrinkToFit: true,
    });

    if (present) sdl.present();
  }
}
