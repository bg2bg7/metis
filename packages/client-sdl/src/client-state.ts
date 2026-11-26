import {
  findHexPath,
  type CityView,
  type DiplomatActionKind,
  type GameCommand,
  type InvestigatedCityReport,
  type PlayerView,
  type ProductionTarget,
  type TileView,
  type TreatyClause,
  type UnitView,
  type WorkerTaskKind,
} from "@arete/engine";
import {
  PROTOCOL_VERSION,
  type ClientTransport,
  type ServerMessage,
} from "@arete/protocol";
import {
  BUILDINGS,
  getAvailableTechs,
  GOVERNMENTS,
  hexDistance,
  hexNeighbors,
  hexToIndex,
  isLandClass,
  isSeaClass,
  SINGLE_MOVE,
  TERRAIN_TRANSFORMS,
  TERRAINS,
  UNIT_TYPES,
  type BuildingId,
  type GovernmentId,
  type HexCoord,
  type SpecialistId,
  type TechId,
  type UnitTypeId,
} from "@arete/shared";

export interface SpyModalTarget {
  readonly unitId: number;
  readonly targetCityId?: number;
  readonly targetUnitId?: number;
}

const VETERAN_MULTS = [1.0, 1.5, 1.75, 2.0] as const;

export interface HoverOddsPreview {
  readonly winPct: number;
  readonly attackerName: string;
  readonly defenderName: string;
  readonly isBombard: boolean;
}

export interface ClientOptions {
  showTileBorders: boolean;
  showNationalBorders: boolean;
}

/**
 * Pure TypeScript client state & command controller.
 * Operates strictly on fog-filtered `PlayerView` over `ClientTransport`.
 */
export class ClientController {
  readonly playerName: string;
  private readonly transport: ClientTransport;
  private seq = 1;

  playerId: number | null = null;
  view: PlayerView | null = null;
  selectedUnitId: number | null = null;
  selectedCityId: number | null = null;
  openCityModalId: number | null = null;
  cityCatalogScroll = 0;
  techModalOpen = false;
  optionsModalOpen = false;
  govModalOpen = false;
  diploModalOpen = false;
  spyModal: SpyModalTarget | null = null;
  investigatedCity: InvestigatedCityReport | null = null;
  paradropMode = false;
  options: ClientOptions = { showTileBorders: false, showNationalBorders: true };
  hoveredHex: HexCoord | null = null;
  hoverPath: HexCoord[] = [];
  hoverOdds: HoverOddsPreview | null = null;
  statusMessage = "Connecting...";
  onFirstView?: (view: PlayerView) => void;
  private notifiedFirstView = false;

  constructor(playerName: string, transport: ClientTransport) {
    this.playerName = playerName;
    this.transport = transport;
    this.transport.onMessage((msg) => this.handleMessage(msg));
  }

  connect(): void {
    this.transport.send({
      type: "hello",
      version: PROTOCOL_VERSION,
      name: this.playerName,
      isBot: false,
    });
  }

  private sendCommand(command: GameCommand): void {
    this.transport.send({ type: "command", seq: this.seq++, command });
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "welcome":
        this.playerId = msg.playerId;
        this.statusMessage = `Joined as ${this.playerName} (Player ${msg.playerId})`;
        this.transport.send({ type: "ready", ready: true });
        break;
      case "game_start":
        this.view = msg.view;
        this.statusMessage = `Turn ${msg.view.turn} — Click a unit or press [Tab] to begin.`;
        if (!this.notifiedFirstView) {
          this.notifiedFirstView = true;
          this.onFirstView?.(msg.view);
        }
        break;
      case "state_update":
        this.view = msg.view;
        if (this.selectedUnitId !== null && !msg.view.units.some((u) => u.id === this.selectedUnitId)) {
          this.selectedUnitId = null;
        }
        if (this.selectedCityId !== null && !msg.view.cities.some((c) => c.id === this.selectedCityId)) {
          this.selectedCityId = null;
        }
        if (this.openCityModalId !== null && !msg.view.cities.some((c) => c.id === this.openCityModalId && c.ownerId === msg.view.self.id)) {
          this.openCityModalId = null;
        }
        for (const ev of msg.events) {
          if (ev.type === "combat_resolved") {
            this.statusMessage = ev.attackerWon
              ? `Victory! Attacker survived (${ev.attackerHpLeft} HP)`
              : `Defeat! Defender survived (${ev.defenderHpLeft} HP)`;
          } else if (ev.type === "city_founded") {
            this.statusMessage = `Founded ${ev.name}!`;
          } else if (ev.type === "tech_researched") {
            this.statusMessage = `Discovered ${ev.techId}!`;
          } else if (ev.type === "government_changed") {
            this.statusMessage = `Government changed to ${GOVERNMENTS[ev.government].name}!`;
          } else if (ev.type === "city_disorder") {
            this.statusMessage = `Civil Disorder in city #${ev.cityId}!`;
          } else if (ev.type === "first_contact") {
            this.statusMessage = `First contact established with a foreign nation! Press [P] for Diplomacy.`;
          } else if (ev.type === "treaty_proposed") {
            this.statusMessage = `New treaty proposal received! Press [P] to review.`;
          } else if (ev.type === "trade_route_established") {
            this.statusMessage = `Trade route established! +${ev.oneTimeGold}g bonus (+${ev.tradePerTurn} trade/turn)`;
          } else if (ev.type === "embassy_established") {
            this.statusMessage = `Embassy established!`;
          } else if (ev.type === "unit_upgraded") {
            this.statusMessage = `Upgraded ${UNIT_TYPES[ev.fromType].name} -> ${UNIT_TYPES[ev.toType].name} (${ev.costGold}g)`;
          } else if (ev.type === "production_bought") {
            this.statusMessage = `Rush-bought production for ${ev.costGold}g!`;
          } else if (ev.type === "wonder_built") {
            this.statusMessage = `${BUILDINGS[ev.buildingId].name} has been completed!`;
          } else if (ev.type === "nuke_detonated") {
            this.statusMessage = ev.interceptedBySdi
              ? `Nuclear missile intercepted by SDI Defense!`
              : `Nuclear strike detonated! (${ev.destroyedUnitIds.length} units destroyed)`;
          } else if (ev.type === "spy_action") {
            this.statusMessage = ev.detail;
          } else if (ev.type === "city_investigated" && ev.viewerId === msg.view.self.id) {
            this.investigatedCity = ev.report;
          } else if (ev.type === "unit_crashed_fuel") {
            this.statusMessage = `Air unit ran out of fuel and crashed!`;
          } else if (ev.type === "turn_started") {
            this.statusMessage = `Turn ${ev.turn}`;
          } else if (ev.type === "game_over") {
            this.statusMessage = `Game Over! Winner: Player ${ev.winnerId ?? "None"}`;
          }
        }
        this.recomputeHover();
        break;
      case "command_rejected":
        this.statusMessage = `Blocked: ${msg.reason}`;
        break;
      case "error":
        this.statusMessage = `Error: ${msg.message}`;
        break;
      default:
        break;
    }
  }

  getSelectedUnit(): UnitView | null {
    if (!this.view || this.selectedUnitId === null) return null;
    return this.view.units.find((u) => u.id === this.selectedUnitId) ?? null;
  }

  getSelectedCity(): CityView | null {
    if (!this.view || this.selectedCityId === null) return null;
    return this.view.cities.find((c) => c.id === this.selectedCityId) ?? null;
  }

  getOpenModalCity(): CityView | null {
    if (!this.view || this.openCityModalId === null) return null;
    return this.view.cities.find((c) => c.id === this.openCityModalId && c.ownerId === this.view!.self.id) ?? null;
  }

  isMyTurn(): boolean {
    if (!this.view || this.view.gameOver || !this.view.self.alive) return false;
    if (this.view.turnMode === "alternating") {
      return this.view.activePlayerId === this.view.self.id;
    }
    return !this.view.self.turnEnded;
  }

  clearSelection(): void {
    this.selectedUnitId = null;
    this.selectedCityId = null;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  openCityModal(cityId: number): void {
    if (!this.view) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city) return;
    this.selectedCityId = city.id;
    this.selectedUnitId = null;
    this.openCityModalId = city.id;
    this.techModalOpen = false;
    this.optionsModalOpen = false;
    this.govModalOpen = false;
    this.diploModalOpen = false;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  closeCityModal(): void {
    this.openCityModalId = null;
  }

  openOptionsModal(): void {
    this.optionsModalOpen = true;
    this.techModalOpen = false;
    this.govModalOpen = false;
    this.openCityModalId = null;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  closeOptionsModal(): void {
    this.optionsModalOpen = false;
  }

  toggleOptionsModal(): void {
    if (this.optionsModalOpen) this.closeOptionsModal();
    else this.openOptionsModal();
  }

  openTechModal(): void {
    this.techModalOpen = true;
    this.optionsModalOpen = false;
    this.govModalOpen = false;
    this.openCityModalId = null;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  closeTechModal(): void {
    this.techModalOpen = false;
  }

  toggleTechModal(): void {
    if (this.techModalOpen) this.closeTechModal();
    else this.openTechModal();
  }

  openGovModal(): void {
    this.govModalOpen = true;
    this.techModalOpen = false;
    this.optionsModalOpen = false;
    this.openCityModalId = null;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  closeGovModal(): void {
    this.govModalOpen = false;
  }

  toggleGovModal(): void {
    if (this.govModalOpen) this.closeGovModal();
    else this.openGovModal();
  }

  openDiploModal(): void {
    this.diploModalOpen = true;
    this.techModalOpen = false;
    this.optionsModalOpen = false;
    this.govModalOpen = false;
    this.openCityModalId = null;
    this.hoverPath = [];
    this.hoverOdds = null;
  }

  closeDiploModal(): void {
    this.diploModalOpen = false;
  }

  toggleDiploModal(): void {
    if (this.diploModalOpen) this.closeDiploModal();
    else this.openDiploModal();
  }

  proposeTreaty(toPlayerId: number, clauses: readonly TreatyClause[]): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "propose_treaty", toPlayerId, clauses });
    this.statusMessage = `Treaty proposal sent.`;
  }

  respondTreaty(treatyId: number, accept: boolean): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "respond_treaty", treatyId, accept });
  }

  declareWar(targetPlayerId: number): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "declare_war", targetPlayerId });
  }

  establishAdjacentAction(): void {
    if (!this.view || !this.isMyTurn()) return;
    const unit = this.getSelectedUnit();
    if (!unit) return;
    const uDef = UNIT_TYPES[unit.type];
    const foreignCity = this.view.cities.find(
      (c) => c.ownerId !== this.view!.self.id && hexDistance(unit, c, this.view!.topology) <= 1,
    );
    if (!foreignCity) {
      this.statusMessage = "Move adjacent to a foreign city first.";
      return;
    }
    if (uDef.canEstablishTradeRoute) {
      this.sendCommand({ type: "establish_trade_route", unitId: unit.id, targetCityId: foreignCity.id });
    } else if (uDef.canEstablishEmbassy) {
      this.sendCommand({ type: "establish_embassy", unitId: unit.id, targetCityId: foreignCity.id });
    }
  }

  adjustTaxRate(rate: "tax" | "luxury" | "science", delta: number): void {
    if (!this.view || !this.isMyTurn()) return;
    const self = this.view.self;
    if (self.government === "anarchy") return;
    const maxRate = GOVERNMENTS[self.government].maxRatePct;

    let tax = self.taxRate;
    let lux = self.luxuryRate;
    let sci = self.scienceRate;

    const cur = rate === "tax" ? tax : rate === "luxury" ? lux : sci;
    const next = Math.max(0, Math.min(maxRate, cur + delta));
    const actualDelta = next - cur;
    if (actualDelta === 0) return;

    if (rate === "tax") tax = next;
    else if (rate === "luxury") lux = next;
    else sci = next;

    // Balance the opposite delta across the other two rates deterministically
    let rem = -actualDelta;
    const others: Array<"tax" | "luxury" | "science"> =
      rate === "tax" ? ["science", "luxury"] : rate === "luxury" ? ["science", "tax"] : ["tax", "luxury"];
    for (const o of others) {
      if (rem === 0) break;
      const val = o === "tax" ? tax : o === "luxury" ? lux : sci;
      const clamped = Math.max(0, Math.min(maxRate, val + rem));
      const diff = clamped - val;
      if (o === "tax") tax = clamped;
      else if (o === "luxury") lux = clamped;
      else sci = clamped;
      rem -= diff;
    }

    if (tax + lux + sci === 100) {
      this.sendCommand({ type: "set_tax_rates", tax, luxury: lux, science: sci });
    }
  }

  startRevolution(targetGovernment: Exclude<GovernmentId, "anarchy">): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "start_revolution", targetGovernment });
  }

  adjustCitySpecialist(cityId: number, kind: SpecialistId, delta: number): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;
    const sp = { ...city.ownDetails.specialists };
    const nextVal = sp[kind] + delta;
    if (nextVal < 0) return;
    const nextTotal = sp.entertainer + sp.taxman + sp.scientist + delta;
    if (nextTotal > city.size) return;
    sp[kind] = nextVal;
    this.sendCommand({ type: "set_city_specialists", cityId, specialists: sp });
  }

  setResearch(techId: TechId): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "set_research", techId });
  }

  setResearchGoal(techId: TechId | null): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "set_research_goal", techId });
  }

  toggleTileBorders(): void {
    this.options.showTileBorders = !this.options.showTileBorders;
    this.statusMessage = `Tile borders: ${this.options.showTileBorders ? "ON" : "OFF"}`;
  }

  toggleNationalBorders(): void {
    this.options.showNationalBorders = !this.options.showNationalBorders;
    this.statusMessage = `National borders: ${this.options.showNationalBorders ? "ON" : "OFF"}`;
  }

  selectHex(coord: HexCoord): void {
    if (!this.view) return;
    const ownUnitsHere = this.view.units.filter(
      (u) => u.ownerId === this.view!.self.id && u.col === coord.col && u.row === coord.row,
    );
    const ownCityHere = this.view.cities.find(
      (c) => c.ownerId === this.view!.self.id && c.col === coord.col && c.row === coord.row,
    );

    if (ownUnitsHere.length > 0) {
      const curIdx = ownUnitsHere.findIndex((u) => u.id === this.selectedUnitId);
      if (curIdx !== -1 && curIdx === ownUnitsHere.length - 1 && ownCityHere) {
        this.openCityModal(ownCityHere.id);
        return;
      }
      const nextUnit = ownUnitsHere[(curIdx + 1) % ownUnitsHere.length]!;
      this.selectedUnitId = nextUnit.id;
      this.selectedCityId = null;
    } else if (ownCityHere) {
      this.openCityModal(ownCityHere.id);
      return;
    } else {
      this.clearSelection();
      return;
    }
    this.recomputeHover();
  }

  setHoveredHex(coord: HexCoord | null): void {
    if (
      this.hoveredHex?.col === coord?.col &&
      this.hoveredHex?.row === coord?.row
    ) {
      return;
    }
    this.hoveredHex = coord;
    this.recomputeHover();
  }

  private recomputeHover(): void {
    this.hoverPath = [];
    this.hoverOdds = null;
    if (!this.view || !this.hoveredHex || this.openCityModalId !== null) return;

    // Only compute mouse pathing when a unit is explicitly selected
    const unit = this.getSelectedUnit();
    if (!unit || unit.ownerId !== this.view.self.id) return;

    const enemyHere = this.view.units.find(
      (u) => u.ownerId !== this.view!.self.id && u.col === this.hoveredHex!.col && u.row === this.hoveredHex!.row,
    );
    const uDef = UNIT_TYPES[unit.type];

    if (enemyHere && hexDistance(unit, this.hoveredHex, this.view.topology) === 1 && uDef.attack > 0) {
      this.hoverPath = [this.hoveredHex];
      this.hoverOdds = this.estimateClientCombatOdds(unit, enemyHere);
      return;
    }

    const enemySet = new Set(
      this.view.units
        .filter((u) => u.ownerId !== this.view!.self.id)
        .map((u) => hexToIndex(u, this.view!.topology)),
    );
    const goalIdx = hexToIndex(this.hoveredHex, this.view.topology);
    const path = findHexPath(
      { col: unit.col, row: unit.row },
      this.hoveredHex,
      unit.type,
      this.view.topology,
      (idx) => {
        const t: TileView = this.view!.tiles[idx]!;
        return {
          terrain: t.terrain,
          extras: t.extras,
          blocked: idx !== goalIdx && enemySet.has(idx),
        };
      },
      120,
    );
    if (path) {
      this.hoverPath = path;
    }
  }

  private estimateClientCombatOdds(attacker: UnitView, defender: UnitView): HoverOddsPreview {
    const aDef = UNIT_TYPES[attacker.type];
    const dDef = UNIT_TYPES[defender.type];
    const tile = this.view!.tiles[hexToIndex(defender, this.view!.topology)]!;
    const city = this.view!.cities.find((c) => c.col === defender.col && c.row === defender.row) ?? null;

    let atk = aDef.attack * 10 * (VETERAN_MULTS[attacker.veteranLevel] ?? 1);
    if (attacker.movesLeft < SINGLE_MOVE) atk = (atk * attacker.movesLeft) / SINGLE_MOVE;

    let def = dDef.defense * 10 * (VETERAN_MULTS[defender.veteranLevel] ?? 1);
    if (tile.terrain) def *= 1 + TERRAINS[tile.terrain].defenseBonusPct / 100;
    if (tile.extras?.includes("river")) def *= 1.25;
    if (isLandClass(dDef.unitClass) && (defender.fortified || city !== null)) def *= 1.5;

    const pHit = atk / Math.max(1, atk + def);
    const aSteps = Math.ceil(attacker.hp / Math.max(1, dDef.firepower));
    const dSteps = Math.ceil(defender.hp / Math.max(1, aDef.firepower));
    const dp: number[][] = Array.from({ length: aSteps + 1 }, () => new Array<number>(dSteps + 1).fill(0));
    for (let i = 1; i <= aSteps; i++) dp[i]![0] = 1;
    for (let i = 1; i <= aSteps; i++) {
      for (let j = 1; j <= dSteps; j++) {
        dp[i]![j] = pHit * dp[i]![j - 1]! + (1 - pHit) * dp[i - 1]![j]!;
      }
    }

    return {
      winPct: Math.round(dp[aSteps]![dSteps]! * 100),
      attackerName: aDef.name,
      defenderName: dDef.name,
      isBombard: aDef.bombardRate > 0,
    };
  }

  rightClickHex(target: HexCoord): void {
    if (!this.view || !this.isMyTurn() || this.openCityModalId !== null) return;
    const unit = this.getSelectedUnit();
    if (!unit || unit.movesLeft <= 0) return;

    if (this.paradropMode) {
      this.paradropMode = false;
      this.sendCommand({ type: "paradrop_unit", unitId: unit.id, to: target });
      return;
    }

    const enemyHere = this.view.units.some(
      (u) => u.ownerId !== this.view!.self.id && u.col === target.col && u.row === target.row,
    );
    const dist = hexDistance(unit, target, this.view.topology);

    if (dist === 1) {
      if (unit.transportId != null) {
        if (enemyHere && UNIT_TYPES[unit.type].marines) {
          this.sendCommand({ type: "attack_unit", unitId: unit.id, target });
        } else {
          this.sendCommand({ type: "unload_unit", unitId: unit.id, to: target });
        }
        return;
      }
      if (enemyHere) {
        const uDef = UNIT_TYPES[unit.type];
        if (uDef.isNuclear) {
          this.sendCommand({ type: "detonate_nuke", unitId: unit.id, target });
        } else if (uDef.bombardRate > 0) {
          this.sendCommand({ type: "bombard_tile", unitId: unit.id, target });
        } else {
          this.sendCommand({ type: "attack_unit", unitId: unit.id, target });
        }
      } else {
        this.sendCommand({ type: "move_unit", unitId: unit.id, to: target });
      }
      return;
    }

    this.setHoveredHex(target);
    if (this.hoverPath.length > 0) {
      const nextStep = this.hoverPath[0]!;
      this.sendCommand({ type: "move_unit", unitId: unit.id, to: nextStep });
    }
  }

  issueUnitOrder(
    kind:
      | "found_city"
      | "fortify"
      | "irrigate"
      | "mine"
      | "road"
      | "fortress"
      | "airbase"
      | "transform"
      | "clean"
      | "skip",
  ): void {
    const unit = this.getSelectedUnit();
    if (!unit || !this.isMyTurn() || !this.view) return;
    const tile = this.view.tiles[hexToIndex(unit, this.view.topology)];
    const extras = tile?.extras ?? [];

    switch (kind) {
      case "found_city":
        this.sendCommand({ type: "found_city", unitId: unit.id });
        break;
      case "fortify":
        this.sendCommand({ type: "fortify_unit", unitId: unit.id });
        break;
      case "irrigate": {
        const task: WorkerTaskKind = extras.includes("irrigation") ? "farmland" : "irrigation";
        this.sendCommand({ type: "work_tile", unitId: unit.id, task });
        break;
      }
      case "mine":
        this.sendCommand({ type: "work_tile", unitId: unit.id, task: "mine" });
        break;
      case "road": {
        const task: WorkerTaskKind = extras.includes("railroad")
          ? "maglev"
          : extras.includes("road")
            ? "railroad"
            : "road";
        this.sendCommand({ type: "work_tile", unitId: unit.id, task });
        break;
      }
      case "fortress":
        this.sendCommand({ type: "work_tile", unitId: unit.id, task: "fortress" });
        break;
      case "airbase": {
        const isWater = tile?.terrain ? TERRAINS[tile.terrain].isWater : false;
        this.sendCommand({ type: "work_tile", unitId: unit.id, task: isWater ? "buoy" : "airbase" });
        break;
      }
      case "transform": {
        if (!tile?.terrain) break;
        const spec = TERRAIN_TRANSFORMS[tile.terrain];
        const task: WorkerTaskKind = UNIT_TYPES[unit.type].canTransformTerrain && spec.transformResult
          ? "transform_terrain"
          : spec.clearResult
            ? "clear_terrain"
            : "plant_forest";
        this.sendCommand({ type: "work_tile", unitId: unit.id, task });
        break;
      }
      case "clean": {
        const task: WorkerTaskKind = extras.includes("fallout") ? "clean_fallout" : "clean_pollution";
        this.sendCommand({ type: "work_tile", unitId: unit.id, task });
        break;
      }
      case "skip":
        this.sendCommand({ type: "skip_unit", unitId: unit.id });
        this.autoSelectNextUnit();
        break;
    }
  }

  upgradeSelectedUnit(): void {
    const unit = this.getSelectedUnit();
    if (!unit || !this.isMyTurn()) return;
    this.sendCommand({ type: "upgrade_unit", unitId: unit.id });
  }

  buyCityProduction(cityId: number): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "buy_production", cityId });
  }

  loadOrUnloadSelectedUnit(): void {
    const unit = this.getSelectedUnit();
    if (!unit || !this.isMyTurn() || !this.view) return;
    if (unit.transportId != null) {
      // Unload onto first valid adjacent land tile
      for (const n of hexNeighbors(unit, this.view.topology)) {
        const t = this.view.tiles[hexToIndex(n, this.view.topology)];
        if (t?.terrain && !TERRAINS[t.terrain].isWater) {
          this.sendCommand({ type: "unload_unit", unitId: unit.id, to: n });
          return;
        }
      }
      this.statusMessage = "No adjacent land tile to unload onto";
      return;
    }
    const uCls = UNIT_TYPES[unit.type].unitClass;
    const tr = this.view.units.find(
      (other) =>
        other.id !== unit.id &&
        other.ownerId === this.view!.self.id &&
        hexDistance(unit, other, this.view!.topology) <= 1 &&
        UNIT_TYPES[other.type].cargoCapacity > other.cargoIds.length &&
        UNIT_TYPES[other.type].cargoClasses?.includes(uCls),
    );
    if (tr) {
      this.sendCommand({ type: "load_unit", unitId: unit.id, transportId: tr.id });
    } else {
      this.statusMessage = "No adjacent transport with capacity found";
    }
  }

  toggleParadropMode(): void {
    const unit = this.getSelectedUnit();
    if (!unit || !UNIT_TYPES[unit.type].paratroopersRange) return;
    this.paradropMode = !this.paradropMode;
    this.statusMessage = this.paradropMode
      ? "Paradrop mode: Right-click target land tile (within 10 hexes)"
      : "Paradrop cancelled";
  }

  openSpyModal(): boolean {
    const unit = this.getSelectedUnit();
    if (!unit || !this.view || !UNIT_TYPES[unit.type].isDiplomat) return false;
    const adjCity = this.view.cities.find(
      (c) => c.ownerId !== this.view!.self.id && hexDistance(unit, c, this.view!.topology) <= 1,
    );
    if (adjCity) {
      this.spyModal = { unitId: unit.id, targetCityId: adjCity.id };
      return true;
    }
    const adjUnit = this.view.units.find(
      (u) => u.ownerId !== this.view!.self.id && hexDistance(unit, u, this.view!.topology) <= 1,
    );
    if (adjUnit) {
      this.spyModal = { unitId: unit.id, targetUnitId: adjUnit.id };
      return true;
    }
    return false;
  }

  executeSpyAction(action: DiplomatActionKind): void {
    if (!this.spyModal || !this.isMyTurn()) return;
    const target = this.spyModal;
    this.spyModal = null;
    this.sendCommand({
      type: "diplomat_action",
      unitId: target.unitId,
      action,
      targetCityId: target.targetCityId,
      targetUnitId: target.targetUnitId,
    });
  }

  closeSpyModal(): void {
    this.spyModal = null;
  }

  closeInvestigatedCity(): void {
    this.investigatedCity = null;
  }

  autoSelectNextUnit(): UnitView | null {
    if (!this.view) return null;
    const movable = this.view.units.filter(
      (u) => u.ownerId === this.view!.self.id && u.movesLeft > 0 && !u.workerTask && !u.fortified,
    );
    if (movable.length === 0) return null;
    const curIdx = movable.findIndex((u) => u.id === this.selectedUnitId);
    const next = movable[(curIdx + 1) % movable.length]!;
    this.selectedUnitId = next.id;
    this.selectedCityId = null;
    this.recomputeHover();
    return next;
  }

  getAvailableProductionOptions(city: CityView): ProductionTarget[] {
    if (!this.view || !city.ownDetails) return [];
    const known = new Set<TechId>(this.view.self.knownTechs);
    const built = new Set<BuildingId>(city.ownDetails.buildings);
    const builtWonders = new Set<BuildingId>(this.view.builtWonders.map((w) => w.id));
    const hasWaterAdj = hexNeighbors(city, this.view.topology).some((n) => {
      const t = this.view!.tiles[hexToIndex(n, this.view!.topology)]?.terrain;
      return t === "ocean" || t === "deep_ocean" || t === "lake";
    });
    const hasOceanAdj = hexNeighbors(city, this.view.topology).some((n) => {
      const t = this.view!.tiles[hexToIndex(n, this.view!.topology)]?.terrain;
      return t === "ocean" || t === "deep_ocean";
    });

    const options: ProductionTarget[] = [];
    for (const id of Object.keys(UNIT_TYPES) as UnitTypeId[]) {
      const def = UNIT_TYPES[id];
      if (def.unbuildable) continue;
      if (def.techReq && !known.has(def.techReq)) continue;
      if (def.govReq && this.view.self.government !== def.govReq) continue;
      if (def.isNuclear && !this.view.manhattanProjectBuilt) continue;
      if (isSeaClass(def.unitClass) && !hasWaterAdj) continue;
      if (def.obsoleteBy) {
        const obs = UNIT_TYPES[def.obsoleteBy];
        if (!obs.unbuildable && (!obs.techReq || known.has(obs.techReq))) continue;
      }
      options.push({ kind: "unit", id });
    }
    for (const id of Object.keys(BUILDINGS) as BuildingId[]) {
      const def = BUILDINGS[id];
      if (!def.isCapitalization && built.has(id)) continue;
      if (def.techReq && !known.has(def.techReq)) continue;
      if (def.buildingReq && !built.has(def.buildingReq)) continue;
      if (def.isGreatWonder && builtWonders.has(id)) continue;
      if (def.requiresAdjacentOcean && !hasOceanAdj) continue;
      if (def.minCitySize && city.size < def.minCitySize) continue;
      if (def.isSpacePart && !builtWonders.has("apollo_program")) continue;
      options.push({ kind: "building", id });
    }
    return options;
  }

  cycleCityProduction(cityId: number): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;
    const options = this.getAvailableProductionOptions(city);
    if (options.length === 0) return;

    const cur = city.ownDetails.production;
    const curIdx = options.findIndex((o) => o.kind === cur.kind && o.id === cur.id);
    const next = options[(curIdx + 1) % options.length]!;
    this.sendCommand({ type: "set_city_production", cityId, production: next });
  }

  toggleCityWorkerTile(cityId: number, tileIdx: number): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;

    const current = [...city.ownDetails.workedTileIndices];
    const existingPos = current.indexOf(tileIdx);
    if (existingPos !== -1) {
      current.splice(existingPos, 1);
      this.sendCommand({ type: "set_city_workers", cityId, tileIndices: current });
      return;
    }

    if (!city.ownDetails.workableTileIndices.includes(tileIdx)) {
      this.statusMessage = "Tile is not workable by this city";
      return;
    }

    if (current.length >= city.size) {
      // Replace the oldest worked tile if at citizen cap so single-click reassignment feels snappy
      current.shift();
    }
    current.push(tileIdx);
    this.sendCommand({ type: "set_city_workers", cityId, tileIndices: current });
  }

  resetCityAutoGovernor(cityId: number): void {
    if (!this.view || !this.isMyTurn()) return;
    this.sendCommand({ type: "set_city_workers", cityId, tileIndices: null });
  }

  enqueueCityProduction(cityId: number, target: ProductionTarget): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;
    const nextQueue = [...city.ownDetails.buildQueue, target];
    this.sendCommand({
      type: "set_city_build_queue",
      cityId,
      production: city.ownDetails.production,
      buildQueue: nextQueue,
    });
  }

  setImmediateProduction(cityId: number, target: ProductionTarget): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;
    // Remove duplicate building from queue if switching active production to it
    const filteredQueue =
      target.kind === "building"
        ? city.ownDetails.buildQueue.filter((q) => !(q.kind === "building" && q.id === target.id))
        : [...city.ownDetails.buildQueue];
    this.sendCommand({
      type: "set_city_build_queue",
      cityId,
      production: target,
      buildQueue: filteredQueue,
    });
  }

  removeQueueItem(cityId: number, queueIndex: number): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;
    const nextQueue = [...city.ownDetails.buildQueue];
    if (queueIndex < 0 || queueIndex >= nextQueue.length) return;
    nextQueue.splice(queueIndex, 1);
    this.sendCommand({
      type: "set_city_build_queue",
      cityId,
      production: city.ownDetails.production,
      buildQueue: nextQueue,
    });
  }

  moveQueueItemUp(cityId: number, queueIndex: number): void {
    if (!this.view || !this.isMyTurn()) return;
    const city = this.view.cities.find((c) => c.id === cityId && c.ownerId === this.view!.self.id);
    if (!city?.ownDetails) return;
    const nextQueue = [...city.ownDetails.buildQueue];
    if (queueIndex < 0 || queueIndex >= nextQueue.length) return;

    if (queueIndex === 0) {
      // Swap first queued item with active production
      const promoted = nextQueue[0]!;
      nextQueue[0] = city.ownDetails.production;
      this.sendCommand({
        type: "set_city_build_queue",
        cityId,
        production: promoted,
        buildQueue: nextQueue,
      });
    } else {
      const tmp = nextQueue[queueIndex - 1]!;
      nextQueue[queueIndex - 1] = nextQueue[queueIndex]!;
      nextQueue[queueIndex] = tmp;
      this.sendCommand({
        type: "set_city_build_queue",
        cityId,
        production: city.ownDetails.production,
        buildQueue: nextQueue,
      });
    }
  }

  cycleResearch(): void {
    if (!this.view || !this.isMyTurn()) return;
    const known = new Set<TechId>(this.view.self.knownTechs);
    const avail = getAvailableTechs(known);
    if (avail.length === 0) return;
    const curIdx = this.view.self.currentResearch ? avail.indexOf(this.view.self.currentResearch) : -1;
    const next = avail[(curIdx + 1) % avail.length]!;
    this.sendCommand({ type: "set_research", techId: next });
  }

  endTurn(): void {
    if (!this.isMyTurn()) return;
    this.sendCommand({ type: "end_turn" });
  }
}
