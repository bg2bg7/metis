import type { DiplomaticState, PlayerView, TreatyClause } from "@metis/engine";
import {
  ATTITUDE_TIER_COLORS,
  ATTITUDE_TIER_LABELS,
  attitudeTierToGreetingTrigger,
  type CivilopediaRef,
  type DialogueTrigger,
  GOVERNMENTS,
  getLeaderDialogue,
  LEADERS,
  NATIONS,
  TRAITS,
} from "@metis/shared";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, drawModalFrame, measureText, wrapTextToWidth } from "./ui-theme";

export type DiploModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "select_player"; readonly playerId: number }
  | { readonly kind: "propose"; readonly toPlayerId: number; readonly clauses: readonly TreatyClause[] }
  | { readonly kind: "respond"; readonly treatyId: number; readonly accept: boolean }
  | { readonly kind: "declare_war"; readonly targetPlayerId: number }
  | { readonly kind: "pedia"; readonly ref: CivilopediaRef };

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

function formatSignedScore(score: number): string {
  return score > 0 ? `+${score}` : `${score}`;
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
    drawText(label, x + 4, y, 240, 245, 255, "small", {
      maxWidth: Math.max(8, w - 8),
      align: "center",
      centerHeight: h,
    });
    this.hitBoxes.push({ x, y, w, h, action });
  }

  render(
    view: PlayerView,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    selectedPlayerId: number | null = null,
    lastDiploEvents?: ReadonlyMap<number, { readonly trigger: DialogueTrigger; readonly turn: number }>,
  ): void {
    this.hitBoxes = [];
    const sdl = this.sdl;
    const selfId = view.self.id;

    const { mx, my, modalW, modalH } = drawModalFrame(
      sdl,
      viewportW,
      viewportH,
      1480,
      920,
      "Diplomacy & Foreign Leaders",
      drawText,
    );

    const closeW = 104;
    const closeX = mx + modalW - closeW - 14;
    const closeY = my + 10;
    this.drawBtn(
      closeX,
      closeY,
      closeW,
      28,
      "Close [Esc]",
      [110, 42, 46],
      [220, 120, 125],
      { kind: "close" },
      drawText,
    );

    const treatyH = 148;
    const bodyY = my + 54;
    const bodyH = modalH - 54 - treatyH - 12;

    const contacted = view.diplomacy.filter((d) => d.state !== "no_contact");
    if (contacted.length === 0) {
      drawText(
        "No foreign civilizations met yet. Explore the map to make first contact.",
        mx + 22,
        bodyY + 18,
        165,
        180,
        200,
      );
    } else {
      // Master-detail split layout
      const leftW = Math.min(340, Math.max(230, Math.floor(modalW * 0.26)));
      const leftX = mx + 16;
      const rightX = leftX + leftW + 14;
      const rightW = modalW - leftW - 46;

      // Resolve active selected foreign player
      const activeDiplo = contacted.find((d) => d.playerId === selectedPlayerId) ?? contacted[0]!;

      // --- Left Panel: Contacted Nations List ---
      drawText("CONTACTED NATIONS", leftX, bodyY, 255, 220, 120);
      let rowY = bodyY + 24;
      const rowH = 54;

      for (const d of contacted) {
        if (rowY + rowH > bodyY + bodyH) break;
        const pInfo = view.players.find((p) => p.id === d.playerId);
        const nation = pInfo?.nationId ? NATIONS[pInfo.nationId] : null;
        const leader = pInfo?.leaderId ? LEADERS[pInfo.leaderId] : null;
        const isSelected = d.playerId === activeDiplo.playerId;

        sdl.setDrawColor(isSelected ? 38 : 26, isSelected ? 52 : 34, isSelected ? 76 : 48, 255);
        sdl.fillRect(leftX, rowY, leftW, rowH - 4);
        sdl.setDrawColor(isSelected ? 130 : 62, isSelected ? 185 : 78, isSelected ? 245 : 108, 255);
        sdl.drawRect(leftX, rowY, leftW, rowH - 4);

        // Nation color swatch
        const sw = nation?.color ?? [140, 160, 185];
        sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
        sdl.fillRect(leftX + 5, rowY + 6, 6, rowH - 16);

        const titleName = nation
          ? `${nation.name}${leader ? ` — ${leader.name}` : ""}`
          : (pInfo?.name ?? `Player ${d.playerId}`);
        drawText(`${titleName}${pInfo && !pInfo.alive ? " (Elim)" : ""}`, leftX + 16, rowY + 5, 245, 245, 250, "body", {
          maxWidth: Math.max(40, leftW - 24),
          shrinkToFit: true,
        });

        const attColor = ATTITUDE_TIER_COLORS[d.attitude.tier];
        const attLabel = `${ATTITUDE_TIER_LABELS[d.attitude.tier]} (${formatSignedScore(d.attitude.score)})`;
        const attW = Math.min(126, Math.ceil(measureText(drawText, attLabel, "small").w) + 6);
        const st = stateLabel(d.state, d.turnsLeft);
        drawText(st.text, leftX + 16, rowY + 27, st.color[0], st.color[1], st.color[2], "small", {
          maxWidth: Math.max(40, leftW - attW - 24),
        });
        drawText(attLabel, leftX + leftW - attW - 6, rowY + 27, attColor[0], attColor[1], attColor[2], "small", {
          maxWidth: attW,
          align: "right",
        });

        this.hitBoxes.push({
          x: leftX,
          y: rowY,
          w: leftW,
          h: rowH - 4,
          action: { kind: "select_player", playerId: d.playerId },
        });
        rowY += rowH;
      }

      // --- Right Panel: Selected Leader Detail, Dialogue & Attitude Breakdown ---
      const pInfo = view.players.find((p) => p.id === activeDiplo.playerId);
      const nation = pInfo?.nationId ? NATIONS[pInfo.nationId] : null;
      const leader = pInfo?.leaderId ? LEADERS[pInfo.leaderId] : null;

      sdl.setDrawColor(24, 32, 46, 255);
      sdl.fillRect(rightX, bodyY, rightW, bodyH);
      sdl.setDrawColor(72, 92, 128, 255);
      sdl.drawRect(rightX, bodyY, rightW, bodyH);

      let dy = bodyY + 12;

      // Leader & Nation Header
      const sw = nation?.color ?? [140, 160, 185];
      sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
      sdl.fillRect(rightX + 12, dy, 10, 38);

      const headerTitle = leader
        ? `${leader.title} ${leader.name} of ${nation?.name ?? pInfo?.name ?? "Unknown"}`
        : nation
          ? `${nation.name} (${pInfo?.name ?? `Player ${activeDiplo.playerId}`})`
          : (pInfo?.name ?? `Player ${activeDiplo.playerId}`);
      // Compact [?] Civilopedia links for Leader / Nation
      let infoBtnX = rightX + rightW - 14;
      if (nation) {
        infoBtnX -= 76;
        this.drawBtn(
          infoBtnX,
          dy,
          76,
          22,
          "Nation [?]",
          [38, 54, 82],
          [115, 160, 225],
          { kind: "pedia", ref: { category: "nations", id: nation.id } },
          drawText,
        );
        infoBtnX -= 6;
      }
      if (leader) {
        infoBtnX -= 78;
        this.drawBtn(
          infoBtnX,
          dy,
          78,
          22,
          "Leader [?]",
          [38, 54, 82],
          [115, 160, 225],
          { kind: "pedia", ref: { category: "leaders", id: leader.id } },
          drawText,
        );
      }

      drawText(headerTitle, rightX + 30, dy, 250, 245, 215, "body", {
        maxWidth: Math.max(80, infoBtnX - (rightX + 36)),
        shrinkToFit: true,
      });

      const traitLine = [
        nation ? `[${TRAITS[nation.traits[0]].name} / ${TRAITS[nation.traits[1]].name}]` : null,
        leader ? leader.personality.archetype : null,
        pInfo ? `Score: ${pInfo.score} | Culture: ${pInfo.culture}` : null,
      ]
        .filter(Boolean)
        .join("  •  ");
      drawText(traitLine, rightX + 30, dy + 22, 165, 200, 230, "small", {
        maxWidth: Math.max(80, rightW - 44),
      });
      dy += 48;

      // Contextual Leader Dialogue Speech Box
      const recentEv = lastDiploEvents?.get(activeDiplo.playerId);
      const activeTrigger: DialogueTrigger =
        recentEv && view.turn - recentEv.turn <= 2
          ? recentEv.trigger
          : attitudeTierToGreetingTrigger(activeDiplo.attitude.tier);
      const quote = `"${getLeaderDialogue(pInfo?.leaderId, activeTrigger)}"`;
      const quoteLines = wrapTextToWidth(drawText, quote, Math.max(120, rightW - 44), "small").slice(0, 3);
      const boxH = Math.max(46, quoteLines.length * 18 + 16);

      sdl.setDrawColor(32, 42, 60, 255);
      sdl.fillRect(rightX + 12, dy, rightW - 24, boxH);
      sdl.setDrawColor(95, 118, 155, 255);
      sdl.drawRect(rightX + 12, dy, rightW - 24, boxH);

      let qy = dy + 8;
      for (const line of quoteLines) {
        drawText(line, rightX + 20, qy, 242, 236, 205, "small", { maxWidth: rightW - 40 });
        qy += 18;
      }
      dy += boxH + 12;

      // Civ 4-Style Attitude Tier & Transparent +/- Modifier Breakdown
      const attColor = ATTITUDE_TIER_COLORS[activeDiplo.attitude.tier];
      const st = stateLabel(activeDiplo.state, activeDiplo.turnsLeft);
      const statusText = `STATUS: ${st.text}`;
      const statusW = Math.min(200, Math.ceil(measureText(drawText, statusText, "small").w) + 8);
      drawText(
        `ATTITUDE: ${ATTITUDE_TIER_LABELS[activeDiplo.attitude.tier].toUpperCase()} (${formatSignedScore(activeDiplo.attitude.score)})`,
        rightX + 14,
        dy,
        attColor[0],
        attColor[1],
        attColor[2],
        "body",
        { maxWidth: Math.max(100, rightW - statusW - 32), shrinkToFit: true },
      );
      drawText(statusText, rightX + rightW - statusW - 14, dy + 1, st.color[0], st.color[1], st.color[2], "small", {
        maxWidth: statusW,
        align: "right",
      });
      dy += 22;

      const maxModY = bodyY + bodyH - 96;
      if (activeDiplo.attitude.modifiers.length === 0) {
        drawText("No active diplomatic modifiers yet.", rightX + 18, dy, 150, 165, 185, "small", {
          maxWidth: rightW - 32,
        });
        dy += 18;
      } else {
        for (const mod of activeDiplo.attitude.modifiers) {
          if (dy + 18 > maxModY) break;
          const isPos = mod.delta > 0;
          const r = isPos ? 115 : 245;
          const g = isPos ? 230 : 115;
          const b = isPos ? 140 : 115;
          drawText(`${formatSignedScore(mod.delta)}: ${mod.label}`, rightX + 18, dy, r, g, b, "small", {
            maxWidth: rightW - 32,
          });
          dy += 18;
        }
      }

      // Embassy Intel strip near bottom of right panel
      const intelY = bodyY + bodyH - 76;
      sdl.setDrawColor(55, 70, 98, 255);
      sdl.drawLine(rightX + 12, intelY - 6, rightX + rightW - 12, intelY - 6);
      if (activeDiplo.embassyIntel) {
        const intel = activeDiplo.embassyIntel;
        drawText(
          `Embassy Intel: ${GOVERNMENTS[intel.government].name} | Gold: ${intel.gold} | Cities: ${intel.cityCount} | Techs: ${intel.knownTechs.length}`,
          rightX + 14,
          intelY,
          170,
          215,
          235,
          "small",
          { maxWidth: rightW - 28 },
        );
      } else {
        drawText(
          "No embassy — propose Mutual Embassy below or send an Explorer [E] for intel & Tech Leakage.",
          rightX + 14,
          intelY,
          140,
          155,
          175,
          "small",
          { maxWidth: rightW - 28 },
        );
      }

      // Quick-propose buttons along bottom of right panel
      if (pInfo?.alive) {
        let bx = rightX + 14;
        const by = bodyY + bodyH - 40;
        const addBtn = (
          label: string,
          w: number,
          bg: [number, number, number],
          border: [number, number, number],
          action: DiploModalHit,
        ) => {
          if (bx + w > rightX + rightW - 10) return;
          this.drawBtn(bx, by, w, 26, label, bg, border, action, drawText);
          bx += w + 8;
        };

        if (activeDiplo.state === "war") {
          addBtn("Cease-Fire", 88, [78, 68, 36], [235, 200, 100], {
            kind: "propose",
            toPlayerId: activeDiplo.playerId,
            clauses: [{ kind: "cease_fire" }],
          });
        }
        if (activeDiplo.state === "war" || activeDiplo.state === "cease_fire") {
          addBtn("Peace", 62, [36, 78, 56], [110, 220, 150], {
            kind: "propose",
            toPlayerId: activeDiplo.playerId,
            clauses: [{ kind: "peace" }],
          });
        }
        if (activeDiplo.state === "peace") {
          addBtn("Alliance", 74, [38, 66, 98], [110, 185, 245], {
            kind: "propose",
            toPlayerId: activeDiplo.playerId,
            clauses: [{ kind: "alliance" }],
          });
        }
        if (!activeDiplo.hasEmbassy) {
          addBtn("Embassy", 78, [52, 48, 82], [160, 145, 230], {
            kind: "propose",
            toPlayerId: activeDiplo.playerId,
            clauses: [
              { kind: "embassy", fromPlayerId: activeDiplo.playerId, toPlayerId: selfId },
              { kind: "embassy", fromPlayerId: selfId, toPlayerId: activeDiplo.playerId },
            ],
          });
        }
        addBtn("Maps", 56, [44, 58, 74], [130, 165, 205], {
          kind: "propose",
          toPlayerId: activeDiplo.playerId,
          clauses: [
            { kind: "map", fromPlayerId: selfId, toPlayerId: activeDiplo.playerId },
            { kind: "map", fromPlayerId: activeDiplo.playerId, toPlayerId: selfId },
          ],
        });
        if (activeDiplo.state !== "war") {
          addBtn("Declare War", 96, [110, 38, 42], [225, 110, 110], {
            kind: "declare_war",
            targetPlayerId: activeDiplo.playerId,
          });
        }
      }
    }

    // Pending Treaty Proposals panel at bottom
    const treatyY = my + modalH - treatyH;
    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, treatyY - 8, mx + modalW - 14, treatyY - 8);
    drawText(`PENDING TREATY PROPOSALS (${view.treaties.length})`, mx + 18, treatyY, 255, 220, 120);

    let ty = treatyY + 24;
    if (view.treaties.length === 0) {
      drawText(
        "No active proposals. Select a foreign leader above to negotiate treaties.",
        mx + 18,
        ty + 4,
        155,
        175,
        195,
      );
    } else {
      for (const tr of view.treaties) {
        if (ty + 30 > my + modalH - 8) break;
        const isIncoming = tr.toPlayerId === selfId;
        const otherId = isIncoming ? tr.fromPlayerId : tr.toPlayerId;
        const otherInfo = view.players.find((p) => p.id === otherId);
        const otherNation = otherInfo?.nationId ? NATIONS[otherInfo.nationId].name : null;
        const otherLeader = otherInfo?.leaderId ? LEADERS[otherInfo.leaderId].name : null;
        const otherName = otherNation
          ? `${otherNation}${otherLeader ? ` (${otherLeader})` : ""}`
          : (otherInfo?.name ?? `Player ${otherId}`);
        const clauseSummary = tr.clauses.map(describeClause).join(" + ");

        sdl.setDrawColor(isIncoming ? 36 : 28, isIncoming ? 48 : 34, isIncoming ? 66 : 48, 255);
        sdl.fillRect(mx + 18, ty, modalW - 36, 28);
        const treatyTextMaxW = Math.max(100, (isIncoming ? mx + modalW - 178 : mx + modalW - 100) - (mx + 26));
        drawText(
          `${isIncoming ? "FROM" : "TO"} ${otherName}: ${clauseSummary}`,
          mx + 26,
          ty,
          isIncoming ? 245 : 200,
          isIncoming ? 240 : 215,
          isIncoming ? 190 : 235,
          "small",
          { maxWidth: treatyTextMaxW, centerHeight: 28 },
        );

        if (isIncoming) {
          this.drawBtn(
            mx + modalW - 172,
            ty + 3,
            72,
            22,
            "Accept",
            [40, 95, 58],
            [120, 225, 150],
            { kind: "respond", treatyId: tr.id, accept: true },
            drawText,
          );
          this.drawBtn(
            mx + modalW - 94,
            ty + 3,
            70,
            22,
            "Reject",
            [108, 42, 46],
            [225, 120, 125],
            { kind: "respond", treatyId: tr.id, accept: false },
            drawText,
          );
        } else {
          this.drawBtn(
            mx + modalW - 94,
            ty + 3,
            70,
            22,
            "Cancel",
            [82, 48, 52],
            [190, 130, 135],
            { kind: "respond", treatyId: tr.id, accept: false },
            drawText,
          );
        }

        ty += 32;
      }
    }
  }
}
