import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createGameState,
  type GameConfig,
  type GameEvent,
  type GameState,
  hashGameState,
  parseTurnOrders,
  resolveTurn,
} from "@metis/engine";
import { PROTOCOL_VERSION, parseClientMessage } from "@metis/protocol";
import { METIS_VERSION } from "../../client-sdl/src/version";
import { GameRoom } from "../src/room";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const PACKAGES_DIR = join(REPO_ROOT, "packages");

function walkTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("Pre-1.0 Codebase Compliance & Performance Guardrails", () => {
  it("enforces the monorepo package dependency DAG and manifest declarations", () => {
    const allowedDeps: Record<string, readonly string[]> = {
      shared: [],
      engine: ["@metis/shared"],
      protocol: ["@metis/shared", "@metis/engine"],
      server: ["@metis/shared", "@metis/engine", "@metis/protocol"],
      bot: ["@metis/shared", "@metis/engine", "@metis/protocol", "@metis/server"],
      "client-sdl": ["@metis/shared", "@metis/engine", "@metis/protocol", "@metis/server", "@metis/bot"],
    };

    const importRe = /from\s+["'](@metis\/[a-z-]+)["']|import\(["'](@metis\/[a-z-]+)["']\)/g;

    for (const [pkg, allowed] of Object.entries(allowedDeps)) {
      const pkgJsonPath = join(PACKAGES_DIR, pkg, "package.json");
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as {
        license?: string;
        dependencies?: Record<string, string>;
      };
      expect(pkgJson.license).toBe("AGPL-3.0-or-later");
      const declaredDeps = new Set(Object.keys(pkgJson.dependencies ?? {}));

      for (const file of walkTsFiles(join(PACKAGES_DIR, pkg, "src"))) {
        const src = readFileSync(file, "utf8");
        for (const match of src.matchAll(importRe)) {
          const target = match[1] ?? match[2]!;
          expect(allowed).toContain(target);
          expect(declaredDeps.has(target)).toBe(true);
        }
      }
    }
  });

  it("forbids Math.random() in shared/engine/bot and any/@ts-ignore across all packages/*/src", () => {
    const deterministicPkgs = ["shared", "engine", "bot"];
    for (const pkg of deterministicPkgs) {
      for (const file of walkTsFiles(join(PACKAGES_DIR, pkg, "src"))) {
        const src = readFileSync(file, "utf8");
        // Strip single-line and block comments before checking for Math.random(
        const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
        expect(codeOnly.includes("Math.random(")).toBe(false);
      }
    }

    const forbiddenTsRe = /:\s*any\b|\bas\s+any\b|<any>|@ts-ignore|@ts-expect-error/;
    for (const pkg of ["shared", "engine", "protocol", "server", "bot", "client-sdl"]) {
      for (const file of walkTsFiles(join(PACKAGES_DIR, pkg, "src"))) {
        const src = readFileSync(file, "utf8");
        expect(forbiddenTsRe.test(src)).toBe(false);
      }
    }
  });

  it("keeps authoritative GameState out of @metis/client-sdl and @metis/bot (except sim-runner.ts)", () => {
    const forbidden = /\b(GameState|createGameState|deserializeGameState|resolveTurn|ReplaySession)\b|\.getState\s*\(/;
    for (const file of walkTsFiles(join(PACKAGES_DIR, "client-sdl", "src"))) {
      expect(forbidden.test(readFileSync(file, "utf8"))).toBe(false);
    }
    for (const file of walkTsFiles(join(PACKAGES_DIR, "bot", "src"))) {
      if (file.endsWith("/sim-runner.ts") || file.endsWith("\\sim-runner.ts")) continue;
      const src = readFileSync(file, "utf8");
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(forbidden.test(codeOnly)).toBe(false);
    }
  });

  it("keeps workspace package.json versions unified with root package.json and METIS_VERSION", () => {
    const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { version?: string };
    expect(rootPkg.version).toBeDefined();
    expect(METIS_VERSION).toBe(rootPkg.version!);
    for (const pkg of ["shared", "engine", "protocol", "server", "bot", "client-sdl"]) {
      const pkgJson = JSON.parse(readFileSync(join(PACKAGES_DIR, pkg, "package.json"), "utf8")) as {
        version?: string;
      };
      expect(pkgJson.version).toBe(rootPkg.version);
    }
  });

  it("keeps resolveTurn() free of isBot simulation branching", () => {
    const resSrc = readFileSync(join(PACKAGES_DIR, "engine/src/resolution.ts"), "utf8");
    expect(/\.isBot\b/.test(resSrc)).toBe(false);
  });

  it("preserves SDL3 NEAREST scale mode, balanced clip rects, and license/credits files", () => {
    expect(existsSync(join(REPO_ROOT, "LICENSE"))).toBe(true);
    expect(existsSync(join(REPO_ROOT, "assets/hexemplio/CREDITS.txt"))).toBe(true);
    expect(existsSync(join(REPO_ROOT, "assets/sounds/CREDITS.txt"))).toBe(true);

    const sdlSrc = readFileSync(join(PACKAGES_DIR, "client-sdl/src/sdl3.ts"), "utf8");
    expect(sdlSrc).toContain("SDL_SCALEMODE_NEAREST");

    for (const file of walkTsFiles(join(PACKAGES_DIR, "client-sdl/src"))) {
      if (file.endsWith("sdl3.ts")) continue;
      const src = readFileSync(file, "utf8");
      const sets = (src.match(/\.setClipRect\(/g) ?? []).length;
      const clears = (src.match(/\.clearClipRect\(/g) ?? []).length;
      if (sets > 0) {
        expect(clears).toBeGreaterThanOrEqual(sets);
      }
    }
  });

  it("hashGameState() detects mutations to all persistent simulation fields", () => {
    const config: GameConfig = {
      seed: 77,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 50,
    };
    const makeState = (): GameState =>
      createGameState(config, [
        { id: 1, name: "P1", isBot: false },
        { id: 2, name: "P2", isBot: true },
      ]);

    const base = makeState();
    const baseHash = hashGameState(base);

    const assertMutationChangesHash = (mutate: (s: GameState) => void) => {
      const s = makeState();
      mutate(s);
      expect(hashGameState(s)).not.toBe(baseHash);
    };

    // GameState top-level persistent fields
    assertMutationChangesHash((s) => {
      s.turn += 1;
    });
    assertMutationChangesHash((s) => {
      s.rng.next();
    });
    assertMutationChangesHash((s) => {
      s.nextUnitId += 1;
    });
    assertMutationChangesHash((s) => {
      s.nextCityId += 1;
    });
    assertMutationChangesHash((s) => {
      s.nextTreatyId += 1;
    });
    assertMutationChangesHash((s) => {
      s.gameOver = true;
    });
    assertMutationChangesHash((s) => {
      s.winnerId = 1;
    });
    assertMutationChangesHash((s) => {
      s.winnerIds.push(1);
    });
    assertMutationChangesHash((s) => {
      s.victoryType = "conquest";
    });
    assertMutationChangesHash((s) => {
      s.globalWarmingCounter += 1;
    });
    assertMutationChangesHash((s) => {
      s.globalWarmingEvents += 1;
    });
    assertMutationChangesHash((s) => {
      s.nuclearWinterCounter += 1;
    });
    assertMutationChangesHash((s) => {
      s.nuclearWinterEvents += 1;
    });
    assertMutationChangesHash((s) => {
      s.builtWonders.set("pyramids", { cityId: 1, ownerId: 1 });
    });
    assertMutationChangesHash((s) => {
      s.destroyedWonders.add("pyramids");
    });
    assertMutationChangesHash((s) => {
      s.diplomacy.set("1:2", { state: "war", turnsLeft: 0 });
    });
    assertMutationChangesHash((s) => {
      s.treaties.set(1, {
        id: 1,
        fromPlayerId: 1,
        toPlayerId: 2,
        clauses: [{ kind: "peace" }],
        createdTurn: 1,
      });
    });
    assertMutationChangesHash((s) => {
      s.turnHistory.push({ turn: 99, players: [] });
    });

    // TileState persistent fields
    assertMutationChangesHash((s) => {
      s.tiles[0]!.terrain = s.tiles[0]!.terrain === "ocean" ? "grassland" : "ocean";
    });
    assertMutationChangesHash((s) => {
      s.tiles[0]!.resource = s.tiles[0]!.resource === "wheat" ? "gold" : "wheat";
    });
    assertMutationChangesHash((s) => {
      s.tiles[0]!.extras.add("road");
    });
    assertMutationChangesHash((s) => {
      s.tiles[0]!.ownerId = 1;
    });
    assertMutationChangesHash((s) => {
      s.tiles[0]!.fortressOwnerId = 1;
    });
    assertMutationChangesHash((s) => {
      s.tiles[0]!.continentId += 1;
    });
    assertMutationChangesHash((s) => {
      s.tiles[0]!.campNextSpawnTurn = 12;
    });

    // PlayerState persistent fields (name, isBot, turnReady, derived vision intentionally excluded)
    assertMutationChangesHash((s) => {
      s.players.get(1)!.alive = false;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.gold += 1;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.culture += 1;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.government = "monarchy";
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.targetGovernment = "republic";
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.anarchyTurnsLeft += 1;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.taxRate += 10;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.currentResearch = "alphabet";
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.researchGoal = "writing";
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.researchBulbs += 1;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.cityNameCounter += 1;
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.knownTechs.add("masonry");
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.embassies.add(2);
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.sharedVisionTo.add(2);
    });
    assertMutationChangesHash((s) => {
      s.players.get(1)!.spaceship.structurals += 1;
    });

    // UnitState persistent fields
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.hp -= 1;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.movesLeft += 1;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.veteranLevel += 1;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.fortified = !u.fortified;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.actedThisTurn = !u.actedThisTurn;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.homeCityId = 999;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.fuelLeft = 2;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.transportId = 55;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.cargoIds = [99];
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.paradroppedThisTurn = true;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.isCampGarrison = true;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.workerTask = { kind: "road", turnsRemaining: 2 };
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.standingOrder = { path: [{ col: 0, row: 0 }] };
    });

    // Found a city and test CityState persistent fields
    const withCity = makeState();
    const p1Settler = [...withCity.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    resolveTurn(
      withCity,
      new Map([
        [1, { version: 1, turn: 1, units: [{ unitId: p1Settler.id, action: { kind: "found_city" } }], cities: [] }],
        [2, { version: 1, turn: 1, units: [], cities: [] }],
      ]),
    );
    const cityHash = hashGameState(withCity);
    const city = [...withCity.cities.values()][0]!;
    const checkCityMutation = (fn: () => void, revert: () => void) => {
      fn();
      expect(hashGameState(withCity)).not.toBe(cityHash);
      revert();
    };
    checkCityMutation(
      () => {
        city.size += 1;
      },
      () => {
        city.size -= 1;
      },
    );
    checkCityMutation(
      () => {
        city.foodStock += 1;
      },
      () => {
        city.foodStock -= 1;
      },
    );
    checkCityMutation(
      () => {
        city.shieldStock += 1;
      },
      () => {
        city.shieldStock -= 1;
      },
    );
    checkCityMutation(
      () => {
        city.culture += 1;
      },
      () => {
        city.culture -= 1;
      },
    );
    checkCityMutation(
      () => {
        city.manualWorkers = !city.manualWorkers;
      },
      () => {
        city.manualWorkers = !city.manualWorkers;
      },
    );
    checkCityMutation(
      () => {
        city.workedTileIndices.push(0);
      },
      () => {
        city.workedTileIndices.pop();
      },
    );
    checkCityMutation(
      () => {
        city.governorFocus = "science";
      },
      () => {
        city.governorFocus = "balanced";
      },
    );
    checkCityMutation(
      () => {
        city.buildings.add("granary");
      },
      () => {
        city.buildings.delete("granary");
      },
    );
    checkCityMutation(
      () => {
        city.boughtThisTurn = true;
      },
      () => {
        city.boughtThisTurn = false;
      },
    );
    checkCityMutation(
      () => {
        city.stealCount = 1;
      },
      () => {
        city.stealCount = 0;
      },
    );
    checkCityMutation(
      () => {
        city.cultureTargetTileIdx = 3;
      },
      () => {
        city.cultureTargetTileIdx = null;
      },
    );
  });

  it("prevents fog-of-war event leaks for enemy production_completed and destroyed cities", () => {
    const config: GameConfig = {
      seed: 12,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 40,
    };
    const state = createGameState(config, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    // Found a city for Player 1 and reveal its tile to Player 2
    const p1Settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    resolveTurn(
      state,
      new Map([
        [1, { version: 1, turn: 1, units: [{ unitId: p1Settler.id, action: { kind: "found_city" } }], cities: [] }],
        [2, { version: 1, turn: 1, units: [], cities: [] }],
      ]),
    );
    const p1City = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const cityTileIdx = p1City.row * state.topology.width + p1City.col;
    state.players.get(2)!.vision.levels[cityTileIdx] = 2;

    const room = new GameRoom({ config, minPlayers: 2, initialState: state });
    // Force-attach state via loadSaveSnapshot so room.state is active
    const isVisible = (ev: GameEvent, pid: number): boolean =>
      (room as unknown as { state: GameState; isEventVisibleTo(e: GameEvent, p: number): boolean }).isEventVisibleTo(
        ev,
        pid,
      );
    (room as unknown as { state: GameState }).state = state;

    const prodEvent: GameEvent = {
      type: "production_completed",
      cityId: p1City.id,
      target: { kind: "building", id: "granary" },
    };
    expect(isVisible(prodEvent, 1)).toBe(true);
    expect(isVisible(prodEvent, 2)).toBe(false);

    // Destroyed / non-existent city events must NEVER leak globally
    const ghostGrowth: GameEvent = { type: "city_grew", cityId: 99999, newSize: 2 };
    expect(isVisible(ghostGrowth, 1)).toBe(false);
    expect(isVisible(ghostGrowth, 2)).toBe(false);
  });

  it("rejects malformed TurnOrders and protocol payloads", () => {
    // Unknown building/unit production target
    expect(
      parseTurnOrders({
        version: 1,
        turn: 1,
        units: [],
        cities: [{ cityId: 1, production: { kind: "unit", id: "not_a_real_unit" } }],
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        version: 1,
        turn: 1,
        units: [],
        cities: [{ cityId: 1, production: { kind: "building", id: "not_a_real_building" } }],
      }),
    ).toBeNull();

    // Negative / non-integer specialists & out-of-range tax rates
    expect(
      parseTurnOrders({
        version: 1,
        turn: 1,
        units: [],
        cities: [{ cityId: 1, specialists: { entertainer: -1, taxman: 0, scientist: 0 } }],
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        version: 1,
        turn: 1,
        units: [],
        cities: [],
        empire: { taxRates: { tax: 120, luxury: 0, science: 0 } },
      }),
    ).toBeNull();

    // Invalid worker task & diplomat action
    expect(
      parseTurnOrders({
        version: 1,
        turn: 1,
        units: [{ unitId: 1, action: { kind: "work_tile", task: "invalid_task" } }],
        cities: [],
      }),
    ).toBeNull();
    expect(
      parseTurnOrders({
        version: 1,
        turn: 1,
        units: [{ unitId: 1, action: { kind: "diplomat_action", action: "invalid_spy" } }],
        cities: [],
      }),
    ).toBeNull();

    // Protocol message validation: non-integer seq/turn rejected, chat capped at 500 chars
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "submit_orders",
          seq: 1.5,
          turn: 1,
          ready: true,
          orders: { version: 1, turn: 1, units: [], cities: [] },
        }),
      ),
    ).toBeNull();
    expect(
      parseClientMessage(
        JSON.stringify({
          type: "hello",
          version: PROTOCOL_VERSION + 0.1,
          name: "Test",
          isBot: false,
        }),
      ),
    ).toBeNull();
    const longChat = parseClientMessage(JSON.stringify({ type: "chat", text: "a".repeat(1200) }));
    expect(longChat?.type === "chat" && longChat.text.length).toBe(500);
  });

  it("covers every GameEvent discriminant in GameRoom.isEventVisibleTo() without fog leaks", () => {
    const config: GameConfig = {
      seed: 12,
      width: 24,
      height: 16,
      wrapX: true,
      wrapY: false,
      turnMode: "wego",
      maxTurns: 40,
    };
    const state = createGameState(config, [
      { id: 1, name: "P1", isBot: false },
      { id: 2, name: "P2", isBot: false },
    ]);
    const p1Settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    resolveTurn(
      state,
      new Map([
        [1, { version: 1, turn: 1, units: [{ unitId: p1Settler.id, action: { kind: "found_city" } }], cities: [] }],
        [2, { version: 1, turn: 1, units: [], cities: [] }],
      ]),
    );
    const p1City = [...state.cities.values()].find((c) => c.ownerId === 1)!;
    const p1Unit = [...state.units.values()].find((u) => u.ownerId === 1)!;
    // Keep tile (0,0) unseen by Player 2
    state.players.get(2)!.vision.levels[0] = 0;
    const unseen = { col: 0, row: 0 };

    const room = new GameRoom({ config, minPlayers: 2, initialState: state });
    const isVisible = (ev: GameEvent, pid: number): boolean =>
      (room as unknown as { state: GameState; isEventVisibleTo(e: GameEvent, p: number): boolean }).isEventVisibleTo(
        ev,
        pid,
      );
    (room as unknown as { state: GameState }).state = state;

    // Exhaustive map keyed by every GameEvent["type"] (TypeScript enforces completeness at compile time)
    const sampleEvents: { [K in GameEvent["type"]]: Extract<GameEvent, { type: K }> } = {
      unit_moved: { type: "unit_moved", unitId: p1Unit.id, from: unseen, to: unseen },
      combat_resolved: {
        type: "combat_resolved",
        attackerId: p1Unit.id,
        defenderId: 99,
        attackerWon: true,
        attackerHpLeft: 8,
        defenderHpLeft: 0,
        coord: unseen,
      },
      tile_bombarded: { type: "tile_bombarded", attackerId: p1Unit.id, coord: unseen, damagedUnitIds: [] },
      city_founded: { type: "city_founded", cityId: p1City.id, ownerId: 1, name: "Rome", coord: unseen },
      city_captured: { type: "city_captured", cityId: p1City.id, oldOwnerId: 1, newOwnerId: 1 },
      city_grew: { type: "city_grew", cityId: p1City.id, newSize: 2 },
      city_disorder: { type: "city_disorder", cityId: p1City.id, ownerId: 1 },
      city_celebrating: { type: "city_celebrating", cityId: p1City.id, ownerId: 1 },
      production_completed: {
        type: "production_completed",
        cityId: p1City.id,
        target: { kind: "building", id: "granary" },
      },
      building_sold: { type: "building_sold", cityId: p1City.id, ownerId: 1, buildingId: "granary", refundGold: 20 },
      unit_disbanded_upkeep: { type: "unit_disbanded_upkeep", unitId: p1Unit.id, ownerId: 1, reason: "gold" },
      unit_disbanded: { type: "unit_disbanded", unitId: p1Unit.id, ownerId: 1, unitType: "warriors" },
      unit_home_changed: { type: "unit_home_changed", unitId: p1Unit.id, ownerId: 1, cityId: p1City.id },
      government_changed: { type: "government_changed", playerId: 1, government: "monarchy" },
      first_contact: { type: "first_contact", playerA: 1, playerB: 3 },
      diplomacy_changed: { type: "diplomacy_changed", playerA: 1, playerB: 3, state: "war" },
      embassy_established: { type: "embassy_established", viewerId: 1, targetId: 3 },
      treaty_proposed: { type: "treaty_proposed", treatyId: 1, fromPlayerId: 1, toPlayerId: 3 },
      treaty_accepted: { type: "treaty_accepted", treatyId: 1, fromPlayerId: 1, toPlayerId: 3 },
      treaty_rejected: { type: "treaty_rejected", treatyId: 1, fromPlayerId: 1, toPlayerId: 3 },
      treaty_expired: { type: "treaty_expired", treatyId: 1, fromPlayerId: 1, toPlayerId: 3 },
      open_borders_changed: { type: "open_borders_changed", playerA: 1, playerB: 3, active: true },
      gpt_deal_ended: { type: "gpt_deal_ended", dealId: 1, fromPlayerId: 1, toPlayerId: 3, reason: "completed" },
      city_traded: { type: "city_traded", cityId: p1City.id, fromPlayerId: 1, toPlayerId: 3, coord: unseen },
      trade_route_established: {
        type: "trade_route_established",
        cityAId: p1City.id,
        cityBId: 99,
        ownerAId: 1,
        ownerBId: 3,
        tradePerTurn: 2,
        oneTimeGold: 20,
      },
      trade_route_canceled: { type: "trade_route_canceled", cityAId: p1City.id, cityBId: 99 },
      tech_researched: { type: "tech_researched", playerId: 1, techId: "alphabet" },
      tile_improved: { type: "tile_improved", coord: unseen, extra: "road" },
      terrain_transformed: { type: "terrain_transformed", coord: unseen, newTerrain: "plains" },
      unit_upgraded: {
        type: "unit_upgraded",
        unitId: p1Unit.id,
        ownerId: 1,
        fromType: "warriors",
        toType: "pikemen",
        costGold: 30,
      },
      production_bought: {
        type: "production_bought",
        cityId: p1City.id,
        ownerId: 1,
        target: { kind: "building", id: "granary" },
        costGold: 60,
      },
      wonder_built: { type: "wonder_built", buildingId: "pyramids", cityId: p1City.id, ownerId: 1 },
      wonder_race_lost: {
        type: "wonder_race_lost",
        buildingId: "pyramids",
        cityId: p1City.id,
        ownerId: 1,
        newProduction: { kind: "building", id: "granary" },
      },
      unit_loaded: { type: "unit_loaded", unitId: p1Unit.id, transportId: 99 },
      unit_unloaded: { type: "unit_unloaded", unitId: p1Unit.id, transportId: 99, to: unseen },
      unit_paradropped: { type: "unit_paradropped", unitId: p1Unit.id, from: unseen, to: unseen },
      unit_crashed_fuel: { type: "unit_crashed_fuel", unitId: p1Unit.id, ownerId: 1, coord: unseen },
      nuke_detonated: {
        type: "nuke_detonated",
        attackerId: 1,
        coord: unseen,
        interceptedBySdi: false,
        destroyedUnitIds: [],
      },
      spy_action: {
        type: "spy_action",
        actorPlayerId: 1,
        targetPlayerId: 3,
        action: "steal_tech",
        success: true,
        detail: "ok",
        coord: unseen,
      },
      city_investigated: {
        type: "city_investigated",
        viewerId: 1,
        report: {
          cityId: p1City.id,
          name: "Rome",
          ownerId: 3,
          col: 0,
          row: 0,
          size: 2,
          foodStock: 0,
          shieldStock: 0,
          production: { kind: "unit", id: "warriors" },
          buildings: [],
          garrisonCount: 0,
          summary: {
            foodOutput: 2,
            foodSurplus: 0,
            shieldOutput: 1,
            wasteFood: 0,
            wasteShields: 0,
            shieldSurplus: 1,
            tradeOutput: 1,
            tradeRouteBonus: 0,
            corruptionTrade: 0,
            netTrade: 1,
            goldOutput: 1,
            luxuryOutput: 0,
            scienceOutput: 0,
            tithesGold: 0,
            buildingUpkeep: 0,
            unitGoldUpkeep: 0,
            unitShieldUpkeep: 0,
            unitFoodUpkeep: 0,
            culturePerTurn: 0,
            happyCitizens: 0,
            contentCitizens: 2,
            unhappyCitizens: 0,
            empireSizeUnhappy: 0,
            warWearinessUnhappy: 0,
            martialLawPacified: 0,
            celebrating: false,
            inDisorder: false,
            pollution: 0,
          },
        },
      },
      spaceship_part_built: { type: "spaceship_part_built", playerId: 1, cityId: p1City.id, part: "structural" },
      spaceship_launched: { type: "spaceship_launched", playerId: 1, launchTurn: 1, arrivalTurn: 10, successPct: 100 },
      spaceship_destroyed: { type: "spaceship_destroyed", playerId: 1, reason: "capital_lost" },
      tile_polluted: { type: "tile_polluted", coord: unseen, extra: "pollution" },
      global_warming: { type: "global_warming", changedTiles: 1, eventCount: 1 },
      nuclear_winter: { type: "nuclear_winter", changedTiles: 1, eventCount: 1 },
      barbarian_camp_spawned: { type: "barbarian_camp_spawned", coord: unseen },
      barbarian_camp_cleared: { type: "barbarian_camp_cleared", playerId: 1, gold: 50, coord: unseen },
      tile_pillaged: { type: "tile_pillaged", coord: unseen, extra: "road", pillagerId: 1 },
      barbarian_uprising: { type: "barbarian_uprising", coord: unseen, count: 2, isSea: false },
      barbarian_ransom: { type: "barbarian_ransom", playerId: 1, gold: 50, coord: unseen },
      player_eliminated: { type: "player_eliminated", playerId: 1 },
      turn_started: { type: "turn_started", turn: 1 },
      game_over: { type: "game_over", winnerId: 1, winnerIds: [1], victoryType: "conquest" },
    };

    const globalEvents = new Set<GameEvent["type"]>([
      "turn_started",
      "game_over",
      "player_eliminated",
      "wonder_built",
      "spaceship_launched",
      "spaceship_destroyed",
      "global_warming",
      "nuclear_winter",
      "nuke_detonated",
    ]);

    for (const [evType, ev] of Object.entries(sampleEvents) as [GameEvent["type"], GameEvent][]) {
      const p2Sees = isVisible(ev, 2);
      expect(typeof p2Sees).toBe("boolean");
      if (globalEvents.has(evType)) {
        expect(p2Sees).toBe(true);
      } else {
        // Player 2 has no vision on unseen tiles and is not a participant in P1/P3 events
        expect(p2Sees).toBe(false);
      }
    }
  });

  it("StrategicAgent tactical & orchestration modules contain zero hardcoded tech or unit IDs", () => {
    const pureFiles = [
      "packages/bot/src/strategic-agent.ts",
      "packages/bot/src/unit-groups.ts",
      "packages/bot/src/military-deficit.ts",
      "packages/bot/src/land-tactics.ts",
      "packages/bot/src/assault-ops.ts",
      "packages/bot/src/air-ops.ts",
      "packages/bot/src/war-planner.ts",
    ];
    // Forbid hardcoded tech checks (knownTechs.has("...") / knownTechs.includes("..."))
    // and hardcoded unit type comparisons (u.type === "...") in StrategicAgent tactical/orchestration modules.
    const forbiddenTechCheck = /knownTechs\.(?:has|includes)\(\s*["'][a-z0-9_]+["']\s*\)/g;
    const forbiddenUnitTypeCheck =
      /\.type\s*===?\s*["'](?:warriors|phalanx|archers|legion|horsemen|chariot|catapult|trireme|caravel|galleon|transport|carrier|fighter|bomber|settlers|workers|engineers)["']/g;
    for (const relPath of pureFiles) {
      const src = readFileSync(resolve(REPO_ROOT, relPath), "utf8");
      const techMatches = src.match(forbiddenTechCheck);
      const unitMatches = src.match(forbiddenUnitTypeCheck);
      expect(techMatches, `${relPath} has hardcoded tech check: ${techMatches?.join(", ")}`).toBeNull();
      expect(unitMatches, `${relPath} has hardcoded unit type check: ${unitMatches?.join(", ")}`).toBeNull();
    }
  });
});
