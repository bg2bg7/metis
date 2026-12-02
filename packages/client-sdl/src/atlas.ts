import type { Pointer } from "bun:ffi";
import type { ResourceId, TerrainId, UnitTypeId } from "@metis/shared";
import type { Sdl3Context } from "./sdl3";
import { loadHexemplioSpecs, type SpriteRect } from "./spec-parser";

export const TERRAIN_LAYER0_TAG: Record<TerrainId, string> = {
  inaccessible: "t.l0.inaccessible1",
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
  inaccessible: "t.l1.inaccessible1",
  swamp: "t.l1.swamp1",
  tundra: "t.l1.tundra1",
  glacier: "t.l1.arctic1",
};

/**
 * Connected 6-direction Layer 2 terrain overlays in Hexemplio (`hills.spec`, `mountains.spec`, `forests.spec`).
 * Combine with `_n{0|1}e{0|1}se{0|1}s{0|1}w{0|1}nw{0|1}`.
 */
export const TERRAIN_LAYER2_PREFIX: Partial<Record<TerrainId, string>> = {
  hills: "t.l2.hills",
  mountains: "t.l2.mountains",
  forest: "t.l2.forest",
  jungle: "t.l2.jungle",
};

export const TERRAIN_LAYER2_ISOLATED_TAG: Partial<Record<TerrainId, string>> = {
  hills: "t.l2.hills_n0e0se0s0w0nw0",
  mountains: "t.l2.mountains_n0e0se0s0w0nw0",
  forest: "t.l2.forest_n0e0se0s0w0nw0",
  jungle: "t.l2.jungle_n0e0se0s0w0nw0",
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
  game: "ts.tundra_game",
  furs: "ts.furs",
  fruit: "ts.fruit",
  buffalo: "ts.buffalo",
  peat: "ts.peat",
  bonus: "ts.grassland_resources",
  icy_ivory: "ts.arctic_ivory",
  spice: "ts.spice",
  wine: "ts.wine",
  oil: "ts.oil",
};

export const UNIT_TAG: Record<UnitTypeId, string> = {
  settlers: "u.settlers_Idle",
  migrants: "u.migrants_Idle",
  workers: "u.worker_Idle",
  engineers: "u.engineers_Idle",
  warriors: "u.warriors_Idle",
  phalanx: "u.phalanx_Idle",
  archers: "u.archers_Idle",
  legion: "u.legion_Idle",
  pikemen: "u.pikemen_Idle",
  musketeers: "u.musketeers_Idle",
  riflemen: "u.riflemen_Idle",
  alpine_troops: "u.alpine_troops_Idle",
  partisan: "u.partisan_Idle",
  fanatics: "u.fanatics_Idle",
  marines: "u.marines_Idle",
  paratroopers: "u.paratroopers_Idle",
  mech_inf: "u.mech_inf_Idle",
  horsemen: "u.horsemen_Idle",
  chariot: "u.chariot_Idle",
  elephants: "u.elephants_Idle",
  crusaders: "u.crusaders_Idle",
  knights: "u.knights_Idle",
  dragoons: "u.dragoons_Idle",
  cavalry: "u.cavalry_Idle",
  armor: "u.armor_Idle",
  catapult: "u.catapult_Idle",
  cannon: "u.cannon_Idle",
  artillery: "u.artillery_Idle",
  howitzer: "u.howitzer_Idle",
  fighter: "u.fighter_Idle",
  bomber: "u.bomber_Idle",
  helicopter: "u.helicopter_Idle",
  stealth_fighter: "u.stealth_fighter_Idle",
  stealth_bomber: "u.stealth_bomber_Idle",
  trireme: "u.trireme_Idle",
  caravel: "u.caravel_Idle",
  galleon: "u.galleon_Idle",
  frigate: "u.frigate_Idle",
  ironclad: "u.ironclad_Idle",
  destroyer: "u.destroyer_Idle",
  cruiser: "u.cruiser_Idle",
  aegis_cruiser: "u.aegis_cruiser_Idle",
  battleship: "u.battleship_Idle",
  submarine: "u.submarine_Idle",
  carrier: "u.carrier_Idle",
  transport: "u.transport_Idle",
  cruise_missile: "u.cruise_missile_Idle",
  nuclear: "u.nuclear_Idle",
  diplomat: "u.diplomat_Idle",
  spy: "u.spy_Idle",
  caravan: "u.caravan_Idle",
  freight: "u.freight_Idle",
  explorer: "u.explorer_Idle",
  leader: "u.leader_Idle",
  barbarian_leader: "u.barbarian_leader_Idle",
  awacs: "u.awacs_Idle",
  storm: "u.storm_Idle",
  wolf: "u.wolf",
  lion: "u.lion_Idle",
  panther: "u.panther_Idle",
  bear: "u.bear_Idle",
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

  /**
   * Loads every sprite sheet referenced by the spec files. Used by `--selftest` to prove the
   * packaged PNGs and `SDL3_image` actually work, without walking the map.
   */
  loadAllTextures(): { loaded: number; total: number } {
    const paths = new Set<string>();
    for (const rect of this.specs.values()) paths.add(rect.pngPath);
    let loaded = 0;
    for (const path of paths) {
      if (!this.textures.has(path)) {
        const tex = this.sdl.loadTexture(path);
        if (!tex) continue;
        this.textures.set(path, tex);
      }
      loaded++;
    }
    return { loaded, total: paths.size };
  }

  destroy(): void {
    for (const tex of this.textures.values()) {
      this.sdl.destroyTexture(tex);
    }
    this.textures.clear();
  }
}
