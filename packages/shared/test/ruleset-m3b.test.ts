import { describe, expect, it } from "bun:test";
import {
  ARMISTICE_TURNS,
  CEASE_FIRE_TURNS,
  getTechBulbCost,
  getTechUnlocks,
  MAX_TRADE_ROUTES_PER_CITY,
  UNIT_TYPES,
} from "@arete/shared";

describe("Phase 3B civ2civ3 ruleset tables (Caravan, Freight, Diplomacy)", () => {
  it("defines Caravan and Freight with exact civ2civ3 stats and Explorer embassy capability", () => {
    expect(UNIT_TYPES.caravan.techReq).toBe("trade");
    expect(UNIT_TYPES.caravan.obsoleteBy).toBe("freight");
    expect(UNIT_TYPES.caravan.buildCost).toBe(50);
    expect(UNIT_TYPES.caravan.moveRate).toBe(2);
    expect(UNIT_TYPES.caravan.canEstablishTradeRoute).toBe(true);

    expect(UNIT_TYPES.freight.techReq).toBe("the_corporation");
    expect(UNIT_TYPES.freight.buildCost).toBe(50);
    expect(UNIT_TYPES.freight.moveRate).toBe(4);
    expect(UNIT_TYPES.freight.canEstablishTradeRoute).toBe(true);

    expect(UNIT_TYPES.explorer.canEstablishEmbassy).toBe(true);

    expect(MAX_TRADE_ROUTES_PER_CITY).toBe(2);
    expect(CEASE_FIRE_TURNS).toBe(16);
    expect(ARMISTICE_TURNS).toBe(5);
  });

  it("unlocks Caravan at Trade and Freight at The Corporation, and applies Embassy Tech Leakage discount", () => {
    expect(getTechUnlocks("trade").units).toContain("caravan");
    expect(getTechUnlocks("the_corporation").units).toContain("freight");

    const baseCost = getTechBulbCost("monarchy", 4, 0);
    const leakedCost = getTechBulbCost("monarchy", 4, 30);
    expect(leakedCost).toBeLessThan(baseCost);
    expect(leakedCost).toBe(Math.max(10, Math.floor((baseCost * 70) / 100)));
  });
});
