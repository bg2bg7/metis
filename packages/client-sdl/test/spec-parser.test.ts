import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  loadHexemplioSpecs,
  RESOURCE_TAG,
  TERRAIN_LAYER0_TAG,
  TERRAIN_LAYER1_TAG,
  UNIT_TAG,
} from "@metis/client-sdl";

const ASSETS_ROOT = resolve(import.meta.dir, "../../../assets/hexemplio");

describe("Hexemplio .spec parser & asset completeness", () => {
  const sprites = loadHexemplioSpecs(ASSETS_ROOT);

  it("loads all terrain layer 0 and layer 1 sprite tags with existing PNGs", () => {
    for (const tag of Object.values(TERRAIN_LAYER0_TAG)) {
      const rect = sprites.get(tag);
      expect(rect).toBeDefined();
      expect(existsSync(rect!.pngPath)).toBe(true);
      expect(rect!.w).toBeGreaterThan(0);
      expect(rect!.h).toBeGreaterThan(0);
    }
    for (const tag of Object.values(TERRAIN_LAYER1_TAG)) {
      if (!tag) continue;
      const rect = sprites.get(tag);
      expect(rect).toBeDefined();
      expect(existsSync(rect!.pngPath)).toBe(true);
    }
  });

  it("loads all Ancient Era unit, resource, city, road, river, and selection tags", () => {
    for (const tag of Object.values(UNIT_TAG)) {
      const rect = sprites.get(tag);
      expect(rect).toBeDefined();
      expect(existsSync(rect!.pngPath)).toBe(true);
    }
    for (const tag of Object.values(RESOURCE_TAG)) {
      const rect = sprites.get(tag);
      expect(rect).toBeDefined();
    }
    expect(sprites.get("city.celtic_city_0")).toBeDefined();
    expect(sprites.get("unit.select0")).toBeDefined();
    expect(sprites.get("road.road_isolated")).toBeDefined();
    expect(sprites.get("road.river_s_n0e0se0s0w0nw0")).toBeDefined();
    expect(sprites.get("tx.irrigation")).toBeDefined();
    expect(sprites.get("tx.mine")).toBeDefined();
    expect(sprites.get("path.step")).toBeDefined();
  });
});
