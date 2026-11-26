import type { DiplomaticState, PlayerView, TreatyClause } from "@arete/engine";
import { GOVERNMENTS, LEADERS, NATIONS, TRAITS } from "@arete/shared";
import type { DrawTextFn } from "./city-modal";
import type { Sdl3Context } from "./sdl3";

export type DiploModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "propose"; readonly toPlayerId: number; readonly clauses: readonly TreatyClause[] }
  | { readonly kind: "respond"; readonly treatyId: number; readonly accept: boolean }
  | { readonly kind: "declare_war"; readonly targetPlayerId: number };

export interface DiploModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: DiploModalHit;
}

function stateLabel(state: DiplomaticState, turnsLeft: number): { text: string; color: [number, number, number] } {
  switch (state) {
    case "no_contact":
      return { text: "NO CONTACT", color: [130, 140, 155] };
    case "war":
      return { text: "WAR", color: [245, 95, 95] };
    case "cease_fire":
      return { text: `CEASE-FIRE (${turnsLeft}t)`, color: [245, 210, 100] };
    case "armistice":
      return { text: `ARMISTICE (${turnsLeft}t)`, color: [175, 225, 140] };
    case "peace":
      return { text: "PEACE", color: [105, 225, 145] };
    case "alliance":
      return { text: "ALLIANCE", color: [110, 200, 255] };
  }
}

function describeClause(c: TreatyClause): string {
  switch (c.kind) {
    case "cease_fire":
      return "Cease-Fire";
    case "peace":
      return "Peace";
    case "alliance":
      return "Alliance";
    case "embassy":
      return "Embassy";
    case "shared_vision":
      return "Vision";
    case "map":
      return "Maps";
    case "gold":
      return `${c.amount}g`;
    case "tech":
      return `Tech:${c.techId}`;
  }
}

export class DiploModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: DiploModalHitBox[] = [];

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  hitTest(x: number, y: number): DiploModalHit | null {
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
    action: DiploModalHit,
    drawText: DrawTextFn,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 6, y + 3, 240, 245, 255);
    this.hitBoxes.push({ x, y, w, h, action });
  }

  render(
    view: PlayerView,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const selfId = view.self.id;

    sdl.setDrawColor(6, 10, 16, 185);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const modalW = Math.min(920, viewportW - 40);
    const modalH = Math.min(590, viewportH - 40);
    const mx = Math.floor((viewportW - modalW) / 2);
    const my = Math.floor((viewportH - modalH) / 2);

    sdl.setDrawColor(22, 28, 40, 252);
    sdl.fillRect(mx, my, modalW, modalH);
    sdl.setDrawColor(100, 130, 180, 255);
    sdl.drawRect(mx, my, modalW, modalH);

    drawText("Diplomacy & Foreign Nations", mx + 18, my + 14, 250, 245, 210);

    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 10;
    this.drawBtn(closeX, closeY, closeW, 28, "Close [Esc]", [110, 42, 46], [220, 120, 125], { kind: "close" }, drawText);

    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, my + 46, mx + modalW - 14, my + 46);

    // Contacted Nations list
    let y = my + 56;
    drawText("CONTACTED CIVILIZATIONS", mx + 18, y, 255, 220, 120);
    y += 24;

    const contacted = view.diplomacy.filter((d) => d.state !== "no_contact");
    if (contacted.length === 0) {
      drawText("No foreign civilizations met yet. Explore the map to make first contact.", mx + 18, y + 6, 165, 180, 200);
      y += 40;
    } else {
      for (const d of contacted) {
        if (y + 68 > my + modalH - 180) break;
        const pInfo = view.players.find((p) => p.id === d.playerId);
        const nation = pInfo?.nationId ? NATIONS[pInfo.nationId] : null;
        const leader = pInfo?.leaderId ? LEADERS[pInfo.leaderId] : null;
        const traitSummary = nation
          ? `[${TRAITS[nation.traits[0]].shortLabel}/${TRAITS[nation.traits[1]].shortLabel}]`
          : "";
        const displayName = nation
          ? `${nation.name}${leader ? ` (${leader.name})` : ""} ${traitSummary}`
          : pInfo?.name ?? `Player ${d.playerId}`;
        const st = stateLabel(d.state, d.turnsLeft);

        sdl.setDrawColor(28, 36, 52, 255);
        sdl.fillRect(mx + 18, y, modalW - 36, 62);
        sdl.setDrawColor(65, 82, 115, 255);
        sdl.drawRect(mx + 18, y, modalW - 36, 62);

        const scoreTag = pInfo ? `Score:${pInfo.score} Cul:${pInfo.culture}` : "";
        drawText(`${displayName}${pInfo && !pInfo.alive ? " (Eliminated)" : ""}`, mx + 28, y + 6, 245, 245, 250);
        drawText(st.text, mx + 285, y + 6, st.color[0], st.color[1], st.color[2]);

        const flags = [
          scoreTag || null,
          d.hasEmbassy ? "Embassy" : null,
          d.weShareVision || d.theyShareVision ? "Vision" : null,
        ].filter(Boolean).join(" | ");
        if (flags) {
          drawText(flags, mx + 410, y + 6, 150, 215, 245);
        }

        if (d.embassyIntel) {
          const intel = d.embassyIntel;
          drawText(
            `Intel: ${GOVERNMENTS[intel.government].name} | Gold: ${intel.gold} | Cities: ${intel.cityCount} | Culture: ${intel.culture} | Techs: ${intel.knownTechs.length}`,
            mx + 28,
            y + 34,
            175,
            210,
            225,
          );
        } else {
          drawText("No embassy — establish via treaty or Explorer [E] for intel & Tech Leakage", mx + 28, y + 34, 135, 150, 170);
        }

        // Quick-propose buttons on the right
        if (pInfo?.alive) {
          let bx = mx + modalW - 24;
          const by = y + 6;
          const addRightBtn = (label: string, w: number, bg: [number, number, number], border: [number, number, number], action: DiploModalHit) => {
            bx -= w + 6;
            this.drawBtn(bx, by, w, 22, label, bg, border, action, drawText);
          };

          if (d.state !== "war") {
            addRightBtn("War", 44, [110, 38, 42], [225, 110, 110], { kind: "declare_war", targetPlayerId: d.playerId });
          }
          if (d.state === "peace") {
            addRightBtn("Alliance", 70, [38, 66, 98], [110, 185, 245], {
              kind: "propose",
              toPlayerId: d.playerId,
              clauses: [{ kind: "alliance" }],
            });
          }
          if (d.state === "war" || d.state === "cease_fire") {
            addRightBtn("Peace", 58, [36, 78, 56], [110, 220, 150], {
              kind: "propose",
              toPlayerId: d.playerId,
              clauses: [{ kind: "peace" }],
            });
          }
          if (d.state === "war") {
            addRightBtn("Cease-Fire", 86, [78, 68, 36], [235, 200, 100], {
              kind: "propose",
              toPlayerId: d.playerId,
              clauses: [{ kind: "cease_fire" }],
            });
          }
          if (!d.hasEmbassy) {
            addRightBtn("Embassy", 74, [52, 48, 82], [160, 145, 230], {
              kind: "propose",
              toPlayerId: d.playerId,
              clauses: [
                { kind: "embassy", fromPlayerId: d.playerId, toPlayerId: selfId },
                { kind: "embassy", fromPlayerId: selfId, toPlayerId: d.playerId },
              ],
            });
          }
          addRightBtn("Maps", 50, [44, 58, 74], [130, 165, 205], {
            kind: "propose",
            toPlayerId: d.playerId,
            clauses: [
              { kind: "map", fromPlayerId: selfId, toPlayerId: d.playerId },
              { kind: "map", fromPlayerId: d.playerId, toPlayerId: selfId },
            ],
          });
        }

        y += 68;
      }
    }

    // Pending Treaty Proposals panel at bottom
    const treatyY = my + modalH - 168;
    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, treatyY - 8, mx + modalW - 14, treatyY - 8);
    drawText(`PENDING TREATY PROPOSALS (${view.treaties.length})`, mx + 18, treatyY, 255, 220, 120);

    let ty = treatyY + 24;
    if (view.treaties.length === 0) {
      drawText("No active proposals. Click a quick-offer button above to send a treaty proposal.", mx + 18, ty + 4, 155, 175, 195);
    } else {
      for (const tr of view.treaties) {
        if (ty + 30 > my + modalH - 10) break;
        const isIncoming = tr.toPlayerId === selfId;
        const otherId = isIncoming ? tr.fromPlayerId : tr.toPlayerId;
        const otherName = view.players.find((p) => p.id === otherId)?.name ?? `Player ${otherId}`;
        const clauseSummary = tr.clauses.map(describeClause).join(" + ");

        sdl.setDrawColor(isIncoming ? 36 : 28, isIncoming ? 48 : 34, isIncoming ? 66 : 48, 255);
        sdl.fillRect(mx + 18, ty, modalW - 36, 28);
        drawText(
          `${isIncoming ? "FROM" : "TO"} ${otherName}: ${clauseSummary}`,
          mx + 26,
          ty + 5,
          isIncoming ? 245 : 200,
          isIncoming ? 240 : 215,
          isIncoming ? 190 : 235,
        );

        if (isIncoming) {
          this.drawBtn(mx + modalW - 172, ty + 3, 72, 22, "Accept", [40, 95, 58], [120, 225, 150], { kind: "respond", treatyId: tr.id, accept: true }, drawText);
          this.drawBtn(mx + modalW - 94, ty + 3, 70, 22, "Reject", [108, 42, 46], [225, 120, 125], { kind: "respond", treatyId: tr.id, accept: false }, drawText);
        } else {
          this.drawBtn(mx + modalW - 94, ty + 3, 70, 22, "Cancel", [82, 48, 52], [190, 130, 135], { kind: "respond", treatyId: tr.id, accept: false }, drawText);
        }

        ty += 32;
      }
    }
  }
}
