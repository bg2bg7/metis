import type { ProductionTarget } from "@metis/engine";
import type { BuildingDef, BuildingGenus, UnitClass, UnitTypeDef } from "@metis/shared";

/** True when both production targets refer to the same unit/building id. */
export function sameProductionTarget(a: ProductionTarget, b: ProductionTarget): boolean {
  return a.kind === b.kind && a.id === b.id;
}

const UNIT_CLASS_LABELS: Readonly<Record<UnitClass, string>> = {
  land: "Land",
  land_small: "Land (small)",
  land_big: "Land (big)",
  merchant: "Merchant",
  sea: "Sea",
  trireme: "Trireme",
  heli: "Helicopter",
  air: "Air",
  missile: "Missile",
};

/** Human label for a unit's movement/combat class. */
export function unitClassLabel(u: UnitTypeDef): string {
  return UNIT_CLASS_LABELS[u.unitClass];
}

const BUILDING_GENUS_LABELS: Readonly<Record<BuildingGenus, string>> = {
  improvement: "Improvement",
  small_wonder: "Small Wonder",
  great_wonder: "Great Wonder",
  special: "Special",
  convert: "Conversion",
};

/** Human label for a building's genus. */
export function buildingGenusLabel(b: BuildingDef): string {
  return BUILDING_GENUS_LABELS[b.genus];
}

/** Short capability phrases for a unit (cargo, fuel, bombard, worker, espionage, ...). */
export function unitCapabilityStrings(u: UnitTypeDef): string[] {
  const caps: string[] = [];
  if (u.cargoCapacity > 0) caps.push(`Cargo: ${u.cargoCapacity}`);
  if (u.fuel > 0) caps.push(`Fuel: ${u.fuel}t`);
  if (u.bombardRate > 0) caps.push(`Bombard x${u.bombardRate}`);
  if (u.paratroopersRange) caps.push(`Paradrop Range ${u.paratroopersRange}`);
  if (u.canFoundCity) caps.push("Found City");
  if (u.canWorkTiles) caps.push(u.workSpeedMultiplier ? `Worker (${u.workSpeedMultiplier}x speed)` : "Worker");
  if (u.canTransformTerrain) caps.push("Transform Terrain");
  if (u.igTer) caps.push("Ignores Terrain Cost");
  if (u.igWall) caps.push("Ignores City Walls");
  if (u.marines) caps.push("Amphibious Assault");
  if (u.canEstablishTradeRoute) caps.push("Trade Routes");
  if (u.canEstablishEmbassy) caps.push("Establish Embassy");
  if (u.isSpy) caps.push("Spy Espionage");
  else if (u.isDiplomat) caps.push("Diplomat Espionage");
  if (u.noCityCapture) caps.push("Cannot Capture Cities");
  return caps;
}

/** Short effect phrases for a building (growth, defenses, bonuses, space parts, ...). */
export function buildingEffectStrings(b: BuildingDef): string[] {
  const effects: string[] = [];
  if (b.growthFoodPct > 0)
    effects.push("Food Retention 50% (size 4), 34% (5-6), 25% (7+); cities size 1-3 keep 50% for free");
  if (b.foodWasteReductionPct > 0) effects.push(`Food Waste -${b.foodWasteReductionPct}%`);
  if (b.sizeCapUnlock) effects.push(`Unlocks City Size > ${b.sizeCapUnlock}`);
  if (b.landDefenseBonusPct > 0) effects.push(`Land Defense +${b.landDefenseBonusPct}%`);
  if (b.seaDefenseBonusPct) effects.push(`Sea Defense +${b.seaDefenseBonusPct}%`);
  if (b.airDefenseBonusPct) effects.push(`Air Defense +${b.airDefenseBonusPct}%`);
  if (b.sdiDefensePct) effects.push(`Nuclear Intercept ${b.sdiDefensePct}%`);
  if (b.shieldBonusPct) effects.push(`Shields +${b.shieldBonusPct}%`);
  if (b.powerPlantTier) effects.push(`Power Plant (${b.powerPlantTier})`);
  if (b.scienceBonusPct > 0) effects.push(`Science +${b.scienceBonusPct}%`);
  if (b.goldBonusPct > 0) effects.push(`Tax Gold +${b.goldBonusPct}%`);
  if (b.luxuryBonusPct > 0) effects.push(`Luxury +${b.luxuryBonusPct}%`);
  if (b.contentCitizens > 0) effects.push(`+${b.contentCitizens} Content Citizens`);
  if (b.warWearinessReduction) effects.push(`War Weariness -${b.warWearinessReduction}`);
  if (b.wasteReductionPct > 0) effects.push(`Waste -${b.wasteReductionPct}%`);
  if (b.corruptionReductionPct > 0) effects.push(`Corruption -${b.corruptionReductionPct}%`);
  if (b.producesVeteranLand) effects.push("Veteran Land Units");
  if (b.producesVeteranSea) effects.push("Veteran Naval Units");
  if (b.producesVeteranAir) effects.push("Veteran Air Units");
  if (b.oceanFoodBonus) effects.push(`Water Food +${b.oceanFoodBonus}`);
  if (b.oceanShieldBonus) effects.push(`Ocean Shields +${b.oceanShieldBonus}`);
  if (b.farmlandFoodPct) effects.push(`Farmland Food +${b.farmlandFoodPct}%`);
  if (b.roadTradeBonusPct) effects.push(`Road/Rail Trade +${b.roadTradeBonusPct}%`);
  if (b.isCapitalization) effects.push("Converts Shields to Gold");
  if (b.isSpacePart) effects.push(`Space Race: ${b.isSpacePart}`);
  return effects;
}
