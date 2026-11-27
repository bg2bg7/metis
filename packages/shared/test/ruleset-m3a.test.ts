import { describe, expect, it } from "bun:test";
import {
  BUILDINGS,
  FORTRESS_BUILD_TURNS,
  FORTRESS_DEFENSE_BONUS_PCT,
  FORTRESS_TECH_REQ,
  GOVERNMENT_ORDER,
  GOVERNMENTS,
  getTechUnlocks,
  SPECIALISTS,
} from "@arete/shared";

describe("Phase 3A civ2civ3 ruleset tables", () => {
  it("defines all 9 civ2civ3 governments with verified parameters", () => {
    expect(GOVERNMENT_ORDER).toHaveLength(9);
    expect(Object.keys(GOVERNMENTS)).toHaveLength(9);

    expect(GOVERNMENTS.tribal.techReq).toBeNull();
    expect(GOVERNMENTS.tribal.bonusContentCitizens).toBe(1);
    expect(GOVERNMENTS.tribal.landVeteranBonusPct).toBe(50);
    expect(GOVERNMENTS.tribal.baseCorruptionPct).toBe(30);
    expect(GOVERNMENTS.tribal.baseWastePct).toBe(0);

    expect(GOVERNMENTS.despotism.unitUpkeepType).toBe("gold");
    expect(GOVERNMENTS.despotism.palaceGoldBonusPct).toBe(75);
    expect(GOVERNMENTS.despotism.empireSizeBase).toBe(10);

    expect(GOVERNMENTS.monarchy.freeUnits).toBe(5);
    expect(GOVERNMENTS.monarchy.palaceGoldBonusPct).toBe(50);
    expect(GOVERNMENTS.monarchy.celebrateTradeBonus).toBe(true);

    expect(GOVERNMENTS.communism.martialLawEach).toBe(2);
    expect(GOVERNMENTS.communism.buildingUpkeepFreeUpTo).toBe(1);
    expect(GOVERNMENTS.communism.baseWastePct).toBe(0);
    expect(GOVERNMENTS.communism.corruptionDistPctBeforeCorp).toBe(0);
    expect(GOVERNMENTS.communism.cancelsMysticism).toBe(true);

    expect(GOVERNMENTS.fundamentalism.techReq).toBe("theology");
    expect(GOVERNMENTS.fundamentalism.scienceBonusPct).toBe(-35);
    expect(GOVERNMENTS.fundamentalism.happinessToGold).toBe(true);
    expect(GOVERNMENTS.fundamentalism.unitUpkeepFactor).toBe(2);

    expect(GOVERNMENTS.federation.techReq).toBe("economics");
    expect(GOVERNMENTS.federation.bonusLuxuryPerCity).toBe(3);
    expect(GOVERNMENTS.federation.hasSenate).toBe(true);
    expect(GOVERNMENTS.federation.baseCorruptionPct).toBe(0);
    expect(GOVERNMENTS.federation.corruptionDistPctAfterCorp).toBe(0);

    expect(GOVERNMENTS.republic.revolutionUnhappyTurns).toBe(2);
    expect(GOVERNMENTS.democracy.revolutionUnhappyTurns).toBe(2);
    expect(GOVERNMENTS.democracy.warUnhappyPerUnit).toBe(2);
    expect(GOVERNMENTS.democracy.hasSenate).toBe(true);
    expect(GOVERNMENTS.democracy.empireSizeBase).toBe(32);
  });

  it("includes Courthouse, Fortress constants, and 3 Specialists", () => {
    expect(BUILDINGS.courthouse.techReq).toBe("code_of_laws");
    expect(BUILDINGS.courthouse.buildCost).toBe(60);
    expect(BUILDINGS.courthouse.wasteReductionPct).toBe(50);
    expect(BUILDINGS.courthouse.corruptionReductionPct).toBe(50);
    expect(BUILDINGS.courthouse.contentCitizens).toBe(1);

    expect(BUILDINGS.palace.culturePerTurn).toBe(1);
    expect(BUILDINGS.temple.culturePerTurn).toBe(1);
    expect(BUILDINGS.library.culturePerTurn).toBe(1);

    expect(FORTRESS_TECH_REQ).toBe("construction");
    expect(FORTRESS_BUILD_TURNS).toBe(3);
    expect(FORTRESS_DEFENSE_BONUS_PCT).toBe(50);

    expect(SPECIALISTS.entertainer.luxuryBonus).toBe(2);
    expect(SPECIALISTS.taxman.goldBonus).toBe(2);
    expect(SPECIALISTS.scientist.scienceBonus).toBe(2);
  });

  it("reports new governments, courthouse, and fortress in getTechUnlocks()", () => {
    expect(getTechUnlocks("code_of_laws").buildings).toContain("courthouse");
    expect(getTechUnlocks("theology").governments).toContain("fundamentalism");
    expect(getTechUnlocks("economics").governments).toContain("federation");
    expect(getTechUnlocks("communism").governments).toContain("communism");
    expect(getTechUnlocks("democracy").governments).toContain("democracy");
    expect(getTechUnlocks("construction").extras).toContain("fortress");
  });
});
