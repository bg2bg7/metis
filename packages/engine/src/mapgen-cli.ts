import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  isWorldShapeId,
  MAP_SIZE_PRESETS,
  type MapGenParams,
  type MapSizeId,
  type RainfallId,
  type ResourceDensityId,
  resolveMapGenParams,
  resolveMapScriptId,
  type SeaLevelId,
  type StartBalanceId,
  type TemperatureId,
  type WorldAgeId,
  type WorldShapeId,
} from "@metis/shared";
import { createGameState } from "./mapgen";
import { analyzeMap, exportMapPpm, type MapAuditReport, renderMapAscii } from "./mapgen/inspect";
import type { GameConfig } from "./state";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

const scriptArg = getArg("script", "pangaea");
const shapeArg = getArg("shape", "hex_wrap");
const worldShape: WorldShapeId = isWorldShapeId(shapeArg) ? shapeArg : "hex_wrap";
const sizeArg = getArg("size", "medium") as MapSizeId;
const sizePreset = MAP_SIZE_PRESETS[sizeArg] ?? MAP_SIZE_PRESETS.medium;
const hexRadius = Math.max(4, Number(getArg("radius", String(sizePreset.hexRadius))));
const seed = Number(getArg("seed", "42"));
const playersCount = Number(getArg("players", String(sizePreset.recommendedPlayers)));
const auditCount = Number(getArg("audit", "0"));
const outPpm = getArg("out", "");
const noColor = hasFlag("no-color");

const mapGen: MapGenParams = resolveMapGenParams({
  script: resolveMapScriptId(scriptArg),
  worldShape,
  worldAge: getArg("age", "normal") as WorldAgeId,
  temperature: getArg("temp", "temperate") as TemperatureId,
  rainfall: getArg("rain", "normal") as RainfallId,
  seaLevel: getArg("sea", "normal") as SeaLevelId,
  resources: getArg("resources", "standard") as ResourceDensityId,
  startBalance: getArg("starts", "balanced") as StartBalanceId,
});

const playerSetups = Array.from({ length: Math.max(1, playersCount) }, (_, i) => ({
  id: i + 1,
  name: `Player-${i + 1}`,
  isBot: true,
}));

function buildConfig(s: number): GameConfig {
  return {
    seed: s,
    hexRadius,
    turnMode: "wego",
    maxTurns: 250,
    mapGen,
  };
}

if (auditCount > 0) {
  const reports: MapAuditReport[] = [];
  const t0 = performance.now();
  for (let i = 0; i < auditCount; i++) {
    const state = createGameState(buildConfig(seed + i), playerSetups);
    reports.push(analyzeMap(state));
  }
  const elapsedMs = (performance.now() - t0).toFixed(1);

  const avg = (fn: (r: (typeof reports)[number]) => number) =>
    (reports.reduce((acc, r) => acc + fn(r), 0) / reports.length).toFixed(1);
  const min = (fn: (r: (typeof reports)[number]) => number) => Math.min(...reports.map(fn)).toFixed(1);
  const max = (fn: (r: (typeof reports)[number]) => number) => Math.max(...reports.map(fn)).toFixed(1);

  console.log(`\n=== Metis Mapgen Multi-Seed Audit (${auditCount} seeds: ${seed}..${seed + auditCount - 1}) ===`);
  console.log(
    `Script: ${mapGen.script} | Shape: ${mapGen.worldShape} | Radius: R=${hexRadius} | Players: ${playersCount} | Age: ${mapGen.worldAge} | Temp: ${mapGen.temperature} | Rain: ${mapGen.rainfall} | Sea: ${mapGen.seaLevel} | Res: ${mapGen.resources} | Starts: ${mapGen.startBalance}`,
  );
  console.log(`Elapsed: ${elapsedMs}ms (${(Number(elapsedMs) / auditCount).toFixed(1)}ms/map)\n`);
  console.log(
    `  Land %:                min=${min((r) => r.landPct)}%   mean=${avg((r) => r.landPct)}%   max=${max((r) => r.landPct)}%`,
  );
  console.log(
    `  Ocean+Deep %:          min=${min((r) => r.oceanPct + r.deepOceanPct)}%   mean=${avg((r) => r.oceanPct + r.deepOceanPct)}%   max=${max((r) => r.oceanPct + r.deepOceanPct)}%`,
  );
  console.log(
    `  Lake %:                min=${min((r) => r.lakePct)}%   mean=${avg((r) => r.lakePct)}%   max=${max((r) => r.lakePct)}%`,
  );
  console.log(
    `  Primary Continent %:   min=${min((r) => r.largestContinentSharePct)}%   mean=${avg((r) => r.largestContinentSharePct)}%   max=${max((r) => r.largestContinentSharePct)}%`,
  );
  console.log(
    `  River Tiles:           min=${min((r) => r.riverTiles)}    mean=${avg((r) => r.riverTiles)}    max=${max((r) => r.riverTiles)}`,
  );
  console.log(
    `  Resources:             min=${min((r) => r.resourceCount)}    mean=${avg((r) => r.resourceCount)}    max=${max((r) => r.resourceCount)}`,
  );
  console.log(
    `  Start Yield Mean:      min=${min((r) => r.startScoreMean)}   mean=${avg((r) => r.startScoreMean)}   max=${max((r) => r.startScoreMean)}`,
  );
  console.log(
    `  Start Yield Spread:    min=${min((r) => r.startScoreSpread)}    mean=${avg((r) => r.startScoreSpread)}    max=${max((r) => r.startScoreSpread)}`,
  );
  console.log(
    `  City Slots (d>=4):     min=${min((r) => r.viableCitySlots)}    mean=${avg((r) => r.viableCitySlots)}    max=${max((r) => r.viableCitySlots)}  (${avg((r) => r.viableCitiesPerPlayer)} cities/player)`,
  );
  console.log(
    `  Start Ring-1 Natural:  food=${avg((r) => r.startNaturalRing1FoodMean)}   shields=${avg((r) => r.startNaturalRing1ShieldsMean)}   resShare=${avg((r) => r.startResourceSharePct)}%   freshwater=${avg((r) => r.startFreshwaterPct)}%\n`,
  );
} else {
  const t0 = performance.now();
  const state = createGameState(buildConfig(seed), playerSetups);
  const elapsedMs = (performance.now() - t0).toFixed(1);
  const report = analyzeMap(state);

  console.log(
    `\n=== Metis Mapgen Inspector | script=${mapGen.script} shape=${mapGen.worldShape} seed=${seed} R=${hexRadius} (${report.totalTiles} hexes, ${elapsedMs}ms) ===`,
  );
  console.log(
    `Presets: age=${mapGen.worldAge} temp=${mapGen.temperature} rain=${mapGen.rainfall} sea=${mapGen.seaLevel} res=${mapGen.resources} starts=${mapGen.startBalance}\n`,
  );
  console.log(renderMapAscii(state, { color: !noColor }));
  console.log(
    `\nLegend: ~ DeepOcean  . Ocean  = Lake  / River  , Grass  : Plains  _ Desert  n Hills  ^ Mtn  T Forest  J Jungle  % Swamp  - Tundra  * Glacier  1-${playersCount} Starts`,
  );
  console.log(
    `Stats:  Land ${report.landPct}% | Ocean ${report.oceanPct}% | Deep ${report.deepOceanPct}% | Lake ${report.lakePct}% | Rivers ${report.riverTiles} | Resources ${report.resourceCount}`,
  );
  console.log(
    `Continents: ${report.continentCount} (primary=${report.largestContinentSharePct}% of land) | Start Scores: [${report.startScores.join(", ")}] (mean=${report.startScoreMean}, spread=${report.startScoreSpread})`,
  );
  console.log(
    `City Slots (d>=4): ${report.viableCitySlots} (${report.viableCitiesPerPlayer}/player) | Ring-1 Natural: F=${report.startNaturalRing1FoodMean}, S=${report.startNaturalRing1ShieldsMean} | Res Share: ${report.startResourceSharePct}% | Freshwater: ${report.startFreshwaterPct}%\n`,
  );

  if (outPpm) {
    mkdirSync(dirname(outPpm), { recursive: true });
    writeFileSync(outPpm, exportMapPpm(state, 8), "utf8");
    console.log(`Exported PPM image -> ${outPpm}`);
  }
}
