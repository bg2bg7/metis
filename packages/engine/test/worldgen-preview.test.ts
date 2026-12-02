import { describe, expect, it } from "bun:test";
import { type MapTopology, SeededRng } from "@metis/shared";
import {
  createGameState,
  type GameConfig,
  generateWorldPreview,
  WORLDGEN_TERRAIN_ORDER,
  type WorldGenStageSnapshot,
  type WorldGenTrace,
} from "../src/index";
import { generateMap } from "../src/mapgen/pipeline";

function makeConfig(seed: number, script: "pangaea" | "archipelago" | "continents" = "pangaea"): GameConfig {
  return {
    seed,
    width: 32,
    height: 22,
    wrapX: true,
    wrapY: false,
    turnMode: "wego",
    maxTurns: 50,
    barbarians: false,
    goodyHuts: false,
    mapGen: {
      script,
      worldAge: "normal",
      temperature: "temperate",
      rainfall: "normal",
      seaLevel: "normal",
      resources: "standard",
      startBalance: "standard",
    },
  } as GameConfig;
}

const EXPECTED_STAGES: string[] = [
  "elevation",
  "land_sea",
  "temperature",
  "moisture",
  "biomes",
  "sculpting",
  "water_bodies",
  "rivers",
  "resources",
  "starts",
];

describe("world generator preview", () => {
  it("matches the map createGameState builds for the same seed (Play This World fidelity)", () => {
    for (const script of ["pangaea", "archipelago", "continents"] as const) {
      const config = makeConfig(4242, script);
      const preview = generateWorldPreview(config, 3);
      const state = createGameState(config, [
        { id: 1, name: "A", isBot: false },
        { id: 2, name: "B", isBot: true },
        { id: 3, name: "C", isBot: true },
      ]);
      const expected = state.tiles.map((t) => WORLDGEN_TERRAIN_ORDER.indexOf(t.terrain));
      expect([...preview.terrain]).toEqual(expected);
      expect([...preview.riverMask]).toEqual(state.tiles.map((t) => (t.extras.has("river") ? 1 : 0)));
      expect([...preview.resourceMask]).toEqual(state.tiles.map((t) => (t.resource ? 1 : 0)));
      for (let i = 0; i < state.playerOrder.length; i++) {
        const unit = [...state.units.values()].find((u) => u.ownerId === state.playerOrder[i]);
        expect({ col: preview.starts[i]!.col, row: preview.starts[i]!.row }).toEqual({
          col: unit!.col,
          row: unit!.row,
        });
      }
    }
  });

  it("records ordered, complete, deterministic stage snapshots", () => {
    const a = generateWorldPreview(makeConfig(7), 4);
    const b = generateWorldPreview(makeConfig(7), 4);
    expect(a.stages.map((s) => s.id as string)).toEqual(EXPECTED_STAGES);
    expect(a.stages.map((s) => [...(s.terrain ?? s.heat ?? [])])).toEqual(
      b.stages.map((s) => [...(s.terrain ?? s.heat ?? [])]),
    );
    const n = a.width * a.height;
    for (const s of a.stages) {
      expect((s.terrain ?? s.heat)!.length).toBe(n);
    }
    expect(a.stages[a.stages.length - 1]!.starts!.length).toBe(4);
    expect(a.attempts).toBeGreaterThanOrEqual(1);
    expect(a.report.landPct).toBeGreaterThan(0);
  });

  it("passing a trace does not change the generated map", () => {
    const config = makeConfig(99);
    const topology: MapTopology = { width: config.width, height: config.height, wrapX: true, wrapY: false };
    const plain = generateMap(config, topology, 4, new SeededRng(config.seed));
    const snaps: WorldGenStageSnapshot[] = [];
    const trace: WorldGenTrace = {
      beginAttempt: () => {},
      stage: (s) => snaps.push(s),
      selectAttempt: () => {},
    };
    const traced = generateMap(config, topology, 4, new SeededRng(config.seed), trace);
    expect(traced.tiles.map((t) => t.terrain)).toEqual(plain.tiles.map((t) => t.terrain));
    expect(traced.startPositions).toEqual(plain.startPositions);
    expect(snaps.length).toBeGreaterThanOrEqual(EXPECTED_STAGES.length);
  });

  it("keeps only the selected attempt's 10 stages even when multiple attempts occur", () => {
    const config = makeConfig(13, "archipelago");
    const topology: MapTopology = { width: config.width, height: config.height, wrapX: true, wrapY: false };
    const attemptsSeen: number[] = [];
    let selectedAttempt = -1;
    const trace: WorldGenTrace = {
      beginAttempt: (n) => attemptsSeen.push(n),
      stage: () => {},
      selectAttempt: (n) => {
        selectedAttempt = n;
      },
    };
    const res = generateMap(config, topology, 4, new SeededRng(config.seed), trace);
    expect(attemptsSeen.length).toBe(res.attempts ?? 1);
    expect(attemptsSeen).toContain(selectedAttempt);
    const preview = generateWorldPreview(config, 4);
    expect(preview.stages.length).toBe(EXPECTED_STAGES.length);
  });
});
