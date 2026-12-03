import type { DiplomaticPlayerView, DiplomaticState, PlayerView, TreatyClause, TurnOrders } from "@metis/engine";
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
  TECHS,
  type TechId,
  TRAITS,
} from "@metis/shared";
import { FocusNavState } from "./focus-nav";
import type { Sdl3Context } from "./sdl3";
import { type DrawTextFn, drawModalFrame, measureText, wrapTextToWidth } from "./ui-theme";

export type DiploModalHit =
  | { readonly kind: "close" }
  | { readonly kind: "select_player"; readonly playerId: number }
  | { readonly kind: "propose"; readonly toPlayerId: number; readonly clauses: readonly TreatyClause[] }
  | { readonly kind: "respond"; readonly treatyId: number; readonly accept: boolean }
  | { readonly kind: "request_declare_war"; readonly targetPlayerId: number }
  | { readonly kind: "confirm_declare_war"; readonly targetPlayerId: number }
  | { readonly kind: "cancel_declare_war" }
  | { readonly kind: "cancel_open_borders"; readonly targetPlayerId: number }
  | { readonly kind: "remove_queued_proposal"; readonly index: number }
  | { readonly kind: "remove_queued_war"; readonly targetPlayerId: number }
  | { readonly kind: "remove_queued_cancel_ob"; readonly targetPlayerId: number }
  | { readonly kind: "open_composer" }
  | { readonly kind: "close_composer" }
  | { readonly kind: "composer_clear" }
  | {
      readonly kind: "composer_toggle_bilateral";
      readonly pact: "cease_fire" | "peace" | "alliance" | "open_borders" | "embassy" | "map" | "shared_vision";
    }
  | { readonly kind: "composer_adjust_gold"; readonly side: "offer" | "demand"; readonly delta: number }
  | { readonly kind: "composer_adjust_gpt"; readonly side: "offer" | "demand"; readonly delta: number }
  | { readonly kind: "composer_toggle_tech"; readonly side: "offer" | "demand"; readonly techId: TechId }
  | { readonly kind: "composer_toggle_city"; readonly side: "offer" | "demand"; readonly cityId: number }
  | { readonly kind: "composer_submit"; readonly toPlayerId: number }
  | { readonly kind: "pedia"; readonly ref: CivilopediaRef };

export interface DiploModalHitBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: DiploModalHit;
}

interface ScrollRegion {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly maxScroll: number;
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

export function describeClause(c: TreatyClause, view?: PlayerView): string {
  const selfId = view?.self.id;
  const dirTag = (fromId: number): string => {
    if (selfId === undefined) return "";
    return fromId === selfId ? "Give " : "Get ";
  };
  switch (c.kind) {
    case "cease_fire":
      return "Cease-Fire";
    case "peace":
      return "Peace";
    case "alliance":
      return "Alliance";
    case "open_borders":
      return "Open Borders";
    case "embassy":
      return `${dirTag(c.fromPlayerId)}Embassy`;
    case "shared_vision":
      return `${dirTag(c.fromPlayerId)}Vision`;
    case "map":
      return `${dirTag(c.fromPlayerId)}Maps`;
    case "gold":
      return `${dirTag(c.fromPlayerId)}${c.amount}g`;
    case "gold_per_turn":
      return `${dirTag(c.fromPlayerId)}${c.amountPerTurn}g/t (20t)`;
    case "tech":
      return `${dirTag(c.fromPlayerId)}${TECHS[c.techId]?.name ?? c.techId}`;
    case "city": {
      const cityName =
        view?.cities.find((ct) => ct.id === c.cityId)?.name ??
        view?.diplomacy.flatMap((d) => d.tradableCitiesFromOther ?? []).find((ct) => ct.id === c.cityId)?.name ??
        `City #${c.cityId}`;
      return `${dirTag(c.fromPlayerId)}City:${cityName}`;
    }
  }
}

function formatSignedScore(score: number): string {
  return score > 0 ? `+${score}` : `${score}`;
}

function formatPlayerLabel(view: PlayerView, playerId: number): string {
  const info = view.players.find((p) => p.id === playerId);
  const nation = info?.nationId ? NATIONS[info.nationId].name : null;
  const leader = info?.leaderId ? LEADERS[info.leaderId].name : null;
  if (nation) return `${nation}${leader ? ` (${leader})` : ""}`;
  return info?.name ?? `Player ${playerId}`;
}

export class DiploModalRenderer {
  private readonly sdl: Sdl3Context;
  hitBoxes: DiploModalHitBox[] = [];
  readonly focus = new FocusNavState();

  mode: "detail" | "composer" = "detail";
  confirmDeclareWarTargetId: number | null = null;
  nationScroll = 0;
  treatyScroll = 0;
  composerOfferScroll = 0;
  composerDemandScroll = 0;
  private composerPartnerId: number | null = null;
  private draftClauses: TreatyClause[] = [];

  private nationRegion: ScrollRegion | null = null;
  private treatyRegion: ScrollRegion | null = null;
  private offerRegion: ScrollRegion | null = null;
  private demandRegion: ScrollRegion | null = null;

  constructor(sdl: Sdl3Context) {
    this.sdl = sdl;
  }

  resetTransientState(): void {
    this.mode = "detail";
    this.confirmDeclareWarTargetId = null;
    this.nationScroll = 0;
    this.treatyScroll = 0;
    this.composerOfferScroll = 0;
    this.composerDemandScroll = 0;
    this.draftClauses = [];
    this.composerPartnerId = null;
    this.focus.reset();
  }

  getComposerClauses(): readonly TreatyClause[] {
    return this.draftClauses;
  }

  syncPartner(partnerId: number | null): void {
    if (this.composerPartnerId !== partnerId) {
      this.composerPartnerId = partnerId;
      this.draftClauses = [];
      this.composerOfferScroll = 0;
      this.composerDemandScroll = 0;
      this.confirmDeclareWarTargetId = null;
    }
  }

  private hasBilateralPact(
    pact: "cease_fire" | "peace" | "alliance" | "open_borders" | "embassy" | "map" | "shared_vision",
  ): boolean {
    return this.draftClauses.some((c) => c.kind === pact);
  }

  toggleBilateralPact(
    pact: "cease_fire" | "peace" | "alliance" | "open_borders" | "embassy" | "map" | "shared_vision",
    selfId: number,
    partnerId: number,
  ): void {
    if (this.hasBilateralPact(pact)) {
      this.draftClauses = this.draftClauses.filter((c) => c.kind !== pact);
      return;
    }
    if (pact === "cease_fire" || pact === "peace" || pact === "alliance") {
      this.draftClauses = this.draftClauses.filter(
        (c) => c.kind !== "cease_fire" && c.kind !== "peace" && c.kind !== "alliance",
      );
      this.draftClauses.push({ kind: pact });
    } else if (pact === "open_borders") {
      this.draftClauses.push({ kind: "open_borders" });
    } else {
      this.draftClauses.push(
        { kind: pact, fromPlayerId: selfId, toPlayerId: partnerId },
        { kind: pact, fromPlayerId: partnerId, toPlayerId: selfId },
      );
    }
  }

  getSideGold(side: "offer" | "demand", selfId: number): number {
    const c = this.draftClauses.find(
      (cl) => cl.kind === "gold" && (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId),
    );
    return c && c.kind === "gold" ? c.amount : 0;
  }

  adjustSideGold(side: "offer" | "demand", delta: number, selfId: number, partnerId: number, maxGold: number): void {
    const cur = this.getSideGold(side, selfId);
    const next = Math.max(0, Math.min(maxGold, cur + delta));
    this.draftClauses = this.draftClauses.filter(
      (cl) => !(cl.kind === "gold" && (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId)),
    );
    if (next > 0) {
      this.draftClauses.push({
        kind: "gold",
        fromPlayerId: side === "offer" ? selfId : partnerId,
        toPlayerId: side === "offer" ? partnerId : selfId,
        amount: next,
      });
    }
  }

  getSideGpt(side: "offer" | "demand", selfId: number): number {
    const c = this.draftClauses.find(
      (cl) => cl.kind === "gold_per_turn" && (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId),
    );
    return c && c.kind === "gold_per_turn" ? c.amountPerTurn : 0;
  }

  adjustSideGpt(side: "offer" | "demand", delta: number, selfId: number, partnerId: number): void {
    const cur = this.getSideGpt(side, selfId);
    const next = Math.max(0, Math.min(200, cur + delta));
    this.draftClauses = this.draftClauses.filter(
      (cl) =>
        !(cl.kind === "gold_per_turn" && (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId)),
    );
    if (next > 0) {
      this.draftClauses.push({
        kind: "gold_per_turn",
        fromPlayerId: side === "offer" ? selfId : partnerId,
        toPlayerId: side === "offer" ? partnerId : selfId,
        amountPerTurn: next,
      });
    }
  }

  hasSideTech(side: "offer" | "demand", techId: TechId, selfId: number): boolean {
    return this.draftClauses.some(
      (cl) =>
        cl.kind === "tech" &&
        cl.techId === techId &&
        (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId),
    );
  }

  toggleSideTech(side: "offer" | "demand", techId: TechId, selfId: number, partnerId: number): void {
    if (this.hasSideTech(side, techId, selfId)) {
      this.draftClauses = this.draftClauses.filter(
        (cl) =>
          !(
            cl.kind === "tech" &&
            cl.techId === techId &&
            (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId)
          ),
      );
    } else {
      this.draftClauses.push({
        kind: "tech",
        fromPlayerId: side === "offer" ? selfId : partnerId,
        toPlayerId: side === "offer" ? partnerId : selfId,
        techId,
      });
    }
  }

  hasSideCity(side: "offer" | "demand", cityId: number, selfId: number): boolean {
    return this.draftClauses.some(
      (cl) =>
        cl.kind === "city" &&
        cl.cityId === cityId &&
        (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId),
    );
  }

  toggleSideCity(side: "offer" | "demand", cityId: number, selfId: number, partnerId: number): void {
    if (this.hasSideCity(side, cityId, selfId)) {
      this.draftClauses = this.draftClauses.filter(
        (cl) =>
          !(
            cl.kind === "city" &&
            cl.cityId === cityId &&
            (side === "offer" ? cl.fromPlayerId === selfId : cl.toPlayerId === selfId)
          ),
      );
    } else {
      this.draftClauses.push({
        kind: "city",
        fromPlayerId: side === "offer" ? selfId : partnerId,
        toPlayerId: side === "offer" ? partnerId : selfId,
        cityId,
      });
    }
  }

  clearComposer(): void {
    this.draftClauses = [];
  }

  handleWheel(mouseX: number, mouseY: number, wheelY: number): boolean {
    const step = wheelY > 0 ? -36 : 36;
    const inRect = (r: ScrollRegion | null): r is ScrollRegion =>
      r !== null && mouseX >= r.x && mouseX <= r.x + r.w && mouseY >= r.y && mouseY <= r.y + r.h;

    if (inRect(this.nationRegion) && this.nationRegion.maxScroll > 0) {
      this.nationScroll = Math.max(0, Math.min(this.nationRegion.maxScroll, this.nationScroll + step));
      return true;
    }
    if (inRect(this.treatyRegion) && this.treatyRegion.maxScroll > 0) {
      this.treatyScroll = Math.max(0, Math.min(this.treatyRegion.maxScroll, this.treatyScroll + step));
      return true;
    }
    if (inRect(this.offerRegion) && this.offerRegion.maxScroll > 0) {
      this.composerOfferScroll = Math.max(0, Math.min(this.offerRegion.maxScroll, this.composerOfferScroll + step));
      return true;
    }
    if (inRect(this.demandRegion) && this.demandRegion.maxScroll > 0) {
      this.composerDemandScroll = Math.max(0, Math.min(this.demandRegion.maxScroll, this.composerDemandScroll + step));
      return true;
    }
    return false;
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
    action: DiploModalHit | null,
    drawText: DrawTextFn,
  ): void {
    this.sdl.setDrawColor(bg[0], bg[1], bg[2], 255);
    this.sdl.fillRect(x, y, w, h);
    this.sdl.setDrawColor(border[0], border[1], border[2], 255);
    this.sdl.drawRect(x, y, w, h);
    drawText(label, x + 4, y, action ? 240 : 140, action ? 245 : 150, action ? 255 : 165, "small", {
      maxWidth: Math.max(8, w - 8),
      align: "center",
      centerHeight: h,
    });
    if (action) {
      this.hitBoxes.push({ x, y, w, h, action });
    }
  }

  private renderComposer(
    view: PlayerView,
    activeDiplo: DiplomaticPlayerView,
    rightX: number,
    bodyY: number,
    rightW: number,
    bodyH: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    const selfId = view.self.id;
    const partnerId = activeDiplo.playerId;
    const partnerLabel = formatPlayerLabel(view, partnerId);

    sdl.setDrawColor(22, 30, 44, 255);
    sdl.fillRect(rightX, bodyY, rightW, bodyH);
    sdl.setDrawColor(95, 130, 185, 255);
    sdl.drawRect(rightX, bodyY, rightW, bodyH);

    // Header
    const headerY = bodyY + 10;
    drawText(`NEGOTIATE TREATY — ${partnerLabel}`, rightX + 14, headerY + 3, 255, 224, 130, "body", {
      maxWidth: Math.max(100, rightW - 210),
      shrinkToFit: true,
    });
    this.drawBtn(
      rightX + rightW - 184,
      headerY,
      80,
      24,
      "Clear",
      [56, 46, 52],
      [175, 135, 140],
      { kind: "composer_clear" },
      drawText,
    );
    this.drawBtn(
      rightX + rightW - 96,
      headerY,
      82,
      24,
      "Back",
      [44, 56, 76],
      [135, 165, 210],
      { kind: "close_composer" },
      drawText,
    );

    // Bilateral pacts bar
    let py = headerY + 32;
    let px = rightX + 14;
    const pactPill = (
      label: string,
      pact: "cease_fire" | "peace" | "alliance" | "open_borders" | "embassy" | "map" | "shared_vision",
    ) => {
      const active = this.hasBilateralPact(pact);
      const w = Math.max(66, Math.ceil(measureText(drawText, label, "small").w) + 16);
      if (px + w > rightX + rightW - 12) {
        px = rightX + 14;
        py += 26;
      }
      this.drawBtn(
        px,
        py,
        w,
        22,
        active ? `[x] ${label}` : label,
        active ? [42, 88, 62] : [34, 44, 62],
        active ? [125, 230, 155] : [92, 118, 158],
        { kind: "composer_toggle_bilateral", pact },
        drawText,
      );
      px += w + 6;
    };

    if (activeDiplo.state === "war") pactPill("Cease-Fire", "cease_fire");
    if (activeDiplo.state === "war" || activeDiplo.state === "cease_fire") pactPill("Peace", "peace");
    if (activeDiplo.state === "peace") pactPill("Alliance", "alliance");
    if (!activeDiplo.openBorders && activeDiplo.state !== "alliance") pactPill("Open Borders", "open_borders");
    if (!activeDiplo.hasEmbassy) pactPill("Mutual Embassy", "embassy");
    pactPill("Mutual Maps", "map");
    if (!activeDiplo.weShareVision || !activeDiplo.theyShareVision) pactPill("Mutual Vision", "shared_vision");

    // Two columns: We Offer | We Demand
    const colsY = py + 30;
    const footerH = 62;
    const colsH = Math.max(90, bodyY + bodyH - colsY - footerH);
    const colW = Math.floor((rightW - 36) / 2);
    const offerX = rightX + 12;
    const demandX = offerX + colW + 12;

    const ownCities = view.cities.filter((c) => c.ownerId === selfId).sort((a, b) => a.id - b.id);
    const ownTradableCities =
      ownCities.length > 1
        ? ownCities
            .filter((c) => !c.ownDetails?.buildings.includes("palace"))
            .map((c) => ({ id: c.id, name: c.name, size: c.size }))
        : [];

    const renderSideColumn = (
      side: "offer" | "demand",
      cx: number,
      title: string,
      techs: readonly TechId[],
      cities: readonly { readonly id: number; readonly name: string; readonly size: number }[],
      scrollOffset: number,
    ): ScrollRegion => {
      sdl.setDrawColor(26, 36, 52, 255);
      sdl.fillRect(cx, colsY, colW, colsH);
      sdl.setDrawColor(66, 86, 120, 255);
      sdl.drawRect(cx, colsY, colW, colsH);

      drawText(
        title,
        cx + 8,
        colsY + 6,
        side === "offer" ? 140 : 245,
        side === "offer" ? 225 : 195,
        side === "offer" ? 165 : 120,
        "small",
      );

      // Gold stepper row
      const goldVal = this.getSideGold(side, selfId);
      let sy = colsY + 24;
      drawText(`Gold: ${goldVal}g`, cx + 8, sy + 2, 240, 220, 130, "small", { maxWidth: 96 });
      const stepBtns: readonly [string, number][] = [
        ["-50", -50],
        ["-10", -10],
        ["+10", 10],
        ["+50", 50],
      ];
      let sbx = cx + colW - 8 - stepBtns.length * 36;
      for (const [lbl, d] of stepBtns) {
        this.drawBtn(
          sbx,
          sy,
          32,
          20,
          lbl,
          [38, 48, 66],
          [105, 130, 170],
          { kind: "composer_adjust_gold", side, delta: d },
          drawText,
        );
        sbx += 36;
      }
      sy += 24;

      // GPT stepper row
      const gptVal = this.getSideGpt(side, selfId);
      drawText(`GPT: ${gptVal}g/t`, cx + 8, sy + 2, 220, 210, 165, "small", { maxWidth: 96 });
      const gptBtns: readonly [string, number][] = [
        ["-5", -5],
        ["-1", -1],
        ["+1", 1],
        ["+5", 5],
      ];
      let gbx = cx + colW - 8 - gptBtns.length * 36;
      for (const [lbl, d] of gptBtns) {
        this.drawBtn(
          gbx,
          sy,
          32,
          20,
          lbl,
          [38, 48, 66],
          [105, 130, 170],
          { kind: "composer_adjust_gpt", side, delta: d },
          drawText,
        );
        gbx += 36;
      }
      sy += 26;

      // Scrollable Techs + Cities list
      const listY = sy;
      const listH = Math.max(24, colsY + colsH - listY - 6);
      const itemH = 22;
      const totalItems = (techs.length > 0 ? 1 + techs.length : 0) + (cities.length > 0 ? 1 + cities.length : 0);
      const contentH = totalItems * (itemH + 2);
      const maxScroll = Math.max(0, contentH - listH);
      const clampedScroll = Math.max(0, Math.min(maxScroll, scrollOffset));

      sdl.setClipRect(cx + 4, listY, colW - 8, listH);
      let iy = listY - clampedScroll;

      if (techs.length === 0 && cities.length === 0) {
        drawText("No tradable technologies or cities.", cx + 10, listY + 6, 135, 150, 170, "small", {
          maxWidth: colW - 20,
        });
      }

      if (techs.length > 0) {
        if (iy + itemH >= listY && iy <= listY + listH) {
          drawText("TECHNOLOGIES", cx + 8, iy + 3, 155, 195, 240, "small");
        }
        iy += itemH + 2;
        for (const tid of techs) {
          if (iy + itemH >= listY && iy <= listY + listH) {
            const active = this.hasSideTech(side, tid, selfId);
            const tName = TECHS[tid]?.name ?? tid;
            this.drawBtn(
              cx + 8,
              iy,
              colW - 18,
              itemH,
              active ? `[x] ${tName}` : tName,
              active ? [42, 82, 60] : [30, 40, 58],
              active ? [120, 225, 150] : [76, 98, 134],
              { kind: "composer_toggle_tech", side, techId: tid },
              drawText,
            );
          }
          iy += itemH + 2;
        }
      }

      if (cities.length > 0) {
        if (iy + itemH >= listY && iy <= listY + listH) {
          drawText("CITIES (non-capital)", cx + 8, iy + 3, 240, 200, 135, "small");
        }
        iy += itemH + 2;
        for (const ct of cities) {
          if (iy + itemH >= listY && iy <= listY + listH) {
            const active = this.hasSideCity(side, ct.id, selfId);
            this.drawBtn(
              cx + 8,
              iy,
              colW - 18,
              itemH,
              active ? `[x] ${ct.name} (Size ${ct.size})` : `${ct.name} (Size ${ct.size})`,
              active ? [86, 66, 36] : [34, 42, 56],
              active ? [238, 196, 102] : [92, 108, 136],
              { kind: "composer_toggle_city", side, cityId: ct.id },
              drawText,
            );
          }
          iy += itemH + 2;
        }
      }

      sdl.clearClipRect();
      return { x: cx, y: listY, w: colW, h: listH, maxScroll };
    };

    this.offerRegion = renderSideColumn(
      "offer",
      offerX,
      "WE OFFER",
      activeDiplo.tradableTechsFromSelf ?? [],
      ownTradableCities,
      this.composerOfferScroll,
    );
    this.demandRegion = renderSideColumn(
      "demand",
      demandX,
      "WE DEMAND",
      activeDiplo.tradableTechsFromOther ?? [],
      activeDiplo.tradableCitiesFromOther ?? [],
      this.composerDemandScroll,
    );

    // Footer: summary + Queue Proposal button
    const footY = bodyY + bodyH - footerH + 6;
    const summaryText =
      this.draftClauses.length > 0
        ? `Clauses (${this.draftClauses.length}): ${this.draftClauses.map((c) => describeClause(c, view)).join(" + ")}`
        : "Select pacts, gold, GPT, technologies, or cities above to compose a treaty.";
    drawText(summaryText, rightX + 14, footY, 225, 232, 245, "small", { maxWidth: rightW - 28 });

    const canSubmit = this.draftClauses.length > 0;
    this.drawBtn(
      rightX + rightW - 154,
      footY + 22,
      140,
      26,
      "Queue Proposal",
      canSubmit ? [40, 96, 62] : [38, 44, 54],
      canSubmit ? [120, 230, 155] : [80, 92, 112],
      canSubmit ? { kind: "composer_submit", toPlayerId: partnerId } : null,
      drawText,
    );
  }

  private renderDeclareWarConfirm(
    view: PlayerView,
    targetPlayerId: number,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
  ): void {
    const sdl = this.sdl;
    sdl.setDrawColor(6, 10, 16, 185);
    sdl.fillRect(0, 0, viewportW, viewportH);

    const w = Math.min(480, viewportW - 40);
    const h = 168;
    const x = Math.floor((viewportW - w) / 2);
    const y = Math.floor((viewportH - h) / 2);

    sdl.setDrawColor(32, 24, 30, 255);
    sdl.fillRect(x, y, w, h);
    sdl.setDrawColor(230, 105, 105, 255);
    sdl.drawRect(x, y, w, h);
    sdl.fillRect(x, y, w, 3);

    const targetLabel = formatPlayerLabel(view, targetPlayerId);
    drawText("Confirm Declaration of War", x + 18, y + 14, 255, 180, 180, "heading");
    const msg = `Declare war on ${targetLabel}? This will cancel all trade routes, Open Borders, and Gold-Per-Turn deals between your nations.`;
    const lines = wrapTextToWidth(drawText, msg, w - 36, "small").slice(0, 3);
    let ly = y + 50;
    for (const line of lines) {
      drawText(line, x + 18, ly, 235, 235, 242, "small", { maxWidth: w - 36 });
      ly += 18;
    }

    // Replace hitboxes so clicks outside/underneath cannot leak through the confirmation overlay
    this.hitBoxes = [];
    this.drawBtn(
      x + w - 266,
      y + h - 42,
      128,
      28,
      "Confirm War",
      [135, 38, 42],
      [245, 120, 120],
      { kind: "confirm_declare_war", targetPlayerId },
      drawText,
    );
    this.drawBtn(
      x + w - 128,
      y + h - 42,
      110,
      28,
      "Cancel [Esc]",
      [46, 54, 70],
      [140, 160, 195],
      { kind: "cancel_declare_war" },
      drawText,
    );
  }

  render(
    view: PlayerView,
    viewportW: number,
    viewportH: number,
    drawText: DrawTextFn,
    selectedPlayerId: number | null = null,
    lastDiploEvents?: ReadonlyMap<number, { readonly trigger: DialogueTrigger; readonly turn: number }>,
    draftOrders?: TurnOrders,
  ): void {
    this.hitBoxes = [];
    this.nationRegion = null;
    this.treatyRegion = null;
    this.offerRegion = null;
    this.demandRegion = null;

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

    const treatyH = 164;
    const bodyY = my + 54;
    const bodyH = modalH - 54 - treatyH - 12;

    const contacted = view.diplomacy.filter((d) => d.state !== "no_contact");
    if (contacted.length === 0) {
      this.syncPartner(null);
      drawText(
        "No foreign civilizations met yet. Explore the map to make first contact.",
        mx + 22,
        bodyY + 18,
        165,
        180,
        200,
      );
    } else {
      const leftW = Math.min(340, Math.max(230, Math.floor(modalW * 0.26)));
      const leftX = mx + 16;
      const rightX = leftX + leftW + 14;
      const rightW = modalW - leftW - 46;

      const activeDiplo = contacted.find((d) => d.playerId === selectedPlayerId) ?? contacted[0]!;
      this.syncPartner(activeDiplo.playerId);

      // --- Left Panel: Scrollable Contacted Nations List ---
      drawText(`CONTACTED NATIONS (${contacted.length})`, leftX, bodyY, 255, 220, 120);
      const listY = bodyY + 24;
      const listH = Math.max(54, bodyH - 24);
      const rowH = 54;
      const maxNationScroll = Math.max(0, contacted.length * rowH - listH);
      this.nationScroll = Math.max(0, Math.min(maxNationScroll, this.nationScroll));
      this.nationRegion = { x: leftX, y: listY, w: leftW, h: listH, maxScroll: maxNationScroll };

      sdl.setClipRect(leftX, listY, leftW, listH);
      let rowY = listY - this.nationScroll;

      for (const d of contacted) {
        if (rowY + rowH >= listY && rowY <= listY + listH) {
          const pInfo = view.players.find((p) => p.id === d.playerId);
          const nation = pInfo?.nationId ? NATIONS[pInfo.nationId] : null;
          const leader = pInfo?.leaderId ? LEADERS[pInfo.leaderId] : null;
          const isSelected = d.playerId === activeDiplo.playerId;

          sdl.setDrawColor(isSelected ? 38 : 26, isSelected ? 52 : 34, isSelected ? 76 : 48, 255);
          sdl.fillRect(leftX, rowY, leftW - (maxNationScroll > 0 ? 8 : 0), rowH - 4);
          sdl.setDrawColor(isSelected ? 130 : 62, isSelected ? 185 : 78, isSelected ? 245 : 108, 255);
          sdl.drawRect(leftX, rowY, leftW - (maxNationScroll > 0 ? 8 : 0), rowH - 4);

          const sw = nation?.color ?? [140, 160, 185];
          sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
          sdl.fillRect(leftX + 5, rowY + 6, 6, rowH - 16);

          const titleName = nation
            ? `${nation.name}${leader ? ` — ${leader.name}` : ""}`
            : (pInfo?.name ?? `Player ${d.playerId}`);
          drawText(
            `${titleName}${pInfo && !pInfo.alive ? " (Elim)" : ""}`,
            leftX + 16,
            rowY + 5,
            245,
            245,
            250,
            "body",
            {
              maxWidth: Math.max(40, leftW - 30),
              shrinkToFit: true,
            },
          );

          const attColor = ATTITUDE_TIER_COLORS[d.attitude.tier];
          const attLabel = `${ATTITUDE_TIER_LABELS[d.attitude.tier]} (${formatSignedScore(d.attitude.score)})`;
          const attW = Math.min(126, Math.ceil(measureText(drawText, attLabel, "small").w) + 6);
          const st = stateLabel(d.state, d.turnsLeft);
          const obTag = d.openBorders && d.state !== "alliance" ? " [OB]" : "";
          drawText(`${st.text}${obTag}`, leftX + 16, rowY + 27, st.color[0], st.color[1], st.color[2], "small", {
            maxWidth: Math.max(40, leftW - attW - 30),
          });
          drawText(
            attLabel,
            leftX + leftW - attW - (maxNationScroll > 0 ? 12 : 6),
            rowY + 27,
            attColor[0],
            attColor[1],
            attColor[2],
            "small",
            {
              maxWidth: attW,
              align: "right",
            },
          );

          const clipTop = Math.max(listY, rowY);
          const clipBot = Math.min(listY + listH, rowY + rowH - 4);
          if (clipBot > clipTop) {
            this.hitBoxes.push({
              x: leftX,
              y: clipTop,
              w: leftW - (maxNationScroll > 0 ? 8 : 0),
              h: clipBot - clipTop,
              action: { kind: "select_player", playerId: d.playerId },
            });
          }
        }
        rowY += rowH;
      }
      sdl.clearClipRect();

      // Scrollbar thumb for nations list
      if (maxNationScroll > 0) {
        const thumbH = Math.max(24, Math.floor((listH / (contacted.length * rowH)) * listH));
        const thumbY = listY + Math.floor((this.nationScroll / maxNationScroll) * (listH - thumbH));
        sdl.setDrawColor(95, 125, 168, 220);
        sdl.fillRect(leftX + leftW - 5, thumbY, 4, thumbH);
      }

      // --- Right Panel: Composer or Leader Detail ---
      const pInfo = view.players.find((p) => p.id === activeDiplo.playerId);
      if (this.mode === "composer" && pInfo?.alive) {
        this.renderComposer(view, activeDiplo, rightX, bodyY, rightW, bodyH, drawText);
      } else {
        const nation = pInfo?.nationId ? NATIONS[pInfo.nationId] : null;
        const leader = pInfo?.leaderId ? LEADERS[pInfo.leaderId] : null;

        sdl.setDrawColor(24, 32, 46, 255);
        sdl.fillRect(rightX, bodyY, rightW, bodyH);
        sdl.setDrawColor(72, 92, 128, 255);
        sdl.drawRect(rightX, bodyY, rightW, bodyH);

        let dy = bodyY + 12;

        const sw = nation?.color ?? [140, 160, 185];
        sdl.setDrawColor(sw[0], sw[1], sw[2], 255);
        sdl.fillRect(rightX + 12, dy, 10, 38);

        const headerTitle = leader
          ? `${leader.title} ${leader.name} of ${nation?.name ?? pInfo?.name ?? "Unknown"}`
          : nation
            ? `${nation.name} (${pInfo?.name ?? `Player ${activeDiplo.playerId}`})`
            : (pInfo?.name ?? `Player ${activeDiplo.playerId}`);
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

        // Dialogue Speech Box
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

        // Attitude & Status
        const attColor = ATTITUDE_TIER_COLORS[activeDiplo.attitude.tier];
        const st = stateLabel(activeDiplo.state, activeDiplo.turnsLeft);
        const statusText = `STATUS: ${st.text}${activeDiplo.openBorders && activeDiplo.state !== "alliance" ? " • OPEN BORDERS" : ""}`;
        const statusW = Math.min(280, Math.ceil(measureText(drawText, statusText, "small").w) + 8);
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
        } else {
          for (const mod of activeDiplo.attitude.modifiers) {
            if (dy + 18 > maxModY) break;
            const isPos = mod.delta > 0;
            drawText(
              `${formatSignedScore(mod.delta)}: ${mod.label}`,
              rightX + 18,
              dy,
              isPos ? 115 : 245,
              isPos ? 230 : 115,
              isPos ? 140 : 115,
              "small",
              {
                maxWidth: rightW - 32,
              },
            );
            dy += 18;
          }
        }

        // Embassy Intel & GPT strip
        const intelY = bodyY + bodyH - 76;
        sdl.setDrawColor(55, 70, 98, 255);
        sdl.drawLine(rightX + 12, intelY - 6, rightX + rightW - 12, intelY - 6);
        const gptTag =
          activeDiplo.goldPerTurnNet !== 0 ? ` | GPT: ${formatSignedScore(activeDiplo.goldPerTurnNet)}g/t` : "";
        if (activeDiplo.embassyIntel) {
          const intel = activeDiplo.embassyIntel;
          drawText(
            `Embassy Intel: ${GOVERNMENTS[intel.government].name} | Gold: ${intel.gold} | Cities: ${intel.cityCount} | Techs: ${intel.knownTechs.length}${gptTag}`,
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
            `No embassy — propose Mutual Embassy or use Negotiate Treaty.${gptTag}`,
            rightX + 14,
            intelY,
            140,
            155,
            175,
            "small",
            { maxWidth: rightW - 28 },
          );
        }

        // Quick-propose & Negotiate Treaty buttons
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

          addBtn("Negotiate Treaty", 122, [82, 66, 28], [238, 198, 96], { kind: "open_composer" });

          if (activeDiplo.state === "war") {
            addBtn("Cease-Fire", 84, [78, 68, 36], [235, 200, 100], {
              kind: "propose",
              toPlayerId: activeDiplo.playerId,
              clauses: [{ kind: "cease_fire" }],
            });
          }
          if (activeDiplo.state === "war" || activeDiplo.state === "cease_fire") {
            addBtn("Peace", 58, [36, 78, 56], [110, 220, 150], {
              kind: "propose",
              toPlayerId: activeDiplo.playerId,
              clauses: [{ kind: "peace" }],
            });
          }
          if (activeDiplo.state === "peace") {
            addBtn("Alliance", 70, [38, 66, 98], [110, 185, 245], {
              kind: "propose",
              toPlayerId: activeDiplo.playerId,
              clauses: [{ kind: "alliance" }],
            });
          }
          if (activeDiplo.state !== "war" && activeDiplo.state !== "alliance") {
            if (activeDiplo.openBorders) {
              addBtn("Close Borders", 96, [74, 52, 46], [205, 145, 130], {
                kind: "cancel_open_borders",
                targetPlayerId: activeDiplo.playerId,
              });
            } else {
              addBtn("Open Borders", 94, [38, 72, 68], [120, 210, 195], {
                kind: "propose",
                toPlayerId: activeDiplo.playerId,
                clauses: [{ kind: "open_borders" }],
              });
            }
          }
          if (!activeDiplo.hasEmbassy) {
            addBtn("Embassy", 72, [52, 48, 82], [160, 145, 230], {
              kind: "propose",
              toPlayerId: activeDiplo.playerId,
              clauses: [
                { kind: "embassy", fromPlayerId: activeDiplo.playerId, toPlayerId: selfId },
                { kind: "embassy", fromPlayerId: selfId, toPlayerId: activeDiplo.playerId },
              ],
            });
          }
          if (activeDiplo.state !== "war") {
            addBtn("Declare War", 94, [110, 38, 42], [225, 110, 110], {
              kind: "request_declare_war",
              targetPlayerId: activeDiplo.playerId,
            });
          }
        }
      }
    }

    // --- Bottom Panel: Scrollable Pending & Queued Proposals ---
    const queuedProposals = draftOrders?.diplomacy?.proposeTreaties ?? [];
    const queuedWars = draftOrders?.diplomacy?.declareWars ?? [];
    const queuedCancelOb = draftOrders?.diplomacy?.cancelOpenBorders ?? [];
    const queuedResponses = new Map<number, boolean>();
    for (const r of draftOrders?.diplomacy?.respondTreaties ?? []) {
      queuedResponses.set(r.treatyId, r.accept);
    }

    const totalRows = view.treaties.length + queuedProposals.length + queuedWars.length + queuedCancelOb.length;
    const treatyY = my + modalH - treatyH;
    sdl.setDrawColor(65, 80, 108, 255);
    sdl.drawLine(mx + 14, treatyY - 8, mx + modalW - 14, treatyY - 8);
    drawText(
      `PENDING & QUEUED DIPLOMACY (${view.treaties.length} active, ${queuedProposals.length + queuedWars.length + queuedCancelOb.length} queued)`,
      mx + 18,
      treatyY,
      255,
      220,
      120,
    );

    const tListY = treatyY + 24;
    const tListH = Math.max(32, my + modalH - tListY - 8);
    const tRowH = 32;
    const maxTreatyScroll = Math.max(0, totalRows * tRowH - tListH);
    this.treatyScroll = Math.max(0, Math.min(maxTreatyScroll, this.treatyScroll));
    this.treatyRegion = { x: mx + 18, y: tListY, w: modalW - 36, h: tListH, maxScroll: maxTreatyScroll };

    if (totalRows === 0) {
      drawText(
        "No active or queued diplomatic actions. Select a foreign leader above to negotiate treaties.",
        mx + 18,
        tListY + 4,
        155,
        175,
        195,
      );
    } else {
      sdl.setClipRect(mx + 18, tListY, modalW - 36, tListH);
      let ty = tListY - this.treatyScroll;
      const rowRightEdge = mx + modalW - (maxTreatyScroll > 0 ? 28 : 18);

      // 1. Active server proposals
      for (const tr of view.treaties) {
        if (ty + 28 >= tListY && ty <= tListY + tListH) {
          const isIncoming = tr.toPlayerId === selfId;
          const otherId = isIncoming ? tr.fromPlayerId : tr.toPlayerId;
          const otherName = formatPlayerLabel(view, otherId);
          const clauseSummary = tr.clauses.map((c) => describeClause(c, view)).join(" + ");
          const queuedResp = queuedResponses.get(tr.id);
          const respTag = queuedResp === true ? " [ACCEPT QUEUED]" : queuedResp === false ? " [REJECT QUEUED]" : "";

          sdl.setDrawColor(isIncoming ? 36 : 28, isIncoming ? 48 : 34, isIncoming ? 66 : 48, 255);
          sdl.fillRect(mx + 18, ty, rowRightEdge - (mx + 18), 28);
          const treatyTextMaxW = Math.max(100, rowRightEdge - (isIncoming ? 162 : 84) - (mx + 26));
          drawText(
            `${isIncoming ? "FROM" : "TO"} ${otherName}: ${clauseSummary}${respTag}`,
            mx + 26,
            ty,
            isIncoming ? 245 : 200,
            isIncoming ? 240 : 215,
            isIncoming ? 190 : 235,
            "small",
            { maxWidth: treatyTextMaxW, centerHeight: 28 },
          );

          if (ty + 3 >= tListY && ty + 25 <= tListY + tListH) {
            if (isIncoming) {
              this.drawBtn(
                rowRightEdge - 154,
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
                rowRightEdge - 76,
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
                rowRightEdge - 76,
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
          }
        }
        ty += tRowH;
      }

      // 2. Queued outgoing treaty proposals from OrderDraft
      for (let i = 0; i < queuedProposals.length; i++) {
        const qp = queuedProposals[i]!;
        if (ty + 28 >= tListY && ty <= tListY + tListH) {
          const otherName = formatPlayerLabel(view, qp.toPlayerId);
          const clauseSummary = qp.clauses.map((c) => describeClause(c, view)).join(" + ");
          sdl.setDrawColor(40, 48, 34, 255);
          sdl.fillRect(mx + 18, ty, rowRightEdge - (mx + 18), 28);
          drawText(`[QUEUED] TO ${otherName}: ${clauseSummary}`, mx + 26, ty, 235, 232, 165, "small", {
            maxWidth: Math.max(100, rowRightEdge - 88 - (mx + 26)),
            centerHeight: 28,
          });
          if (ty + 3 >= tListY && ty + 25 <= tListY + tListH) {
            this.drawBtn(
              rowRightEdge - 76,
              ty + 3,
              70,
              22,
              "Remove",
              [82, 48, 52],
              [190, 130, 135],
              { kind: "remove_queued_proposal", index: i },
              drawText,
            );
          }
        }
        ty += tRowH;
      }

      // 3. Queued Declare Wars
      for (const targetId of queuedWars) {
        if (ty + 28 >= tListY && ty <= tListY + tListH) {
          sdl.setDrawColor(64, 28, 32, 255);
          sdl.fillRect(mx + 18, ty, rowRightEdge - (mx + 18), 28);
          drawText(
            `[QUEUED WAR] Declare War on ${formatPlayerLabel(view, targetId)}`,
            mx + 26,
            ty,
            255,
            175,
            175,
            "small",
            { maxWidth: Math.max(100, rowRightEdge - 88 - (mx + 26)), centerHeight: 28 },
          );
          if (ty + 3 >= tListY && ty + 25 <= tListY + tListH) {
            this.drawBtn(
              rowRightEdge - 76,
              ty + 3,
              70,
              22,
              "Remove",
              [96, 42, 46],
              [215, 130, 135],
              { kind: "remove_queued_war", targetPlayerId: targetId },
              drawText,
            );
          }
        }
        ty += tRowH;
      }

      // 4. Queued Cancel Open Borders
      for (const targetId of queuedCancelOb) {
        if (ty + 28 >= tListY && ty <= tListY + tListH) {
          sdl.setDrawColor(54, 42, 34, 255);
          sdl.fillRect(mx + 18, ty, rowRightEdge - (mx + 18), 28);
          drawText(
            `[QUEUED] Close Open Borders with ${formatPlayerLabel(view, targetId)}`,
            mx + 26,
            ty,
            240,
            210,
            175,
            "small",
            { maxWidth: Math.max(100, rowRightEdge - 88 - (mx + 26)), centerHeight: 28 },
          );
          if (ty + 3 >= tListY && ty + 25 <= tListY + tListH) {
            this.drawBtn(
              rowRightEdge - 76,
              ty + 3,
              70,
              22,
              "Remove",
              [82, 48, 52],
              [190, 130, 135],
              { kind: "remove_queued_cancel_ob", targetPlayerId: targetId },
              drawText,
            );
          }
        }
        ty += tRowH;
      }

      sdl.clearClipRect();

      if (maxTreatyScroll > 0) {
        const thumbH = Math.max(20, Math.floor((tListH / (totalRows * tRowH)) * tListH));
        const thumbY = tListY + Math.floor((this.treatyScroll / maxTreatyScroll) * (tListH - thumbH));
        sdl.setDrawColor(95, 125, 168, 220);
        sdl.fillRect(mx + modalW - 22, thumbY, 4, thumbH);
      }
    }

    // Declare War confirmation overlay (drawn last, replaces hitBoxes cleanly)
    if (this.confirmDeclareWarTargetId !== null) {
      this.renderDeclareWarConfirm(view, this.confirmDeclareWarTargetId, viewportW, viewportH, drawText);
    }

    this.focus.clamp(this.hitBoxes.length);
    this.focus.drawFocusRing(sdl, this.hitBoxes);
  }
}
