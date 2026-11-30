import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GameEvent, PlayerView } from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { DEFAULT_MAPGEN_PARAMS, hexNeighbors, hexToIndex } from "@metis/shared";
import { DEFAULT_CLIENT_OPTIONS, loadClientConfig, saveClientConfig } from "../src/client-config";
import { ClientController } from "../src/client-state";
import { buildMovementTrails } from "../src/movement-trails";
import { TournamentController } from "../src/tournament-mode";
import { selectInitialResearch } from "./test-helpers";

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 1));
  }
}

function makeMinimalView(
  width: number,
  height: number,
  visibleTiles: ReadonlySet<number>,
  units: PlayerView["units"],
): PlayerView {
  const tiles: PlayerView["tiles"][number][] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = row * width + col;
      const isVisible = visibleTiles.has(idx);
      tiles.push({
        col,
        row,
        visibility: isVisible ? "visible" : "fogged",
        terrain: "grassland",
        resource: null,
        extras: [],
        ownerId: null,
      });
    }
  }
  return {
    turn: 2,
    topology: { width, height, wrapX: false, wrapY: false },
    tiles,
    cities: [],
    units,
    players: [],
    diplomacy: [],
    treaties: [],
    self: {
      id: 1,
      name: "P1",
      alive: true,
      turnReady: false,
      score: 0,
      culture: 0,
      spaceship: {
        structurals: 0,
        propulsion: 0,
        fuel: 0,
        habitation: 0,
        lifeSupport: 0,
        solarPanel: 0,
        launched: false,
        launchTurn: null,
        arrivalTurn: null,
        canLaunch: false,
        mass: 0,
        travelTurns: 0,
        successPct: 0,
        population: 0,
      },
      gold: 0,
      government: "despotism",
      targetGovernment: null,
      anarchyTurnsLeft: 0,
      taxRate: 50,
      luxuryRate: 0,
      scienceRate: 50,
      knownTechs: [],
      currentResearch: null,
      researchGoal: null,
      researchBulbs: 0,
      sciencePerTurn: 0,
      grossGoldPerTurn: 0,
      totalBuildingUpkeep: 0,
      totalUnitGoldUpkeep: 0,
      netGoldPerTurn: 0,
    },
    builtWonders: [],
    turnHistory: [],
    turnMode: "wego",
    maxTurns: 100,
    globalWarmingRiskPct: 0,
    nuclearWinterRiskPct: 0,
    globalWarmingEvents: 0,
    nuclearWinterEvents: 0,
    manhattanProjectBuilt: false,
    demographics: [],
    gameOver: false,
    winnerId: null,
    winnerIds: [],
    victoryType: null,
  };
}

describe("Trailing movement icons", () => {
  test("buildMovementTrails stitches multi-step moves and filters dead/fogged units", () => {
    const visible = new Set<number>([
      1 * 6 + 1,
      1 * 6 + 2,
      1 * 6 + 3,
      2 * 6 + 4,
    ]);
    const view = makeMinimalView(6, 4, visible, [
      {
        id: 10,
        type: "horsemen",
        ownerId: 1,
        col: 3,
        row: 1,
        hp: 10,
        movesLeft: 0,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: true,
        homeCityId: null,
        workerTask: null,
        fuelLeft: 0,
        transportId: null,
        cargoIds: [],
      },
      {
        id: 20,
        type: "warriors",
        ownerId: 2,
        col: 4,
        row: 2,
        hp: 10,
        movesLeft: 0,
        veteranLevel: 0,
        fortified: false,
        actedThisTurn: true,
        homeCityId: null,
        workerTask: null,
        fuelLeft: 0,
        transportId: null,
        cargoIds: [],
      },
    ]);

    const events: GameEvent[] = [
      { type: "unit_moved", unitId: 10, from: { col: 1, row: 1 }, to: { col: 2, row: 1 } },
      { type: "unit_moved", unitId: 10, from: { col: 2, row: 1 }, to: { col: 3, row: 1 } },
      // Unit 99 died or moved into fog (not in view.units) -> excluded
      { type: "unit_moved", unitId: 99, from: { col: 1, row: 1 }, to: { col: 2, row: 1 } },
      // Unit 20 moved from fogged (3,2) into visible (4,2) -> included
      { type: "unit_moved", unitId: 20, from: { col: 3, row: 2 }, to: { col: 4, row: 2 } },
      // Unit 20 had an earlier move to non-visible (3,2) -> excluded by tile visibility check
      { type: "unit_moved", unitId: 20, from: { col: 2, row: 2 }, to: { col: 3, row: 2 } },
    ];

    const trails = buildMovementTrails(events, view);
    expect(trails).toHaveLength(2);
    expect(trails[0]).toEqual({
      unitId: 10,
      ownerId: 1,
      steps: [
        { col: 1, row: 1 },
        { col: 2, row: 1 },
        { col: 3, row: 1 },
      ],
    });
    expect(trails[1]).toEqual({
      unitId: 20,
      ownerId: 2,
      steps: [
        { col: 3, row: 2 },
        { col: 4, row: 2 },
      ],
    });
  });

  test("ClientController populates recentMovementTrails on turn resolution and toggles showMovementTrails", async () => {
    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 42,
        width: 24,
        height: 16,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
      },
    });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    const p1 = new ClientController("Caesar", p1Pair.client, { nationId: "rome" });
    const p2 = new ClientController("Pericles", p2Pair.client, { nationId: "greece" });
    p1.connect();
    p2.connect();
    await flushMicrotasks();

    expect(p1.options.showMovementTrails).toBe(true);
    p1.toggleMovementTrails();
    expect(p1.options.showMovementTrails).toBe(false);
    p1.toggleMovementTrails();
    expect(p1.options.showMovementTrails).toBe(true);

    const view1 = p1.view!;
    const movable = view1.units.find((u) => u.ownerId === view1.self.id && u.type === "explorer")
      ?? view1.units.find((u) => u.ownerId === view1.self.id)!;
    const origin = { col: movable.col, row: movable.row };
    const neighbor = hexNeighbors(origin, view1.topology).find((n) => {
      const tile = view1.tiles[hexToIndex(n, view1.topology)];
      return tile && tile.terrain !== "ocean" && tile.terrain !== "deep_ocean" && tile.terrain !== "inaccessible";
    });
    expect(neighbor).toBeDefined();

    p1.selectUnitById(movable.id);
    p1.draft.setUnitOrder({ unitId: movable.id, path: [neighbor!] });
    selectInitialResearch(p1);
    selectInitialResearch(p2);
    p1.endTurn();
    p2.endTurn();
    await flushMicrotasks();

    expect(p1.view!.turn).toBe(2);
    const trail = p1.recentMovementTrails.find((t) => t.unitId === movable.id);
    expect(trail).toBeDefined();
    expect(trail!.steps[0]).toEqual(origin);
    expect(trail!.steps[trail!.steps.length - 1]).toEqual(neighbor!);

    // Next turn without moving clears previous-turn trail
    selectInitialResearch(p1);
    selectInitialResearch(p2);
    p1.endTurn();
    p2.endTurn();
    await flushMicrotasks();
    expect(p1.view!.turn).toBe(3);
    expect(p1.recentMovementTrails.find((t) => t.unitId === movable.id)).toBeUndefined();
  });

  test("TournamentController exposes previous-turn movement trails in AI spectator mode", async () => {
    const tournament = await TournamentController.create({
      seed: 77,
      width: 24,
      height: 16,
      wrapX: true,
      mapGen: DEFAULT_MAPGEN_PARAMS,
      maxTurns: 20,
      barbarians: false,
      slots: [{ nationId: "rome" }, { nationId: "greece" }],
    });

    expect(tournament.getRecentMovementTrails()).toHaveLength(0);

    // Step a couple of turns so AI units move
    await tournament.stepTurn();
    await tournament.stepTurn();

    const observerView = tournament.getCurrentView();
    const trails = tournament.getRecentMovementTrails(observerView);
    expect(trails.length).toBeGreaterThan(0);
    for (const trail of trails) {
      const unit = observerView.units.find((u) => u.id === trail.unitId);
      expect(unit).toBeDefined();
      expect(trail.steps[trail.steps.length - 1]).toEqual({ col: unit!.col, row: unit!.row });
    }
  });

  test("client-config persists showMovementTrails", () => {
    const dir = mkdtempSync(join(tmpdir(), "metis-trail-cfg-"));
    try {
      const cfgPath = join(dir, "client.json");
      saveClientConfig({ ...DEFAULT_CLIENT_OPTIONS, showMovementTrails: false }, cfgPath);
      const loaded = loadClientConfig(cfgPath);
      expect(loaded.showMovementTrails).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
