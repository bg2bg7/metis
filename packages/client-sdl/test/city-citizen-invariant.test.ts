import { describe, expect, test } from "bun:test";
import {
  assignCityWorkers,
  buildPlayerView,
  createGameState,
  execFoundCity,
  execSetCitySpecialists,
  execSetCityWorkers,
} from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { ClientController } from "../src/client-state";

function totalCitizens(city: {
  ownDetails?: {
    workedTileIndices: readonly number[];
    specialists: { entertainer: number; taxman: number; scientist: number };
  };
}): number {
  const d = city.ownDetails!;
  return d.workedTileIndices.length + d.specialists.entertainer + d.specialists.taxman + d.specialists.scientist;
}

describe("Manual citizen assignment, End Turn blocker, and real-time governor preview", () => {
  test("ClientController leaves unworked manual citizens unassigned, blocks End Turn, and clears blocker once assigned", () => {
    const state = createGameState({ seed: 77, hexRadius: 10, turnMode: "wego", maxTurns: 100, barbarians: false }, [
      { id: 1, name: "P1", isBot: false },
    ]);
    state.players.get(1)!.currentResearch = "alphabet";
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Athens", []);
    const city = [...state.cities.values()][0]!;
    city.size = 4;
    assignCityWorkers(state, city);

    const view = buildPlayerView(state, 1);
    const { client } = createMemoryTransportPair("test-1");
    const controller = new ClientController("P1", client);
    (controller as unknown as { view: typeof view }).view = view;
    controller.committed = false;

    const getCity = () => controller.getPreviewView()!.cities.find((c) => c.id === city.id)!;
    expect(totalCitizens(getCity())).toBe(4);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(4);
    expect(controller.needsManualCitizenAssignment()).toBe(false);

    // 1. Adding a scientist unworks a tile when no citizens are free AND updates live science/food yields immediately
    const foodBefore = getCity().ownDetails!.summary.foodOutput;
    const sciBefore = getCity().ownDetails!.summary.scienceOutput;
    controller.adjustCitySpecialist(city.id, "scientist", 1);
    expect(getCity().ownDetails!.specialists.scientist).toBe(1);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(3);
    expect(totalCitizens(getCity())).toBe(4);
    expect(getCity().ownDetails!.summary.scienceOutput).toBeGreaterThanOrEqual(sciBefore + 2);
    expect(getCity().ownDetails!.summary.foodOutput).toBeLessThanOrEqual(foodBefore);

    // 2. Unworking a tile leaves that citizen unassigned (NO automatic entertainer) and blocks End Turn
    const workedTile = getCity().ownDetails!.workedTileIndices[0]!;
    controller.toggleCityWorkerTile(city.id, workedTile);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(2);
    expect(getCity().ownDetails!.specialists.entertainer).toBe(0);
    expect(totalCitizens(getCity())).toBe(3);
    expect(controller.needsManualCitizenAssignment()).toBe(true);
    controller.toggleCommitTurn();
    expect(controller.committed).toBe(false);

    // 3. Re-working a tile assigns the free citizen and clears the End Turn blocker
    controller.toggleCityWorkerTile(city.id, workedTile);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(3);
    expect(totalCitizens(getCity())).toBe(4);
    expect(controller.needsManualCitizenAssignment()).toBe(false);

    // 4. Removing a specialist frees that citizen as unassigned and blocks End Turn again
    controller.adjustCitySpecialist(city.id, "scientist", -1);
    expect(getCity().ownDetails!.specialists.scientist).toBe(0);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(3);
    expect(totalCitizens(getCity())).toBe(3);
    expect(controller.needsManualCitizenAssignment()).toBe(true);

    // 5. Switching to a Governor focus preset immediately previews real-time governor assignment & clears blocker
    controller.setCityGovernorFocus(city.id, "science");
    expect(getCity().ownDetails!.manualWorkers).toBe(false);
    expect(getCity().ownDetails!.governorFocus).toBe("science");
    expect(totalCitizens(getCity())).toBe(4);
    expect(controller.needsManualCitizenAssignment()).toBe(false);
  });

  test("Engine execSetCityWorkers and execSetCitySpecialists preserve unassigned manual citizens without auto-entertainers", () => {
    const state = createGameState({ seed: 78, hexRadius: 10, turnMode: "wego", maxTurns: 100, barbarians: false }, [
      { id: 1, name: "P1", isBot: false },
    ]);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Sparta", []);
    const city = [...state.cities.values()][0]!;
    city.size = 3;
    assignCityWorkers(state, city);

    // Setting only 1 worked tile in a manual city leaves 2 citizens unassigned (0 auto-entertainers)
    const oneTile = city.workedTileIndices[0]!;
    expect(execSetCityWorkers(state, 1, city.id, [oneTile]).ok).toBe(true);
    expect(city.manualWorkers).toBe(true);
    expect(city.workedTileIndices.length).toBe(1);
    expect(city.specialists.entertainer).toBe(0);

    // Setting specialists explicitly does not auto-fill missing citizens
    expect(execSetCitySpecialists(state, 1, city.id, { entertainer: 0, taxman: 1, scientist: 0 }).ok).toBe(true);
    expect(city.workedTileIndices.length).toBe(1);
    expect(city.specialists.taxman).toBe(1);
    expect(city.specialists.entertainer).toBe(0);
  });
});
