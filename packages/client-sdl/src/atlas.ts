import type { ResourceId, TerrainId, UnitTypeId } from "@arete/shared";
import type { Pointer } from "bun:ffi";
import type { Sdl3Context } from "./sdl3";
import { loadHexemplioSpecs, type SpriteRect } from "./spec-parser";

export const TERRAIN_LAYER0_TAG: Record<TerrainId, string> = {
  ocean: "t.l0.coast1",
  deep_ocean: "t.l0.coast1",
  lake: "t.l0.coast1",
  grassland: "t.l0.grassland1",
  plains: "t.l0.plains1",
  desert: "t.l0.desert1",
  hills: "t.l0.hills1",
  mountains: "t.l0.mountains1",
  forest: "t.l0.forest1",
  jungle: "t.l0.jungle1",
  swamp: "t.l0.swamp1",
  tundra: "t.l0.tundra1",
  glacier: "t.l0.arctic1",
};

export const TERRAIN_LAYER1_TAG: Partial<Record<TerrainId, string>> = {
  hills: "t.l1.hills1",
  mountains: "t.l1.mountains1",
  forest: "t.l1.forest1",
  jungle: "t.l1.jungle1",
  swamp: "t.l1.swamp1",
  tundra: "t.l1.tundra1",
  glacier: "t.l1.arctic1",
};

export const RESOURCE_TAG: Record<ResourceId, string> = {
  wheat: "ts.wheat",
  pheasant: "ts.pheasant",
  gold: "ts.gold",
  iron: "ts.iron",
  coal: "ts.coal",
  fish: "ts.fish",
  whales: "ts.whales",
  silk: "ts.silk",
  oasis: "ts.oasis",
  gems: "ts.gems",
};

export const UNIT_TAG: Record<UnitTypeId, string> = {
  settlers: "u.settlers_Idle",
  workers: "u.worker_Idle",
  explorer: "u.explorer_Idle",
  warriors: "u.warriors_Idle",
  phalanx: "u.phalanx_Idle",
  archers: "u.archers_Idle",
  horsemen: "u.horsemen_Idle",
  chariot: "u.chariot_Idle",
  catapult: "u.catapult_Idle",
  trireme: "u.trireme_Idle",
  caravan: "u.caravan_Idle",
  freight: "u.freight_Idle",
};

export interface ResolvedSprite {
  readonly tex: Pointer;
  readonly rect: SpriteRect;
}

export class HexemplioAtlas {
  private readonly specs: Map<string, SpriteRect>;
  private readonly textures = new Map<string, Pointer>();
  private readonly sdl: Sdl3Context;

  constructor(sdl: Sdl3Context, assetsRoot: string) {
    this.sdl = sdl;
    this.specs = loadHexemplioSpecs(assetsRoot);
  }

  getSprite(tag: string): ResolvedSprite | null {
    const rect = this.specs.get(tag);
    if (!rect) return null;

    let tex = this.textures.get(rect.pngPath);
    if (!tex) {
      const loaded = this.sdl.loadTexture(rect.pngPath);
      if (!loaded) return null;
      this.textures.set(rect.pngPath, loaded);
      tex = loaded;
    }

    return { tex, rect };
  }

  destroy(): void {
    for (const tex of this.textures.values()) {
      this.sdl.destroyTexture(tex);
    }
    this.textures.clear();
  }
}
