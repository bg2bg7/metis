import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildPlayerView,
  createGameState,
  hashGameState,
  parseTurnOrders,
  resolveTurn,
  type GameConfig,
  type GameEvent,
  type GameState,
} from "@metis/engine";
import { parseClientMessage, PROTOCOL_VERSION } from "@metis/protocol";
import { StrategicAgent } from "@metis/bot";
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

  it("keeps authoritative GameState out of @metis/client-sdl", () => {
    const forbidden = /\b(GameState|createGameState|deserializeGameState|resolveTurn|ReplaySession)\b|\.getState\s*\(/;
    for (const file of walkTsFiles(join(PACKAGES_DIR, "client-sdl", "src"))) {
      expect(forbidden.test(readFileSync(file, "utf8"))).toBe(false);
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
      s.players.get(1)!.cityNameCounter += 1;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.actedThisTurn = !u.actedThisTurn;
    });
    assertMutationChangesHash((s) => {
      const u = [...s.units.values()][0]!;
      u.homeCityId = 999;
    });

    // Found a city and test city-level persistent fields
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

    city.manualWorkers = !city.manualWorkers;
    expect(hashGameState(withCity)).not.toBe(cityHash);
    city.manualWorkers = !city.manualWorkers;

    city.workedTileIndices.push(0);
    expect(hashGameState(withCity)).not.toBe(cityHash);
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

  it("runs a 40-turn 4-bot StrategicAgent simulation deterministically within performance budget", () => {
    const runSim = (): { hash: string; elapsedMs: number } => {
      const t0 = performance.now();
      const state = createGameState(
        { seed: 42, width: 32, height: 22, wrapX: true, wrapY: false, turnMode: "wego", maxTurns: 60 },
        [1, 2, 3, 4].map((id) => ({ id, name: `Bot ${id}`, isBot: true })),
      );
      const agents = new Map<number, StrategicAgent>();
      for (const pid of state.playerOrder) agents.set(pid, new StrategicAgent(`Bot ${pid}`));
      let lastEvents: readonly GameEvent[] = [];
      for (let t = 0; t < 40 && !state.gameOver; t++) {
        const orders = new Map();
        for (const pid of state.playerOrder) {
          if (!state.players.get(pid)!.alive) continue;
          orders.set(pid, agents.get(pid)!.decideTurn(buildPlayerView(state, pid), lastEvents));
        }
        lastEvents = resolveTurn(state, orders).events;
      }
      return { hash: hashGameState(state), elapsedMs: performance.now() - t0 };
    };

    const a = runSim();
    const b = runSim();
    expect(a.hash).toBe(b.hash);
    // Generous CI-safe latency guard (typically < 800ms on dev hardware)
    expect(a.elapsedMs).toBeLessThan(8000);
  });
});
